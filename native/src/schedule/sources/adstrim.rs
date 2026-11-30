use super::{event, parse, rows, time, video_reference};
use crate::{model::Event, net};
use serde::Deserialize;
use serde_json::Value;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Adstrim {
    id: Value,
    home_team: String,
    away_team: String,
    league_name: Option<String>,
    status: Option<String>,
    iframe1: Option<String>,
    date: String,
    time: String,
}

// Esquema observado el 2026-11-29.
pub fn adstrim(raw: &str) -> net::Result<Vec<Event>> {
    Ok(rows(parse(raw)?, |row: Adstrim| {
        let id = row
            .id
            .as_str()
            .map(str::to_owned)
            .or_else(|| row.id.as_u64().map(|id| id.to_string()))?;
        if id.is_empty() || id.len() > 20 || !id.bytes().all(|c| c.is_ascii_digit()) {
            return None;
        }
        let mut event = event(
            &format!("{} vs. {}", row.home_team, row.away_team),
            row.league_name,
            time(&row.date, &row.time, 0)?,
            "adstrim",
            row.iframe1
                .into_iter()
                .filter(|url| video_reference(url))
                .collect(),
        )?;
        event.key = format!("espn:{id}");
        event.live_hint = row.status.as_deref() == Some("on");
        Some(event)
    }))
}
