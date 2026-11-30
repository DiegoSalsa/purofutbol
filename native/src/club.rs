use crate::{config::config, model::day, net};
use chrono::{DateTime, NaiveDate, NaiveDateTime, Utc};
use serde::Deserialize;
use serde_json::Value;
use std::collections::HashSet;
use url::Url;

pub struct Calendar {
    pub fixtures: Vec<Fixture>,
    pub updated_at: DateTime<Utc>,
}

pub struct Fixture {
    pub day: NaiveDate,
    pub kickoff: Option<DateTime<Utc>>,
    pub home: String,
    pub away: String,
    pub is_home: bool,
    pub competition: String,
    pub phase: Option<&'static str>,
}

impl Fixture {
    pub fn upcoming(&self, now: DateTime<Utc>) -> bool {
        self.kickoff
            .map_or_else(|| self.day >= day(now), |kickoff| kickoff > now)
    }
}

#[derive(Deserialize)]
struct Feed {
    status: String,
    events: Vec<Value>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ApiFixture {
    id: String,
    date: String,
    time_valid: Option<bool>,
    league: League,
    competitions: Vec<Competition>,
}

#[derive(Deserialize)]
struct League {
    slug: String,
    name: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Competition {
    date: Option<String>,
    time_valid: Option<bool>,
    status: Status,
    competitors: Vec<Competitor>,
    #[serde(default)]
    notes: Vec<Phase>,
}

#[derive(Deserialize)]
struct Status {
    #[serde(rename = "type")]
    detail: StatusType,
}

#[derive(Deserialize)]
struct StatusType {
    name: String,
    state: String,
    completed: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Competitor {
    id: String,
    home_away: String,
    team: Team,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Team {
    display_name: String,
}

#[derive(Deserialize)]
struct Phase {
    headline: String,
}

pub fn load() -> net::Result<Calendar> {
    let club = &config().club;
    let url = Url::parse(&club.fixtures).map_err(|error| error.to_string())?;
    let text = net::text(&url, 2_000_000)?;
    parse(&text, &club.team_id, Utc::now())
}

pub fn crest() -> net::Result<Vec<u8>> {
    let url = Url::parse(&config().club.crest).map_err(|error| error.to_string())?;
    let response = net::get(&url, None)?;
    if !response.status().is_success() {
        return Err(format!("Escudo no disponible (HTTP {})", response.status()));
    }
    net::body(response, 512 * 1024)
}

fn parse(text: &str, team_id: &str, now: DateTime<Utc>) -> net::Result<Calendar> {
    let feed: Feed = serde_json::from_str(text).map_err(|error| error.to_string())?;
    if feed.status != "success" {
        return Err("La API del calendario devolvió un error".into());
    }

    let had_events = !feed.events.is_empty();
    let events: Vec<ApiFixture> = feed
        .events
        .into_iter()
        .take(250)
        .filter_map(|row| serde_json::from_value(row).ok())
        .collect();
    if had_events && events.is_empty() {
        return Err("La API devolvió partidos con un formato desconocido".into());
    }
    let mut seen = HashSet::new();
    let mut fixtures = Vec::new();
    for event in events {
        if let Some(fixture) = event.fixture(team_id) {
            if fixture.upcoming(now) && seen.insert(event.id) {
                fixtures.push(fixture);
            }
        }
    }
    fixtures.sort_by_key(|fixture| (fixture.day, fixture.kickoff.is_none(), fixture.kickoff));
    Ok(Calendar {
        fixtures,
        updated_at: now,
    })
}

impl ApiFixture {
    fn fixture(&self, team_id: &str) -> Option<Fixture> {
        let game = self.competitions.first()?;
        let status = &game.status.detail;
        if status.completed
            || status.state != "pre"
            || matches!(
                status.name.as_str(),
                "STATUS_POSTPONED" | "STATUS_CANCELED" | "STATUS_CANCELLED" | "STATUS_SUSPENDED"
            )
        {
            return None;
        }

        let home = game
            .competitors
            .iter()
            .find(|team| team.home_away == "home")?;
        let away = game
            .competitors
            .iter()
            .find(|team| team.home_away == "away")?;
        let is_home = home.id == team_id;
        if !is_home && away.id != team_id {
            return None;
        }
        let raw_date = game.date.as_deref().unwrap_or(&self.date);
        let kickoff = if game.time_valid.or(self.time_valid) == Some(false) {
            None
        } else {
            raw_date.parse::<DateTime<Utc>>().ok().or_else(|| {
                NaiveDateTime::parse_from_str(raw_date, "%Y-%m-%dT%H:%MZ")
                    .ok()
                    .map(|time| time.and_utc())
            })
        };
        let match_day = match kickoff {
            Some(time) => day(time),
            None => raw_date.get(..10)?.parse::<NaiveDate>().ok()?,
        };
        let competition = match self.league.slug.as_str() {
            "chi.1" => "Liga de Primera".into(),
            _ => self.league.name.clone(),
        };
        let phase = game
            .notes
            .iter()
            .find_map(|note| match note.headline.as_str() {
                "1st Leg" => Some("Ida"),
                "2nd Leg" => Some("Vuelta"),
                _ => None,
            });

        Some(Fixture {
            day: match_day,
            kickoff,
            home: home.team.display_name.clone(),
            away: away.team.display_name.clone(),
            is_home,
            competition,
            phase,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono_tz::America::Santiago;
    use serde_json::json;

    fn event(id: &str, date: &str, named_status: &str, time_valid: bool) -> Value {
        json!({
            "id": id, "date": date, "timeValid": time_valid,
            "league": {"slug": "chi.1", "name": "Chilean Primera División"},
            "competitions": [{
                "status": {"type": {"state": "pre", "name": named_status, "completed": false}},
                "competitors": [
                    {"id": "4139", "homeAway": "home", "team": {"displayName": "Universidad de Chile"}},
                    {"id": "10144", "homeAway": "away", "team": {"displayName": "Unión La Calera"}}
                ]
            }]
        })
    }

    #[test]
    fn filters_and_sorts_upcoming_club_fixtures() {
        let confirmed = event("123", "2026-12-06T21:00Z", "STATUS_SCHEDULED", true);
        let unknown_time = event("124", "2026-12-03T00:00Z", "STATUS_SCHEDULED", false);
        let postponed = event("125", "2026-12-01T22:00Z", "STATUS_POSTPONED", true);
        let past = event("126", "2026-11-28T22:00Z", "STATUS_SCHEDULED", true);
        let mut other_club = event("127", "2026-12-01T22:00Z", "STATUS_SCHEDULED", true);
        other_club["competitions"][0]["competitors"][0]["id"] = json!("999");
        let text = json!({"status":"success", "events":[confirmed.clone(),past,postponed,other_club,unknown_time,confirmed]});
        let now = "2026-11-30T02:30:00Z".parse().unwrap();
        let calendar = parse(&text.to_string(), "4139", now).unwrap();

        assert_eq!(calendar.fixtures.len(), 2);
        assert_eq!(calendar.fixtures[0].day.to_string(), "2026-12-03");
        assert_eq!(calendar.fixtures[0].kickoff, None);
        assert_eq!(
            calendar.fixtures[1]
                .kickoff
                .unwrap()
                .with_timezone(&Santiago)
                .format("%H:%M")
                .to_string(),
            "18:00"
        );
        assert!(calendar.fixtures[1].is_home);
        assert_eq!(calendar.fixtures[1].competition, "Liga de Primera");
    }
}
