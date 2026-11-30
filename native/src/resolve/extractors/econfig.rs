use super::{Action, Extractor, iframes};
use base64::{
    Engine,
    engine::general_purpose::{STANDARD, STANDARD_NO_PAD},
};
use regex::Regex;
use serde_json::Value;
use std::sync::LazyLock;
use url::Url;

// 2026-11-29: contrato aportado, con prueba de reordenamiento. Sin muestra en vivo confirmada.
pub fn extract(url: &Url, html: &str) -> Option<Action> {
    static CONFIG: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r#"(?is)window\._econfig\s*=\s*(\[[^\]]+\]|["'][^"']+["'])"#).unwrap()
    });
    if let Some(capture) = CONFIG.captures(html) {
        return decode(&capture[1]).map(Action::Playlist);
    }
    iframes(url, html)
        .next()
        .map(|child| Action::Player(child, Extractor::Econfig))
}

fn decode(value: &str) -> Option<String> {
    let literal = Regex::new(r#"["']([^"']+)["']"#).unwrap();
    let mut pieces: Vec<_> = literal
        .captures_iter(value)
        .filter_map(|capture| capture.get(1).map(|part| part.as_str()))
        .collect();
    if let [piece] = pieces.as_slice() {
        pieces = piece.split(['.', '|', ':', ',']).collect();
    }
    let [a, b, c, d] = pieces.as_slice() else {
        return None;
    };
    let reordered = [*b, *d, *a, *c];
    let joined = reordered.concat();
    let bytes = STANDARD
        .decode(&joined)
        .or_else(|_| STANDARD_NO_PAD.decode(&joined))
        .or_else(|_| {
            reordered.iter().try_fold(Vec::new(), |mut decoded, part| {
                decoded.extend(STANDARD.decode(part)?);
                Ok::<_, base64::DecodeError>(decoded)
            })
        })
        .ok()?;
    let config: Value = serde_json::from_slice(&bytes).ok()?;
    Some(config.get("stream_url")?.as_str()?.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reconstructs_four_config_parts() {
        let encoded = STANDARD.encode(br#"{"stream_url":"/live.m3u8"}"#);
        let (first, rest) = encoded.split_at(8);
        let (second, rest) = rest.split_at(8);
        let (third, fourth) = rest.split_at(8);
        let value = serde_json::json!([third, first, fourth, second]);
        assert_eq!(decode(&value.to_string()).as_deref(), Some("/live.m3u8"));
    }
}
