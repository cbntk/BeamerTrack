// SPDX-License-Identifier: 0BSD
pub(crate) mod btrack;
pub(crate) mod portable;

use crate::notes::{decode_hex, extract_playtime, plain_tex};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::io::{self, Write};
use std::path::Path;
use tempfile::NamedTempFile;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
pub struct Page {
    #[serde(default)]
    pub disabled: bool,
    pub seconds: f64,
    pub notes: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    #[serde(skip)]
    pub(crate) has_latex: bool,
    pub pages: Vec<Page>,
    pub total_seconds: Option<f64>,
    pub source: String,
    pub warnings: Vec<String>,
}

fn check_seconds(n: f64) -> Result<(), String> {
    if n.is_finite() && n > 0.0 {
        Ok(())
    } else {
        Err("Speaking time must be finite and greater than zero".into())
    }
}

#[derive(Deserialize)]
struct Entry {
    #[serde(default)]
    disabled: bool,
    page: usize,
    frame: Frame,
    seconds: f64,
    notes: Option<String>,
    notes_tex_hex: Option<String>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Frame {
    Text(String),
    Number(i64),
}

#[derive(Default)]
struct FrameTiming {
    overlays: usize,
    disabled: bool,
    time: Option<f64>,
    conflict: bool,
}

fn beamer_plan(source: &str, count: usize) -> Result<Vec<PageWithFrame>, String> {
    let mut pages = Vec::new();
    for line in source
        .trim_start_matches('\u{feff}')
        .lines()
        .filter(|line| !line.trim().is_empty())
    {
        let row: Entry =
            serde_json::from_str(line).map_err(|e| format!("Line {}: {e}", pages.len() + 1))?;
        if row.page != pages.len() + 1 {
            return Err("Pages in the .btrack file must be consecutive and start at one".into());
        }
        check_seconds(row.seconds)?;
        let frame = match row.frame {
            Frame::Text(s) => s,
            Frame::Number(n) => n.to_string(),
        };
        if frame.is_empty() {
            return Err("Missing frame identifier".into());
        }
        let raw = match row.notes_tex_hex {
            Some(hex) => Some(plain_tex(&decode_hex(&hex)?)),
            None => row.notes,
        };
        let (notes, time, warnings) = match raw {
            Some(s) => {
                let (text, time, warnings) = extract_playtime(&s);
                (Some(text), time, warnings)
            }
            None => (None, None, Vec::new()),
        };
        pages.push(PageWithFrame {
            page: Page {
                disabled: row.disabled,
                seconds: row.seconds,
                notes,
            },
            frame,
            time,
            warnings,
        });
    }
    if pages.len() != count {
        return Err(format!(
            "The .btrack file has {} pages and the PDF has {count}. Recompile the presentation.",
            pages.len()
        ));
    }
    Ok(pages)
}

struct PageWithFrame {
    page: Page,
    frame: String,
    time: Option<f64>,
    warnings: Vec<String>,
}

fn import_beamer(source: &str, count: usize) -> Result<(Vec<Page>, Vec<String>), String> {
    let rows = beamer_plan(source, count)?;
    let mut frames: BTreeMap<&str, FrameTiming> = BTreeMap::new();
    let mut warnings = Vec::new();
    for (index, row) in rows.iter().enumerate() {
        warnings.extend(
            row.warnings
                .iter()
                .map(|message| format!("Slide {}: {message}", index + 1)),
        );
        let frame = frames.entry(&row.frame).or_default();
        frame.overlays += 1;
        frame.disabled |= row.page.disabled;
        if let Some(time) = row.time {
            frame.conflict |= frame.time.is_some_and(|earlier| earlier != time);
            frame.time = Some(time);
        }
    }
    for (id, frame) in &frames {
        if frame.conflict {
            warnings.push(format!("Frame {id}: overlays have conflicting playtime values. Using the frame's declared time."));
        }
    }
    let mut pages = Vec::with_capacity(rows.len());
    for row in &rows {
        let frame = &frames[row.frame.as_str()];
        let budget = if frame.conflict { None } else { frame.time };
        let seconds = budget.unwrap_or(row.page.seconds) / frame.overlays as f64;
        check_seconds(seconds)?;
        pages.push(Page {
            disabled: frame.disabled,
            seconds,
            notes: row.page.notes.clone(),
        });
    }
    check_seconds(pages.iter().map(|p| p.seconds).sum())?;
    Ok((pages, warnings))
}

#[derive(Deserialize, Serialize)]
struct Overrides {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    btrack_source: Option<String>,
    #[serde(default = "one")]
    version: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    page_count: Option<usize>,
    #[serde(default)]
    slides: Vec<Override>,
    total_seconds: Option<f64>,
    #[serde(default)]
    override_total: bool,
}
fn one() -> u32 {
    1
}

#[derive(Deserialize, Serialize)]
struct Override {
    page: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    seconds: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    notes: Option<String>,
    #[serde(default)]
    override_seconds: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    disabled: Option<bool>,
    #[serde(default)]
    override_notes: bool,
}

fn apply_overrides(plan: &mut Plan, source: &str, private: bool) -> Result<bool, String> {
    let data: Overrides = serde_json::from_str(source).map_err(|e| e.to_string())?;
    if data.version != 1 || data.page_count.is_some_and(|n| n != plan.pages.len()) {
        return Err("Incompatible schedule version or page count".into());
    }
    if let Some(n) = data.total_seconds {
        check_seconds(n)?;
    }
    let mut pages = plan.pages.clone();
    let mut seen = HashSet::new();
    let has_latex_notes = pages.iter().any(|p| p.notes.is_some());
    let mut changed = false;
    for row in data.slides {
        let index = row
            .page
            .checked_sub(1)
            .ok_or("Page numbers must be greater than zero")?;
        let page = pages
            .get_mut(index)
            .ok_or("Page number outside the presentation")?;
        if !seen.insert(index) {
            return Err(format!("Duplicate page {}", row.page));
        }
        if let Some(n) = row.seconds {
            check_seconds(n)?;
            if row.override_seconds || (!private && !has_latex_notes) {
                page.seconds = n;
                changed = true;
            }
        }
        if let Some(disabled) = row.disabled {
            page.disabled = disabled;
            changed = true;
        }
        if row.override_notes || (!private && !has_latex_notes && row.notes.is_some()) {
            page.notes = row.notes;
            changed = true;
        }
    }
    check_seconds(pages.iter().map(|p| p.seconds).sum())?;
    plan.pages = pages;
    if data.override_total || (!private && !has_latex_notes && data.total_seconds.is_some()) {
        plan.total_seconds = data.total_seconds;
        changed = true;
    }
    Ok(changed)
}

pub enum Sidecar<'a> {
    Embedded(&'a str),
    File(&'a Path),
}

impl Sidecar<'_> {
    fn read(&self) -> Result<Option<String>, String> {
        match self {
            Self::Embedded(text) => Ok(Some(text.to_string())),
            Self::File(path) => match fs::metadata(path) {
                Ok(m) if m.is_file() => fs::read_to_string(path)
                    .map(Some)
                    .map_err(|e| e.to_string()),
                Ok(_) => Err("Expected a regular file".into()),
                Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
                Err(e) => Err(e.to_string()),
            },
        }
    }
}

pub(crate) fn authored(count: usize, sidecar: Sidecar) -> Plan {
    let mut plan = Plan {
        has_latex: false,
        pages: vec![
            Page {
                disabled: false,
                seconds: 60.0,
                notes: None
            };
            count
        ],
        total_seconds: None,
        source: "Default: 60 s per slide".into(),
        warnings: Vec::new(),
    };
    match sidecar
        .read()
        .and_then(|s| s.map(|s| import_beamer(&s, count)).transpose())
    {
        Ok(Some((pages, warnings))) => {
            plan.has_latex = true;
            plan.pages = pages;
            plan.warnings = warnings;
            plan.source = "LaTeX schedule".into();
        }
        Ok(None) => (),
        Err(e) => plan
            .warnings
            .push(format!("Could not read the .btrack file: {e}")),
    }
    plan
}

/// Keep imported values as a baseline so saving a single note cannot freeze a
/// fresh LaTeX export's timings or notes on other pages.
pub fn load(
    count: usize,
    sidecar: Sidecar,
    legacy: Option<&Path>,
    private: &Path,
) -> (Plan, Plan, Plan) {
    let original = authored(count, sidecar);
    let mut plan = original.clone();
    if let Some(path) = legacy {
        load_overrides(&mut plan, path, false);
    }
    let baseline = plan.clone();
    load_overrides(&mut plan, private, true);
    (original, baseline, plan)
}

fn load_overrides(plan: &mut Plan, path: &Path, private: bool) {
    let source = if private {
        "Private edits"
    } else {
        ".beamertrack.json"
    };
    match Sidecar::File(path)
        .read()
        .and_then(|s| s.map_or(Ok(false), |s| apply_overrides(plan, &s, private)))
    {
        Ok(true) => plan.source = format!("{} · {source}", plan.source),
        Ok(false) => (),
        Err(e) => plan.warnings.push(format!("Could not load {source}: {e}")),
    }
}

fn validate(baseline: &Plan, pages: &[Page], total: Option<f64>) -> Result<(), String> {
    if pages.len() != baseline.pages.len() {
        return Err("Page count has changed".into());
    }
    if let Some(n) = total {
        check_seconds(n)?;
    }
    for page in pages {
        check_seconds(page.seconds)?;
    }
    check_seconds(pages.iter().map(|p| p.seconds).sum())
}

pub fn save(
    path: &Path,
    baseline: &Plan,
    pages: &[Page],
    total: Option<f64>,
) -> Result<(), String> {
    save_local(path, baseline, pages, total, None)
}

pub(crate) fn save_local(
    path: &Path,
    baseline: &Plan,
    pages: &[Page],
    total: Option<f64>,
    btrack_source: Option<String>,
) -> Result<(), String> {
    validate(baseline, pages, total)?;
    let mut slides = Vec::new();
    for (index, (page, base)) in pages.iter().zip(&baseline.pages).enumerate() {
        let override_seconds = page.seconds != base.seconds;
        let override_notes = page.notes != base.notes;
        if override_seconds || override_notes || page.disabled != base.disabled {
            slides.push(Override {
                page: index + 1,
                seconds: override_seconds.then_some(page.seconds),
                notes: if override_notes {
                    page.notes.clone()
                } else {
                    None
                },
                disabled: (page.disabled != base.disabled).then_some(page.disabled),
                override_seconds,
                override_notes,
            });
        }
    }
    let data = Overrides {
        btrack_source,
        version: 1,
        page_count: Some(pages.len()),
        slides,
        total_seconds: total,
        override_total: total != baseline.total_seconds,
    };
    atomic_json(path, &data)
}

fn atomic_json(path: &Path, data: &impl Serialize) -> Result<(), String> {
    let folder = path.parent().ok_or("Missing destination folder")?;
    fs::create_dir_all(folder).map_err(|e| e.to_string())?;
    let mut file = NamedTempFile::new_in(folder).map_err(|e| e.to_string())?;
    serde_json::to_writer_pretty(&mut file, data).map_err(|e| e.to_string())?;
    file.write_all(b"\n").map_err(|e| e.to_string())?;
    file.flush()
        .and_then(|_| file.as_file().sync_all())
        .map_err(|e| e.to_string())?;
    file.persist(path).map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    const OVERLAYS: &str = r#"{"page":1,"frame":"a","seconds":60,"notes":"playtime=01:30\nFirst overlay"}
{"page":2,"frame":"a","seconds":60,"notes":"Second overlay"}
{"page":3,"frame":2,"seconds":12}"#;
    #[test]
    fn overlay_budget_is_counted_once() {
        let (pages, warnings) = import_beamer(OVERLAYS, 3).unwrap();
        assert!(warnings.is_empty());
        assert_eq!(
            pages.iter().map(|p| p.seconds).collect::<Vec<_>>(),
            [45., 45., 12.]
        );
        assert_eq!(pages[0].notes.as_deref(), Some("First overlay"));
        assert_eq!(pages[2].notes, None);
    }
    #[test]
    fn broken_sidecars_fall_back_atomically() {
        let private = tempfile::tempdir().unwrap();
        let (original, _, plan) = load(
            4,
            Sidecar::Embedded(OVERLAYS),
            None,
            &private.path().join("prefs"),
        );
        assert!(!original.has_latex);
        assert_eq!(plan.pages[0].seconds, 60.);
        assert_eq!(plan.warnings.len(), 1);
    }
    #[test]
    fn private_edits_survive_reopen_and_other_imported_values_can_change() {
        let dir = tempfile::tempdir().unwrap();
        let private = dir.path().join("prefs");
        let (_, base, mut plan) = load(3, Sidecar::Embedded(OVERLAYS), None, &private);
        plan.pages[0].notes = Some(String::new());
        save(&private, &base, &plan.pages, Some(300.)).unwrap();
        let source = OVERLAYS.replace("01:30", "01:00");
        let (original, _, edited) = load(3, Sidecar::Embedded(&source), None, &private);
        assert!(original.has_latex);
        assert_eq!(original.pages[0].notes.as_deref(), Some("First overlay"));
        assert_eq!(edited.pages[0].seconds, 30.);
        assert_eq!(edited.pages[0].notes.as_deref(), Some(""));
        assert_eq!(edited.total_seconds, Some(300.));
        assert!(save(&private, &base, &plan.pages, Some(-1.)).is_err());
    }
}
