use super::{Root, event, parse, rows, time, video_reference};
use crate::{model::Event, net};
use serde::Deserialize;
use serde_json::Value;

#[derive(Deserialize)]
struct Relation<T> {
    data: Option<T>,
}
#[derive(Deserialize)]
struct Attributes<T> {
    attributes: T,
}

#[derive(Deserialize)]
struct Diary {
    diary_description: String,
    diary_hour: String,
    date_diary: String,
    country: Option<Relation<Attributes<Country>>>,
    embeds: Option<Relation<Vec<Value>>>,
}
#[derive(Deserialize)]
struct Country {
    name: String,
}
#[derive(Deserialize)]
struct Embed {
    embed_iframe: String,
}

// Esquema observado el 2026-11-29.
pub fn agenda18(raw: &str) -> net::Result<Vec<Event>> {
    Ok(rows(parse::<Root>(raw)?.data, |row: Attributes<Diary>| {
        let row = row.attributes;
        let references = row
            .embeds
            .and_then(|relation| relation.data)
            .unwrap_or_default()
            .into_iter()
            .filter_map(|entry| serde_json::from_value::<Attributes<Embed>>(entry).ok())
            .map(|embed| embed.attributes.embed_iframe)
            .filter(|url| video_reference(url))
            .collect();
        event(
            &row.diary_description,
            row.country
                .and_then(|c| c.data.map(|data| data.attributes.name)),
            time(&row.date_diary, &row.diary_hour, -5)?,
            "agenda18",
            references,
        )
    }))
}
