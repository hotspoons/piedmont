//! A flat map made here, with what a test puts on it, and missiles that are really fired.
#![allow(dead_code)]
use piedmont_engine::{car::V, files::{Files, Work}, modes::place::From, parked::{Group, Parked}, site::{Beside, Ground, Site}, solid::{foot, Posts, Yonder}, stand::{Made, Post}, wreck::tree, Game, Start};
use std::collections::VecDeque;
pub const F: f64 = 1.0 / 60.0;

/// a picture without any colour: heights that are all the lowest
pub fn png(n: u32) -> Vec<u8> {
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
pub struct Flat(VecDeque<Ground>, Vec<u8>);
impl Files<Ground> for Flat {
    fn want(&mut self, w: Work<Ground>) { let b = if w.name.is_some() { self.1.clone() } else { vec![] }; self.0.push_back(w.make(Ok(b)).finish()) }
    fn arrived(&mut self, _: bool) -> Option<Ground> { self.0.pop_front() }
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Kind { Tree, Pole, Car, Person, House }
pub use Kind::*;
pub struct Field { pub g: Game, pub posts: Vec<Post>, pub cars: Vec<Parked>, pub thrown: bool, /** nobody has parked yet: they come when this is over */ pub early: bool, /** no tile says what stands on it: it is far ground, and one has to ask */ pub far: bool }
impl Field {
    /// Five flat tiles a side, each about a kilometre wide, the player in the middle, and one of these at each place, metres east and south.
    pub fn new(all: &[(Kind, [f64; 2])]) -> Field { Field::full(all, vec![]) }
    /// the same before anybody has parked: `early` says until when
    pub fn early(all: &[(Kind, [f64; 2])]) -> Field { Field::begun(all, vec![], false) }
    /// the same, where only whoever draws knows of the trees
    pub fn yonder(all: &[(Kind, [f64; 2])]) -> Field { Field::begun(all, vec![], true) }
    /// and trees at these places as well
    pub fn full(all: &[(Kind, [f64; 2])], wood: Vec<[f64; 2]>) -> Field { Field::with(all, wood.into_iter().map(|at| oak(at, 0.2)).collect()) }
    /// and these, whose feet are put on the ground
    pub fn with(all: &[(Kind, [f64; 2])], more: Vec<Post>) -> Field { let mut f = Field::begun(all, more, false); f.early = false; for _ in 0..5 { f.turn() } f }
    fn begun(all: &[(Kind, [f64; 2])], more: Vec<Post>, far: bool) -> Field {
        let list: Vec<_> = (0..25).map(|i| serde_json::json!({ "z": 14, "x": 9400 + i % 5, "y": 4640 + i / 5, "dem": { "zmin": 20, "zscale": 1 }, "naip": false })).collect();
        let b = piedmont_core::geo::tile_bounds(14, 9402, 4642);
        let houses: Vec<_> = all.iter().filter(|a| a.0 == House).map(|(_, [x, z])| serde_json::json!({ "ring": [[x - 6.0, -z - 6.0], [x + 6.0, -z - 6.0], [x + 6.0, -z + 6.0], [x - 6.0, -z + 6.0]], "height_m": 9.0, "area_m2": 144.0 })).collect();
        let m = serde_json::json!({ "slug": "x", "bbox": [-2500, -2500, 2500, 2500], "frame": { "anchor": { "lon": (b[0] + b[2]) / 2.0, "lat": (b[1] + b[3]) / 2.0, "h": 0 } }, "buildings": houses, "layers": { "pyramid": { "dir": "pyr", "zmax": 14, "zmin": 14, "list": list } } });
        let p = png(64);
        let head = format!(r#"{{"rev":1,"files":{{"dem.png":[0,{}]}}}}"#, p.len());
        let site = Site::read(m.to_string(), Beside { bridges: None, outer: None }, Box::new(Flat(VecDeque::new(), [&(head.len() as u32).to_le_bytes()[..], head.as_bytes(), &p].concat()))).unwrap();
        let mut g = Game::new(Start { traffic: 0, at: Some([if all.iter().any(|a| a.1[1].abs() < 20.0) { 40.0 } else { 0.0 }, 0.0]), ..Start::default() }, Some(site)).unwrap();
        // (a tree is as strong as its wood: whether a missile got there is seen by its lying down. How many a trunk is to take by its
        // width is asked by the tests that are about it)
        g.world.solid.wreck.numbers.twice = 300.0;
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
        let mut f = Field { g, posts, cars, thrown: false, early: true, far };
        for _ in 0..5 { f.turn() }
        f
    }
    /// one picture; what stands on a new tile is there with it
    pub fn turn(&mut self) {
        for t in self.g.world.site.as_ref().unwrap().tiles.values() {
            if !self.far && t.posts.get().is_none() { let _ = t.posts.set(Posts::of(self.posts.iter().filter(|p| t.ground(p.at[0], p.at[1]).is_some()).copied().collect())); }
            if !self.early && t.cars.get().is_none() { let _ = t.cars.set(self.cars.iter().filter(|c| t.ground(c.at[0], c.at[2]).is_some()).map(|c| Group { mid: [c.at[0], c.at[2]], r: 3.0, cars: vec![c.clone()] }).collect()); }
        }
        let y = &mut self.g.world.site.as_mut().unwrap().yonder;
        for c in std::mem::take(&mut y.asked) { let [lo, hi] = Yonder::square(c); y.had.insert(c, self.posts.iter().filter(|p| (0..2).all(|i| p.at[i] >= lo[i] && p.at[i] < hi[i])).copied().collect()); }
        self.g.frame(F);
        // (one that is thrown straight up comes down where it stood)
        let w = &self.g.world;
        for l in w.standing.loose.values() { if (0..3).map(|i| (l.at[i] - l.car.at[i]).powi(2)).sum::<f64>().sqrt() > 0.5 { self.thrown = true } }
    }
    /// in the air there, and it stays there or goes on north at `fast`, m/s
    pub fn hang(&mut self, at: V, fast: f64) {
        if self.g.world.mode() != "helicopter" { self.g.world.set_mode("helicopter", Some(From { at, yaw: 0.0, vel: [0.0; 3], exact: true })).unwrap() }
        let r = self.g.world.rider.as_mut().unwrap();
        r.moved = true;
        (r.state.at, r.state.yaw, r.state.roll, r.state.pitch, r.state.vel, r.state.speed, r.state.grounded) = (at, 0.0, 0.0, 0.0, [0.0, 0.0, -fast], fast, false);
    }
    pub fn ground(&self, [x, z]: [f64; 2]) -> f64 { self.g.world.ground(x, z).unwrap() }
    /// Fires at a place from where the player is, and goes on until it has gone off, or 14 s. Where that was.
    pub fn fire(&mut self, to: V, fast: f64) -> Option<V> {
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
    pub fn hit(&self, k: Kind, at: [f64; 2], landed: Option<V>) -> bool {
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
pub fn oak(at: [f64; 2], r: f64) -> Post { Post { tree: 8.0 + r * 25.0, ..Post::new(at, 0.0, r, 5.0).breaks(tree(r, 1.4) / 1000.0, 1400.0 * r * r * 20.0).of(Made::Wood) } }
/// where on it one aims
pub fn aim(k: Kind) -> f64 { match k { House => 5.0, Person | Car => 0.6, _ => 0.4 } }

