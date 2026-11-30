use super::{Action, clean, hls, unsupported_media};
use regex::Regex;
use std::sync::LazyLock;
use url::Url;

// 2026-11-29: source visible en el iframe principal, reproductores DASH detectados por su formato.
pub fn extract(url: &Url, html: &str) -> Option<Action> {
    static SOURCES: LazyLock<[Regex; 2]> = LazyLock::new(|| {
        [
            Regex::new(r#"(?is)<(?:video|source)\b[^>]*?\ssrc\s*=\s*["']([^"']+)["']"#).unwrap(),
            Regex::new(r#"(?is)\b(?:src|source|file|hls)\s*["']?\s*[:=]\s*["']([^"']+)["']"#)
                .unwrap(),
        ]
    });
    SOURCES
        .iter()
        .flat_map(|regex| regex.captures_iter(html))
        .map(|capture| clean(&capture[1]))
        .find(|value| hls(url, value))
        .map(Action::Playlist)
        .or_else(|| unsupported_media(html).then_some(Action::Unsupported))
}
