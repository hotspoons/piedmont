//! A long press on the map takes the player there, with what they are in: on the nearest road, or on the ground where
//! there is none. The game stands still meanwhile. A short way is over at once, and the map stays up until the ground is
//! there. On a long one the map goes away and they fly (`flight.rs`): the far ground is seen on the way, the old place is
//! let go before the new one is asked for, and they come down when there is something to stand on. Nobody is put back
//! without having asked for it: where a piece of the ground cannot be had they land on the nearest that can, and are told.
use super::{flight::{Flight, Pose, LANDS}, Atlas};
use piedmont_core::Long;
use piedmont_engine::{modes::{place::From, row::{Medium, Motion}, State}, World};
use std::f64::consts::FRAC_PI_2;

/// m: a way so short needs no flight; s: unless the ground takes longer than this
const SHORT: f64 = 900.0;
const SOON: f64 = 1.5;
/// s: how long the old place is still there under who goes up
const LEAVES: f64 = 0.8;
/// s: after so long coarse ground will do; so long all has to be there before they are put down; and so long what stands there may take after that
const COARSE: f64 = 12.0;
const STILL: f64 = 0.3;
const DRESSED: f64 = 6.0;
/// m round the place that are to look as they should; s until all is asked for once more, where no ground came at all
const ROUND: f64 = 150.0;
const ANEW: f64 = 15.0;
/// m: ground so near is taken instead of what cannot be had; and s after which any is
const BESIDE: f64 = 1500.0;
const ANY: f64 = 60.0;
/// s: how long the name of the place is to be read once they stand there
const NAMED: f64 = 2.5;
/// m: a road that far off is meant by whoever goes by road, and by whoever does not
const ROAD: f64 = 250.0;
const PATH: f64 = 30.0;

/// `to`: east and south; `up`: how high over the ground they were, where they flew
pub struct Going {
    to: [f64; 2], from: From, was: Option<State>, up: Option<f64>, name: String, t: f64,
    flight: Option<Flight>, /** had somebody else the camera? */ taken: bool,
    /// s since they left the old place; since all of the ground was there; since they were put down; and since they began to land
    gone: Option<f64>, still: f64, down: Option<f64>, lands: Option<f64>,
    /// where they are put down and which way they look then, once that is known
    spot: Option<([f64; 3], f64)>,
    /// they go back to exactly where they were; and want to be there now
    back: bool, now: bool,
    /// what could not be had and is told once they are there; and why there is no ground at all so far
    lacks: Option<String>, why: Option<String>,
}

impl Atlas {
    /// are they on their way?
    pub fn traveling(&self) -> bool { self.going.is_some() }
    /// and in the air, without the map
    pub fn flying(&self) -> bool { self.going.as_ref().is_some_and(|g| g.flight.is_some()) }
    /// is the ground they are to land on what matters most?
    pub fn wants_ground(&self) -> bool { self.going.as_ref().is_some_and(|g| g.down.is_none()) }
    /// `at`: metres east and north
    pub(super) fn hop(&mut self, w: &mut World, at: [f64; 2]) {
        if self.going.is_some() || !self.teleport { return }
        let to = [at[0], -at[1]];
        if !w.site.as_ref().is_some_and(|s| s.land(to[0], to[1])) || w.rules.bounds.is_some_and(|b| at[0] < b[0] || at[1] < b[1] || at[0] > b[2] || at[1] > b[3]) || (w.car.is_none() && w.rider.is_none()) { return self.say(w, "There is no ground there") }
        let from = w.whence();
        let was = w.rider.as_ref().map(|r| r.state);
        let up = w.rider.as_ref().filter(|r| r.row.medium == Medium::Air && !r.state.grounded).and_then(|r| Some((r.state.at[1] - w.ground(from.at[0], from.at[2])?).max(0.0)));
        let name = self.found.as_ref().filter(|f| (f.0[0] - at[0]).long(f.0[1] - at[1]) < 5.0).map_or(String::new(), |f| f.1.clone());
        let mut g = Going { to, from, was, up, name, t: 0.0, flight: None, taken: w.camera.taken, gone: None, still: 0.0, down: None, lands: None, spot: None, back: false, now: false, lacks: None, why: None };
        let here = w.here();
        if (here[0] - to[0]).long(here[2] - to[1]) > SHORT { self.lift(w, &mut g) } else { leave(w, &mut g) }
        self.going = Some(g);
    }
    /// the same for whoever is no hand on the map: metres east and north
    pub fn go(&mut self, w: &mut World, at: [f64; 2]) { self.show(w, true); self.hop(w, at) }
    /// off the ground, and the map is folded up
    fn lift(&mut self, w: &mut World, g: &mut Going) {
        self.show(w, false);
        w.input.let_go();
        w.paused = true;
        let p = Pose::of(&w.camera);
        g.flight = Some(Flight::new(p, w.ground(p.eye[0], p.eye[2]).unwrap_or(p.eye[1] - 3.0), g.to));
        g.t = 0.0;
    }
    /// they want to be there now, as soon as that can be
    pub(super) fn sooner(&mut self) { if let Some(g) = &mut self.going { g.now = g.down.is_some() } }
    /// They do not go after all. Over a short way they are back at once; and who flies turns round.
    pub(super) fn stay(&mut self, w: &mut World) {
        let Some(mut g) = self.going.take() else { return };
        if g.back { self.going = Some(g); return }
        let home = [g.from.at[0], g.from.at[2]];
        if g.gone.is_none() { (g.gone, g.down, g.back) = (Some(0.0), Some(DRESSED), true); g.to = home }
        else if g.flight.is_none() { put(w, g.from.at, g.from.yaw); if let (Some(r), Some(s)) = (&mut w.rider, g.was) { r.state = s } return }
        else {
            g = Going { to: home, name: String::new(), gone: None, still: 0.0, down: None, lands: None, spot: Some((g.from.at, g.from.yaw - FRAC_PI_2)), back: true, now: false, lacks: None, why: None, ..g };
            w.camera.taken = true;
            self.lift(w, &mut g);
            leave(w, &mut g);
        }
        self.going = Some(g)
    }
    /// once a picture
    pub(super) fn travel(&mut self, w: &mut World, dt: f64) {
        w.aloft.left = (w.aloft.left - dt).max(0.0);
        let Some(mut g) = self.going.take() else { return };
        let dt = dt.min(0.1);
        g.t += dt;
        match &mut g.gone { Some(t) => *t += dt, None => if g.t >= LEAVES { leave(w, &mut g) } }
        if let Some(t) = &mut g.down { *t += dt } else if g.gone.is_some() {
            if let Err(e) = arrive(w, &mut g, dt) { w.said.push(e); if g.back { g.down = Some(DRESSED) } else { self.going = Some(g); return self.stay(w) } }
        }
        if g.flight.is_none() {
            if g.down.is_some() { self.show(w, false); return told(w, &g) }
            if g.t > SOON { self.lift(w, &mut g) } else { self.going = Some(g); return }
        }
        if fly(w, &mut g, dt) { self.going = Some(g) } else { told(w, &g) }
    }
}
fn told(w: &mut World, g: &Going) { w.said.extend(g.lacks.clone()) }
/// The old place is let go, and the new one is asked for: the ground comes where the player is.
fn leave(w: &mut World, g: &mut Going) {
    g.gone = Some(0.0);
    w.fly = None;
    if let Some(s) = &mut w.site { s.forgive() }
    put(w, [g.to[0], g.from.at[1], g.to[1]], g.from.yaw)
}
/// Looks whether the ground is there, and puts them down on it when it is.
fn arrive(w: &mut World, g: &mut Going, dt: f64) -> Result<(), String> {
    let ([x, z], since) = (g.spot.map_or(g.to, |s| [s.0[0], s.0[2]]), g.gone.unwrap_or(0.0));
    // (all of the ground that a road may be on, and the finest there is of it; and if that takes long, what there is)
    let here = w.finest(x, z) || since > COARSE && w.site.as_ref().is_some_and(|s| s.near(x, z) || s.planned(x, z) && s.ground(x, z).is_some());
    if !here { g.still = 0.0; return Ok(()) }
    if w.ground(x, z).is_none() {
        let Some(s) = &mut w.site else { return Ok(()) };
        let why = s.broken.values().next().cloned().unwrap_or("nothing is there".into());
        match s.firm(x, z).filter(|p| (p[0] - x).long(p[1] - z) < BESIDE || g.t > ANY) {
            Some(p) => {
                let far = super::card::far_text((p[0] - x).long(p[1] - z), w.wishes.metric);
                g.lacks = Some(format!("A piece of the ground there cannot be had ({why}). This is the nearest there is, {far} from it"));
                (g.to, g.spot, g.still, g.back) = (p, None, 0.0, false);
                if let Some(f) = &mut g.flight { f.aim(p) }
                put(w, [p[0], g.from.at[1], p[1]], g.from.yaw)
            }
            // (they stay in the air, and it is tried again and again)
            None => { g.why = Some(why); if since > ANEW { s.forgive(); g.gone = Some(0.0) } }
        }
        return Ok(())
    }
    if g.spot.is_none() {
        let (at, yaw) = spot(w, g);
        g.spot = Some((at, yaw));
        put(w, at, yaw + FRAC_PI_2);
        if g.name.is_empty() { g.name = w.site.as_ref().and_then(|s| s.road_at(at[0], at[2], ROAD).map(|r| s.roads[r.0].name.clone())).filter(|n| !n.contains('«')).unwrap_or_default() }
        let World { terrain, physics, .. } = w;
        terrain.clear(physics);
        return Ok(())
    }
    if !w.terrain.has(x, z) { g.still = 0.0; return Ok(()) }
    g.still += dt;
    if g.still < STILL { return Ok(()) }
    let (at, yaw) = g.spot.unwrap_or_default();
    if g.back { put(w, g.from.at, g.from.yaw); if let (Some(r), Some(s)) = (&mut w.rider, g.was) { r.state = s } else { w.put_down(at, yaw)? } } else { w.put_down([at[0], at[1] + g.up.unwrap_or(0.0), at[2]], yaw)? }
    g.down = Some(0.0);
    Ok(())
}
/// where the eye is; false: they are there
fn fly(w: &mut World, g: &mut Going, dt: f64) -> bool {
    let Some(f) = &mut g.flight else { return false };
    let [x, z] = g.to;
    let (ground, site) = (w.ground(x, z), w.site.as_ref());
    let mut p = f.pose(g.t, dt, ground.filter(|_| g.gone.is_some()));
    let ready = g.down.is_some_and(|t| t >= DRESSED || site.is_none_or(|s| s.dressed(x, z, ROUND)));
    let hint = match g.down {
        _ if g.lands.is_some() => String::new(),
        Some(_) if g.back => String::new(),
        Some(_) => "Space   down now".into(),
        None => {
            let back = if g.back { "" } else { "     Esc   back" };
            let come = site.map_or([0, 0], |s| s.come(x, z));
            match &g.why { Some(why) => format!("The ground there does not come: {why}. It is asked for again{back}"), _ if g.gone.is_some() && g.t > 1.0 => format!("The ground is on its way, {} of {}{back}", come[0], come[1]), _ => String::new() }
        }
    };
    w.aloft.hint = hint;
    (w.aloft.on, w.paused) = (true, true);
    match &mut g.lands {
        // (the game's own camera has been put where it belongs since the last picture)
        Some(t) => { *t += dt; p = f.land(p, Pose::of(&w.camera), if g.now { 1.0 } else { *t / LANDS }) }
        None if g.now || ready && (f.over(g.t) || g.back) => { g.lands = Some(0.0); (w.aloft.name, w.aloft.left) = (g.name.clone(), LANDS + NAMED) }
        None => {}
    }
    let done = g.lands.is_some_and(|t| t >= LANDS || g.now && t > 0.0);
    if !done { p.set(&mut w.camera) }
    w.camera.taken = if g.lands.is_some() { g.taken } else { true };
    w.camera.snap = true;
    if let Some(s) = &mut w.site { s.eye = (!done).then_some([p.eye[0], p.eye[2]]) }
    if done { (w.aloft.on, w.paused) = (false, false); w.aloft.hint.clear() }
    !done
}
/// there, whatever is there
fn put(w: &mut World, at: [f64; 3], yaw: f64) { if let Some(r) = &mut w.rider { r.state.at = at } else { w.place(at[0], at[2], yaw - FRAC_PI_2) } }
/// where to put them down, and which way the road goes there
fn spot(w: &World, g: &Going) -> ([f64; 3], f64) {
    let [x, z] = g.to;
    let reach = match &w.rider { None => ROAD, Some(_) if g.up.is_some() => 0.0, Some(r) if r.row.medium == Medium::Water => 0.0, Some(r) if matches!(r.row.motion, Motion::Wheels(_)) => ROAD, _ => PATH };
    if let Some(r) = (reach > 0.0).then(|| w.roadside(x, z, reach, g.from.yaw - FRAC_PI_2)).flatten() { return r }
    ([x, w.ground(x, z).unwrap_or(0.0), z], g.from.yaw - FRAC_PI_2)
}

#[cfg(test)]
mod tests {
    use super::*;
    use piedmont_engine::{files::{Files, Work}, site::{Beside, Ground, Site}, Game, Start};
    use std::{cell::Cell, collections::HashMap, rc::Rc};
    const DT: f64 = 1.0 / 60.0;
    const SIZE: [u32; 2] = [1280, 720];
    /// a picture without any colour, as a tile's heights are: they are all the lowest
    fn png(n: u32) -> Vec<u8> {
        let crc = |b: &[u8]| !b.iter().fold(!0u32, |c, b| (0..8).fold(c ^ u32::from(*b), |c, _| if c & 1 == 1 { c >> 1 ^ 0xedb8_8320 } else { c >> 1 }));
        let rows = vec![0u8; (n * (n * 3 + 1)) as usize];
        let len = rows.len() as u16;
        // (not packed: one block as it is; and the sum of nothing but zeros is one, and how many there are)
        let mut z = vec![0x78, 1, 1];
        z.extend(len.to_le_bytes()); z.extend((!len).to_le_bytes()); z.extend(&rows);
        z.extend(((u32::from(len) % 65_521) << 16 | 1).to_be_bytes());
        let mut out = b"\x89PNG\r\n\x1a\n".to_vec();
        let head = [&n.to_be_bytes()[..], &n.to_be_bytes(), &[8, 2, 0, 0, 0]].concat();
        for (kind, b) in [(b"IHDR", head), (b"IDAT", z), (b"IEND", vec![])] { let all = [&kind[..], &b].concat(); out.extend((b.len() as u32).to_be_bytes()); out.extend(&all); out.extend(crc(&all).to_be_bytes()) }
        out
    }
    fn tile() -> Vec<u8> { let p = png(64); let head = format!(r#"{{"rev":1,"files":{{"dem.png":[0,{}]}}}}"#, p.len()); [&(head.len() as u32).to_le_bytes()[..], head.as_bytes(), &p].concat() }
    /// Every file comes `late` seconds after it was asked for; `bad`: which do not, by their name, how often they were asked for, and when
    struct Shop { now: Rc<Cell<f64>>, late: f64, bad: fn(&str, u32, f64) -> bool, out: Vec<(f64, Work<Ground>)>, asked: HashMap<String, u32>, tile: Vec<u8> }
    impl Files<Ground> for Shop {
        fn want(&mut self, w: Work<Ground>) { self.out.push((self.now.get() + if w.name.is_some() { self.late } else { 0.0 }, w)) }
        fn arrived(&mut self, _: bool) -> Option<Ground> {
            let i = self.out.iter().position(|o| o.0 <= self.now.get() || o.1.left())?;
            let w = self.out.remove(i).1;
            let b = match &w.name { Some(n) => { let k = self.asked.entry(n.clone()).or_default(); *k += 1; if (self.bad)(n, *k, self.now.get()) { Err("no answer".into()) } else { Ok(self.tile.clone()) } } None => Ok(vec![]) };
            Some(w.make(b).finish())
        }
    }
    struct Stand { g: Game, a: Atlas, now: Rc<Cell<f64>>, was: [f64; 3], /** m in one picture, at most, for how high the eye was */ most: f64, /** pictures in which it stood */ stood: u32 }
    impl Stand {
        /// twelve flat tiles from west to east and three from north to south, each about a kilometre wide; the car is in the second
        fn new(late: f64, bad: fn(&str, u32, f64) -> bool) -> Stand {
            let list: Vec<_> = (0..36).map(|i| serde_json::json!({ "z": 14, "x": 9400 + i % 12, "y": 4640 + i / 12, "dem": { "zmin": 20, "zscale": 1 }, "naip": false })).collect();
            let b = piedmont_core::geo::tile_bounds(14, 9401, 4641);
            let m = serde_json::json!({ "slug": "x", "bbox": [-2000, -2000, 11000, 2000], "frame": { "anchor": { "lon": (b[0] + b[2]) / 2.0, "lat": (b[1] + b[3]) / 2.0, "h": 0 } }, "layers": { "pyramid": { "dir": "pyr", "zmax": 14, "zmin": 14, "list": list } } });
            let now = Rc::new(Cell::new(0.0));
            let site = Site::read(m.to_string(), Beside { bridges: None, outer: None }, Box::new(Shop { now: now.clone(), late, bad, out: vec![], asked: HashMap::new(), tile: tile() })).unwrap();
            let mut g = Game::new(Start { traffic: 0, ..Start::default() }, Some(site)).unwrap();
            while !g.ready(false).unwrap() { now.set(now.get() + DT); assert!(now.get() < 60.0, "{:?}", g.world.site.as_ref().unwrap().broken) }
            let mut s = Stand { g, a: Atlas::new(Box::new(piedmont_engine::files::Nobody)), now, was: [0.0; 3], most: 0.0, stood: 0 };
            s.run(2.0);
            s
        }
        fn turn(&mut self) {
            self.now.set(self.now.get() + DT);
            self.g.frame(DT);
            self.a.step(&mut self.g.world, SIZE, DT);
            let (e, flies) = (self.g.world.camera.eye, self.g.world.aloft.on);
            let gone = (0..3).map(|i| (e[i] - self.was[i]).powi(2)).sum::<f64>().sqrt();
            // (the ground is 20 m high, and round as the earth is)
            let low = 20.0 - (e[0] * e[0] + e[2] * e[2]) / 12_742_000.0;
            if flies { self.most = self.most.max(gone / DT / (e[1] - low).max(2.0)); self.stood += u32::from(gone < 1e-4) }
            self.was = e
        }
        fn run(&mut self, s: f64) { for _ in 0..(s / DT) as usize { self.turn() } }
        /// until they are there; how long that took
        fn go(&mut self, to: [f64; 2]) -> f64 { let from = self.now.get(); self.a.go(&mut self.g.world, to); assert!(self.a.traveling()); while self.a.traveling() && self.now.get() < from + 120.0 { self.turn() } self.now.get() - from }
        fn off(&self, to: [f64; 2]) -> f64 { let at = self.g.world.here(); (at[0] - to[0]).hypot(-at[2] - to[1]) }
        /// on their wheels on the ground, with the game going on and the camera behind them
        fn stands(&mut self) {
            assert!(!self.a.open && !self.g.world.paused && !self.g.world.aloft.on && !self.g.world.camera.taken && self.g.world.site.as_ref().unwrap().eye.is_none());
            self.run(1.5);
            let (w, at) = (&self.g.world, self.g.world.here());
            let e = w.camera.eye;
            // (the earth is round: at the far end the same ground lies five metres lower)
            assert!(w.car.as_ref().unwrap().state.grounded >= 3 && (at[1] - w.ground(at[0], at[2]).unwrap()).abs() < 1.5 && (e[0] - at[0]).hypot(e[2] - at[2]) < 12.0, "{at:?} {e:?}");
        }
    }
    #[test]
    fn a_slow_store_makes_the_flight_longer_and_nothing_else() {
        for late in [0.05, 7.0] {
            let mut s = Stand::new(late, |_, _, _| false);
            let to = [8500.0, 100.0];
            s.a.go(&mut s.g.world, to);
            assert!(s.a.flying() && !s.a.open && s.g.world.paused);
            s.run(1.2);
            // the old place is gone before the new one comes, and what is written is about the way
            let (old, new) = { let t = s.g.world.site.as_ref().unwrap(); (t.come(0.0, 0.0)[0], t.come(8500.0, -100.0)[0]) };
            assert!(old == 0 && (late < 1.0 || new == 0) && s.g.world.camera.eye[1] > 500.0, "{old} {new} {:?}", s.g.world.camera.eye);
            let from = s.now.get();
            while s.a.traveling() && s.now.get() < from + 60.0 { s.turn() }
            let took = s.now.get() - from + 1.2;
            println!("{late} s a file: {took:.1} s");
            assert!(took > late && took < 6.5 + late * 1.5 && s.off(to) < 5.0 && s.g.world.said.is_empty(), "{took} {:?}", s.g.world.said);
            assert!(s.stood == 0 && s.most < 12.0, "stood {} times, {} heights a second", s.stood, s.most);
            s.stands();
        }
    }
    #[test]
    fn a_piece_that_cannot_be_had_is_told_and_they_land_beside_it() {
        // (the tile they want to go to, for ever; and all others the first time)
        let mut s = Stand::new(0.05, |n, k, t| n.contains("9410_4641") || t > 2.5 && k == 1);
        let to = [9.0 * 951.0, 0.0];
        let took = s.go(to);
        let far = s.off(to);
        assert!(!s.a.traveling() && took < 40.0 && (400.0..1000.0).contains(&far), "{took} s, {far} m");
        assert!(s.g.world.said.iter().any(|l| l.contains("cannot be had (no answer)") && l.contains("nearest")), "{:?}", s.g.world.said);
        s.stands();
    }
    #[test]
    fn while_nothing_comes_they_stay_in_the_air_and_are_told() {
        // nothing at all for forty seconds
        let mut s = Stand::new(0.05, |_, _, t| t > 2.5 && t < 43.0);
        let (to, mut told) = ([8500.0, 0.0], false);
        s.a.go(&mut s.g.world, to);
        while s.a.traveling() && s.now.get() < 100.0 { s.turn(); told |= s.g.world.aloft.hint.contains("does not come: no answer") }
        assert!(told && s.now.get() > 43.0 && s.now.get() < 75.0 && s.off(to) < 5.0 && s.stood == 0, "{} s, {} m, stood {}", s.now.get(), s.off(to), s.stood);
        s.stands();
    }
    #[test]
    fn who_does_not_want_to_wait_goes_back_or_down() {
        let mut s = Stand::new(0.05, |_, _, t| t > 2.5 && t < 20.0);
        let was = s.g.world.here();
        for after in [0.4, 3.0] {
            s.a.go(&mut s.g.world, [8500.0, 0.0]);
            s.run(after);
            assert!(s.a.key(&mut s.g.world, "Escape", false) && s.a.traveling());
            while s.a.traveling() && s.now.get() < 90.0 { s.turn() }
            let at = s.g.world.here();
            assert!((at[0] - was[0]).hypot(at[2] - was[2]) < 0.5, "{was:?} {at:?}");
            s.stands();
        }
        // a short way has no flight; and a long one is cut short as soon as there is ground
        s.go([500.0, 0.0]);
        assert!(s.off([500.0, 0.0]) < 5.0);
        s.stands();
        let from = s.now.get();
        s.a.go(&mut s.g.world, [8500.0, 0.0]);
        while s.a.traveling() { s.a.key(&mut s.g.world, "Space", false); s.turn(); assert!(s.now.get() < from + 9.0) }
        assert!(s.now.get() - from < 2.6 && s.off([8500.0, 0.0]) < 5.0, "{}", s.now.get() - from);
        s.stands();
    }
}
