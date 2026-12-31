//! The menu, which the native game and the page have in common: it is drawn with the picture (`hud.rs`), and played with
//! the keys, a pad or the mouse. What is of the world it does itself, at once: vehicle, weather, the hour. For the rest,
//! which are the host's, it asks (`asks`). What was chosen is `now`, for the host to keep between runs.
use crate::{stage::{Job, Pose, Posed}, style::{self, cap, Face, Hit, Item, Kind, Motion, Pane}, govern::{Governor, Took, HIGH, LEVELS, RATES, RESOLUTION}, light::{Season, SEASONS}, tuner::{Tuner, Tuning}};
use keys::Page;
use style::{dress::Dress, three::{self, Shown, NAMES}};
use piedmont_render::Sitter;
use piedmont_engine::{vehicles::Group, by_the_sun, input::{self, Binds, Pad, Rests}, looks::{civil, day_of, day_there, season_on, Wishes}, settings::Setting, theme::Theme, weather::Choice, World};
use serde_json::{json, Value};
use std::{cell::{Cell, RefCell}, collections::{BTreeSet, HashMap}, sync::Arc};
mod keys;

/// the maps that come with the program, by the name of their folder and as people call them; the first is where one begins
pub fn ours() -> Vec<(String, String)> { serde_json::from_str(include_str!("../../../tools/maps.json")).expect("tools/maps.json") }
/// a TypeScript game that comes with the program: the name of its file, and what people read
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Played { pub id: String, pub title: String, pub about: String }
/// all of them, and the levels of the engine; the first is none
fn games() -> Vec<Played> {
    let mut v = vec![Played { id: String::new(), title: "Free driving".into(), about: "The whole world and no goals.".into() }];
    let all: Vec<Value> = serde_json::from_str(include_str!("../../../tools/games.json")).expect("tools/games.json");
    v.extend(all.iter().map(|g| { let s = |k: &str| g[k].as_str().unwrap_or_default().to_string(); Played { id: s("id"), title: s("title"), about: s("about") } }));
    v.extend(piedmont_engine::level::OURS.iter().map(|o| Played { id: o.0.into(), title: o.1.into(), about: o.2.into() }));
    v
}
/// what people call a map, by the name of its folder or by the name it has already
pub fn called(name: &str) -> String { if name.contains(|c: char| c.is_uppercase() || c == ' ') { name.into() } else { ours().into_iter().find(|o| o.0 == name).map_or_else(|| words(name), |o| o.1) } }
/// a map's folder as people would write it: odenton-md is Odenton, MD, and dc-core is DC core
fn words(slug: &str) -> String {
    let mut w: Vec<String> = slug.split(['-', '_']).filter(|w| !w.is_empty()).map(String::from).collect();
    let state = w.pop_if(|s| s.len() == 2 && !slug.starts_with(s.as_str()));
    if let Some(f) = w.first_mut() { let up = if f == "dc" { 2 } else { f.chars().next().map_or(0, char::len_utf8) }; let head = f[..up].to_uppercase(); f.replace_range(..up, &head) }
    w.join(" ") + &state.map_or(String::new(), |s| format!(", {}", s.to_uppercase()))
}
const YEARS: std::ops::RangeInclusive<i64> = 1900..=2100;
const MONTHS: [&str; 12] = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/// what stands beside the small map and round it, by the names of `World::hides`
const SHOWN: &[(&str, &str)] = &[("minimap", "Minimap"), ("street-names", "Street name"), ("height", "Elevation"), ("heading", "Heading"), ("speed", "Speed"), ("gear", "Gear"), ("goals", "Goals and score"), ("way", "Directions to the next goal"), ("arrow", "Direction arrow"), ("beacon", "Marker over your car"), ("race-card", "Race details and split times"), ("race-sounds", "Race sounds")];
/// what the world is made of, by the same
const LAYERS: &[(&str, &str)] = &[("trees", "Trees"), ("grass", "Grass"), ("buildings", "Buildings"), ("traffic", "Traffic"), ("signals", "Traffic lights"), ("gates", "Race gates"), ("road-guides", "Chevrons on the road")];
/// how well a place is kept (world/upkeep.ts), and what the shaders make of it (`amount` of stuff.wgsl)
const UPKEEP: [(&str, f64); 4] = [("idyllic", -1.0), ("lived in", 0.0), ("worn", 0.28), ("neglected", 0.65)];
/// what the water mirrors, by `mirror` of the water's numbers
/// how much there is between the quiet and the loud of all that is heard (`piedmont_mixer::level::RANGES`)
const RANGES: [&str; 3] = ["full", "normal", "night"];
const REFLECTS: [&str; 3] = ["sky only", "simple", "full"];
/// how much of what speed does to the view (engine/speed.rs) there is: what it is called and kept as, and the share
pub const MOTION: [(&str, f64); 3] = [("off", 0.0), ("low", 0.5), ("full", 1.0)];
const FAMILIES: [&str; 4] = ["Ambience", "Weather", "Tires and traffic", "Weapons"];
/// how many of the screen's dots are drawn each way: as it is kept, what the menu calls it, and how many; none: as many as there is time for
const DOTS: [(&str, &str, Option<f64>); 4] = [("auto", "Automatic", None), ("100", "100%", Some(1.0)), ("75", "75%", Some(0.75)), ("50", "50%", Some(0.5))];
/// what is kept between runs
#[derive(Clone, Debug, PartialEq)]
pub struct Settings { pub map: Option<String>, pub vehicle: String, pub weather: Choice, /** by the sun; none: never chosen */ pub hour: Option<f64>, /** which of SEASONS */ pub season: usize, /** 0 to 1 each */ pub volume: f64, pub engine: f64, pub effects: f64, /** s the press that got into a vehicle is held for a new one */ pub hold: f64, /** the whole screen; none: never chosen */ pub full: Option<bool>, /** what was turned in the tuning panel */ pub tuning: Tuning, /** the keys and buttons that are not as they came */ pub binds: Binds, /** the day, counted from 1970; none: never chosen */ pub day: Option<i64>, /** date and hour are what they are there now */ pub clock: bool, pub puddles: bool, pub mute: bool, /** the world, the weather, vehicles, weapons */ pub families: [f64; 4], /** which of RANGES */ pub range: usize, /** metres and km/h */ pub metric: bool, /** what is not shown, by the names of `World::hides` */ pub hidden: BTreeSet<String>, /** which of UPKEEP */ pub upkeep: usize, /** which of REFLECTS */ pub reflects: usize, /** which of LEVELS */ pub detail: usize, /** pictures a second to be held, one of RATES; 0: none */ pub rate: u32, /** which of DOTS */ pub dots: usize, /** 0 to 1 each: the menu's own sounds, and how hard a pad is shaken */ pub menus: f64, pub rumble: f64, /** which of MOTION; none: never chosen */ pub motion: Option<usize>, /** loops and ramps by rule */ pub stunts: bool, /** simulated air traffic */ pub flights: bool, /** the camera goes up for down, by the mouse and by the pad */ pub invert_mouse: bool, pub invert_pad: bool, /** which of the looks of the menu the player will have in every world; none: as the world has it */ pub style: Option<usize> }
impl Default for Settings { fn default() -> Self { Settings { map: None, vehicle: "drive".into(), weather: Choice::Clear, hour: None, season: 2, volume: 0.8, engine: 1.0, effects: 0.7, hold: 0.5, full: None, tuning: Tuning::default(), binds: Binds::default(), day: None, clock: false, puddles: false, mute: false, families: [1.0; 4], range: 1, metric: false, hidden: BTreeSet::new(), upkeep: 1, reflects: 2, detail: HIGH, rate: 60, dots: 0, menus: 1.0, rumble: 1.0, motion: None, stunts: false, flights: false, invert_mouse: false, invert_pad: false, style: None } } }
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
            dots: DOTS.iter().position(|x| v["resolution"] == x.0).unwrap_or(d.dots),
            range: RANGES.iter().position(|r| v["loudness"] == *r).unwrap_or(d.range), menus: of("menus", d.menus), rumble: of("rumble", d.rumble), motion: MOTION.iter().position(|m| v["motion"] == m.0),
            stunts: v["stunts"] == true, flights: v["flights"] == true, invert_mouse: v["invertMouse"] == true, invert_pad: v["invertPad"] == true, style: NAMES.iter().position(|n| v["menuStyle"] == *n),
        }
    }
    /// writes them into what is kept already, and leaves the rest of that alone
    pub fn write(&self, v: &mut Value) {
        if !v.is_object() { *v = json!({}) }
        for (k, x) in [("vehicle", json!(self.vehicle)), ("weather", json!(self.weather.name())), ("season", json!(SEASONS[self.season].0)), ("volume", json!(self.volume)), ("engine", json!(self.engine)), ("effects", json!(self.effects)), ("hold", json!(self.hold))] { v[k] = x }
        self.tuning.write(v);
        for (k, x) in [("clock", json!(self.clock)), ("puddles", json!(self.puddles)), ("mute", json!(self.mute)), ("metric", json!(self.metric)), ("families", json!(self.families)), ("loudness", json!(RANGES[self.range])), ("hidden", json!(self.hidden)), ("upkeep", json!(UPKEEP[self.upkeep].0)), ("reflections", json!(REFLECTS[self.reflects])), ("detail", json!(LEVELS[self.detail])), ("rate", json!(self.rate)), ("resolution", json!(DOTS[self.dots].0)), ("menus", json!(self.menus)), ("rumble", json!(self.rumble)), ("stunts", json!(self.stunts)), ("flights", json!(self.flights)), ("invertMouse", json!(self.invert_mouse)), ("invertPad", json!(self.invert_pad)), ("menuStyle", json!(self.style.map_or("as the world has it", |s| NAMES[s])))] { v[k] = x }
        if let Some(d) = self.day { v["day"] = json!(d) }
        (v["keys"], v["pads"]) = (json!(self.binds.keys), json!(self.binds.pads));
        if let Some(m) = self.motion { v["motion"] = json!(MOTION[m].0) }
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
enum Row { On, Race, Again, Map, Game, Vehicle, Stunts, Mend, Open(Part), Weather, Puddles, Hour, Clock, Season, Flights, Day, Month, Year, Mute, Range, Volume, Engine, Effects, Family(usize), Menus, Rumble, Pick(usize), Detail, Rate, Dots, Reflects, Upkeep, Motion, Layer(usize), Full, Style, Metric, Hide, Shown(usize), Tuning, /** the mouse's, and the pad's: they stand on the page of keys */ Invert(bool), Keys, Quit, /** one of the maps, the games, the vehicles, each on a page of its own */ AMap(usize), AGame(usize), AVehicle(usize), /** a title over some of them */ Over(Group), /** to the page this one was opened from */ Up }
/// a page of rows, and what stands over it
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
enum Part { #[default] Main, Maps, Games, Vehicles, Sky, Picture, Sound, Screen }
impl Part {
    fn title(self) -> &'static str { match self { Part::Main => "Paused", Part::Maps => "Worlds", Part::Games => "Games", Part::Vehicles => "Vehicles", Part::Sky => "Time and weather", Part::Picture => "Graphics", Part::Sound => "Sound and rumble", Part::Screen => "Screen" } }
    /// the row it is opened by
    fn door(self) -> Row { match self { Part::Maps => Row::Map, Part::Games => Row::Game, Part::Vehicles => Row::Vehicle, p => Row::Open(p) } }
}
/// the page a row opens
fn behind(r: Row) -> Option<Part> { match r { Row::Open(p) => Some(p), Row::Map => Some(Part::Maps), Row::Game => Some(Part::Games), Row::Vehicle => Some(Part::Vehicles), _ => None } }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Act { Up, Down, Left, Right, Take, Back }
/// s until a button that is held goes on by itself, and from one time to the next
const WAITS: f64 = 0.4;
const AGAIN: f64 = 0.11;
/// how much is made of its letters in one picture before it is open (`Pen::budget`)
const LETTERS: i64 = 12_000;
/// In units of `dot`: how wide what is written over the picture may be.
const WIDE: f32 = 372.0;
/// what it sounds like (`ui/uisound.ts`): Hz, s, how loud; another row, something chosen, and the menu opened or shut
const MOVED: [f64; 3] = [880.0, 0.035, 0.18];
const TAKEN: [f64; 3] = [1320.0, 0.07, 0.22];
const SHOWS: [f64; 3] = [660.0, 0.06, 0.2];

pub struct Menu {
    pub open: bool, pub now: Settings, pub asks: Vec<Ask>, /** something of `now` is another since the host last looked */ pub changed: bool,
    /// the maps one can open: the name it is asked for by, and the one that is shown
    pub maps: Vec<(String, String)>,
    /// the game that is played, by the name of its file; empty: none. The host says it
    pub playing: String,
    /// what the game has turned of the panel's numbers (`World::turned`), which goes unless the player turns the same
    pub turned: std::collections::BTreeMap<String, f64>,
    /// is it on the whole screen? None: the host cannot say, and it is not asked for
    pub full: Option<bool>,
    /// what else the host has to choose from
    pub picks: Vec<Pick>,
    /// has it a way out of the game? A page has not
    pub quits: bool,
    /// what is to be heard of it now, for the host to play: Hz, s, how loud
    pub blip: Option<[f64; 3]>,
    /// dots of the picture to a point of the screen, where the host knows it: nothing is written too small to be read
    pub dense: f32,
    /// why no pad can be shaken here; none: it can
    pub still: Option<&'static str>,
    /// the player's system asks for less motion: whoever never chose has none of what speed does to the view
    pub calm: bool,
    /// which of MOTION a game asked for, which is not kept
    lent: Option<usize>,
    /// what time it really is, ms since 1970, UTC; none: the host cannot say
    pub clock: Option<fn() -> f64>,
    /// the tuning panel; open while the menu is not
    pub(crate) tuner: Tuner,
    governor: Governor,
    games: Vec<Played>, /** those that cannot be played here, and why; and s until that is looked at again */ lacks: Vec<(String, &'static str)>, asked: f64, game: usize, /** a race is on */ race: bool, vehicles: Vec<(String, String, Group)>, /** and their pictures */ pics: Vec<Option<char>>, /** what they were found by: the vehicle files somebody added, and which of all a game allows */ found: Option<(Vec<String>, Option<Vec<String>>)>, /** the vehicles as they stand by themselves, none where one cannot, and the one that is being made ready */ had: HashMap<String, Option<Arc<Pose>>>, making: Option<String>, /** the one that is driven */ rides: String, /** there is another that the card has not drawn yet */ fresh: Cell<bool>, /** Atlas has a map to show */ mapped: Cell<bool>, /** the letters of the first page are there, for a picture of this size and so on */ ready: RefCell<Option<String>>, map: usize, vehicle: usize, part: Part, row: usize, /** the day of the year all that grows was made for */ leafed: Option<f64>, /** another season is wanted once whoever goes through the months has come to rest: all that grows is made anew for it */ due: Option<(Part, usize)>, keys: Page, /** which of the player's keys these are, for a world that has not got them yet */ bound: u32, was: Pad, held: Option<(Act, f64)>, /** how far the wheel has turned since the last line */ rolled: f32, /** a pad's button that closed it is still down */ rests: Rests, why: String,
    /// how it stood when it was drawn last, where the mouse was, the slider it holds, and whether a pad was the last to choose
    look: RefCell<Motion>, /** what the world or the game says of it, that as it is drawn, and the fonts that were asked for */ theme: Option<Theme>, worn: Dress, sent: BTreeSet<&'static str>, mouse: [f32; 2], grip: Option<(usize, [f32; 2])>, padded: bool,
}
impl Menu {
    pub fn new(now: Settings, quits: bool) -> Menu { Menu { open: false, now, asks: vec![], changed: false, maps: vec![], playing: String::new(), turned: Default::default(), full: None, picks: vec![], quits, tuner: Tuner::default(), governor: Governor::default(), games: games(), lacks: vec![], asked: 0.0, game: 0, race: false, vehicles: vec![], pics: vec![], map: 0, vehicle: 0, part: Part::Main, row: 0, leafed: None, due: None, clock: None, blip: None, dense: 1.0, found: None, had: HashMap::new(), making: None, rides: String::new(), fresh: Cell::new(false), mapped: Cell::new(false), ready: RefCell::default(), rolled: 0.0, still: None, calm: false, lent: None, keys: Page::default(), bound: 1, was: Pad::default(), held: None, rests: Default::default(), why: String::new(), look: RefCell::default(), theme: None, worn: Dress::default(), sent: BTreeSet::new(), mouse: [-1.0; 2], grip: None, padded: false } }
    fn motion(&self) -> usize { self.lent.or(self.now.motion).unwrap_or(if self.calm { 0 } else { MOTION.len() - 1 }) }
    /// Once a picture, before the game's: how much of its speed the player is to see. A game may read and set it as `view.motion`
    /// among the settings, until the player chooses again or another world is opened.
    pub fn feels(&mut self, w: &mut World) {
        let now = |w: &World| w.settings().iter().find(|s| s.key == "view.motion").map(|s| s.now);
        if now(w).is_none() { self.lent = None }
        for (_, v) in w.settings_asked("view").into_iter().filter(|a| a.0 == "motion") { self.lent = Some(v.round() as usize) }
        let at = self.motion();
        if now(w) != Some(at as f64) { w.offer_settings("view", vec![Setting { key: "view.motion".into(), name: "Speed effects".into(), help: "How much the view widens and trembles at high speed: 0 off, 1 low, 2 full".into(), least: 0.0, most: 2.0, step: 1.0, now: at as f64 }]) }
        w.camera.felt.much = MOTION[at].1;
        // how the menu looks here
        if w.menu_theme() != self.theme.as_ref() {
            self.theme = w.menu_theme().cloned();
            let (d, said) = self.theme.as_ref().map_or_else(Default::default, Dress::of);
            self.worn = d;
            w.said.extend(said)
        }
    }
    fn rows(&self) -> Vec<Row> { self.of(self.part) }
    fn of(&self, part: Part) -> Vec<Row> {
        use Row::*;
        let v: Vec<Row> = match part {
            Part::Main => vec![On, Race, Again, Map, Game, Vehicle, Stunts, Mend, Open(Part::Sky), Open(Part::Picture), Open(Part::Sound), Keys, Open(Part::Screen), Tuning, Quit],
            Part::Maps => (0..self.maps.len()).map(AMap).chain([Up]).collect(),
            Part::Games => (0..self.games.len()).map(AGame).chain([Up]).collect(),
            Part::Vehicles => (0..self.vehicles.len()).flat_map(|i| { let g = self.vehicles[i].2; [(i == 0 || self.vehicles[i - 1].2 != g).then_some(Over(g)), Some(AVehicle(i))] }).flatten().chain([Up]).collect(),
            Part::Sky => vec![Weather, Puddles, Hour, Clock, Season, Day, Month, Year, Flights, Up],
            Part::Picture => [Detail, Rate, Dots, Reflects, Upkeep, Row::Motion].into_iter().chain((0..self.picks.len()).map(Pick)).chain((0..LAYERS.len()).map(Layer)).chain([Up]).collect(),
            Part::Sound => [Mute, Range, Volume, Engine, Effects].into_iter().chain((0..4).map(Family)).chain([Menus, Rumble, Up]).collect(),
            Part::Screen => [Full, Style, Metric, Hide].into_iter().chain((0..SHOWN.len()).map(Shown)).chain([Up]).collect(),
        };
        v.into_iter().filter(|r| match r { Quit => self.quits, Again => !self.playing.is_empty(), Clock => self.clock.is_some(), Race => self.race, Full => self.full.is_some(), /* (the looks have the way back at the foot of a page) */ Up => self.like() == 0, Map => !self.maps.is_empty(), Vehicle => !self.vehicles.is_empty(), _ => true }).collect()
    }
    pub fn show(&mut self, w: &mut World, on: bool) {
        if on != self.open { self.blip = Some(SHOWS) }
        (self.open, w.paused, self.held, self.grip) = (on, on, None, None);
        if on { self.look.get_mut().open() }
        self.go(Part::Main);
        self.row = 0;
        self.keys.show(false);
        self.why.clear();
        if !on { return }
        w.input.let_go();
        self.learn(w);
        self.vehicle = self.vehicles.iter().position(|v| v.0 == w.mode()).unwrap_or(0);
        self.here();
        self.game = self.games.iter().position(|g| g.id == self.playing).unwrap_or(0);
        self.race = w.races().is_some_and(|r| r.on());
        self.now.weather = w.weather.choice;
        self.binds(w, false)
    }
    /// What there is to ride. Reading all of it takes longer than a picture has, so it is done when it is another, and not when the menu opens.
    fn learn(&mut self, w: &World) {
        if self.rides != w.mode() { self.rides = w.mode().into(); self.fresh.set(true) }
        if self.found.as_ref().is_some_and(|f| f.0 == w.library.given && f.1 == w.rules.offer) { return }
        if self.found.as_ref().is_some_and(|f| f.0 != w.library.given) { self.had.clear() }
        self.found = Some((w.library.given.clone(), w.rules.offer.clone()));
        self.vehicles = w.offered().into_iter().filter_map(|i| { let n = w.library.resolve(&i).ok()?["name"].as_str().map_or(i.clone(), String::from); let g = w.library.group(&i); Some((i, n, g)) }).collect();
        self.pics = self.vehicles.iter().map(|v| w.library.row(&v.0).ok().and_then(|r| crate::ways::of(&r))).collect()
    }
    /// to a page, or back from one, on the row that opened it
    fn go(&mut self, to: Part) { let from = std::mem::replace(&mut self.part, to); self.row = match to { Part::Maps => self.map, Part::Games => self.game, Part::Vehicles => self.rows().iter().position(|r| *r == Row::AVehicle(self.vehicle)).unwrap_or(0), _ => self.rows().iter().position(|r| *r == from.door()).unwrap_or(0) }; self.why.clear(); self.look.get_mut().follow = true }
    /// The player's own keys, and what they want to see, for a world that has others; true: they are not what they were.
    fn binds(&mut self, w: &mut World, other: bool) {
        if other { self.bound += 1; self.changed = true }
        if w.input.bound == self.bound { return }
        let (n, new) = (&self.now, w.input.bound == 0);
        w.input.bind(&n.binds);
        w.input.bound = self.bound;
        w.wishes = Wishes { metric: n.metric, hidden: n.hidden.clone(), upkeep: UPKEEP[n.upkeep].1, stunts: n.stunts, flights: n.flights.then_some(piedmont_engine::flights::Choice::Simulated) };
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
        self.padded = false;
        let act = match code { "ArrowUp" | "KeyW" => Act::Up, "ArrowDown" | "KeyS" => Act::Down, "ArrowLeft" | "KeyA" => Act::Left, "ArrowRight" | "KeyD" => Act::Right, "Enter" | "NumpadEnter" | "Space" if !again => Act::Take, _ => return true };
        self.act(w, act);
        true
    }
    /// Once a picture, with the pad as it is: gives back what the game is to have of it, which is nothing while this is open.
    pub fn pad(&mut self, w: &mut World, p: Pad, dt: f64) -> Pad {
        (w.input.patience, w.input.invert) = (self.now.hold, [self.now.invert_mouse, self.now.invert_pad]);
        let day = |w: &World, s: usize| Season::on(s, w.date, w.whereabouts()).day;
        let was = *self.leafed.get_or_insert(day(w, self.now.season));
        self.binds(w, false);
        self.learn(w);
        // (a level that was waited for has come to nothing)
        if w.level_gone() { self.playing.clear() }
        self.asked = if self.open && self.part == Part::Games { self.asked - dt } else { 0.0 };
        if self.open && self.part == Part::Games && self.asked <= 0.0 { self.asked = 1.0; self.lacks = self.games.iter().filter_map(|g| Some((g.id.clone(), w.level_lacks(&g.id)?))).collect() }
        // (a game has its own hour)
        if let Some(now) = self.clock.filter(|_| self.now.clock && self.playing.is_empty()) { w.date = now() }
        if self.due.is_some_and(|d| !self.open || d != (self.part, self.row)) { self.due = None; self.asks.push(Ask::Season) }
        // (a game's own season is for the game, and not kept)
        if let Some(s) = w.season_asked().filter(|s| *s != self.now.season) { self.now.season = s; self.asks.push(Ask::Season) }
        // what grows is as it is on its day: it is made anew where that is another by some days, but not while somebody goes through them
        let now = day(w, self.now.season);
        let off = (now - was).abs();
        if !self.open && self.due.is_none() && off.min(365.0 - off) >= 5.0 && !self.asks.contains(&Ask::Season) { self.asks.push(Ask::Season) }
        if self.asks.contains(&Ask::Season) { self.leafed = Some(now) }
        self.look.get_mut().now += dt;
        let was = std::mem::replace(&mut self.was, p);
        if self.open && p.connected && (0..p.buttons.len()).any(|i| p.buttons[i] > 0.5 && was.buttons[i] <= 0.5) { self.padded = true }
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
        else if edge(9) { self.show(w, !self.open); self.rests.hold(&p) }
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
            if open { self.rests.hold(&p) }
        }
        let p = self.tuner.rest(p);
        if self.open { return Pad { connected: p.connected, ..Pad::default() } }
        // (the button that closed it is not also a jump)
        self.rests.over(p)
    }
    fn press(&mut self, w: &mut World, a: Act) { if self.open { self.act(w, a) } else if self.tuner.open { self.changed |= self.tuner.act(&mut self.now.tuning, a) } }
    /// Once a picture, before it is drawn: `all` calls what it is given with everybody who has numbers to be turned.
    pub fn turn(&mut self, all: &mut dyn FnMut(&mut dyn FnMut(&mut dyn piedmont_tune::Tuned))) {
        let mut under = self.governor.numbers(self.now.detail);
        // (of the level's and what was chosen, the less)
        if self.now.reflects != 2 { let m = under.entry("water.mirror".into()).or_insert(2.0); *m = m.min(self.now.reflects as f64) }
        under.extend(self.turned.iter().map(|(k, v)| (k.clone(), *v)));
        self.tuner.lay_under(under);
        self.tuner.turn(&self.now.tuning, all)
    }
    /// Once a picture: how long the last one took. The governor takes from what is drawn, or gives it back, but not from what somebody turned themselves.
    pub fn took(&mut self, t: Took) { let moved = &self.now.tuning.moved; self.governor.tick(t, self.now.detail, self.now.rate, &|k| if k == RESOLUTION { self.now.dots == 0 } else { !moved.contains_key(k) }) }
    /// how many of the screen's dots are drawn each way, 1: all
    pub(crate) fn fine(&self) -> f32 { DOTS[self.now.dots].2.unwrap_or(self.governor.fine()) as f32 }
    pub(crate) fn every(&self) -> u32 { self.governor.every(self.now.detail) }
    /// the tuning panel is there, and has a pad's cross
    pub fn turns(&self) -> bool { self.tuner.open && !self.open }
    /// the mouse's wheel is for it, and not for the map
    pub fn rolls(&self) -> bool { self.open || self.tuner.open }
    /// the mouse's button came up
    pub fn let_go(&mut self) { self.changed |= self.tuner.let_go() | self.grip.take().is_some() }
    pub fn wheel(&mut self, by: f64) {
        // (where the lines are no page that rolls it goes from one to the next)
        if self.open && self.like() > 0 && !self.keys.open && (self.part == Part::Main || self.part == Part::Vehicles) {
            self.rolled += if by.abs() <= 1.0 { by * 60.0 } else { by.clamp(-90.0, 90.0) } as f32;
            if self.rolled.abs() >= 50.0 { self.along(self.rolled < 0.0); self.rolled = 0.0; self.blip = Some(MOVED) }
            return
        }
        if self.open { let x = self.mouse[0]; self.look.get_mut().wheel(x, if by.abs() <= 1.0 { by * 64.0 } else { (by * 0.7).clamp(-90.0, 90.0) } as f32) } else { self.tuner.wheel(by) }
    }
    /// The mouse over it, 0 to 1 across and down the picture, and whether it was pressed just now. True: it is not the game's.
    pub fn point(&mut self, w: &mut World, at: [f64; 2], size: [u32; 2], pressed: bool) -> bool {
        if self.open { self.over(w, at, size, pressed); return true }
        let (mine, keep) = self.tuner.point(&mut self.now.tuning, at, size, pressed);
        self.changed |= keep;
        mine
    }
    fn over(&mut self, w: &mut World, at: [f64; 2], size: [u32; 2], pressed: bool) {
        let p = std::array::from_fn(|i| at[i] as f32 * size[i] as f32 / style::unit(size));
        let moved = std::mem::replace(&mut self.mouse, p) != p;
        if let Some((i, along)) = self.grip.filter(|_| !pressed) { self.slide(i, along); return }
        // (one that lies still has nothing to say, while the keys go down the list under it)
        if !moved && !pressed { return }
        if self.keys.open && self.keys.waits() { if pressed { self.keys.forget() } return }
        let Some(hit) = self.look.get_mut().hit(p) else { return };
        let i = match hit { Hit::Nav(i) | Hit::Row(i) | Hit::By(i, _) | Hit::Put(i, _) | Hit::Slide(i, _) => i, Hit::Back => { if pressed { self.act(w, Act::Back) } return } };
        if matches!(hit, Hit::Nav(_)) {
            if self.part != Part::Main || self.keys.open { self.keys.show(false); self.go(Part::Main) }
        } else if self.part == Part::Main && !self.keys.open {
            // (what is on the right is there to be seen before one goes there)
            match self.row() { Row::Keys => self.keys.show(true), r => if let Some(p) = behind(r) { self.go(p) } }
        }
        self.look.get_mut().follow = false;
        if self.keys.open { if self.keys.over(i) && pressed { self.act(w, Act::Take) } return }
        if i >= self.rows().len() { return }
        // (lines beside each other move under the mouse: the first press has one come, and the next takes it)
        if self.look.get_mut().across && (!pressed || self.row != i) { if pressed { (self.blip, self.row) = (Some(MOVED), i); self.why.clear() } return }
        if self.row != i { (self.blip, self.row) = (Some(MOVED), i); self.why.clear() }
        if !pressed { return }
        let row = self.row();
        match hit {
            Hit::By(_, by) => { self.blip = Some(TAKEN); self.step(w, row, by) }
            Hit::Put(_, k) => if let Kind::Choice { at, .. } = self.item(w, row).kind { if at != k { self.blip = Some(TAKEN); self.step(w, row, k as i64 - at as i64) } },
            Hit::Slide(_, along) => { self.grip = Some((i, along)); self.slide(i, along) }
            // (beside a slider is nowhere on it)
            _ => if !matches!(self.item(w, row).kind, Kind::Slide { .. }) { self.act(w, Act::Take) }
        }
    }
    /// the mouse has a slider: it is where that is
    fn slide(&mut self, i: usize, [from, to]: [f32; 2]) {
        let v = (f64::from((self.mouse[0] - from) / (to - from)).clamp(0.0, 1.0) * 100.0).round() / 100.0;
        let Some(row) = self.rows().get(i).copied() else { return };
        let Some(n) = self.much(row) else { return };
        if std::mem::replace(n, v) != v && row != Row::Rumble { self.asks.push(Ask::Volumes) }
    }
    /// what of the settings a slider moves
    fn much(&mut self, r: Row) -> Option<&mut f64> {
        let n = &mut self.now;
        Some(match r { Row::Volume => &mut n.volume, Row::Engine => &mut n.engine, Row::Effects => &mut n.effects, Row::Family(i) => &mut n.families[i], Row::Menus => &mut n.menus, Row::Rumble if self.still.is_none() => &mut n.rumble, _ => return None })
    }
    fn row(&self) -> Row { self.rows()[self.row.min(self.rows().len() - 1)] }
    /// to the next line or the one before, and from the last to the first; a title is none
    fn along(&mut self, back: bool) {
        let n = self.rows().len();
        loop { self.row = (self.row + if back { n - 1 } else { 1 }) % n; if !matches!(self.row(), Row::Over(_)) { break } }
        self.look.get_mut().follow = true;
        self.why.clear()
    }
    fn act(&mut self, w: &mut World, a: Act) {
        self.blip = Some(if matches!(a, Act::Up | Act::Down) { MOVED } else { TAKEN });
        self.look.get_mut().follow = true;
        if let (true, Some(pad), Act::Left | Act::Right | Act::Take) = (self.keys.open, self.keys.turns(), a) { self.step(w, Row::Invert(pad), 1); return }
        if self.keys.open { let other = self.keys.act(&mut self.now.binds, a); self.binds(w, other); return }
        let row = self.row();
        // (where they stand beside each other the hand goes to the side, and up and down go by kinds)
        let a = if !self.look.get_mut().across { a } else { match a { Act::Left => Act::Up, Act::Right => Act::Down, Act::Up if self.part == Part::Vehicles => Act::Left, Act::Down if self.part == Part::Vehicles => Act::Right, a => a } };
        match a {
            Act::Up | Act::Down => self.along(a == Act::Up),
            Act::Back => if self.part == Part::Main { self.show(w, false) } else { self.go(Part::Main) },
            Act::Left | Act::Right => self.step(w, row, if a == Act::Left { -1 } else { 1 }),
            Act::Take => match row {
                Row::On => self.show(w, false),
                Row::Tuning => { self.show(w, false); self.tuner.show(true) }
                Row::Keys => self.keys.show(true),
                Row::Quit => self.asks.push(Ask::Quit),
                Row::Open(p) => self.go(p),
                Row::Up => self.go(Part::Main),
                Row::Again => { if let Some(e) = w.level_lacks(&self.playing) { self.why = e.into(); return } self.show(w, false); self.asks.push(Ask::Game(self.playing.clone())) }
                Row::Mend => { self.show(w, false); w.mend(None); }
                Row::Race => { self.show(w, false); if let Some(r) = w.races_mut() { r.abandon() } }
                Row::Map | Row::Game | Row::Vehicle => if let Some(p) = behind(row) { self.go(p) },
                Row::AGame(i) => { let id = self.games[i].id.clone(); if let Some(e) = w.level_lacks(&id) { self.why = e.into(); return } self.game = i; self.show(w, false); if !(id.is_empty() && self.playing.is_empty()) { self.asks.push(Ask::Game(id)) } }
                Row::AMap(i) => { let m = self.maps[i].0.clone(); self.show(w, false); if self.now.map.as_ref() != Some(&m) { self.map = i; self.now.map = Some(m.clone()); self.changed = true; self.asks.push(Ask::Map(m)) } }
                Row::AVehicle(i) => {
                    let id = self.vehicles[i].0.clone();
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
            // (to the first of the next kind, or of the one before)
            Row::AVehicle(i) => { let first: Vec<usize> = (0..self.vehicles.len()).filter(|i| *i == 0 || self.vehicles[i - 1].2 != self.vehicles[*i].2).collect(); let to = first[on(first.iter().rposition(|f| *f <= i).unwrap_or(0), first.len())]; self.row = self.rows().iter().position(|r| *r == Row::AVehicle(to)).unwrap_or(0); self.why.clear(); return }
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
                self.grows(w)
            }
            Row::Clock => {
                self.now.clock = !self.now.clock;
                if let Some(now) = self.clock.filter(|_| self.now.clock) { w.date = now(); self.grows(w) } else { let (d, h) = hour(w); (self.now.day, self.now.hour) = (Some(d), Some(h)) }
            }
            Row::Puddles => { self.now.puddles = !self.now.puddles; self.binds(w, true) }
            Row::Flights => { self.now.flights = !self.now.flights; self.binds(w, true) }
            Row::Stunts => { self.now.stunts = !self.now.stunts; self.binds(w, true) }
            Row::Invert(pad) => { let on = if pad { &mut self.now.invert_pad } else { &mut self.now.invert_mouse }; *on = !*on }
            Row::Style => self.now.style = on(self.now.style.map_or(0, |s| s + 1), NAMES.len() + 1).checked_sub(1),
            Row::Metric => { self.now.metric = !self.now.metric; self.binds(w, true) }
            Row::Upkeep => { self.now.upkeep = on(self.now.upkeep, UPKEEP.len()); self.binds(w, true) }
            Row::Shown(i) | Row::Layer(i) => { let n = if matches!(row, Row::Layer(_)) { LAYERS } else { SHOWN }[i].0; if !self.now.hidden.remove(n) { self.now.hidden.insert(n.into()); } self.binds(w, true) }
            Row::Motion => { self.now.motion = Some(on(self.motion(), MOTION.len())); self.lent = None }
            Row::Hide => { w.board.hidden = !w.board.hidden; return }
            Row::Detail => { self.now.detail = on(self.now.detail, LEVELS.len()); self.governor.reset() }
            Row::Dots => { self.now.dots = on(self.now.dots, DOTS.len()); self.governor.reset() }
            Row::Rate => { let i = RATES.iter().position(|r| *r == self.now.rate).unwrap_or(0); self.now.rate = RATES[on(i, RATES.len())]; self.governor.reset() }
            Row::Reflects => self.now.reflects = on(self.now.reflects, REFLECTS.len()),
            Row::Range => { self.now.range = on(self.now.range, RANGES.len()); self.asks.push(Ask::Volumes) }
            Row::Mute => { self.now.mute = !self.now.mute; self.asks.push(Ask::Volumes) }
            Row::Family(i) => { self.now.families[i] = part(self.now.families[i]); self.asks.push(Ask::Volumes) }
            Row::Menus => { self.now.menus = part(self.now.menus); self.asks.push(Ask::Volumes) }
            Row::Rumble => { if self.still.is_some() { return } self.now.rumble = part(self.now.rumble) }
            Row::Season => { self.due = None; self.now.season = on(self.now.season, SEASONS.len()); self.leafed = Some(Season::on(self.now.season, w.date, w.whereabouts()).day); self.asks.push(Ask::Season) }
            Row::Volume => { self.now.volume = part(self.now.volume); self.asks.push(Ask::Volumes) }
            Row::Engine => { self.now.engine = part(self.now.engine); self.asks.push(Ask::Volumes) }
            Row::Effects => { self.now.effects = part(self.now.effects); self.asks.push(Ask::Volumes) }
            Row::Pick(i) => { let p = &mut self.picks[i]; p.now = on(p.now, p.of.len().max(1)); self.asks.push(Ask::Pick(i)); return }
            Row::On | Row::Race | Row::Again | Row::Mend | Row::Open(_) | Row::Up | Row::Tuning | Row::Keys | Row::Quit | Row::AMap(_) | Row::AGame(_) | Row::Over(_) => return,
        }
        self.changed = true;
    }
    /// the season goes with the date
    fn grows(&mut self, w: &World) { let s = season_on(day_there(w.date, w.whereabouts())) as usize; if s != self.now.season { self.now.season = s; self.due = Some((self.part, self.row)) } }
    /// what the row in hand says: its name, and what it is at
    pub fn reads(&self, w: &World) -> String {
        let f = self.face(w);
        let i = match (f.pane, f.row) { (Some(p), Some(r)) => p.rows.into_iter().nth(r), _ => f.nav.into_iter().nth(f.at) }.unwrap_or_default();
        format!("{} {}", i.name, match i.kind { Kind::Step(s) => s, _ => i.value })
    }
    /// what a row is, what it can be, and what there is to say of it
    fn item(&self, w: &World, r: Row) -> Item {
        let slide = |v: f64| Kind::Slide { part: v as f32, says: format!("{:.0} %", v * 100.0) };
        let among = |of: &[&str], at: usize| Kind::Choice { of: of.iter().map(|s| cap(s)).collect(), at };
        let i = |icon: &'static str, name: &str, kind: Kind, hint: &str| Item { icon, name: name.into(), kind, hint: hint.into(), ..Item::default() };
        let n = &self.now;
        match r {
            Row::On => i("resume", "Resume", Kind::Act, ""),
            Row::Race => Item { danger: true, ..i("stop", "Abandon the race", Kind::Act, "Ends the race now, without a time.") },
            Row::Again => i("restart", "Restart", Kind::Act, "Starts the game again from the beginning."),
            Row::Map => Item { value: self.maps[self.map].1.clone(), ..i("map", "Worlds", Kind::Open, "") },
            Row::Game => Item { value: self.games[self.game].title.clone(), ..i("games", "Games", Kind::Open, "") },
            Row::Vehicle => Item { pic: self.pics.get(self.vehicle).copied().flatten(), value: self.vehicles[self.vehicle].1.clone(), ..i("playing", "Vehicles", Kind::Open, "") },
            Row::Stunts => Item { value: if n.stunts { "On" } else { "Off" }.into(), ..i("levels", "Stunts", Kind::Act, "Loops, ramps and bumps on wide, quiet roads and in large parking lots.") },
            Row::Mend => i("repair", "Repair the world", Kind::Act, "Trees, poles and railings stand again, and parked cars are whole and in their places."),
            Row::Open(p) => Item { gap: p == Part::Sky, value: if p == Part::Sound && n.mute { "Muted".into() } else { String::new() }, ..i(match p { Part::Sky => "sky", Part::Picture => "graphics", Part::Sound if n.mute => "muted", Part::Sound => "sound", _ => "screen" }, p.title(), Kind::Open, "") },
            Row::Keys => i("controls", "Controls", Kind::Open, ""),
            Row::Tuning => Item { gap: true, value: "F6".into(), ..i("tuning", "Tuning panel", Kind::Act, "") },
            Row::Quit => Item { danger: true, ..i("stop", "Quit", Kind::Act, "") },
            Row::Up => i("", "Back", Kind::Act, ""),
            Row::AMap(k) => Item { value: if Some(&self.maps[k].0) == n.map.as_ref() { "Current".into() } else { String::new() }, ..i("", &self.maps[k].1, Kind::Act, "") },
            Row::AGame(k) => { let g = &self.games[k]; let on = g.id == self.playing; if let Some(l) = self.lacks.iter().find(|l| l.0 == g.id && !on) { return Item { value: "Not here".into(), ..i("", &g.title, Kind::Act, l.1) } } Item { value: if on { "Current".into() } else { String::new() }, ..i("", &g.title, Kind::Act, &if on && !g.id.is_empty() { format!("{} Select it to start over.", g.about) } else { g.about.clone() }) } }
            Row::Over(g) => i("", g.name(), Kind::Head, ""),
            Row::Invert(pad) => i("", if pad { "Invert camera Y (controller)" } else { "Invert camera Y (mouse)" }, Kind::Switch(if pad { n.invert_pad } else { n.invert_mouse }), "Affects only the camera, not flight controls"),
            Row::AVehicle(k) => { let v = &self.vehicles[k]; Item { pic: self.pics.get(k).copied().flatten(), value: if v.0 == w.mode() { "Current".into() } else { String::new() }, ..i("", &v.1, Kind::Act, "") } }
            Row::Weather => i("", "Weather", Kind::Step(cap(w.weather.choice.name())), ""),
            Row::Flights => i("", "Air traffic", Kind::Switch(n.flights), "Simulated aircraft on their way to and from the airports around here"),
            Row::Puddles => i("", "Always show puddles", Kind::Switch(n.puddles), "Standing water on the streets in any weather, not just after rain"),
            Row::Hour => { let h = hour(w).1; i("", "Time of day", Kind::Step(format!("{:02}:{:02}", h as u32, (h.fract() * 60.0) as u32)), "Solar time: the sun is highest at 12:00") }
            Row::Clock => i("", "Real time", Kind::Switch(n.clock), "Uses the actual date and time at this place. Games set their own"),
            Row::Season => i("", "Season", among(&SEASONS.map(|s| s.0), n.season), ""),
            Row::Day => i("", "Day", Kind::Step(civil(hour(w).0).2.to_string()), "The date sets the path of the sun and the season"),
            Row::Month => i("", "Month", Kind::Step(MONTHS[civil(hour(w).0).1 as usize - 1].into()), ""),
            Row::Year => i("", "Year", Kind::Step(civil(hour(w).0).0.to_string()), ""),
            Row::Detail => i("", "Detail", among(&LEVELS, n.detail), "How much is drawn and how far away: clouds, grass, trees, roadside objects, lights and water"),
            Row::Dots => i("", "Resolution", Kind::Choice { of: DOTS.iter().map(|d| d.1.into()).collect(), at: n.dots }, "How much of the screen's resolution the world is drawn at. Automatic lowers it only when the target frame rate needs it. Text always has all of it"),
            Row::Rate => i("", "Target frame rate", Kind::Choice { of: RATES.iter().map(|r| if *r == 0 { "Off".into() } else { r.to_string() }).collect(), at: RATES.iter().position(|r| *r == n.rate).unwrap_or(0) }, &format!("Lowers detail when the game can't keep this up. {}", self.governor.says(n.rate))),
            Row::Reflects => i("", "Reflections", among(&REFLECTS, n.reflects), "What water reflects. Lower is faster"),
            Row::Upkeep => i("", "Upkeep", among(&UPKEEP.map(|u| u.0), n.upkeep), "How well the world is maintained: lawns, weeds, walls, roofs, rust, streets and cars"),
            Row::Motion => i("", "Speed effects", among(&MOTION.map(|m| m.0), self.motion()), "The view widens and trembles at high speed. Doesn't change how anything drives or flies"),
            Row::Pick(k) => { let p = &self.picks[k]; i("", &p.name, Kind::Choice { of: p.of.iter().map(|s| cap(s)).collect(), at: p.now }, &p.says.join(". ")) }
            Row::Layer(k) => i("", LAYERS[k].1, Kind::Switch(!n.hidden.contains(LAYERS[k].0)), ""),
            Row::Shown(k) => i("", SHOWN[k].1, Kind::Switch(!n.hidden.contains(SHOWN[k].0)), ""),
            Row::Mute => i("", "Mute", Kind::Switch(n.mute), ""),
            Row::Range => i("", "Loudness", among(&RANGES, n.range), "Full keeps quiet things quiet and loud things loud. Night brings them close together"),
            Row::Volume => i("", "Master volume", slide(n.volume), ""), Row::Engine => i("", "Engine", slide(n.engine), ""), Row::Effects => i("", "Effects", slide(n.effects), ""),
            Row::Family(k) => i("", FAMILIES[k], slide(n.families[k]), ["Footsteps, animals, doors, water and town noise", "Rain, wind and thunder", "Tires, crashes, horns and passing cars", "Guns, missiles and impacts"][k]),
            Row::Menus => i("", "Menu sounds", slide(n.menus), "This menu, and the end of a game or race"),
            Row::Rumble => i("", "Controller rumble", if self.still.is_some() { Kind::Step("Not available".into()) } else { slide(n.rumble) }, self.still.unwrap_or("How strongly the controller shakes from hits, guns and rough ground")),
            Row::Full => i("", "Full screen", Kind::Switch(self.full == Some(true)), ""),
            Row::Style => i("", "Menu style", among(&["as the world has it", NAMES[0], NAMES[1], NAMES[2], NAMES[3]], n.style.map_or(0, |s| s + 1)), "A world can have a menu of its own. Choose one here to have the same in all of them"),
            Row::Metric => i("", "Units", among(&["mph, feet", "km/h, meters"], usize::from(n.metric)), ""),
            Row::Hide => i("", "Show HUD", Kind::Switch(!w.board.hidden), "When off, nothing covers the world. There is a key for it too"),
        }
    }
    /// all of it, for `style::menu` to draw
    pub(crate) fn face(&self, w: &World) -> Face {
        let main = self.of(Part::Main);
        let door = if self.keys.open { Row::Keys } else if self.part == Part::Main { self.row() } else { self.part.door() };
        let inside = self.keys.open || self.part != Part::Main;
        let name = |r: Row| self.item(w, r);
        let pane = if door == Row::Keys { Some(self.keys.pane(&w.input, [false, true].map(|p| name(Row::Invert(p))))) } else if let Some(p) = behind(door) {
            let mut rows: Vec<Item> = self.of(p).into_iter().map(name).collect();
            if let Some(i) = rows.get_mut(self.row).filter(|_| inside && !self.why.is_empty()) { (i.hint, i.wrong) = (self.why.clone(), true) }
            Some(Pane { title: p.title().into(), note: match p { Part::Games => "These play in any world.", Part::Vehicles => "Left and right jump to the next group.", _ => "" }.into(), rows, help: None })
        } else { let i = name(door); (!i.hint.is_empty()).then(|| Pane { title: i.name, note: i.hint, ..Pane::default() }) };
        Face {
            title: Part::Main.title().into(), place: w.site.as_ref().map_or(String::new(), |s| called(&s.name)), detail: self.games.iter().find(|g| g.id == self.playing).map_or(String::new(), |g| g.title.clone()),
            nav: main.iter().map(|r| name(*r)).collect(), at: main.iter().position(|r| *r == door).unwrap_or(0), pane, row: inside.then(|| if self.keys.open { self.keys.at() } else { self.row }), card: self.keys.card(), pad: self.padded,
            credit: if w.site.is_some() { "Map data: OpenStreetMap contributors, USGS, USDA, Meta and WRI".into() } else { String::new() },
        }
    }
    pub(crate) fn draw(&self, b: &mut style::Brush, w: &World) { self.drawn(b, w, &mut self.look.borrow_mut()) }
    fn drawn(&self, b: &mut style::Brush, w: &World, m: &mut Motion) {
        let f = self.face(w);
        b.dress = self.dress();
        if b.dress.like == 0 { return style::menu(b, &f, m) }
        let size = b.dots();
        let id = self.hand().to_string();
        let chart = self.at(size).filter(|_| w.site.is_some() && self.mapped.get()).map(|[x, y, k]| ([x as f32, y as f32], (k * crate::map::unit(size)) as f32));
        three::page(b, &f, m, &Shown { pose: self.had.get(&id).cloned().flatten(), id, chart, dense: self.dense })
    }
    /// While it is shut: the letters it will open with are made, a few in every picture, so that they are there.
    pub(crate) fn warm(&self, pen: &mut crate::letters::Pen, size: [f32; 2], w: &World) {
        if self.like() == 0 || w.paused { return }
        let mut ready = self.ready.borrow_mut();
        let key = format!("{size:?} {} {} {:?} {} {} {} {} {}", self.dense, crate::letters::there(), self.dress(), self.rides, self.playing, self.padded, w.site.as_ref().map_or("", |s| &s.name), pen.side);
        if ready.as_ref() == Some(&key) { return }
        pen.budget.set(Some(LETTERS));
        pen.short.set(false);
        self.drawn(&mut style::Brush::new(&mut vec![], size, pen), w, &mut Motion::rested());
        pen.budget.set(None);
        if !pen.short.get() { *ready = Some(key) }
    }
    /// how it is drawn: as the player will have it everywhere, or as the world or the game says
    pub(crate) fn dress(&self) -> Dress { self.now.style.map_or(self.worn, Dress::plain) }
    fn like(&self) -> usize { self.now.style.unwrap_or(self.worn.like) }
    /// The files of the fonts it is drawn with that are not there yet, each asked for once: a page fetches them (`letters::bring`).
    pub fn fonts(&mut self) -> Vec<&'static str> { self.dress().fonts().into_iter().filter_map(crate::letters::lacks).filter(|n| self.sent.insert(n)).collect() }
    /// the colours of the panels that are not the menu's own
    pub(crate) fn skin(&self) -> style::Skin { self.dress().skin(self.look.borrow().room().unwrap_or(crate::stage::GREY)) }
    /// the vehicle it shows, or would show first: the one in hand, or else the one that is driven
    fn hand(&self) -> &str { match self.row() { Row::AVehicle(i) if self.open && self.part == Part::Vehicles => &self.vehicles[i].0, _ => &self.rides } }
    /// The vehicle the menu shows large, by its id. None while it is shut, and in a look that shows none.
    pub fn shows(&self) -> Option<&str> { (self.open && self.like() > 0).then(|| self.hand()) }
    /// The next vehicle that is to be made ready to be shown, one at a time: the one that is seen first, and on their page all the others from there on. `Job` has no need of this world, so that another thread can do it; `posed` takes what came of it.
    pub fn wants(&mut self) -> Option<Job> {
        if self.like() == 0 || self.making.is_some() || self.found.is_none() { return None }
        let first = self.hand().to_string();
        let id = if !first.is_empty() && !self.had.contains_key(&first) { first } else {
            if !self.open || self.part != Part::Vehicles { return None }
            let (n, at) = (self.vehicles.len(), self.vehicles.iter().position(|v| v.0 == first)?);
            (1..n).flat_map(|k| [(at + k) % n, (at + n - k) % n]).map(|i| &self.vehicles[i].0).find(|i| !self.had.contains_key(*i))?.clone()
        };
        self.making = Some(id.clone());
        Some(Job::new(id, w_given(&self.found)))
    }
    pub fn posed(&mut self, p: Posed) { self.making = None; self.fresh.set(true); self.had.insert(p.id, p.pose.map(Arc::new)); }
    /// How the vehicle is to be drawn for this picture. Once while it is shut, for a card that makes its programs when they are first used.
    pub(crate) fn sitter(&self, size: [u32; 2]) -> Option<Sitter> {
        if !three::stands(self.like(), self.part == Part::Vehicles) && (self.open || self.like() == 0) || !self.open && !self.fresh.get() { return None }
        let p = self.had.get(self.hand())?.as_ref()?;
        self.fresh.set(false);
        let [w, h] = size.map(f64::from);
        Some(p.sitter(self.look.borrow().now, (h * 0.62).min(w * 0.9 * 9.0 / 16.0).max(16.0) as u32))
    }
    /// nothing is seen behind it (of Atlas either: where its map is not there yet it is paper)
    pub(crate) fn covers(&self) -> bool { self.open && matches!(self.like(), 1 | 2) && self.look.borrow().rests() }
    fn at(&self, size: [u32; 2]) -> Option<[f64; 3]> {
        if self.like() != 1 || !self.open { return None }
        let [x, y] = three::whereabouts(size.map(|v| v as f32), self.dense, self.keys.open || self.part != Part::Main, self.part == Part::Vehicles && !self.keys.open);
        Some([f64::from(x), f64::from(y), 0.62])
    }
    /// Before the map is drawn: Atlas has the whole of it under itself, on paper.
    pub fn under(&self, a: &mut crate::Atlas, size: [u32; 2]) { a.paper = self.at(size); a.print = self.dress().print; self.mapped.set(a.there()) }
}
/// the vehicle files somebody added
fn w_given(found: &Option<(Vec<String>, Option<Vec<String>>)>) -> Vec<String> { found.as_ref().map_or(vec![], |f| f.0.clone()) }
/// what is written on the key that does it, as the player has it
pub(crate) fn key_of(w: &World, action: &str) -> String { w.input.of(action, false).first().or(w.input.of(action, true).first()).map_or(String::new(), |c| keys::name(c)) }
/// The unit all that is written on the picture is measured in, in dots of the picture: a 480th of its height, or less where it is narrow.
pub(crate) fn dot(size: [u32; 2]) -> f32 { (size[1] as f32 / 480.0).min(size[0] as f32 / (WIDE + 24.0)).max(1.0) }
fn east(w: &World) -> f64 { w.site.as_ref().map_or(-76.7, |s| s.place[0]) }
/// the day and the hour by the sun there
fn hour(w: &World) -> (i64, f64) { let h = w.date / 3_600_000.0 + east(w) / 15.0; ((h / 24.0).floor() as i64, h.rem_euclid(24.0)) }

#[cfg(test)]
mod tests {
    use super::*;
    fn world() -> World { World::default() }
    /// what a row says, as one reads it: its name, and what it is or can be
    fn says(i: &Item) -> (String, String) { (i.name.clone(), match &i.kind { Kind::Switch(on) => if *on { "on" } else { "off" }.into(), Kind::Choice { of, at } => of[*at].clone(), Kind::Step(s) | Kind::Slide { says: s, .. } | Kind::Info(s) => s.clone(), _ => i.value.clone() }) }
    /// the row in hand
    fn hand(m: &Menu, w: &World) -> Item { let mut f = m.face(w); match f.row { Some(r) => f.pane.unwrap().rows.swap_remove(r), None => f.nav.swap_remove(f.at) } }
    /// draws it, as a picture would, and gives back where something is, in the middle of it, 0 to 1
    #[track_caller]
    fn drawn(m: &Menu, w: &World, size: [u32; 2], what: impl Fn(Hit) -> bool) -> [f64; 2] {
        let (mut out, mut pen) = (vec![], crate::letters::Pen::default());
        let mut b = style::Brush::new(&mut out, size.map(|v| v as f32), &mut pen);
        let room = b.room();
        for _ in 0..90 { m.look.borrow_mut().now += 0.016; m.draw(&mut b, w) }
        let [x, y] = m.look.borrow().find(what).expect("it is drawn");
        [f64::from(x / room[0]), f64::from(y / room[1])]
    }
    fn press(m: &mut Menu, w: &mut World, i: usize) { let mut p = Pad { connected: true, ..Pad::default() }; p.buttons[i] = 1.0; m.pad(w, p, 0.016); p.buttons[i] = 0.0; m.pad(w, p, 0.016); }
    /// by the pad to a row, whichever page it is on
    fn to(m: &mut Menu, w: &mut World, r: Row) {
        for p in [Part::Main, Part::Maps, Part::Games, Part::Vehicles, Part::Sky, Part::Picture, Part::Sound, Part::Screen] {
            let (part, row) = (m.part, m.row);
            m.part = p;
            let here = m.rows().contains(&r);
            (m.part, m.row) = (part, row);
            if !here { continue }
            if part != p { if part != Part::Main { press(m, w, 1) } if p != Part::Main { while m.row() != p.door() { press(m, w, 13) } press(m, w, 0) } }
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
        assert!(m.now.rumble == 0.9 && hand(&m, &w).hint == "Not here");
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
        assert_eq!(words("dc-core"), "DC core");
        assert_eq!((words("odenton-md"), words("crofton-world"), m.maps[1].1.as_str()), ("Odenton, MD".into(), "Crofton world".into(), "B town"));
        m.now.map = Some("a".into());
        press(&mut m, &mut w, 9);
        assert!(m.open && w.paused);
        press(&mut m, &mut w, 13); press(&mut m, &mut w, 15);
        assert_eq!(says(&hand(&m, &w)), ("Worlds".into(), "B town".into()));
        press(&mut m, &mut w, 0); press(&mut m, &mut w, 0);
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
    /// Whoever has the gas down already when the menu closes drives on, and a button that never comes up takes nothing else with it.
    #[test]
    fn a_pad_is_there_at_once_after_a_pause() {
        let (mut w, mut m) = (world(), Menu::new(Settings::default(), true));
        press(&mut m, &mut w, 9);
        let mut p = Pad { connected: true, axes: [0.7, 0.0, 0.0, 0.0], ..Pad::default() };
        (p.buttons[7], p.buttons[16]) = (1.0, 1.0);
        assert_eq!(m.pad(&mut w, p, 0.016).buttons[7], 0.0);
        p.buttons[9] = 1.0;
        m.pad(&mut w, p, 0.016);
        assert!(!m.open);
        for on in [1.0, 0.0] {
            p.buttons[9] = on;
            let q = m.pad(&mut w, p, 0.016);
            assert_eq!((q.buttons[7], q.axes[0], q.buttons[9], q.buttons[16]), (1.0, 0.7, 0.0, 0.0));
        }
        p.buttons[13] = 1.0;
        assert_eq!(m.pad(&mut w, p, 0.016).buttons[13], 1.0);
    }
    #[test]
    fn the_mouse_and_the_keys() {
        let (mut w, mut m) = (world(), Menu::new(Settings::default(), false));
        assert!(!m.key(&mut w, "KeyW", false) && m.key(&mut w, "Escape", false) && m.open);
        while m.row() != Row::Open(Part::Sound) { assert!(m.key(&mut w, "KeyS", false)) }
        m.key(&mut w, "Enter", false);
        while m.row() != Row::Volume { assert!(m.key(&mut w, "KeyS", false)) }
        let i = m.row;
        // a slider goes where it is pressed and as far as it is drawn, and is kept once it is let go; beside it is nowhere on it
        for size in [[1280, 720], [3840, 2160], [1170, 2532]] {
            (m.now.volume, m.row, m.changed) = (0.8, 0, false);
            m.asks.clear();
            let [x, y] = drawn(&m, &w, size, |h| matches!(h, Hit::Slide(n, _) if n == i));
            m.point(&mut w, [x, y], size, true);
            assert!(m.row == i && (m.now.volume - 0.5).abs() < 0.02 && m.asks == [Ask::Volumes] && !m.changed, "{size:?}: {}", m.now.volume);
            m.point(&mut w, [1.0, y], size, false);
            assert!(m.now.volume == 1.0 && !m.changed);
            m.let_go();
            assert!(m.changed);
            m.point(&mut w, [0.2, 0.99], size, false);
            assert_eq!(m.now.volume, 1.0);
        }
        // the list on the left has the mouse back, and what is on the right can be had at once
        let size = [1280, 720];
        let sky = m.of(Part::Main).iter().position(|r| *r == Row::Open(Part::Sky)).unwrap();
        let at = drawn(&m, &w, size, |h| h == Hit::Nav(sky));
        m.point(&mut w, at, size, false);
        assert!(m.part == Part::Main && m.row == sky);
        let at = drawn(&m, &w, size, |h| h == Hit::Row(1));
        m.point(&mut w, at, size, true);
        assert!(m.part == Part::Sky && m.row() == Row::Puddles && m.now.puddles);
        let at = drawn(&m, &w, size, |h| h == Hit::Put(3, 0));
        m.asks.clear();
        m.point(&mut w, at, size, true);
        assert!(m.now.season == 0 && m.asks == [Ask::Season], "{} {:?}", m.now.season, m.row());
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
        assert_eq!(says(&hand(&m, &w)), ("Ray tracing".into(), "Low".into()));
        // what the host has to say of it stands under it
        assert_eq!(hand(&m, &w).hint, m.picks[0].says[0]);
        press(&mut m, &mut w, 15);
        assert_eq!(m.picks[0].now, 0);
    }
    #[test]
    fn a_game_is_begun_and_left_and_the_whole_screen_is_kept() {
        let (mut w, mut m) = (world(), Menu::new(Settings::default(), true));
        assert!(m.games.len() > 1);
        press(&mut m, &mut w, 9);
        assert!(!m.rows().contains(&Row::Full) && !m.rows().contains(&Row::Race));
        to(&mut m, &mut w, Row::Game);
        // none is played, and none is what stands there: nothing to ask for
        press(&mut m, &mut w, 0); press(&mut m, &mut w, 0);
        assert!(!m.open && m.asks.is_empty());
        m.full = Some(false);
        press(&mut m, &mut w, 9); to(&mut m, &mut w, Row::Game); press(&mut m, &mut w, 15); press(&mut m, &mut w, 0); press(&mut m, &mut w, 0);
        let id = m.games[1].id.clone();
        assert!(!m.open && m.asks == [Ask::Game(id.clone())]);
        (m.playing, m.asks) = (id, vec![]);
        press(&mut m, &mut w, 9); to(&mut m, &mut w, Row::Game);
        assert_eq!(m.face(&w).detail, m.games[1].title);
        press(&mut m, &mut w, 14); press(&mut m, &mut w, 0); press(&mut m, &mut w, 0);
        assert_eq!(m.asks, [Ask::Game(String::new())]);
        m.asks.clear();
        press(&mut m, &mut w, 9); to(&mut m, &mut w, Row::Full); press(&mut m, &mut w, 15);
        assert!(m.asks == [Ask::Full(true)] && m.now.full == Some(true) && m.changed);
    }
    #[test]
    fn the_world_is_repaired() {
        let (mut w, mut m) = (world(), Menu::new(Settings::default(), true));
        w.solid.gone.insert([3, 4]);
        press(&mut m, &mut w, 9); to(&mut m, &mut w, Row::Mend);
        assert_eq!(hand(&m, &w).name, "Repair the world");
        // (sideways it is no choice)
        press(&mut m, &mut w, 15);
        assert!(m.open && w.solid.gone.len() == 1);
        press(&mut m, &mut w, 0);
        assert!(!m.open && !w.paused && w.solid.gone.is_empty() && m.asks.is_empty() && !m.changed);
    }
    #[test]
    fn a_level_that_cannot_be_here_says_so_before_it_is_chosen() {
        let (mut w, mut m) = (world(), Menu::new(Settings::default(), true));
        press(&mut m, &mut w, 9); to(&mut m, &mut w, Row::Game); press(&mut m, &mut w, 0);
        let k = m.games.iter().position(|g| g.id == "evening").unwrap();
        while m.row != k { press(&mut m, &mut w, 13) }
        let i = hand(&m, &w);
        assert!(i.value == "Not here" && i.hint.starts_with("There are no two streets"), "{} {}", i.value, i.hint);
        press(&mut m, &mut w, 0);
        assert!(m.open && m.asks.is_empty() && m.playing.is_empty() && m.why == i.hint);
    }
    #[test]
    fn maps_games_and_vehicles_have_pages() {
        let (mut w, mut m) = (world(), Menu::new(Settings::default(), true));
        m.know(["a", "b", "c"].map(|n| (n.to_string(), None)).into());
        m.now.map = Some("b".into());
        m.playing = m.games[2].id.clone();
        for (part, first) in [(Part::Maps, 1), (Part::Games, 2), (Part::Vehicles, 2)] {
            press(&mut m, &mut w, 9);
            // (one is in the second of them)
            if part == Part::Vehicles { w.set_mode(&m.vehicles[1].0, None).unwrap(); press(&mut m, &mut w, 9); press(&mut m, &mut w, 9) }
            to(&mut m, &mut w, part.door());
            press(&mut m, &mut w, 0);
            // on the one that is on; the sound is another row's; and back to the row it came from
            assert!(m.part == part && m.row == first && !hand(&m, &w).value.is_empty(), "{part:?} {}", m.row);
            m.blip = None;
            press(&mut m, &mut w, 12);
            assert_eq!(m.blip.take(), Some(MOVED));
            let was = m.row;
            press(&mut m, &mut w, 1);
            assert!(m.open && m.row() == part.door() && m.asks.is_empty() && m.blip.take() == Some(TAKEN));
            // it is the row's own wish; the mouse has the same of it as the pad
            for mouse in [false, true] {
                if mouse { if !m.open { press(&mut m, &mut w, 9) } to(&mut m, &mut w, part.door()); let at = drawn(&m, &w, [1280, 720], |h| h == Hit::Row(was)); m.point(&mut w, at, [1280, 720], true); }
                else { press(&mut m, &mut w, 0); while m.row != was { press(&mut m, &mut w, 12) } press(&mut m, &mut w, 0) }
                assert!(!m.open && !w.paused, "{part:?}");
                match part {
                    Part::Maps => assert!(m.now.map.as_deref() == Some("a") && std::mem::take(&mut m.asks) == if mouse { vec![] } else { vec![Ask::Map("a".into())] }),
                    Part::Games => assert_eq!(std::mem::take(&mut m.asks), [Ask::Game(m.games[1].id.clone())]),
                    _ => assert!(w.mode() == m.vehicles[was - 1].0 && m.now.vehicle == m.vehicles[was - 1].0 && m.asks.is_empty()),
                }
            }
        }
        // the game that is on begins again
        press(&mut m, &mut w, 9); to(&mut m, &mut w, Row::Game); press(&mut m, &mut w, 0); press(&mut m, &mut w, 0);
        assert_eq!(m.asks, [Ask::Game(m.playing.clone())]);
    }
    /// Every page at every size: nothing is past the picture's edges, and one sheet has room for all of its letters.
    #[test]
    fn it_fits_whatever_the_picture_and_the_names() {
        let (mut w, mut m) = (world(), Menu::new(Settings::default(), true));
        m.know((0..30).map(|i| (format!("map-{i}"), Some(format!("A place with a very long name indeed, and the towns of Llanfairpwllgwyngyll and others round it, number {i}")))).collect());
        m.picks.push(Pick { name: "Ray tracing with a name that is long".into(), of: ["off", "low", "medium", "high", "ultra", "still"].map(String::from).into(), now: 3, says: vec!["one two three four five ".repeat(12)] });
        (m.full, m.clock) = (Some(false), Some((|| 0.0) as fn() -> f64));
        press(&mut m, &mut w, 9);
        for size in [[1280, 720], [1366, 768], [1920, 1080], [2560, 1440], [3440, 1440], [3840, 2160], [2880, 1800], [5120, 2880], [1024, 768], [640, 360], [2532, 1170], [1170, 2532], [400, 300]] {
            for door in m.of(Part::Main) {
                m.keys.show(false);
                m.go(Part::Main);
                m.row = m.rows().iter().position(|r| *r == door).unwrap();
                if door == Row::Keys { m.keys.show(true) } else if let Some(p) = behind(door) { m.go(p) }
                for end in [false, true] {
                    if end && m.part != Part::Main { m.row = m.rows().len() - 1; m.look.get_mut().follow = true }
                    let (mut out, mut pen) = (vec![], crate::letters::Pen::default());
                    for _ in 0..60 { out.clear(); pen.begin(); m.look.borrow_mut().now += 0.05; m.draw(&mut style::Brush::new(&mut out, size.map(|v| v as f32), &mut pen), &w) }
                    let stamp = pen.stamp;
                    pen.begin();
                    assert!(pen.stamp == stamp, "{door:?} at {size:?}: more letters than the sheet has room for");
                    for r in &out { let [x, y, w, h] = r.at; assert!(x >= -1e-4 && y >= -1e-4 && x + w <= 1.0001 && y + h <= 1.0001, "{door:?} at {size:?}: {:?}", r.at) }
                    assert!(out.len() > 20 && out.len() < 2600, "{} pieces", out.len());
                }
            }
        }
    }
    /// every page there is, with the hand on the row one comes to first and on the last
    fn pages(m: &mut Menu, w: &mut World, mut f: impl FnMut(&mut Menu, &mut World, &str)) {
        for door in m.of(Part::Main) { for end in [false, true] {
            m.keys.show(false);
            m.go(Part::Main);
            m.row = m.rows().iter().position(|r| *r == door).unwrap();
            if door == Row::Keys { m.keys.show(true) } else if let Some(p) = behind(door) { m.go(p) } else if end { continue }
            if end { m.look.get_mut().across = false; m.act(w, Act::Down); m.act(w, Act::Up); m.act(w, Act::Up) }
            m.look.get_mut().follow = true;
            f(m, w, &format!("{door:?}{}", if end { ", its end" } else { "" }))
        } }
    }
    /// the picture once all of it has come to rest
    fn rested(m: &Menu, w: &World, size: [u32; 2], pen: &mut crate::letters::Pen) -> Vec<piedmont_render::Rect> {
        let mut out = vec![];
        for _ in 0..60 { out.clear(); pen.begin(); m.look.borrow_mut().now += 0.05; m.draw(&mut style::Brush::new(&mut out, size.map(|v| v as f32), pen), w) }
        out
    }
    fn full() -> (Menu, World) {
        let (mut w, mut m) = (world(), Menu::new(Settings::default(), true));
        m.know((0..30).map(|i| (format!("map-{i}"), Some(format!("A place with a long name {i}")))).collect());
        m.picks.push(Pick { name: "Ray tracing".into(), of: ["off", "low", "medium", "high", "ultra"].map(String::from).into(), now: 3, says: vec!["one two three four five ".repeat(4)] });
        (m.full, m.clock) = (Some(false), Some((|| 0.0) as fn() -> f64));
        press(&mut m, &mut w, 9);
        (m, w)
    }
    const SIZES: [([u32; 2], f32); 9] = [([1920, 1080], 1.0), ([2560, 1440], 2.0), ([3440, 1440], 1.0), ([1280, 1024], 1.0), ([1024, 768], 1.0), ([640, 400], 1.0), ([780, 1688], 2.0), ([1688, 780], 2.0), ([360, 640], 1.0)];
    /// how much light a rectangle without a letter leaves of what is behind a place, and what it adds: as rect.wgsl has it
    fn over(r: &piedmont_render::Rect, size: [f32; 2], p: [f32; 2]) -> f32 {
        let [w, h] = [r.uv[0], r.uv[1]];
        let mut q = [p[0] - r.at[0] * size[0], p[1] - r.at[1] * size[1]];
        q[0] -= r.more[0] * (0.5 - q[1] / h);
        let [round, line, soft, right] = r.shape;
        let e = [(q[0] - w / 2.0).abs() - w / 2.0 + round, (q[1] - h / 2.0).abs() - h / 2.0 + round];
        let mut far = e[0].max(0.0).hypot(e[1].max(0.0)) + e[0].max(e[1]).min(0.0) - round;
        if r.more[1] < 0.0 { let e = [(q[0] - w / 2.0) / (w / 2.0), (q[1] - h / 2.0) / (h / 2.0)]; let l = e[0].hypot(e[1]); far = (l - 1.0) * l / (e[0] / (w / 2.0)).hypot(e[1] / (h / 2.0)).max(1e-6) }
        let mut c = if soft > 0.0 { let t = ((far + soft) / soft).clamp(0.0, 1.0); 1.0 - t * t * (3.0 - 2.0 * t) } else { (0.5 - far).clamp(0.0, 1.0) };
        if line > 0.0 { c *= (0.5 + far + line).clamp(0.0, 1.0) }
        let (d, k) = ((q[1] / h).clamp(0.0, 1.0), r.more[3]);
        r.ink[3] * c * (1.0 - right * (q[0] / w).clamp(0.0, 1.0)) * (1.0 - if k > 0.0 { k * d } else { -k * (1.0 - d) })
    }
    /// All that is written in a look can be read whatever is behind the menu, whatever the vehicle is painted in: 4.5 to 1 or more, for a sign as for a word.
    #[test]
    fn whatever_is_written_can_be_read() {
        let (mut m, mut w) = full();
        let pose = Job::new("drive".into(), vec![]).run().pose.unwrap();
        let light = |c: [f32; 3]| 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
        let mut pen = crate::letters::Pen::default();
        let mut worst: Vec<(f32, String)> = vec![];
        // (the looks as they come, and themes a world may have: dark, light, and one whose colours are hard to read as they are given)
        let own = [
            json!({ "like": "standard", "colors": { "page": "#10202c", "ink": "#e8f0f4", "accent": "#0f6f9c" } }), json!({ "like": "standard", "colors": { "page": "#f4efe2", "accent": "#a03010" }, "fonts": { "text": "archivo" } }),
            json!({ "like": "atlas", "colors": { "page": "#10202c", "ink": "#e8f0f4", "accent": "#0f6f9c", "mark": "#7cc7ee" }, "fonts": { "titles": "league gothic", "text": "barlow" } }), json!({ "like": "atlas", "colors": { "page": "#f2ead8", "ink": "#2a2118", "soft": "#5a4a38", "accent": "#e0b020" } }),
            json!({ "like": "garage", "colors": { "page": "#203a70", "accent": "#ffb000" } }), json!({ "like": "garage", "colors": { "accent": "#7a0010", "ink": "#ffe9c0" } }),
            json!({ "like": "wide shot", "colors": { "accent": "#ff5a7a" } }), json!({ "like": "wide shot", "colors": { "page": "#e9eef2", "ink": "#101418", "accent": "#103a80" } }), json!({ "like": "wide shot", "colors": { "page": "#777777", "ink": "#808080", "accent": "#707070", "soft": "#888888" } }),
        ];
        for (look, theme) in (1..NAMES.len()).map(|n| (n, None)).chain(own.iter().map(|v| (piedmont_engine::theme::Theme::read(v).0.unwrap().like, Some(v)))) {
            m.now.style = if theme.is_none() { Some(look) } else { None };
            w.game_menu(theme.unwrap_or(&Value::Null));
            m.feels(&mut w);
            for (size, dense) in SIZES {
                m.dense = dense;
                for paint in [[0.05, 0.2, 0.75], [0.9, 0.7, 0.02], [0.03, 0.45, 0.08], [0.7, 0.05, 0.03], [0.9, 0.9, 0.9]].into_iter().take(if look == 2 && theme.is_none() { 5 } else { 1 }) {
                    let mut p = pose.clone();
                    p.paint = paint;
                    let id = m.hand().to_string();
                    m.had.insert(id, Some(Arc::new(p)));
                    pages(&mut m, &mut w, |m, w, page| {
                        let all = rested(m, w, size, &mut pen);
                        let dots = size.map(|v| v as f32);
                        let mut low = (99.0f32, [0.0f32; 4], [0.0f32; 4], [0.0f32; 3]);
                        // (a row that is half out of the page is fading, and those are few)
                        let (written, solid) = (all.iter().filter(|r| r.uv[2] > 0.0).count(), all.iter().filter(|r| r.uv[2] > 0.0 && r.ink[3] > 0.999).count());
                        assert!(solid * 2 >= written, "{page} at {size:?}: {solid} of {written}");
                        for (n, r) in all.iter().enumerate().filter(|r| r.1.uv[2] > 0.0 && r.1.ink[3] > 0.999) {
                            for part in [0.2, 0.8] {
                                let p = [(r.at[0] + r.at[2] * part) * dots[0], (r.at[1] + r.at[3] * 0.5) * dots[1]];
                                if p[0] < 2.0 || p[0] > dots[0] - 2.0 || p[1] < 2.0 || p[1] > dots[1] - 2.0 { continue }
                                // (the standard one lets a little of the world through at its right, and is as it was: no test holds it to a white one)
                                for behind in [0.0, 1.0].into_iter().take(if look == 0 { 1 } else { 2 }) {
                                    let mut c = [behind; 3];
                                    for b in all[..n].iter().filter(|b| b.uv[2] == 0.0 && b.more[1] < 0.5) { let a = over(b, dots, p); if a > 0.0 { for i in 0..3 { c[i] += (b.ink[i] - c[i]) * a } } }
                                    let ink = std::array::from_fn(|i| c[i] + (r.ink[i] - c[i]) * r.ink[3]);
                                    let (a, b) = (light(ink), light(c));
                                    let k = (a.max(b) + 0.05) / (a.min(b) + 0.05);
                                    if k < low.0 { low = (k, r.at, r.ink, c) }
                                }
                            }
                        }
                        worst.push((low.0, format!("{} {theme:?} {page} at {size:?}, {paint:?}: {:.2?}, {:.2?} on {:.2?}", NAMES[look], low.1, low.2, low.3)))
                    })
                }
            }
        }
        worst.sort_by(|a, b| a.0.total_cmp(&b.0));
        for w in &worst[..12] { println!("{:.2} {}", w.0, w.1) }
        assert!(worst[0].0 >= 4.5, "{:.2} to 1: {}", worst[0].0, worst[0].1)
    }
    /// In every look and size the line in hand and the way back are in the picture and can be pressed on, no letter is cut off by an edge where nothing moves to the side, and the sheet has room for all of them.
    /// A world has its own menu, a game has another while it is played, and the player may have the same one everywhere.
    #[test]
    fn the_world_and_the_game_choose_the_menu() {
        let (mut w, mut m) = (world(), Menu::new(Settings::default(), true));
        m.feels(&mut w);
        assert_eq!((m.dress(), m.fonts().len()), (Dress::plain(0), 0));
        w.paper("menu.json", r##"{ "like": "atlas", "colors": { "page": "#203040", "ink": "#223344", "glow": "#fff" } }"##);
        m.feels(&mut w);
        assert_eq!(m.like(), 1);
        assert_eq!(w.said.iter().filter(|s| s.starts_with("menu")).count(), 2, "{:?}", w.said);
        let its = m.dress();
        w.game_menu(&json!("garage")); m.feels(&mut w);
        assert_eq!(m.dress(), Dress::plain(2));
        // (a game's that cannot be read is told, and the one before stays)
        assert_eq!(w.game_menu(&json!("neon")).len(), 1);
        m.now.style = Some(0); m.feels(&mut w);
        assert_eq!(m.like(), 0);
        m.now.style = None;
        w.game_menu(&Value::Null); m.feels(&mut w);
        assert_eq!(m.dress(), its);
        let mut w = world();
        m.feels(&mut w);
        assert_eq!(m.dress(), Dress::plain(0));
    }
    #[test]
    fn the_looks_fit_too() {
        let (mut m, mut w) = full();
        let mut bad = vec![];
        for look in 1..NAMES.len() {
            m.now.style = Some(look);
            for (size, dense) in SIZES {
                m.dense = dense;
                let mut pen = crate::letters::Pen::default();
                pages(&mut m, &mut w, |m, w, page| {
                    let all = rested(m, w, size, &mut pen);
                    let motion = m.look.borrow();
                    let k = style::unit(size);
                    let hand = if m.keys.open { m.keys.at() } else { m.row };
                    let main = m.part == Part::Main && !m.keys.open;
                    for (what, at) in [("the hand", motion.find(|h| if main { h == Hit::Nav(hand) } else { h == Hit::Row(hand) })), ("the way back", motion.find(|h| h == Hit::Back))] {
                        if !at.is_some_and(|[x, y]| x > 0.0 && y > 0.0 && x * k < size[0] as f32 && y * k < size[1] as f32) { bad.push(format!("{} {page} at {size:?}: {what} is at {at:?}", NAMES[look])) }
                    }
                    for r in all.iter().filter(|r| r.uv[2] > 0.0) {
                        let [x, y, w, h] = r.at;
                        if y < -1e-3 || y + h > 1.001 || !motion.across && (x < -1e-3 || x + w > 1.001) { bad.push(format!("{} {page} at {size:?}: a letter at {:.3?}", NAMES[look], r.at)); break }
                    }
                    let stamp = pen.stamp;
                    pen.begin();
                    if pen.stamp != stamp { bad.push(format!("{} {page} at {size:?}: more letters than the sheet has room for", NAMES[look])) }
                    if all.len() > 2600 { bad.push(format!("{} {page} at {size:?}: {} pieces", NAMES[look], all.len())) }
                })
            }
        }
        assert!(bad.is_empty(), "{} of them\n{}", bad.len(), bad[..bad.len().min(40)].join("\n"))
    }
    /// The cross alone gets to every line of every page and round its ends, whichever way the lines stand.
    #[test]
    fn a_pad_gets_everywhere_in_every_look() {
        for look in 0..NAMES.len() {
            for size in [[1920, 1080], [780, 1688]] {
                let (mut m, mut w) = full();
                m.now.style = Some(look);
                let mut pen = crate::letters::Pen::default();
                for door in m.of(Part::Main) {
                    while m.row() != door { rested(&m, &w, size, &mut pen); let i = if m.look.borrow().across { 15 } else { 13 }; press(&mut m, &mut w, i) }
                    let inside = door == Row::Keys || behind(door).is_some();
                    if inside { press(&mut m, &mut w, 0) }
                    assert_eq!(inside, m.part != Part::Main || m.keys.open, "{look} {door:?}");
                    rested(&m, &w, size, &mut pen);
                    let at = |m: &Menu| if m.keys.open { m.keys.at() } else { m.row };
                    let all = if m.keys.open { 0 } else { m.rows().iter().filter(|r| !matches!(r, Row::Over(_))).count() };
                    let mut lengths = vec![];
                    for back in [false, true] {
                        let i = match (m.look.borrow().across, back) { (true, false) => 15, (true, true) => 14, (false, false) => 13, _ => 12 };
                        let (from, mut seen) = (at(&m), BTreeSet::new());
                        loop { press(&mut m, &mut w, i); assert!(m.open && seen.insert(at(&m)), "{look} {door:?} {size:?}"); if at(&m) == from { break } }
                        lengths.push(seen.len())
                    }
                    assert!(lengths[0] == lengths[1] && (all == 0 && lengths[0] > 20 || lengths[0] == all), "{look} {door:?} {size:?}: {lengths:?} of {all}");
                    if inside { press(&mut m, &mut w, 1); assert!(m.open && m.part == Part::Main && !m.keys.open && m.row() == door) }
                }
                press(&mut m, &mut w, 1);
                assert!(!m.open)
            }
        }
    }
    /// Where the lines stand beside each other a mouse that lies over them moves nothing: a press has one come, the next takes it; the wheel goes along them, and the way back can be pressed on.
    #[test]
    fn a_mouse_in_every_look() {
        for look in 1..NAMES.len() {
            for size in [[1920, 1080], [780, 1688]] {
                let (mut m, mut w) = full();
                m.now.style = Some(look);
                let to = m.row + 1;
                let at = drawn(&m, &w, size, |h| h == Hit::Nav(to));
                let across = m.look.borrow().across;
                assert_eq!(across, look == 3 && size[0] > size[1]);
                m.point(&mut w, at, size, false);
                assert_eq!(m.row, if across { to - 1 } else { to });
                m.wheel(100.0);
                assert_eq!(m.row, if across { to } else { to + 1 });
                let sky = m.of(Part::Main).iter().position(|r| *r == Row::Open(Part::Sky)).unwrap();
                while m.row != sky { m.wheel(1.0) }
                let at = drawn(&m, &w, size, |h| h == Hit::Nav(sky));
                m.point(&mut w, at, size, true);
                assert!(m.part == Part::Sky, "{look} {size:?}");
                let at = drawn(&m, &w, size, |h| h == Hit::Row(1));
                m.point(&mut w, at, size, true);
                assert!(m.row() == Row::Puddles && m.now.puddles, "{look} {size:?}");
                let at = drawn(&m, &w, size, |h| h == Hit::Back);
                m.point(&mut w, at, size, false);
                assert!(m.part == Part::Sky);
                m.point(&mut w, at, size, true);
                assert!(m.open && m.part == Part::Main && m.row == sky, "{look} {size:?}");
                let at = drawn(&m, &w, size, |h| h == Hit::Back);
                m.point(&mut w, at, size, true);
                assert!(!m.open)
            }
        }
    }
    /// The letters it opens with are made while it is shut, so many in a picture and no more.
    #[test]
    fn it_is_ready_before_it_opens() {
        let (mut m, mut w) = full();
        m.show(&mut w, false);
        for look in 1..NAMES.len() {
            m.now.style = Some(look);
            let (mut pen, size, mut long, mut n) = (crate::letters::Pen::default(), [2560.0, 1440.0], 0.0f64, 0);
            loop { let t = std::time::Instant::now(); pen.begin(); let was = m.ready.borrow().clone(); m.warm(&mut pen, size, &w); long = long.max(t.elapsed().as_secs_f64() * 1000.0); n += 1; if *m.ready.borrow() != was { break } assert!(n < 400) }
            let stamp = pen.stamp;
            let t = std::time::Instant::now();
            m.show(&mut w, true);
            let mut out = vec![];
            pen.begin();
            m.draw(&mut style::Brush::new(&mut out, size, &mut pen), &w);
            println!("{}: ready after {n} pictures, {long:.2} ms at most in one; opens in {:.2} ms with {} pieces, {} rows of the sheet", NAMES[look], t.elapsed().as_secs_f64() * 1000.0, out.len(), pen.used());
            assert_eq!(pen.stamp, stamp, "{}: a letter is new", NAMES[look]);
            m.show(&mut w, false)
        }
    }
    #[test]
    fn another_key_and_another_button() {
        let (mut w, mut m) = (world(), Menu::new(Settings::default(), true));
        let key = |m: &mut Menu, w: &mut World, c: &str| assert!(m.key(w, c, false));
        let on = |m: &Menu, w: &World| { let i = hand(m, w); let mut v = vec![i.name]; if let Kind::Keys(k) = i.kind { v.extend(k.map(|c| if c.twice { format!("! {}", c.caps.join(", ")) } else { c.caps.join(", ") })) } v };
        press(&mut m, &mut w, 9);
        to(&mut m, &mut w, Row::Keys);
        press(&mut m, &mut w, 0);
        let find = |m: &mut Menu, w: &mut World, what: &str| for i in 0.. { if on(m, w)[0] == what { break } assert!(i < 99, "no {what}"); press(m, w, 13) };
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
        assert!(on(&m, &w)[1] == "! P, L" && m.face(&w).pane.unwrap().help.unwrap().contains("L is also used for: Headlights"));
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
        find(&mut m, &mut w, "Attack");
        key(&mut m, &mut w, "Enter"); key(&mut m, &mut w, "KeyU");
        assert_eq!(on(&m, &w)[1], "U, Left click");
        find(&mut m, &mut w, "Reset all controls");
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
        let turn = |m: &mut Menu, w: &mut World, r: Row, i: usize| { to(m, w, r); press(m, w, i) };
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
    fn a_season_that_is_chosen_is_asked_for_and_so_is_a_date_further_on() {
        let (mut w, mut m) = (world(), Menu::new(Settings { season: 0, ..Settings::default() }, true));
        w.date = by_the_sun(day_of(2027, 1, 20), 12.0, -76.7);
        m.pad(&mut w, Pad::default(), 0.016);
        assert!(m.asks.is_empty());
        press(&mut m, &mut w, 9);
        to(&mut m, &mut w, Row::Season);
        for want in [1, 2, 3, 0] {
            press(&mut m, &mut w, 15);
            m.pad(&mut w, Pad::default(), 0.016);
            assert_eq!((std::mem::take(&mut m.asks), m.now.season), (vec![Ask::Season], want));
        }
        press(&mut m, &mut w, 9);
        assert!(!m.open);
        // a day later all that grows is as it was; a week later it is made anew, once
        w.date += 86_400_000.0; m.pad(&mut w, Pad::default(), 0.016);
        assert!(m.asks.is_empty());
        w.date += 6.0 * 86_400_000.0; m.pad(&mut w, Pad::default(), 0.016);
        assert_eq!(std::mem::take(&mut m.asks), [Ask::Season]);
        m.pad(&mut w, Pad::default(), 0.016);
        assert!(m.asks.is_empty());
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
        to(&mut m, &mut w, Row::Keys); press(&mut m, &mut w, 0);
        // both are off at first, and stand at the top of the page
        press(&mut m, &mut w, 0); press(&mut m, &mut w, 13); press(&mut m, &mut w, 0);
        assert!(w.input.invert == [true, true] && m.now.invert_mouse && m.now.invert_pad && m.changed);
        press(&mut m, &mut w, 0);
        assert_eq!(w.input.invert, [true, false]);
        press(&mut m, &mut w, 1);
        let groups: Vec<Group> = m.vehicles.iter().map(|v| v.2).collect();
        assert!(groups.is_sorted() && groups.first() == Some(&Group::Land) && groups.last() == Some(&Group::Own));
        // to the side goes by groups
        to(&mut m, &mut w, Row::AVehicle(0)); press(&mut m, &mut w, 15);
        assert!(matches!(m.row(), Row::AVehicle(n) if groups[n] == Group::Air && groups[n - 1] == Group::Land));
    }
    #[test]
    fn how_much_of_the_speed_is_seen_is_the_players_and_a_game_may_ask() {
        let (mut w, mut m) = (world(), Menu::new(Settings::default(), true));
        let is = |w: &World| (w.camera.felt.much, w.settings().iter().find(|s| s.key == "view.motion").unwrap().now);
        // nobody has it before there is a window; who never chose has all of it, or none if the system asks for less motion
        assert_eq!(w.camera.felt.much, 0.0);
        m.feels(&mut w);
        assert_eq!(is(&w), (1.0, 2.0));
        m.calm = true; m.feels(&mut w);
        assert_eq!(is(&w), (0.0, 0.0));
        // a game asks, and that is not kept
        assert!(w.set_setting("view.motion", 1.0));
        m.feels(&mut w); m.feels(&mut w);
        assert_eq!((is(&w), m.now.motion), ((0.5, 1.0), None));
        // the player chooses, over what the game asked for and the system
        m.now.motion = Some(2); m.lent = None;
        m.feels(&mut w);
        assert_eq!(is(&w), (1.0, 2.0));
        // another world has not been asked anything
        assert!(w.set_setting("view.motion", 0.0));
        m.feels(&mut w);
        assert_eq!(is(&w), (0.0, 0.0));
        let mut w = world();
        m.feels(&mut w);
        assert_eq!(is(&w), (1.0, 2.0));
    }
    #[test]
    fn settings_come_back() {
        let s = Settings { dots: 2, style: Some(2), stunts: true, flights: true, range: 2, dots: 2, motion: Some(1), invert_mouse: true, invert_pad: true, day: Some(11_016), clock: true, puddles: true, mute: true, families: [0.1, 0.2, 0.3, 0.4], metric: true, hidden: ["speed".to_string(), "trees".into()].into(), upkeep: 3, reflects: 0, detail: 1, rate: 30, menus: 0.3, rumble: 0.4, binds: Binds { keys: [("horn".to_string(), vec!["KeyP".to_string()])].into(), pads: [("gun".to_string(), vec![])].into() }, full: Some(true), tuning: Tuning { moved: [("rain.much".to_string(), 2.0)].into(), presets: [("Wet".to_string(), [("rain.much".to_string(), 3.0)].into())].into() }, hold: 0.8, map: Some("x-md".into()), vehicle: "boat".into(), weather: Choice::Snow, hour: Some(21.0), season: 0, volume: 0.3, engine: 0.5, effects: 0.0 };
        let mut v = json!({ "data": "/maps" });
        s.write(&mut v);
        assert!(v["data"] == "/maps" && Settings::read(&v) == s);
        assert_eq!(Settings::read(&json!({ "volume": 7, "hour": "x", "weather": "frogs" })), Settings::default());
        // (whoever kept theirs before there were these has the camera as it is now for everybody)
        assert!(!Settings::read(&json!({ "volume": 0.3 })).invert_mouse && !Settings::read(&json!({ "volume": 0.3 })).invert_pad);
    }
}
