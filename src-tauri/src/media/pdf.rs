// SPDX-License-Identifier: 0BSD
use lopdf::{decode_text_string, Dictionary, Document, Object, ObjectId};
use std::collections::HashSet;

pub(super) fn field<'a>(
    pdf: &'a Document,
    dict: &'a Dictionary,
    keys: &[&[u8]],
) -> Option<&'a Object> {
    let (first, rest) = keys.split_first()?;
    let mut value = dict.get(first).ok()?;
    for key in rest {
        value = pdf
            .dereference(value)
            .ok()?
            .1
            .as_dict()
            .ok()?
            .get(key)
            .ok()?;
    }
    Some(value)
}

pub(super) fn resolved<'a>(
    pdf: &'a Document,
    dict: &'a Dictionary,
    keys: &[&[u8]],
) -> Option<&'a Object> {
    pdf.dereference(field(pdf, dict, keys)?)
        .ok()
        .map(|(_, value)| value)
}

pub(super) fn text(pdf: &Document, dict: &Dictionary, keys: &[&[u8]]) -> Option<String> {
    decode_text_string(resolved(pdf, dict, keys)?).ok()
}

pub(super) fn numbers<const N: usize>(value: &Object) -> Option<[f64; N]> {
    let values = value.as_array().ok()?;
    if values.len() != N {
        return None;
    }
    let mut result = [0.; N];
    for (number, item) in result.iter_mut().zip(values) {
        *number = item.as_float_f64().ok()?;
        if !number.is_finite() {
            return None;
        }
    }
    Some(result)
}

fn inherited<'a>(pdf: &'a Document, page: ObjectId, key: &[u8]) -> Option<&'a Object> {
    let mut id = page;
    let mut seen = HashSet::new();
    while seen.insert(id) {
        let dict = pdf.get_dictionary(id).ok()?;
        if let Some(value) = resolved(pdf, dict, &[key]) {
            return Some(value);
        }
        id = dict.get(b"Parent").ok()?.as_reference().ok()?;
    }
    None
}

pub(super) struct Geometry {
    bounds: [f64; 4],
    pub rotation: i64,
    unit: f64,
}

impl Geometry {
    pub fn from_page(pdf: &Document, page: ObjectId) -> Option<Self> {
        let media = numbers::<4>(inherited(pdf, page, b"MediaBox")?)?;
        let crop = inherited(pdf, page, b"CropBox")
            .and_then(numbers)
            .unwrap_or(media);
        let bounds = [
            crop[0].max(media[0]),
            crop[1].max(media[1]),
            crop[2].min(media[2]),
            crop[3].min(media[3]),
        ];
        if bounds[2] <= bounds[0] || bounds[3] <= bounds[1] {
            return None;
        }
        let rotation = inherited(pdf, page, b"Rotate")
            .and_then(|v| v.as_i64().ok())
            .unwrap_or_default()
            .rem_euclid(360);
        let unit = pdf
            .get_dictionary(page)
            .ok()
            .and_then(|d| resolved(pdf, d, &[b"UserUnit"]))
            .and_then(|v| v.as_float_f64().ok())
            .filter(|v| v.is_finite() && *v > 0.)
            .unwrap_or(1.);
        Some(Self {
            bounds,
            rotation,
            unit,
        })
    }

    pub fn annotation_rect(&self, raw: [f64; 4]) -> Option<[f64; 4]> {
        let [left, bottom, right, top] = self.bounds;
        let point = |x, y| {
            let u = (x - left) / (right - left);
            let v = (y - bottom) / (top - bottom);
            match self.rotation {
                90 => (v, u),
                180 => (1. - u, v),
                270 => (1. - v, 1. - u),
                _ => (u, 1. - v),
            }
        };
        let (x0, y0): (f64, f64) = point(raw[0], raw[1]);
        let (x1, y1) = point(raw[2], raw[3]);
        clip([x0.min(x1), y0.min(y1), x0.max(x1), y0.max(y1)])
    }

    pub fn sidecar_rect(&self, raw: [f64; 4]) -> Option<[f64; 4]> {
        let [l, b, r, t] = self.bounds;
        let (mut width, mut height) = ((r - l) * self.unit, (t - b) * self.unit);
        if matches!(self.rotation, 90 | 270) {
            std::mem::swap(&mut width, &mut height);
        }
        clip([
            raw[0] / width,
            raw[1] / height,
            raw[2] / width,
            raw[3] / height,
        ])
    }
}

fn clip(rect: [f64; 4]) -> Option<[f64; 4]> {
    let clipped = rect.map(|n| n.clamp(0., 1.));
    (clipped[2] > clipped[0] && clipped[3] > clipped[1]).then_some(clipped)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn annotation_geometry_matches_rotated_cropped_pdf_viewports() {
        let mut geometry = Geometry {
            bounds: [10., 20., 210., 120.],
            rotation: 0,
            unit: 1.,
        };
        assert_eq!(
            geometry.annotation_rect([10., 70., 110., 120.]),
            Some([0., 0., 0.5, 0.5])
        );
        geometry.rotation = 90;
        assert_eq!(
            geometry.annotation_rect([10., 70., 110., 120.]),
            Some([0.5, 0., 1., 0.5])
        );
        assert_eq!(
            geometry.sidecar_rect([0., 0., 50., 100.]),
            Some([0., 0., 0.5, 0.5])
        );
    }
}
