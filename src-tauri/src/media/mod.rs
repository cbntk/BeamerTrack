// SPDX-License-Identifier: 0BSD
mod animation;
mod pdf;
mod video;

use crate::session::{background, session, ApiResult, Document};
use lopdf::Document as Pdf;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;
use std::sync::Arc;
use tauri::AppHandle;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MediaInfo {
    id: String,
    kind: &'static str,
    rect: [f64; 4],
    mime: &'static str,
    fps: f64,
    frame_count: usize,
    autoplay: bool,
    #[serde(rename = "loop")]
    looping: bool,
    initial_frame: i64,
}

enum Asset {
    Video {
        mime: &'static str,
        source: video::Video,
    },
    Animation(animation::Animation),
}

struct Placed {
    rect: [f64; 4],
    asset: Asset,
}

impl Placed {
    fn info(&self, index: usize) -> MediaInfo {
        let mut info = MediaInfo {
            id: index.to_string(),
            kind: "video",
            rect: self.rect,
            mime: "video/mp4",
            fps: 0.,
            frame_count: 0,
            autoplay: false,
            looping: false,
            initial_frame: 0,
        };
        match &self.asset {
            Asset::Video { mime, .. } => info.mime = mime,
            Asset::Animation(anim) => {
                info.kind = "animation";
                info.mime = "application/pdf";
                info.frame_count = anim.frames.len();
                info.fps = anim.fps;
                info.autoplay = anim.autoplay;
                info.looping = anim.looping;
                info.initial_frame = anim.initial;
            }
        }
        info
    }
}

#[derive(Deserialize)]
struct SidecarVideo {
    file: String,
    rect: [f64; 4],
}
#[derive(Deserialize)]
struct SidecarPage {
    page: u32,
    #[serde(default)]
    videos: Vec<SidecarVideo>,
}
#[derive(Deserialize)]
struct Sidecar {
    version: Option<u32>,
    slides: Vec<SidecarPage>,
}

fn sidecar_videos(path: Option<&Path>) -> BTreeMap<u32, Vec<SidecarVideo>> {
    let Some(path) = path.map(|p| p.with_extension("beamertrack.json")) else {
        return BTreeMap::new();
    };
    if !path.is_file() {
        return BTreeMap::new();
    }
    fs::read(&path)
        .ok()
        .and_then(|b| serde_json::from_slice::<Sidecar>(&b).ok())
        .filter(|s| s.version.unwrap_or(1) == 1)
        .map(|s| s.slides.into_iter().map(|p| (p.page, p.videos)).collect())
        .unwrap_or_default()
}

pub(crate) struct Catalog {
    pdf: Pdf,
    pages: BTreeMap<u32, Vec<Placed>>,
}

impl Catalog {
    fn load(bytes: &[u8], path: Option<&Path>) -> ApiResult<Self> {
        let pdf =
            Pdf::load_mem(bytes).map_err(|e| format!("Could not read media information: {e}"))?;
        let mut sidecar = sidecar_videos(path);
        let mut pages = BTreeMap::new();
        for (page, id) in pdf.get_pages() {
            let mut assets = Vec::new();
            if let Some(geometry) = pdf::Geometry::from_page(&pdf, id) {
                let annotations = pdf.get_page_annotations(id).unwrap_or_default();
                for &annotation in &annotations {
                    let Some((mime, source)) = video::annotation(&pdf, annotation) else {
                        continue;
                    };
                    if let Some(rect) = pdf::resolved(&pdf, annotation, &[b"Rect"])
                        .and_then(pdf::numbers)
                        .and_then(|r| geometry.annotation_rect(r))
                    {
                        assets.push(Placed {
                            rect,
                            asset: Asset::Video { mime, source },
                        });
                    }
                }
                assets.extend(
                    animation::find(&pdf, &annotations, &geometry)
                        .into_iter()
                        .map(|(rect, anim)| Placed {
                            rect,
                            asset: Asset::Animation(anim),
                        }),
                );
                for video in sidecar.remove(&page).unwrap_or_default() {
                    if let (Some(mime), Some(rect)) =
                        (video::mime(&video.file), geometry.sidecar_rect(video.rect))
                    {
                        let source = video::Video::Linked(video.file);
                        if !assets.iter().any(|a| {
                            a.rect == rect
                                && matches!(&a.asset,Asset::Video{source:s,..} if s==&source)
                        }) {
                            assets.push(Placed {
                                rect,
                                asset: Asset::Video { mime, source },
                            });
                        }
                    }
                }
            }
            pages.insert(page, assets);
        }
        Ok(Self { pdf, pages })
    }

    fn for_deck(deck: &Document) -> ApiResult<&Self> {
        deck.media
            .get_or_init(|| Self::load(&deck.bytes, deck.path.as_deref()))
            .as_ref()
            .map_err(Clone::clone)
    }

    fn bytes(&self, page: u32, index: usize, path: Option<&Path>) -> ApiResult<Vec<u8>> {
        let entry = self
            .pages
            .get(&page)
            .and_then(|list| list.get(index))
            .ok_or("Media item not found.")?;
        match &entry.asset {
            Asset::Video { source, mime } => video::read(source, &self.pdf, path, mime),
            Asset::Animation(anim) => animation::frame_pdf(&self.pdf, anim),
        }
    }
}

fn active(app: &AppHandle, id: &str) -> ApiResult<Arc<Document>> {
    session(app)?
        .active
        .as_ref()
        .filter(|d| d.document.handle.id == id)
        .map(|d| d.document.clone())
        .ok_or_else(|| "The presentation is closed.".into())
}

#[tauri::command]
pub(crate) async fn page_media(app: AppHandle, id: String, page: u32) -> ApiResult<Vec<MediaInfo>> {
    let deck = active(&app, &id)?;
    background(move || {
        let catalog = Catalog::for_deck(&deck)?;
        let entries = catalog.pages.get(&page).ok_or("Invalid page number.")?;
        Ok(entries.iter().enumerate().map(|(i, a)| a.info(i)).collect())
    })
    .await
}

#[tauri::command]
pub(crate) async fn media_bytes(
    app: AppHandle,
    id: String,
    page: u32,
    asset_id: String,
) -> ApiResult<tauri::ipc::Response> {
    let deck = active(&app, &id)?;
    let index = asset_id
        .parse::<usize>()
        .map_err(|_| "Invalid media identifier.")?;
    background(move || {
        let bytes = Catalog::for_deck(&deck)?.bytes(page, index, deck.path.as_deref())?;
        Ok(tauri::ipc::Response::new(bytes))
    })
    .await
}

#[cfg(test)]
mod tests;
