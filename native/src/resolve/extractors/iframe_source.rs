use super::{Action, Extractor, Provider, iframes, source};
use url::Url;

// 2026-11-29: el reproductor principal entrega /5.php y la página hija publica el source.
pub fn extract(provider: &Provider, url: &Url, html: &str) -> Option<Action> {
    let iframe = provider.iframe.as_deref()?;
    if let Some(player) =
        iframes(url, html).find(|child| child.origin() == url.origin() && child.path() == iframe)
    {
        return Some(Action::Player(player, Extractor::Source));
    }
    source::extract(url, html)
}
