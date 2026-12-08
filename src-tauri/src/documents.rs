// SPDX-License-Identifier: 0BSD
use crate::plan::btrack::{open_file, Saved, Schedule};
use crate::plan::{self, Page, Sidecar};
use crate::session::{
    background, presenter, session, ActiveDeck, ApiResult, Audience, DeckHandle, Document,
};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

const DEMO_PDF: &[u8] = include_bytes!("../../demo/demo.pdf");
const DEMO_BTRACK: &str = include_str!("../../demo/demo.btrack");
const LATEX_PACKAGE: &[u8] = include_bytes!("../../latex/beamertrack.sty");

fn stage(
    app: &AppHandle,
    name: String,
    path: Option<PathBuf>,
    bytes: Arc<[u8]>,
) -> ApiResult<DeckHandle> {
    let mut state = session(app)?;
    state.next_id += 1;
    let handle = DeckHandle {
        id: state.next_id.to_string(),
        name,
    };
    state.pending = Some(Arc::new(Document {
        handle: handle.clone(),
        path,
        bytes,
        media: Default::default(),
    }));
    Ok(handle)
}

pub(crate) fn is_pdf(path: &Path) -> bool {
    path.extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("pdf"))
}

fn stage_path(app: &AppHandle, path: PathBuf) -> ApiResult<DeckHandle> {
    if !is_pdf(&path) || !fs::metadata(&path).map_err(|e| e.to_string())?.is_file() {
        return Err("Select a PDF file.".into());
    }
    let path = path.canonicalize().map_err(|e| e.to_string())?;
    let name = path
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned();
    let bytes = fs::read(&path).map_err(|e| e.to_string())?;
    if !bytes[..bytes.len().min(1024)]
        .windows(5)
        .any(|s| s == b"%PDF-")
    {
        return Err("This file has no PDF header.".into());
    }
    stage(app, name, Some(path), bytes.into())
}

#[tauri::command]
pub(crate) async fn open_deck(
    app: AppHandle,
    window: WebviewWindow,
    dialog_title: Option<String>,
) -> ApiResult<Option<DeckHandle>> {
    presenter(&window)?;
    background(move || {
        let path = app
            .dialog()
            .file()
            .set_parent(&window)
            .set_title(dialog_title.as_deref().unwrap_or("Open presentation"))
            .add_filter("PDF", &["pdf"])
            .blocking_pick_file();
        path.map(|file| stage_path(&app, file.into_path().map_err(|e| e.to_string())?))
            .transpose()
    })
    .await
}

#[tauri::command]
pub(crate) async fn open_recent_deck(
    app: AppHandle,
    window: WebviewWindow,
    path: PathBuf,
) -> ApiResult<DeckHandle> {
    presenter(&window)?;
    background(move || {
        if !crate::recent::paths(&app)?.contains(&path) {
            return Err("This PDF is missing from the recent files list.".into());
        }
        stage_path(&app, path)
    })
    .await
}

#[tauri::command]
pub(crate) fn open_demo(app: AppHandle, window: WebviewWindow) -> ApiResult<DeckHandle> {
    presenter(&window)?;
    stage(&app, "demo.pdf".into(), None, DEMO_PDF.into())
}

#[tauri::command]
pub(crate) async fn startup_deck(
    app: AppHandle,
    window: WebviewWindow,
) -> ApiResult<Option<DeckHandle>> {
    presenter(&window)?;
    background(move || {
        let path = {
            let mut state = session(&app)?;
            state.presenter_ready = true;
            state.startup.take()
        };
        path.or_else(|| crate::recent::resume(&app).ok().flatten())
            .map(|path| stage_path(&app, path))
            .transpose()
    })
    .await
}

#[tauri::command]
pub(crate) async fn export_latex_package(
    app: AppHandle,
    window: WebviewWindow,
    dialog_title: Option<String>,
) -> ApiResult<bool> {
    presenter(&window)?;
    background(move || {
        let picker = app
            .dialog()
            .file()
            .set_parent(&window)
            .set_title(dialog_title.as_deref().unwrap_or("Save LaTeX package"))
            .set_file_name("beamertrack.sty")
            .add_filter("LaTeX package", &["sty"]);
        let Some(file) = picker.blocking_save_file() else {
            return Ok(false);
        };
        fs::write(file.into_path().map_err(|e| e.to_string())?, LATEX_PACKAGE)
            .map_err(|e| e.to_string())?;
        Ok(true)
    })
    .await
}

#[tauri::command]
pub(crate) async fn get_pdf(
    app: AppHandle,
    window: WebviewWindow,
    id: String,
) -> ApiResult<tauri::ipc::Response> {
    let bytes = {
        let state = session(&app)?;
        // Audience access begins only after the presenter commits the selected PDF.
        let pending = state.pending.as_ref().filter(|_| window.label() == "main");
        let active = state.active.as_ref().map(|d| &d.document);
        pending
            .filter(|d| d.handle.id == id)
            .or_else(|| active.filter(|d| d.handle.id == id))
            .map(|d| d.bytes.clone())
            .ok_or("The presentation is closed.")?
    };
    Ok(tauri::ipc::Response::new(bytes.to_vec()))
}

#[derive(Serialize)]
pub(crate) struct ActivePlan {
    #[serde(flatten)]
    deck: DeckHandle,
    #[serde(flatten)]
    schedule: Schedule,
}

#[tauri::command]
pub(crate) async fn activate_deck(
    app: AppHandle,
    window: WebviewWindow,
    id: String,
    page_count: usize,
) -> ApiResult<ActivePlan> {
    presenter(&window)?;
    background(move || {
        let document = session(&app)?
            .pending
            .as_ref()
            .filter(|d| d.handle.id == id)
            .cloned()
            .ok_or("Another file was selected.")?;
        if page_count == 0 || page_count > document.bytes.len() {
            return Err("Invalid page count.".into());
        }
        let key = document.path.as_ref().map_or_else(
            || format!("demo-{:x}", Sha256::digest(DEMO_PDF)),
            |path| format!("{:x}", Sha256::digest(path.as_os_str().as_encoded_bytes())),
        );
        let private_path = app
            .path()
            .app_local_data_dir()
            .map_err(|e| e.to_string())?
            .join("plans")
            .join(format!("{key}.json"));
        let (authored, baseline, mut schedule, btrack) = match &document.path {
            Some(path) => open_file(page_count, path, &private_path),
            None => {
                let (authored, baseline, plan) = plan::load(
                    page_count,
                    Sidecar::Embedded(DEMO_BTRACK),
                    None,
                    &private_path,
                );
                let schedule = Schedule::new(&authored, plan);
                (authored, baseline, schedule, None)
            }
        };
        let audience = {
            let mut state = session(&app)?;
            if state.pending.as_ref().is_none_or(|d| d.handle.id != id) {
                return Err("Another file was selected.".into());
            }
            state.pending = None;
            if let Some(path) = &document.path {
                if let Err(error) = crate::recent::remember(&app, path) {
                    schedule
                        .plan
                        .warnings
                        .push(format!("Could not save the recent files list: {error}"));
                }
            }
            state.active = Some(ActiveDeck {
                document: document.clone(),
                private_path,
                authored,
                baseline,
                btrack,
            });
            state.audience = Audience {
                id: Some(id),
                revision: state.audience.revision + 1,
                ..Audience::default()
            };
            state.audience.clone()
        };
        app.emit_to("audience", "audience-state", audience)
            .map_err(|e| e.to_string())?;
        Ok(ActivePlan {
            deck: document.handle.clone(),
            schedule,
        })
    })
    .await
}

#[tauri::command]
pub(crate) async fn eject_deck(app: AppHandle, window: WebviewWindow, id: String) -> ApiResult<()> {
    presenter(&window)?;
    background(move || {
        let mut state = session(&app)?;
        let deck = state
            .active
            .as_ref()
            .filter(|d| d.document.handle.id == id)
            .ok_or("The presentation is closed.")?;
        crate::recent::suppress_resume(&app, deck.document.path.as_deref())?;
        state.active = None;
        // A newly selected file can already be staged while this action is queued.
        state.audience = Audience {
            revision: state.audience.revision + 1,
            ..Audience::default()
        };
        let empty = state.audience.clone();
        drop(state);
        let _ = app.emit_to("audience", "audience-state", empty);
        for label in ["audience", "monitor"] {
            if let Some(window) = app.get_webview_window(label) {
                let _ = window.close();
            }
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub(crate) async fn save_plan(
    app: AppHandle,
    window: WebviewWindow,
    id: String,
    pages: Vec<Page>,
    total_seconds: Option<f64>,
) -> ApiResult<Saved> {
    presenter(&window)?;
    background(move || {
        let mut state = session(&app)?;
        let deck = state
            .active
            .as_mut()
            .filter(|d| d.document.handle.id == id)
            .ok_or("The presentation is closed.")?;
        if let Some(btrack) = &mut deck.btrack {
            return btrack.save(
                &mut deck.authored,
                &deck.private_path,
                &pages,
                total_seconds,
            );
        }
        plan::save(&deck.private_path, &deck.baseline, &pages, total_seconds)?;
        Ok(Saved {
            location: "local",
            refreshed: None,
        })
    })
    .await
}

#[tauri::command]
pub(crate) async fn export_plan(
    app: AppHandle,
    window: WebviewWindow,
    id: String,
    pages: Vec<Page>,
    total_seconds: Option<f64>,
    dialog_title: Option<String>,
) -> ApiResult<Option<String>> {
    presenter(&window)?;
    background(move || {
        let pdf_path = session(&app)?
            .active
            .as_ref()
            .filter(|d| d.document.handle.id == id)
            .ok_or("The presentation is closed.")?
            .document
            .path
            .clone();
        let destination = if let Some(path) = &pdf_path {
            path.with_extension("beamertrack.json")
        } else {
            let dialog = app
                .dialog()
                .file()
                .set_parent(&window)
                .set_title(dialog_title.as_deref().unwrap_or("Save schedule"))
                .set_file_name("demo.beamertrack.json")
                .add_filter("BeamerTrack schedule", &["json"]);
            let Some(file) = dialog.blocking_save_file() else {
                return Ok(None);
            };
            file.into_path().map_err(|e| e.to_string())?
        };
        let mut state = session(&app)?;
        let deck = state
            .active
            .as_mut()
            .filter(|d| d.document.handle.id == id)
            .ok_or("The presentation is closed.")?;
        let baseline = plan::portable::export(&destination, &deck.authored, &pages, total_seconds)?;
        if pdf_path.is_some() && deck.btrack.is_none() {
            // The adjacent file is now the baseline for subsequent private
            // autosaves, including edits that revert an exported value.
            deck.baseline = baseline;
            plan::save(&deck.private_path, &deck.baseline, &pages, total_seconds)?;
        }
        Ok(Some(
            destination
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned(),
        ))
    })
    .await
}

pub(crate) fn file_received(app: &AppHandle, path: PathBuf) {
    if let Ok(mut state) = session(app) {
        if !state.presenter_ready {
            state.startup = Some(path);
            return;
        }
    }
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || match stage_path(&app, path) {
        Ok(deck) => {
            let _ = app.emit_to("main", "deck-selected", deck);
        }
        Err(error) => {
            let _ = app.emit_to("main", "deck-error", error);
        }
    });
}
