//! What a world sounds like. `Ears::tick` reads the engine's world once a picture and writes orders for `piedmont-mixer`;
//! it opens no file and no device, so the native game and the page hear the same. The clips and the numbers are the web
//! game's (`apps/game/public/sounds`, `src/game/audio`), which `tests/sheet.rs` holds this to.
pub mod bank;
pub mod gears;
pub mod others;
pub mod overhead;
pub mod place;
pub mod recipe;
pub mod ride;
pub mod sfx;

use bank::{crash, own, Own};
use gears::{Drivetrain, Gears, How, Load, Riding};
use piedmont_core::Long;
use piedmont_engine::{arms::Noise, car::Event, modes::row::Motion, mouth::Heard, plan::Zone, race::{Cue, Phase}, rides::{Empty, Rider}, site::Site, stand::Made, wreck::Broke, weather::{relations::falling_at, wind_at, Kind as Falls}, World};
use piedmont_mixer::order;
use recipe::Recipe;
use ride::{Ground, Kind};
use sfx::{At, Play, Rank, Sfx};

/// what the engine does not know of the hour: how high the sun is, degrees, and the time of the day and the day of the year there
#[derive(Clone, Copy, Debug)]
pub struct Sky { pub sun: f64, pub hour: f64, pub day: f64 }
impl Sky {
    /// `ms`: UTC; `at`: degrees east and north; `sun`: how high it is; `season`: the day that stands for the season
    pub fn at(ms: f64, at: [f64; 2], sun: f64, season: f64) -> Sky { Sky { sun, hour: (ms / 3_600_000.0 + at[0] / 15.0).rem_euclid(24.0), day: season } }
}

/// The engine of what the player is in, for the simulator (`@apex/enginesim`), which has a thread to itself.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Motor { /** one of the simulator's by name, or a script of its own; none: there is no engine */ pub source: Option<Source>, pub rpm: f64, pub pedal: f64 }
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Source { Named(String), Script(String) }
/// what a car without a recipe has: number 5 of the simulator's own, which is what the web game's tuning says
/// m from which nobody hears the car they left running
const IDLES: f64 = 90.0;
/// Times as loud as the web game has a jet. The same noise by the same numbers is there 10 dB under a car's engine, and with the
/// burner lit no louder than without: measured in both, and nobody heard it. This puts it over the car.
const ROARS: f64 = 7.0;
/// And what its burner adds, which has to be told from without by whoever hears it on small speakers too: how much louder the hiss
/// gets with it, and the rumble under that against the web game's.
const BURNS: [f64; 2] = [1.8, 1.9];
/// how much of all that is outside comes into an aircraft; into a car all of it does, without its top, as in the web game
const CANOPY: f64 = 0.4;
const USUAL: &str = "engines/atg-video-1/06_subaru_ej25.mr";

/// what is known of the thing the player is in, looked up when they get into it
struct Seat { id: String, own: Own, tonnes: f64, kind: Kind, /** and not a machine one sits on */ car: bool, bike: bool, /** there is a roof or a canopy over whoever is in it */ closed: bool, source: Option<Source>, gears: Drivetrain, revs: [f64; 2], roar: Option<[f64; 3]>, strokes: Option<bool>, legs: Option<f64>, person: bool }
#[derive(Default)]
pub struct Ears {
    pub sfx: Sfx, pub motor: Motor, pub changes: gears::Changes,
    /** the engine of the car one got out of, which goes on turning where it stands: its idle */ parked: Option<(Source, f64)>,
    seat: Option<Seat>, car: ride::Car, ride: ride::Ride, place: place::Place, passing: others::Passing, overhead: overhead::Overhead, feet: others::Feet, riding: Riding, last: Option<At>, landed: bool, struck: f64, wrecks: f64, horned: f64, beat: f64, boom: bool, roars: bool, later: Vec<(f64, &'static str, Play)>,
    near: Vec<others::Passer>, highway: (f64, f64), /** how many strokes of lightning have been heard, or will be */ strokes: u64, /** a game's end has been heard, and a race's */ ended: [bool; 2],
}

/// what is underfoot or under a wheel, as far as a sound cares
fn ground(s: &Site, at: At) -> Ground {
    if s.decks.over(at[0], at[2], 0.6).any(|d| (d.1 - at[1]).abs() < 2.0) { return Ground::Asphalt }
    let Some(d) = s.edge(at[0], at[2]) else { return Ground::Grass };
    if d <= 0.0 { return Ground::Asphalt }
    // a country road has a shoulder of loose stone before the grass begins
    if d < 1.4 && s.zone(at[0], at[2]) == Some(Zone::Rural) { Ground::Gravel } else if s.parked(at[0], at[2]) { Ground::Asphalt } else { Ground::Grass }
}
struct Map<'a>(&'a Site);
impl place::Land for Map<'_> {
    fn ground(&self, x: f64, z: f64) -> Option<f64> { self.0.ground(x, z) }
    fn water(&self, x: f64, z: f64) -> Option<place::Water> {
        let w = self.0.water(x, z)?;
        let (flow, waves) = self.0.runs(x, z);
        Some(place::Water { y: w.y, depth: w.depth, flow, waves })
    }
    fn house(&self, x: f64, z: f64) -> Option<f64> { self.0.homes(x, z, 250.0).find(|b| (b.mid[0] - x).abs() < 250.0 && (b.mid[1] - z).abs() < 250.0 && (piedmont_engine::plan::within(&b.ring, x, z) || piedmont_engine::plan::from_ring(&b.ring, x, z) < 2.0)).map(|b| b.height) }
    fn woods(&self, x: f64, z: f64) -> f64 { self.0.wooded(x, z, 14.0) }
}

impl Ears {
    /// calls `f` with everybody here who has numbers to be turned
    pub fn tuned(&mut self, f: &mut dyn FnMut(&mut dyn piedmont_tune::Tuned)) { f(&mut self.sfx); f(&mut self.changes) }
    /// Once a picture, after the camera has been placed. `up`: the camera's own; `alone`: nobody is to hear anything (the window is behind another).
    pub fn tick(&mut self, w: &mut World, dt: f64, sky: &Sky, alone: bool) {
        let quiet = w.paused || alone;
        let (eye, at, up) = (w.camera.eye, w.camera.at, w.camera.up);
        self.sfx.hush(quiet);
        self.sfx.listen(dt, eye, [at[0] - eye[0], at[1] - eye[1], at[2] - eye[2]], up);
        let news = std::mem::take(&mut w.physics.unheard);
        let blows = std::mem::take(&mut w.people.unheard);
        let shots = std::mem::take(&mut w.arms.unheard);
        let broke = std::mem::take(&mut w.solid.wreck.unheard);
        let beasts = std::mem::take(&mut w.heaps.unheard);
        let fists = std::mem::take(&mut w.fists.unheard);
        self.ends(w);
        self.race(w);
        if quiet { self.stop(); return }
        self.sit(w);
        if w.input.tapped("horn") { self.horn(w) }
        let now = self.sfx.now;
        let mut due = std::mem::take(&mut self.later);
        due.retain(|(t, slot, p)| *t > now || { self.sfx.play(slot, p.clone()); false });
        self.later.extend(due);
        self.hits(w, &news);
        // somebody was hit: `heard` in npclayer.ts
        for b in &blows { self.sfx.play("crash.soft", Play { rate: 0.95, vary: 0.08, ..Play::at(b.at, 0.8) }); }
        // an animal's teeth, its grass and what falls behind it: `toBite` and `tickBeast` in main.ts
        for (what, at) in beasts {
            let (slot, gain, rate, near) = match what { Heard::Bite => ("crash.soft", 0.35, 1.4, 6.0), Heard::Metal => ("crash.light", 0.6, 1.0, 8.0), Heard::Crop => ("step.grass", 0.25, 1.5, 4.0), Heard::Heap => ("step.dirt", 0.3, 0.75, 4.0) };
            self.sfx.play(slot, Play { rate, near, ..Play::at(at, gain) });
        }
        // the player's own fists: npclayer.ts
        for (what, at) in fists {
            use piedmont_engine::fists::Heard::{Hit, Swing};
            let (slot, gain, rate) = match what { Swing(hard) => ("melee.swing", if hard { 0.5 } else { 0.32 }, if hard { 0.8 } else { 1.1 }), Hit(hard) => ("melee.hit", if hard { 0.9 } else { 0.6 }, if hard { 0.85 } else { 1.05 }) };
            self.sfx.play(slot, Play { rate, vary: 0.08, near: 6.0, ..Play::at(at, gain) });
        }
        for (what, at) in shots {
            let far = (0..3).map(|i| (at[i] - eye[i]).powi(2)).sum::<f64>().sqrt();
            let p = |gain, near, rank| Play { near, rank: Some(rank), ..Play::at(at, gain) };
            match what {
                Noise::Gun => { self.sfx.play("gun.fire", p(0.35, 14.0, Rank::Mine)); }
                Noise::Launch => { self.sfx.play("missile.launch", p(0.9, 12.0, Rank::Mine)); }
                Noise::Hit { metal } => { self.sfx.play(if metal { "gun.hit" } else { "gun.hit.ground" }, p(0.4, 10.0, Rank::Normal)); }
                Noise::Blast { walls, .. } => {
                    self.sfx.play(if far > 150.0 { "explosion.far" } else { "explosion" }, if far > 150.0 { p(0.7, 150.0, Rank::Loud) } else { p(1.0, 35.0, Rank::Loud) });
                    if walls { self.sfx.play("break.stone", p(0.7, 20.0, Rank::Normal)); }
                    // what it threw comes down again
                    if far < 120.0 { self.later.push((now + 0.45, "debris", p(0.5, 18.0, Rank::Normal))) }
                }
            }
        }
        self.breaks(broke, eye, now);
        let facts = self.facts(w, dt);
        self.own_car(w, dt, facts);
        let kind = self.seat.as_ref().map_or(Kind::Body, |s| s.kind);
        let mine = self.seat.as_ref().and_then(|s| s.own.clone());
        self.ride.tick(&mut self.sfx, dt, facts.filter(|_| kind != Kind::Body || w.rider.is_some()), &mine);
        self.engine(w, dt, facts);
        self.walk(w, eye, sky);
        self.cars(w, dt, eye);
        self.overhead.tick(&mut self.sfx, dt, w.flights.shown.values(), eye);
        self.round(w, dt, eye, sky);
    }
    /// A game that is over, and a race that is run (`sting` in uisound.ts). How a game ended is only told in words, so it has the notes that fall for nobody.
    fn ends(&mut self, w: &World) {
        let now = [w.board.end.is_some(), w.races().is_some_and(|r| r.phase == Phase::Finished)];
        let new = (0..2).any(|i| now[i] && !self.ended[i]);
        self.ended = now;
        if new { for (i, hz) in [523.25, 659.25, 783.99, 1046.5].into_iter().enumerate() { self.sfx.blip([hz, if i == 3 { 0.52 } else { 0.16 }, 0.2], i as f64 * 0.09) } }
    }
    /// what a race has to say: the seconds of its start, each gate, and what went wrong. Tones as the menu's, and as loud as those
    fn race(&mut self, w: &mut World) {
        let all = w.races_mut().map(|s| std::mem::take(&mut s.unheard)).unwrap_or_default();
        if w.hides("race-sounds") { return }
        for c in all {
            let tones: &[([f64; 3], f64)] = match c {
                Cue::Count => &[([440.0, 0.16, 0.24], 0.0)],
                Cue::Go => &[([880.0, 0.5, 0.26], 0.0), ([1318.5, 0.5, 0.14], 0.0)],
                Cue::Gate => &[([987.77, 0.09, 0.2], 0.0), ([1318.5, 0.2, 0.2], 0.07)],
                Cue::Lap => &[([783.99, 0.1, 0.2], 0.0), ([987.77, 0.1, 0.2], 0.09), ([1318.5, 0.26, 0.22], 0.18)],
                Cue::Missed => &[([233.08, 0.16, 0.26], 0.0), ([174.61, 0.3, 0.26], 0.15)],
                Cue::Wrong => &[([196.0, 0.14, 0.26], 0.0), ([196.0, 0.22, 0.26], 0.2)],
            };
            for (t, wait) in tones { self.sfx.blip(*t, *wait) }
        }
    }
    fn stop(&mut self) {
        self.car.tick(&mut self.sfx, 0.0, None, &None);
        self.ride.tick(&mut self.sfx, 0.0, None, &None);
        self.passing.tick(&mut self.sfx, 0.0, None, 0.0, None);
        self.last = None;
    }
    /// looks up what the player is in, and says so where they get in or out of a car
    fn sit(&mut self, w: &World) {
        let id = w.mode();
        if self.seat.as_ref().is_some_and(|s| s.id == id) { return }
        let was = self.seat.take();
        let was_car = was.as_ref().filter(|s| s.car).and_then(|s| Some((s.source.clone()?, s.gears.gears.idle)));
        let def = w.car_def.as_ref().filter(|_| w.car.is_some()).map(|d| d.def.clone()).or_else(|| w.library.resolve(id).ok());
        let Some(def) = def else { return };
        let row = w.library.row(id).ok();
        let recipe = Recipe::read(&def["sounds"]["recipe"]);
        let script = recipe.as_ref().and_then(|r| r.script().ok()).map(Source::Script);
        let named = def["sounds"]["engine"].as_str().map(|e| Source::Named(e.into()));
        let motion = row.as_ref().map(|r| r.motion.clone()).unwrap_or(Motion::Car);
        let mass = w.car_def.as_ref().filter(|_| w.car.is_some()).map(|d| d.spec.mass).or(row.as_ref().map(|r| r.mass)).unwrap_or(1400.0);
        let car = w.car.is_some();
        let gears = recipe.as_ref().and_then(|_| Gears::of(&def, w.car.as_ref().map_or(0.34, |c| c.spec.wheel_radius))).unwrap_or_else(|| Gears::to(w.car_def.as_ref().map_or(0.0, |d| d.vmax)));
        let pair = |v: &serde_json::Value| Some([v[0].as_f64()?, v[1].as_f64()?]);
        let revs = recipe.as_ref().map(|r| [r.idle, r.redline]).or(pair(&def["sounds"]["revs"])).unwrap_or([900.0, 6000.0]);
        let roar = def["sounds"]["roar"].as_object().map(|r| [("body", 300.0), ("burner", 300.0), ("falls", 0.6)].map(|(k, usual)| r.get(k).and_then(|v| v.as_f64()).unwrap_or(usual)));
        let legs = match &motion { Motion::Legs(l) => Some(l.base), Motion::Air(a) => a.legs.map(|l| l.base), _ => None };
        let bike = id.contains("motorcycle") || id.contains("bike") || id.contains("atv");
        let kind = ride::kind_of(&motion, mass);
        let seat = Seat { id: id.into(), own: own(&def), tonnes: mass / 1000.0, kind, car, bike, closed: kind == Kind::Car && !bike || mass > 150.0 && matches!(kind, Kind::Rotor | Kind::Drone | Kind::Saucer | Kind::Wing), source: if car { script.or(Some(Source::Named(USUAL.into()))) } else { script.or(named) }, gears: Drivetrain::new(gears), revs, roar, strokes: if let Motion::Boat(b) = &motion { (b.strokes > 0.0).then_some(b.oars) } else { None }, legs, person: row.as_ref().is_some_and(|r| r.person) };
        // a door is heard where a person gets into a car or out of one
        if let Some(was) = was {
            let (into, one) = if was.person { (true, &seat) } else { (false, &was) };
            if was.person != seat.person { if let Some([open, shut]) = ride::doors(one.kind, one.tonnes, one.bike) {
                let (now, at) = (self.sfx.now, w.here());
                let p = |gain| Play { near: 6.0, ..Play::at(at, gain) };
                self.sfx.play(open, p(0.7));
                self.later.push((now + 0.62, shut, p(0.8)));
                if into && car { self.later.push((now + 1.25, "engine.start", Play { own: seat.own.clone(), ..p(0.45) })) }
            } }
        }
        self.parked = was_car.filter(|_| seat.person);
        self.motor.source = seat.source.clone();
        self.riding = Riding::default();
        self.last = None;
        self.seat = Some(seat);
    }
    /// the horn, the bell, or whatever the animal has to say
    /// the gear the player's car is in, from 1, and how much of what its engine may turn it does
    pub fn gear(&self) -> Option<(usize, f64)> { self.seat.as_ref().filter(|s| s.car).map(|s| (s.gears.gear + 1, s.gears.rpm / s.gears.gears.redline)) }
    pub fn horn(&mut self, w: &World) {
        let Some(s) = &self.seat else { return };
        let Some(slot) = ride::horn(&s.id, s.kind, s.tonnes) else { return };
        if self.sfx.now < self.horned { return }
        self.horned = self.sfx.now + 0.45;
        let p = Play { near: if slot.starts_with("horn") { 16.0 } else { 8.0 }, vary: 0.01, rate: if w.car.is_some() && s.tonnes < 0.9 { 1.15 } else { 1.0 }, own: s.own.clone(), ..Play::at(w.here(), 1.0) };
        self.sfx.play(slot, p);
    }
    /// What broke since the last picture, the nearest four: how much it took says how loud, how low and how far. A large thing of
    /// stone comes down in pieces, and a tree some time after it cracked.
    fn breaks(&mut self, mut all: Vec<Broke>, eye: At, now: f64) {
        let far = |b: &Broke| (0..3).map(|i| (b.at[i] - eye[i]).powi(2)).sum::<f64>();
        all.sort_by(|a, b| far(a).total_cmp(&far(b)));
        for b in all.iter().take(4) {
            let big = ((b.hold / 2000.0).max(1.0).log10() / 2.4).min(1.0);
            let p = Play { near: 6.0 + 24.0 * big, rate: 1.15 - 0.35 * big, vary: 0.06, rank: Some(Rank::Normal), ..Play::at(b.at, 0.25 + 0.75 * big) };
            if b.lands { self.sfx.play("crash.soft", Play { rate: 0.8 - 0.25 * big, ..p }); continue }
            self.sfx.play(match b.made { Made::Wood => "break.wood", Made::Metal => "break.metal", Made::Stone => "break.stone", Made::Glass => "break.glass" }, p.clone());
            if b.made == Made::Stone && big > 0.6 { self.later.push((now + 0.4, "debris", Play { gain: 0.5 * big, rate: 1.0, ..p })) }
        }
    }
    /// what hit what since the last picture
    fn hits(&mut self, w: &World, news: &[piedmont_engine::physics::Impact]) {
        let now = self.sfx.now;
        let mine = w.car.as_ref().map(|c| c.collider).or(w.rider.as_ref().and_then(Rider::solid));
        self.wrecks = (self.wrecks + 8.0 / 60.0).min(8.0);
        for i in news {
            if mine.is_some_and(|m| i.a == m || i.b == m) {
                if w.car.is_none() { continue }
                self.ride.touch(i.peak, now);
                // a scrape along a wall is a hit in every step: one tap a sixth of a second is a scrape, sixty is a drum roll. A wreck always plays
                let Some((slot, gain, glass)) = crash(i.peak).filter(|c| c.0 == "crash.heavy" || now - self.struck > 0.16) else { continue };
                if slot == "crash.heavy" && now - self.struck < 0.05 { continue }
                self.struck = now;
                let own = self.seat.as_ref().and_then(|s| s.own.clone());
                self.sfx.play(slot, Play { gain, own: own.clone(), ..Default::default() });
                if glass { self.sfx.play("crash.glass", Play { gain: 0.7, own, ..Default::default() }); }
            } else if self.wrecks >= 1.0 {
                let Some((slot, gain, glass)) = crash(i.peak) else { continue };
                self.wrecks -= 1.0;
                self.sfx.play(slot, Play { near: if slot == "crash.heavy" { 25.0 } else { sfx::NEAR }, ..Play::at(i.at, gain) });
                if glass { self.sfx.play("crash.glass", Play::at(i.at, 0.6)); }
            }
        }
    }
    /// what the player is in, against the ground, the air or the water
    fn facts(&mut self, w: &World, dt: f64) -> Option<ride::Facts> {
        let (site, seat) = (w.site.as_ref(), self.seat.as_ref()?);
        let mut f = if let Some(c) = &w.car {
            let (at, v) = (w.car_pose().0, &c.state);
            let climb = self.last.filter(|_| dt > 0.0).map_or(0.0, |l| (at[1] - l[1]) / dt);
            ride::Facts { kind: Kind::Car, speed: v.speed, air: v.speed.abs(), down: f64::from(v.grounded) / 4.0, tonnes: seat.tonnes, effort: w.controls.throttle, brake: w.controls.brake, climb, at, ..Default::default() }
        } else {
            let r = w.rider.as_ref()?;
            let s = &r.state;
            let kind = if r.afoot() { Kind::Body } else { seat.kind };
            ride::Facts {
                kind, speed: s.speed, air: s.vel[0].long(s.vel[1]).long(s.vel[2]), down: f64::from(u8::from(s.grounded || kind == Kind::Body && s.wet)), tonnes: seat.tonnes, effort: s.effort, parked: s.parked, phase: s.phase, climb: s.vel[1], at: s.at,
                brake: if s.effort < 0.05 && s.speed.abs() > 0.2 { 0.3 } else { 0.0 },
                // a hull has nothing to scrape: there it is how hard it is thrown round
                scrape: if kind == Kind::Boat { (s.slide.abs() / 5.0).min(1.0) } else { 0.0 }, ..Default::default()
            }
        };
        f.cabin = w.first() && seat.closed;
        self.last = Some(f.at);
        if let Some(s) = site { f.ground = ground(s, f.at) }
        f.wet = w.weather.wet;
        Some(f)
    }
    fn own_car(&mut self, w: &World, dt: f64, f: Option<ride::Facts>) {
        let (Some(c), Some(f), Some(seat)) = (&w.car, f, &self.seat) else { return self.car.tick(&mut self.sfx, dt, None, &None) };
        let s = &c.state;
        let landed = matches!(s.event, Event::Land | Event::Crash) && !s.airborne;
        let fresh = landed && !self.landed;
        self.landed = landed;
        let t = ride::Tyres { speed: s.speed, slide: s.slide, slip: s.slip, spin: s.wheelslip, lock: ride::lock_of(w.controls.brake, w.controls.handbrake, s.speed), down: f.down, ground: f.ground, wet: f.wet, tonnes: f.tonnes, held: 0.0 };
        self.car.tick(&mut self.sfx, dt, Some((t, f.at, fresh, seat.bike)), &seat.own);
    }
    /// whose engine is heard, and how fast it turns
    fn engine(&mut self, w: &World, dt: f64, f: Option<ride::Facts>) {
        let (Some(f), Some(seat)) = (f, &mut self.seat) else { return };
        if let Some(c) = &w.car {
            seat.gears.changes = self.changes;
            seat.gears.update(c.state.speed, w.controls.throttle, dt);
            (self.motor.rpm, self.motor.pedal) = (seat.gears.rpm, seat.gears.pedal);
        } else if let (Some(r), Some(_)) = (&w.rider, &seat.source) {
            let how = match f.kind { Kind::Boat => How::Boat, Kind::Wing => How::Wing, Kind::Car => How::Wheels, _ => How::Rotor };
            let top = match &r.row.motion { Motion::Wheels(m) => m.top, Motion::Boat(b) => b.top, Motion::Air(a) => (a.craft.thrust / a.craft.drag.max(0.01)).sqrt(), _ => 30.0 };
            let l = Load { how, speed: if how == How::Wing { f.air } else { f.speed }, top, effort: f.effort, free: matches!(how, How::Boat | How::Wheels) && f.down == 0.0, parked: f.parked };
            self.riding.tick(dt, &l, seat.revs[0], seat.revs[1]);
            (self.motor.rpm, self.motor.pedal) = (self.riding.rpm, self.riding.pedal);
        }
        let mut at = f.at;
        if let Some((source, idle)) = &self.parked {
            // it stands there running until one is a long way off
            let stands = w.left.iter().rev().find(|l| !l.kept && matches!(l.what, Empty::Car(_))).map(|l| l.stood.at).filter(|p| (p[0] - f.at[0]).long(p[2] - f.at[2]) < IDLES);
            if stands.is_some() != self.motor.source.is_some() { self.motor.source = stands.map(|_| source.clone()) }
            self.motor.pedal = 0.0;
            self.motor.rpm += (idle - self.motor.rpm) * (dt * 2.5).min(1.0);
            at = stands.unwrap_or(at);
        }
        let s = &mut self.sfx;
        // (at the bonnet's height, and not under the wheels)
        s.out.extend([order::ENGINE as f32, f32::from(u8::from(self.motor.source.is_some())), at[0] as f32, at[1] as f32 + 0.6, at[2] as f32]);
        let jet = w.rider.as_ref().zip(seat.roar);
        if let Some((r, [body, burner, falls])) = jet {
            let (p, lit) = (r.state.lever.clamp(0.0, 1.0), r.state.lit);
            // where its nozzles are from the ears, as it is drawn: what is steady to the eye has to be steady here, or it wavers
            let (t, eye) = (r.seen(w.alpha), w.camera.eye);
            let [nose, _, over] = piedmont_engine::modes::air::axes(t.yaw, t.pitch, t.roll);
            let ends = r.row.flames.as_ref().filter(|f| !f.at.is_empty()).map_or([0.0; 2], |f| [0, 1].map(|i| f.at.iter().map(|a| a[i]).sum::<f64>() / f.at.len() as f64));
            let rel = [0, 1, 2].map(|i| (t.at[i] + nose[i] * ends[0] + over[i] * ends[1] - eye[i]) as f32);
            let nose = nose.map(|v| v as f32);
            s.out.extend([order::ROAR as f32, 1.0, (body * (0.45 + p * 0.55)) as f32, burner as f32, ((0.1 + p * 0.2) * ROARS * if lit { BURNS[0] } else { 1.0 }) as f32, (if lit { 0.75 * BURNS[1] } else { p * 0.12 } * ROARS) as f32, if lit { 0.08 } else { 0.3 }, f32::from(u8::from(f.cabin)), rel[0], rel[1], rel[2], nose[0], nose[1], nose[2], falls as f32]);
            // faster than its own noise
            let over = f.air > 340.0;
            // (in one's own ears as long as they are with it; from the ground it is where the jet is)
            let away = rel.iter().map(|v| v * v).sum::<f32>() > 100.0 * 100.0;
            if over && !self.boom { s.play("sonic.boom", Play { gain: 0.9, at: away.then_some(t.at), near: 26.0, ..Default::default() }); }
            self.boom = over;
        } else if self.roars { s.out.extend([order::ROAR as f32].into_iter().chain([0.0; order::takes(order::ROAR)])) }
        self.roars = jet.is_some();
        // a paddle goes in twice a cycle, once a side; two oars go in together
        if let Some(oars) = seat.strokes {
            let beat = (f.phase * if oars { 1.0 } else { 2.0 }).floor();
            if beat != self.beat && f.effort > 0.0 { s.play("oar.dip", Play { near: 4.0, vary: 0.12, ..Play::at(f.at, 0.55 + 0.45 * f.effort) }); }
            self.beat = beat;
        }
    }
    fn walk(&mut self, w: &World, eye: At, sky: &Sky) {
        let (sea, autumn) = (self.place.survey.water[4].d, place::season(sky.day, false) == place::Season::Autumn);
        let on = |at: At| -> &'static str {
            let Some(s) = &w.site else { return "concrete" };
            let g = ground(s, at);
            let boards = s.inside(at[0], at[2], 0.01) || s.water(at[0], at[2]).is_some_and(|w| at[1] > w.y + 0.25);
            others::underfoot(&others::Under { ground: g, wet: w.weather.wet, snow: w.weather.lain, trees: if g == Ground::Grass { (s.wooded(at[0], at[2], 6.0) * 6.0) as usize } else { 0 }, autumn, sea, boards })
        };
        let me = w.rider.as_ref().zip(self.seat.as_ref()).and_then(|(r, s)| {
            let (st, base) = (&r.state, s.legs?);
            let depth = w.site.as_ref().and_then(|s| s.water(st.at[0], st.at[2])).map_or(0.0, |w| (w.y - st.at[1]).max(0.0));
            Some(others::Walks { phase: st.phase.rem_euclid(1.0), speed: st.speed, up: st.vel[1], effort: st.effort, grounded: st.grounded, swims: st.wet, depth, gait: others::gait(base, s.tonnes * 1000.0), at: st.at })
        });
        let mine = self.seat.as_ref().and_then(|s| s.own.clone());
        self.feet.tick(&mut self.sfx, me, &mine, &on);
        let list: Vec<_> = w.people.all.iter().filter(|p| (p.at[0] - eye[0]).abs() < 16.0 && (p.at[1] - eye[2]).abs() < 16.0).filter_map(|p| { let y = w.ground(p.at[0], p.at[1])?; ((y - eye[1]).abs() < 16.0).then_some(others::Walker { who: p.who, at: [p.at[0], y, p.at[1]], phase: p.phase.rem_euclid(1.0) }) }).collect();
        self.feet.passing(&mut self.sfx, &list, &on);
    }
    fn cars(&mut self, w: &World, dt: f64, eye: At) {
        let (Some(t), Some(s)) = (&w.traffic, &w.site) else { return };
        let near = &mut self.near;
        near.clear();
        for (i, c) in t.t.d.cars.iter().enumerate() {
            if c.out || (c.x - eye[0]).abs() > others::REACH || (-c.y - eye[2]).abs() > others::REACH || (c.x - eye[0]).long(-c.y - eye[2]) > others::REACH { continue }
            let q = t.seat(i, s);
            if q.seen { near.push(others::Passer { who: i, at: q.at, kg: t.cars.get(q.model).map_or(1400.0, |c| c.spec.mass), speed: c.v.abs() }) }
        }
        let far = |p: &others::Passer| (p.at[0] - eye[0]).long(p.at[2] - eye[2]);
        near.sort_by(|a, b| far(a).total_cmp(&far(b)));
        self.passing.tick(&mut self.sfx, dt, Some(near), w.weather.wet, w.car.is_some().then(|| w.here()));
    }
    /// the trees, the weather, the water and the town as they sound from here, ten times a second
    fn round(&mut self, w: &World, dt: f64, eye: At, sky: &Sky) {
        if !self.place.due(dt) { return }
        // (`placeFacts` in main.ts: a car's own body, and here a canopy as well)
        let cabin = w.first() && self.seat.as_ref().is_some_and(|s| s.closed);
        let through = if cabin && w.car.is_none() && matches!(self.seat.as_ref().map(|s| s.kind), Some(Kind::Rotor | Kind::Drone | Kind::Saucer | Kind::Wing)) { CANOPY } else { 1.0 };
        let Some(s) = &w.site else { self.sfx.muffle(f64::from(u8::from(cabin)), through); return self.place.tick(&mut self.sfx, None, eye) };
        let air = &w.weather.air;
        let floor = s.ground(eye[0], eye[2]).unwrap_or(eye[1]);
        let housed = s.inside(eye[0], eye[2], 0.0) && eye[1] < floor + 3.0;
        self.sfx.muffle(if cabin { 1.0 } else if housed { 0.75 } else { 0.0 }, through);
        self.highway.0 -= 0.1;
        if self.highway.0 <= 0.0 {
            // (a motorway, a trunk or a primary road; their ramps count)
            self.highway = (1.0, s.roads.iter().filter(|r| r.rank < 2.6).flat_map(|r| &r.line).map(|p| (p[0] - eye[0]).powi(2) + (p[1] - eye[2]).powi(2)).fold(f64::INFINITY, f64::min).sqrt());
        }
        let [wx, wz] = wind_at(air, 10.0);
        let f = &mut self.place.facts;
        let fade = ride::smooth;
        (f.hour, f.sun, f.season) = (sky.hour, sky.sun, place::season(sky.day, false));
        (f.temperature, f.wind) = (air.temperature, wx.hypot(wz));
        f.rain = if air.kind == Falls::Snow { 0.0 } else { falling_at(air, &w.weather.cells, eye[0], eye[2], (eye[1] - floor).max(0.0)) * air.rain };
        // the leaves come out in April and are down by the end of November
        f.leaf = fade(sky.day, 85.0, 130.0) * (1.0 - fade(sky.day, 285.0, 325.0));
        f.up = (eye[1] - floor).max(0.0);
        f.highway = self.highway.1;
        f.inside = f64::from(u8::from(cabin));
        f.people = w.people.all.iter().filter(|p| (p.at[0] - eye[0]).abs() < 40.0 && (p.at[1] - eye[2]).abs() < 40.0).count() as f64;
        self.place.tick(&mut self.sfx, Some(&Map(s)), eye);
        // thunder, of the strokes that are seen, and as late as each is far
        let l = &w.weather.lightning;
        if let Some(s) = l.last.filter(|_| l.count != self.strokes) {
            let p = [s.x, floor + 800.0, s.z];
            let d = (p[0] - eye[0]).long(p[2] - eye[2]).long(if s.ground { 0.0 } else { s.height });
            if d < 14_000.0 { self.later.push((self.sfx.now + (d / 343.0 - l.age).max(0.0), if d < 1400.0 { "thunder.near" } else { "thunder.far" }, Play { near: (d * 0.5).clamp(80.0, 4000.0), rank: Some(Rank::Loud), ..Play::at(p, (1.0 - d / 15_000.0).max(0.1)) })) }
        }
        self.strokes = l.count;
    }
    /// everything about it as JSON, for whoever measures
    pub fn state(&self) -> serde_json::Value {
        serde_json::json!({ "played": self.sfx.played, "bad": self.sfx.bad, "held": self.sfx.held(), "rpm": self.motor.rpm.round(), "pedal": self.motor.pedal, "heard": self.sfx.heard().iter().take(12).map(|(s, l)| serde_json::json!([s, (l * 1000.0).round() / 1000.0])).collect::<Vec<_>>() })
    }
}
