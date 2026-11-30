use crate::{config::config, model::Signal, net};
use regex::{Captures, Regex};
use std::sync::LazyLock;
use url::Url;

pub fn manifest(text: &str) -> bool {
    let mut lines = text.lines();
    lines
        .next()
        .is_some_and(|line| line.trim_end() == "#EXTM3U")
        && lines.any(|line| {
            line.starts_with("#EXTINF:")
                || line.starts_with("#EXT-X-STREAM-INF:")
                || line.starts_with("#EXT-X-PART:")
        })
}

pub fn protected(text: &str) -> bool {
    text.lines().any(|line| {
        let tag = line.trim().to_ascii_uppercase();
        tag.strip_prefix("#EXT-X-KEY:")
            .or_else(|| tag.strip_prefix("#EXT-X-SESSION-KEY:"))
            .is_some_and(|value| value.split(',').next().unwrap_or("").trim() != "METHOD=NONE")
    })
}

pub fn variants<'a>(url: &'a Url, text: &'a str) -> impl Iterator<Item = Url> + 'a {
    let mut variant = false;
    text.lines().map(str::trim).filter_map(move |line| {
        if line.starts_with("#EXT-X-STREAM-INF:") {
            variant = true;
        } else if variant && !line.is_empty() && !line.starts_with('#') {
            variant = false;
            return url.join(line).ok();
        }
        None
    })
}

pub fn rewrite(
    url: &Url,
    body: &str,
    mut path: impl FnMut(Url) -> net::Result<String>,
) -> net::Result<String> {
    if !manifest(body) || protected(body) {
        return Err("Manifiesto incompatible o protegido".into());
    }
    static URI: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r#"(?i)(?:\bURI)="([^"]+)""#).unwrap());

    let mut result = String::new();
    for line in body.lines().map(str::trim) {
        if line.starts_with('#') {
            let mut failure = None;
            let line = URI.replace_all(line, |capture: &Captures<'_>| {
                match resolve(url, &capture[1]).and_then(&mut path) {
                    Ok(target) => format!("URI=\"{target}\""),
                    Err(error) => {
                        failure = Some(error);
                        String::new()
                    }
                }
            });
            if let Some(error) = failure {
                return Err(error);
            }
            result.push_str(&line);
        } else if !line.is_empty() {
            result.push_str(&path(resolve(url, line)?)?);
        }
        result.push('\n');
    }
    Ok(result)
}

fn resolve(parent: &Url, target: &str) -> net::Result<Url> {
    let url = parent
        .join(target)
        .map_err(|_| "URI de manifiesto inválida")?;
    if net::valid_web(&url) {
        Ok(url)
    } else {
        Err("URI de manifiesto debe usar HTTP(S)".into())
    }
}

pub fn demo_signal() -> Signal {
    Signal {
        id: "demo-hls".into(),
        label: "Muestra HLS pública".into(),
        embed_url: config().media.demo.clone(),
        kind: "direct".into(),
        weight: 0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rewrites_relative_segments_and_init_maps_within_configured_prefix() {
        let url = Url::parse(&config().media.demo).unwrap();
        let body = "#EXTM3U\n#EXT-X-MAP:URI=\"init.mp4\"\n#EXTINF:4,\none.ts\n";
        let catalog = |target: Url| {
            config()
                .media
                .permits(&target)
                .then(|| format!("/api/hls{}", target.path()))
                .ok_or_else(|| "URI fuera del catálogo".into())
        };
        let output = rewrite(&url, body, catalog).unwrap();
        assert!(output.contains("URI=\"/api/hls/x36xhzz/init.mp4\""));
        assert!(output.contains("/api/hls/x36xhzz/one.ts"));
        assert!(rewrite(&url, &body.replace("one.ts", "../bad.ts"), catalog).is_err());
        assert!(
            rewrite(
                &url,
                &format!("{body}#EXT-X-KEY:METHOD=AES-128,URI=\"key\""),
                |_| Ok(String::new())
            )
            .is_err()
        );
        assert!(rewrite(&url, &body.replace("one.ts", "next.ts?token=1"), catalog).is_err());
    }
}
