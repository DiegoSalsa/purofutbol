use super::{parse, rows};
use crate::{model::Event, net};

pub fn operator(raw: &str) -> net::Result<Vec<Event>> {
    Ok(rows(parse(raw)?, |mut event: Event| {
        if event.title.trim().is_empty() || event.title.chars().count() > 240 {
            return None;
        }
        event.sources.insert("operador".into());
        event.declared = 0;
        event.references.clear();
        event
            .signals
            .retain(|signal| signal.approved().is_some() && !signal.label.trim().is_empty());
        Some(event)
    }))
}
