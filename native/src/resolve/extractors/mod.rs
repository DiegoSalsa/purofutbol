mod econfig;
mod iframe_source;
mod playback;
mod source;
mod wrapped_player;

use super::{Extractor, Provider};
use regex::Regex;
use std::sync::LazyLock;
use url::Url;

pub enum Action {
    Playlist(String),
    Player(Url, Extractor),
    Unsupported,
}

pub fn extract(
    kind: Extractor,
    provider: Option<&Provider>,
    url: &Url,
    html: &str,
) -> Option<Action> {
    match kind {
        Extractor::IframeSource => iframe_source::extract(provider?, url, html),
        Extractor::CdnPeer => playback::cdn_peer(html)
            .map(Action::Playlist)
            .or_else(|| source::extract(url, html)),
        Extractor::Playback => playback::extract(url, html),
        Extractor::RedirectPlayer | Extractor::Browser => Some(Action::Unsupported),
        Extractor::Econfig => econfig::extract(url, html),
        Extractor::WrappedPlayer => wrapped_player::extract(url, html),
        Extractor::Source => source::extract(url, html),
    }
}

pub fn clean(value: &str) -> String {
    value
        .replace(r"\/", "/")
        .replace(r"\u0026", "&")
        .replace(r"\u003d", "=")
        .replace("&amp;", "&")
        .replace("&#38;", "&")
}

fn hls(base: &Url, value: &str) -> bool {
    base.join(value)
        .is_ok_and(|url| url.path().to_ascii_lowercase().ends_with(".m3u8"))
}

fn iframes<'a>(url: &'a Url, html: &'a str) -> impl Iterator<Item = Url> + 'a {
    static IFRAME: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r#"(?is)<iframe\b[^>]*?\s(?:src|data-src)\s*=\s*["']([^"']+)["']"#).unwrap()
    });
    IFRAME
        .captures_iter(html)
        .filter_map(|capture| url.join(&clean(&capture[1])).ok())
        .filter(crate::net::valid_https)
}

fn unsupported_media(html: &str) -> bool {
    static DRM: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r#"(?i)\.mpd(?:[?"'\s]|$)|\b(?:widevine|clearkey|playready)\b\s*["']?\s*:"#)
            .unwrap()
    });
    DRM.is_match(html)
}
