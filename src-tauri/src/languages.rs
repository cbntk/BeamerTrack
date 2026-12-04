// SPDX-License-Identifier: 0BSD
use crate::session::{background, presenter, ApiResult};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;
use tauri::{AppHandle, Manager, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use tempfile::NamedTempFile;

const GERMAN: &str = include_str!("../../frontend/locales/de.json");
static CODE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[a-z]{2,3}([-_][A-Za-z0-9]{2,8})?$").unwrap());
static FIELD: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\{[a-zA-Z_][a-zA-Z_0-9]*\}").unwrap());

#[derive(Serialize, Deserialize)]
pub(crate) struct Pack {
    code: String,
    name: String,
    translations: BTreeMap<String, String>,
}

fn read_pack(path: &Path) -> ApiResult<Pack> {
    let meta = fs::metadata(path).map_err(|e| e.to_string())?;
    if !meta.is_file() || meta.len() > 2_000_000 {
        return Err("Select a JSON file of up to 2 MB.".into());
    }
    let pack: Pack = serde_json::from_slice(&fs::read(path).map_err(|e| e.to_string())?)
        .map_err(|e| format!("Invalid language pack: {e}"))?;
    if !CODE.is_match(&pack.code) || pack.name.trim().is_empty() || pack.name.chars().count() > 100
    {
        return Err("Invalid language code or name.".into());
    }
    fn fields(text: &str) -> BTreeSet<&str> {
        FIELD.find_iter(text).map(|m| m.as_str()).collect()
    }
    for (key, value) in &pack.translations {
        if fields(key) != fields(value) {
            return Err(format!("Translation placeholders do not match: {key}"));
        }
    }
    Ok(pack)
}

fn write_new(folder: &Path, pack: &Pack) -> ApiResult<()> {
    let mut file = NamedTempFile::new_in(folder).map_err(|e| e.to_string())?;
    serde_json::to_writer_pretty(&mut file, pack).map_err(|e| e.to_string())?;
    file.persist_noclobber(folder.join(format!("{}.json", pack.code)))
        .map_err(|e| e.to_string())?;
    Ok(())
}

fn folder(app: &AppHandle) -> ApiResult<PathBuf> {
    let path = app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("languages");
    fs::create_dir_all(&path).map_err(|e| e.to_string())?;
    Ok(path)
}

fn list(path: &Path) -> ApiResult<Vec<Pack>> {
    let de: Pack = serde_json::from_str(GERMAN).map_err(|e| e.to_string())?;
    let en = Pack {
        code: "en".into(),
        name: "English".into(),
        translations: de
            .translations
            .keys()
            .map(|k| (k.clone(), k.clone()))
            .collect(),
    };
    let mut packs = BTreeMap::new();
    for mut base in [de, en] {
        let path_to_base = path.join(format!("{}.json", base.code));
        if !path_to_base.exists() {
            let _ = write_new(path, &base);
        }
        if let Ok(overrides) = read_pack(&path_to_base) {
            if base.code == overrides.code {
                base.name = overrides.name;
                base.translations.extend(overrides.translations);
            }
        }
        packs.insert(base.code.clone(), base);
    }
    let mut files: Vec<_> = fs::read_dir(path)
        .map_err(|e| e.to_string())?
        .flatten()
        .map(|e| e.path())
        .collect();
    files.sort();
    for file in files.iter().filter(|p| {
        p.extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("json"))
    }) {
        if let Ok(pack) = read_pack(file) {
            packs.entry(pack.code.clone()).or_insert(pack);
        }
    }
    Ok(packs.into_values().collect())
}

#[tauri::command]
pub(crate) fn list_languages(app: AppHandle, window: WebviewWindow) -> ApiResult<Vec<Pack>> {
    if !matches!(window.label(), "main" | "monitor") {
        return Err("Language settings are private.".into());
    }
    list(&folder(&app)?)
}

#[tauri::command]
pub(crate) async fn import_language(
    app: AppHandle,
    window: WebviewWindow,
    dialog_title: Option<String>,
) -> ApiResult<Option<String>> {
    presenter(&window)?;
    background(move || {
        let Some(file) = app
            .dialog()
            .file()
            .set_parent(&window)
            .set_title(dialog_title.as_deref().unwrap_or("Import language pack"))
            .add_filter("JSON", &["json"])
            .blocking_pick_file()
        else {
            return Ok(None);
        };
        let pack = read_pack(&file.into_path().map_err(|e| e.to_string())?)?;
        let folder = folder(&app)?;
        if list(&folder)?.iter().any(|p| p.code == pack.code) {
            return Err("Language code is already installed.".into());
        }
        write_new(&folder, &pack)?;
        Ok(Some(pack.code))
    })
    .await
}

#[tauri::command]
pub(crate) fn show_languages_folder(app: AppHandle, window: WebviewWindow) -> ApiResult<()> {
    presenter(&window)?;
    #[cfg(target_os = "linux")]
    let command = "xdg-open";
    #[cfg(target_os = "macos")]
    let command = "open";
    #[cfg(windows)]
    let command = "explorer.exe";
    let path = folder(&app)?;
    let mut child = std::process::Command::new(command)
        .arg(path)
        .spawn()
        .map_err(|e| e.to_string())?;
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reads_old_format_and_preserves_installed_packs() {
        let folder = tempfile::tempdir().unwrap();
        let packs = list(folder.path()).unwrap();
        assert_eq!(packs.len(), 2);
        let source = folder.path().join("custom.json");
        fs::write(&source, r#"{"code":"fr","name":"Français","translations":{"Slide {page}":"Diapositive {page}"}}"#).unwrap();
        assert_eq!(list(folder.path()).unwrap().len(), 3);
        fs::write(
            &source,
            r#"{"code":"fr","name":"Français","translations":{"Slide {page}":"Diapositive"}}"#,
        )
        .unwrap();
        assert!(read_pack(&source).is_err());
    }
}
