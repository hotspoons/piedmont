//! Those who go by: the nearest few cars of the traffic, each with a voice of its own for as long as it stays one of
//! them (`game/audio/passing.ts`), and feet, the player's and other people's (`feet.ts`).
use crate::{bank::Own, gears::{Drivetrain, Gears}, ride::{smooth, Ground}, sfx::{At, Hand, Loops, Play, Rank, Sfx}};

/// so many cars are heard, and the rest are the hum of the town
const HEARD: usize = 6;
pub const REACH: f64 = 110.0;
/// a car of the traffic: which one, where, how heavy and how fast
#[derive(Clone, Copy, Debug)]
pub struct Passer { pub who: usize, pub at: At, pub kg: f64, pub speed: f64 }
/// what turns under a bonnet, by weight: its recordings and the rpm each was made at, slowest first
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Motor { Bike, Car, Truck }
pub fn motor(kg: f64) -> Motor { if kg < 400.0 { Motor::Bike } else if kg > 5000.0 { Motor::Truck } else { Motor::Car } }
impl Motor {
    pub fn rows(self) -> [(&'static str, f64); 3] { match self { Motor::Car => [("engine.car.0.loop", 900.0), ("engine.car.1.loop", 1700.0), ("engine.car.2.loop", 3100.0)], Motor::Truck => [("engine.truck.0.loop", 700.0), ("engine.truck.1.loop", 1200.0), ("engine.truck.2.loop", 2100.0)], Motor::Bike => [("engine.bike.0.loop", 1800.0), ("engine.bike.1.loop", 4000.0), ("engine.bike.2.loop", 7500.0)] } }
    /// of people who drive to work: they change up long before the redline
    fn gears(self) -> Gears {
        let g = |r: &[f64], last, radius, idle, redline, up, down, shift| Gears { ratios: r.to_vec(), last, radius, idle, redline, up, down, shift };
        match self { Motor::Car => g(&[3.6, 2.1, 1.4, 1.03, 0.8], 4.0, 0.32, 800.0, 6000.0, 2900.0, 1300.0, 0.4), Motor::Truck => g(&[7.2, 4.2, 2.6, 1.7, 1.0, 0.78], 4.3, 0.5, 700.0, 2500.0, 2050.0, 950.0, 0.7), Motor::Bike => g(&[2.8, 2.0, 1.55, 1.25, 1.05, 0.9], 6.4, 0.31, 1500.0, 11_000.0, 7000.0, 3000.0, 0.2) }
    }
}
/// How loud each recording is at a speed: the two about it, by where it lies between them in pitch.
pub fn shares(rows: [f64; 3], rpm: f64) -> [f64; 3] {
    if rpm <= rows[0] { return [1.0, 0.0, 0.0] }
    if rpm >= rows[2] { return [0.0, 0.0, 1.0] }
    let i = usize::from(rpm >= rows[1]);
    let t = (rpm / rows[i]).ln() / (rows[i + 1] / rows[i]).ln();
    let mut out = [0.0; 3];
    (out[i], out[i + 1]) = (1.0 - t, t);
    out
}
struct Voice { car: Option<usize>, dry: Hand, wet: Hand, level: f64, was: f64, motor: Option<(Motor, [Hand; 3])>, gears: Drivetrain, hum: f64, pull: f64, at: At }
#[derive(Default)]
pub struct Passing { held: Vec<Voice>, due: f64, horn: f64 }
impl Passing {
    /// `cars`: those near, nearest first; `me`: where the player drives, for whoever finds them in the way
    pub fn tick(&mut self, s: &mut Sfx, dt: f64, cars: Option<&[Passer]>, wet: f64, me: Option<At>) {
        let Some(cars) = cars else { for h in &mut self.held { h.car = None; for l in [h.dry, h.wet].into_iter().chain(h.motor.iter().flat_map(|m| m.1)) { s.set(l, 0.0, None, 1.0, None) } } return };
        self.due -= dt;
        if self.due <= 0.0 {
            self.due = 0.25;
            let n = cars.len().min(HEARD);
            let o = Loops { near: 7.0, linger: 6.0, ease: 0.12, inside: false, over: 1.0 };
            while self.held.len() < n { self.held.push(Voice { car: None, dry: s.round("road.asphalt.loop", None, o), wet: s.round("road.wet.loop", None, o), level: 0.0, was: 0.0, motor: None, gears: Drivetrain::new(Motor::Car.gears()), hum: 0.0, pull: 0.0, at: [0.0; 3] }) }
            // who is still among them keeps their voice; the others give theirs up
            for h in &mut self.held { if h.car.is_some_and(|c| !cars[..n].iter().any(|p| p.who == c)) { h.car = None } }
            for c in &cars[..n] {
                if self.held.iter().any(|h| h.car == Some(c.who)) { continue }
                // one that has faded: a voice does not jump from one car to another while it is heard
                let Some(h) = self.held.iter_mut().find(|h| h.car.is_none() && h.level < 0.02 && h.hum < 0.02) else { continue };
                (h.car, h.level, h.was) = (Some(c.who), 0.0, c.speed);
                let k = motor(c.kg);
                if h.motor.as_ref().is_none_or(|m| m.0 != k) {
                    for l in h.motor.iter().flat_map(|m| m.1) { s.stop(l) }
                    h.motor = Some((k, k.rows().map(|r| s.round(r.0, None, Loops { near: 5.0, linger: 6.0, ease: 0.1, inside: false, over: 1.0 }))));
                    h.gears = Drivetrain::new(k.gears());
                }
                h.gears.reset();
            }
        }
        self.horn -= dt;
        for h in &mut self.held {
            let c = h.car.and_then(|c| cars.iter().find(|p| p.who == c));
            if let Some(c) = c { h.at = c.at }
            let v = c.map_or(0.0, |c| c.speed);
            let want = smooth(v, 1.5, 26.0) * c.map_or(0.0, |c| (0.6 + c.kg / 9000.0).min(1.0));
            h.level += (want - h.level) * (dt * 7.0).min(1.0);
            let (at, w, rate) = (Some(h.at), smooth(wet, 0.15, 0.7), 0.72 + 0.5 * (v / 32.0).min(1.3));
            s.set(h.dry, h.level * (1.0 - 0.85 * w), at, rate, None);
            s.set(h.wet, h.level * w, at, rate, None);
            if let Some((k, on)) = &h.motor {
                if dt > 0.0 {
                    let gains = (v - h.was) / dt;
                    h.pull += (if gains > 0.3 { (0.4 + gains * 0.3).min(1.0) } else if v > 3.0 { 0.25 } else { 0.0 } - h.pull) * (dt * 3.0).min(1.0);
                    h.gears.update(v, h.pull, dt);
                    h.hum += (if c.is_some() { 0.45 + 0.55 * h.pull } else { 0.0 } - h.hum) * (dt * 5.0).min(1.0);
                }
                // no two are quite alike, and two alike side by side would be heard as one with a hollow in it
                let rpm = h.gears.rpm * c.map_or(1.0, |c| 0.94 + ((c.who * 5) % 13) as f64 * 0.01);
                let rows = k.rows().map(|r| r.1);
                for ((l, g), r) in on.iter().zip(shares(rows, rpm)).zip(rows) { s.set(*l, h.hum * g, at, rpm / r, None) }
            }
            let Some(c) = c.filter(|_| dt > 0.0) else { continue };
            // brakes hard for whoever drives there: one of them leans on the horn
            let slowed = (h.was - v) / dt;
            h.was = v;
            if let Some(p) = me { if self.horn <= 0.0 && slowed > 6.0 && v > 2.0 && (p[0] - c.at[0]).hypot(p[2] - c.at[2]) < 16.0 {
                self.horn = 5.0;
                s.play(if c.kg > 6000.0 { "horn.truck" } else { "horn.car" }, Play { near: 14.0, rate: 0.92 + ((c.who * 7) % 10) as f64 * 0.018, vary: 0.0, ..Play::at(c.at, 1.0) });
            } }
        }
    }
}

/* ---- feet ---- */

/// `wet` and `snow`: 0 to 1; `trees`: how many near; `sea`: m to it; `boards`: in a house, or over water
#[derive(Clone, Copy, Debug)]
pub struct Under { pub ground: Ground, pub wet: f64, pub snow: f64, pub trees: usize, pub autumn: bool, pub sea: f64, pub boards: bool }
/// what is trodden on: what lies on top first
pub fn underfoot(g: &Under) -> &'static str {
    let paved = g.ground == Ground::Asphalt;
    if g.boards { "wood" }
    // a pavement is swept and salted before a field is
    else if g.snow > if paved { 0.5 } else { 0.15 } { "snow" }
    else if paved { if g.wet > 0.45 { "wet" } else { "concrete" } }
    else if g.sea < 22.0 { "sand" }
    else if g.trees >= 2 && g.autumn { "leaves" }
    else if g.ground == Ground::Gravel { "gravel" }
    // little grows under a wood
    else if g.ground == Ground::Dirt || g.trees >= 5 { "dirt" } else { "grass" }
}
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Gait { #[default] Two, Hoof, Paw }
/// four legs with some weight on them have hooves: the horse and the deer, not the fox
pub fn gait(base: f64, kg: f64) -> Gait { if base == 0.0 { Gait::Two } else if kg > 30.0 { Gait::Hoof } else { Gait::Paw } }
pub fn step(g: Gait, on: &str) -> &'static str {
    match (g, on) { (Gait::Paw, _) => "paw", (Gait::Hoof, "concrete" | "wet" | "wood" | "gravel") => "hoof.hard", (Gait::Hoof, _) => "hoof.soft", (_, "wood") => "step.wood", (_, "snow") => "step.snow", (_, "wet") => "step.wet", (_, "sand") => "step.sand", (_, "leaves") => "step.leaves", (_, "gravel") => "step.gravel", (_, "dirt") => "step.dirt", (_, "grass") => "step.grass", _ => "step.concrete" }
}
/// How many feet came down between two moments of the round of the legs, which goes on past 1: two legs; four at a walk, one after the other; four at a gallop, together and then none.
pub fn footfalls(was: f64, now: f64, g: Gait, fast: bool) -> usize {
    let beats: &[f64] = match g { Gait::Two => &[0.25, 0.75], _ if fast => &[0.05, 0.17, 0.36, 0.48], _ => &[0.02, 0.27, 0.52, 0.77] };
    beats.iter().filter(|b| if now >= was { **b > was && **b <= now } else { **b > was || **b <= now }).count()
}
/// `up`: m/s upwards; `depth`: m of water over the feet
#[derive(Clone, Copy, Debug, Default)]
pub struct Walks { pub phase: f64, pub speed: f64, pub up: f64, pub effort: f64, pub grounded: bool, pub swims: bool, pub depth: f64, pub gait: Gait, pub at: At }
/// somebody else's feet
#[derive(Clone, Copy, Debug)]
pub struct Walker { pub who: u32, pub at: At, pub phase: f64 }
#[derive(Default)]
pub struct Feet { was: Option<Walks>, fell: f64, others: [(u32, f64, u32); 4], round: u32 }
impl Feet {
    /// `on` is asked only when a foot comes down
    pub fn tick(&mut self, s: &mut Sfx, f: Option<Walks>, own: &Own, on: &dyn Fn(At) -> &'static str) {
        let Some(f) = f else { self.was = None; return };
        if self.was.is_none() { self.fell = 0.0 }
        let was = self.was.replace(f).unwrap_or(f);
        let mut play = |slot, gain: f64, rate| s.play(slot, Play { near: 4.0, rate, rank: Some(Rank::Normal), own: own.clone(), ..Play::at(f.at, gain.min(1.0)) });
        let hard = 0.4 + 0.6 * f.effort;
        if f.swims && !was.swims && self.fell > 1.5 { play("splash", self.fell / 7.0, 1.0); }
        else if f.grounded && !was.grounded && !f.swims && self.fell > 2.0 { play(if f.depth > 0.1 { "splash" } else { "foot.land" }, 0.3 + self.fell / 9.0, 1.0); }
        let n = if f.speed > 0.15 { footfalls(was.phase, f.phase, f.gait, f.effort > 0.6) } else { 0 };
        if n > 0 && f.swims { play("swim.stroke", hard, 1.0); }
        else if n > 0 && f.grounded { play(if f.depth > 0.06 { "step.wade" } else { step(f.gait, on(f.at)) }, hard, if f.gait == Gait::Two { 1.0 } else { 1.04 - 0.08 * f.effort }); }
        self.fell = if f.grounded || f.swims { 0.0 } else { (-f.up).max(0.0) };
    }
    /// the nearest few who walk by; `phase` of theirs counts on
    pub fn passing(&mut self, s: &mut Sfx, list: &[Walker], on: &dyn Fn(At) -> &'static str) {
        self.round += 1;
        for w in list {
            let i = self.others.iter().position(|o| o.0 == w.who && o.2 > 0);
            let Some(i) = i else { if let Some(o) = self.others.iter_mut().find(|o| o.2 + 2 < self.round || o.2 == 0) { *o = (w.who, w.phase, self.round) } continue };
            let was = std::mem::replace(&mut self.others[i], (w.who, w.phase, self.round)).1;
            if w.phase != was && footfalls(was, w.phase, Gait::Two, false) > 0 { s.play(step(Gait::Two, on(w.at)), Play { near: 3.0, rank: Some(Rank::Step), ..Play::at(w.at, 0.5) }); }
        }
    }
}
