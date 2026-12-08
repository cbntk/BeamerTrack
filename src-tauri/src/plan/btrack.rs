// SPDX-License-Identifier: 0BSD
use super::{atomic_json, authored, load, save_local, validate, Overrides, Page, Plan, Sidecar};
use serde::Serialize;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tempfile::NamedTempFile;

pub(crate) struct Btrack {
    path: PathBuf,
    source: String,
    modified: SystemTime,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Schedule {
    #[serde(flatten)]
    pub(crate) plan: Plan,
    pub(crate) latex_pages: Option<Vec<Page>>,
    pub(crate) legacy_plan: Option<Plan>,
}

impl Schedule {
    pub(crate) fn new(original: &Plan, plan: Plan) -> Self {
        Self {
            plan,
            latex_pages: original.has_latex.then(|| original.pages.clone()),
            legacy_plan: None,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Saved {
    pub(crate) location: &'static str,
    pub(crate) refreshed: Option<Schedule>,
}

fn rows(source: &str) -> impl Iterator<Item = &str> {
    source
        .trim_start_matches('\u{feff}')
        .lines()
        .filter(|line| !line.trim().is_empty())
}

fn effective(original: &Plan, source: &str) -> Result<Plan, String> {
    let mut result = original.clone();
    for (index, line) in rows(source).enumerate() {
        let row: Value = serde_json::from_str(line).map_err(|e| e.to_string())?;
        let Some(value) = row.get("app_override") else {
            continue;
        };
        let fields = value.as_object().ok_or("Invalid slide entry")?;
        let page = &mut result.pages[index];
        if let Some(value) = fields.get("seconds") {
            page.seconds = value.as_f64().ok_or("Invalid slide duration.")?;
        }
        if let Some(value) = fields.get("disabled") {
            page.disabled = value.as_bool().ok_or("Invalid slide entry")?;
        }
        if let Some(value) = fields.get("notes") {
            page.notes = serde_json::from_value(value.clone()).map_err(|e| e.to_string())?;
        }
        if index == 0 {
            if let Some(value) = fields.get("total_seconds") {
                result.total_seconds = Some(value.as_f64().ok_or("Invalid slide duration.")?);
            }
        }
    }
    validate(original, &result.pages, result.total_seconds)?;
    Ok(result)
}

fn set_field(fields: &mut Map<String, Value>, key: &str, value: Option<Value>) {
    if let Some(value) = value {
        fields.insert(key.into(), value);
    } else {
        fields.remove(key);
    }
}

impl Btrack {
    pub(crate) fn open(
        path: &Path,
        source: String,
        original: &Plan,
        legacy: Plan,
        private: &Path,
    ) -> Result<(Self, Schedule), String> {
        let plan = effective(original, &source)?;
        let modified = fs::metadata(path)
            .and_then(|m| m.modified())
            .map_err(|e| e.to_string())?;
        let fallback = private.with_extension("readonly.json");
        let marker = |path: &Path| {
            fs::read_to_string(path)
                .ok()
                .and_then(|s| serde_json::from_str::<Overrides>(&s).ok())
                .and_then(|o| o.btrack_source)
        };
        let mut schedule = Schedule::new(original, plan.clone());
        if marker(&fallback).is_some_and(|mark| mark == fingerprint(&source, modified)) {
            super::load_overrides(&mut schedule.plan, &fallback, true);
            schedule
                .plan
                .warnings
                .push("The .btrack is read-only. Changes are saved locally.".into());
        } else if marker(private).is_none()
            && plan.pages == original.pages
            && plan.total_seconds.is_none()
            && (legacy.pages != original.pages || legacy.total_seconds.is_some())
        {
            schedule.legacy_plan = Some(legacy);
        }
        Ok((
            Self {
                path: path.into(),
                source,
                modified,
            },
            schedule,
        ))
    }

    fn render(
        &self,
        original: &Plan,
        pages: &[Page],
        total: Option<f64>,
    ) -> Result<String, String> {
        let mut output = String::new();
        for (i, line) in rows(&self.source).enumerate() {
            let mut row: Map<String, Value> =
                serde_json::from_str(line).map_err(|e| e.to_string())?;
            let old = row.get("app_override");
            let mut edits = old.and_then(Value::as_object).cloned().unwrap_or_default();
            let page = &pages[i];
            let base = &original.pages[i];
            set_field(
                &mut edits,
                "seconds",
                (page.seconds != base.seconds).then(|| json!(page.seconds)),
            );
            set_field(
                &mut edits,
                "disabled",
                (page.disabled != base.disabled).then(|| json!(page.disabled)),
            );
            set_field(
                &mut edits,
                "notes",
                (page.notes != base.notes).then(|| json!(page.notes)),
            );
            if i == 0 {
                set_field(&mut edits, "total_seconds", total.map(|n| json!(n)));
            }
            let updated = (!edits.is_empty()).then_some(Value::Object(edits));
            if updated.as_ref() == old {
                output.push_str(line);
            } else {
                set_field(&mut row, "app_override", updated);
                output.push_str(&serde_json::to_string(&row).map_err(|e| e.to_string())?);
            }
            output.push('\n');
        }
        Ok(output)
    }

    pub(crate) fn save(
        &mut self,
        original: &mut Plan,
        private: &Path,
        pages: &[Page],
        total: Option<f64>,
    ) -> Result<Saved, String> {
        validate(original, pages, total)?;
        // Serialize BeamerTrack writers, including separate presenter processes.
        fs::create_dir_all(private.parent().ok_or("Missing destination folder")?)
            .map_err(|e| e.to_string())?;
        let lock = File::options()
            .create(true)
            .truncate(false)
            .write(true)
            .open(private.with_extension("lock"))
            .map_err(|e| e.to_string())?;
        lock.lock().map_err(|e| e.to_string())?;
        let current = match fs::read_to_string(&self.path) {
            Ok(data) => data,
            Err(e) if e.kind() == io::ErrorKind::NotFound => {
                return Ok(Saved {
                    location: "reopen",
                    refreshed: None,
                })
            }
            Err(e) => return Err(e.to_string()),
        };
        let modified = fs::metadata(&self.path)
            .and_then(|m| m.modified())
            .map_err(|e| e.to_string())?;
        if current != self.source || modified != self.modified {
            let fresh = authored(pages.len(), Sidecar::Embedded(&current));
            if !fresh.has_latex {
                return Ok(Saved {
                    location: "reopen",
                    refreshed: None,
                });
            }
            let Ok(plan) = effective(&fresh, &current) else {
                return Ok(Saved {
                    location: "reopen",
                    refreshed: None,
                });
            };
            self.source = current;
            self.modified = modified;
            *original = fresh;
            return Ok(Saved {
                location: "reloaded",
                refreshed: Some(Schedule::new(original, plan)),
            });
        }

        let output = self.render(original, pages, total)?;
        let write = || -> io::Result<()> {
            let permissions = fs::metadata(&self.path)?.permissions();
            if permissions.readonly() {
                return Err(io::ErrorKind::PermissionDenied.into());
            }
            let mut temp = NamedTempFile::new_in(self.path.parent().unwrap())?;
            temp.write_all(output.as_bytes())?;
            temp.as_file().set_permissions(permissions)?;
            temp.as_file().sync_all()?;
            if fs::metadata(&self.path)?.modified()? != modified
                || fs::read_to_string(&self.path)? != current
            {
                return Err(io::Error::other(
                    "The .btrack changed during saving. Try again.",
                ));
            }
            temp.persist(&self.path)?;
            Ok(())
        };
        if output != self.source {
            match write() {
                Ok(()) => {
                    self.source = output;
                    self.modified = fs::metadata(&self.path)
                        .and_then(|m| m.modified())
                        .map_err(|e| e.to_string())?;
                }
                Err(e)
                    if matches!(
                        e.kind(),
                        io::ErrorKind::PermissionDenied | io::ErrorKind::ReadOnlyFilesystem
                    ) =>
                {
                    let disk = effective(original, &self.source)?;
                    save_local(
                        &private.with_extension("readonly.json"),
                        &disk,
                        pages,
                        total,
                        Some(fingerprint(&self.source, modified)),
                    )?;
                    return Ok(Saved {
                        location: "readonly",
                        refreshed: None,
                    });
                }
                Err(e) => return Err(e.to_string()),
            }
        }
        let fallback = private.with_extension("readonly.json");
        if fallback.exists() {
            fs::remove_file(fallback).map_err(|e| e.to_string())?;
        }
        // A successful save retires the old lookup without deleting existing private notes.
        if private.exists() || self.path.with_extension("beamertrack.json").exists() {
            let mut metadata: Map<String, Value> = match fs::read_to_string(private) {
                Ok(data) => serde_json::from_str(&data).map_err(|e| e.to_string())?,
                Err(e) if e.kind() == io::ErrorKind::NotFound => Map::new(),
                Err(e) => return Err(e.to_string()),
            };
            if metadata.get("btrack_source").and_then(Value::as_str) != Some("managed") {
                metadata.insert("btrack_source".into(), json!("managed"));
                atomic_json(private, &metadata)?;
            }
        }
        Ok(Saved {
            location: "btrack",
            refreshed: None,
        })
    }
}

fn fingerprint(source: &str, modified: SystemTime) -> String {
    let nanos = modified
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    format!("{nanos}-{:x}", Sha256::digest(source.as_bytes()))
}

pub(crate) fn open_file(
    count: usize,
    pdf: &Path,
    private: &Path,
) -> (Plan, Plan, Schedule, Option<Btrack>) {
    let path = pdf.with_extension("btrack");
    let source = fs::read_to_string(&path).ok();
    let sidecar = source
        .as_deref()
        .map(Sidecar::Embedded)
        .unwrap_or(Sidecar::File(&path));
    let (original, baseline, legacy) = load(
        count,
        sidecar,
        Some(&pdf.with_extension("beamertrack.json")),
        private,
    );
    let mut schedule = Schedule::new(&original, legacy.clone());
    if let Some(source) = source.filter(|_| original.has_latex) {
        match Btrack::open(&path, source, &original, legacy, private) {
            Ok((file, loaded)) => return (original, baseline, loaded, Some(file)),
            Err(e) => schedule.plan.warnings.push(e),
        }
    }
    (original, baseline, schedule, None)
}

#[cfg(test)]
mod tests {
    use super::*;
    const TEX: &str = r#"{"page":1,"frame":1,"seconds":20,"notes_tex_hex":"41","extra":"keep"}
{"page":2,"frame":2,"seconds":60,"disabled":true,"notes":"Backup"}
{"page":3,"frame":2,"seconds":60,"disabled":true}
"#;

    #[test]
    fn overrides_round_trip_reset_and_yield_to_recompilation() {
        let dir = tempfile::tempdir().unwrap();
        let pdf = dir.path().join("demo.pdf");
        let path = pdf.with_extension("btrack");
        let private = dir.path().join("private.json");
        fs::write(&path, TEX).unwrap();
        let (mut original, _, schedule, file) = open_file(3, &pdf, &private);
        let mut file = file.unwrap();
        assert_eq!(original.pages[1].seconds, 30.);
        let mut edited = schedule.plan.pages;
        edited[0].notes = Some(String::new());
        edited[1].disabled = false;
        edited[1].seconds = 40.;
        edited[1].notes = Some("質問\nFrage?".into());
        file.save(&mut original, &private, &edited, Some(1500.))
            .unwrap();
        let raw = fs::read_to_string(&path).unwrap();
        let data: Vec<Value> = rows(&raw)
            .map(|s| serde_json::from_str(s).unwrap())
            .collect();
        assert_eq!(data[0]["extra"], "keep");
        assert_eq!(data[0]["notes_tex_hex"], "41");
        assert_eq!(data[1]["seconds"], 60);
        assert_eq!(data[1]["app_override"]["disabled"], false);
        assert_eq!(data[0]["app_override"]["notes"], "");
        assert!(data[2].get("app_override").is_none());
        let (_, _, reopened, _) = open_file(3, &pdf, &private);
        assert_eq!(reopened.plan.pages, edited);
        assert_eq!(reopened.plan.total_seconds, Some(1500.));
        assert_eq!(reopened.latex_pages.unwrap(), original.pages);

        let defaults = original.pages.clone();
        file.save(&mut original, &private, &defaults, None).unwrap();
        assert!(!fs::read_to_string(&path).unwrap().contains("app_override"));
        file.save(&mut original, &private, &edited, Some(1500.))
            .unwrap();
        let new_source = TEX.replace("Backup", "Updated source");
        fs::write(&path, &new_source).unwrap();
        let result = file.save(&mut original, &private, &edited, None).unwrap();
        assert_eq!(
            result.refreshed.unwrap().plan.pages[1].notes.as_deref(),
            Some("Updated source")
        );
        assert_eq!(fs::read_to_string(&path).unwrap(), new_source);
    }

    #[test]
    fn read_only_fallback_is_bound_to_source_and_legacy_notes_require_opt_in() {
        let dir = tempfile::tempdir().unwrap();
        let pdf = dir.path().join("demo.pdf");
        let path = pdf.with_extension("btrack");
        let private = dir.path().join("private.json");
        fs::write(&path, TEX).unwrap();
        fs::write(
            &private,
            r#"{"slides":[{"page":1,"notes":"Private","override_notes":true}]}"#,
        )
        .unwrap();
        let (mut original, _, before, file) = open_file(3, &pdf, &private);
        assert_eq!(before.plan.pages[0].notes.as_deref(), Some("A"));
        assert_eq!(
            before.legacy_plan.unwrap().pages[0].notes.as_deref(),
            Some("Private")
        );
        let mut pages = original.pages.clone();
        pages[1].disabled = false;
        pages[1].notes = Some("Local only".into());
        let permissions = fs::metadata(&path).unwrap().permissions();
        let mut readonly = permissions.clone();
        readonly.set_readonly(true);
        fs::set_permissions(&path, readonly).unwrap();
        let result = file
            .unwrap()
            .save(&mut original, &private, &pages, None)
            .unwrap();
        assert_eq!(result.location, "readonly");
        assert_eq!(fs::read_to_string(&path).unwrap(), TEX);
        assert_eq!(open_file(3, &pdf, &private).2.plan.pages, pages);
        fs::set_permissions(&path, permissions).unwrap();
        fs::write(&path, TEX.replace("Backup", "New build")).unwrap();
        let fresh = open_file(3, &pdf, &private).2;
        assert!(fresh.plan.pages[1].disabled);
        assert_eq!(fresh.plan.pages[1].notes.as_deref(), Some("New build"));
    }
}
