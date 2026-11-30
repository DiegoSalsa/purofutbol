use super::{Action, Extractor, iframes, source};
use url::Url;

// 2026-11-29: se comprobó que sw3 carga la página /repro indicada por get.
pub fn extract(url: &Url, html: &str) -> Option<Action> {
    if url.path() == "/sw3.html" {
        let (_, target) = url.query_pairs().find(|(key, _)| key == "get")?;
        let child = url.join(&target).ok()?;
        return (child.origin() == url.origin() && child.path().starts_with("/repro/"))
            .then_some(Action::Player(child, Extractor::WrappedPlayer));
    }
    source::extract(url, html).or_else(|| {
        iframes(url, html)
            .next()
            .map(|child| Action::Player(child, Extractor::Source))
    })
}
