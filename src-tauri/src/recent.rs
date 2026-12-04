// SPDX-License-Identifier: 0BSD
use crate::session::{presenter, ApiResult};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, WebviewWindow};
use tempfile::NamedTempFile;

#[derive(Default, Deserialize, Serialize)]
struct Recent {
    paths: Vec<PathBuf>,
    resume: Option<PathBuf>,
}

fn read(file: &Path) -> ApiResult<Recent> {
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Stored {
        Current(Recent),
        Previous(Vec<PathBuf>),
    }
    match fs::read(file) {
        Ok(data) => match serde_json::from_slice(&data).map_err(|e| e.to_string())? {
            Stored::Current(recent) => Ok(recent),
            Stored::Previous(paths) => Ok(Recent {
                resume: paths.first().cloned(),
                paths,
            }),
        },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Recent::default()),
        Err(e) => Err(e.to_string()),
    }
}

fn file(app: &AppHandle) -> ApiResult<PathBuf> {
    Ok(app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("recent.json"))
}

fn update(file: &Path, change: impl FnOnce(&mut Recent)) -> ApiResult<()> {
    let dir = file.parent().unwrap();
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    // Two independently opened presentations share the same recent-file list.
    let lock = fs::File::options()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(dir.join("recent.lock"))
        .map_err(|e| e.to_string())?;
    lock.lock().map_err(|e| e.to_string())?;
    let mut recent = read(file)?;
    change(&mut recent);
    let mut temp = NamedTempFile::new_in(dir).map_err(|e| e.to_string())?;
    serde_json::to_writer(&mut temp, &recent).map_err(|e| e.to_string())?;
    temp.persist(file).map_err(|e| e.to_string())?;
    Ok(())
}

pub(crate) fn paths(app: &AppHandle) -> ApiResult<Vec<PathBuf>> {
    Ok(read(&file(app)?)?.paths)
}

pub(crate) fn resume(app: &AppHandle) -> ApiResult<Option<PathBuf>> {
    Ok(read(&file(app)?)?.resume.filter(|p| p.is_file()))
}

pub(crate) fn remember(app: &AppHandle, path: &Path) -> ApiResult<()> {
    update(&file(app)?, |recent| {
        recent.paths.retain(|p| p != path);
        recent.paths.insert(0, path.to_owned());
        recent.paths.truncate(8);
        recent.resume = Some(path.to_owned());
    })
}

pub(crate) fn suppress_resume(app: &AppHandle, path: Option<&Path>) -> ApiResult<()> {
    update(&file(app)?, |recent| {
        if path.is_none() || recent.resume.as_deref() == path {
            recent.resume = None;
        }
    })
}

#[tauri::command]
pub(crate) fn recent_decks(app: AppHandle, window: WebviewWindow) -> ApiResult<Vec<PathBuf>> {
    presenter(&window)?;
    paths(&app)
}

#[tauri::command]
pub(crate) fn clear_recent_decks(app: AppHandle, window: WebviewWindow) -> ApiResult<()> {
    presenter(&window)?;
    update(&file(&app)?, |recent| *recent = Recent::default())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn old_list_survives_ejection_without_reopening_on_startup() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("recent.json");
        fs::write(&file, r#"["talk.pdf","other.pdf"]"#).unwrap();
        assert_eq!(read(&file).unwrap().resume, Some("talk.pdf".into()));
        update(&file, |recent| recent.resume = None).unwrap();
        let stored = read(&file).unwrap();
        assert!(stored.resume.is_none());
        assert_eq!(
            stored.paths,
            vec![PathBuf::from("talk.pdf"), PathBuf::from("other.pdf")]
        );
    }
}
