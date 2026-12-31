//! What a game or a level asks of the map: is there a street here, a shop, ground, enough for this level? Whoever asks waits for nothing
//! and asks once. A question that needs what is still being read is kept until that is here, and answered with yes, with no and a reason
//! that has a name, or, where nobody can know, with unknown and why. `docs/dev/questions.md`.
use crate::{hunt, level::OURS, plan::Road, site::Round, World};
use piedmont_core::Long;
use serde_json::{json, Value};

/// places: metres east and north
#[derive(Clone, Debug, PartialEq)]
pub enum Question {
    /// a street that cars use, the nearest
    Street { about: [f64; 2], within: f64 },
    /// a shop or another place people go to, the nearest; `kind`: only of this (`bakery`, or `shop=bakery`)
    Shop { about: [f64; 2], within: f64, kind: Option<String> },
    Ground([f64; 2]),
    /// The streets and the buildings within so far, for whoever chooses among them by a rule of their own. Answered when every square that
    /// may have one is read, wherever it is; yes even if there are none. `failed`: some of it could not be read
    Around { about: [f64; 2], within: f64 },
    /// can this level begin from here? Yes has the level itself
    Level(String),
}
#[derive(Clone, Debug, PartialEq)]
pub enum Answer { Yes(Value), No(Reason), Unknown(Reason) }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Reason { NoMap, NoStreet, NoShop, NoGround, NoWayHome, NoErrands, NoLevel, /** it could not be read, or did not come in all this time */ NotLoaded, /** what is so far from the player is not read */ TooFar, TooMany, /** it is no question that is known here */ NotKnown }
impl Reason {
    /// its name, for a program; and a sentence for a person. The names are `docs/dev/questions.md`'s and never change
    fn said(self) -> (&'static str, &'static str) {
        match self {
            Reason::NoMap => ("no-map", "There is no map here"),
            Reason::NoStreet => ("no-street", "There is no street here"),
            Reason::NoShop => ("no-shop", "There is no such shop here"),
            Reason::NoGround => ("no-ground", "There is no ground here"),
            Reason::NoWayHome => ("no-way-home", "There are no two streets here that one can drive between"),
            Reason::NoErrands => ("no-errands", "There are no shops here that one can drive to"),
            Reason::NoLevel => ("no-level", "There is no such level"),
            Reason::NotLoaded => ("not-loaded", "Part of the map here did not load"),
            Reason::TooFar => ("too-far", "That is too far away to be known"),
            Reason::TooMany => ("too-many", "Too many questions at once"),
            Reason::NotKnown => ("not-known", "Nobody here can answer that"),
        }
    }
    pub fn name(self) -> &'static str { self.said().0 }
    pub fn text(self) -> &'static str { self.said().1 }
}
impl Answer {
    /// as a program gets it
    pub fn json(&self) -> Value {
        let why = |is: &str, r: &Reason| json!({ "is": is, "reason": r.name(), "text": r.text() });
        match self { Answer::Yes(v) => json!({ "is": "yes", "found": v }), Answer::No(r) => why("no", r), Answer::Unknown(r) => why("unknown", r) }
    }
}
impl Question {
    /// from a program; none: it is no question. `here`: where the player is, east and north
    pub fn read(v: &Value, here: [f64; 2]) -> Option<Question> {
        let two = |v: &Value| Some([v["x"].as_f64()?, v["y"].as_f64()?]).filter(|p| p.iter().all(|v| v.is_finite()));
        let (about, within) = (two(&v["near"]).unwrap_or(here), v["within"].as_f64().filter(|w| w.is_finite()).unwrap_or(400.0).clamp(1.0, 100_000.0));
        Some(match v["what"].as_str()? {
            "street" => Question::Street { about, within },
            "shop" => Question::Shop { about, within, kind: v["kind"].as_str().filter(|k| !k.is_empty()).map(String::from) },
            "ground" => Question::Ground(two(&v["near"])?),
            "around" => Question::Around { about, within },
            "level" => Question::Level(v["id"].as_str()?.into()),
            _ => return None,
        })
    }
}

/// s without anything new from the map, and s in all, after which it is waited for no longer
const STALLED: f64 = 45.0;
const LONGEST: f64 = 180.0;
/// s from one look to the next
const LOOK: f64 = 0.25;
/// m: nobody is told of streets in a wider circle than this
const WIDEST: f64 = 3000.0;
/// so many wait at once
const MOST: usize = 64;

/// One question that is waited for. Whoever has it calls `go` once a picture until there is an answer.
pub struct Waiting { q: Question, came: (usize, u64), still: f64, all: f64, look: f64 }
impl Waiting {
    /// `first`: what `World::answer` said to it already. What could not be read is asked for once more: somebody wants it.
    pub fn new(w: &mut World, q: Question, first: Option<&Answer>) -> Waiting {
        if first.is_some() { if let Some(s) = &mut w.site { s.forgive() } }
        Waiting { q, came: (0, 0), still: 0.0, all: 0.0, look: 0.0 }
    }
    pub fn go(&mut self, w: &World, dt: f64) -> Option<Answer> {
        let at = w.seen_from();
        let came = w.site.as_ref().map_or((0, 0), |s| (match &self.q { Question::Around { about, within } => s.lying_round([about[0], -about[1]], *within).missing, _ => s.streets(at[0], at[2]).missing }, s.changes));
        self.still = if came == self.came { self.still + dt } else { 0.0 };
        (self.came, self.all, self.look) = (came, self.all + dt, self.look - dt);
        let over = self.still > STALLED || self.all > LONGEST;
        if self.look > 0.0 && !over { return None }
        self.look = LOOK;
        // (to look for an answer takes some ms: not before there can be one)
        if !over && !matches!(self.q, Question::Ground(_) | Question::Around { .. }) && w.surveyed().is_none() { return None }
        w.look_up(&self.q, over)
    }
}
#[derive(Default)]
struct Asked { count: u32, open: Vec<(u32, Waiting)>, done: Vec<(u32, Answer)> }

impl World {
    /// what can be said to a question now; none: what it needs is on its way
    pub fn answer(&self, q: &Question) -> Option<Answer> { self.look_up(q, false) }
    /// `over`: nobody waits for more than there is
    fn look_up(&self, q: &Question, over: bool) -> Option<Answer> {
        use {Answer::*, Reason::*};
        let late = || over.then_some(Unknown(NotLoaded));
        if let Question::Level(id) = q {
            if let Some(l) = self.learned(id) { return Some(Yes(l)) }
            if !OURS.iter().any(|o| o.0 == id) { return Some(No(NoLevel)) }
            // (what has come may be enough)
            if let Some(l) = self.made(id) { return Some(Yes(l)) }
            return match self.surveyed() { Some(false) => Some(No(if id == "errands" { NoErrands } else { NoWayHome })), Some(true) => Some(Unknown(NotLoaded)), None => late() }
        }
        let Some(s) = &self.site else { return Some(No(NoMap)) };
        let (about, within, found, none) = match q {
            Question::Ground([x, y]) => return match s.footing(*x, -y) {
                Some(Ok(h)) => Some(Yes(json!({ "x": x, "y": y, "z": h }))),
                Some(Err(bad)) => Some(if bad { Unknown(NotLoaded) } else { No(NoGround) }),
                None if { let at = self.seen_from(); (x - at[0]).long(y + at[2]) > s.reach } => Some(Unknown(TooFar)),
                None => late(),
            },
            Question::Around { within, .. } if *within > WIDEST => return Some(Unknown(TooFar)),
            Question::Around { about, within } => {
                let r = s.lying_round([about[0], -about[1]], *within);
                return (r.missing == 0 || over).then(|| { let mut v = lie(&r, |r| drives(r)); v["failed"] = json!(r.failed || r.missing > 0); Yes(v) })
            }
            Question::Street { about, within } => (about, *within, None, NoStreet),
            Question::Shop { about, within, kind } => (about, *within, Some(kind), NoShop),
            Question::Level(_) => return None,
        };
        let known = self.surveyed();
        if known.is_none() && !over { return None }
        let plan = s.around();
        let off = |p: [f64; 2]| (p[0] - about[0]).long(p[1] - about[1]);
        let near = |v: &(f64, Value)| v.0 <= within;
        let first = |a: &(f64, Value), b: &(f64, Value)| a.0.total_cmp(&b.0);
        let name = |n: &str| if n.starts_with('«') { String::new() } else { n.to_string() };
        let found = if let Some(kind) = found {
            let is = |k: &str| kind.as_ref().is_none_or(|w| k == w || k.split_once('=').is_some_and(|k| k.1 == w));
            plan.pois.iter().filter(|p| is(&p.kind) && off(p.at) <= within).filter_map(|p| Some((off(p.at), json!({ "x": p.at[0], "y": p.at[1], "name": p.name, "kind": p.kind, "what": hunt::what_is(&p.kind)?, "off": off(p.at) })))).min_by(first)
        } else {
            plan.roads.iter().filter(|r| drives(r)).flat_map(|r| r.line.windows(2).filter_map(move |l| {
                let d = [l[1][0] - l[0][0], l[1][1] - l[0][1]];
                let long = d[0].long(d[1]);
                if long <= 0.0 { return None }
                let t = (((about[0] - l[0][0]) * d[0] + (-about[1] - l[0][1]) * d[1]) / (long * long)).clamp(0.0, 1.0);
                let p = [l[0][0] + d[0] * t, -(l[0][1] + d[1] * t)];
                Some((r, off(p), p, (-d[1]).atan2(d[0]).to_degrees()))
            })).min_by(|a, b| a.1.total_cmp(&b.1)).map(|(r, o, p, yaw)| (o, json!({ "x": p[0], "y": p[1], "name": name(&r.name), "yaw_deg": yaw, "half": r.half, "off": o })))
        };
        Some(match (found.filter(near), known) {
            (Some(f), _) => Yes(f.1),
            (None, None | Some(true)) => Unknown(NotLoaded),
            (None, _) if !s.covers(about[0], -about[1], within) => Unknown(TooFar),
            (None, _) => No(none),
        })
    }
    /// Asks; the answer is among `answers` in one of the next pictures, under this number.
    pub fn ask(&mut self, q: Option<Question>) -> u32 {
        let mut a: Asked = self.take().unwrap_or_default();
        a.count += 1;
        let n = a.count;
        match q {
            None => a.done.push((n, Answer::Unknown(Reason::NotKnown))),
            Some(_) if a.open.len() >= MOST => a.done.push((n, Answer::Unknown(Reason::TooMany))),
            Some(q) => match self.answer(&q) {
                Some(r) if r != Answer::Unknown(Reason::NotLoaded) => a.done.push((n, outside(&q, r))),
                first => a.open.push((n, Waiting::new(self, q, first.as_ref()))),
            },
        }
        self.put(a);
        n
    }
    /// what has been answered since this was last asked
    pub fn answers(&mut self) -> Vec<(u32, Answer)> { self.get_mut::<Asked>().map_or(vec![], |a| std::mem::take(&mut a.done)) }
    /// whoever asked has gone
    pub fn forget_questions(&mut self) { if let Some(a) = self.get_mut::<Asked>() { a.open.clear(); a.done.clear() } }
}
/// where a game or a level may put somebody: no motorway, no path, no bridge, and nothing the map does not say itself
fn drives(r: &Road) -> bool { (1.0..=7.5).contains(&r.rank) && !r.link && !r.round && r.decks.is_empty() && r.low.is_empty() }
/// Roads and buildings as a manifest has them (`branches`, `buildings`), metres east and north. `key`: a road's name that no other has.
pub fn lie(r: &Round, which: impl Fn(&Road) -> bool) -> Value {
    let cm = |v: f64| (v * 100.0).round() / 100.0;
    let line = |l: &[[f64; 2]]| l.iter().map(|p| json!([cm(p[0]), cm(0.0 - p[1])])).collect::<Vec<_>>();
    json!({
        "branches": r.roads.iter().filter(|r| which(r)).map(|r| { let (a, b) = (r.line[0], r.line[r.line.len() - 1]); json!({ "key": format!("{} {:.1} {:.1} {:.1} {:.1}", r.id, a[0], a[1], b[0], b[1]), "name": if r.name.starts_with('«') { "" } else { &r.name }, "lanes": r.lanes, "coords": line(&r.line) }) }).collect::<Vec<_>>(),
        "buildings": r.buildings.iter().map(|b| json!({ "ring": line(&b.ring), "area_m2": b.area, "height_m": b.height, "roof": if b.roof == 1 { "flat" } else { "" }, "rect": { "yaw_deg": b.rect.map_or(0.0, |r| r[2]) } })).collect::<Vec<_>>(),
    })
}
/// (a level itself is the engine's business)
fn outside(q: &Question, a: Answer) -> Answer { match (q, a) { (Question::Level(id), Answer::Yes(l)) => Answer::Yes(json!({ "id": id, "name": l["name"] })), (_, a) => a } }
pub(crate) fn tick(w: &mut World, dt: f64) {
    let Some(mut a) = w.take::<Asked>() else { return };
    let done = &mut a.done;
    a.open.retain_mut(|(n, q)| match q.go(w, dt) { None => true, Some(r) => { done.push((*n, outside(&q.q, r))); false } });
    // (the map reads what is asked about and lets go of it when that is answered)
    if let Some(s) = &mut w.site { s.want(a.open.iter().filter_map(|(_, q)| match &q.q { Question::Around { about, within } => Some(([about[0], -about[1]], *within)), _ => None }).collect()) }
    w.put(a)
}
