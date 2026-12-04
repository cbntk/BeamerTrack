// SPDX-License-Identifier: 0BSD
use super::pdf::{field, numbers, resolved, text, Geometry};
use lopdf::{dictionary, Dictionary, Document, Object, ObjectId, Stream};
use regex::Regex;
use std::collections::BTreeMap;
use std::sync::LazyLock;

pub(super) struct Animation {
    pub frames: Vec<ObjectId>,
    pub fps: f64,
    pub autoplay: bool,
    pub looping: bool,
    pub initial: i64,
    pub rotation: i64,
}

pub(super) fn find(
    pdf: &Document,
    annotations: &[&Dictionary],
    geometry: &Geometry,
) -> Vec<([f64; 4], Animation)> {
    let mut widgets = BTreeMap::new();
    for &annotation in annotations {
        if annotation.get(b"Subtype").and_then(Object::as_name).ok() == Some(b"Widget") {
            if let Some(name) = text(pdf, annotation, &[b"T"]) {
                widgets.insert(name, annotation);
            }
        }
    }
    let mut animations = Vec::new();
    for (name, &controller) in &widgets {
        let Some(id) = name
            .strip_prefix("anm")
            .filter(|s| !s.is_empty() && s.bytes().all(|c| c.is_ascii_digit()))
        else {
            continue;
        };
        if !text(pdf, controller, &[b"Contents"])
            .is_some_and(|s| s.to_lowercase().contains("animation by animate"))
        {
            continue;
        }
        let Some(rect) = resolved(pdf, controller, &[b"Rect"])
            .and_then(numbers)
            .and_then(|r| geometry.annotation_rect(r))
        else {
            continue;
        };
        let prefix = format!("{id}.");
        let mut frames = BTreeMap::new();
        for (frame, widget) in widgets
            .range(prefix.clone()..)
            .take_while(|(k, _)| k.starts_with(&prefix))
        {
            let Ok(index) = frame[prefix.len()..].parse::<usize>() else {
                continue;
            };
            if let Some(form) = field(pdf, widget, &[b"MK", b"I"])
                .or_else(|| field(pdf, widget, &[b"AP", b"N"]))
                .and_then(|o| o.as_reference().ok())
            {
                frames.insert(index, form);
            }
        }
        if frames.len() < 2 || frames.keys().copied().ne(0..frames.len()) {
            continue;
        }
        let Some(js) = resolved(pdf, controller, &[b"AA", b"PV", b"JS"]) else {
            continue;
        };
        let bytes = match js {
            Object::String(v, _) => v.clone(),
            Object::Stream(stream) => match stream.get_plain_content_with_limit(4 * 1024 * 1024) {
                Ok(v) => v,
                Err(_) => continue,
            },
            _ => continue,
        };
        // animate stores playback options inside its page-visible action. Read
        // literal assignments and the known control patterns; never execute it.
        let script = String::from_utf8_lossy(&bytes).replace(&format!("a{id}_"), "anim_");
        static FPS: LazyLock<Regex> =
            LazyLock::new(|| Regex::new(r"\banim_fps\s*=\s*(\d+(?:\.\d+)?)").unwrap());
        static POSTER: LazyLock<Regex> =
            LazyLock::new(|| Regex::new(r"anim_seekFrame\((-?\d+)\);\}").unwrap());
        static AUTOPLAY: LazyLock<Regex> =
            LazyLock::new(|| Regex::new(r"\}\s*if\(anim_playsRight\)\{anim_playFwd\(\)").unwrap());
        let Some(fps) = FPS
            .captures(&script)
            .and_then(|c| c[1].parse::<f64>().ok())
            .filter(|n| *n > 0. && *n <= 120.)
        else {
            continue;
        };
        let autoplay = AUTOPLAY.is_match(&script);
        let looping = script.contains("if(anim_playing){anim_seekFrame(0)");
        let last = frames.len() as i64 - 1;
        let mut initial = POSTER
            .captures_iter(&script)
            .last()
            .and_then(|c| c[1].parse::<i64>().ok())
            .unwrap_or_default()
            .clamp(-1, last);
        if autoplay && (initial < 0 || initial == last) {
            initial = 0;
        }
        animations.push((
            rect,
            Animation {
                frames: frames.into_values().collect(),
                fps,
                autoplay,
                looping,
                initial,
                rotation: geometry.rotation,
            },
        ));
    }
    animations
}

fn references(object: &Object, pending: &mut Vec<ObjectId>) {
    match object {
        Object::Reference(id) => pending.push(*id),
        Object::Array(array) => array.iter().for_each(|v| references(v, pending)),
        Object::Stream(stream) => stream.dict.iter().for_each(|(_, v)| references(v, pending)),
        Object::Dictionary(dict) => dict.iter().for_each(|(_, v)| references(v, pending)),
        _ => (),
    }
}

/// Each output page paints a single appearance Form. Copy its shared fonts,
/// images and nested forms once. The slide's actions and annotations stay out.
pub(super) fn frame_pdf(pdf: &Document, animation: &Animation) -> Result<Vec<u8>, String> {
    let mut out = Document::with_version("1.7");
    out.max_id = pdf.max_id;
    let mut pending = animation.frames.clone();
    while let Some(id) = pending.pop() {
        if out.objects.contains_key(&id) {
            continue;
        }
        let Some(object) = pdf.objects.get(&id) else {
            continue;
        };
        references(object, &mut pending);
        out.objects.insert(id, object.clone());
    }
    let parent = out.new_object_id();
    let content = out.add_object(Stream::new(Dictionary::new(), b"q /Frame Do Q\n".to_vec()));
    let mut kids = Vec::new();
    for &form in &animation.frames {
        let dict = &pdf
            .get_object(form)
            .and_then(Object::as_stream)
            .map_err(|e| e.to_string())?
            .dict;
        let bbox = resolved(pdf, dict, &[b"BBox"])
            .and_then(numbers::<4>)
            .ok_or("Invalid animation frame size.")?;
        let [a, b, c, d, e, f] = resolved(pdf, dict, &[b"Matrix"])
            .and_then(numbers)
            .unwrap_or([1., 0., 0., 1., 0., 0.]);
        let corners = [
            (bbox[0], bbox[1]),
            (bbox[0], bbox[3]),
            (bbox[2], bbox[1]),
            (bbox[2], bbox[3]),
        ]
        .map(|(x, y)| (a * x + c * y + e, b * x + d * y + f));
        let min_x = corners.iter().map(|p| p.0).fold(f64::INFINITY, f64::min);
        let min_y = corners.iter().map(|p| p.1).fold(f64::INFINITY, f64::min);
        let max_x = corners
            .iter()
            .map(|p| p.0)
            .fold(f64::NEG_INFINITY, f64::max);
        let max_y = corners
            .iter()
            .map(|p| p.1)
            .fold(f64::NEG_INFINITY, f64::max);
        if min_x >= max_x || min_y >= max_y {
            return Err("The animation frame has an empty canvas.".into());
        }
        let media = vec![min_x.into(), min_y.into(), max_x.into(), max_y.into()];
        let page=out.add_object(dictionary!{
            "Type"=>"Page","Parent"=>parent,"MediaBox"=>Object::Array(media),"Rotate"=>animation.rotation,
            "Contents"=>content,"Resources"=>dictionary!{"XObject"=>dictionary!{"Frame"=>form}}
        });
        kids.push(page.into());
    }
    out.set_object(
        parent,
        dictionary! {"Type"=>"Pages","Count"=>kids.len() as i64,"Kids"=>Object::Array(kids)},
    );
    let root = out.add_object(dictionary! {"Type"=>"Catalog","Pages"=>parent});
    out.trailer.set("Root", root);
    out.renumber_objects();
    let mut bytes = Vec::new();
    out.save_to(&mut bytes).map_err(|e| e.to_string())?;
    Ok(bytes)
}
