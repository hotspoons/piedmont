//! The menu, which the native game and the page have in common: it is drawn with the picture (`hud.rs`), and played with
//! the keys, a pad or the mouse. What is of the world it does itself, at once: vehicle, weather, the hour. For the rest,
//! which are the host's, it asks (`asks`). What was chosen is `now`, for the host to keep between runs.
use crate::{govern::{Governor, Took, HIGH, LEVELS, RATES}, light::SEASONS, tuner::{Tuner, Tuning}};
use keys::Page;
use piedmont_engine::{vehicles::Group, by_the_sun, input::{self, Binds, Pad}, looks::{civil, day_of, season_on, Wishes}, weather::Choice, World};
use serde_json::{json, Value};
use std::collections::BTreeSet;
mod keys;

/// the maps that come with the program, by the name of their folder and as people call them; the first is where one begins
pub fn ours() -> Vec<(String, String)> { serde_json::from_str(include_str!("../../../tools/maps.json")).expect("tools/maps.json") }
/// a TypeScript game that comes with the program: the name of its file, and what people read
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Played { pub id: String, pub title: String, pub about: String }
/// all of them, and the levels of the engine; the first is none
fn games() -> Vec<Played> {
    let mut v = vec![Played { id: String::new(), title: "Free driving".into(), about: "The map and everything on it, and nobody who wants anything of you.".into() }];
    let all: Vec<Value> = serde_json::from_str(include_str!("../../../tools/games.json")).expect("tools/games.json");
    v.extend(all.iter().map(|g| { let s = |k: &str| g[k].as_str().unwrap_or_default().to_string(); Played { id: s("id"), title: s("title"), about: s("about") } }));
    v.extend(piedmont_engine::level::OURS.iter().map(|o| Played { id: o.0.into(), title: o.1.into(), about: o.2.into() }));
    v
}
/// what people call a map, by the name of its folder or by the name it has already
pub fn called(name: &str) -> String { if name.contains(|c: char| c.is_uppercase() || c == ' ') { name.into() } else { ours().into_iter().find(|o| o.0 == name).map_or_else(|| words(name), |o| o.1) } }
/// a map's folder as people would write it: odenton-md is Odenton, MD
fn words(slug: &str) -> String {
    let mut w: Vec<String> = slug.split(['-', '_']).filter(|w| !w.is_empty()).map(String::from).collect();
    let state = w.pop_if(|s| s.len() == 2 && !slug.starts_with(s.as_str()));
    if let Some(f) = w.first_mut() { let up = f.chars().next().map_or(0, char::len_utf8); let head = f[..up].to_uppercase(); f.replace_range(..up, &head) }
    w.join(" ") + &state.map_or(String::new(), |s| format!(", {}", s.to_uppercase()))
}
const YEARS: std::ops::RangeInclusive<i64> = 1900..=2100;
const MONTHS: [&str; 12] = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/// what stands beside the small map and round it, by the names of `World::hides`
const SHOWN: &[(&str, &str)] = &[("minimap", "Small map"), ("street-names", "Street name"), ("height", "Height"), ("heading", "Heading"), ("speed", "Speed"), ("gear", "Gear"), ("goals", "Goals and score"), ("way", "The way there")];
/// what the world is made of, by the same
const LAYERS: &[(&str, &str)] = &[("trees", "Trees"), ("grass", "Grass"), ("buildings", "Buildings"), ("traffic", "Traffic"), ("signals", "Traffic lights")];
/// how well a place is kept (world/upkeep.ts), and what the shaders make of it (`amount` of stuff.wgsl)
const UPKEEP: [(&str, f64); 4] = [("idyllic", -1.0), ("lived in", 0.0), ("worn", 0.28), ("neglected", 0.65)];
/// what the water mirrors, by `mirror` of the water's numbers
const REFLECTS: [&str; 3] = ["sky only", "simple", "full"];
const FAMILIES: [&str; 4] = ["   surroundings", "   weather", "   tyres, vehicles", "   weapons"];
/// what is kept between runs
#[derive(Clone, Debug, PartialEq)]
pub struct Settings { pub map: Option<String>, pub vehicle: String, pub weather: Choice, /** by the sun; none: never chosen */ pub hour: Option<f64>, /** which of SEASONS */ pub season: usize, /** 0 to 1 each */ pub volume: f64, pub engine: f64, pub effects: f64, /** s the press that got into a vehicle is held for a new one */ pub hold: f64, /** the whole screen; none: never chosen */ pub full: Option<bool>, /** what was turned in the tuning panel */ pub tuning: Tuning, /** the keys and buttons that are not as they came */ pub binds: Binds, /** the day, counted from 1970; none: never chosen */ pub day: Option<i64>, /** date and hour are what they are there now */ pub clock: bool, pub puddles: bool, pub mute: bool, /** the world, the weather, vehicles, weapons */ pub families: [f64; 4], /** metres and km/h */ pub metric: bool, /** what is not shown, by the names of `World::hides` */ pub hidden: BTreeSet<String>, /** which of UPKEEP */ pub upkeep: usize, /** which of REFLECTS */ pub reflects: usize, /** which of LEVELS */ pub detail: usize, /** pictures a second to be held, one of RATES; 0: none */ pub rate: u32, /** 0 to 1 each: the menu's own sounds, and how hard a pad is shaken */ pub menus: f64, pub rumble: f64, /** loops and ramps by rule */ pub stunts: bool, /** the camera goes up for down, by the mouse and by the pad */ pub invert_mouse: bool, pub invert_pad: bool }
impl Default for Settings { fn default() -> Self { Settings { map: None, vehicle: "drive".into(), weather: Choice::Clear, hour: None, season: 2, volume: 0.8, engine: 1.0, effects: 0.7, hold: 0.5, full: None, tuning: Tuning::default(), binds: Binds::default(), day: None, clock: false, puddles: false, mute: false, families: [1.0; 4], metric: false, hidden: BTreeSet::new(), upkeep: 1, reflects: 2, detail: HIGH, rate: 60, menus: 1.0, rumble: 1.0, stunts: false, invert_mouse: false, invert_pad: false } } }
impl Settings {
    /// whatever in it is not what it should be is as if it were not there
    pub fn read(v: &Value) -> Settings {
        let d = Settings::default();
        let of = |k: &str, or: f64| v[k].as_f64().filter(|n| (0.0..=1.0).contains(n)).unwrap_or(or);
        Settings {
            map: v["map"].as_str().filter(|s| !s.is_empty()).map(String::from), vehicle: v["vehicle"].as_str().filter(|s| !s.is_empty()).map_or(d.vehicle, String::from),
            weather: v["weather"].as_str().and_then(Choice::named).unwrap_or(d.weather), hour: v["hour"].as_f64().filter(|h| (0.0..24.0).contains(h)),
            season: v["season"].as_str().and_then(|s| SEASONS.iter().position(|x| x.0 == s)).unwrap_or(d.season), volume: of("volume", d.volume), engine: of("engine", d.engine), effects: of("effects", d.effects), hold: v["hold"].as_f64().filter(|s| (0.2..=3.0).contains(s)).unwrap_or(d.hold), full: v["full"].as_bool(),
            tuning: Tuning::read(v), binds: Binds { keys: binds(&v["keys"], false), pads: binds(&v["pads"], true) },
            day: v["day"].as_i64().filter(|d| YEARS.contains(&civil(*d).0)), clock: v["clock"] == true, puddles: v["puddles"] == true, mute: v["mute"] == true, metric: v["metric"] == true,
            families: std::array::from_fn(|i| v["families"][i].as_f64().filter(|n| (0.0..=1.0).contains(n)).unwrap_or(1.0)),
            hidden: v["hidden"].as_array().into_iter().flatten().filter_map(|h| SHOWN.iter().chain(LAYERS).find(|s| Some(s.0) == h.as_str())).map(|s| s.0.into()).collect(),
            upkeep: UPKEEP.iter().position(|u| v["upkeep"] == u.0).unwrap_or(d.upkeep), reflects: REFLECTS.iter().position(|u| v["reflections"] == *u).unwrap_or(d.reflects),
            detail: LEVELS.iter().position(|u| v["detail"] == *u).unwrap_or(d.detail), rate: v["rate"].as_u64().and_then(|r| RATES.into_iter().find(|x| u64::from(*x) == r)).unwrap_or(d.rate),
            menus: of("menus", d.menus), rumble: of("rumble", d.rumble),
            stunts: v["stunts"] == true, invert_mouse: v["invertMouse"] == true, invert_pad: v["invertPad"] == true,
        }
    }
    /// writes them into what is kept already, and leaves the rest of that alone
    pub fn write(&self, v: &mut Value) {
        if !v.is_object() { *v = json!({}) }
        for (k, x) in [("vehicle", json!(self.vehicle)), ("weather", json!(self.weather.name())), ("season", json!(SEASONS[self.season].0)), ("volume", json!(self.volume)), ("engine", json!(self.engine)), ("effects", json!(self.effects)), ("hold", json!(self.hold))] { v[k] = x }
        self.tuning.write(v);
        for (k, x) in [("clock", json!(self.clock)), ("puddles", json!(self.puddles)), ("mute", json!(self.mute)), ("metric", json!(self.metric)), ("families", json!(self.families)), ("hidden", json!(self.hidden)), ("upkeep", json!(UPKEEP[self.upkeep].0)), ("reflections", json!(REFLECTS[self.reflects])), ("detail", json!(LEVELS[self.detail])), ("rate", json!(self.rate)), ("menus", json!(self.menus)), ("rumble", json!(self.rumble)), ("stunts", json!(self.stunts)), ("invertMouse", json!(self.invert_mouse)), ("invertPad", json!(self.invert_pad))] { v[k] = x }
        if let Some(d) = self.day { v["day"] = json!(d) }
        (v["keys"], v["pads"]) = (json!(self.binds.keys), json!(self.binds.pads));
        if let Some(m) = &self.map { v["map"] = json!(m) }
        if let Some(h) = self.hour { v["hour"] = json!(h) }
        if let Some(f) = self.full { v["full"] = json!(f) }
    }
}
/// what is kept of keys or of buttons, as far as the game knows it
fn binds(v: &Value, pad: bool) -> std::collections::BTreeMap<String, Vec<String>> {
    let mut b = Binds::default();
    for (a, c) in v.as_object().into_iter().flatten() {
        let Some(c) = c.as_array().filter(|_| input::usual(a, pad).is_some()) else { continue };
        b.set(a, pad, c.iter().filter_map(|c| c.as_str()).filter(|c| input::is_pad(c) == pad).map(String::from).collect())
    }
    if pad { b.pads } else { b.keys }
}
/// A choice of the host's own among a few, and what there is to say of how it goes: the menu shows it and knows nothing of it.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Pick { pub name: String, pub of: Vec<String>, pub now: usize, pub says: Vec<String> }
/// what only the host can do
#[derive(Clone, Debug, PartialEq)]
pub enum Ask { Map(String), /** a game by the name of its file, from its beginning; empty: none */ Game(String), /** the whole screen, or a window */ Full(bool), Season, Volumes, /** another of `Menu::picks` was chosen */ Pick(usize), Quit }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Row { On, Race, Again, Map, Game, Vehicle, Stunts, Open(Part), Weather, Puddles, Hour, Clock, Season, Day, Month, Year, Mute, Volume, Engine, Effects, Family(usize), Menus, Rumble, Pick(usize), Detail, Rate, Reflects, Upkeep, Layer(usize), Full, Metric, Hide, Shown(usize), Tuning, /** the mouse's, and the pad's */ Invert(bool), Keys, Quit, /** to the page this one was opened from */ Up }
/// a page of rows, and what stands over it
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
enum Part { #[default] Main, Sky, Picture, Sound, Screen }
impl Part { fn title(self) -> &'static str { match self { Part::Main => "Piedmont", Part::Sky => "Time and weather", Part::Picture => "Picture", Part::Sound => "Sound and rumble", Part::Screen => "Screen" } } }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Act { Up, Down, Left, Right, Take, Back }
/// s until a button that is held goes on by itself, and from one time to the next
const WAITS: f64 = 0.4;
const AGAIN: f64 = 0.11;
/// In units of `dot`: how wide it is, where in a line the choice begins, and how wide the arrows on either side of that are.
const WIDE: f32 = 372.0;
const AT: f32 = 84.0;
pub(crate) const ARROW: f32 = 12.0;
/// what it sounds like (`ui/uisound.ts`): Hz, s, how loud; another row, something chosen, and the menu opened or shut
const MOVED: [f64; 3] = [880.0, 0.035, 0.18];
const TAKEN: [f64; 3] = [1320.0, 0.07, 0.22];
const SHOWS: [f64; 3] = [660.0, 0.06, 0.2];
/// how many letters of what the host says go in a line
const LONG: usize = 60;
/// what is written from where in a line; whether it is the one chosen, whether it is over the others; and a bar, from where, and how much of it is full
#[derive(Default)]
pub(crate) struct Line { pub cells: Vec<(f32, String)>, pub on: bool, pub head: bool, pub bar: Option<(f32, f32)> }
pub(crate) fn line(s: impl Into<String>) -> Line { Line { cells: vec![(0.0, s.into())], ..Line::default() } }

pub struct Menu {
    pub open: bool, pub now: Settings, pub asks: Vec<Ask>, /** something of `now` is another since the host last looked */ pub changed: bool,
    /// the maps one can open: the name it is asked for by, and the one that is shown
    pub maps: Vec<(String, String)>,
    /// the game that is played, by the name of its file; empty: none. The host says it
    pub playing: String,
    /// is it on the whole screen? None: the host cannot say, and it is not asked for
    pub full: Option<bool>,
    /// what else the host has to choose from
    pub picks: Vec<Pick>,
    /// has it a way out of the game? A page has not
    pub quits: bool,
    /// what is to be heard of it now, for the host to play: Hz, s, how loud
    pub blip: Option<[f64; 3]>,
    /// why no pad can be shaken here; none: it can
    pub still: Option<&'static str>,
    /// what time it really is, ms since 1970, UTC; none: the host cannot say
    pub clock: Option<fn() -> f64>,
    /// the tuning panel; open while the menu is not
    pub(crate) tuner: Tuner,
    governor: Governor,
    games: Vec<Played>, game: usize, /** a race is on */ race: bool, vehicles: Vec<(String, String, Group)>, map: usize, vehicle: usize, part: Part, row: usize, /** another season is wanted once whoever goes through the months has come to rest: all that grows is made anew for it */ due: Option<(Part, usize)>, keys: Page, /** which of the player's keys these are, for a world that has not got them yet */ bound: u32, was: Pad, held: Option<(Act, f64)>, /** a pad's button that closed it is still down */ rests: bool, why: String,
}
impl Menu {
    pub fn new(now: Settings, quits: bool) -> Menu { Menu { open: false, now, asks: vec![], changed: false, maps: vec![], playing: String::new(), full: None, picks: vec![], quits, tuner: Tuner::default(), governor: Governor::default(), games: games(), game: 0, race: false, vehicles: vec![], map: 0, vehicle: 0, part: Part::Main, row: 0, due: None, clock: None, blip: None, still: None, keys: Page::default(), bound: 1, was: Pad::default(), held: None, rests: false, why: String::new() } }
    fn rows(&self) -> Vec<Row> {
        use Row::*;
        let v: Vec<Row> = match self.part {
            Part::Main => vec![On, Race, Again, Map, Game, Vehicle, Stunts, Open(Part::Sky), Open(Part::Picture), Open(Part::Sound), Open(Part::Screen), Tuning, Invert(false), Invert(true), Keys, Quit],
            Part::Sky => vec![Weather, Puddles, Hour, Clock, Season, Day, Month, Year, Up],
            Part::Picture => [Detail, Rate, Reflects, Upkeep].into_iter().chain((0..self.picks.len()).map(Pick)).chain((0..LAYERS.len()).map(Layer)).chain([Up]).collect(),
            Part::Sound => [Mute, Volume, Engine, Effects].into_iter().chain((0..4).map(Family)).chain([Menus, Rumble, Up]).collect(),
            Part::Screen => [Full, Metric, Hide].into_iter().chain((0..SHOWN.len()).map(Shown)).chain([Up]).collect(),
        };
        v.into_iter().filter(|r| match r { Quit => self.quits, Again => !self.playing.is_empty(), Clock => self.clock.is_some(), Race => self.race, Full => self.full.is_some(), Map => !self.maps.is_empty(), Vehicle => !self.vehicles.is_empty(), _ => true }).collect()
    }
    pub fn show(&mut self, w: &mut World, on: bool) {
        if on != self.open { self.blip = Some(SHOWS) }
        (self.open, w.paused, self.held) = (on, on, None);
        self.go(Part::Main);
        self.row = 0;
        self.keys.show(false);
        self.why.clear();
        if !on { return }
        w.input.let_go();
        self.vehicles = w.offered().into_iter().filter_map(|i| { let n = w.library.resolve(&i).ok()?["name"].as_str().map_or(i.clone(), String::from); let g = w.library.group(&i); Some((i, n, g)) }).collect();
        self.vehicle = self.vehicles.iter().position(|v| v.0 == w.mode()).unwrap_or(0);
        self.here();
        self.game = self.games.iter().position(|g| g.id == self.playing).unwrap_or(0);
        self.race = w.races().is_some_and(|r| r.on());
        self.now.weather = w.weather.choice;
        self.binds(w, false)
    }
    /// to a page, or back from one, on the row that opened it
    fn go(&mut self, to: Part) { let from = std::mem::replace(&mut self.part, to); self.row = self.rows().iter().position(|r| *r == Row::Open(from)).unwrap_or(0); self.why.clear() }
    /// The player's own keys, and what they want to see, for a world that has others; true: they are not what they were.
    fn binds(&mut self, w: &mut World, other: bool) {
        if other { self.bound += 1; self.changed = true }
        if w.input.bound == self.bound { return }
        let (n, new) = (&self.now, w.input.bound == 0);
        w.input.bind(&n.binds);
        w.input.bound = self.bound;
        w.wishes = Wishes { metric: n.metric, hidden: n.hidden.clone(), upkeep: UPKEEP[n.upkeep].1, stunts: n.stunts };
        w.weather.puddle(n.puddles);
        if let (true, Some(d)) = (new, n.day) { w.date = by_the_sun(d, hour(w).1, east(w)) }
    }
    fn here(&mut self) { self.map = self.maps.iter().position(|m| Some(&m.0) == self.now.map.as_ref()).unwrap_or(0) }
    /// the maps there are, once they are known
    pub fn know(&mut self, maps: Vec<(String, Option<String>)>) {
        let ours = ours();
        self.maps = maps.into_iter().map(|(n, t)| { let t = t.or_else(|| ours.iter().find(|o| o.0 == n).map(|o| o.1.clone())).unwrap_or_else(|| words(&n)); (n, t) }).collect();
        self.here()
    }
    /// A key by the browser's name for it, as it goes down, or down again by being held. True: it was the menu's, and nobody else is to have it.
    pub fn key(&mut self, w: &mut World, code: &str, again: bool) -> bool {
        if !self.open { let (mine, keep) = self.tuner.key(&mut self.now.tuning, code, again); self.changed |= keep; if mine { return true } }
        if self.keys.open { if let Some(other) = self.keys.key(&w.input, &mut self.now.binds, code, again) { self.binds(w, other); return true } }
        if code == "Escape" { if !again { if self.keys.open { self.keys.open = false } else if self.open && self.part != Part::Main { self.go(Part::Main) } else { self.show(w, !self.open) } } return true }
        if !self.open { return false }
        let act = match code { "ArrowUp" | "KeyW" => Act::Up, "ArrowDown" | "KeyS" => Act::Down, "ArrowLeft" | "KeyA" => Act::Left, "ArrowRight" | "KeyD" => Act::Right, "Enter" | "NumpadEnter" | "Space" if !again => Act::Take, _ => return true };
        self.act(w, act);
        true
    }
    /// Once a picture, with the pad as it is: gives back what the game is to have of it, which is nothing while this is open.
    pub fn pad(&mut self, w: &mut World, p: Pad, dt: f64) -> Pad {
        (w.input.patience, w.input.invert) = (self.now.hold, [self.now.invert_mouse, self.now.invert_pad]);
        self.binds(w, false);
        // (a game has its own hour)
        if let Some(now) = self.clock.filter(|_| self.now.clock && self.playing.is_empty()) { w.date = now() }
        if self.due.is_some_and(|d| !self.open || d != (self.part, self.row)) { self.due = None; self.asks.push(Ask::Season) }
        // (a game's own season is for the game, and not kept)
        if let Some(s) = w.season_asked().filter(|s| *s != self.now.season) { self.now.season = s; self.asks.push(Ask::Season) }
        let was = std::mem::replace(&mut self.was, p);
        let down = |p: &Pad, a: Act| p.connected && match a {
            Act::Up => p.buttons[12] > 0.5 || p.axes[1] < -0.6, Act::Down => p.buttons[13] > 0.5 || p.axes[1] > 0.6,
            Act::Left => p.buttons[14] > 0.5 || p.axes[0] < -0.6, Act::Right => p.buttons[15] > 0.5 || p.axes[0] > 0.6,
            Act::Take => p.buttons[0] > 0.5, Act::Back => p.buttons[1] > 0.5,
        };
        let edge = |i: usize| p.connected && p.buttons[i] > 0.5 && was.buttons[i] <= 0.5;
        if self.keys.waits() || self.keys.open && edge(2) {
            self.held = None;
            let other = if !self.keys.waits() { self.keys.none(&w.input, &mut self.now.binds, true) } else if edge(9) { self.keys.forget(); false } else { self.keys.pad(&w.input, &mut self.now.binds, &p, &was) };
            self.binds(w, other)
        }
        else if edge(9) { self.show(w, !self.open); self.rests = true }
        else if self.open || self.tuner.open {
            // (over the panel only the cross chooses: the sticks still drive)
            let open = self.open;
            let down = |p: &Pad, a: Act| if open { down(p, a) } else { down(&Pad { axes: [0.0; 4], ..*p }, a) };
            for a in [Act::Up, Act::Down, Act::Left, Act::Right, Act::Take, Act::Back] { if down(&p, a) && !down(&was, a) { self.tuner.again(false); self.press(w, a); self.held = Some((a, WAITS)) } }
            if let Some((a, t)) = self.held {
                if !down(&p, a) { self.held = None } else if !matches!(a, Act::Take | Act::Back) {
                    // (a slow picture is not a long press)
                    let left = t - dt.min(0.05);
                    self.held = Some((a, if left <= 0.0 { self.tuner.again(true); self.press(w, a); AGAIN } else { left }));
                }
            }
            if open { self.rests = true }
        }
        let p = self.tuner.rest(p);
        if self.open { return Pad { connected: p.connected, ..Pad::default() } }
        // (the button that closed it is not also a jump)
        if self.rests && p.connected && p.buttons.iter().any(|b| *b > 0.5) { return Pad { connected: true, ..Pad::default() } }
        self.rests = false;
        p
    }
    fn press(&mut self, w: &mut World, a: Act) { if self.open { self.act(w, a) } else if self.tuner.open { self.changed |= self.tuner.act(&mut self.now.tuning, a) } }
    /// Once a picture, before it is drawn: `all` calls what it is given with everybody who has numbers to be turned.
    pub fn turn(&mut self, all: &mut dyn FnMut(&mut dyn FnMut(&mut dyn piedmont_tune::Tuned))) {
        let mut under = self.governor.numbers(self.now.detail);
        // (of the level's and what was chosen, the less)
        if self.now.reflects != 2 { let m = under.entry("water.mirror".into()).or_insert(2.0); *m = m.min(self.now.reflects as f64) }
        self.tuner.lay_under(under);
        self.tuner.turn(&self.now.tuning, all)
    }
    /// Once a picture: how long the last one took. The governor takes from what is drawn, or gives it back, but not from what somebody turned themselves.
    pub fn took(&mut self, t: Took) { let moved = &self.now.tuning.moved; self.governor.tick(t, self.now.detail, self.now.rate, &|k| !moved.contains_key(k)) }
    pub(crate) fn every(&self) -> u32 { self.governor.every(self.now.detail) }
    /// the tuning panel is there, and has a pad's cross
    pub fn turns(&self) -> bool { self.tuner.open && !self.open }
    /// the mouse's wheel is for it, and not for the map
    pub fn rolls(&self) -> bool { self.open || self.tuner.open }
    /// the mouse's button came up
    pub fn let_go(&mut self) { self.changed |= self.tuner.let_go() }
    pub fn wheel(&mut self, by: f64) { if self.open { if self.keys.open { self.keys.wheel(by) } } else { self.tuner.wheel(by) } }
    /// The mouse over it, 0 to 1 across and down the picture, and whether it was pressed just now. True: it is not the game's.
    pub fn point(&mut self, w: &mut World, at: [f64; 2], size: [u32; 2], pressed: bool) -> bool {
        if self.open { self.over(w, at, size, pressed); return true }
        let (mine, keep) = self.tuner.point(&mut self.now.tuning, at, size, pressed);
        self.changed |= keep;
        mine
    }
    fn over(&mut self, w: &mut World, [x, y]: [f64; 2], size: [u32; 2], pressed: bool) {
        let (b, d) = (self.place(size), f64::from(dot(size)));
        let (x, y) = (x * f64::from(size[0]) - f64::from(b[0]), y * f64::from(size[1]) - f64::from(b[1]));
        let i = (y / (STEP as f64 * d)).floor() - 2.0;
        let x = (x / d) as f32;
        if self.keys.open {
            if pressed && self.keys.waits() { self.keys.forget() } else if (0.0..=WIDE).contains(&x) && i >= 0.0 && self.keys.over(i as usize) && pressed { self.act(w, Act::Take) }
            return
        }
        if !(0.0..=WIDE).contains(&x) || i < 0.0 || i as usize >= self.rows().len() { return }
        if self.row != i as usize { self.blip = Some(MOVED) }
        self.row = i as usize;
        if !pressed { return }
        // on the arrows, a step; on the rest of the line, whatever choosing it does
        self.act(w, if x < AT || !self.steps() { Act::Take } else if x < AT + 1.5 * ARROW { Act::Left } else if x > WIDE - 1.5 * ARROW { Act::Right } else { Act::Take })
    }
    fn row(&self) -> Row { self.rows()[self.row.min(self.rows().len() - 1)] }
    fn steps(&self) -> bool { !matches!(self.row(), Row::On | Row::Race | Row::Again | Row::Open(_) | Row::Up | Row::Tuning | Row::Keys | Row::Quit) }
    fn act(&mut self, w: &mut World, a: Act) {
        let n = self.rows().len();
        self.blip = Some(if matches!(a, Act::Up | Act::Down) { MOVED } else { TAKEN });
        if self.keys.open { let other = self.keys.act(&mut self.now.binds, a); self.binds(w, other); return }
        let row = self.row();
        match a {
            Act::Up => { self.row = (self.row + n - 1) % n; self.why.clear() }
            Act::Down => { self.row = (self.row + 1) % n; self.why.clear() }
            Act::Back => if self.part == Part::Main { self.show(w, false) } else { self.go(Part::Main) },
            Act::Left | Act::Right => self.step(w, row, if a == Act::Left { -1 } else { 1 }),
            Act::Take => match row {
                Row::On => self.show(w, false),
                Row::Tuning => { self.show(w, false); self.tuner.show(true) }
                Row::Keys => self.keys.show(true),
                Row::Quit => self.asks.push(Ask::Quit),
                Row::Open(p) => self.go(p),
                Row::Up => self.go(Part::Main),
                Row::Again => { self.show(w, false); self.asks.push(Ask::Game(self.playing.clone())) }
                Row::Race => { self.show(w, false); if let Some(r) = w.races_mut() { r.abandon() } }
                Row::Game => { let id = self.games[self.game].id.clone(); self.show(w, false); if !(id.is_empty() && self.playing.is_empty()) { self.asks.push(Ask::Game(id)) } }
                Row::Map => { let m = self.maps[self.map].0.clone(); self.show(w, false); if self.now.map.as_ref() != Some(&m) { self.now.map = Some(m.clone()); self.changed = true; self.asks.push(Ask::Map(m)) } }
                Row::Vehicle => {
                    let id = self.vehicles[self.vehicle].0.clone();
                    if id != w.mode() { if let Err(e) = w.set_mode(&id, None) { self.why = e; return } self.now.vehicle = id; self.changed = true }
                    self.show(w, false)
                }
                _ => self.step(w, row, 1),
            },
        }
    }
    fn step(&mut self, w: &mut World, row: Row, by: i64) {
        let on = |i: usize, n: usize| (i as i64 + by).rem_euclid(n as i64) as usize;
        let part = |v: f64| ((v * 10.0).round() + by as f64).clamp(0.0, 10.0) / 10.0;
        match row {
            Row::Map => { self.map = on(self.map, self.maps.len()); return }
            Row::Game => { self.game = on(self.game, self.games.len()); return }
            Row::Full => { let f = !self.full.unwrap_or(false); (self.full, self.now.full) = (Some(f), Some(f)); self.asks.push(Ask::Full(f)) }
            Row::Vehicle => { self.vehicle = on(self.vehicle, self.vehicles.len()); self.why.clear(); return }
            Row::Weather => { let i = Choice::ALL.iter().position(|c| c.1 == self.now.weather).unwrap_or(0); self.now.weather = Choice::ALL[on(i, Choice::ALL.len())].1; w.weather.choose(self.now.weather) }
            Row::Hour => {
                let (day, hour) = hour(w);
                // to the next whole hour, that way; the day stays the same
                let h = (if by > 0 { (hour + 0.01).floor() + 1.0 } else { (hour - 0.01).ceil() - 1.0 }).rem_euclid(24.0);
                w.date = by_the_sun(day, h, east(w));
                (self.now.hour, self.now.clock) = (Some(h), false);
            }
            Row::Day | Row::Month | Row::Year => {
                let (day, h) = hour(w);
                let (y, m, d) = civil(day);
                let to = match row { Row::Day => day + by, Row::Month => day_of(y + (m - 1 + by).div_euclid(12), (m - 1 + by).rem_euclid(12) + 1, d), _ => day_of(y + by, m, d) };
                if !YEARS.contains(&civil(to).0) { return }
                w.date = by_the_sun(to, h, east(w));
                (self.now.day, self.now.clock) = (Some(to), false);
                self.grows(to)
            }
            Row::Clock => {
                self.now.clock = !self.now.clock;
                if let Some(now) = self.clock.filter(|_| self.now.clock) { w.date = now(); self.grows(hour(w).0) } else { let (d, h) = hour(w); (self.now.day, self.now.hour) = (Some(d), Some(h)) }
            }
            Row::Puddles => { self.now.puddles = !self.now.puddles; self.binds(w, true) }
            Row::Stunts => { self.now.stunts = !self.now.stunts; self.binds(w, true) }
            Row::Invert(pad) => { let on = if pad { &mut self.now.invert_pad } else { &mut self.now.invert_mouse }; *on = !*on }
            Row::Metric => { self.now.metric = !self.now.metric; self.binds(w, true) }
            Row::Upkeep => { self.now.upkeep = on(self.now.upkeep, UPKEEP.len()); self.binds(w, true) }
            Row::Shown(i) | Row::Layer(i) => { let n = if matches!(row, Row::Layer(_)) { LAYERS } else { SHOWN }[i].0; if !self.now.hidden.remove(n) { self.now.hidden.insert(n.into()); } self.binds(w, true) }
            Row::Hide => { w.board.hidden = !w.board.hidden; return }
            Row::Detail => { self.now.detail = on(self.now.detail, LEVELS.len()); self.governor.reset() }
            Row::Rate => { let i = RATES.iter().position(|r| *r == self.now.rate).unwrap_or(0); self.now.rate = RATES[on(i, RATES.len())]; self.governor.reset() }
            Row::Reflects => self.now.reflects = on(self.now.reflects, REFLECTS.len()),
            Row::Mute => { self.now.mute = !self.now.mute; self.asks.push(Ask::Volumes) }
            Row::Family(i) => { self.now.families[i] = part(self.now.families[i]); self.asks.push(Ask::Volumes) }
            Row::Menus => { self.now.menus = part(self.now.menus); self.asks.push(Ask::Volumes) }
            Row::Rumble => { if self.still.is_some() { return } self.now.rumble = part(self.now.rumble) }
            Row::Season => { self.due = None; self.now.season = on(self.now.season, SEASONS.len()); self.asks.push(Ask::Season) }
            Row::Volume => { self.now.volume = part(self.now.volume); self.asks.push(Ask::Volumes) }
            Row::Engine => { self.now.engine = part(self.now.engine); self.asks.push(Ask::Volumes) }
            Row::Effects => { self.now.effects = part(self.now.effects); self.asks.push(Ask::Volumes) }
            Row::Pick(i) => { let p = &mut self.picks[i]; p.now = on(p.now, p.of.len().max(1)); self.asks.push(Ask::Pick(i)); return }
            Row::On | Row::Race | Row::Again | Row::Open(_) | Row::Up | Row::Tuning | Row::Keys | Row::Quit => return,
        }
        self.changed = true;
    }
    /// the season goes with the date
    fn grows(&mut self, day: i64) { let s = season_on((day - day_of(civil(day).0, 1, 1)) as f64) as usize; if s != self.now.season { self.now.season = s; self.due = Some((self.part, self.row)) } }
    /// what the row in hand says
    pub fn reads(&self, w: &World) -> String { self.lines(w).iter().filter(|l| l.on).flat_map(|l| &l.cells).map(|c| c.1.as_str()).collect::<Vec<_>>().join(" ") }
    pub(crate) fn lines(&self, w: &World) -> Vec<Line> {
        if self.keys.open { return self.keys.lines(&w.input) }
        let mut v = vec![Line { head: true, ..line(self.part.title()) }, line("")];
        for (i, r) in self.rows().into_iter().enumerate() {
            let volume = |v: f64| format!("{:.0} %", v * 100.0);
            let yes = |b: bool| if b { "on" } else { "off" }.to_string();
            let (name, is) = match r {
                Row::Again => ("Begin the game again", String::new()), Row::Open(p) => (p.title(), String::new()), Row::Up => ("Back", String::new()),
                Row::Puddles => ("Puddles", if self.now.puddles { "all the time" } else { "after rain" }.into()), Row::Clock => ("Real clock", yes(self.now.clock)),
                Row::Day => ("Day", civil(hour(w).0).2.to_string()), Row::Month => ("Month", MONTHS[civil(hour(w).0).1 as usize - 1].into()), Row::Year => ("Year", civil(hour(w).0).0.to_string()),
                Row::Mute => ("Mute", yes(self.now.mute)), Row::Family(i) => (FAMILIES[i], volume(self.now.families[i])),
                Row::Menus => ("   menus", volume(self.now.menus)), Row::Rumble => ("Rumble", if self.still.is_some() { "not here".into() } else { volume(self.now.rumble) }),
                Row::Detail => ("Detail", LEVELS[self.now.detail].into()), Row::Rate => ("Hold the rate", if self.now.rate == 0 { "off".into() } else { format!("{} a second", self.now.rate) }),
                Row::Reflects => ("Reflections", REFLECTS[self.now.reflects].into()), Row::Upkeep => ("Upkeep", UPKEEP[self.now.upkeep].0.into()),
                Row::Layer(i) => (LAYERS[i].1, yes(!self.now.hidden.contains(LAYERS[i].0))), Row::Shown(i) => (SHOWN[i].1, yes(!self.now.hidden.contains(SHOWN[i].0))),
                Row::Stunts => ("Stunts", yes(self.now.stunts)), Row::Invert(pad) => (if pad { "Pad's camera" } else { "Mouse's camera" }, if if pad { self.now.invert_pad } else { self.now.invert_mouse } { "up and down inverted" } else { "down looks down" }.into()),
                Row::Metric => ("Units", if self.now.metric { "metres, km/h" } else { "feet, miles, mph" }.into()), Row::Hide => ("Display", if w.board.hidden { "hidden" } else { "shown" }.into()),
                Row::On => ("Go on", String::new()), Row::Race => ("Give up the race", String::new()), Row::Tuning => ("Tuning", String::new()), Row::Keys => ("Keys and pad", String::new()), Row::Quit => ("Leave the game", String::new()),
                Row::Map => { let m = &self.maps[self.map]; ("Map", format!("{}{}", m.1, if Some(&m.0) == self.now.map.as_ref() { "  (here)" } else { "" })) }
                Row::Game => { let g = &self.games[self.game]; ("Game", format!("{}{}", g.title, if g.id == self.playing { "  (this)" } else { "" })) }
                Row::Full => ("Full screen", if self.full == Some(true) { "on" } else { "off" }.into()),
                Row::Vehicle => { let m = &self.vehicles[self.vehicle]; ("Vehicle", format!("{}: {}{}", m.2.name(), m.1, if m.0 == w.mode() { "  (this)" } else { "" })) }
                Row::Weather => ("Weather", w.weather.choice.name().into()),
                Row::Hour => { let h = hour(w).1; ("Time", format!("{:02}:{:02} by the sun", h as u32, (h.fract() * 60.0) as u32)) }
                Row::Season => ("Season", SEASONS[self.now.season].0.into()),
                Row::Pick(i) => { let p = &self.picks[i]; (p.name.as_str(), p.of.get(p.now).cloned().unwrap_or_default()) }
                Row::Volume => ("Sound", volume(self.now.volume)), Row::Engine => ("   engine", volume(self.now.engine)), Row::Effects => ("   all else", volume(self.now.effects)),
            };
            let bar = match r { Row::Volume => Some(self.now.volume), Row::Engine => Some(self.now.engine), Row::Effects => Some(self.now.effects), Row::Family(i) => Some(self.now.families[i]), Row::Menus => Some(self.now.menus), Row::Rumble if self.still.is_none() => Some(self.now.rumble), _ => None }.map(|v| (AT + ARROW, v as f32));
            // (a bar is before its number)
            let from = AT + ARROW + if bar.is_some() { 128.0 } else { 0.0 };
            v.push(Line { cells: if is.is_empty() { vec![(0.0, name.into())] } else { vec![(0.0, name.into()), (AT, "‹".into()), (from, is), (WIDE - ARROW * 0.6, "›".into())] }, on: i == self.row, bar, ..Line::default() });
        }
        let help = match self.row() { Row::Map => "Enter, A: go there", Row::Vehicle => "Enter, A: get into it", Row::Race => "Enter, A: leave it here and now",
            Row::Again => "Enter, A: from its beginning", Row::Clock => "The date and the hour it is at this place now, but for games, which have their own", Row::Day | Row::Month | Row::Year => "The sun stands as on that day, and what grows goes with it",
            Row::Invert(_) => "Up and down of the camera only, not of a flying machine's stick",
            Row::Stunts => "Loops, jumps and humps on wide quiet roads and in large car parks",
            Row::Puddles => "Water standing in the streets in any weather, or only after rain", Row::Upkeep => "How well the place is kept: lawns, weeds, walls, roofs, rust, streets and cars", Row::Detail => "How much is drawn, and how far off: clouds, grass, trees, things by the road, lamps, water", Row::Rate => "When pictures come late, a little is taken where it costs most and is seen least, and given back when there is room",
            Row::Reflects => "What water mirrors. Less is for a slower machine",
            Row::Menus => "This menu, and the end of a game or a race", Row::Rumble => self.still.unwrap_or("How hard a pad is shaken by blows, guns and rough ground"),
            Row::Family(0) => "Steps, animals, doors, water, a town", Row::Family(1) => "Rain, wind and thunder", Row::Family(2) => "Tyres, crashes, horns and cars that pass", Row::Family(3) => "Guns, missiles and what they hit", Row::Hide => "Nothing on the picture but the world. A key does it too", _ if self.steps() => "left and right change it", _ => "Enter, A: choose" };
        // (always two lines, so that the box is as high on every row)
        let mut help = wrapped(match self.row() { Row::Game => &self.games[self.game].about, _ if self.why.is_empty() => help, _ => &self.why });
        help.resize(2, String::new());
        v.push(line(""));
        v.extend(help.into_iter().map(line));
        let says = self.says();
        if !says.is_empty() { v.push(line("")); v.extend(says.into_iter().map(line)) }
        if w.site.is_some() { v.extend([line(""), line("Map data: OpenStreetMap contributors, USGS, USDA, Meta and WRI")]) }
        v
    }
    /// what the host has to say, in lines that are no longer than there is room for
    fn says(&self) -> Vec<String> {
if self.part != Part::Picture { return vec![] }
        let mut mine = wrapped(&self.governor.says(self.now.rate));
        // (always as many lines, or the box would jump about)
        mine.resize(3, String::new());
        mine.into_iter().chain(self.picks.iter().flat_map(|p| &p.says).flat_map(|s| wrapped(s))).collect()
    }
    /// its top left corner and its size, in dots of the picture
    pub(crate) fn place(&self, size: [u32; 2]) -> [f32; 4] {
        let (d, n) = (dot(size), if self.keys.open { Page::high() } else { let s = self.says().len(); self.rows().len() + 7 + if s > 0 { s + 1 } else { 0 } });
        let (w, h) = (WIDE * d, n as f32 * STEP * d);
        [((size[0] as f32 - w) / 2.0).max(8.0 * d).floor(), ((size[1] as f32 - h) / 2.0).max(4.0 * d).floor(), w, h]
    }
}
/// what is written on the key that does it, as the player has it
pub(crate) fn key_of(w: &World, action: &str) -> String { w.input.of(action, false).first().or(w.input.of(action, true).first()).map_or(String::new(), |c| keys::name(c)) }
/// the key, and while there is a pad its button too, with what is done to it
pub(crate) fn either(w: &World, action: &str, how: &str) -> String {
    let first = |pad: bool| w.input.of(action, pad).first().map(|c| keys::name(c));
    [first(false), first(true).filter(|_| w.input.pad.connected).map(|c| format!("{how} {c}"))].into_iter().flatten().collect::<Vec<_>>().join(", ")
}
/// in lines that are no longer than there is room for
fn wrapped(s: &str) -> Vec<String> {
    let (mut v, mut l) = (vec![], String::new());
    for w in s.split_whitespace() { if !l.is_empty() && l.chars().count() + 1 + w.chars().count() > LONG { v.push(std::mem::take(&mut l)) } if !l.is_empty() { l.push(' ') } l += w }
    v.push(l);
    v
}
/// The unit all that is written on the picture is measured in, in dots of the picture: a 480th of its height, or less where it is narrow.
pub(crate) fn dot(size: [u32; 2]) -> f32 { (size[1] as f32 / 480.0).min(size[0] as f32 / (WIDE + 24.0)).max(1.0) }
/// from one line to the next, in the same unit
pub(crate) const STEP: f32 = 13.0;
fn east(w: &World) -> f64 { w.site.as_ref().map_or(-76.7, |s| s.place[0]) }
/// the day and the hour by the sun there
fn hour(w: &World) -> (i64, f64) { let h = w.date / 3_600_000.0 + east(w) / 15.0; ((h / 24.0).floor() as i64, h.rem_euclid(24.0)) }

#[cfg(test)]
mod tests {
    use super::*;
    fn world() -> World { World::default() }
    fn press(m: &mut Menu, w: &mut World, i: usize) { let mut p = Pad { connected: true, ..Pad::default() }; p.buttons[i] = 1.0; m.pad(w, p, 0.016); p.buttons[i] = 0.0; m.pad(w, p, 0.016); }
    /// by the pad to a row, whichever page it is on
    fn to(m: &mut Menu, w: &mut World, r: Row) {
        for p in [Part::Main, Part::Sky, Part::Picture, Part::Sound, Part::Screen] {
            let (part, row) = (m.part, m.row);
            m.part = p;
            let here = m.rows().contains(&r);
            (m.part, m.row) = (part, row);
            if !here { continue }
            if part != p { if part != Part::Main { press(m, w, 1) } if p != Part::Main { while m.row() != Row::Open(p) { press(m, w, 13) } press(m, w, 0) } }
            while m.row() != r { press(m, w, 13) }
            return
        }
        panic!("no {r:?}")
    }
    #[test]
    fn it_is_heard_and_a_pad_can_be_shaken_less() {
        let (mut m, mut w) = (Menu::new(Settings::default(), true), World::default());
        m.key(&mut w, "Escape", false);
        assert_eq!(m.blip.take(), Some(SHOWS));
        m.key(&mut w, "ArrowDown", false);
        assert_eq!(m.blip.take(), Some(MOVED));
        m.go(Part::Sound);
        m.row = m.rows().iter().position(|r| *r == Row::Menus).unwrap();
        m.key(&mut w, "ArrowLeft", false);
        assert!(m.blip.take() == Some(TAKEN) && m.now.menus == 0.9 && m.asks == [Ask::Volumes]);
        m.key(&mut w, "ArrowDown", false);
        m.key(&mut w, "ArrowLeft", false);
        let mut v = Value::Null;
        m.now.write(&mut v);
        assert_eq!((m.now.rumble, Settings::read(&v)), (0.9, m.now.clone()));
        // where it cannot be done the row says so, and nothing is turned
        m.still = Some("Not here");
        m.key(&mut w, "ArrowLeft", false);
        assert!(m.now.rumble == 0.9 && m.lines(&w).iter().any(|l| l.cells.iter().any(|c| c.1 == "Not here")));
        m.key(&mut w, "Escape", false); m.key(&mut w, "Escape", false);
        assert!(!m.open && m.blip == Some(SHOWS));
        m.blip = None;
        m.key(&mut w, "KeyW", false);
        assert_eq!(m.blip, None);
    }
    #[test]
    fn a_pad_alone_is_enough() {
        let (mut w, mut m) = (world(), Menu::new(Settings::default(), true));
        m.know(vec![("a".into(), None), ("b".into(), Some("B town".into()))]);
        assert_eq!((words("odenton-md"), words("crofton-world"), m.maps[1].1.as_str()), ("Odenton, MD".into(), "Crofton world".into(), "B town"));
        m.now.map = Some("a".into());
        press(&mut m, &mut w, 9);
        assert!(m.open && w.paused);
        press(&mut m, &mut w, 13); press(&mut m, &mut w, 15);
        assert!(m.lines(&w).iter().any(|l| l.on && l.cells[2].1 == "B town"));
        press(&mut m, &mut w, 0);
        assert!(!m.open && !w.paused && m.asks == [Ask::Map("b".into())] && m.changed);
        // down to the weather, one on
        press(&mut m, &mut w, 9);
        to(&mut m, &mut w, Row::Weather);
        press(&mut m, &mut w, 15);
        assert_eq!(w.weather.choice, Choice::Rain);
        to(&mut m, &mut w, Row::Hour);
        press(&mut m, &mut w, 14);
        assert_eq!((m.now.hour, hour(&w).1.round()), (Some(13.0), 13.0));
        press(&mut m, &mut w, 1);
        assert!(m.open && m.row() == Row::Open(Part::Sky));
        press(&mut m, &mut w, 1);
        assert!(!m.open);
    }
    #[test]
    fn what_closed_it_is_not_a_jump_and_a_held_button_goes_on() {
        let (mut w, mut m) = (world(), Menu::new(Settings::default(), true));
        press(&mut m, &mut w, 9);
        let mut p = Pad { connected: true, ..Pad::default() };
        p.buttons[13] = 1.0;
        for _ in 0..60 { m.pad(&mut w, p, 1.0 / 60.0); }
        assert!(m.row > 3, "{}", m.row);
        m.row = 0;
        p = Pad { connected: true, ..Pad::default() };
        p.buttons[0] = 1.0;
        assert_eq!(m.pad(&mut w, p, 0.016).buttons[0], 0.0);
        assert!(!m.open);
        assert_eq!(m.pad(&mut w, p, 0.016).buttons[0], 0.0);
        m.pad(&mut w, Pad { connected: true, ..Pad::default() }, 0.016);
        assert_eq!(m.pad(&mut w, p, 0.016).buttons[0], 1.0);
    }
    #[test]
    fn the_mouse_and_the_keys() {
        let (mut w, mut m) = (world(), Menu::new(Settings::default(), false));
        assert!(!m.key(&mut w, "KeyW", false) && m.key(&mut w, "Escape", false) && m.open);
        while m.row() != Row::Open(Part::Sound) { assert!(m.key(&mut w, "KeyS", false)) }
        m.key(&mut w, "Enter", false);
        while m.row() != Row::Volume { assert!(m.key(&mut w, "KeyS", false)) }
        let (size, i) = ([1280, 720], m.row);
        m.row = 0;
        let [x, y, ..] = m.place(size);
        let d = dot(size);
        let at = |across: f32, line: f32| [f64::from((x + across * d) / 1280.0), f64::from((y + line * STEP * d) / 720.0)];
        m.point(&mut w, at(AT + 2.0, i as f32 + 2.5), size, true);
        assert!(m.row == i && (m.now.volume - 0.7).abs() < 1e-9 && m.asks == [Ask::Volumes]);
        m.point(&mut w, at(WIDE - 2.0, i as f32 + 2.5), size, true);
        assert!((m.now.volume - 0.8).abs() < 1e-9);
        assert!(!m.rows().contains(&Row::Quit));
    }
    #[test]
    fn a_choice_of_the_hosts() {
        let (mut w, mut m) = (world(), Menu::new(Settings::default(), true));
        m.picks.push(Pick { name: "Ray tracing".into(), of: ["off", "low"].map(String::from).into(), now: 0, says: vec!["one two three four five ".repeat(6)] });
        press(&mut m, &mut w, 9);
        to(&mut m, &mut w, Row::Pick(0));
        press(&mut m, &mut w, 15);
        assert!(m.asks == [Ask::Pick(0)] && m.picks[0].now == 1 && !m.changed);
        let l = m.lines(&w);
        assert!(l.iter().any(|l| l.on && l.cells[0].1 == "Ray tracing" && l.cells[2].1 == "low"));
        assert!(m.says().len() == 6 && m.says().iter().all(|s| s.chars().count() <= LONG));
        // (all of it is in the box, which has room for two lines more: the map's)
        assert_eq!(((m.place([1280, 720])[3] / (STEP * dot([1280, 720]))).round() as usize), l.len() + 2);
        press(&mut m, &mut w, 15);
        assert_eq!(m.picks[0].now, 0);
    }
    #[test]
    fn a_game_is_begun_and_left_and_the_whole_screen_is_kept() {
        let (mut w, mut m) = (world(), Menu::new(Settings::default(), true));
        assert!(m.games.len() > 1 && m.games.iter().all(|g| wrapped(&g.about).len() <= 2), "a line of games.json is too long for the box");
        press(&mut m, &mut w, 9);
        assert!(!m.rows().contains(&Row::Full) && !m.rows().contains(&Row::Race));
        to(&mut m, &mut w, Row::Game);
        // none is played, and none is what stands there: nothing to ask for
        press(&mut m, &mut w, 0);
        assert!(!m.open && m.asks.is_empty());
        m.full = Some(false);
        press(&mut m, &mut w, 9); to(&mut m, &mut w, Row::Game); press(&mut m, &mut w, 15); press(&mut m, &mut w, 0);
        let id = m.games[1].id.clone();
        assert!(!m.open && m.asks == [Ask::Game(id.clone())]);
        (m.playing, m.asks) = (id, vec![]);
        press(&mut m, &mut w, 9); to(&mut m, &mut w, Row::Game);
        assert!(m.lines(&w).iter().any(|l| l.on && l.cells[2].1.ends_with("(this)")));
        press(&mut m, &mut w, 14); press(&mut m, &mut w, 0);
        assert_eq!(m.asks, [Ask::Game(String::new())]);
        m.asks.clear();
        press(&mut m, &mut w, 9); to(&mut m, &mut w, Row::Full); press(&mut m, &mut w, 15);
        assert!(m.asks == [Ask::Full(true)] && m.now.full == Some(true) && m.changed);
    }
    #[test]
    fn another_key_and_another_button() {
        let (mut w, mut m) = (world(), Menu::new(Settings::default(), true));
        let key = |m: &mut Menu, w: &mut World, c: &str| assert!(m.key(w, c, false));
        let on = |m: &Menu, w: &World| m.lines(w).into_iter().find(|l| l.on).unwrap().cells.into_iter().map(|c| c.1).collect::<Vec<_>>();
        press(&mut m, &mut w, 9);
        to(&mut m, &mut w, Row::Keys);
        press(&mut m, &mut w, 0);
        let find = |m: &mut Menu, w: &mut World, what: &str| for i in 0.. { if on(m, w)[0] == what { break } assert!(i < 99, "no {what}"); press(m, w, 13); assert_eq!(m.lines(w).len(), Page::high()) };
        find(&mut m, &mut w, "Horn");
        assert_eq!(on(&m, &w), ["Horn", "F", ""]);
        // with the keys: S is taken and does not go down a row, not even while it is held
        key(&mut m, &mut w, "Enter"); key(&mut m, &mut w, "KeyP");
        assert!(m.key(&mut w, "KeyP", true) && on(&m, &w) == ["Horn", "P", ""] && m.changed);
        // with the pad: one that would choose or go back is a button like any other, and only once
        press(&mut m, &mut w, 0); press(&mut m, &mut w, 1);
        assert!(m.open && m.keys.open && on(&m, &w) == ["Horn", "P", "B"]);
        // one that something else has says so in both places, and is had all the same
        key(&mut m, &mut w, "ArrowRight"); key(&mut m, &mut w, "KeyL");
        assert!(on(&m, &w)[1] == "! P, L" && m.lines(&w).iter().any(|l| l.cells[0].1.contains("L is also: Lights (everywhere)")));
        // Escape is never a key for anything, and leaves it
        key(&mut m, &mut w, "Enter"); key(&mut m, &mut w, "F5"); assert!(m.keys.waits());
        key(&mut m, &mut w, "Escape"); assert!(!m.keys.waits() && m.keys.open && on(&m, &w)[1] == "! P, L");
        // it is kept, and the next world has it
        let mut v = json!({});
        m.now.write(&mut v);
        assert_eq!(Settings::read(&v), m.now);
        let mut other = world();
        m.pad(&mut other, Pad::default(), 0.016);
        assert_eq!((other.input.of("horn", false), other.input.of("horn", true)), (vec!["KeyP".to_string(), "KeyL".into()], vec!["b1".to_string()]));
        press(&mut m, &mut w, 2);
        assert_eq!(on(&m, &w)[2], "");
        find(&mut m, &mut w, "Strike");
        key(&mut m, &mut w, "Enter"); key(&mut m, &mut w, "Semicolon");
        assert_eq!(on(&m, &w)[1], ";, left click");
        find(&mut m, &mut w, "Put every key back");
        press(&mut m, &mut w, 0);
        assert!(m.now.binds == Binds::default() && w.input.of("horn", false) == ["KeyF"]);
        press(&mut m, &mut w, 1);
        assert!(m.open && !m.keys.open);
        // nonsense in what was kept is as if it were not there
        assert_eq!(Settings::read(&json!({ "keys": { "horn": ["b1", 3], "frog": ["KeyA"], "map": 7 }, "pads": [] })).binds, Binds { keys: [("horn".to_string(), vec![])].into(), ..Binds::default() });
    }
    #[test]
    fn what_is_shown_and_heard() {
        let (mut w, mut m) = (world(), Menu::new(Settings::default(), true));
        press(&mut m, &mut w, 9);
        let turn = |m: &mut Menu, w: &mut World, r: Row, i: usize| { to(m, w, r); press(m, w, i); assert_eq!(m.lines(w).len(), m.rows().len() + if m.part == Part::Picture { 9 } else { 5 }) };
        turn(&mut m, &mut w, Row::Metric, 15);
        turn(&mut m, &mut w, Row::Shown(4), 15);
        turn(&mut m, &mut w, Row::Layer(0), 0);
        turn(&mut m, &mut w, Row::Upkeep, 14);
        turn(&mut m, &mut w, Row::Puddles, 15);
        assert!(w.wishes.metric && w.hides("speed") && w.hides("trees") && !w.hides("grass") && w.wishes.upkeep == -1.0 && w.weather.pool > 0.5);
        turn(&mut m, &mut w, Row::Mute, 15);
        turn(&mut m, &mut w, Row::Family(1), 14);
        assert!(m.now.mute && m.now.families == [1.0, 0.9, 1.0, 1.0] && m.asks == [Ask::Volumes, Ask::Volumes]);
        turn(&mut m, &mut w, Row::Hide, 15);
        assert!(w.board.hidden);
        // another map has it all as well; a program that leaves shows what it hid, and not this
        let mut other = world();
        m.pad(&mut other, Pad::default(), 0.016);
        other.show_all();
        assert!(other.wishes == w.wishes && other.weather.pool > 0.5 && !other.board.hidden);
        turn(&mut m, &mut w, Row::Puddles, 15);
        turn(&mut m, &mut w, Row::Layer(0), 0);
        assert!(w.weather.pool == 0.0 && !w.hides("trees"));
    }
    #[test]
    fn a_date_and_the_real_clock() {
        let (mut w, mut m) = (world(), Menu::new(Settings::default(), true));
        press(&mut m, &mut w, 9);
        assert!({ m.part = Part::Sky; !m.rows().contains(&Row::Clock) });
        m.part = Part::Main;
        m.clock = Some(|| by_the_sun(day_of(2027, 1, 31), 9.0, -76.7));
        let date = |w: &World| civil(hour(w).0);
        let (was, h) = (date(&w), hour(&w).1);
        // the season goes with the months, but only once one stands still
        to(&mut m, &mut w, Row::Month);
        for _ in 0..4 { press(&mut m, &mut w, 15) }
        assert!(date(&w) == (was.0 + 1, was.1 + 4 - 12, was.2) && (hour(&w).1 - h).abs() < 1e-6 && m.asks.is_empty() && m.now.season == 0, "{:?}", date(&w));
        press(&mut m, &mut w, 13);
        m.pad(&mut w, Pad::default(), 0.016);
        assert_eq!((m.asks.as_slice(), m.now.day), ([Ask::Season].as_slice(), Some(hour(&w).0)));
        // a new world begins on that day, at its own hour
        let mut other = world();
        m.pad(&mut other, Pad::default(), 0.016);
        assert_eq!(date(&other), date(&w));
        to(&mut m, &mut w, Row::Clock); press(&mut m, &mut w, 15);
        assert_eq!((date(&w), hour(&w).1.round()), ((2027, 1, 31), 9.0));
        // not in a game; and whoever turns the hour has done with it
        m.playing = "x".into();
        w.date += 7_200_000.0; m.pad(&mut w, Pad::default(), 0.016);
        assert_eq!(hour(&w).1.round(), 11.0);
        m.playing.clear();
        to(&mut m, &mut w, Row::Month); press(&mut m, &mut w, 15);
        assert!(!m.now.clock && date(&w) == (2027, 2, 28));
    }
    #[test]
    fn the_menus_reflections_are_under_the_panel() {
        let mut m = Menu::new(Settings { reflects: 0, ..Settings::default() }, true);
        let mut water = piedmont_render::Sees::default().wet;
        let mut turn = |m: &mut Menu| { m.turn(&mut |f| f(&mut water)); water.mirror };
        assert_eq!(turn(&mut m), 0.0);
        m.now.tuning.moved.insert("water.mirror".into(), 1.0);
        assert_eq!(turn(&mut m), 1.0);
        m.now.tuning.moved.clear();
        m.now.reflects = 2;
        assert_eq!(turn(&mut m), 2.0);
        // the lowest level has less of them; and what was chosen of it all is less still
        m.now.detail = 0;
        assert_eq!(turn(&mut m), 1.0);
        m.now.reflects = 0;
        assert_eq!(turn(&mut m), 0.0);
    }
    #[test]
    fn the_camera_is_turned_over_and_vehicles_are_in_groups() {
        let (mut w, mut m) = (world(), Menu::new(Settings::default(), true));
        press(&mut m, &mut w, 9);
        to(&mut m, &mut w, Row::Invert(true)); press(&mut m, &mut w, 15);
        assert!(w.input.invert == [false, true] && m.now.invert_pad && m.changed);
        to(&mut m, &mut w, Row::Invert(false)); press(&mut m, &mut w, 0); press(&mut m, &mut w, 13);
        assert_eq!(w.input.invert, [true, true]);
        let groups: Vec<Group> = m.vehicles.iter().map(|v| v.2).collect();
        assert!(groups.is_sorted() && groups.first() == Some(&Group::Land) && groups.last() == Some(&Group::Own));
        to(&mut m, &mut w, Row::Vehicle);
        assert!(m.lines(&w).iter().any(|l| l.on && l.cells[2].1.starts_with("On land: ")));
    }
    #[test]
    fn settings_come_back() {
        let s = Settings { stunts: true, invert_mouse: true, invert_pad: true, day: Some(11_016), clock: true, puddles: true, mute: true, families: [0.1, 0.2, 0.3, 0.4], metric: true, hidden: ["speed".to_string(), "trees".into()].into(), upkeep: 3, reflects: 0, detail: 1, rate: 30, menus: 0.3, rumble: 0.4, binds: Binds { keys: [("horn".to_string(), vec!["KeyP".to_string()])].into(), pads: [("gun".to_string(), vec![])].into() }, full: Some(true), tuning: Tuning { moved: [("rain.much".to_string(), 2.0)].into(), presets: [("Wet".to_string(), [("rain.much".to_string(), 3.0)].into())].into() }, hold: 0.8, map: Some("x-md".into()), vehicle: "boat".into(), weather: Choice::Snow, hour: Some(21.0), season: 0, volume: 0.3, engine: 0.5, effects: 0.0 };
        let mut v = json!({ "data": "/maps" });
        s.write(&mut v);
        assert!(v["data"] == "/maps" && Settings::read(&v) == s);
        assert_eq!(Settings::read(&json!({ "volume": 7, "hour": "x", "weather": "frogs" })), Settings::default());
        // (whoever kept theirs before there were these has the camera as it is now for everybody)
        assert!(!Settings::read(&json!({ "volume": 0.3 })).invert_mouse && !Settings::read(&json!({ "volume": 0.3 })).invert_pad);
    }
}
