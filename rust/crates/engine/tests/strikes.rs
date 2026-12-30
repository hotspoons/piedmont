//! What is fired from far off does the same as what is fired from near by: a tree, a pole, a parked car, somebody and a
//! house, shot at from a car and from a helicopter, low and high, flat and straight down, hovering and fast, and after a
//! long flight. The map is flat and made here. The same on a real map, with traffic, is app/tests/strikes.rs.
use piedmont_engine::{car::V, files::{Files, Work}, modes::place::From, parked::{Group, Parked}, site::{Beside, Ground, Site}, solid::{foot, Posts}, stand::{Made, Post}, wreck::tree, Game, Start};
use std::collections::VecDeque;
const F: f64 = 1.0 / 60.0;

/// a picture without any colour: heights that are all the lowest
fn png(n: u32) -> Vec<u8> {
    let crc = |b: &[u8]| !b.iter().fold(!0u32, |c, b| (0..8).fold(c ^ u32::from(*b), |c, _| if c & 1 == 1 { c >> 1 ^ 0xedb8_8320 } else { c >> 1 }));
    let rows = vec![0u8; (n * (n * 3 + 1)) as usize];
    let len = rows.len() as u16;
    let mut z = vec![0x78, 1, 1];
    z.extend(len.to_le_bytes()); z.extend((!len).to_le_bytes()); z.extend(&rows);
    z.extend(((u32::from(len) % 65_521) << 16 | 1).to_be_bytes());
    let mut out = b"\x89PNG\r\n\x1a\n".to_vec();
    let head = [&n.to_be_bytes()[..], &n.to_be_bytes(), &[8, 2, 0, 0, 0]].concat();
    for (kind, b) in [(b"IHDR", head), (b"IDAT", z), (b"IEND", vec![])] { let all = [&kind[..], &b].concat(); out.extend((b.len() as u32).to_be_bytes()); out.extend(&all); out.extend(crc(&all).to_be_bytes()) }
    out
}
/// every file is a flat tile
struct Flat(VecDeque<Ground>, Vec<u8>);
impl Files<Ground> for Flat {
    fn want(&mut self, w: Work<Ground>) { let b = if w.name.is_some() { self.1.clone() } else { vec![] }; self.0.push_back(w.make(Ok(b)).finish()) }
    fn arrived(&mut self, _: bool) -> Option<Ground> { self.0.pop_front() }
}
#[derive(Clone, Copy, Debug, PartialEq)]
enum Kind { Tree, Pole, Car, Person, House }
use Kind::*;
struct Field { g: Game, posts: Vec<Post>, cars: Vec<Parked>, thrown: bool }
impl Field {
    /// Five flat tiles a side, each about a kilometre wide, the player in the middle, and one of these at each place, metres east and south.
    fn new(all: &[(Kind, [f64; 2])]) -> Field { Field::full(all, vec![]) }
    /// and trees at these places as well
    fn full(all: &[(Kind, [f64; 2])], wood: Vec<[f64; 2]>) -> Field { Field::with(all, wood.into_iter().map(|at| oak(at, 0.2)).collect()) }
    /// and these, whose feet are put on the ground
    fn with(all: &[(Kind, [f64; 2])], more: Vec<Post>) -> Field {
        let list: Vec<_> = (0..25).map(|i| serde_json::json!({ "z": 14, "x": 9400 + i % 5, "y": 4640 + i / 5, "dem": { "zmin": 20, "zscale": 1 }, "naip": false })).collect();
        let b = piedmont_core::geo::tile_bounds(14, 9402, 4642);
        let houses: Vec<_> = all.iter().filter(|a| a.0 == House).map(|(_, [x, z])| serde_json::json!({ "ring": [[x - 6.0, -z - 6.0], [x + 6.0, -z - 6.0], [x + 6.0, -z + 6.0], [x - 6.0, -z + 6.0]], "height_m": 9.0, "area_m2": 144.0 })).collect();
        let m = serde_json::json!({ "slug": "x", "bbox": [-2500, -2500, 2500, 2500], "frame": { "anchor": { "lon": (b[0] + b[2]) / 2.0, "lat": (b[1] + b[3]) / 2.0, "h": 0 } }, "buildings": houses, "layers": { "pyramid": { "dir": "pyr", "zmax": 14, "zmin": 14, "list": list } } });
        let p = png(64);
        let head = format!(r#"{{"rev":1,"files":{{"dem.png":[0,{}]}}}}"#, p.len());
        let site = Site::read(m.to_string(), Beside { bridges: None, outer: None }, Box::new(Flat(VecDeque::new(), [&(head.len() as u32).to_le_bytes()[..], head.as_bytes(), &p].concat()))).unwrap();
        let mut g = Game::new(Start { traffic: 0, at: Some([if all.iter().any(|a| a.1[1].abs() < 20.0) { 40.0 } else { 0.0 }, 0.0]), ..Start::default() }, Some(site)).unwrap();
        g.world.patient = true;
        assert!(g.ready(true).unwrap());
        let y = |x: f64, z: f64| g.world.ground(x, z).unwrap();
        let mut posts: Vec<Post> = all.iter().filter_map(|&(k, at)| match k {
            Tree => { let r = 0.15; Some(Post { tree: 12.0, ..Post::new(at, y(at[0], at[1]), r, 5.0).breaks(tree(r, 1.4) / 1000.0, 1400.0 * r * r * 12.0).of(Made::Wood) }) }
            Pole => Some(Post::new(at, y(at[0], at[1]), 0.14, 8.6).breaks(45.0, 180.0)),
            _ => None,
        }).collect();
        posts.extend(more.into_iter().map(|p| Post { y: y(p.at[0], p.at[1]), ..p }));
        let cars = all.iter().filter(|a| a.0 == Car).map(|(_, [x, z])| Parked { at: [*x, y(*x, *z) + 0.03, *z], turn: [0.0, 0.0, 0.0, 1.0], kind: 1, paint: 0, kerb: None }).collect();
        let mut f = Field { g, posts, cars, thrown: false };
        for _ in 0..5 { f.turn() }
        f
    }
    /// one picture; what stands on a new tile is there with it
    fn turn(&mut self) {
        for t in self.g.world.site.as_ref().unwrap().tiles.values() {
            if t.posts.get().is_none() { let _ = t.posts.set(Posts::of(self.posts.iter().filter(|p| t.ground(p.at[0], p.at[1]).is_some()).copied().collect())); }
            if t.cars.get().is_none() { let _ = t.cars.set(self.cars.iter().filter(|c| t.ground(c.at[0], c.at[2]).is_some()).map(|c| Group { mid: [c.at[0], c.at[2]], r: 3.0, cars: vec![c.clone()] }).collect()); }
        }
        self.g.frame(F);
        // (one that is thrown straight up comes down where it stood)
        let w = &self.g.world;
        for l in w.standing.loose.values() { if (0..3).map(|i| (l.at[i] - l.car.at[i]).powi(2)).sum::<f64>().sqrt() > 0.5 { self.thrown = true } }
    }
    /// in the air there, and it stays there or goes on north at `fast`, m/s
    fn hang(&mut self, at: V, fast: f64) {
        if self.g.world.mode() != "helicopter" { self.g.world.set_mode("helicopter", Some(From { at, yaw: 0.0, vel: [0.0; 3], exact: true })).unwrap() }
        let r = self.g.world.rider.as_mut().unwrap();
        r.moved = true;
        (r.state.at, r.state.yaw, r.state.roll, r.state.pitch, r.state.vel, r.state.speed, r.state.grounded) = (at, 0.0, 0.0, 0.0, [0.0, 0.0, -fast], fast, false);
    }
    fn ground(&self, [x, z]: [f64; 2]) -> f64 { self.g.world.ground(x, z).unwrap() }
    /// Fires at a place from where the player is, and goes on until it has gone off, or 14 s. Where that was.
    fn fire(&mut self, to: V, fast: f64) -> Option<V> {
        let was = self.g.world.arms.landed;
        let (mut at, air) = (self.g.world.here(), self.g.world.rider.is_some());
        let own = self.g.world.barrels(true)[0].own;
        let from = [at[0], at[1] + if air { 0.0 } else { 1.6 }, at[2]];
        // (as fast as it goes, and as far up as it falls on the way)
        let mut up = 0.0;
        let mut dir = [0.0; 3];
        let mut carry = 0.0;
        for _ in 0..8 {
            let d = [to[0] - from[0], to[1] + up - from[1], to[2] - from[2]];
            let l = d.iter().map(|v| v * v).sum::<f64>().sqrt();
            dir = d.map(|v| v / l);
            carry = (-dir[2] * fast).max(0.0);
            up = 1.25 * (l / (120.0 + carry)).powi(2);
        }
        self.g.world.launch(from, dir, carry, 3000.0, own);
        for _ in 0..840 {
            if air { at[2] -= fast * F; self.hang(at, fast) }
            self.turn();
            if self.g.world.arms.landed > was { return self.g.world.arms.last }
        }
        None
    }
    /// did it do anything to what stands there?
    fn hit(&self, k: Kind, at: [f64; 2], landed: Option<V>) -> bool {
        let w = &self.g.world;
        match k {
            Tree | Pole => w.solid.gone.contains(&foot(at)),
            Car => self.thrown,
            // (one who is killed is soon taken away where nobody looks)
            Person => w.people.all.is_empty() || w.people.all.iter().any(|p| p.body.health < 100.0 || p.body.floored()),
            // (at its wall or on its roof, and not on the ground behind)
            House => landed.is_some_and(|p| (p[0] - at[0]).abs() < 6.5 && (p[2] - at[1]).abs() < 8.8 && p[1] > self.ground(at) + 1.5),
        }
    }
}
/// a tree of hard wood, its trunk so thick, m from the middle to the bark
fn oak(at: [f64; 2], r: f64) -> Post { Post { tree: 8.0 + r * 25.0, ..Post::new(at, 0.0, r, 5.0).breaks(tree(r, 1.4) / 1000.0, 1400.0 * r * r * 20.0).of(Made::Wood) } }
/// where on it one aims
fn aim(k: Kind) -> f64 { match k { House => 5.0, Person | Car => 0.6, _ => 0.4 } }

#[test]
fn a_missile_does_the_same_from_wherever_it_is_fired() {
    let mut bad = vec![];
    let mut n = 0;
    let mut one = |k: Kind, what: String, off: f64, high: Option<f64>, fast: f64| {
        let at = [0.0, -off];
        let mut f = Field::new(&[(k, at)]);
        if let Some(h) = high { let y = f.ground([0.0, 0.0]) + h; for _ in 0..20 { f.hang([0.0, y, 0.0], 0.0); f.turn() } }
        if k == Person { f.g.world.people.stand(at, 0.0); }
        let to = [at[0], f.ground(at) + aim(k), at[1]];
        let landed = f.fire(to, fast);
        for _ in 0..40 { if high.is_some() { let p = f.g.world.here(); f.hang(p, 0.0) } f.turn() }
        n += 1;
        if !f.hit(k, at, landed) { bad.push(format!("{k:?} {what}, {off:.0} m off: it went off at {landed:.0?}")) }
    };
    for k in [Tree, Pole, Car, Person, House] {
        for off in [30.0, 55.0, 90.0, 110.0, 200.0, 400.0] { if k != Person || off < 130.0 { one(k, "from a car".into(), off, None, 0.0) } }
        for h in [20.0, 60.0, 150.0, 300.0] { for steep in [12.0f64, 30.0, 50.0, 88.0] { for fast in [0.0, 70.0] {
            let off = h / steep.to_radians().tan();
            // (nobody is about on foot further off than that)
            if off > 900.0 || k == Person && off > 130.0 { continue }
            one(k, format!("from {h} m up, {steep} degrees down, at {fast} m/s"), off, Some(h), fast)
        } } }
    }
    assert!(bad.is_empty(), "{} of {n} did nothing:\n{}", bad.len(), bad.join("\n"));
}
#[test]
fn a_round_does_the_same_from_the_air() {
    let mut bad = vec![];
    for (h, off) in [(5.0, 30.0), (5.0, 100.0), (20.0, 150.0), (60.0, 60.0), (100.0, 130.0), (150.0, 5.0)] { for k in [Pole, Car, House] {
        let at = [0.0, -off];
        let mut f = Field::new(&[(k, at)]);
        let y = f.ground([0.0, 0.0]) + h;
        for _ in 0..20 { f.hang([0.0, y, 0.0], 0.0); f.turn() }
        let own = f.g.world.barrels(false)[0].own;
        let d = [0.0, f.ground(at) + 1.0 - y, -off];
        let l = d.iter().map(|v| v * v).sum::<f64>().sqrt();
        let met = f.g.world.bullet([0.0, y, 0.0], d.map(|v| v / l), 180.0, 7.0, 0.12, own);
        use piedmont_engine::arms::What;
        let good = met.is_some_and(|m| (m.0 == if k == Car { What::Car } else { What::Thing }) && (m.1[2] - at[1]).abs() < 7.0);
        if !good { bad.push(format!("{k:?} from {h} m up, {off} m off: {met:?}")) }
    } }
    assert!(bad.is_empty(), "{}", bad.join("\n"));
}
/// Minutes of it: two kilometres of poles and trees shot at one after the other, at a slant, and the last as well as the first.
#[test]
fn and_after_a_long_flight() { for off in [40.0, 140.0] { long(off) } }
fn long(off: f64) {
    let all: Vec<(Kind, [f64; 2])> = (0..160).map(|i| (if i % 2 == 0 { Tree } else { Pole }, [f64::from(i % 5) * 14.0, 900.0 - f64::from(i) * 12.0])).collect();
    let mut f = Field::new(&all);
    let mut bad = vec![];
    for (i, (k, at)) in all.iter().enumerate() {
        let y = f.ground([0.0, 0.0]) + 70.0;
        for _ in 0..10 { f.hang([0.0, y, at[1] + off], 0.0); f.turn() }
        let to = [at[0], f.ground(*at) + 0.4, at[1]];
        let landed = f.fire(to, 0.0);
        if !f.hit(*k, *at, landed) { bad.push((i, *k, landed)) }
        // (what fell lies on the ground, and not under it)
        let w = &f.g.world;
        for p in &w.solid.wreck.all { let q = w.lies(p).translation; let g = w.ground(q.x.into(), q.z.into()).unwrap(); assert!(f64::from(q.y) > g - 1.0, "shot {i}: a piece is {:.1} m under the ground, {:.0} m off", g - f64::from(q.y), (f64::from(q.z) - w.here()[2]).abs()) }
        // (one more for a step, and a shot may break what stands beside it)
        assert!(w.solid.wreck.all.len() <= 64);
    }
    assert!(bad.is_empty(), "{off} m off: {} of {} did nothing, the first {:?}", bad.len(), all.len(), bad[0]);
}
/// The key fires at what is in the middle of the picture, however far that is.
#[test]
fn it_lands_where_one_looks() {
    // (at 85 degrees the craft itself is in the middle of the picture, and one looks past it)
    let mut bad = vec![];
    for h in [20.0, 60.0, 150.0, 300.0] { for steep in [12.0f64, 30.0, 50.0, 70.0, 85.0] { for fast in [0.0, 60.0] {
        let off = h / steep.to_radians().tan();
        if off > 900.0 { continue }
        let mut f = Field::new(&[]);
        let y = f.ground([0.0, 0.0]) + h;
        for _ in 0..20 { f.hang([0.0, y, 0.0], 0.0); f.turn() }
        let to = [0.0, f.ground([0.0, -off]), -off];
        // the eye is behind and above it, as the view from outside has it
        let c = &mut f.g.world.camera;
        (c.taken, c.eye, c.at) = (true, [0.0, y + 4.0, 13.0], to);
        f.hang([0.0, y, 0.0], fast);
        f.g.world.input.press("KeyX");
        f.turn();
        f.g.world.input.release("KeyX");
        assert_eq!(f.g.world.arms.fired, 1);
        let mut at = [0.0, y, 0.0];
        for _ in 0..840 { at[2] -= fast * F; f.hang(at, fast); f.turn(); if f.g.world.arms.landed > 0 { break } }
        let l = f.g.world.arms.last;
        let miss = l.map_or(f64::MAX, |l| (l[0] - to[0]).hypot(l[2] - to[2]));
        if miss > 4.0 { bad.push(format!("from {h} m up, {steep} degrees down, at {fast} m/s, {off:.0} m off: {miss:.0} m beside")) }
    } } }
    assert!(bad.is_empty(), "{}", bad.join("\n"));
}
/// Where the ground is still the coarse one, further off than anything is solid.
#[test]
fn on_ground_that_is_not_fine_yet() {
    for k in [Tree, Pole, Car] {
        let at = [0.0, -1250.0];
        let mut f = Field::new(&[(k, at)]);
        let y = f.ground([0.0, 0.0]) + 300.0;
        for _ in 0..20 { f.hang([0.0, y, 0.0], 0.0); f.turn() }
        assert!(!f.g.world.site.as_ref().unwrap().fine(at[0], at[1]), "it is as fine as it gets there");
        let to = [at[0], f.ground(at) + aim(k), at[1]];
        let landed = f.fire(to, 0.0);
        for _ in 0..120 { f.hang([0.0, y, 0.0], 0.0); f.turn() }
        assert!(f.hit(k, at, landed), "{k:?}: {landed:?}");
        // (and what was thrown lies on that ground)
        for l in f.g.world.standing.loose.values() { let g = f.ground([l.at[0], l.at[2]]); assert!(l.at[1] > g - 0.5 && l.at[1] < g + 12.0, "{:?} over {g}", l.at) }
    }
}
/// Eighty of them in the air at once, from 300 m up into a wood of forty thousand trees: what is solid does not grow with
/// the wood nor with how many were fired, and a picture does not wait.
#[test]
fn many_at_once_from_high_up() {
    let mut g = Field::full(&[], (0..200).flat_map(|i| (0..200).map(move |k| [f64::from(i) * 6.0 - 600.0, f64::from(k) * -6.0 - 60.0])).collect());
    let y = g.ground([0.0, 0.0]);
    let known: usize = g.g.world.site.as_ref().unwrap().tiles.values().filter_map(|t| t.posts.get()).map(Posts::len).sum();
    println!("{known} trees");
    for _ in 0..20 { g.hang([0.0, y + 300.0, 0.0], 0.0); g.turn() }
    let own = g.g.world.barrels(true)[0].own;
    let (mut most, mut ms) = (0, vec![]);
    for i in 0..80 {
        let to = [f64::from(i % 10) * 110.0 - 500.0, y, -120.0 - f64::from(i / 10) * 130.0];
        let d = [to[0], -300.0, to[2]];
        let l = d.iter().map(|v| v * v).sum::<f64>().sqrt();
        g.g.world.launch([0.0, y + 300.0, 0.0], d.map(|v| v / l), 0.0, 3000.0, own);
    }
    for _ in 0..840 {
        g.hang([0.0, y + 300.0, 0.0], 0.0);
        let now = std::time::Instant::now();
        g.g.frame(F);
        ms.push(now.elapsed().as_secs_f64() * 1e3);
        most = most.max(g.g.world.solid.posts());
    }
    ms.sort_by(f64::total_cmp);
    println!("{most} trees solid at most, {} landed, {} fell; ms a picture: {:.2} in the middle, {:.2} at 99 %, {:.2} at most", g.g.world.arms.landed, g.g.world.solid.gone.len(), ms[420], ms[831], ms[839]);
    assert!(known > 30_000 && g.g.world.arms.landed == 80 && g.g.world.solid.gone.len() > 200);
    // (64 squares of 16 m that were fired into, and those round the player)
    assert!(most < 2000, "{most}");
}
/// What becomes solid stands where it stands from the first moment: nothing is ever in the middle of the map, where the
/// bodies of all that does not move are, not until the next step either.
#[test]
fn nothing_stands_in_the_middle_of_the_map() {
    use piedmont_engine::{physics::{ground_query, only, Layer}, rapier3d::prelude::Pose};
    let look = |f: &Field, when: &str, least: usize| {
        let p = &f.g.world.physics;
        for (_, c) in p.colliders.iter() {
            let b = &p.bodies[c.parent().unwrap()];
            let to = *b.position() * c.position_wrt_parent().copied().unwrap_or(Pose::IDENTITY);
            assert!((c.position().translation - to.translation).length() < 1e-3, "{when}: it is at {:?}, and belongs at {:?}", c.position().translation, to.translation);
        }
        // (and that is where it is met)
        let y = f.ground([0.0, 0.0]);
        for (x, z) in [(0.0, 0.0), (0.1, 0.1), (-0.1, 0.1)] { assert_eq!(p.ray([x, y + 60.0, z], [0.0, -1.0, 0.0], 59.0, only(Layer::Structure), None).map(|h| h.0), None, "{when}") }
        let all: Vec<_> = f.posts.iter().filter(|q| p.ray([q.at[0], q.y + 20.0, q.at[1]], [0.0, -1.0, 0.0], 19.0, only(Layer::Structure), None).is_some()).collect();
        assert!(all.len() >= least, "{when}: {} are met of {}", all.len(), f.posts.len());
        // (the ground is solid round the player)
        let [x, _, z] = f.g.world.here();
        let y = f.ground([x, z]);
        assert!(p.ray([x, y + 60.0, z], [0.0, -1.0, 0.0], 70.0, ground_query(), None).is_some_and(|h| (h.0 - 60.0).abs() < 0.1), "{when}: the ground");
    };
    let mut f = Field::new(&[(Tree, [20.0, -30.0]), (Pole, [-25.0, 30.0]), (House, [40.0, -60.0]), (Car, [15.0, 30.0]), (Pole, [300.0, 300.0]), (Tree, [310.0, 300.0]), (Car, [300.0, 306.0])]);
    look(&f, "at first", 2);
    // no step is made from here on
    f.g.world.paused = true;
    let steps = f.g.world.steps;
    let y = f.ground([300.0, 290.0]);
    f.g.world.plant(&Post { run: [1.5, 0.0], ..Post::new([5.0, 5.0], y, 0.2, 0.9) });
    look(&f, "planted", 2);
    let w = &mut f.g.world;
    w.car.as_mut().unwrap().place(&mut w.physics, [-10.0, y + 1.0, 10.0], 1.0);
    look(&f, "a car that is put somewhere", 2);
    f.g.world.blast([300.0, y, 300.0], piedmont_engine::arms::Blast { reach: 5.0, push: 0.0, lift: 0.0, harm: 0.0, energy: 0.0 });
    look(&f, "far off, where something went off", 3);
    f.hang([290.0, y + 5.0, 290.0], 0.0);
    for _ in 0..200 { f.turn() }
    look(&f, "after one went there", 2);
    assert_eq!(f.g.world.steps, steps);
}
/// How many missiles a trunk takes, each right into it: a small one goes with the first, just about any with the second,
/// and only the very thickest there are take a third.
#[test]
fn two_direct_hits_fell_just_about_any_tree() {
    let mut say = vec![];
    for (r, most) in [(0.1, 1), (0.3, 1), (0.45, 1), (0.6, 2), (0.75, 2), (0.9, 3)] { for (h, off) in [(0.0, 60.0), (60.0, 80.0), (250.0, 200.0)] {
        let at = [0.0, -off];
        let mut f = Field::with(&[], vec![oak(at, r)]);
        let hover = f.ground([0.0, 0.0]) + h;
        if h > 0.0 { for _ in 0..20 { f.hang([0.0, hover, 0.0], 0.0); f.turn() } }
        let mut n = 0;
        while !f.g.world.solid.gone.contains(&foot(at)) && n < 9 {
            n += 1;
            let to = [at[0], f.ground(at) + 1.2, at[1]];
            f.fire(to, 0.0);
            // (a scar for each that did not fell it, and none when it lies)
            let left = f.g.world.solid.wreck.scars.len();
            assert_eq!(left, usize::from(!f.g.world.solid.gone.contains(&foot(at))));
        }
        say.push(format!("{:.0} cm through, from {h} m up: {n}", r * 200.0));
        assert!(n <= most && (r < 0.7 || n > 1), "{}", say.join("\n"));
    } }
    println!("{}", say.join("\n"));
}
/// It is remembered by where the tree stands: also when the player was so far off that its ground was let go. Those round
/// about that were not reached are as they were.
#[test]
fn a_tree_remembers_what_hit_it_when_one_comes_back() {
    let at = [0.0, -80.0];
    let mut f = Field::with(&[], vec![oak(at, 0.75), oak([30.0, -80.0], 0.75)]);
    let y = f.ground([0.0, 0.0]);
    let hold = |f: &Field, i: usize| f.g.world.holds(&f.posts[i]) / f.posts[i].hold;
    for _ in 0..20 { f.hang([0.0, y + 40.0, 0.0], 0.0); f.turn() }
    let to = [at[0], y + 1.2, at[1]];
    f.fire(to, 0.0);
    let left = hold(&f, 0);
    assert!(left > 0.2 && left < 0.7 && hold(&f, 1) == 1.0, "{left}");
    for i in 0..400 { f.hang([f64::from(i.min(300)) * 8.0, y + 60.0, 0.0], 0.0); f.turn() }
    assert!(!f.g.world.site.as_ref().unwrap().fine(at[0], at[1]) && f.g.world.solid.posts() == 0, "it is still there");
    assert_eq!(hold(&f, 0), left);
    for _ in 0..60 { f.hang([0.0, y + 40.0, 0.0], 0.0); f.turn() }
    f.fire(to, 0.0);
    assert!(f.g.world.solid.gone.contains(&foot(at)) && f.g.world.solid.wreck.scars.is_empty());
}
/// Only what was hit is kept, and no more of it than there is room for: the one hit longest ago is whole again.
#[test]
fn what_is_remembered_has_a_limit() {
    use piedmont_engine::{arms::Blast, wreck::SCARS};
    let at = |i: usize| [(i % 60) as f64 * 8.0 - 240.0, (i / 60) as f64 * -8.0 - 40.0];
    let n = SCARS + 200;
    let mut f = Field::with(&[], (0..n).map(|i| oak(at(i), 0.75)).collect());
    let b = Blast { reach: 4.0, push: 0.0, lift: 0.0, harm: 0.0, energy: 5e6 };
    for i in 0..n {
        let p = f.posts[i];
        f.g.world.blast([p.at[0] + 1.0, p.y + 1.0, p.at[1]], b);
        assert_eq!(f.g.world.solid.wreck.scars.len(), (i + 1).min(SCARS));
    }
    let whole: Vec<usize> = (0..n).filter(|i| f.g.world.holds(&f.posts[*i]) == f.posts[*i].hold).collect();
    assert_eq!(whole, (0..200).collect::<Vec<_>>());
    // (a shove that brings nothing to bear leaves nothing, and neither does what is next to nothing)
    let mut f = Field::with(&[], vec![oak([0.0, -40.0], 0.75)]);
    let y = f.posts[0].y + 1.0;
    for energy in [0.0, 1e4] { f.g.world.blast([1.0, y, -40.0], Blast { energy, ..b }); }
    assert!(f.g.world.solid.wreck.scars.is_empty());
}
