use super::{Action, Extractor, clean, hls, iframes, source};
use regex::Regex;
use std::sync::LazyLock;
use url::Url;

// 2026-11-29: los embeds inspeccionados publicaron el objeto CDNPeer en una llamada a clappr.
pub fn cdn_peer(html: &str) -> Option<String> {
    static CONFIG: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(
            r#"(?is)(?:window\.CDNPEER\s*=\s*|cdnpeer\.clappr\s*\(\s*Clappr\s*,\s*)(\{[^{}]*\})"#,
        )
        .unwrap()
    });
    CONFIG.captures_iter(html).find_map(|capture| {
        let config: serde_json::Value = serde_json::from_str(&capture[1]).ok()?;
        Some(clean(config.get("src")?.as_str()?))
    })
}

// 2026-11-29: se comprobó el formato CDNPeer alternativo y una página con iframe dinámico.
pub fn extract(url: &Url, html: &str) -> Option<Action> {
    static PLAYBACK: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r#"(?is)\bplaybackURL\s*=\s*["']([^"']+)["']"#).unwrap());
    PLAYBACK
        .captures_iter(html)
        .map(|capture| clean(&capture[1]))
        .find(|value| hls(url, value))
        .or_else(|| cdn_peer(html))
        .map(Action::Playlist)
        .or_else(|| source::extract(url, html))
        .or_else(|| {
            iframes(url, html)
                .next()
                .map(|child| Action::Player(child, Extractor::Playback))
        })
}
