use super::{event, parse, rows, time, video_reference};
use crate::{model::Event, net};
use chrono::{DateTime, Duration, FixedOffset, Utc};
use regex::{Captures, Regex};
use serde::Deserialize;
use serde_json::Value;
use std::sync::LazyLock;

#[derive(Deserialize)]
struct Angulo {
    titulo: String,
    hora: String,
    clase: Option<String>,
    canales: Option<Vec<Value>>,
}
#[derive(Deserialize)]
struct AnguloChannel {
    url: String,
}

// Literal con claves JS sin comillas, observado el 2026-11-29.
pub fn angulo(raw: &str, now: DateTime<Utc>) -> net::Result<Vec<Event>> {
    static DATA: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?s)\bconst\s+EVENTOS_DATA\s*=\s*(\[.*?\])\s*(?:;|</script>|$)").unwrap()
    });
    static TOKENS: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r#""(?:\\.|[^"\\])*"|([A-Za-z_$][\w$]*)(\s*:)|(,)(\s*[}\]])"#).unwrap()
    });
    let data = DATA.captures(raw).ok_or("EVENTOS_DATA ausente")?;
    let json = TOKENS.replace_all(&data[1], |captures: &Captures<'_>| {
        if let Some(key) = captures.get(1) {
            format!("\"{}\"{}", key.as_str(), &captures[2])
        } else if captures.get(3).is_some() {
            captures[4].to_owned()
        } else {
            captures[0]
                .replace(r"\_", "_")
                .replace(r"\[", "[")
                .replace(r"\|", "|")
        }
    });
    Ok(rows(parse(&json)?, |row: Angulo| {
        let offset = FixedOffset::east_opt(3600)?;
        let date = now.with_timezone(&offset).date_naive().to_string();
        let mut at = time(&date, &row.hora, 1)?;
        let difference = at.signed_duration_since(now).num_minutes();
        if difference > 720 {
            at -= Duration::days(1);
        }
        if difference < -720 {
            at += Duration::days(1);
        }
        let references = row
            .canales
            .unwrap_or_default()
            .into_iter()
            .filter_map(|item| serde_json::from_value::<AnguloChannel>(item).ok())
            .map(|channel| channel.url)
            .filter(|url| video_reference(url))
            .collect();
        event(&row.titulo, row.clase, at, "angulotv", references)
    }))
}
