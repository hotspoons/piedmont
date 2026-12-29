//! What stands in a room, by rule (`interiors/furnish.ts`): from what it is for, what trades there, its shape, its doors
//! and windows, and a number of the building's own. The same building is furnished the same way every time. A room of a
//! kind says what it wants, in order of need; `Floor` finds each thing a place, clear of all that is there already;
//! things.rs makes boxes of it.
use super::{partitions::{Part, DOORWAY}, plan::{Room, Rooms, Use}, stairs::LANDING, things::Kind};
use crate::building::P;
use piedmont_core::Long;
use piedmont_engine::{doors::Kind as Hung, files::breath, plan::{area, from_ring, within}};

/// `at`: the middle of its back, on the floor; `f`: the way it faces; `size`: across its front, front to back, and high; `solid`: is it walked round
#[derive(Clone, Copy, Debug)]
pub struct Thing { pub what: Kind, pub at: P, pub z: f64, pub f: P, pub size: [f64; 3], pub seed: f64, pub solid: bool }
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Trade { Food, Clothes, Eat, Bar, Hair, Desk, Goods, Plain }
/// `kinds`: as `shop=bakery`; plain when nobody has said
pub fn trade<'a>(kinds: impl Iterator<Item = &'a str>) -> Trade {
    for k in kinds {
        let Some((key, v)) = k.split_once('=') else { continue };
        let one = |l: &str| l.split(' ').any(|w| v.starts_with(w));
        return match key {
            "shop" if one("supermarket convenience grocery greengrocer bakery deli butcher alcohol wine beverages pet") => Trade::Food,
            "amenity" if one("pharmacy fuel") => Trade::Food,
            "shop" if one("clothes shoes boutique fashion jewelry bag sports tailor dry_cleaning laundry") => Trade::Clothes,
            "amenity" if one("restaurant cafe fast_food ice_cream food_court") => Trade::Eat,
            "shop" if one("coffee tea") => Trade::Eat,
            "amenity" if one("bar pub nightclub biergarten") => Trade::Bar,
            "shop" if one("hairdresser beauty massage tattoo cosmetics nails") => Trade::Hair,
            "office" => Trade::Desk,
            "amenity" if one("bank clinic dentist doctors post_office veterinary school college university townhall police courthouse library") => Trade::Desk,
            "shop" if one("travel_agency estate_agent copyshop mobile_phone optician") => Trade::Desk,
            "shop" => Trade::Goods,
            _ => continue,
        };
    }
    Trade::Plain
}
/// 0 to 1 out of another number and a step: a new rule does not move what was there before it
pub fn roll(seed: f64, k: f64) -> f64 { let s = (seed * 127.1 + k * 311.7).sin() * 43758.5453; s - s.floor() }

/// a box on the floor: its middle, the way across it, its half sizes, and from how high to how high
#[derive(Clone, Copy)]
struct Lies { c: P, a: P, h: P, z: P }
impl Lies {
    fn of(at: P, f: P, w: f64, d: f64, pad: f64) -> Lies { Lies { c: [at[0] + f[0] * d / 2.0, at[1] + f[1] * d / 2.0], a: [f[1], -f[0]], h: [w / 2.0 + pad, d / 2.0 + pad], z: [0.0, f64::MAX] } }
    fn on(&self, p: P) -> P { let d = [p[0] - self.c[0], p[1] - self.c[1]]; [(d[0] * self.a[0] + d[1] * self.a[1]).abs(), (d[1] * self.a[0] - d[0] * self.a[1]).abs()] }
    fn meets(&self, o: &Lies) -> bool {
        let d = [o.c[0] - self.c[0], o.c[1] - self.c[1]];
        [self, o].iter().all(|q| [q.a, [-q.a[1], q.a[0]]].iter().all(|u| {
            let reach = |p: &Lies| p.h[0] * (p.a[0] * u[0] + p.a[1] * u[1]).abs() + p.h[1] * (p.a[0] * u[1] - p.a[1] * u[0]).abs();
            (d[0] * u[0] + d[1] * u[1]).abs() < reach(self) + reach(o) - 1e-6
        }))
    }
}
/// `front`: kept clear before it; `up`: hung this high
#[derive(Clone, Copy)]
struct Ask { w: f64, d: f64, h: f64, front: f64, up: f64, solid: bool }
const fn ask(w: f64, d: f64, h: f64) -> Ask { Ask { w, d, h, front: 0.0, up: 0.0, solid: true } }
impl Ask {
    const fn front(self, front: f64) -> Ask { Ask { front, ..self } }
    const fn hung(self, up: f64) -> Ask { Ask { up, solid: false, ..self } }
}
/// how much a place is worth, least first
type Cost<'a> = &'a dyn Fn(P) -> f64;
const ANY: Cost<'static> = &|_| 0.0;
struct Side { a: P, u: P, len: f64, f: P }
/// One room's floor, and what is on it already.
struct Floor<'a> { it: &'a Rooms, k: usize, room: &'a Room, ring: Vec<P>, not: Vec<Vec<P>>, seed: f64, most: usize, area: f64, door: P, along: P, walls: Vec<Side>, taken: Vec<Lies>, keep: Vec<Lies>, things: Vec<Thing> }
fn sides(ring: &[P]) -> impl Iterator<Item = Side> + '_ { (0..ring.len()).map(|i| { let (a, c) = (ring[i], ring[(i + 1) % ring.len()]); let len = (c[0] - a[0]).long(c[1] - a[1]).max(1e-9); let u = [(c[0] - a[0]) / len, (c[1] - a[1]) / len]; Side { a, u, len, f: [-u[1], u[0]] } }) }
impl<'a> Floor<'a> {
    /// `part`: only this much of a room that is divided
    fn new(it: &'a Rooms, k: usize, seed: f64, most: usize, part: Option<&[P]>) -> Self {
        let room = &it.rooms[k];
        let ring = part.unwrap_or(&room.ring).to_vec();
        // the garage stands in a corner of the house's own outline
        let mut not = room.holes.clone();
        not.extend(it.rooms.iter().enumerate().filter(|(i, q)| *i != k && q.level == room.level && q.ring.len() == 4 && within(&ring, (q.ring[0][0] + q.ring[2][0]) / 2.0, (q.ring[0][1] + q.ring[2][1]) / 2.0)).map(|q| q.1.ring.clone()));
        let walls: Vec<Side> = sides(&ring).filter(|s| s.len > 0.5).collect();
        let along = walls.iter().fold((0.0, [0.0, 1.0]), |b, s| if s.len > b.0 { (s.len, s.f) } else { b }).1;
        let (mut keep, mut ways) = (vec![], vec![]);
        // the doorways in its thin walls, and room to walk through them on both sides
        for w in room.split.iter().flat_map(|s| &s.walls) { for t in &w.doors {
            let l = (w.b[0] - w.a[0]).long(w.b[1] - w.a[1]);
            let u = [(w.b[0] - w.a[0]) / l, (w.b[1] - w.a[1]) / l];
            let at = [w.a[0] + u[0] * t, w.a[1] + u[1] * t];
            if [-0.3, 0.3].iter().any(|o| within(&ring, at[0] - u[1] * o, at[1] + u[0] * o)) { ways.push(at) }
            let f = [-u[1], u[0]];
            keep.push(Lies::of([at[0] - f[0], at[1] - f[1]], f, DOORWAY.w + 0.1, 2.0, 0.0));
        } }
        // and the open ends of a passage
        for (_, r) in room.split.iter().flat_map(|s| &s.parts).filter(|p| p.0 == Part::Passage) { for s in sides(r).filter(|s| s.len > 0.7 && s.len < 1.8) { keep.push(Lies::of([s.a[0] + s.u[0] * s.len / 2.0 - s.f[0] * 1.1, s.a[1] + s.u[1] * s.len / 2.0 - s.f[1] * 1.1], s.f, s.len, 2.2, 0.0)) } }
        // upstairs one comes in at the head of the stairs, and into one of its rooms by its doorway
        let head = it.stairs.iter().find(|s| s.to == k).map(|s| s.place.on(0.0, s.run + 0.4));
        let door = it.doors.iter().find(|d| d.room == k).map(|d| d.at).or(head.filter(|h| part.is_none_or(|p| within(p, h[0], h[1])))).or(ways.first().copied()).unwrap_or(ring[0]);
        // the flight, the well, and the way round them
        for s in it.stairs.iter().filter(|s| s.from == k || s.to == k) { keep.push(Lies::of(s.place.on(s.place.open * 0.4, -LANDING), s.place.up, s.w + 0.8, s.run + 2.0 * LANDING, 0.0)) }
        // the way between the garage and the house, on this side of it, and its steps
        for q in it.ways.iter().filter(|q| q.from == k || q.to == k) { keep.push(Lies::of(q.at, if q.from == k { q.n.map(|v| -v) } else { q.n }, DOORWAY.w + 0.2, 1.3 + q.steps.len() as f64 * 0.3, 0.0)) }
        // nobody puts a sofa in a doorway; and a garage is for the car first
        for d in it.doors.iter().filter(|d| d.room == k) { let (w, deep) = if d.kind == Hung::Lift { (if d.garage { 2.4 } else { d.w + 0.5 }, 5.2) } else { (d.w + 0.5, 2.0) }; keep.push(Lies::of(d.at, d.n.map(|v| -v), w, deep, 0.0)) }
        Floor { it, k, room, not, seed, most, area: area(&ring).abs(), ring, door, along, walls, taken: vec![], keep, things: vec![] }
    }
    fn near(&self, m: f64) -> impl Fn(P) -> f64 + 'static { let d = self.door; move |p| ((p[0] - d[0]).long(p[1] - d[1]) - m).abs() }
    fn away(&self) -> impl Fn(P) -> f64 + 'static { let d = self.door; move |p| -(p[0] - d[0]).long(p[1] - d[1]) * 0.6 }
    /// is there room for it here, with this much to walk in all round (`side`) and in front of it
    fn free(&self, at: P, f: P, q: &Ask, side: f64) -> bool {
        let b = Lies::of(at, f, q.w, q.d, 0.0);
        let inside = |x: f64, y: f64| within(&self.ring, x, y) && !self.not.iter().any(|n| within(n, x, y));
        let n = b.h.map(|h| (h * 2.0 / 0.6).ceil().max(1.0) as usize);
        for i in 0..=n[0] { for j in 0..=n[1] {
            if i > 0 && j > 0 && i < n[0] && j < n[1] { continue }
            let u = (i as f64 / n[0] as f64 - 0.5) * 2.0 * (b.h[0] + side - 0.02);
            let v = (j as f64 / n[1] as f64 - 0.5) * 2.0 * (b.h[1] - 0.02) + if j == n[1] { side } else if j == 0 { -side } else { 0.0 };
            if !inside(b.c[0] + b.a[0] * u - b.a[1] * v, b.c[1] + b.a[1] * u + b.a[0] * v) { return false }
        } }
        // a corner of the walls that sticks out into it, between the points asked about
        if self.ring.iter().any(|p| { let [u, v] = b.on(*p); u < b.h[0] - 0.02 && v < b.h[1] - 0.02 }) || self.keep.iter().any(|t| b.meets(t)) { return false }
        let wide = Lies::of(at, f, q.w, q.d + q.front, if side > 0.0 { side } else { 0.03 });
        // a picture hangs over a chest and not behind a bookcase
        !self.taken.iter().any(|t| (if q.up > 0.0 { t.z[1] > q.up - 0.05 } else { t.z[0] < q.h }) && wide.meets(t))
    }
    /// can somebody come in at the door and get about, past all of it?
    fn roomy(&self) -> bool {
        const G: f64 = 0.15;
        const R: f64 = 0.28;
        let of = |i: usize, f: fn(f64, f64) -> f64| self.ring.iter().map(|v| v[i]).reduce(f).unwrap_or(0.0);
        let lo = [of(0, f64::min), of(1, f64::min)];
        let n = [0, 1].map(|i| ((of(i, f64::max) - lo[i]) / G).ceil() as usize);
        let solid: Vec<&Lies> = self.taken.iter().zip(&self.things).filter(|t| t.1.solid).map(|t| t.0).collect();
        let (mut free, mut line, mut all) = (vec![0u8; n[0] * n[1]], vec![], 0);
        for c in 0..free.len() {
            let p = [lo[0] + ((c % n[0]) as f64 + 0.5) * G, lo[1] + ((c / n[0]) as f64 + 0.5) * G];
            if !within(&self.ring, p[0], p[1]) || from_ring(&self.ring, p[0], p[1]) < R { continue }
            all += 1;
            if solid.iter().any(|b| { let [u, v] = b.on(p); (u - b.h[0]).max(0.0).long((v - b.h[1]).max(0.0)) < R }) { continue }
            free[c] = 1;
            if (p[0] - self.door[0]).long(p[1] - self.door[1]) < 0.7 { free[c] = 2; line.push(c) }
        }
        let mut k = 0;
        while k < line.len() {
            let (c, i) = (line[k], line[k] % n[0]);
            for e in [(i > 0).then(|| c - 1), (i + 1 < n[0]).then(|| c + 1), c.checked_sub(n[0]), Some(c + n[0])].into_iter().flatten() { if free.get(e) == Some(&1) { free[e] = 2; line.push(e) } }
            k += 1
        }
        line.len() as f64 > (f64::from(all) * 0.5).min(1.6 / (G * G))
    }
    fn put(&mut self, what: Kind, at: P, f: P, q: &Ask) -> Option<Thing> {
        if self.things.len() >= self.most { return None }
        let t = Thing { what, at, z: self.room.floor + q.up, f, size: [q.w, q.d, q.h], seed: roll(self.seed, self.things.len() as f64 + 17.0), solid: q.solid };
        self.things.push(t);
        self.taken.push(Lies { z: [q.up, q.up + q.h], ..Lies::of(at, f, q.w, q.d, 0.0) });
        Some(t)
    }
    /// just there, if there is room
    fn here(&mut self, what: Kind, at: P, f: P, q: &Ask) -> Option<Thing> { if self.free(at, f, q, 0.0) { self.put(what, at, f, q) } else { None } }
    /// back to a wall: the best place on any of them
    fn wall(&mut self, what: Kind, q: Ask, cost: Cost) -> Option<Thing> {
        if self.things.len() >= self.most { return None }
        let (mut best, mut least) = (None, f64::INFINITY);
        for w in &self.walls {
            if w.len < q.w + 0.1 { continue }
            let more = w.len - q.w - 0.08;
            let n = (more / 0.3).floor().clamp(1.0, 40.0);
            for i in 0..=n as usize {
                let t = q.w / 2.0 + 0.04 + more * i as f64 / n;
                let at = [w.a[0] + w.u[0] * t + w.f[0] * 0.03, w.a[1] + w.u[1] * t + w.f[1] * 0.03];
                let c = cost(at) + roll(self.seed, self.things.len() as f64 * 97.0 + w.a[0] + t) * 1.5;
                if c >= least || self.window(at, w, &q) || !self.free(at, w.f, &q, 0.0) { continue }
                (least, best) = (c, Some((at, w.f)))
            }
        }
        best.and_then(|(at, f)| self.put(what, at, f, &q))
    }
    /// does a window look out from behind it
    fn window(&self, at: P, w: &Side, q: &Ask) -> bool {
        let lo = self.room.floor + q.up;
        let hi = lo + q.h;
        self.it.panes.iter().any(|v| v.room == self.k && v.z <= hi - 0.05 && v.z + v.h >= lo && { let d = [v.at[0] - at[0], v.at[1] - at[1]]; (d[0] * w.f[0] + d[1] * w.f[1]).abs() < 0.7 && (d[0] * w.u[0] + d[1] * w.u[1]).abs() < (v.w + q.w) / 2.0 + 0.05 })
    }
    /// out in the room, square to it, with room to walk round
    fn open(&mut self, what: Kind, q: Ask, side: f64, cost: Cost) -> Option<Thing> {
        if self.things.len() >= self.most { return None }
        let of = |i: usize, f: fn(f64, f64) -> f64| self.ring.iter().map(|v| v[i]).reduce(f).unwrap_or(0.0);
        let (lo, hi) = ([of(0, f64::min), of(1, f64::min)], [of(0, f64::max), of(1, f64::max)]);
        let s = f64::max(1.1, ((hi[0] - lo[0]) * (hi[1] - lo[1]) / 400.0).sqrt());
        let (mut all, mut x) = (vec![], lo[0] + s / 2.0);
        while x < hi[0] { let mut y = lo[1] + s / 2.0; while y < hi[1] { if within(&self.ring, x, y) { let c = cost([x, y]) + roll(self.seed, all.len() as f64 + self.things.len() as f64 * 31.0) * 2.0; all.push((c, [x, y])) } y += s } x += s }
        all.sort_by(|a, b| a.0.total_cmp(&b.0));
        let quarter = |f: P| [f[1], -f[0]];
        let first = if roll(self.seed, self.things.len() as f64 + 5.0) < 0.5 { self.along } else { quarter(self.along) };
        for (_, at) in all { for f in [first, quarter(first)] { let p = [at[0] - f[0] * q.d / 2.0, at[1] - f[1] * q.d / 2.0]; if self.free(p, f, &q, side) { return self.put(what, p, f, &q) } } }
        None
    }
    /// the floor in rows, the nearest to the door first: aisles of shelves, tables, desks. `gap` across and along
    fn rows(&mut self, what: Kind, q: Ask, gap: P, most: usize, side: f64) -> usize {
        let [s, c] = self.along;
        let uv: Vec<P> = self.ring.iter().map(|p| [p[0] * c - p[1] * s, p[0] * s + p[1] * c]).collect();
        let of = |i: usize, f: fn(f64, f64) -> f64| uv.iter().map(|v| v[i]).reduce(f).unwrap_or(0.0);
        let (u0, u1, v0, v1, du, dv) = (of(0, f64::min), of(0, f64::max), of(1, f64::min), of(1, f64::max), q.w + gap[0], q.d + gap[1]);
        if (u1 - u0) / du * ((v1 - v0) / dv) > 6000.0 { return 0 }
        let (mut spots, mut u) = (vec![], u0 + side + q.w / 2.0 + 0.1);
        while u + q.w / 2.0 < u1 { let mut v = v0 + side + 0.1; while v + q.d < v1 { let at = [u * c + v * s, v * c - u * s]; spots.push(((at[0] - self.door[0]).long(at[1] - self.door[1]), at)); v += dv } u += du }
        spots.sort_by(|a, b| a.0.total_cmp(&b.0));
        let mut n = 0;
        // a run of shelves stands end to end, so it is the walls and the doors it has to keep clear of
        for (_, at) in spots { if n < most && self.free(at, self.along, &q, if gap[0] > 0.3 { side } else { side.min(0.02) }) && self.put(what, at, self.along, &q).is_some() { n += 1 } }
        n
    }
}

/* ---- what each kind of room wants ---- */
const SHELF: Ask = ask(1.2, 0.42, 1.9).front(0.8);
const TILL: Ask = ask(2.2, 0.65, 1.0).front(1.1);
type R<'a> = &'a (dyn Fn(f64) -> f64 + Sync);
fn far(a: P, b: P) -> f64 { (a[0] - b[0]).long(a[1] - b[1]) }
/// somewhere to sit: a sofa on a rug, a low table, and a telly it looks at
fn sitting(f: &mut Floor, size: f64, cost: Cost) {
    let Some(s) = f.wall(Kind::Sofa, ask(1.9 + 0.3 * size.round(), 0.92, 0.82).front(1.7), cost) else { return };
    let out = |v: f64| [s.at[0] + s.f[0] * v, s.at[1] + s.f[1] * v];
    // (the garage may stand there, behind its wall)
    if f.here(Kind::LowTable, out(1.35), s.f, &ask(1.05, 0.55, 0.42)).is_some() { f.put(Kind::Rug, out(0.7), s.f, &Ask { solid: false, ..ask(s.size[0] + 0.5, 1.7, 0.012) }); }
    f.wall(Kind::Telly, ask(1.4, 0.4, 1.15).front(0.6), &|p| { let d = [p[0] - s.at[0], p[1] - s.at[1]]; let v = d[0] * s.f[0] + d[1] * s.f[1]; (d[1] * s.f[0] - d[0] * s.f[1]).abs() * 1.5 + if v < 2.0 { 20.0 } else { v * 0.3 } });
}
fn home(f: &mut Floor, r: R, single: bool) {
    if f.area < 7.0 { f.wall(Kind::Chest, ask(0.9, 0.45, 0.8), ANY); return }
    let (away, near4) = (f.away(), f.near(4.0));
    let kitchen = f.wall(Kind::Kitchen, ask((f.area.sqrt() * 0.45).clamp(1.8, 3.6), 0.64, 0.92).front(0.9), &away);
    if let Some(k) = kitchen { f.wall(Kind::Fridge, ask(0.8, 0.7, 1.8).front(0.7), &|p| 3.0 * far(p, k.at)); }
    sitting(f, r(1.0), &near4);
    f.open(Kind::Dining, ask(1.5, 0.9, 0.75), 0.95, &|p| kitchen.map_or_else(|| away(p), |k| (far(p, k.at) - 2.4).abs()));
    if single && f.area > 45.0 { if let Some(b) = f.wall(Kind::Bed, ask(1.6, 2.05, 0.95).front(0.6), &away) { f.wall(Kind::Wardrobe, ask(1.2, 0.6, 2.0).front(0.8), &|p| 2.0 * far(p, b.at)); } }
    f.wall(Kind::Bookcase, ask(0.95, 0.32, 1.95).front(0.7), ANY);
    let near = f.near(1.5);
    f.wall(Kind::Chest, ask(1.1, 0.45, 0.8).front(0.6), &near);
    if f.area > 40.0 { f.open(Kind::Armchair, ask(0.85, 0.85, 0.85), 0.6, ANY); }
    f.wall(Kind::Plant, ask(0.45, 0.45, 1.3), ANY);
    if r(2.0) < 0.6 { f.wall(Kind::FloorLamp, ask(0.38, 0.38, 1.6), ANY); }
    for i in 0..2 + (r(3.0) * 3.0) as usize { f.wall(Kind::Picture, ask(0.5 + r(4.0 + i as f64) * 0.5, 0.03, 0.5).hung(1.35), ANY); }
    // the ground floor of a big house is one room here, so what would be its other rooms stands about in it, each group
    // as far as it can be from what is there already
    for i in 0..((f.area - 60.0) / 32.0).clamp(0.0, 6.0) as usize {
        let (v, has) = (r(20.0 + i as f64), f.things.iter().filter(|t| t.solid).map(|t| t.at).collect::<Vec<_>>());
        let cost = |p: P| -1.2 * has.iter().map(|q| far(p, *q)).fold(8.0, f64::min);
        match i % 3 { 0 => sitting(f, v, &cost), 1 => { f.open(Kind::Dining, ask(1.8, 1.0, 0.75), 0.95, &cost); } _ => { f.open(Kind::Armchair, ask(0.85, 0.85, 0.85), 0.6, &cost); } }
        if v < 0.5 { f.wall(Kind::Bookcase, ask(0.95, 0.32, 1.95).front(0.7), &cost) } else { f.wall(Kind::Chest, ask(1.1, 0.45, 0.8).front(0.6), &cost) };
        f.wall(if v < 0.3 || v > 0.8 { Kind::Plant } else { Kind::FloorLamp }, ask(0.42, 0.42, 1.5), &cost);
        f.wall(Kind::Picture, ask(0.6 + v * 0.5, 0.03, 0.5).hung(1.35), &cost);
    }
}
fn garage(f: &mut Floor, r: R) {
    // what is left beside a car is not much: thin things down the sides, the rest at the back
    let (away, near) = (f.away(), f.near(0.5));
    f.wall(Kind::Shelving, ask(1.2, 0.36, 1.8), &away);
    if r(1.0) < 0.6 { f.wall(Kind::Bench, ask(1.5, 0.5, 0.92), &away); }
    for _ in 0..2 { f.wall(Kind::Bin, ask(0.55, 0.55, 1.0), &near); }
    f.wall(Kind::Boxes, ask(0.6, 0.45, 0.9), &away);
}
fn hall(f: &mut Floor) {
    let away = f.away();
    if f.area < 90.0 {
        f.wall(Kind::Bench, ask((f.area.sqrt() * 0.5).min(1.8), 0.55, 0.92), &away);
        for _ in 0..2 { f.wall(Kind::Shelving, ask(1.2, 0.42, 1.8).front(0.6), &away); }
        f.wall(Kind::Boxes, ask(0.7, 0.6, 1.0), ANY);
        return
    }
    // a warehouse: racks, back to back, and lanes a truck can be loaded from
    f.rows(Kind::Rack, ask(2.7, 1.1, 3.4), [0.0, 3.2], 48, 2.6);
    let near = f.near(6.0);
    for _ in 0..5 { f.open(Kind::Pallet, ask(1.2, 1.0, 1.2), 1.2, &near); }
}
fn shop(f: &mut Floor, trade: Trade, r: R) {
    if f.area < 9.0 { f.wall(Kind::Counter, ask(1.2, 0.55, 1.0), ANY); return }
    let (big, away, near) = (f.area > 160.0, f.away(), f.near(3.5));
    let n = |b: usize, s: usize| if big { b } else { s };
    let till = |f: &mut Floor, w: f64| { if f.open(Kind::Counter, Ask { w, ..TILL }, 0.8, &near).is_none() { f.wall(Kind::Counter, Ask { w: 1.4, ..TILL }, ANY); } };
    let along = |f: &mut Floor, k: Kind, q: Ask, n: usize, cost: Cost| for _ in 0..n { if f.wall(k, q, cost).is_none() { break } };
    match trade {
        Trade::Food => { till(f, 2.2); along(f, Kind::Cooler, ask(1.5, 0.75, 2.0).front(1.0), n(8, 3), &away); f.rows(Kind::Gondola, ask(1.25, 0.9, 1.55), [0.0, 1.6], n(70, 16), 1.5); along(f, Kind::ShelfWall, SHELF, n(8, 5), ANY) }
        Trade::Clothes => { till(f, 1.6); along(f, Kind::Rail, ask(1.5, 0.55, 1.7).front(0.8), n(10, 5), ANY); f.rows(Kind::RailRound, ask(1.2, 1.2, 1.35), [1.5, 1.5], n(24, 6), 1.2); }
        Trade::Eat => { f.wall(Kind::BarCounter, ask((f.area.sqrt() * 0.5).min(4.0), 1.9, 1.05).front(0.8), &away); f.rows(Kind::TableSet, ask(1.5, 1.9, 0.75), [0.8, 0.8], n(40, 14), 0.55); }
        Trade::Bar => { f.wall(Kind::BarCounter, ask((f.area.sqrt() * 0.65).min(6.0), 1.9, 1.05).front(1.0), &away); f.rows(Kind::TableSet, ask(1.5, 1.9, 0.75), [1.6, 1.2], n(16, 6), 0.7); }
        Trade::Hair => { till(f, 1.4); along(f, Kind::MirrorChair, ask(1.25, 1.5, 1.95).front(0.7), n(10, 6), ANY); let c = f.near(2.5); along(f, Kind::Seat, ask(0.6, 0.6, 0.85), 3, &c) }
        Trade::Desk => office(f, r),
        Trade::Goods => { till(f, 2.2); along(f, Kind::ShelfWall, SHELF, n(12, 6), ANY); f.rows(Kind::Gondola, ask(1.25, 0.9, 1.35), [0.0, 1.8], n(40, 9), 1.6); }
        // nobody has said who trades here, so nothing says it: a counter and some empty shelves
        Trade::Plain => { till(f, 1.6); if f.wall(Kind::Shelving, SHELF, ANY).is_none() { f.rows(Kind::Shelving, ask(1.2, 0.42, 1.5), [0.0, 2.4], n(12, 4), 1.4); } else { along(f, Kind::Shelving, SHELF, n(7, 2), ANY) } }
    }
}
fn office(f: &mut Floor, r: R) {
    let (away, near2, near3, near4) = (f.away(), f.near(2.0), f.near(3.0), f.near(4.5));
    f.open(Kind::Counter, ask(2.4, 0.8, 1.1).front(1.0), 0.9, &near4);
    for _ in 0..if f.area > 60.0 { 4 } else { 2 } { f.wall(Kind::Seat, ask(0.65, 0.65, 0.8), &near3); }
    f.wall(Kind::Plant, ask(0.5, 0.5, 1.5), &near2);
    if f.area > 50.0 { f.rows(Kind::Desk, ask(1.5, 1.45, 1.15), [0.9, 1.0], ((f.area / 14.0) as usize).min(40), 0.8); }
    for _ in 0..3 { f.wall(Kind::Cabinet, ask(0.9, 0.45, 1.3).front(0.7), &away); }
    f.wall(Kind::Plant, ask(0.5, 0.5, 1.5), ANY);
    for _ in 0..1 + (r(6.0) * 3.0) as usize { f.wall(Kind::Picture, ask(1.1, 0.03, 0.7).hung(1.3), ANY); }
}
/// over a home's ground floor, where it is not divided: beds, each with what goes with it, as far apart as the floor lets them be
fn upstairs(f: &mut Floor, r: R) {
    let mut beds: Vec<P> = vec![f.door];
    for i in 0..(f.area / 28.0).round().clamp(1.0, 4.0) as usize {
        let k = i as f64;
        let wide = if i == 0 { 1.7 } else if r(10.0 + k) < 0.5 { 1.0 } else { 1.4 };
        let Some(bed) = f.wall(Kind::Bed, ask(wide, 2.05, 0.95).front(0.6), &|p| -1.3 * beds.iter().map(|q| far(p, *q)).fold(7.0, f64::min)) else { break };
        beds.push(bed.at);
        let by = |p: P| 2.0 * far(p, bed.at);
        f.wall(Kind::Wardrobe, ask(if i > 0 { 1.0 } else { 1.5 }, 0.6, 1.95).front(0.7), &by);
        if r(30.0 + k) < 0.5 { f.wall(Kind::Chest, ask(1.0, 0.45, 0.8).front(0.6), &by) } else { f.wall(Kind::Bookcase, ask(0.95, 0.32, 1.8).front(0.6), &by) };
        f.wall(Kind::Picture, ask(0.6, 0.03, 0.45).hung(1.35), &by);
    }
    if f.area > 50.0 { f.open(Kind::Armchair, ask(0.85, 0.85, 0.85), 0.6, ANY); }
    if r(3.0) < 0.6 { f.wall(Kind::FloorLamp, ask(0.38, 0.38, 1.6), ANY); }
}
/// one part of a storey that is divided; `n`: how many bedrooms came before it; `tight`: the usual bed left no room to walk
fn part(f: &mut Floor, kind: Part, n: usize, tight: bool, r: R) {
    let (away, near) = (f.away(), f.near(0.8));
    match kind {
        Part::Bath => { f.wall(Kind::Bath, ask(1.65, 0.72, 0.56), &away); f.wall(Kind::Toilet, ask(0.38, 0.68, 0.8).front(0.4), ANY); f.wall(Kind::Washstand, ask(0.75, 0.46, 1.85).front(0.5), &near); return }
        Part::Passage => { f.wall(Kind::Picture, ask(0.6, 0.03, 0.45).hung(1.35), ANY); return }
        Part::Landing => { f.wall(Kind::Chest, ask(0.9, 0.35, 0.8).front(0.7), ANY); f.wall(Kind::Plant, ask(0.4, 0.4, 1.2), ANY); for i in 0..2 { f.wall(Kind::Picture, ask(0.5 + r(4.0 + f64::from(i)) * 0.4, 0.03, 0.45).hung(1.35), ANY); } return }
        Part::Bedroom => {}
    }
    if f.area < 6.0 { f.wall(Kind::Chest, ask(0.9, 0.45, 0.8).front(0.6), &away); return }
    // the best room has the big bed; a small one has a desk where somebody does their homework
    let mut bed = None;
    for (w, when) in [(0.9, tight), (1.7, n == 0 && f.area > 11.0), (1.4, r(1.0) < 0.4), (1.0, true)] { if bed.is_none() && when { bed = f.wall(Kind::Bed, ask(w, 2.05, 0.95).front(0.6), &away) } }
    let Some(bed) = bed else { f.wall(Kind::Bookcase, ask(0.95, 0.32, 1.8).front(0.6), ANY); f.wall(Kind::Armchair, ask(0.85, 0.85, 0.85), ANY); return };
    let by = |p: P| 2.0 * far(p, bed.at);
    // a bed and somewhere to walk is all there is room for
    if f.area < 9.0 { f.wall(Kind::Picture, ask(0.6, 0.03, 0.45).hung(1.35), ANY); return }
    f.wall(Kind::Wardrobe, ask(if f.area > 14.0 { 1.5 } else { 1.0 }, 0.6, 1.95).front(0.7), ANY);
    f.wall(Kind::Chest, ask(1.0, 0.45, 0.8).front(0.6), &by);
    if r(2.0) < 0.7 { f.wall(Kind::Bookcase, ask(0.95, 0.32, 1.8).front(0.6), ANY); }
    if f.area > 16.0 { f.wall(Kind::Armchair, ask(0.85, 0.85, 0.85), ANY); }
    if f.area > 12.0 { f.here(Kind::Rug, [bed.at[0] + bed.f[0] * 2.15, bed.at[1] + bed.f[1] * 2.15], bed.f, &Ask { solid: false, ..ask(1.6, 0.9, 0.012) }); }
    if r(3.0) < 0.6 { f.wall(Kind::FloorLamp, ask(0.38, 0.38, 1.6), &by); }
    for i in 0..2 { f.wall(Kind::Picture, ask(0.45 + r(5.0 + f64::from(i)) * 0.4, 0.03, 0.45).hung(1.35), ANY); }
}
/// Everything in a building's rooms; `single`: it has no storey over the ground floor
pub async fn furnish(it: &Rooms, seed: f64, trade: Trade, single: bool) -> Vec<Thing> {
    let mut out: Vec<Thing> = vec![];
    for (k, room) in it.rooms.iter().enumerate() {
        breath().await;
        let s = roll(seed, k as f64 + 1.0) * 1000.0;
        if let Some(split) = &room.split {
            // the biggest bedroom first: it is the one with the big bed
            let mut parts: Vec<_> = split.parts.iter().collect();
            parts.sort_by(|a, b| area(&b.1).abs().total_cmp(&area(&a.1).abs()));
            let mut beds = 0;
            for (i, (kind, ring)) in parts.into_iter().enumerate() {
                let (n, s) = (beds, s + i as f64 * 13.7);
                beds += usize::from(*kind == Part::Bedroom);
                // with less in it until there is room to walk: what was asked for first stays longest
                for most in [24, 4, 2, 1] {
                    breath().await;
                    let mut f = Floor::new(it, k, s, most, Some(ring));
                    part(&mut f, *kind, n, most < 3, &|q| roll(s, q));
                    if f.roomy() { out.extend(f.things); break }
                }
            }
            continue
        }
        let mut f = Floor::new(it, k, s, if room.level > 0 { 60 } else { 150usize.saturating_sub(out.len()) }, None);
        let r = |n: f64| roll(s, n);
        match room.usage {
            Use::Home => home(&mut f, &r, room.level > 0 || single && it.stairs.is_empty()),
            Use::Upstairs => upstairs(&mut f, &r),
            Use::Office => office(&mut f, &r),
            Use::Garage => garage(&mut f, &r),
            Use::Hall => hall(&mut f),
            Use::Shop => shop(&mut f, trade, &r),
            // a ground floor under offices or flats: whoever trades there, and otherwise a lobby
            Use::Lobby => if matches!(trade, Trade::Plain | Trade::Desk) { office(&mut f, &r) } else { shop(&mut f, trade, &r) },
        }
        out.extend(f.things);
    }
    out
}
