//! What a game may change of how the world looks: the hour, a look made of numbers that is come to at once or over some
//! seconds, and what is not shown. `game/session/presets.ts`, with `sunMoment` and `placezone.ts` of the web game.
//! The numbers go by the names of the web game's knobs; those this engine has nothing for are left alone.
use crate::{sun::sun, weather::Choice, World};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

/// a number of the light, by its place in `KNOBS`
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Knob { Exposure, Contrast, Saturation, SkyBlue, WhiteBalance, LocalLight, LocalDetail, FogHeight, SunGlow, LowSun, NightAmbient, MoonLight, SkyLight, Ambient, Fall, FallOpacity, Stars, MilkyWay, Lightning }
/// its name, what it is where nobody said anything, and from where to where it goes
const KNOBS: [(&str, f64, f64, f64); 19] = [
    ("EXPOSURE", 1.35, 0.2, 4.0), ("CONTRAST", 1.4, 0.8, 1.8), ("SATURATION", 1.2, 0.0, 2.0), ("SKY_BLUE", 0.1, 0.0, 1.0), ("WHITE_BALANCE", 0.7, 0.0, 1.0), ("LOCAL_LIGHT", 0.2, 0.0, 0.8), ("LOCAL_DETAIL", 0.4, 0.0, 1.0), ("FOG_HEIGHT_M", 900.0, 50.0, 5000.0), ("AERIAL_SUN_GLOW", 0.25, 0.0, 1.0), ("LOW_SUN_GRADE", 1.0, 0.0, 1.0),
    ("NIGHT_AMBIENT", 0.12, 0.0, 1.0), ("MOON_LIGHT", 0.06, 0.0, 0.3), ("SKY_LIGHT", 1.7, 0.0, 3.0), ("AMBIENT_GAIN", 1.0, 0.1, 5.0), ("WEATHER_RATE", 1.0, 0.0, 4.0), ("WEATHER_OPACITY", 1.0, 0.0, 2.0), ("SKY_STARS", 26.0, 0.0, 48.0), ("SKY_MILKYWAY", 0.07, 0.0, 0.5), ("LIGHTNING", 1.0, 0.0, 2.0),
];
/// and those that are the world's own and no number of the light; the first two are one thing or another, with nothing between
const WORLDS: [(&str, f64, f64); 3] = [("WEATHER", 0.0, 9.0), ("SEASON", -1.0, 3.0), ("TIME_RATE", 0.0, 3600.0)];

/// the light's numbers as they are now
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Numbers([f64; KNOBS.len()]);
impl Default for Numbers { fn default() -> Self { Numbers(KNOBS.map(|k| k.1)) } }
impl std::ops::Index<Knob> for Numbers { type Output = f64; fn index(&self, k: Knob) -> &f64 { &self.0[k as usize] } }

/// What the player has chosen of how things are shown, in the menu. A game has its own (`hide`), and neither undoes the other's.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Wishes { /** metres and km/h */ pub metric: bool, /** by the names of `hides` */ pub hidden: BTreeSet<String>, /** how well all is kept: -1 spotless, 0 as it came, more is let go */ pub upkeep: f64, /** loops and ramps by rule, where a map has none of its own */ pub stunts: bool, /** the air traffic; none: whoever runs the world has it their own way */ pub flights: Option<crate::flights::Choice> }

/// how a change begins and ends
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Ease { Linear, In, Out, #[default] InOut }
impl Ease {
    pub fn named(s: &str) -> Ease { match s { "linear" => Ease::Linear, "in" => Ease::In, "out" => Ease::Out, _ => Ease::InOut } }
    pub fn at(self, t: f64) -> f64 {
        let x = t.clamp(0.0, 1.0);
        match self { Ease::Linear => x, Ease::In => x * x, Ease::Out => 1.0 - (1.0 - x) * (1.0 - x), Ease::InOut => if x < 0.5 { 2.0 * x * x } else { 1.0 - 2.0 * (1.0 - x) * (1.0 - x) } }
    }
}
struct Leg { name: String, from: f64, to: f64 }
#[derive(Default)]
struct Looks { now: Numbers, hidden: BTreeSet<String>, /** by name, as presets.json has them */ library: BTreeMap<String, BTreeMap<String, f64>>, /** the season somebody asked for: whoever draws takes it */ season: Option<i32>, asked: i32, legs: Vec<Leg>, gone: f64, over: f64, ease: Ease }

fn numbers(v: &Value) -> BTreeMap<String, f64> {
    v.as_object().into_iter().flatten().filter_map(|(k, v)| {
        let (lo, hi) = KNOBS.iter().find(|x| x.0 == k).map(|x| (x.2, x.3)).or(WORLDS.iter().find(|x| x.0 == k).map(|x| (x.1, x.2)))?;
        Some((k.clone(), v.as_f64().filter(|v| v.is_finite())?.clamp(lo, hi)))
    }).collect()
}
/// 0 to 3 from winter, by the day of the year (`seasonOn` in season.ts)
pub fn season_on(day: f64) -> i32 { if !(80.0..335.0).contains(&day) { 0 } else if day < 145.0 { 1 } else if day < 287.0 { 2 } else { 3 } }
/// The day of the year at a moment and a place, degrees east and north, as the seasons north of the equator have it: south of that they are half a year ahead.
pub fn day_there(ms: f64, [east, north]: [f64; 2]) -> f64 {
    let day = ((ms / 3_600_000.0 + east / 15.0) / 24.0).floor() as i64;
    let d = (day - day_of(civil(day).0, 1, 1)) as f64;
    if north < 0.0 { (d + 182.0) % 365.0 } else { d }
}

impl World {
    /// degrees east and north of the map
    pub fn whereabouts(&self) -> [f64; 2] { self.site.as_ref().map_or([-76.7, 39.0], |s| s.place) }
    fn has_looks(&mut self) -> &mut Looks { if self.get::<Looks>().is_none() { self.put(Looks { asked: -2, ..Looks::default() }) } self.get_mut().unwrap() }
    /// the light's numbers as they are now
    pub fn numbers(&self) -> Numbers { self.get::<Looks>().map_or_else(Numbers::default, |l| l.now) }
    /// has a game hidden it, or the player? `hud`, `minimap`, `street-names`, `height`, `heading`, `speed`, `gear`, `goals`, `way`, `traffic`, `signals`, `buildings`, `trees`, `grass`
    pub fn hides(&self, what: &str) -> bool { self.wishes.hidden.contains(what) || self.get::<Looks>().is_some_and(|l| l.hidden.contains(what)) }
    pub fn hide(&mut self, what: &str, on: bool) { let l = self.has_looks(); if on { l.hidden.insert(what.into()); } else { l.hidden.remove(what); } }
    pub fn show_all(&mut self) { if let Some(l) = self.get_mut::<Looks>() { l.hidden.clear() } }
    /// the season somebody asked for since this was last asked, 0 to 3 from winter
    pub fn season_asked(&mut self) -> Option<usize> { let s = self.get_mut::<Looks>()?.season.take()?; Some(if s < 0 { season_on(day_there(self.date, self.whereabouts())) as usize } else { s as usize }) }

    fn knob(&self, name: &str) -> Option<f64> {
        if let Some(i) = KNOBS.iter().position(|k| k.0 == name) { return Some(self.numbers().0[i]) }
        match name { "WEATHER" => Choice::ALL.iter().position(|c| c.1 == self.weather.choice).map(|i| i as f64), "SEASON" => Some(f64::from(self.get::<Looks>().map_or(-2, |l| l.asked))), "TIME_RATE" => Some(self.rate), _ => None }
    }
    fn turn_knob(&mut self, name: &str, v: f64) {
        if let Some(i) = KNOBS.iter().position(|k| k.0 == name) { self.has_looks().now.0[i] = v; return }
        match name {
            // (the last of the web game's is the weather of the services, which is simulated here)
            "WEATHER" => self.weather.choose(Choice::ALL[(v.round().max(0.0) as usize).min(Choice::ALL.len() - 1)].1),
            "SEASON" => { let l = self.has_looks(); let s = v.round() as i32; if l.asked != s { (l.asked, l.season) = (s, Some(s)) } }
            "TIME_RATE" => self.rate = v,
            _ => {}
        }
    }
    /// The world's looks by name: a presets.json, `{ presets: [{ id, values }] }`. Gives back how many there are.
    pub fn learn_looks(&mut self, doc: &Value) -> usize {
        let l = doc["presets"].as_array().into_iter().flatten().filter_map(|p| Some((p["id"].as_str().filter(|s| !s.is_empty())?.to_string(), numbers(&p["values"])))).collect::<BTreeMap<_, _>>();
        let n = l.len();
        self.has_looks().library = l;
        n
    }
    /// To a look, by its name or its numbers, over so many seconds; a second one goes on from wherever the first has got to. False: there is none of that name.
    pub fn look(&mut self, to: &Value, over: f64, ease: Ease) -> bool {
        let to = match to { Value::String(id) => match self.has_looks().library.get(id) { Some(v) => v.clone(), None => return false }, v => numbers(v) };
        let legs = to.iter().filter_map(|(k, v)| { let from = self.knob(k)?; ((from - v).abs() > 1e-9).then(|| Leg { name: k.clone(), from, to: *v }) }).collect();
        let l = self.has_looks();
        (l.legs, l.gone, l.over, l.ease) = (legs, 0.0, if over.is_finite() { over.max(0.0) } else { 0.0 }, ease);
        if l.over == 0.0 { self.looks_on(0.0) }
        true
    }
    /// what is on its way goes on, by real seconds: the clock's own speed may be part of it
    pub(crate) fn looks_on(&mut self, dt: f64) {
        let Some(l) = self.get_mut::<Looks>().filter(|l| !l.legs.is_empty()) else { return };
        l.gone += dt.max(0.0);
        let raw = if l.over > 0.0 { (l.gone / l.over).min(1.0) } else { 1.0 };
        let (e, legs) = (l.ease.at(raw), std::mem::take(&mut l.legs));
        for g in &legs {
            // what has nothing between changes half way, with the rest, and the end is exactly what was asked for
            let half = matches!(g.name.as_str(), "WEATHER" | "SEASON");
            let v = if raw >= 1.0 { g.to } else if half { if e < 0.5 { g.from } else { g.to } } else { g.from + (g.to - g.from) * e };
            if !half || v != g.from { self.turn_knob(&g.name, v) }
        }
        if raw < 1.0 { self.has_looks().legs = legs }
    }
    /// what of the light, the seasons and the clock's speed somebody asked for, to be put back with `looks_back`
    pub(crate) fn looks_now(&self) -> (Numbers, i32, f64) { (self.numbers(), self.get::<Looks>().map_or(-2, |l| l.asked), self.rate) }
    pub(crate) fn looks_back(&mut self, (now, asked, rate): (Numbers, i32, f64)) {
        self.rate = rate;
        // (nobody had asked for a season: it is the day's)
        let Some(l) = self.get_mut::<Looks>() else { return };
        l.legs.clear();
        l.now = now;
        if l.asked != asked { (l.asked, l.season) = (asked, Some(asked.max(-1))) }
    }
    /// is a look still being come to?
    pub fn looks_change(&self) -> bool { self.get::<Looks>().is_some_and(|l| !l.legs.is_empty()) }

    /// "18:30" by the clocks there, or by the sun: "sunset-45m", "sunrise+30m", "sunset". The day stays the same. False: no such hour.
    pub fn set_time(&mut self, when: &str) -> bool {
        let [east, north] = self.site.as_ref().map_or([-76.7, 39.0], |s| s.place);
        let Some(ms) = sun_moment(when, self.date, north, east).or_else(|| local(when, self.date, north, east)) else { return false };
        self.date = ms;
        true
    }
}

const DAY: f64 = 86_400_000.0;
const HOUR: f64 = 3_600_000.0;
/// An hour the sun keeps rather than the clock, on the solar day `ms` falls in; none for anything else, and where the sun does not cross the horizon.
pub fn sun_moment(when: &str, ms: f64, north: f64, east: f64) -> Option<f64> {
    let s = when.trim();
    let (way, rest) = s.strip_prefix("sunset").map(|r| (1.0, r)).or_else(|| s.strip_prefix("sunrise").map(|r| (-1.0, r)))?;
    let by = if rest.is_empty() { 0.0 } else {
        let n = rest.strip_suffix('m').filter(|r| r.len() > 1 && (r.starts_with('+') || r.starts_with('-')) && r[1..].bytes().all(|b| b.is_ascii_digit()))?;
        n.parse::<f64>().ok()?
    };
    let off = east / 360.0 * DAY;
    let noon = ((ms + off) / DAY).floor() * DAY + DAY / 2.0 - off;
    // -0.83: the disc's upper edge, lifted by the air
    let up = |t: f64| sun(t, north, east).0 > -0.83;
    let (mut a, mut b) = (noon, noon + way * DAY / 2.0);
    if !up(a) || up(b) { return None }
    while (b - a).abs() > 10_000.0 { let c = (a + b) / 2.0; if up(c) { a = c } else { b = c } }
    Some(a + by * 60_000.0)
}
/// year, month from 1 and day of a day counted from 1970
pub fn civil(day: i64) -> (i64, i64, i64) {
    let z = day + 719_468;
    let e = z.rem_euclid(146_097);
    let y = (e - e / 1460 + e / 36_524 - e / 146_096) / 365;
    let d = e - (365 * y + y / 4 - y / 100);
    let m = (5 * d + 2) / 153;
    let month = if m < 10 { m + 3 } else { m - 9 };
    (y + z.div_euclid(146_097) * 400 + i64::from(month <= 2), month, d - (153 * m + 2) / 5 + 1)
}
/// the day counted from 1970 of a year, a month from 1 and a day; one the month has not got is its last
pub fn day_of(year: i64, month: i64, day: i64) -> i64 {
    let long = match month { 2 => if year % 4 == 0 && (year % 100 != 0 || year % 400 == 0) { 29 } else { 28 }, 4 | 6 | 9 | 11 => 30, _ => 31 };
    let (y, m) = if month > 2 { (year, month - 3) } else { (year - 1, month + 9) };
    y * 365 + y.div_euclid(4) - y.div_euclid(100) + y.div_euclid(400) + (153 * m + 2) / 5 + day.clamp(1, long) - 1 - 719_468
}
/// Hours the clocks of a place are ahead of Greenwich at a moment: in the United States by its rules, elsewhere by the hour the sun gives.
pub fn hours_ahead(ms: f64, north: f64, east: f64) -> f64 {
    let own = (east / 15.0 + 0.5).floor();
    let american = (north > 24.0 && north < 49.5 && east > -125.0 && east < -66.0) || (north > 51.0 && east < -130.0);
    if !american || !(-9.0..=-5.0).contains(&own) { return own }
    // from two in the morning of the second Sunday of March to two of the first of November, by the clocks of the day before
    let (day, hour) = (((ms + own * HOUR) / DAY).floor() as i64, ((ms + own * HOUR) / HOUR).rem_euclid(24.0));
    let (_, month, d) = civil(day);
    // (1 January 1970 was a Thursday)
    let sunday = |first: i64, n: i64| first + (3 - first).rem_euclid(7) + 7 * (n - 1);
    let first = day - d + 1;
    let summer = match month { 4..=10 => true, 3 => { let s = sunday(first, 2); day > s || day == s && hour >= 2.0 } 11 => { let s = sunday(first, 1); day < s || day == s && hour < 1.0 } _ => false };
    own + f64::from(u8::from(summer))
}
/// "HH:MM" by the clocks there, on the day it is there
fn local(when: &str, ms: f64, north: f64, east: f64) -> Option<f64> {
    let (h, m) = when.trim().split_once(':')?;
    let (h, m) = (h.parse::<u32>().ok().filter(|h| *h < 24)?, m.parse::<u32>().ok().filter(|m| *m < 60)?);
    let day = ((ms + hours_ahead(ms, north, east) * HOUR) / DAY).floor();
    let want = day * DAY + f64::from(h * 60 + m) * 60_000.0;
    let mut t = want - hours_ahead(ms, north, east) * HOUR;
    for _ in 0..2 { t = want - hours_ahead(t, north, east) * HOUR }
    Some(t)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    /// 21 June 2026, 16:00 UTC: noon by Maryland's clocks
    const JUNE: f64 = 1_782_057_600_000.0;
    #[test]
    fn an_hour_by_the_sun_and_by_the_clock() {
        let (n, e) = (39.0, -76.7);
        let set = sun_moment("sunset", JUNE, n, e).unwrap();
        // 20:36 there
        assert!(((set - JUNE) / 60_000.0 - 516.0).abs() < 4.0, "{}", (set - JUNE) / 60_000.0);
        assert!((sun(set, n, e).0 + 0.83).abs() < 0.05);
        assert_eq!(sun_moment("sunset-45m", JUNE, n, e), Some(set - 45.0 * 60_000.0));
        assert!(sun_moment("sunrise+30m", JUNE, n, e).unwrap() < JUNE);
        assert_eq!([sun_moment("17:40", JUNE, n, e), sun_moment("sunset-m", JUNE, n, e), sun_moment("sunsets", JUNE, n, e), sun_moment("sunset", JUNE, 80.0, 0.0)], [None; 4]);
        assert_eq!(local("18:30", JUNE, n, e), Some(JUNE + 6.5 * HOUR));
        assert_eq!(local("25:00", JUNE, n, e), None);
    }
    #[test]
    fn summer_time_begins_and_ends() {
        let at = |day: i64, h: f64| hours_ahead(day as f64 * DAY + h * HOUR, 39.0, -76.7);
        // 8 March and 1 November 2026
        let (march, november) = (20_520, 20_758);
        assert_eq!((civil(march), civil(november)), ((2026, 3, 8), (2026, 11, 1)));
        assert_eq!([at(march, 6.9), at(march, 7.0), at(november, 5.9), at(november, 6.0)], [-5.0, -4.0, -4.0, -5.0]);
        assert_eq!((hours_ahead(JUNE, 21.3, -157.8), hours_ahead(JUNE, 48.0, 11.0)), (-11.0, 1.0));
    }
    #[test]
    fn a_look_is_come_to_and_landed_on() {
        let mut w = World::default();
        assert_eq!(w.learn_looks(&json!({ "presets": [{ "id": "dusk-rain", "values": { "EXPOSURE": 0.7, "WEATHER": 1, "TIME_RATE": 60, "GRASS_HUE": 4 } }, { "name": "no id" }] })), 1);
        assert!(!w.look(&json!("nobody"), 1.0, Ease::InOut) && w.look(&json!("dusk-rain"), 8.0, Ease::InOut));
        w.looks_on(3.9);
        assert!(w.weather.choice == Choice::Clear && w.numbers()[Knob::Exposure] < 1.35 && w.numbers()[Knob::Exposure] > 1.0);
        w.looks_on(0.2);
        assert_eq!(w.weather.choice, Choice::Rain);
        w.looks_on(4.0);
        assert!(!w.looks_change() && w.numbers()[Knob::Exposure] == 0.7 && w.rate == 60.0);
        // a second one goes on from where the first has got to; past the end of a knob there is nothing
        w.look(&json!({ "EXPOSURE": 100 }), 2.0, Ease::Linear);
        w.looks_on(1.0);
        assert!((w.numbers()[Knob::Exposure] - 2.35).abs() < 1e-9);
        w.look(&json!({ "EXPOSURE": 0.35, "SEASON": 0 }), 1.0, Ease::Linear);
        w.looks_on(0.4);
        assert!((w.numbers()[Knob::Exposure] - 1.55).abs() < 1e-9 && w.season_asked().is_none());
        w.looks_on(0.6);
        assert_eq!((w.numbers()[Knob::Exposure], w.season_asked(), w.season_asked()), (0.35, Some(0), None));
        w.look(&json!({ "CONTRAST": 1.0 }), 0.0, Ease::InOut);
        assert_eq!(w.numbers()[Knob::Contrast], 1.0);
    }
    #[test]
    fn a_day_there_and_back() {
        for d in [-719_000, -1, 0, 59, 11_016, 20_741, 60_000] { let (y, m, n) = civil(d); assert_eq!(day_of(y, m, n), d) }
        assert_eq!((civil(day_of(2027, 2, 31)), civil(day_of(2028, 2, 31))), ((2027, 2, 28), (2028, 2, 29)));
    }
    #[test]
    fn hidden_until_shown() {
        let mut w = World::default();
        w.hide("hud", true); w.hide("traffic", true); w.hide("hud", false);
        assert!(w.hides("traffic") && !w.hides("hud"));
        // (what the player does not want to see is not a game's to show)
        w.wishes.hidden.insert("speed".into());
        w.show_all();
        assert!(!w.hides("traffic") && w.hides("speed"));
    }
}
