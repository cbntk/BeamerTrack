// SPDX-License-Identifier: 0BSD
use crate::plan::Plan;
use serde::Serialize;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard};
use tauri::{AppHandle, Manager, WebviewWindow};

#[derive(Clone, Serialize)]
pub(crate) struct DeckHandle {
    pub(crate) id: String,
    pub(crate) name: String,
}

pub(crate) struct Document {
    pub(crate) handle: DeckHandle,
    pub(crate) path: Option<PathBuf>,
    pub(crate) bytes: Arc<[u8]>,
    pub(crate) media: std::sync::OnceLock<ApiResult<crate::media::Catalog>>,
}

pub(crate) struct ActiveDeck {
    pub(crate) document: Arc<Document>,
    pub(crate) private_path: PathBuf,
    pub(crate) authored: Plan,
    pub(crate) baseline: Plan,
    pub(crate) btrack: Option<crate::plan::btrack::Btrack>,
}

#[derive(Clone, Serialize)]
pub(crate) struct Audience {
    pub(crate) id: Option<String>,
    pub(crate) page: usize,
    pub(crate) black: bool,
    pub(crate) split: bool,
    pub(crate) revision: u64,
}

impl Default for Audience {
    fn default() -> Self {
        Self {
            id: None,
            page: 1,
            black: true,
            split: false,
            revision: 0,
        }
    }
}

#[derive(Default)]
pub(crate) struct Session {
    pub(crate) next_id: u64,
    pub(crate) pending: Option<Arc<Document>>,
    pub(crate) active: Option<ActiveDeck>,
    pub(crate) audience: Audience,
    pub(crate) startup: Option<PathBuf>,
    pub(crate) presenter_ready: bool,
}

pub(crate) type Storage = Mutex<Session>;
pub(crate) type ApiResult<T> = Result<T, String>;

pub(crate) fn session(app: &AppHandle) -> ApiResult<MutexGuard<'_, Session>> {
    app.state::<Storage>()
        .inner()
        .lock()
        .map_err(|_| "Session unavailable.".into())
}

pub(crate) fn presenter(window: &WebviewWindow) -> ApiResult<()> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("Only available in the presenter window.".into())
    }
}

pub(crate) async fn background<T: Send + 'static>(
    task: impl FnOnce() -> ApiResult<T> + Send + 'static,
) -> ApiResult<T> {
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|e| e.to_string())?
}
