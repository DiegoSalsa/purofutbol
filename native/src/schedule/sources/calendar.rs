use super::{event, parse, rows};
use crate::{model::Event, net};
use serde_json::Value;

pub fn calendar() -> net::Result<Vec<Event>> {
    Ok(rows(
        parse(include_str!("../../../../electron/calendar-2026.json"))?,
        |row: Vec<Value>| {
            let (home, away) = (row.get(1)?.as_str()?, row.get(2)?.as_str()?);
            let at = row.get(5)?.as_str()?.parse().ok()?;
            event(
                &format!("{home} vs. {away}"),
                Some("Liga de Primera".into()),
                at,
                "campeonato-chileno",
                Vec::new(),
            )
        },
    ))
}
