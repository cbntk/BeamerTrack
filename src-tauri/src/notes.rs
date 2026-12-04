// SPDX-License-Identifier: 0BSD
use regex::{Captures, Regex};
use std::sync::LazyLock;

pub fn duration(value: &str) -> Option<f64> {
    let value = value.trim();
    let seconds = if value.contains(':') {
        let parts: Vec<_> = value.split(':').collect();
        if !(2..=3).contains(&parts.len()) || parts[0].is_empty() {
            return None;
        }
        let mut seconds = 0.0;
        for (i, part) in parts.iter().enumerate() {
            if !part.bytes().all(|b| b.is_ascii_digit()) {
                return None;
            }
            let n = part.parse::<f64>().ok()?;
            if i > 0 && (part.len() != 2 || n >= 60.0) {
                return None;
            }
            seconds = seconds * 60.0 + n;
        }
        seconds
    } else {
        value.parse().ok()?
    };
    (seconds > 0.0 && seconds.is_finite()).then_some(seconds)
}

pub fn decode_hex(encoded: &str) -> Result<String, String> {
    let mut digits = encoded.chars().filter(|c| !c.is_ascii_whitespace());
    let mut bytes = Vec::with_capacity(encoded.len() / 2);
    while let Some(c) = digits.next() {
        let hi = c.to_digit(16).ok_or("Invalid hex encoding in notes")?;
        let lo = digits
            .next()
            .and_then(|c| c.to_digit(16))
            .ok_or("Invalid hex encoding in notes")?;
        bytes.push((hi * 16 + lo) as u8);
    }
    String::from_utf8(bytes).map_err(|_| "Notes contain invalid UTF-8".into())
}

/// Format common commands emitted by Beamer without evaluating TeX.
pub fn plain_tex(source: &str) -> String {
    let mut chars = source.chars().peekable();
    let mut out = String::new();
    while let Some(c) = chars.next() {
        match c {
            '{' | '}' => (),
            '~' => out.push(' '),
            '\\' => {
                let Some(next) = chars.next() else { break };
                if !next.is_ascii_alphabetic() && next != '@' {
                    match next {
                        '\\' => out.push('\n'),
                        ',' | ';' | ':' | ' ' => out.push(' '),
                        '!' => (),
                        other => out.push(other),
                    }
                    continue;
                }
                let mut name = String::from(next);
                while let Some(&next) = chars.peek() {
                    if !next.is_ascii_alphabetic() && next != '@' {
                        break;
                    }
                    name.push(next);
                    chars.next();
                }
                if chars.peek() == Some(&' ') {
                    chars.next();
                }
                match name.as_str() {
                    "par" => out.push_str("\n\n"),
                    "newline" | "linebreak" => out.push('\n'),
                    "item" => out.push_str("\n• "),
                    "begin" | "end" if chars.peek() == Some(&'{') => {
                        for c in chars.by_ref() {
                            if c == '}' {
                                break;
                            }
                        }
                    }
                    "textbf" | "textit" | "emph" | "textrm" | "texttt" | "textsf" | "underline"
                    | "alert" | "protect" | "relax" | "ignorespaces" => (),
                    "LaTeX" | "TeX" => out.push_str(&name),
                    "textbackslash" => out.push('\\'),
                    "textasciitilde" => out.push('~'),
                    "textasciicircum" => out.push('^'),
                    _ => {
                        out.push('\\');
                        out.push_str(&name);
                    }
                }
            }
            other => out.push(other),
        }
    }
    out
}

pub fn extract_playtime(text: &str) -> (String, Option<f64>, Vec<String>) {
    static DIRECTIVE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)(^|[^\w\\])playtime\s*=\s*([^\s{}\\]+)").unwrap());
    let mut time = None;
    let mut conflict = false;
    let mut warnings = Vec::new();
    let clean = DIRECTIVE.replace_all(text, |m: &Captures| {
        if let Some(n) = duration(&m[2]) {
            if time.is_some_and(|earlier| earlier != n) {
                conflict = true;
            }
            time = Some(n);
            m[1].to_owned()
        } else {
            warnings.push(format!("Invalid playtime value “{}”", &m[2]));
            m[0].to_owned()
        }
    });
    if conflict {
        warnings.push("Conflicting playtime values in a note".into());
        time = None;
    }
    let mut lines = Vec::new();
    for line in clean.trim().lines().map(str::trim) {
        if !line.is_empty() || lines.last().is_some_and(|last: &&str| !last.is_empty()) {
            lines.push(line);
        }
    }
    (lines.join("\n"), time, warnings)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn legacy_note_metadata() {
        let source =
            r"playtime=01:02:03 \par Résumé: \textbf {important}. \par \item 10\% with $x^2$.";
        let hex: String = source.bytes().map(|b| format!("{b:02X}")).collect();
        let (notes, time, warnings) = extract_playtime(&plain_tex(&decode_hex(&hex).unwrap()));
        assert_eq!(time, Some(3723.0));
        assert_eq!(notes, "Résumé: important.\n\n• 10% with $x^2$.");
        assert!(warnings.is_empty());
    }
    #[test]
    fn malformed_directives_stay_visible() {
        for invalid in ["00:00", "1:60", "00:99:00", "2:1", "inf", "NaN", "-3"] {
            let text = format!("playtime={invalid}");
            let (notes, time, warnings) = extract_playtime(&text);
            assert_eq!(notes, text);
            assert_eq!(time, None);
            assert_eq!(warnings.len(), 1);
        }
        assert_eq!(extract_playtime("playtime=10 playtime=20").1, None);
    }
}
