//! Gates, circuits and stages, and a race one drives into: `game/race/races.ts` and `racerun.ts`. Places are the site's,
//! metres east and north. The rules (`crossing`, `Run`) and the session round them (`Session`) are functions of places
//! and seconds; `tick` at the end is what ties them to a world.
//!
//! A gate is a line and not a volume: a movement crosses it or does not, and however long a step is it cannot be jumped.
//! It is crossed the right way from the right of a → b to the left of it.
use crate::World;
use serde_json::{json, Value};
use std::collections::HashMap;

pub type P = [f64; 2];
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Role { Start, Finish, StartFinish, Checkpoint, Split }
impl Role { fn named(s: &str) -> Option<Role> { Some(match s { "start" => Role::Start, "finish" => Role::Finish, "startfinish" => Role::StartFinish, "checkpoint" => Role::Checkpoint, "split" => Role::Split, _ => return None }) } }
/// A gate that hangs in the air is a ring: how high its middle is over the ground there, m, how large it is, and how far the way through it goes up, rad
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Air { pub height: f64, pub radius: f64, pub pitch: f64 }
/// `order`: where it comes among the checkpoints and splits; `optional`: it may be missed for nothing; `air`: none is a line on the ground
#[derive(Clone, Debug, PartialEq)]
pub struct Gate { pub id: String, pub name: String, pub role: Role, pub a: P, pub b: P, pub order: f64, pub optional: bool, pub air: Option<Air> }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Crossing { Forward, Backward }

impl Gate {
    /// over 0 to the left of a → b
    pub fn side(&self, p: P) -> f64 { (self.b[0] - self.a[0]) * (p[1] - self.a[1]) - (self.b[1] - self.a[1]) * (p[0] - self.a[0]) }
    pub fn mid(&self) -> P { [(self.a[0] + self.b[0]) / 2.0, (self.a[1] + self.b[1]) / 2.0] }
    pub fn wide(&self) -> f64 { (self.b[0] - self.a[0]).hypot(self.b[1] - self.a[1]) }
    /// the way one drives through it
    pub fn way(&self) -> P { let (x, y) = (self.b[0] - self.a[0], self.b[1] - self.a[1]); let l = x.hypot(y); let l = if l > 0.0 { l } else { 1.0 }; [-y / l, x / l] }
    /// Did this movement cross it, and which way? To arrive on the line is not yet to cross it; to leave it is.
    pub fn crossed(&self, from: P, to: P) -> Option<Crossing> {
        let (s, t) = (self.side(from), self.side(to));
        if !(s * t < 0.0 || s == 0.0 && t != 0.0) { return None }
        // where between the posts: past them it is only the line they are on
        let (g, m) = ([self.b[0] - self.a[0], self.b[1] - self.a[1]], [to[0] - from[0], to[1] - from[1]]);
        let den = g[0] * m[1] - g[1] * m[0];
        if den.abs() < 1e-12 { return None }
        let at = ((from[0] - self.a[0]) * m[1] - (from[1] - self.a[1]) * m[0]) / den;
        if !(0.0..=1.0).contains(&at) { return None }
        let (w, along) = (self.way(), |w: P| m[0] * w[0] + m[1] * w[1]);
        let k = along(w);
        if k == 0.0 { None } else if k > 0.0 { Some(Crossing::Forward) } else { Some(Crossing::Backward) }
    }
    /// The same for whoever may be in the air: the third number is how high. All of the movement counts, so that nothing is too fast for a ring.
    /// `floor`: the ground at a place, without which a ring is nowhere yet and nobody has gone through it.
    pub fn crossed_up(&self, from: [f64; 3], to: [f64; 3], floor: &dyn Fn(P) -> Option<f64>) -> Option<Crossing> {
        let Some(a) = self.air else { return self.crossed([from[0], from[1]], [to[0], to[1]]) };
        let (m, w, (up, on)) = (self.mid(), self.way(), a.pitch.sin_cos());
        let (mid, n) = ([m[0], m[1], floor(m)? + a.height], [w[0] * on, w[1] * on, up]);
        let past = |p: [f64; 3]| (0..3).map(|i| (p[i] - mid[i]) * n[i]).sum::<f64>();
        let (s, t) = (past(from), past(to));
        if !(s * t < 0.0 || s == 0.0 && t != 0.0) { return None }
        let k = s / (s - t);
        let off = (0..3).map(|i| (from[i] + (to[i] - from[i]) * k - mid[i]).powi(2)).sum::<f64>().sqrt();
        (off <= a.radius).then_some(if t > s { Crossing::Forward } else { Crossing::Backward })
    }
}

/// where one drives in to begin: a circle, for one may come from anywhere
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Entry { pub at: P, pub r: f64 }
/// A circuit is laps over one line with splits between; a stage goes from a start to a finish, and what is missed on the way costs seconds.
#[derive(Clone, Debug, PartialEq)]
pub struct Course { pub id: String, pub name: String, pub circuit: bool, pub entry: Option<Entry>, pub laps: f64, pub penalty: f64, pub gates: Vec<Gate>, /** m by road, where the file says so */ pub length: Option<f64>, pub intro: Option<String>, pub outro: Option<String> }
/// s for one that was missed, and m to a ring's edge, where nobody has said
const PENALTY: f64 = 10.0;
const RING: f64 = 12.0;

fn place(v: &Value) -> Option<P> { Some([v[0].as_f64()?, v[1].as_f64()?]) }
impl Course {
    /// one of a courses.json; none: it has no id, or is of no kind
    pub fn read(v: &Value) -> Option<Course> {
        let text = |v: &Value| v.as_str().map(String::from);
        let id = text(&v["id"]).filter(|s| !s.is_empty())?;
        let circuit = match v["kind"].as_str()? { "circuit" => true, "stage" => false, _ => return None };
        let gates = v["gates"].as_array()?.iter().filter_map(|g| { let id = text(&g["id"]).unwrap_or_default(); let (a, b) = (place(&g["a"])?, place(&g["b"])?); let air = g["height"].as_f64().map(|height| Air { height, radius: g["radius"].as_f64().filter(|r| *r > 0.0).unwrap_or((b[0] - a[0]).hypot(b[1] - a[1]) / 2.0), pitch: g["pitch"].as_f64().unwrap_or(0.0).to_radians() }); Some(Gate { name: text(&g["name"]).unwrap_or_else(|| id.clone()), id, role: Role::named(g["role"].as_str()?)?, a, b, order: g["order"].as_f64().unwrap_or(0.0), optional: g["optional"] == true, air }) }).collect();
        let e = &v["entry"];
        Some(Course {
            name: text(&v["name"]).unwrap_or_else(|| id.clone()), id, circuit, gates,
            entry: e["x"].as_f64().zip(e["y"].as_f64()).map(|(x, y)| Entry { at: [x, y], r: e["r"].as_f64().filter(|r| *r > 0.0).unwrap_or(RING) }),
            laps: v["laps"].as_f64().unwrap_or(1.0), penalty: v["penalty_s"].as_f64().unwrap_or(PENALTY), length: v["length_m"].as_f64().filter(|l| *l > 0.0), intro: text(&v["intro"]), outro: text(&v["outro"]),
        })
    }
    /// the ones to be hit, in their order
    pub fn ordered(&self) -> Vec<Gate> { let mut v: Vec<Gate> = self.gates.iter().filter(|g| matches!(g.role, Role::Checkpoint | Role::Split)).cloned().collect(); v.sort_by(|a, b| a.order.total_cmp(&b.order)); v }
    fn one(&self, r: Role) -> Option<&Gate> { self.gates.iter().find(|g| g.role == r) }
    pub fn start(&self) -> Option<&Gate> { self.one(if self.circuit { Role::StartFinish } else { Role::Start }) }
    pub fn finish(&self) -> Option<&Gate> { self.one(if self.circuit { Role::StartFinish } else { Role::Finish }) }
    /// m: what its file says, or else straight from gate to gate, which is less than it is by road
    pub fn long(&self) -> f64 {
        self.length.unwrap_or_else(|| {
            let mut v: Vec<P> = self.start().into_iter().map(Gate::mid).collect();
            v.extend(self.ordered().iter().map(Gate::mid));
            v.extend(self.finish().map(Gate::mid));
            v.windows(2).map(|w| (w[1][0] - w[0][0]).hypot(w[1][1] - w[0][1])).sum()
        })
    }
    /// What its best time is kept by. A race by rule may have the same id and be another one, when it was looked for from another place: where its gates are goes in too.
    pub fn key(&self) -> String { self.gates.iter().fold(self.id.clone(), |s, g| { let m = g.mid(); format!("{s} {:.0} {:.0}", m[0], m[1]) }) }
    /// what is wrong with it, all of it: what keeps it from being driven, and what is only odd
    pub fn check(&self) -> (Vec<String>, Vec<String>) {
        let (mut bad, mut odd) = (vec![], vec![]);
        let count = |r: Role| self.gates.iter().filter(|g| g.role == r).count();
        if self.circuit {
            if self.start().is_none() { bad.push("a circuit needs a start/finish gate".into()) }
            if count(Role::StartFinish) > 1 { bad.push(format!("a circuit has one start/finish line; this one has {}", count(Role::StartFinish))) }
            if self.laps < 1.0 || self.laps.fract() != 0.0 { bad.push("laps must be a whole number of at least 1".into()) }
            if self.ordered().is_empty() { bad.push("a circuit needs at least one split gate, or crossing the line backwards and forwards counts as laps".into()) }
        } else {
            if self.start().is_none() { bad.push("a stage needs a start gate".into()) }
            if self.finish().is_none() { bad.push("a stage needs a finish gate".into()) }
            if count(Role::Start) > 1 { bad.push("a stage has one start line".into()) }
            if count(Role::Finish) > 1 { bad.push("a stage has one finish line".into()) }
        }
        for (i, g) in self.gates.iter().enumerate() {
            if g.id.is_empty() { bad.push("a gate has no id".into()) } else if self.gates[..i].iter().any(|h| h.id == g.id) { bad.push(format!("gate {} is used twice", g.id)) }
            let w = g.wide();
            if !(w > 0.0) { bad.push(format!("gate {} has no width: its two ends are in the same place", g.id)) } else if w < 4.0 { odd.push(format!("gate {} is {w:.1} m wide, which is narrow enough to drive around", g.id)) } else if w > 200.0 { odd.push(format!("gate {} is {w:.0} m wide and will catch traffic on other roads", g.id)) }
        }
        if self.ordered().windows(2).any(|w| w[0].order == w[1].order) { odd.push("two gates share an order, so which comes first is arbitrary".into()) }
        (bad, odd)
    }
    /// in a line
    pub fn say(&self) -> String {
        let (n, s) = (self.ordered().len(), |n: f64| if n == 1.0 { "" } else { "s" });
        if self.circuit { format!("circuit · {} lap{} · {n} split{} · {}s a miss", self.laps, s(self.laps), s(n as f64), self.penalty) } else { format!("stage · {n} checkpoint{} · {}s a miss", s(n as f64), self.penalty) }
    }
}
/// the courses of a courses.json
pub fn read(doc: &Value) -> Vec<Course> { doc["courses"].as_array().into_iter().flatten().filter_map(Course::read).collect() }
/// the course whose ring this place is in; of two the smaller ring
pub fn entered(all: &[Course], p: P) -> Option<usize> {
    let mut best: Option<(usize, f64)> = None;
    for (i, c) in all.iter().enumerate() {
        let Some(e) = c.entry.filter(|e| (p[0] - e.at[0]).powi(2) + (p[1] - e.at[1]).powi(2) <= e.r * e.r) else { continue };
        if best.is_none_or(|b| e.r < b.1) { best = Some((i, e.r)) }
    }
    best.map(|b| b.0)
}
/// as a stopwatch has it: 1:04.23
pub fn clock(s: f64) -> String {
    if !s.is_finite() || s < 0.0 { return "—".into() }
    let m = (s / 60.0).floor();
    if m > 0.0 { format!("{m}:{:05.2}", s - m * 60.0) } else { format!("{s:.2}") }
}

#[derive(Clone, Debug, PartialEq)]
pub enum Event { Started, Gate(Gate), Missed(Gate), Lap { lap: u32, took: f64 }, WrongWay(Gate), Finished { time: f64, penalties: f64 } }
/// How a gate stands for whoever is in the race, and s since that was so.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Stand { /** the one to go for */ Next, /** the one behind that */ After, Later, Passed(f64), Missed(f64) }
/// s a gate that comes round again in the next lap still counts as passed
const AGAIN: f64 = 3.0;
/// one attempt at a course; `fates`: which gate was passed (true) or missed, and when; `splits`: s from the start, by gate and lap
#[derive(Clone, Debug)]
pub struct Run { fates: Vec<(String, bool, f64)>, pub splits: Vec<(usize, f64)>, circuit: bool, laps: f64, penalty: f64, ordered: Vec<Gate>, start: Option<Gate>, finish: Option<Gate>, pub started: Option<f64>, pub finished: Option<f64>, pub next: usize, pub missed: u32, pub lap: u32, from: f64, pub times: Vec<f64> }
impl Run {
    pub fn new(c: &Course) -> Run { Run { fates: vec![], splits: vec![], circuit: c.circuit, laps: c.laps, penalty: c.penalty, ordered: c.ordered(), start: c.start().cloned(), finish: c.finish().cloned(), started: None, finished: None, next: 0, missed: 0, lap: 0, from: 0.0, times: vec![] } }
    pub fn penalties(&self) -> f64 { f64::from(self.missed) * self.penalty }
    pub fn time(&self, now: f64) -> f64 { self.started.map_or(0.0, |s| self.finished.unwrap_or(now) - s) }
    pub fn to(&self) -> Option<&Gate> { self.ordered.get(self.next).or(self.finish.as_ref()) }
    fn miss(&mut self, t: f64, till: usize, out: &mut Vec<Event>) { for g in &self.ordered[self.next..till] { self.fates.push((g.id.clone(), g.optional, t)); if !g.optional { self.missed += 1; out.push(Event::Missed(g.clone())) } } }
    fn split(&mut self, i: usize, t: f64) { self.splits.push((self.lap as usize * (self.ordered.len() + 1) + i, t - self.started.unwrap_or(t))) }
    /// how one of its gates stands at second `t`
    pub fn stand(&self, g: &Gate, t: f64) -> Stand {
        let fate = self.fates.iter().rev().find(|f| f.0 == g.id).map(|f| (t - f.2, if f.1 { Stand::Passed(t - f.2) } else { Stand::Missed(t - f.2) }));
        if self.finished.is_some() { return fate.map_or(Stand::Later, |f| f.1) }
        if self.started.is_none() { return if self.start.as_ref().is_some_and(|s| s.id == g.id) { Stand::Next } else if self.ordered.first().or(self.finish.as_ref()).is_some_and(|n| n.id == g.id) { Stand::After } else { Stand::Later } }
        // the line, and on a circuit with laps to go the first of the next lap
        let on = |i: usize| self.ordered.get(i).or(self.finish.as_ref().filter(|_| i == self.ordered.len())).or(self.ordered.first().filter(|_| self.circuit && f64::from(self.lap) + 1.0 < self.laps));
        if on(self.next).is_some_and(|n| n.id == g.id) { return Stand::Next }
        if let Some((ago, f)) = fate { if !self.circuit || ago < AGAIN { return f } }
        if on(self.next + 1).is_some_and(|n| n.id == g.id) { Stand::After } else { Stand::Later }
    }
    /// One movement that ends at second `t`; all that came of it, oldest first.
    pub fn go(&mut self, t: f64, from: P, to: P) -> Vec<Event> { self.go_by(t, &|g| g.crossed(from, to)) }
    /// the same, by whoever knows how a gate was crossed
    pub fn go_by(&mut self, t: f64, crossed: &dyn Fn(&Gate) -> Option<Crossing>) -> Vec<Event> {
        let mut out = vec![];
        if self.finished.is_some() { return out }
        if self.started.is_none() {
            if let Some(g) = self.start.as_ref().filter(|g| crossed(g) == Some(Crossing::Forward)) { self.fates.push((g.id.clone(), true, t)); (self.started, self.from) = (Some(t), t); out.push(Event::Started) }
            return out
        }
        // a later one that is taken says that those before it were missed; and one movement may take several
        for i in self.next..self.ordered.len() {
            if crossed(&self.ordered[i]) != Some(Crossing::Forward) { continue }
            self.miss(t, i, &mut out);
            self.next = i + 1;
            self.fates.push((self.ordered[i].id.clone(), true, t));
            self.split(i, t);
            out.push(Event::Gate(self.ordered[i].clone()));
        }
        let Some(end) = self.finish.clone() else { return out };
        match crossed(&end) {
            Some(Crossing::Backward) if !self.circuit => out.push(Event::WrongWay(end)),
            // (a lap without its splits is somebody going to and fro over the line)
            Some(Crossing::Forward) if self.circuit => if self.next >= self.ordered.iter().filter(|g| !g.optional).count() {
                self.fates.push((end.id, true, t));
                self.split(self.ordered.len(), t);
                self.lap += 1;
                let took = t - self.from;
                self.times.push(took);
                (self.from, self.next) = (t, 0);
                out.push(Event::Lap { lap: self.lap, took });
                if f64::from(self.lap) >= self.laps { out.push(self.done(t)) }
            },
            Some(Crossing::Forward) => { self.miss(t, self.ordered.len(), &mut out); self.next = self.ordered.len(); self.fates.push((end.id, true, t)); self.split(self.ordered.len(), t); let e = self.done(t); out.push(e) }
            _ => {}
        }
        out
    }
    fn done(&mut self, t: f64) -> Event { self.finished = Some(t); Event::Finished { time: self.time(t), penalties: self.penalties() } }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Phase { #[default] Idle, /** one is in, and rolls up to the line */ Armed, Countdown, Running, Finished, Abandoned }
impl Phase { pub fn name(self) -> &'static str { match self { Phase::Idle => "idle", Phase::Armed => "armed", Phase::Countdown => "countdown", Phase::Running => "running", Phase::Finished => "finished", Phase::Abandoned => "abandoned" } } }
#[derive(Clone, Debug, PartialEq)]
pub struct Outcome { pub time: f64, pub penalties: f64, pub laps: Vec<f64> }
impl Outcome { pub fn total(&self) -> f64 { self.time + self.penalties } }
/// Something of a race that is to be heard: a second of the countdown, the start, a gate, one that was missed, a lap, the wrong way.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Cue { Count, Go, Gate, Missed, Lap, Wrong }
/// The time at the last gate, s from the start, and against the best run there was: less than nothing is faster. `at`: when that was, by the session's clock.
#[derive(Clone, Debug, PartialEq)]
pub struct Split { pub name: String, pub time: f64, pub diff: Option<f64>, pub at: f64 }
#[derive(Clone, Debug, PartialEq)]
struct Best { time: f64, splits: Vec<(usize, f64)> }
/// no more of them wait for somebody who listens
const HEARD: usize = 8;
/// Which race one is in, and what the clock and the screen say.
#[derive(Clone, Debug, Default)]
pub struct Session { pub courses: Vec<Course>, /** s one is held at the line for */ pub hold: f64, pub phase: Phase, course: Option<usize>, run: Option<Run>, pub left: f64, pub t: f64, last: Option<P>, banner: Option<(String, f64)>, pub outcome: Option<Outcome>, /** the ring one stands in: it takes nobody twice who has not left it */ inside: Option<usize>, /** Made by rule (`route/rule.rs`) and not by somebody: they lie about for whoever comes by, point nowhere from afar, and a race that is over, or left before its line, is forgotten */ pub rule: bool, ended: f64, /** how high one was last time */ high: Option<f64>, best: HashMap<String, Best>, pub split: Option<Split>, /** the last run was the best there was, and there was one before it */ pub record: bool, /** for whoever makes sounds of it, who empties it */ pub unheard: Vec<Cue> }
/// s a line stands
const STANDS: f64 = 3.0;
impl Session {
    pub fn new(courses: Vec<Course>, hold: f64) -> Session { Session { courses, hold, ..Default::default() } }
    pub fn course(&self) -> Option<&Course> { self.courses.get(self.course?) }
    /// is somebody in one, so that it can be given up?
    pub fn on(&self) -> bool { matches!(self.phase, Phase::Armed | Phase::Countdown | Phase::Running) }
    pub fn banner(&self) -> Option<&str> { self.banner.as_ref().map(|b| b.0.as_str()) }
    pub fn time(&self) -> f64 { self.run.as_ref().map_or(0.0, |r| r.time(self.t)) }
    pub fn penalties(&self) -> f64 { self.run.as_ref().map_or(0.0, Run::penalties) }
    pub fn lap(&self) -> u32 { self.run.as_ref().map_or(0, |r| r.lap) }
    pub fn laps(&self) -> f64 { self.run.as_ref().map_or(1.0, |r| if r.circuit { r.laps } else { 1.0 }) }
    pub fn next(&self) -> Option<&Gate> { self.run.as_ref()?.to() }
    /// the gate to be driven at: before the start that is the start, which a run does not count among those to come
    pub fn coming(&self) -> Option<&Gate> { match self.phase { Phase::Armed => self.course().and_then(Course::start), Phase::Countdown | Phase::Running => self.next(), _ => None } }
    /// how a gate of the race one is in stands; of any other they all come later
    pub fn stand(&self, g: &Gate) -> Stand { self.run.as_ref().filter(|_| self.phase != Phase::Idle).map_or(Stand::Later, |r| r.stand(g, self.t)) }
    /// the best time there was in a course since the program began, s, with what was missed
    pub fn best(&self, c: &Course) -> Option<f64> { self.best.get(&c.key()).map(|b| b.time) }
    fn hear(&mut self, c: Cue) { if self.unheard.len() < HEARD { self.unheard.push(c) } }
    /// how it stands, in a line
    pub fn message(&self) -> String {
        match self.phase {
            Phase::Idle => String::new(),
            Phase::Armed => self.course().map_or(String::new(), |c| format!("{} — drive to the start line", c.name)),
            Phase::Countdown => if self.left > 0.5 { format!("{}", self.left.ceil()) } else { "GO".into() },
            Phase::Running => {
                let (time, more) = (clock(self.time()), self.penalties());
                if self.course().is_some_and(|c| c.circuit) { format!("lap {} of {} — {time}", f64::from(self.lap() + 1).min(self.laps()), self.laps()) } else if more > 0.0 { format!("{time} +{more}s") } else { time }
            }
            Phase::Finished => self.outcome.as_ref().map_or("finished".into(), |o| format!("finished — {}", clock(o.total()))),
            Phase::Abandoned => "race abandoned".into(),
        }
    }
    /// the results, line by line
    pub fn results(&self) -> Vec<String> {
        let Some(o) = &self.outcome else { return vec![] };
        let mut v = vec![format!("{} — {}", self.course().map_or("race", |c| &c.name), clock(o.total()))];
        if o.penalties > 0.0 { v.push(format!("{} driving + {}s penalties", clock(o.time), o.penalties)) }
        v.extend(o.laps.iter().enumerate().map(|(i, l)| format!("lap {}  {}", i + 1, clock(*l))));
        v
    }
    /// by its name, without its ring; false: there is none, or one is being driven
    pub fn start(&mut self, id: &str) -> bool {
        let Some(i) = self.courses.iter().position(|c| c.id == id).filter(|_| !matches!(self.phase, Phase::Running | Phase::Countdown)) else { return false };
        self.arm(i);
        true
    }
    fn arm(&mut self, i: usize) {
        let c = &self.courses[i];
        let s = c.intro.clone().unwrap_or_else(|| if c.circuit { format!("{} — {} laps", c.name, c.laps) } else { format!("{} — {} checkpoints", c.name, c.ordered().len()) });
        (self.course, self.run, self.phase, self.outcome) = (Some(i), Some(Run::new(c)), Phase::Armed, None);
        (self.split, self.record) = (None, false);
        self.say(s)
    }
    pub fn abandon(&mut self) { if matches!(self.phase, Phase::Idle | Phase::Finished) { return } self.phase = Phase::Abandoned; self.run = None; self.say("race abandoned".into()) }
    pub fn reset(&mut self) { self.split = None; (self.phase, self.course, self.run, self.left, self.outcome) = (Phase::Idle, None, None, 0.0, None) }
    /// what a race by rule does besides: nobody has to give up one they only drove through the ring of
    fn forget(&mut self, at: P) {
        const LEFT: f64 = 200.0;
        const OVER: f64 = 10.0;
        if !matches!(self.phase, Phase::Finished | Phase::Abandoned) { self.ended = self.t }
        let gone = self.phase == Phase::Armed && self.course().and_then(|c| c.entry).is_some_and(|e| (e.at[0] - at[0]).hypot(e.at[1] - at[1]) > LEFT);
        if gone || self.t - self.ended > OVER { self.reset() }
    }
    fn say(&mut self, s: String) { self.banner = Some((s, self.t + STANDS)) }
    /// `at`: where the player is now. The movement is from where they were last time, so no line is driven through unseen.
    pub fn tick(&mut self, at: P, dt: f64) -> Vec<Event> { self.tick_by(at, dt, &|g, from| g.crossed(from, at)) }
    /// the same for whoever may be in the air: the third number is how high they are
    pub fn tick_up(&mut self, at: [f64; 3], dt: f64, floor: &dyn Fn(P) -> Option<f64>) -> Vec<Event> { let was = self.high.replace(at[2]).unwrap_or(at[2]); self.tick_by([at[0], at[1]], dt, &|g, from| g.crossed_up([from[0], from[1], was], at, floor)) }
    fn tick_by(&mut self, at: P, dt: f64, crossed: &dyn Fn(&Gate, P) -> Option<Crossing>) -> Vec<Event> {
        self.t += dt;
        let from = self.last.replace(at).unwrap_or(at);
        if self.rule { self.forget(at) }
        let mut events = vec![];
        if self.banner.as_ref().is_some_and(|b| self.t > b.1) { self.banner = None }
        let here = entered(&self.courses, at);
        if here != self.inside { self.inside = here; if let (Some(i), Phase::Idle) = (here, self.phase) { self.arm(i) } }
        let fresh = self.course().map(Run::new);
        match self.phase {
            Phase::Armed => {
                let Some(r) = &mut self.run else { return events };
                let begun = r.go_by(self.t, &|g| crossed(g, from));
                if begun.is_empty() { return events }
                if self.hold > 0.0 {
                    // the clock is not run from here, but from GO, after one was held at the line
                    (self.run, self.left, self.phase) = (fresh, self.hold, Phase::Countdown);
                    self.hear(Cue::Count);
                    self.say("get ready".into())
                } else { self.phase = Phase::Running; events = begun; self.hear(Cue::Go); self.say("GO".into()) }
            }
            Phase::Countdown => {
                let was = self.left.ceil();
                self.left = (self.left - dt).max(0.0);
                if self.left > 0.0 && self.left.ceil() < was { self.hear(Cue::Count) }
                if self.left <= 0.0 { self.hear(Cue::Go); self.phase = Phase::Running; self.run = fresh.map(|r| Run { started: Some(self.t), from: self.t, fates: r.start.iter().map(|g| (g.id.clone(), true, self.t)).collect(), ..r }); self.say("GO".into()) }
            }
            Phase::Running => {
                let Some(r) = &mut self.run else { return events };
                events = r.go_by(self.t, &|g| crossed(g, from));
                let (laps, splits) = (r.times.clone(), r.splits.clone());
                let key = self.course().map(Course::key).unwrap_or_default();
                // (the time at a gate, against the same place of the best run)
                if let (Some(name), Some(&(i, time))) = (events.iter().rev().find_map(|e| match e { Event::Gate(g) => Some(g.name.clone()), Event::Lap { lap, .. } => Some(format!("Lap {lap}")), Event::Finished { .. } => Some("Finish".into()), _ => None }), splits.last()) {
                    let diff = self.best.get(&key).and_then(|b| b.splits.iter().find(|s| s.0 == i)).map(|s| time - s.1);
                    self.split = Some(Split { name, time, diff, at: self.t })
                }
                for e in &events { if let Some(c) = match e { Event::Gate(_) => Some(Cue::Gate), Event::Missed(_) => Some(Cue::Missed), Event::Lap { .. } => Some(Cue::Lap), Event::WrongWay(_) => Some(Cue::Wrong), _ => None } { self.hear(c) } }
                for e in &events { match e {
                    Event::Missed(g) => { let p = self.course().map_or(PENALTY, |c| c.penalty); self.say(format!("missed {} — +{p}s", g.name)) }
                    Event::Lap { lap, took } => self.say(format!("lap {lap} — {}", clock(*took))),
                    Event::WrongWay(_) => self.say("wrong way".into()),
                    Event::Finished { time, penalties } => {
                        self.phase = Phase::Finished;
                        let o = Outcome { time: *time, penalties: *penalties, laps: laps.clone() };
                        let was = self.best.get(&key).map(|b| b.time);
                        if was.is_none_or(|b| o.total() < b) { self.record = was.is_some(); self.best.insert(key.clone(), Best { time: o.total(), splits: splits.clone() }); }
                        self.say(self.course().and_then(|c| c.outro.clone()).unwrap_or_else(|| format!("finished — {}", clock(o.total()))));
                        self.outcome = Some(o)
                    }
                    _ => {}
                } }
            }
            _ => {}
        }
        events
    }
    /// where the arrow points: before one is in, the nearest ring; in a race, the gate that comes next
    pub fn waypoint(&self, at: P, road: &dyn Fn(P) -> Option<String>) -> Option<(P, String)> {
        match self.phase {
            Phase::Finished | Phase::Abandoned => None,
            Phase::Idle | Phase::Armed => {
                let far = |e: &Entry| (e.at[0] - at[0]).hypot(e.at[1] - at[1]);
                let (c, e) = self.courses.iter().filter_map(|c| Some((c, c.entry?))).min_by(|a, b| far(&a.1).total_cmp(&far(&b.1)))?;
                if self.rule && self.phase == Phase::Idle && far(&e) > 250.0 { return None }
                Some((e.at, if self.phase == Phase::Armed { format!("{}: cross the start line", c.name) } else { format!("{} starts at the ring{}", c.name, road(e.at).map_or(String::new(), |r| format!(" on {r}"))) }))
            }
            _ => { let g = self.next()?; Some((g.mid(), format!("{}{}", g.name, self.course().map_or(String::new(), |c| format!(" — {}", c.name))))) }
        }
    }
}

/// s one is held at the line in the game
pub const HOLD: f64 = 3.0;
impl World {
    /// The races of this world from now on, as a courses.json has them. Gives back what is wrong with them.
    pub fn set_races(&mut self, doc: &Value) -> Vec<String> {
        let all = read(doc);
        let bad = all.iter().flat_map(|c| c.check().0.into_iter().map(|e| format!("race {}: {e}", c.id))).collect();
        // (what was driven best is kept when others come: some of them may be the same)
        let best = self.take::<Session>().map(|s| s.best).unwrap_or_default();
        if !all.is_empty() { self.put(Session { best, ..Session::new(all, HOLD) }) }
        bad
    }
    pub fn races(&self) -> Option<&Session> { self.get() }
    /// the same, of a map that has none of its own
    pub fn set_rule_races(&mut self, doc: &Value) -> Vec<String> { let bad = self.set_races(doc); if let Some(s) = self.races_mut() { s.rule = true } bad }
    /// Should somebody make races by rule for this map? It has none, or those there are lie far off.
    pub fn wants_races(&self) -> bool {
        const FAR: f64 = 7000.0;
        let at = self.here();
        self.site.is_some() && self.races().is_none_or(|s| s.rule && s.phase == Phase::Idle && s.courses.iter().filter_map(|c| c.entry).all(|e| (e.at[0] - at[0]).hypot(-e.at[1] - at[2]) > FAR))
    }
    /// Those by rule are not there for whoever plays a game, unless the game begins one.
    pub fn race_rests(&self) -> bool { !self.board.title.is_empty() && self.races().is_some_and(|s| s.rule && s.phase == Phase::Idle) }
    pub fn races_mut(&mut self) -> Option<&mut Session> { self.get_mut() }
    /// the arrow's place, metres east and south, and its words, while no game has any
    pub fn race_goal(&self) -> Option<([f64; 2], String)> {
        let s = self.races().filter(|_| !self.race_rests())?;
        let at = self.here();
        let road = |p: P| self.site.as_ref().and_then(|s| s.road_at(p[0], -p[1], 40.0).map(|r| s.roads[r.0].name.clone())).filter(|n| !n.is_empty());
        s.waypoint([at[0], -at[2]], &road).map(|(p, t)| ([p[0], -p[1]], t))
    }
    /// the race one is in, for a line on the screen
    pub fn race_line(&self) -> Option<String> {
        let s = self.races().filter(|s| matches!(s.phase, Phase::Countdown | Phase::Running))?;
        Some(format!("{} · {:.1} s{}", s.course().map_or("race", |c| &c.name), s.time(), if s.laps() > 1.0 { format!(" · lap {}/{}", s.lap(), s.laps()) } else { String::new() }))
    }
    /// how the race stands, for a program
    pub fn race_state(&self) -> Value { self.races().map_or(Value::Null, |s| json!({ "phase": s.phase.name(), "course": s.course().map(|c| &c.id), "time": s.time(), "penalties": s.penalties(), "lap": s.lap(), "laps": s.laps() })) }
}
/// once a picture
pub(crate) fn tick(w: &mut World, dt: f64) {
    if w.paused || w.fly.is_some() || w.race_rests() { return }
    let at = w.here();
    let Some(mut s) = w.take::<Session>() else { return };
    let was = s.banner().map(String::from);
    s.tick_up([at[0], -at[2], at[1]], dt, &|p| w.ground(p[0], -p[1]));
    let now = s.banner().map(String::from);
    if let Some(b) = now.filter(|b| Some(b) != was.as_ref()) { w.said.push(b) }
    w.put(s)
}

#[cfg(test)]
mod tests {
    //! `test/races.test.ts` and `test/racerun.test.ts`, with their numbers
    use super::*;
    fn gate(id: &str, role: &str, order: i32, x: f64) -> Value { json!({ "id": id, "name": id, "role": role, "order": order, "a": [x, 10], "b": [x, -10] }) }
    fn course(v: Value) -> Course { Course::read(&v).unwrap() }
    fn back(id: &str, x: f64) -> Gate { Gate { id: id.into(), name: id.into(), role: Role::Checkpoint, a: [x, -10.0], b: [x, 10.0], order: 0.0, optional: false, air: None } }
    const F: Option<Crossing> = Some(Crossing::Forward);
    const B: Option<Crossing> = Some(Crossing::Backward);
    #[test]
    fn a_gate_is_a_line_one_crosses() {
        let g = back("g", 100.0);
        assert!(g.side([90.0, 0.0]) > 0.0 && g.side([110.0, 0.0]) < 0.0 && g.side([100.0, 0.0]) == 0.0);
        let c = |a: f64, b: f64| g.crossed([a, 0.0], [b, 0.0]);
        assert_eq!([c(90.0, 110.0), c(110.0, 90.0), c(90.0, 99.0), c(101.0, 110.0), c(-900.0, 900.0), c(900.0, -900.0), c(100.0, 100.0)], [B, F, None, None, B, F, None]);
        assert_eq!([g.crossed([110.0, 50.0], [90.0, 50.0]), g.crossed([110.0, 9.9], [90.0, 9.9]), g.crossed([100.0, -5.0], [100.0, 5.0])], [None, F, None]);
        assert_eq!((g.wide(), g.mid(), g.way()), (20.0, [100.0, 0.0], [-1.0, 0.0]));
    }
    fn stage() -> Course { course(json!({ "id": "s1", "name": "Test stage", "kind": "stage", "penalty_s": 10, "gates": [gate("start", "start", 0, 0.0), gate("cp1", "checkpoint", 1, 100.0), gate("cp2", "checkpoint", 2, 200.0), gate("cp3", "checkpoint", 3, 300.0), gate("finish", "finish", 0, 400.0)] })) }
    fn go(r: &mut Run, t: f64, a: f64, b: f64) -> Vec<Event> { r.go(t, [a, 0.0], [b, 0.0]) }
    fn drive(r: &mut Run, mut x: f64, to: f64) -> Vec<Event> { let (mut v, mut t) = (vec![], 0.0); while x < to { let n = to.min(x + 20.0); t += 1.0; v.extend(go(r, t, x, n)); x = n } v }
    fn missed(v: &[Event]) -> usize { v.iter().filter(|e| matches!(e, Event::Missed(_))).count() }
    /// off the road past cp2, and back before cp3
    fn round(r: &mut Run, t: f64) -> Vec<Event> { r.go(t, [120.0, 0.0], [150.0, 100.0]); r.go(t + 1.0, [150.0, 100.0], [250.0, 100.0]); r.go(t + 2.0, [250.0, 100.0], [260.0, 0.0]); go(r, t + 3.0, 260.0, 320.0) }
    #[test]
    fn a_stage() {
        let c = stage();
        let mut r = Run::new(&c);
        let e = drive(&mut r, -20.0, 420.0);
        assert!(e[0] == Event::Started && matches!(e.last(), Some(Event::Finished { time, penalties }) if *time > 0.0 && *penalties == 0.0) && r.missed == 0);
        assert!(go(&mut r, 99.0, 420.0, -20.0).is_empty());
        let mut r = Run::new(&c);
        go(&mut r, 1.0, -100.0, -50.0);
        assert!(r.started.is_none() && r.time(9.0) == 0.0);
        // round a checkpoint
        let mut r = Run::new(&c);
        go(&mut r, 1.0, -20.0, 20.0); go(&mut r, 2.0, 20.0, 120.0);
        assert!(round(&mut r, 3.0).iter().any(|e| matches!(e, Event::Missed(g) if g.id == "cp2")));
        assert_eq!((r.missed, r.penalties()), (1, 10.0));
        assert!(matches!(go(&mut r, 7.0, 320.0, 420.0).last(), Some(Event::Finished { penalties, .. }) if *penalties == 10.0));
        // all of it in one step
        let mut r = Run::new(&c);
        go(&mut r, 1.0, -20.0, 20.0);
        let e = go(&mut r, 2.0, 20.0, 420.0);
        assert_eq!((e.iter().filter(|e| matches!(e, Event::Gate(_))).count(), missed(&e), e.last()), (3, 0, Some(&Event::Finished { time: 1.0, penalties: 0.0 })));
        // none of them
        let mut r = Run::new(&c);
        go(&mut r, 1.0, -20.0, 20.0);
        r.go(2.0, [20.0, 0.0], [20.0, 100.0]); r.go(3.0, [20.0, 100.0], [420.0, 100.0]); r.go(4.0, [420.0, 100.0], [420.0, 0.0]);
        assert!(r.finished.is_none());
        let e = go(&mut r, 5.0, 380.0, 420.0);
        assert_eq!((missed(&e), e.last()), (3, Some(&Event::Finished { time: 4.0, penalties: 30.0 })));
        // one that may be missed, and the finish from behind
        let mut soft = c.clone();
        soft.gates[2].optional = true;
        let mut r = Run::new(&soft);
        go(&mut r, 1.0, -20.0, 20.0); go(&mut r, 2.0, 20.0, 120.0); round(&mut r, 3.0);
        assert_eq!(r.missed, 0);
        let mut r = Run::new(&c);
        go(&mut r, 1.0, -20.0, 20.0);
        assert!(go(&mut r, 2.0, 420.0, 380.0).iter().any(|e| matches!(e, Event::WrongWay(_))) && r.finished.is_none());
    }
    fn circuit() -> Course { course(json!({ "id": "c1", "name": "Test circuit", "kind": "circuit", "laps": 2, "gates": [gate("sf", "startfinish", 0, 0.0), gate("sp1", "split", 1, 200.0)] })) }
    #[test]
    fn a_circuit() {
        let c = circuit();
        let mut r = Run::new(&c);
        go(&mut r, 1.0, -20.0, 20.0); go(&mut r, 2.0, 20.0, -20.0);
        assert!(go(&mut r, 3.0, -20.0, 20.0).is_empty() && r.lap == 0);
        let mut r = Run::new(&c);
        go(&mut r, 1.0, -20.0, 20.0);
        assert!((r.time(5.0) - 4.0).abs() < 1e-6 && r.to().unwrap().id == "sp1");
        go(&mut r, 2.0, 20.0, 220.0);
        assert_eq!(go(&mut r, 3.0, -20.0, 20.0), [Event::Lap { lap: 1, took: 2.0 }]);
        go(&mut r, 4.0, 20.0, 220.0);
        assert_eq!((go(&mut r, 5.0, -20.0, 20.0).as_slice(), r.times.len()), ([Event::Lap { lap: 2, took: 2.0 }, Event::Finished { time: 4.0, penalties: 0.0 }].as_slice(), 2));
    }
    #[test]
    fn what_is_wrong_with_a_course() {
        let (c, s) = (circuit(), stage());
        assert!(c.check().0.is_empty() && s.check().0.is_empty());
        let without = |c: &Course, id: &str| Course { gates: c.gates.iter().filter(|g| g.id != id).cloned().collect(), ..c.clone() };
        let with = |a: P, b: P| { let mut n = circuit(); n.gates.push(Gate { a, b, role: Role::Split, order: 2.0, ..back("n", 0.0) }); n };
        assert!(without(&c, "sp1").check().0[0].contains("at least one split gate") && without(&s, "finish").check().0[0].contains("finish") && without(&s, "start").check().0[0].contains("start"));
        assert!(with([50.0, 0.0], [50.0, 2.0]).check().1[0].contains("narrow enough to drive around") && with([50.0, -200.0], [50.0, 200.0]).check().1[0].contains("catch traffic on other roads") && with([5.0; 2], [5.0; 2]).check().0[0].contains("no width"));
        let mut back = s.clone();
        back.gates.reverse();
        assert_eq!(back.ordered().iter().map(|g| &g.id[..]).collect::<Vec<_>>(), ["cp1", "cp2", "cp3"]);
        assert!(c.say().starts_with("circuit · 2 laps · 1 split ·") && s.say().starts_with("stage · 3 checkpoints"));
        assert_eq!([clock(4.5), clock(64.23), clock(-1.0)], ["4.50", "1:04.23", "—"]);
    }

    /* a race one drives into: its ring at 0, the start at 100, the finish at 500 */
    fn ringed(id: &str, r: f64) -> Course { course(json!({ "id": id, "name": "Test stage", "kind": "stage", "penalty_s": 10, "entry": { "x": 0, "y": 0, "r": r }, "gates": [gate("start", "start", 0, 100.0), gate("cp1", "checkpoint", 1, 200.0), gate("cp2", "checkpoint", 2, 300.0), gate("finish", "finish", 0, 500.0)] })) }
    fn at(s: &mut Session, x: f64) -> Vec<Event> { s.tick([x, 0.0], 1.0) }
    fn along(s: &mut Session, mut x: f64, to: f64) { while x <= to { at(s, x); x += 20.0 } }
    #[test]
    fn into_the_ring() {
        let mut s = Session::new(vec![ringed("s1", 12.0)], 0.0);
        at(&mut s, -40.0);
        assert_eq!(s.phase, Phase::Idle);
        for _ in 0..11 { at(&mut s, 0.0); }
        assert!(s.phase == Phase::Armed && s.course().unwrap().id == "s1" && s.time() == 0.0 && s.message().contains("drive to the start line"));
        let mut s = Session::new(vec![ringed("big", 60.0), ringed("small", 10.0)], 0.0);
        at(&mut s, 2.0);
        assert_eq!(s.course().unwrap().id, "small");
        assert!(!s.start("nope") && s.start("big") && s.phase == Phase::Armed);
    }
    #[test]
    fn held_at_the_line() {
        let mut s = Session::new(vec![ringed("s1", 12.0)], 3.0);
        at(&mut s, 0.0);
        along(&mut s, 20.0, 120.0);
        assert!(s.phase == Phase::Countdown && s.time() == 0.0);
        at(&mut s, 100.0);
        assert!((s.left - 2.0).abs() < 1e-6 && s.message() == "2");
        at(&mut s, 100.0); at(&mut s, 100.0);
        assert!(s.phase == Phase::Running && s.message().starts_with("0."));
    }
    #[test]
    fn a_race_from_ring_to_finish() {
        let mut s = Session::new(vec![ringed("s1", 12.0)], 0.0);
        at(&mut s, 0.0);
        along(&mut s, 20.0, 520.0);
        assert!(s.phase == Phase::Finished && s.outcome.as_ref().unwrap().penalties == 0.0 && s.outcome.as_ref().unwrap().total() > 0.0 && s.results()[0].contains("Test stage"));
        // round the second checkpoint: it costs when the finish comes and it is still waited for
        let mut s = Session::new(vec![ringed("s1", 12.0)], 0.0);
        at(&mut s, 0.0);
        along(&mut s, 20.0, 220.0);
        for p in [[250.0, 90.0], [420.0, 90.0], [440.0, 0.0], [520.0, 0.0]] { s.tick(p, 1.0); }
        assert!(s.outcome.as_ref().unwrap().penalties == 10.0 && s.banner().unwrap().contains("finished"));
        // given up, and nothing comes of driving on
        let mut s = Session::new(vec![ringed("s1", 12.0)], 0.0);
        at(&mut s, 0.0);
        along(&mut s, 20.0, 200.0);
        s.abandon();
        along(&mut s, 220.0, 520.0);
        assert!(s.phase == Phase::Abandoned && s.message().contains("abandoned"));
    }
    #[test]
    fn laps_and_a_finish_inside_its_own_ring() {
        for (ring, back) in [(json!({ "x": 0, "y": 0, "r": 12 }), 20.0), (json!({ "x": 100, "y": 0, "r": 30 }), 80.0)] {
            let c = course(json!({ "id": "c1", "name": "Test circuit", "kind": "circuit", "laps": 2, "entry": ring, "gates": [gate("sf", "startfinish", 0, 100.0), gate("sp", "split", 1, 300.0)] }));
            let mut s = Session::new(vec![c], 0.0);
            let from = if back == 20.0 { 0.0 } else { 90.0 };
            at(&mut s, from);
            along(&mut s, from + 20.0, 120.0);
            assert_eq!(s.phase, Phase::Running);
            for _ in 0..2 { at(&mut s, 320.0); at(&mut s, back); at(&mut s, 120.0); }
            assert!(s.phase == Phase::Finished && s.outcome.as_ref().unwrap().laps.len() == 2);
            for _ in 0..5 { at(&mut s, 100.0); }
            assert_eq!(s.phase, Phase::Finished);
        }
    }
    #[test]
    fn a_ring_in_the_air_is_flown_through() {
        let old = gate("g", "checkpoint", 1, 100.0);
        assert_eq!(stage().gates[1].air, None);
        let mut v = json!({ "id": "a", "kind": "stage", "gates": [old] });
        for (k, n) in [("height", 50.0), ("radius", 8.0), ("pitch", 30.0)] { v["gates"][0][k] = json!(n) }
        let g = course(v.clone()).gates[0].clone();
        assert!((g.air.unwrap().pitch - 0.5236).abs() < 1e-3);
        let (floor, none) = (|_: P| Some(20.0), |_: P| None);
        let up = |a: [f64; 3], b: [f64; 3]| g.crossed_up(a, b, &floor);
        assert_eq!([up([90.0, 0.0, 70.0], [110.0, 0.0, 70.0]), up([110.0, 0.0, 70.0], [90.0, 0.0, 70.0]), up([-900.0, 0.0, 70.0], [1100.0, 0.0, 70.0])], [F, B, F]);
        // over it, under it, beside it, up to it, and where nobody knows the ground
        assert_eq!([up([90.0, 0.0, 80.0], [110.0, 0.0, 80.0]), up([90.0, 0.0, 21.0], [110.0, 0.0, 21.0]), up([90.0, 9.0, 70.0], [110.0, 9.0, 70.0]), up([90.0, 0.0, 70.0], [99.0, 0.0, 70.0]), g.crossed_up([90.0, 0.0, 70.0], [110.0, 0.0, 70.0], &none)], [None; 5]);
        // straight up is through it, for it leans back; without a width of its own it is as wide as its ends are apart
        assert_eq!(up([101.0, 0.0, 60.0], [101.0, 0.0, 90.0]), F);
        v["gates"][0].as_object_mut().unwrap().remove("radius");
        assert_eq!(course(v).gates[0].air.unwrap().radius, 10.0);
    }
    #[test]
    fn how_each_gate_stands() {
        let mut s = Session::new(vec![ringed("s1", 12.0)], 3.0);
        let of = |s: &Session| s.courses[0].gates.iter().map(|g| match s.stand(g) { Stand::Next => 'n', Stand::After => 'a', Stand::Later => '.', Stand::Passed(_) => 'p', Stand::Missed(_) => 'm' }).collect::<String>();
        assert_eq!(of(&s), "....");
        at(&mut s, 0.0);
        assert_eq!((of(&s).as_str(), s.coming().unwrap().id.as_str()), ("na..", s.courses[0].start().unwrap().id.as_str()));
        along(&mut s, 20.0, 120.0);
        assert!(s.phase == Phase::Countdown && of(&s) == "na.." && s.unheard == [Cue::Count]);
        for _ in 0..3 { at(&mut s, 120.0); }
        assert_eq!((of(&s).as_str(), s.unheard.len(), s.unheard.last()), ("pna.", 4, Some(&Cue::Go)));
        for p in [[220.0, 0.0], [250.0, 90.0], [420.0, 90.0], [440.0, 0.0]] { s.tick(p, 1.0); }
        assert_eq!(of(&s), "ppna");
        assert!(s.split.as_ref().is_some_and(|p| p.name == "cp1" && p.time == 1.0 && p.diff.is_none()));
        at(&mut s, 520.0);
        assert_eq!(of(&s), "ppmp");
        assert!(matches!(s.stand(&s.courses[0].gates[2]), Stand::Missed(t) if t == 0.0) && s.unheard.contains(&Cue::Missed));
        // the same again, faster: against the best there was
        assert_eq!((s.best(&s.courses[0]), s.record), (Some(15.0), false));
        s.reset();
        assert_eq!(of(&s), "....");
        at(&mut s, -50.0); at(&mut s, 0.0);
        along(&mut s, 20.0, 120.0);
        for _ in 0..3 { at(&mut s, 120.0); }
        s.tick([220.0, 0.0], 0.5);
        assert_eq!(s.split.as_ref().unwrap().diff, Some(-0.5));
        for x in [320.0, 520.0] { at(&mut s, x); }
        assert!(s.record && s.best(&s.courses[0]) == Some(2.5));
        // a course that moved is another one, whatever its id
        let mut other = s.courses[0].clone();
        other.gates[1].a[0] += 40.0;
        assert_eq!(s.best(&other), None);
    }
    #[test]
    fn a_lap_begins_again_with_the_first_gate() {
        let mut r = Run::new(&circuit());
        let g = circuit().gates;
        go(&mut r, 1.0, -20.0, 20.0);
        assert_eq!([r.stand(&g[0], 1.0), r.stand(&g[1], 1.0)], [Stand::Passed(0.0), Stand::Next]);
        assert_eq!(r.stand(&g[0], 9.0), Stand::After);
        go(&mut r, 10.0, 20.0, 220.0);
        assert_eq!([r.stand(&g[0], 10.5), r.stand(&g[1], 10.5), r.stand(&g[1], 20.0)], [Stand::Next, Stand::Passed(0.5), Stand::After]);
        go(&mut r, 21.0, -20.0, 20.0); go(&mut r, 22.0, 20.0, 220.0);
        assert_eq!([r.stand(&g[0], 22.0), r.stand(&g[1], 40.0)], [Stand::Next, Stand::Later]);
    }
    #[test]
    fn where_the_arrow_points() {
        let mut s = Session::new(vec![ringed("s1", 12.0)], 0.0);
        assert_eq!(s.waypoint([-50.0, 0.0], &|_| Some("Main Street (MD 1)".into())), Some(([0.0, 0.0], "Test stage starts at the ring on Main Street (MD 1)".into())));
        at(&mut s, 0.0);
        assert_eq!(s.waypoint([0.0; 2], &|_| None).unwrap().1, "Test stage: cross the start line");
        along(&mut s, 20.0, 120.0);
        assert_eq!(s.waypoint([0.0; 2], &|_| None), Some(([200.0, 0.0], "cp1 — Test stage".into())));
    }
}
