// SPDX-License-Identifier: 0BSD
use super::pdf::{field, resolved, text};
use cap_std::{ambient_authority, fs::Dir};
use lopdf::{decode_text_string, Dictionary, Document, Object, ObjectId};
use percent_encoding::percent_decode_str;
use std::collections::HashSet;
use std::io;
use std::path::{Component, Path, PathBuf};

#[derive(PartialEq)]
pub(super) enum Video {
    Embedded(ObjectId),
    Linked(String),
}

pub(super) fn mime(name: &str) -> Option<&'static str> {
    let ext = Path::new(name).extension()?.to_str()?.to_ascii_lowercase();
    match ext.as_str() {
        "mp4" | "m4v" => Some("video/mp4"),
        "mov" => Some("video/quicktime"),
        "webm" => Some("video/webm"),
        "mkv" => Some("video/x-matroska"),
        "avi" => Some("video/x-msvideo"),
        _ => None,
    }
}

fn spec(pdf: &Document, value: &Object) -> Option<(String, Video)> {
    let (_, value) = pdf.dereference(value).ok()?;
    if let Ok(name) = decode_text_string(value) {
        return Some((name.clone(), Video::Linked(name)));
    }
    let dict = value.as_dict().ok()?;
    let name = text(pdf, dict, &[b"UF"]).or_else(|| text(pdf, dict, &[b"F"]))?;
    let embedded = field(pdf, dict, &[b"EF", b"UF"])
        .or_else(|| field(pdf, dict, &[b"EF", b"F"]))
        .and_then(|v| v.as_reference().ok());
    let source = embedded.map_or_else(|| Video::Linked(name.clone()), Video::Embedded);
    Some((name, source))
}

fn name_tree<'a>(pdf: &'a Document, root: &'a Object) -> Vec<(&'a Object, &'a Object)> {
    let mut entries = Vec::new();
    let mut pending = vec![root];
    let mut seen = HashSet::new();
    while let Some(node) = pending.pop() {
        let Ok((id, node)) = pdf.dereference(node) else {
            continue;
        };
        if id.is_some_and(|id| !seen.insert(id)) {
            continue;
        }
        let Ok(dict) = node.as_dict() else {
            continue;
        };
        if let Some(Object::Array(names)) = resolved(pdf, dict, &[b"Names"]) {
            entries.extend(names.chunks_exact(2).map(|p| (&p[0], &p[1])));
        }
        if let Some(Object::Array(kids)) = resolved(pdf, dict, &[b"Kids"]) {
            pending.extend(kids);
        }
    }
    entries
}

pub(super) fn annotation(pdf: &Document, dict: &Dictionary) -> Option<(&'static str, Video)> {
    let subtype = dict.get(b"Subtype").ok()?.as_name().ok()?;
    let (name, video) = match subtype {
        b"Movie" => spec(pdf, field(pdf, dict, &[b"Movie", b"F"])?)?,
        b"Screen" => spec(pdf, field(pdf, dict, &[b"A", b"R", b"C", b"D"])?)?,
        b"FileAttachment" => spec(pdf, field(pdf, dict, &[b"FS"])?)?,
        b"RichMedia" => name_tree(pdf, field(pdf, dict, &[b"RichMediaContent", b"Assets"])?)
            .into_iter()
            .filter_map(|(_, v)| spec(pdf, v))
            .find(|(n, _)| mime(n).is_some())?,
        b"Link" => {
            let action = resolved(pdf, dict, &[b"A", b"S"])?.as_name().ok()?;
            match action {
                b"Launch" | b"GoToR" => spec(
                    pdf,
                    field(pdf, dict, &[b"A", b"F"])
                        .or_else(|| field(pdf, dict, &[b"A", b"Win", b"F"]))?,
                )?,
                b"URI" => {
                    let name = text(pdf, dict, &[b"A", b"URI"])?;
                    (name.clone(), Video::Linked(name))
                }
                _ => return None,
            }
        }
        _ => return None,
    };
    Some((mime(&name)?, video))
}

fn relative_name(name: &str) -> Result<PathBuf, String> {
    let name = name.strip_prefix("run:").unwrap_or(name);
    let name = percent_decode_str(name)
        .decode_utf8()
        .map_err(|e| e.to_string())?
        .replace('\\', "/");
    let path = Path::new(&name);
    if name.contains([':', '\0'])
        || !path
            .components()
            .all(|c| matches!(c, Component::Normal(_) | Component::CurDir))
        || mime(&name).is_none()
    {
        return Err("Use a path relative to the PDF for linked videos.".into());
    }
    Ok(path.to_owned())
}

fn matching_attachment(pdf: &Document, path: &Path) -> Option<ObjectId> {
    let root = field(pdf, pdf.catalog().ok()?, &[b"Names", b"EmbeddedFiles"])?;
    let wanted = path.file_name()?.to_str()?;
    name_tree(pdf, root).into_iter().find_map(|(key, value)| {
        let (name, Video::Embedded(id)) = spec(pdf, value)? else {
            return None;
        };
        let key = decode_text_string(key).ok();
        (Path::new(&name).file_name()?.to_str()? == wanted || key.as_deref() == Some(wanted))
            .then_some(id)
    })
}

// Opening relative to the directory handle keeps the read inside it even if
// a symlink is replaced after canonicalization.
fn local_clip(folder: &Path, relative: &Path, expected_mime: &str) -> io::Result<Vec<u8>> {
    let dir = Dir::open_ambient_dir(folder, ambient_authority())?;
    let path = dir.canonicalize(relative)?;
    if !dir.metadata(&path)?.is_file() || mime(&path.to_string_lossy()) != Some(expected_mime) {
        return Err(io::Error::other(
            "The video must be in the same folder as the PDF or a subfolder.",
        ));
    }
    dir.read(path)
}

pub(super) fn read(
    video: &Video,
    pdf: &Document,
    file: Option<&Path>,
    expected_mime: &str,
) -> Result<Vec<u8>, String> {
    let data = match video {
        Video::Embedded(id) => embedded(pdf, *id)?,
        Video::Linked(name) => {
            let relative = relative_name(name)?;
            match file.and_then(Path::parent) {
                None if relative == Path::new("demo.mp4")
                    || relative == Path::new("assets/demo.mp4") =>
                {
                    include_bytes!("../../../demo/demo.mp4").to_vec()
                }
                Some(folder) => match local_clip(folder, &relative, expected_mime) {
                    Ok(bytes) => bytes,
                    Err(e) if e.kind() == io::ErrorKind::NotFound => {
                        let id = matching_attachment(pdf, &relative)
                            .ok_or_else(|| format!("Video not found: {}", relative.display()))?;
                        embedded(pdf, id)?
                    }
                    Err(e) => return Err(format!("Could not open video: {e}")),
                },
                None => return Err("This video is missing from the bundled example.".into()),
            }
        }
    };
    let signature = match expected_mime {
        "video/mp4" | "video/quicktime" => matches!(
            data.get(4..8),
            Some(b"ftyp" | b"moov" | b"wide" | b"free" | b"mdat" | b"skip")
        ),
        "video/webm" | "video/x-matroska" => data.starts_with(&[0x1a, 0x45, 0xdf, 0xa3]),
        "video/x-msvideo" => data.starts_with(b"RIFF") && data.get(8..12) == Some(b"AVI "),
        _ => false,
    };
    if !signature {
        return Err("Unsupported linked video format.".into());
    }
    Ok(data)
}

fn embedded(pdf: &Document, id: ObjectId) -> Result<Vec<u8>, String> {
    let stream = pdf
        .get_object(id)
        .and_then(Object::as_stream)
        .map_err(|e| e.to_string())?;
    // Compressed video streams rarely inflate much. Bound unreasonable PDF
    // filter expansion while allowing large unfiltered and near-sized clips.
    let limit = stream
        .content
        .len()
        .saturating_mul(2)
        .max(256 * 1024 * 1024);
    stream
        .get_plain_content_with_limit(limit)
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn linked_clips_stay_below_selected_pdf_directory() {
        for name in [
            "../secret.mp4",
            "%2e%2e/test.mp4",
            "https://example.test/a.mp4",
            "file:///a.mp4",
            "C:\\a.mp4",
            "/tmp/a.mp4",
            "\\\\server\\x.mp4",
        ] {
            assert!(relative_name(name).is_err(), "{name}");
        }
        assert_eq!(
            relative_name("run:clips/demo%20one.mp4").unwrap(),
            Path::new("clips/demo one.mp4")
        );
    }
}
