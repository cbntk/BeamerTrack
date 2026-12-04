// SPDX-License-Identifier: 0BSD
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod audience;
mod documents;
mod languages;
mod media;
mod notes;
mod plan;
mod recent;
mod session;
mod time_monitor;

use documents::{file_received, is_pdf};
use session::Session;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{DragDropEvent, Emitter, Manager, WindowEvent};

fn main() {
    let context = tauri::generate_context!();
    // GTK uses the program name for the Wayland app ID. Independent launches
    // keep their own event loops, even when two PDFs open on the same desktop.
    #[cfg(target_os = "linux")]
    gtk::glib::set_prgname(Some(context.config().identifier.as_str()));
    let state = Session {
        startup: std::env::args_os()
            .skip(1)
            .map(PathBuf::from)
            .find(|path| is_pdf(path)),
        ..Session::default()
    };
    let app = tauri::Builder::default()
        .manage(Mutex::new(state))
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            if let (Some(window), Some(icon)) =
                (app.get_webview_window("main"), app.default_window_icon())
            {
                window.set_icon(icon.clone())?;
            }
            Ok(())
        })
        .on_window_event(|window, event| match (window.label(), event) {
            ("main", WindowEvent::DragDrop(DragDropEvent::Drop { paths, .. })) => {
                if let Some(path) = paths.iter().find(|path| is_pdf(path)) {
                    file_received(window.app_handle(), path.clone());
                }
            }
            ("main", WindowEvent::Destroyed) => {
                for label in ["audience", "monitor"] {
                    if let Some(child) = window.get_webview_window(label) {
                        let _ = child.close();
                    }
                }
            }
            ("monitor", WindowEvent::Destroyed) => {
                let _ = window.emit_to("main", "monitor-closed", ());
            }
            ("audience", WindowEvent::Destroyed) => {
                let _ = window.emit_to("main", "audience-open", false);
            }
            _ => (),
        })
        .invoke_handler(tauri::generate_handler![
            documents::open_deck,
            documents::open_demo,
            documents::eject_deck,
            media::page_media,
            media::media_bytes,
            documents::open_recent_deck,
            recent::recent_decks,
            recent::clear_recent_decks,
            languages::list_languages,
            languages::import_language,
            languages::show_languages_folder,
            time_monitor::toggle_time_monitor,
            audience::output_screens,
            audience::move_audience,
            documents::startup_deck,
            documents::get_pdf,
            documents::activate_deck,
            documents::save_plan,
            documents::export_plan,
            audience::audience_state,
            audience::set_audience_page,
            audience::open_audience,
            audience::close_audience,
            documents::export_latex_package
        ])
        .build(context)
        .expect("Could not start BeamerTrack");
    app.run(|_app, _event| {
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Opened { urls } = _event {
            if let Some(path) = urls
                .into_iter()
                .filter_map(|u| u.to_file_path().ok())
                .find(|p| is_pdf(p))
            {
                file_received(_app, path);
            }
        }
    });
}
