use super::{Root, event, parse, rows, time, video_reference};
use crate::{model::Event, net};
use serde::Deserialize;
use serde_json::Value;

#[derive(Deserialize)]
struct Pirlo {
    title: String,
    time_raw: String,
    date_raw: String,
    country: Option<String>,
    channels: Option<Vec<Value>>,
}
#[derive(Deserialize)]
struct Channel {
    stream_url: String,
}

// Esquema observado tras la redirección pública el 2026-11-29.
pub fn pirlo(raw: &str) -> net::Result<Vec<Event>> {
    Ok(rows(parse::<Root>(raw)?.data, |row: Pirlo| {
        let references = row
            .channels
            .unwrap_or_default()
            .into_iter()
            .filter_map(|item| serde_json::from_value::<Channel>(item).ok())
            .map(|channel| channel.stream_url)
            .filter(|url| video_reference(url))
            .collect();
        event(
            &row.title,
            row.country,
            time(&row.date_raw, &row.time_raw, -5)?,
            "pirlo",
            references,
        )
    }))
}
