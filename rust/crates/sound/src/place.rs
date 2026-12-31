//! What a place sounds like, out of what the map, the clock, the season and the weather already say
//! (`game/audio/surroundings.ts` and `worldsounds.ts`). `Survey` looks about the ear, a few points at a time; `mix` turns
//! that and the hour and the air into how loud every loop is and how often every call comes.
use crate::{ride::smooth, sfx::{At, Hand, Loops, Play, Rank, Sfx}};

/// all about, with no place of their own
pub const AMBIENT: [&str; 14] = ["wind.trees.loop", "wind.bare.loop", "wind.open.loop", "rain.ground.loop", "rain.leaves.loop", "rain.roof.loop", "birds.day.loop", "birds.dawn.loop", "day.cicadas.loop", "night.crickets.loop", "night.frogs.loop", "city.hum.loop", "highway.far.loop", "people.murmur.loop"];
/// heard now and then, from somewhere near
pub const CALLS: [&str; 7] = ["bird.call", "bird.crow", "bird.gull", "bird.owl", "dog.far", "construction", "train.horn"];
/// from how far and how high up each comes, m; and how many m it is at full loudness within
const FROM: [[f64; 4]; 7] = [[8.0, 45.0, 6.0, 9.0], [30.0, 120.0, 14.0, 30.0], [25.0, 110.0, 18.0, 30.0], [30.0, 110.0, 9.0, 28.0], [90.0, 260.0, 1.0, 90.0], [70.0, 200.0, 8.0, 70.0], [900.0, 2500.0, 5.0, 1200.0]];
/// water, each kind from the nearest of it: how near it is at full loudness, and how loud
pub const WATERS: [(&str, f64, f64); 5] = [("stream.loop", 5.0, 0.8), ("rapids.loop", 14.0, 1.0), ("river.loop", 12.0, 0.6), ("shore.loop", 7.0, 0.7), ("surf.loop", 30.0, 1.0)];

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Season { Winter, Spring, #[default] Summer, Autumn }
/// the season of a day of the year, turned round south of the equator
pub fn season(day: f64, south: bool) -> Season { let d = (day + if south { 182.0 } else { 0.0 }) % 365.0; if !(60.0..335.0).contains(&d) { Season::Winter } else if d < 152.0 { Season::Spring } else if d < 244.0 { Season::Summer } else { Season::Autumn } }

/// `sun`: degrees up; `leaf`: the share of the leaves that is on the trees; `up`: m the ear is over the ground; `inside`: 1 in a car with its windows shut; `trees`, `built`, `tall`: 0 to 1; the rest m to the nearest of it, and how many people there are
#[derive(Clone, Copy, Debug)]
pub struct Facts { pub hour: f64, pub sun: f64, pub season: Season, pub temperature: f64, pub wind: f64, pub rain: f64, pub leaf: f64, pub up: f64, pub inside: f64, pub trees: f64, pub built: f64, pub tall: f64, pub highway: f64, pub pond: f64, pub sea: f64, pub people: f64, pub rails: bool }
impl Default for Facts { fn default() -> Self { Facts { hour: 12.0, sun: 40.0, season: Season::Summer, temperature: 18.0, wind: 2.0, rain: 0.0, leaf: 1.0, up: 2.0, inside: 0.0, trees: 0.0, built: 0.0, tall: 0.0, highway: f64::INFINITY, pond: f64::INFINITY, sea: f64::INFINITY, people: 0.0, rails: false } } }
/// how loud each of `AMBIENT` is, where between its lightest and heaviest take, and how often a minute each of `CALLS` comes
#[derive(Clone, Copy, Debug, Default)]
pub struct Mix { pub level: [f64; 14], pub strength: [f64; 14], pub rate: [f64; 7] }
/// how much of the day's traffic and noise is about at an hour
fn bustle(hour: f64) -> f64 { 0.18 + 0.82 * smooth(hour, 4.5, 8.0) * (1.0 - 0.75 * smooth(hour, 19.0, 24.0)) }
pub fn mix(f: &Facts) -> Mix {
    use Season::*;
    let Mix { level: mut l, strength: mut s, rate: mut r } = Mix::default();
    // what lives and works on the ground is left below; the wind is not
    let near = 1.0 - smooth(f.up, 25.0, 160.0);
    let wind = ((f.wind - 0.8) / 17.0).clamp(0.0, 1.0);
    let blow = wind.sqrt();
    let quiet = 1.0 - 0.8 * smooth(f.rain, 0.5, 6.0);
    let still = 1.0 - 0.6 * smooth(f.wind, 5.0, 14.0);
    let (day, night) = (smooth(f.sun, -4.0, 6.0), 1.0 - smooth(f.sun, -9.0, -1.0));
    let (wood, open) = (f.trees * near, 1.0 - 0.75 * f.trees * near);
    let warm = match f.season { Summer => 1.0, Winter => 0.0, _ => 0.6 };
    l[0] = blow * wood * f.leaf.sqrt();
    l[1] = blow * wood * (1.0 - f.leaf).sqrt();
    l[2] = blow * open * (0.55 + 0.45 * smooth(f.up, 10.0, 200.0)) * (1.0 - 0.5 * f.built * near);
    s[..3].fill(wind);
    let rain = (f.rain / 14.0).clamp(0.0, 1.0);
    let wet = if f.rain > 0.05 { 0.3 + 0.7 * rain.sqrt() } else { 0.0 };
    l[3] = wet * near * (1.0 - 0.45 * f.trees * f.leaf);
    (s[3], s[5]) = (rain.sqrt(), rain.sqrt());
    l[4] = wet * wood * f.leaf * 0.9;
    l[5] = wet * f.inside;
    // birds want light, some warmth, somewhere to sit, and neither a downpour nor a gale
    let birds = match f.season { Winter => 0.25, Spring => 1.0, Summer => 0.7, Autumn => 0.4 } * smooth(f.temperature, -4.0, 10.0) * quiet * still * near * (0.25 + 0.75 * f.trees) * (1.0 - 0.65 * f.built * f.tall);
    // a chorus at sunrise, in the half of the year they sing
    let dawn = if f.hour < 11.0 { smooth(f.sun, -7.0, -1.0) * (1.0 - smooth(f.sun, 4.0, 14.0)) } else { 0.0 };
    l[7] = birds * dawn * match f.season { Spring => 1.0, Summer => 0.7, _ => 0.0 };
    l[6] = birds * day * (1.0 - l[7]);
    l[8] = warm * smooth(f.temperature, 23.0, 29.0) * day * quiet * still * near * f.trees * 0.8;
    let green = 1.0 - 0.8 * f.built;
    l[9] = warm * smooth(f.temperature, 9.0, 17.0) * night * quiet * still * near * green;
    l[10] = match f.season { Spring => 1.0, Summer => 0.8, _ => 0.0 } * smooth(f.temperature, 7.0, 14.0) * night * still * near * green * (1.0 - smooth(f.pond, 30.0, 220.0));
    let busy = bustle(f.hour);
    l[11] = f.built.sqrt() * (0.45 + 0.55 * f.tall) * busy * (1.0 - 0.7 * smooth(f.up, 120.0, 700.0));
    // near by, the road's own cars are heard instead of the hum of it
    l[12] = if f.highway.is_finite() { smooth(f.highway, 20.0, 120.0) * (1.0 - smooth(f.highway, 150.0, 1500.0)) * (0.35 + 0.65 * busy) * (1.0 - 0.5 * f.built) * (1.0 - smooth(f.up, 200.0, 900.0)) } else { 0.0 };
    l[13] = smooth(f.people, 4.0, 26.0) * near * quiet;
    let calm = near * quiet * still;
    r[0] = birds * day * 7.0 + birds * dawn * 6.0;
    r[1] = calm * day * (0.25 + 0.4 * f.trees) * if matches!(f.season, Autumn | Winter) { 1.3 } else { 0.6 };
    r[2] = near * day * quiet * (1.0 - smooth(f.sea, 60.0, 700.0)) * 5.0;
    r[3] = calm * night * f.trees * (1.0 - f.built) * 0.8;
    r[4] = calm * smooth(f.built, 0.03, 0.15) * (1.0 - 0.7 * f.tall) * (0.25 + 0.5 * (1.0 - (f.hour - 18.0).abs() / 18.0));
    // a town is always building something, in working hours
    r[5] = near * smooth(f.built * f.tall, 0.12, 0.4) * smooth(f.hour, 7.0, 8.0) * (1.0 - smooth(f.hour, 17.0, 18.0)) * 1.2;
    r[6] = if f.rails { 0.12 } else { 0.0 };
    Mix { level: l, strength: s, rate: r }
}

/// water at a place: its top, how deep, the way it runs if it does, and how high the waves are
#[derive(Clone, Copy, Debug)]
pub struct Water { pub y: f64, pub depth: f64, pub flow: Option<[f64; 2]>, pub waves: f64 }
/// what the survey asks of the world: x east and z south
pub trait Land {
    fn ground(&self, x: f64, z: f64) -> Option<f64>;
    fn water(&self, x: f64, z: f64) -> Option<Water>;
    /// how tall the house is that stands there
    fn house(&self, x: f64, z: f64) -> Option<f64>;
    /// 0 to 1: how much of the ground round there is under trees
    fn woods(&self, x: f64, z: f64) -> f64;
}
#[derive(Clone, Copy, Debug)]
pub struct Heard { pub at: At, /** m from the ear; infinite: none */ pub d: f64 }
const NONE: Heard = Heard { at: [0.0; 3], d: f64::INFINITY };
/// What runs is a brook, a river or, where it falls a metre in thirty, rapids; what stands is a shore, or the sea's.
fn kind(land: &dyn Land, x: f64, z: f64, w: &Water) -> usize {
    let Some(f) = w.flow else { return if w.waves > 0.5 { 4 } else { 3 } };
    let at = |k: f64| land.water(x + f[0] * k, z + f[1] * k).filter(|w| w.flow.is_some()).map(|w| w.y);
    if let (Some(a), Some(b)) = (at(-7.0), at(7.0)) { if (a - b).abs() > 14.0 / 30.0 { return 1 } }
    if w.depth > 0.75 { 2 } else { 0 }
}
/// The points looked at: a sunflower's, thick near the ear and thin far off. Each round is turned against the last.
const POINTS: usize = 96;
const REACH: f64 = 170.0;
const TURN: f64 = 2.399963;
fn point(i: usize) -> [f64; 2] { let (r, a) = (REACH * ((i as f64 + 0.5) / POINTS as f64).powf(1.1), i as f64 * TURN); [r * a.cos(), r * a.sin()] }
pub struct Survey { pub trees: f64, pub built: f64, pub tall: f64, pub water: [Heard; 5], /** a roof of some size near by, for what hums on it */ pub roof: Heard, pub rounds: u32, i: usize, turn: f64, n: u32, woods: f64, houses: f64, height: f64, top: Heard }
impl Default for Survey { fn default() -> Self { Survey { trees: 0.0, built: 0.0, tall: 0.0, water: [NONE; 5], roof: NONE, rounds: 0, i: 0, turn: 0.0, n: 0, woods: 0.0, houses: 0.0, height: 0.0, top: NONE } } }
impl Survey {
    pub fn look(&mut self, land: &dyn Land, x: f64, z: f64, n: usize) {
        self.keep(land, x, z);
        for _ in 0..n {
            let ([a, b], (sn, cs)) = (point(self.i), self.turn.sin_cos());
            let (px, pz, d) = (x + a * cs - b * sn, z + a * sn + b * cs, a.hypot(b));
            if let Some(h) = land.house(px, pz) {
                self.houses += 1.0;
                self.height += h.min(60.0);
                if h > 5.0 && d < self.top.d { self.top = Heard { at: [px, land.ground(px, pz).unwrap_or(0.0) + h, pz], d } }
            } else if let Some(w) = land.water(px, pz) { self.wet(land, px, pz, &w, d) } else if self.i % 12 == 5 { self.woods += land.woods(px, pz).min(1.0) }
            self.i += 1;
            if self.i == POINTS { self.close() }
        }
    }
    fn wet(&mut self, land: &dyn Land, x: f64, z: f64, w: &Water, d: f64) { let q = &mut self.water[kind(land, x, z, w)]; if d < q.d { *q = Heard { at: [x, w.y, z], d } } }
    /// Water once found stays found while it is in reach; and a try is made a little nearer than it, which walks in to the bank.
    fn keep(&mut self, land: &dyn Land, x: f64, z: f64) {
        for i in 0..self.water.len() {
            let q = &mut self.water[i];
            if q.d.is_infinite() { continue }
            q.d = (q.at[0] - x).hypot(q.at[2] - z);
            if q.d > REACH * 1.15 { q.d = f64::INFINITY; continue }
            self.n = (self.n + 1) % 1024;
            let (a, r) = (f64::from(self.n) * TURN, (1.0 + q.d * 0.25).min(12.0));
            let (px, pz, was) = (q.at[0] + a.cos() * r, q.at[2] + a.sin() * r, q.d);
            let d = (px - x).hypot(pz - z);
            if d < was { if let Some(w) = land.water(px, pz) { self.wet(land, px, pz, &w, d) } }
        }
    }
    /// a round is done: ease to what it found, at once the first time
    fn close(&mut self) {
        let k = if self.rounds > 0 { 0.5 } else { 1.0 };
        self.rounds += 1;
        let points = POINTS as f64;
        self.trees += ((self.woods / (points / 12.0) * 1.4).min(1.0) - self.trees) * k;
        self.built += ((self.houses / points * 3.0).min(1.0) - self.built) * k;
        self.tall += ((if self.houses > 0.0 { self.height / self.houses } else { 0.0 } / 25.0).min(1.0) - self.tall) * k;
        self.roof = std::mem::replace(&mut self.top, NONE);
        (self.i, self.woods, self.houses, self.height) = (0, 0.0, 0.0, 0.0);
        self.turn = f64::from(self.rounds) * 1.7;
    }
}

/// the world round the player, heard: ten times a second, and the loops ease from one loudness to the next by themselves
pub struct Place { pub survey: Survey, pub facts: Facts, all: Option<[Hand; 14]>, waters: Option<[Hand; 5]>, roof: Option<Hand>, wait: [f64; 7], last: [f64; 2], due: f64 }
impl Default for Place { fn default() -> Self { Place { survey: Survey::default(), facts: Facts::default(), all: None, waters: None, roof: None, wait: [1.0; 7], last: [f64::INFINITY; 2], due: 0.0 } } }
const EVERY: f64 = 0.1;
/// Times as loud as the web game has rain on the roof: there an engine that idles drowns it. (At 2.5 a downpour was 9 dB over the
/// car being driven hard, and louder than a jet with its burner lit.)
const ROOF: f64 = 1.5;
impl Place {
    /// is it time? The facts need not be looked up more often than they are used
    pub fn due(&mut self, dt: f64) -> bool { self.due -= dt; self.due <= 0.0 }
    pub fn tick(&mut self, s: &mut Sfx, land: Option<&dyn Land>, ear: At) {
        self.due = EVERY;
        let all = *self.all.get_or_insert_with(|| AMBIENT.map(|a| s.round(a, None, Loops { ease: 0.9, linger: 8.0, inside: a == "rain.roof.loop", over: if a == "rain.roof.loop" { ROOF } else { 1.0 }, ..Default::default() })));
        let waters = *self.waters.get_or_insert_with(|| WATERS.map(|w| s.round(w.0, None, Loops { near: w.1, ease: 0.7, linger: 8.0, ..Default::default() })));
        let Some(land) = land else { for h in all.into_iter().chain(waters).chain(self.roof) { s.set(h, 0.0, None, 1.0, None) } return };
        // set down somewhere else: what was found is of another place
        if (ear[0] - self.last[0]).hypot(ear[2] - self.last[1]) > 250.0 { self.survey = Survey::default() }
        self.last = [ear[0], ear[2]];
        let q = &mut self.survey;
        q.look(land, ear[0], ear[2], if q.rounds > 0 { 8 } else { 48 });
        let f = &mut self.facts;
        (f.trees, f.built, f.tall) = (q.trees, q.built, q.tall);
        f.pond = q.water[0].d.min(q.water[2].d).min(q.water[3].d);
        f.sea = q.water[4].d;
        let mut m = mix(f);
        // (what falls on the ground and the leaves is heard through a car's doors: with all of it a downpour was louder than a jet)
        for l in &mut m.level[3..=4] { *l *= 1.0 - 0.6 * f.inside }
        for (i, h) in all.into_iter().enumerate() { s.set(h, m.level[i], None, 1.0, Some(m.strength[i])) }
        for (i, h) in waters.into_iter().enumerate() { let w = q.water[i]; s.set(h, if w.d.is_finite() { WATERS[i].2 } else { 0.0 }, w.d.is_finite().then_some(w.at), 1.0, None) }
        let hums = q.roof.d < 60.0;
        if hums || self.roof.is_some() {
            let h = *self.roof.get_or_insert_with(|| s.round("hvac.loop", None, Loops { near: 5.0, ease: 0.9, ..Default::default() }));
            s.set(h, if !hums { 0.0 } else if f.temperature > 21.0 || f.temperature < 6.0 { 0.8 } else { 0.4 }, hums.then_some(q.roof.at), 1.0, None)
        }
        for i in 0..CALLS.len() {
            if m.rate[i] <= 0.0 { continue }
            self.wait[i] -= m.rate[i] / 60.0 * EVERY;
            if self.wait[i] > 0.0 { continue }
            // as things that happen by themselves do: mostly soon after each other, now and then a long gap
            self.wait[i] = (-(1.0 - s.chance() * 0.999).ln()).min(4.0);
            let [near, far, up, full] = FROM[i];
            let (a, d) = (s.chance() * std::f64::consts::TAU, near + (far - near) * s.chance());
            let (x, z) = (ear[0] + a.cos() * d, ear[2] + a.sin() * d);
            let p = Play { near: full, rank: Some(Rank::Ambient), ..Play::at([x, land.ground(x, z).unwrap_or(ear[1]) + up, z], 0.55 + 0.45 * s.chance()) };
            s.play(CALLS[i], p);
        }
    }
}
