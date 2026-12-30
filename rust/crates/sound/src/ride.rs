//! What one is in, against the road, the air and the water: `game/audio/tyres.ts`, `carsounds.ts` and `ride.ts`. The
//! mixes are plain sums over facts; `Car` and `Ride` hold the loops and say what happens once.
use crate::{bank::Own, sfx::{At, Hand, Loops, Play, Sfx}};
use piedmont_engine::modes::row::{Flight, Motion};

pub fn smooth(v: f64, lo: f64, hi: f64) -> f64 { let t = ((v - lo) / (hi - lo)).clamp(0.0, 1.0); t * t * (3.0 - 2.0 * t) }
fn unit(v: f64) -> f64 { if v > 0.0 { v.min(1.0) } else { 0.0 } }

/// what is under a wheel
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Ground { #[default] Asphalt, Gravel, Grass, Dirt }

/* ---- the tyres, when they let go ---- */

pub const TYRES: [&str; 9] = ["tire.squeal.loop", "tire.howl.loop", "tire.lock.loop", "tire.spin.loop", "tire.truck.loop", "tire.wet.loop", "tire.gravel.loop", "tire.grass.loop", "tire.dirt.loop"];
/// slip the squeal starts at and is heaviest at, and m/s under which there is none (`tuning.ts`)
const KNOBS: [f64; 3] = [0.12, 0.85, 2.5];
/// `slip`: how far past what the tyres hold the corner asks; `spin`: the share of the engine's push they refused; `lock`: how far the wheels are stopped; `held`: s the slide has gone on
#[derive(Clone, Copy, Debug, Default)]
pub struct Tyres { pub speed: f64, pub slide: f64, pub slip: f64, pub spin: f64, pub lock: f64, pub down: f64, pub ground: Ground, pub wet: f64, pub tonnes: f64, pub held: f64 }
/// how loud each of `TYRES` is, how hard they are worked altogether, and the speed they are played at
pub fn tyres(f: &Tyres) -> ([f64; 9], f64, f64) {
    let mut g = [0.0; 9];
    let [on, full, min] = KNOBS;
    let (v, across) = (f.speed.abs(), f.slide.abs());
    let going = v.hypot(across);
    let side = unit((f.slip - on) / (full - on)).max(smooth(across, 0.8, 7.0)) * smooth(going, min * 0.6, min * 2.0);
    let lock = unit(f.lock) * smooth(going, min * 0.6, min * 2.4);
    // wheels spin at a standstill too: that is what a burnout is
    let spin = smooth(f.spin, 0.12, 0.7);
    let much = side.max(lock).max(spin) * unit(f.down);
    // harder and faster it rises, under a load it falls
    let rate = 0.92 + 0.07 * much + 0.07 * unit(going / 40.0) - 0.1 * smooth(f.tonnes, 2.0, 12.0);
    if much < 0.01 { return (g, 0.0, rate) }
    if f.ground != Ground::Asphalt {
        g[match f.ground { Ground::Gravel => 6, Ground::Grass => 7, _ => 8 }] = much * (0.45 + 0.55 * unit(going.max(spin * 14.0) / 18.0));
        return (g, much, rate)
    }
    // the shares' squares add up to what there is
    let sum = (side * side + lock * lock + spin * spin).sqrt();
    let sum = if sum == 0.0 { 1.0 } else { sum };
    let wet = smooth(f.wet, 0.15, 0.7);
    let heavy = smooth(f.tonnes, 3.0, 9.0);
    let light = (1.0 - heavy).sqrt();
    let howl = smooth(f.held, 0.7, 2.2) * smooth(across, 3.0, 8.0) * smooth(going, 9.0, 18.0);
    let a = much * (1.0 - wet * 0.92).sqrt();
    g[0] = a * light * (side / sum) * (1.0 - howl).sqrt();
    g[1] = a * light * (side / sum) * howl.sqrt();
    g[2] = a * light * (lock / sum);
    g[3] = a * (0.55 + 0.45 * light) * (spin / sum);
    g[4] = a * heavy.sqrt() * side.max(lock) / sum;
    g[5] = much * wet.sqrt() * (0.4 + 0.6 * unit(going / 20.0));
    (g, much, rate)
}
/// How far the wheels are locked, out of what the pedals ask: the physics has no wheel that can stop.
pub fn lock_of(brake: f64, handbrake: bool, speed: f64) -> f64 {
    if speed.abs() < 1.5 { return 0.0 }
    (if handbrake { 0.75f64 } else { 0.0 }).max(if speed > 0.0 { unit((brake - 0.82) / 0.18) * 0.8 } else { 0.0 })
}
/// The one-shots over the loops: a chirp where the tyres let go for a moment, a skid where it is all at once and a long way.
#[derive(Clone, Copy, Debug)]
pub struct Slips { was: f64, chirped: f64, skidded: f64 }
impl Default for Slips { fn default() -> Self { Slips { was: 0.0, chirped: 9.0, skidded: 9.0 } } }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Slip { Chirp, Skid }
impl Slips {
    pub fn tick(&mut self, dt: f64, much: f64, paved: bool, landed: bool) -> Option<Slip> {
        self.chirped += dt; self.skidded += dt;
        let was = self.was;
        // it falls back slowly, so that a squeal that flutters is one squeal
        self.was = if much > was { much } else { was + (much - was) * (dt * 5.0).min(1.0) };
        if !paved { return None }
        if much > 0.6 && was < 0.25 && self.skidded > 2.0 { self.skidded = 0.0; self.chirped = 0.0; return Some(Slip::Skid) }
        if (landed || much > 0.28 && was < 0.1) && self.chirped > 0.7 { self.chirped = 0.0; return Some(Slip::Chirp) }
        None
    }
}

/* ---- the rest ---- */

pub const RIDES: [&str; 14] = ["road.asphalt.loop", "road.wet.loop", "road.gravel.loop", "road.grass.loop", "road.dirt.loop", "wind.car.loop", "scrape.loop", "bike.coast.loop", "skate.roll.loop", "heli.rotor.loop", "drone.rotor.loop", "hover.loop", "air.rush.loop", "boat.wake.loop"];
/// by how it goes, and never by its name
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Kind { Car, Pedal, Board, Rotor, Drone, Saucer, Wing, Flap, Boat, Paddle, #[default] Body }
pub fn kind_of(m: &Motion, mass: f64) -> Kind {
    match m {
        Motion::Car => Kind::Car,
        // an engine weighs more than a rider: what is lighter than the two of them is pedalled or pushed
        Motion::Wheels(w) => if mass > 150.0 { Kind::Car } else if w.wheel < 0.15 { Kind::Board } else { Kind::Pedal },
        Motion::Air(a) => match a.craft.flight { Flight::Rotor => Kind::Rotor, Flight::Omni => Kind::Drone, Flight::Ufo => Kind::Saucer, Flight::Wing => Kind::Wing, Flight::Flap => Kind::Flap },
        Motion::Boat(b) => if b.strokes > 0.0 { Kind::Paddle } else { Kind::Boat },
        _ => Kind::Body,
    }
}
/// `air`: m/s through it, all told; `scrape`: of a wall, going on; `phase`: the beats, in turns; `climb`: m/s upwards
#[derive(Clone, Copy, Debug, Default)]
pub struct Facts { pub kind: Kind, pub speed: f64, pub air: f64, pub down: f64, pub ground: Ground, pub wet: f64, pub tonnes: f64, pub effort: f64, pub brake: f64, pub scrape: f64, pub phase: f64, pub parked: bool, pub climb: f64, pub at: At, /** heard from a seat with a roof or a canopy over it */ pub cabin: bool }
/// How much of the wind round an aircraft comes into its cabin. It has its place in the middle of it, so without this it is loudest there.
const RUSH: f64 = 0.25;
/// how loud each of `RIDES` is, and how fast
pub fn mix(f: &Facts) -> ([f64; 14], [f64; 14]) {
    use Kind::*;
    let (mut g, mut r, v) = ([0.0; 14], [1.0; 14], f.speed.abs());
    match f.kind {
        Car | Pedal => {
            let legs = f.kind == Pedal;
            // a bicycle's tyre is a tenth of a car's, and so is its noise
            let size = if legs { 0.28 } else { (0.75 + f.tonnes * 0.06).min(1.0) };
            let roll = smooth(v, 1.5, if legs { 12.0 } else { 32.0 }) * f.down * size;
            let paved = f.ground == Ground::Asphalt;
            let wet = if paved { smooth(f.wet, 0.15, 0.7) } else { 0.0 };
            // loose ground is loud from the first metre
            let loose = smooth(v, 0.4, 14.0).sqrt() * f.down * size;
            g[0] = if paved { roll * (1.0 - 0.8 * wet) } else { 0.0 };
            g[1] = roll * wet;
            match f.ground { Ground::Gravel => g[2] = loose, Ground::Grass => g[3] = loose * 0.8, Ground::Dirt => g[4] = loose * 0.9, Ground::Asphalt => {} }
            (r[0], r[1]) = (0.72 + 0.5 * (v / 32.0).min(1.3), 0.72 + 0.5 * (v / 32.0).min(1.3));
            for k in 2..5 { r[k] = 0.8 + 0.4 * (v / 20.0).min(1.0) }
            g[5] = if legs { smooth(f.air, 5.0, 20.0) * 0.45 } else { smooth(f.air, 14.0, 62.0).powf(1.4) };
            r[5] = 0.8 + 0.35 * (f.air / 50.0).min(1.3);
            // legs still, wheels turning: the ratchet
            if legs { g[7] = if f.effort < 0.05 { smooth(v, 0.8, 4.0) * 0.7 } else { 0.0 }; r[7] = 0.55 + 0.6 * (v / 9.0).min(1.4) }
            g[6] = f.scrape * smooth(v, 0.6, 9.0);
            r[6] = 0.8 + 0.3 * (v / 20.0).min(1.0);
        }
        Board => {
            // small hard wheels do not roll on grass
            g[8] = smooth(v, 0.3, 7.0) * f.down * if f.ground == Ground::Asphalt { 1.0 } else { 0.35 };
            r[8] = 0.75 + 0.45 * (v / 8.0).min(1.3);
            g[5] = smooth(f.air, 5.0, 20.0) * 0.45;
        }
        Rotor | Drone | Saucer => {
            let i = match f.kind { Rotor => 9, Drone => 10, _ => 11 };
            g[i] = (if f.parked { 0.35 } else { 1.0 }) * (0.6 + 0.4 * f.effort);
            r[i] = match f.kind { Rotor => if f.parked { 0.7 } else { 0.97 + 0.06 * f.effort }, Drone => 0.85 + 0.35 * f.effort, _ => 0.85 + 0.3 * (f.air / 60.0).min(1.0) };
            g[12] = smooth(f.air, 12.0, 60.0) * 0.7 * if f.cabin { RUSH } else { 1.0 };
        }
        Wing | Flap => {
            let wing = f.kind == Wing;
            g[12] = if wing { smooth(f.air, 15.0, 90.0) * if f.cabin { RUSH } else { 1.0 } } else { smooth(f.air, 4.0, 24.0) * 0.9 };
            r[12] = 0.75 + 0.4 * (f.air / if wing { 80.0 } else { 22.0 }).min(1.4);
            if wing && f.down > 0.0 { if f.ground == Ground::Asphalt { g[0] = smooth(v, 1.5, 32.0) } else { g[3] = smooth(v, 1.0, 20.0) } }
        }
        Boat | Paddle => {
            let boat = f.kind == Boat;
            g[13] = f.down * smooth(v, 0.4, if boat { 14.0 } else { 5.0 }).sqrt() * if boat { 1.0 } else { 0.45 };
            r[13] = 0.8 + 0.4 * (v / 20.0).min(1.0);
            g[5] = smooth(f.air, 8.0, 34.0) * 0.7;
        }
        Body => g[12] = if f.down > 0.0 { 0.0 } else { smooth(-f.climb, 6.0, 35.0) },
    }
    (g, r)
}

/// The springs, the brakes and the beats, out of one picture after another: the slot, how loud and how high.
#[derive(Clone, Copy, Debug)]
pub struct Bumps { climb: f64, aloft: f64, quiet: f64, fast: bool, braked: bool, beep: f64, beat: f64 }
impl Default for Bumps { fn default() -> Self { Bumps { climb: f64::NAN, aloft: 0.0, quiet: 0.0, fast: false, braked: false, beep: 0.0, beat: f64::NAN } } }
impl Bumps {
    pub fn tick(&mut self, dt: f64, f: &Facts, rnd: &mut dyn FnMut() -> f64) -> Option<(&'static str, f64, f64)> {
        use Kind::*;
        let (v, was, up) = (f.speed.abs(), self.climb, self.aloft);
        self.climb = f.climb;
        self.quiet -= dt;
        self.aloft = if f.down > 0.0 { 0.0 } else { self.aloft + dt };
        if dt <= 0.0 { return None }
        let say = |s, g: f64, r| Some((s, g.min(1.0), r));
        match f.kind {
            Car | Pedal | Board => {
                let (car, heavy) = (f.kind == Car, if f.tonnes > 3.4 { 0.8 } else { 1.0 });
                if f.down > 0.0 && up > 0.3 { self.quiet = 0.3; return if car { say("car.land", 0.35 + up * 0.5, heavy) } else { say("bump.light", 0.4 + up * 0.5, 1.3) } }
                let jolt = (f.climb - was).abs();
                if f.down > 0.4 && up == 0.0 && v > 2.0 && self.quiet <= 0.0 && jolt > 0.3 + 9.0 * dt && jolt < 14.0 {
                    self.quiet = 0.13;
                    return if jolt > 1.5 && car { say("bump.heavy", 0.3 + jolt * 0.18, heavy) } else { say("bump.light", 0.12 + jolt * 0.4, if car { heavy } else { 1.4 }) }
                }
                // the last of a stop
                if v > 7.0 { self.fast = true }
                if f.brake > 0.2 { self.braked = true }
                if self.fast && v < 1.6 && f.brake > 0.2 {
                    self.fast = false;
                    if car && f.tonnes <= 6.0 && rnd() < 0.3 { return say("brake.squeak", 0.35 + 0.3 * rnd(), 0.92 + 0.16 * rnd()) }
                    if f.kind == Pedal && rnd() < 0.5 { return say("brake.squeak", 0.3, 1.35) }
                }
                if f.tonnes > 6.0 && self.braked && f.brake < 0.05 { self.braked = false; if v < 6.0 { return say("brake.air", 0.7, 1.0) } }
                // what is too big to see behind says that it is going back
                if f.tonnes > 3.4 && f.speed < -0.4 { self.beep -= dt; if self.beep <= 0.0 { self.beep = 1.0; return say("reverse.beep", 0.6, 1.0) } } else { self.beep = 0.0 }
                None
            }
            Flap => {
                let beat = f.phase < self.beat && f.effort > 0.12 && !f.parked;
                self.beat = f.phase;
                // the bigger it is the lower it beats
                if beat { say("wing.flap", 0.3 + 0.6 * f.effort, if f.tonnes < 0.01 { 1.5 } else { 0.9 }) } else { None }
            }
            Boat | Paddle => {
                let slam = f.climb - was;
                if f.down > 0.0 && self.quiet <= 0.0 && v > 3.0 && (slam > 0.8 || up > 0.12) { self.quiet = 0.28; return say("boat.slap", 0.2 + (slam * 0.22).max(up), if f.tonnes > 1.0 { 0.9 } else { 1.1 }) }
                // a hard turn throws a sheet of it
                if f.kind == Boat && f.scrape > 0.5 && self.quiet <= 0.0 && v > 8.0 { self.quiet = 1.1; return say("boat.spray", 0.3 + 0.4 * f.scrape, 1.0) }
                None
            }
            _ => None,
        }
    }
}

/// a set of loops that begin when they are first heard
struct Set<const N: usize> { slots: [&'static str; N], on: [Option<Hand>; N], own: Own, o: Loops }
impl<const N: usize> Set<N> {
    fn new(slots: [&'static str; N], o: Loops) -> Self { Set { slots, on: [None; N], own: None, o } }
    fn is(&mut self, s: &mut Sfx, own: &Own) { if self.own.as_ref().map(std::sync::Arc::as_ptr) != own.as_ref().map(std::sync::Arc::as_ptr) { self.drop(s); self.own = own.clone() } }
    fn drop(&mut self, s: &mut Sfx) { for h in &mut self.on { if let Some(h) = h.take() { s.stop(h) } } }
    fn set(&mut self, s: &mut Sfx, i: usize, g: f64, at: At, rate: f64, mix: Option<f64>) { if g > 0.0 || self.on[i].is_some() { let h = *self.on[i].get_or_insert_with(|| s.round(self.slots[i], self.own.clone(), self.o)); s.set(h, g, Some(at), rate, mix) } }
    fn hush(&mut self, s: &mut Sfx) { for h in self.on.iter().flatten() { s.set(*h, 0.0, None, 1.0, None) } }
}

/// the player's car against the road
pub struct Car { loops: Set<9>, slips: Slips, held: f64 }
impl Default for Car { fn default() -> Self { Car { loops: Set::new(TYRES, Loops { linger: 1.5, ..Default::default() }), slips: Slips::default(), held: 0.0 } } }
impl Car {
    /// none: nobody drives
    pub fn tick(&mut self, s: &mut Sfx, dt: f64, f: Option<(Tyres, At, bool, bool)>, own: &Own) {
        let Some((mut f, at, landed, bike)) = f else { self.loops.hush(s); self.slips.tick(dt, 0.0, false, false); return };
        self.loops.is(s, own);
        self.held = if f.slide.abs() > 2.5 && f.down > 0.0 { self.held + dt } else { (self.held - dt * 3.0).max(0.0) };
        f.held = self.held;
        let (g, much, rate) = tyres(&f);
        // the squeal's loudness is what share of it is a squeal, and its take how hard the tyres are worked
        for (i, g) in g.into_iter().enumerate() { self.loops.set(s, i, g, at, rate, (i == 0).then_some(much)) }
        let p = |gain| Play { rate, own: own.clone(), ..Play::at(at, gain) };
        match self.slips.tick(dt, much, f.ground == Ground::Asphalt && f.wet < 0.5, landed) {
            Some(Slip::Skid) => { s.play("tire.skid", p(0.6 + 0.4 * much)); }
            Some(Slip::Chirp) => { s.play(if bike { "tire.chirp.moto" } else { "tire.chirp" }, p(if landed { 0.8 } else { 0.4 + 0.6 * much })); }
            None => {}
        }
    }
}
/// and the road, the air, the springs, blades, wings and the water by a hull
pub struct Ride { loops: Set<14>, bumps: Bumps, kind: Option<Kind>, rub: f64, touched: f64 }
impl Default for Ride { fn default() -> Self { Ride { loops: Set::new(RIDES, Loops { linger: 2.0, ease: 0.09, ..Default::default() }), bumps: Bumps::default(), kind: None, rub: 0.0, touched: -1e9 } } }
impl Ride {
    /// it touched something, N s; many small ones on end are a scrape
    pub fn touch(&mut self, peak: f64, now: f64) { if now - self.touched < 0.17 { self.rub = (self.rub + 0.12 + peak / 9000.0).min(1.0) } self.touched = now }
    pub fn tick(&mut self, s: &mut Sfx, dt: f64, f: Option<Facts>, own: &Own) {
        let Some(mut f) = f else { self.loops.hush(s); self.bumps = Bumps::default(); self.kind = None; return };
        self.loops.is(s, own);
        if self.kind != Some(f.kind) { self.bumps = Bumps::default(); self.kind = Some(f.kind) }
        self.rub = (self.rub - dt * 4.0).max(0.0);
        if matches!(f.kind, Kind::Car | Kind::Pedal) { f.scrape = self.rub }
        let (g, r) = mix(&f);
        for i in 0..g.len() { self.loops.set(s, i, g[i], f.at, r[i], None) }
        if let Some((slot, gain, rate)) = self.bumps.tick(dt, &f, &mut || s.chance()) { s.play(slot, Play { rate, own: own.clone(), ..Play::at(f.at, gain) }); }
    }
}

/// the doors of it, opening and shutting; none: it has none
pub fn doors(k: Kind, tonnes: f64, bike: bool) -> Option<[&'static str; 2]> { (k == Kind::Car && !bike).then_some(["door.car.open", if tonnes > 2.2 { "door.truck.close" } else { "door.car.close" }]) }
/// the horn, the bell, or what the animal has to say
pub fn horn(id: &str, k: Kind, tonnes: f64) -> Option<&'static str> {
    Some(match (id, k) { ("horse", _) => "horse.call", ("fox", _) => "fox.call", ("deer", _) => "deer.call", ("bird", _) => "bird.call", (_, Kind::Car) => if tonnes > 6.0 { "horn.truck" } else { "horn.car" }, (_, Kind::Pedal | Kind::Board) => "bell.bicycle", (_, Kind::Boat) => "horn.boat", _ => return None })
}
#[cfg(test)]
mod tyre_tests {
    use super::*;
    #[test]
    fn tyres_are_higher_the_harder_and_faster_they_slide_and_lower_under_a_load() {
        let rate = |slip: f64, speed: f64, tonnes: f64| tyres(&Tyres { slip, speed, tonnes, down: 1.0, ..Tyres::default() }).2;
        assert!(rate(0.8, 25.0, 1.4) > rate(0.3, 25.0, 1.4) + 0.03 && rate(0.8, 40.0, 1.4) > rate(0.8, 10.0, 1.4) + 0.03 && rate(0.8, 25.0, 12.0) < rate(0.8, 25.0, 1.4) - 0.05);
        for slip in [0.0, 1.0] { for speed in [0.0, 80.0] { for tonnes in [0.2, 40.0] { assert!((rate(slip, speed, tonnes) - 0.94).abs() < 0.13) } } }
    }
}
