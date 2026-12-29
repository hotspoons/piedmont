//! Which door a house's car goes through, and how it gets there (`world/drives.ts`). The two are one question: every wall
//! that could take a garage is asked what it would cost to drive to it, from the mapped drive that ends beside the house
//! or else from the street, and the cheapest way that touches no building wins.
//! In the web game's frame: x east, y NORTH. A house's answer never changes, so it is worked out once, when it is asked for.
use piedmont_core::Long;
use crate::{building::*, kept::Kept};
use piedmont_engine::plan::{from_ring, within, Building, Plan};
use std::{collections::HashMap, sync::{Arc, OnceLock}};

/// a garage's door: on which of `walls`, how far along it, how wide, and how high its floor has to be to clear the ground
#[derive(Clone, Copy, Debug)]
pub struct Garage { pub wall: usize, pub t: f64, pub w: f64, pub z: f64 }
/// a drive that no map has: its line from the street to the door, half its width at each point, and what it is laid in (0 to 1: sealed asphalt under 0.45, else concrete)
#[derive(Clone, Debug)]
pub struct Drive { pub line: Vec<P>, pub half: Vec<f64>, pub tone: f64 }
/// `street`: the point of a road it looks at
#[derive(Clone, Default, Debug)]
pub struct House { pub garage: Option<Garage>, pub street: Option<P>, pub drive: Option<Drive> }

const CLAIM: f64 = 26.0;
const STREET: f64 = 62.0;
/// a car stands square to its door for this long
const SQUARE: f64 = 5.5;
const CELL: f64 = 40.0;
type Cells = HashMap<(i32, i32), Vec<u32>>;
fn file(to: &mut Cells, id: u32, lo: P, hi: P) { let c = |v: f64| (v / CELL).floor() as i32; for x in c(lo[0])..=c(hi[0]) { for y in c(lo[1])..=c(hi[1]) { to.entry((x, y)).or_default().push(id) } } }
fn near(at: &Cells, [x, y]: P, r: f64) -> Vec<u32> {
    let c = |v: f64| (v / CELL).floor() as i32;
    let mut out: Vec<u32> = (c(x - r)..=c(x + r)).flat_map(|i| (c(y - r)..=c(y + r)).map(move |k| (i, k))).filter_map(|k| at.get(&k)).flatten().copied().collect();
    out.sort_unstable(); out.dedup();
    out
}
fn dot(a: P, b: P) -> f64 { a[0] * b[0] + a[1] * b[1] }
fn sub(a: P, b: P) -> P { [a[0] - b[0], a[1] - b[1]] }
fn len(a: P) -> f64 { a[0].long(a[1]) }
fn mix(h: u32, k: u32) -> f64 { let v = (h ^ (k + 1).wrapping_mul(0x9e37_79b1)).wrapping_mul(0x85eb_ca6b); let v = (v ^ (v >> 13)).wrapping_mul(0xc2b2_ae35); f64::from(v ^ (v >> 16)) / 4_294_967_296.0 }

/// a map's houses and their drives
pub struct Town { pub plan: Arc<Plan>, /** how well each lot is looked after */ pub kept: Kept, rings: Vec<Vec<P>>, houses: Vec<OnceLock<House>>, owners: Vec<OnceLock<Option<u32>>>, at: Cells, lines: Cells }
/// the nearest point of a line, how far it is, the way the line was heading there, and whether that is one of its ends
struct Near { p: P, d: f64, dir: P, end: bool }
fn nearest(l: &[P], p: P) -> Near {
    let mut best = Near { p: l[0], d: f64::MAX, dir: [1.0, 0.0], end: true };
    for i in 1..l.len() {
        let (a, b) = (l[i - 1], l[i]);
        let (v, long) = (sub(b, a), len(sub(b, a)));
        if long < 1e-6 { continue }
        let u = (dot(sub(p, a), v) / (long * long)).clamp(0.0, 1.0);
        let q = [a[0] + v[0] * u, a[1] + v[1] * u];
        let d = len(sub(p, q));
        if d >= best.d { continue }
        let (start, stop) = (i == 1 && u < 0.02, i == l.len() - 1 && u > 0.98);
        let f = if start { -1.0 } else { 1.0 } / long;
        best = Near { p: q, d, dir: v.map(|v| v * f), end: start || stop };
    }
    best
}
#[derive(Clone, Copy)]
struct Try { cost: f64, g: Garage, road: bool, s: P, dir: P, half: f64, end: bool }

impl Town {
    pub fn new(plan: Arc<Plan>) -> Self {
        let rings: Vec<Vec<P>> = plan.buildings.iter().map(|b| b.ring.iter().map(|p| [p[0], -p[1]]).collect()).collect();
        let (mut at, mut lines) = (Cells::new(), Cells::new());
        let of = |r: &[P], i: usize, f: fn(f64, f64) -> f64| r.iter().map(|p| p[i]).reduce(f).unwrap_or(0.0);
        for (i, r) in rings.iter().enumerate() { file(&mut at, i as u32, [of(r, 0, f64::min) - 3.0, of(r, 1, f64::min) - 3.0], [of(r, 0, f64::max) + 3.0, of(r, 1, f64::max) + 3.0]) }
        for (i, r) in plan.paths.iter().enumerate() { if r.name != "parking_aisle" { for w in r.line.windows(2) { let w = [w[0], w[1]].map(|p| [p[0], -p[1]]); file(&mut lines, i as u32, [of(&w, 0, f64::min), of(&w, 1, f64::min)], [of(&w, 0, f64::max), of(&w, 1, f64::max)]) } } }
        Town { kept: Kept::new(&plan), houses: rings.iter().map(|_| OnceLock::new()).collect(), owners: plan.paths.iter().map(|_| OnceLock::new()).collect(), plan, rings, at, lines }
    }
    /// the nearest point of any road, drive or lane within `r` of a place
    pub fn lane(&self, p: P, r: f64) -> Option<P> { [&self.plan.roads, &self.plan.paths].into_iter().filter_map(|w| w.line(p[0], -p[1], r)).min_by(|a, b| a.to.total_cmp(&b.to)).map(|h| [h.at[0], -h.at[1]]) }
    /// Has it a corner where another building has one? That is a party wall: a city's row, and none that stands behind a car park.
    pub fn attached(&self, i: usize) -> bool {
        let cell = |p: &P| [p[0], p[1]].map(|v| (v / 2.0).floor() as i64);
        self.rings[i].iter().any(|c| near(&self.at, *c, 2.0).into_iter().any(|o| o as usize != i && self.rings[o as usize].iter().any(|q| cell(q) == cell(c))))
    }
    pub fn house(&self, i: usize) -> &House { self.houses[i].get_or_init(|| self.ask(i)) }
    fn line(&self, i: u32) -> Vec<P> { self.plan.paths[i as usize].line.iter().map(|p| [p[0], -p[1]]).collect() }
    /// how far past the edge of the nearest street, and the way out of it
    fn road(&self, p: P) -> (f64, P) {
        self.plan.roads.line(p[0], -p[1], STREET + 14.0).map_or((1e3, [0.0, 1.0]), |h| { let g = [p[0] - h.at[0], p[1] + h.at[1]]; let l = len(g).max(1e-9); (h.d, [g[0] / l, g[1] / l]) })
    }
    /// the end of a mapped drive that is on no street
    fn far_end(&self, i: u32) -> Option<P> {
        if self.plan.paths[i as usize].name != "driveway" { return None }
        let l = self.line(i);
        let (a, b) = (l[0], l[l.len() - 1]);
        let (da, db) = (self.road(a).0, self.road(b).0);
        (da.max(db) > 2.0).then_some(if da > db { a } else { b })
    }
    /// whose a mapped drive is: the building nearest its far end
    fn owner(&self, i: u32) -> Option<u32> {
        *self.owners[i as usize].get_or_init(|| {
            let e = self.far_end(i)?;
            let (mut best, mut d) = (None, CLAIM);
            for b in near(&self.at, e, CLAIM) {
                if self.plan.buildings[b as usize].area < 45.0 { continue }
                let r = &self.rings[b as usize];
                let to = if within(r, e[0], e[1]) { 0.0 } else { from_ring(r, e[0], e[1]) };
                if to < d { (best, d) = (Some(b), to) }
            }
            best
        })
    }
    fn is_house(b: &Building) -> bool { class(b.height, b.area) == Class::House && ["yes", "house", "detached", "semidetached_house", "residential", "bungalow", "villa", "farmhouse", "cabin"].contains(&b.tag("building")) && ["amenity", "shop", "office"].iter().all(|t| b.tag(t).is_empty()) }
    fn ask(&self, who: usize) -> House {
        let (b, ring) = (&self.plan.buildings[who], &self.rings[who]);
        let (w, c) = (walls(ring), [b.mid[0], -b.mid[1]]);
        let (d, g) = self.road(c);
        let street = (d < STREET).then(|| [c[0] - g[0] * d, c[1] - g[1] * d]);
        let none = House { street, ..House::default() };
        if !Self::is_house(b) || w.is_empty() || b.area < 60.0 { return none }
        let h = house_hash(ring[0]);
        let (mut mine, mut lanes) = (vec![], vec![]);
        for l in near(&self.lines, c, CLAIM + b.area.sqrt()) { if self.plan.paths[l as usize].name == "driveway" { if self.owner(l) == Some(who as u32) { mine.push(l) } } else { lanes.push(l) } }
        let Some(front) = front(&w, street) else { return none };
        if street.is_none() && mine.is_empty() && lanes.is_empty() { return none }
        let looks = |i: usize| i == front || street.is_some_and(|s| { let to = sub(s, w[i].mid); dot(to, w[i].n) / len(to).max(1.0) > 0.75 });
        // too narrow for a door and a garage both: a row house, a cottage
        let f = sub(w[front].b, w[front].a).map(|v| v / w[front].len);
        let (lo, hi) = ring.iter().fold((f64::MAX, f64::MIN), |(a, b), p| (a.min(dot(*p, f)), b.max(dot(*p, f))));
        if hi - lo < 7.4 && mine.is_empty() { return none }
        let mut tries: Vec<Try> = vec![];
        for (i, wall) in w.iter().enumerate() {
            let wide = if wall.len > if i == front { 12.5 } else { 7.0 } && mix(h, 13) < 0.62 { 4.9 } else { 2.75 };
            if wall.len < wide + 1.2 { continue }
            let (lo, hi) = (wide / 2.0 + 0.6, wall.len - wide / 2.0 - 0.6);
            let mut ts = vec![lo, hi];
            for l in &mine { if let Some(e) = self.far_end(*l) { ts.push((dot(sub(e, wall.a), sub(wall.b, wall.a)) / wall.len).clamp(0.0, wall.len).min(hi).max(lo)) } }
            for t in ts {
                if i == front && (t - wide / 2.0).max(wall.len - t - wide / 2.0) < 1.6 { continue }
                let a = wall.at(t, SQUARE);
                let g = Garage { wall: i, t, w: wide, z: 0.0 };
                let aside = if i == front { 0.0 } else if looks(i) { 0.5 } else { 5.0 };
                for l in if mine.is_empty() { &lanes } else { &mine } {
                    let n = nearest(&self.line(*l), a);
                    if n.d > CLAIM + 6.0 { continue }
                    let to = if n.d > 0.5 { dot(sub(n.p, a), wall.n) / n.d } else { 1.0 };
                    tries.push(Try { cost: n.d + 7.0 * (1.0 - to) + aside, g, road: false, s: n.p, dir: n.dir, half: (self.plan.paths[*l as usize].half - 0.4).max(1.4), end: n.end });
                }
                if !mine.is_empty() { continue }
                let (d, out) = self.road(a);
                if d < STREET { tries.push(Try { cost: d.max(0.0) + 9.0 * (1.0 + dot(wall.n, out)) + aside * 1.6, g, road: true, s: [a[0] - out[0] * (d + 1.4), a[1] - out[1] * (d + 1.4)], dir: out, half: 1.6, end: true }) }
            }
        }
        tries.sort_by(|a, b| a.cost.total_cmp(&b.cost));
        // (the world's seed is 1, as the web game has it when nobody gives one)
        let r = mix(h ^ 0x2545_f491, 11);
        let tone = if r < 0.5 { 0.44 * mix(h, 12) } else { 0.46 + 0.54 * mix(h, 12) };
        tries.iter().take(10).find_map(|t| Some(House { garage: Some(t.g), street, drive: Some(self.route(who, &w[t.g.wall], t, tone)?) })).unwrap_or(none)
    }
    fn route(&self, who: usize, wall: &Wall, t: &Try, tone: f64) -> Option<Drive> {
        let (n, g, door) = (wall.n, wall.at(t.g.t, 0.0), t.g.w / 2.0 + 0.3);
        let to = sub(t.s, g);
        let gap = dot(to, n);
        // it is behind the door
        if gap < 0.3 { return None }
        let square = SQUARE.min(gap * 0.55);
        let a = [g[0] + n[0] * square, g[1] + n[1] * square];
        let way = sub(a, t.s);
        let far = len(way);
        let mut dir = t.dir;
        // off the side of a lane, the way out of it is toward the house
        if !t.road && !t.end { let s = if way[0] * -dir[1] + way[1] * dir[0] >= 0.0 { 1.0 } else { -1.0 }; dir = [-dir[1] * s, dir[0] * s] }
        let pull = 0.42 * far * if far > 0.1 { 0.5 + 0.5 * dot(way, dir) / far } else { 1.0 }.max(0.15);
        let (c1, c2) = ([0, 1].map(|i| t.s[i] + dir[i] * pull), [0, 1].map(|i| a[i] + n[i] * 0.42 * far));
        let steps = (far * 1.1 / 1.5).ceil().max(2.0) as usize;
        let mut line: Vec<P> = (0..=steps).map(|k| { let u = k as f64 / steps as f64; let v = 1.0 - u; [0, 1].map(|i| v * v * v * t.s[i] + 3.0 * v * v * u * c1[i] + 3.0 * v * u * u * c2[i] + u * u * u * a[i]) }).collect();
        let more = (square / 1.5).round().max(1.0) as usize;
        for k in 1..=more { let b = square * k as f64 / more as f64 + if k == more { 0.05 } else { 0.0 }; line.push([a[0] - n[0] * b, a[1] - n[1] * b]) }
        let mut run = vec![0.0];
        for w in line.windows(2) { run.push(run[run.len() - 1] + len(sub(w[1], w[0]))) }
        let total = run[run.len() - 1];
        if total > 2.2 * len(to) + 8.0 { return None }
        // as wide as the door where the cars stand, narrowing to a lane on the way to the street
        let lane = if t.road && total <= 15.0 { door } else { t.half };
        let half: Vec<f64> = run.iter().map(|r| { let k = ((total - r - square) / 7.0).clamp(0.0, 1.0); door + (lane - door) * k * k * (3.0 - 2.0 * k) + if t.road { 0.5 * (1.0 - r / 3.0).max(0.0) } else { 0.0 } }).collect();
        for (i, p) in line.iter().enumerate() {
            let d = sub(line[(i + 1).min(line.len() - 1)], line[i.saturating_sub(1)]);
            let l = len(d).max(1e-9);
            for side in [-0.9, 0.0, 0.9] {
                let q = [p[0] - d[1] / l * side * half[i], p[1] + d[0] / l * side * half[i]];
                for o in near(&self.at, q, 1.0) { if (o as usize != who || total - run[i] >= 0.6) && within(&self.rings[o as usize], q[0], q[1]) { return None } }
                // it may not run along the street, nor over another one
                if t.road && run[i] > 6.0 && self.road(q).0 < 0.4 { return None }
            }
        }
        Some(Drive { line, half, tone })
    }
}
/// How high a garage's floor has to be for no ground to come up through it (`garageFloor`).
pub fn floor(ring: &[P], g: &Garage, ground: Ground) -> f64 {
    let Some(w) = walls(ring).get(g.wall).copied() else { return f64::MIN };
    let half = g.w / 2.0 + 0.7;
    let mut hi = f64::MIN;
    for v in 0..12 { for i in -3..=3 {
        let (t, v) = (g.t + half * f64::from(i) / 3.0, f64::from(v) * 0.6);
        if t < 0.2 || t > w.len - 0.2 { continue }
        let p = w.at(t, -v);
        if let Some(z) = ground(p[0], p[1]) { hi = hi.max(z - v * 0.008) }
    } }
    hi + 0.04
}
