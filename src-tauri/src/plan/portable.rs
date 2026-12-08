// SPDX-License-Identifier: 0BSD
use super::{apply_overrides, atomic_json, validate, Page, Plan, Sidecar};
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;
use std::path::Path;

/// Merge into the old app's schema. Only the time, note and override fields
/// belong to this editor; media entries and other extension fields survive.
pub(crate) fn export(
    path: &Path,
    authored: &Plan,
    pages: &[Page],
    total: Option<f64>,
) -> Result<Plan, String> {
    validate(authored, pages, total)?;
    let mut root = match Sidecar::File(path).read()? {
        Some(text) => {
            apply_overrides(&mut authored.clone(), &text, false)?;
            serde_json::from_str::<Map<String, Value>>(&text).map_err(|e| e.to_string())?
        }
        None => Map::new(),
    };
    let mut previous = BTreeMap::new();
    if let Some(slides) = root.remove("slides") {
        let Value::Array(rows) = slides else {
            return Err("Invalid slide list".into());
        };
        for row in rows {
            let Value::Object(object) = row else {
                return Err("Invalid slide entry".into());
            };
            let index = object
                .get("page")
                .and_then(Value::as_u64)
                .ok_or("Invalid page number")?;
            previous.insert(index as usize, object);
        }
    }

    let mut rows = Vec::with_capacity(pages.len());
    for (i, (page, source)) in pages.iter().zip(&authored.pages).enumerate() {
        let index = i + 1;
        let mut row = previous.remove(&index).unwrap_or_default();
        row.insert("page".into(), json!(index));
        row.insert("seconds".into(), json!(page.seconds));
        row.insert("disabled".into(), json!(page.disabled));
        row.insert("notes".into(), json!(page.notes));
        row.insert(
            "override_seconds".into(),
            json!(page.seconds != source.seconds),
        );
        row.insert("override_notes".into(), json!(page.notes != source.notes));
        rows.push(Value::Object(row));
    }
    root.insert("version".into(), json!(1));
    root.insert("total_seconds".into(), json!(total));
    root.insert(
        "override_total".into(),
        json!(total != authored.total_seconds),
    );
    root.insert("slides".into(), Value::Array(rows));
    atomic_json(path, &root)?;

    let mut baseline = authored.clone();
    baseline.pages = pages.to_vec();
    baseline.total_seconds = total;
    Ok(baseline)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::plan::{authored, load};
    use std::fs;

    const SOURCE: &str = r#"{"page":1,"frame":1,"seconds":20,"notes":"First note"}
{"page":2,"frame":2,"seconds":50,"notes":"Second note"}"#;

    #[test]
    fn portable_plan_remains_editable_in_both_apps() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("deck.beamertrack.json");
        let private = dir.path().join("private.json");
        let media = json!([{"file":"clip.mp4","rect":[4,8,16,24]}]);
        fs::write(
            &path,
            json!({"custom":"keep", "slides":[{"page":2,"videos":media,"caption":"keep"}]})
                .to_string(),
        )
        .unwrap();
        let base = authored(2, Sidecar::Embedded(SOURCE));
        let mut edited = base.pages.clone();
        edited[0].notes = Some("New note".into());
        edited[1].seconds = 75.;
        export(&path, &base, &edited, Some(360.)).unwrap();

        let data: Value = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(data["custom"], "keep");
        assert_eq!(data["slides"][1]["videos"], media);
        assert_eq!(data["slides"][1]["caption"], "keep");
        assert_eq!(data["slides"][0]["override_notes"], true);
        assert_eq!(data["slides"][0]["override_seconds"], false);
        assert_eq!(data["slides"][1]["override_seconds"], true);
        assert_eq!(data["slides"][1]["override_notes"], false);
        let recompiled = SOURCE
            .replace("20", "25")
            .replace("Second note", "Updated in LaTeX");
        let (_, _, imported) = load(2, Sidecar::Embedded(&recompiled), Some(&path), &private);
        assert_eq!(imported.pages[0].notes.as_deref(), Some("New note"));
        assert_eq!(imported.pages[1].notes.as_deref(), Some("Updated in LaTeX"));
        assert_eq!(imported.pages[0].seconds, 25.);
        assert_eq!(imported.pages[1].seconds, 75.);
        assert_eq!(imported.total_seconds, Some(360.));
    }

    #[test]
    fn refuse_to_replace_corrupt_files_or_invalid_edits() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("output.json");
        let base = authored(2, Sidecar::Embedded(SOURCE));
        for broken in [
            "{",
            "[]",
            r#"{"version":3}"#,
            r#"{"slides":[{"page":8}]}"#,
            r#"{"slides":[{"page":1},{"page":1}]}"#,
            r#"{"slides":[{"page":1,"seconds":-1}]}"#,
        ] {
            fs::write(&path, broken).unwrap();
            assert!(export(&path, &base, &base.pages, None).is_err());
            assert_eq!(fs::read_to_string(&path).unwrap(), broken);
        }
        fs::write(&path, "{}").unwrap();
        assert!(export(&path, &base, &base.pages, Some(f64::NAN)).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "{}");
    }
}
