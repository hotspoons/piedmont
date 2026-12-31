//! How a vehicle stands that the menu shows by itself: the engine puts it on bare ground in a world of its own and lets it come to rest, once
//! for each, and that is kept. It is done by whoever has time for it (`Menu::wants`): another thread, or a little in every picture.
use crate::figures::{shapes, things};
use piedmont_engine::{car::turn, files::Nobody, modes::place::From, site::{Beside, Site}, vehicles::Group, Game};
use piedmont_render::{Eye, Floor, Shapes, Sitter, Thing, CELLS, DARK};
use std::{cell::RefCell, collections::HashSet, sync::Arc};

type V = [f64; 3];
/// its picture is so much wider than high, and so many degrees high
pub(crate) const WIDE: f64 = 16.0 / 9.0;
const FOV: f64 = 17.0;
/// it is seen from so far round its nose, and goes to and fro by so much
const ROUND: f64 = 0.62;
const SWAY: f64 = 0.11;
/// from so much above the middle of its floor, high or low as it is itself: so a round on its floor is so much less high than wide, whatever stands there
pub(crate) const SLANT: f32 = 0.24;
/// how much of its picture it has at most, each way from the middle
const PART: f64 = 0.88;

/// One as it stands, its nose along x and its middle at nothing. `far`: m to who looks; `bounds`: left, top, right and lower edge of it in parts of its picture, however it sways; `paint`: the light its paint sends back; `low`: how high its ground lies, under nothing; `round`: m, a floor it has room on; `over`: from how much above it is seen
#[derive(Clone, Debug)]
pub struct Pose { things: Arc<Vec<Thing>>, far: f64, pub(crate) bounds: [f32; 4], pub(crate) paint: [f32; 3], low: f64, round: f64, over: f64, floor: Option<Arc<Floor>> }
impl Pose {
    /// The round floor it stands on, as its picture would have it: left, top, right and lower edge in parts of it. Whoever draws a floor under it draws this one and no other, or its wheels are over the ground.
    pub(crate) fn stands(&self) -> [f32; 4] {
        let w = way(ROUND, self.over);
        (0..96).map(|i| f64::from(i) * std::f64::consts::TAU / 96.0).map(|a| put(&[self.round * a.cos(), self.low, self.round * a.sin()], &w, self.far)).fold([f32::MAX, f32::MAX, f32::MIN, f32::MIN], |b, (x, y)| [b[0].min(x as f32), b[1].min(y as f32), b[2].max(x as f32), b[3].max(y as f32)])
    }
    pub(crate) fn sitter(&self, seconds: f64, high: u32) -> Sitter { Sitter { things: self.things.clone(), eye: from(self.far, ROUND + SWAY * (seconds * 0.45).sin(), self.over), size: [(f64::from(high) * WIDE) as u32, high], floor: self.floor.clone() } }
    #[cfg(test)]
    pub(crate) fn triangles(&self) -> u32 { self.things.iter().filter_map(|t| shapes().parts.get(t.shape as usize)).map(|p| p.1 / 3).sum() }
}
fn from(far: f64, turn: f64, over: f64) -> Eye { let (s, c) = turn.sin_cos(); let l = (1.0 + over * over).sqrt(); Eye { eye: [c * far / l, over * far / l, s * far / l], at: [0.0; 3], up: [0.0, 1.0, 0.0], fov: FOV } }
/// from where it is seen: towards who looks, right, and up
fn way(turn: f64, over: f64) -> [V; 3] { let e = from(1.0, turn, over).eye; let l = e[0].hypot(e[2]); [e, [e[2] / l, 0.0, -e[0] / l], [-e[1] * e[0] / l, l, -e[1] * e[2] / l]] }
fn dot(a: &V, b: &V) -> f64 { a[0] * b[0] + a[1] * b[1] + a[2] * b[2] }
/// where on the picture a place is, in parts of it
fn put(p: &V, [e, r, up]: &[V; 3], far: f64) -> (f64, f64) { let k = 0.5 / (far - dot(p, e)) / (FOV.to_radians() / 2.0).tan(); (0.5 + dot(p, r) * k / WIDE, 0.5 - dot(p, up) * k) }
/// what came of it: none where it cannot stand by itself, and then its sign is all there is
pub struct Posed { pub(crate) id: String, pub(crate) pose: Option<Pose> }
/// One vehicle to be put there. `own`: the vehicle files that are not of the library.
pub struct Job { pub(crate) id: String, pub(crate) own: Vec<String>, done: u32, /** all of it as it came to rest, where, which way its nose is, and which way is up for it */ still: Option<(Vec<Thing>, V, [V; 2])>, /** and as it is seen, but for its paint */ seen: Option<Pose> }
/// pictures until its springs have come to rest
const RESTS: u32 = 40;
/// what has nothing to do where there is nobody else; some of it reads all the vehicles there are when it begins
const IDLE: [&str; 14] = ["races", "stunts.build", "stunts.hold", "level", "moorings", "wake", "weather.tick", "wreck.ram", "arms.fly", "arms.fire", "parked.step", "traffic.step", "heaps.fall", "people.walk"];
// (what a vehicle file is read with takes longest, and is the same for all)
thread_local! { static ROOM: RefCell<Option<(Vec<String>, Game)>> = const { RefCell::new(None) } }
impl Job {
    pub(crate) fn new(id: String, own: Vec<String>) -> Job { Job { id, own, done: 0, still: None, seen: None } }
    /// all of it at once, for a thread that has nothing else to do
    pub fn run(mut self) -> Posed { loop { if let Some(p) = self.step() { break p } } }
    /// a small part of it; what came of it with the last
    pub fn step(&mut self) -> Option<Posed> {
        self.done += 1;
        // (the end of it is four steps, so that none of them is long)
        if let Some(mut p) = self.seen.take() {
            if p.floor.is_none() { p.floor = Some(Arc::new(floor(&p.things, p.low as f32, shapes()))); self.seen = Some(p); return None }
            p.paint = paint(&p.things, shapes());
            return Some(Posed { id: self.id.clone(), pose: Some(p) })
        }
        if let Some((all, at, nose)) = self.still.take() { self.seen = pose(all, at, nose, shapes()); return self.seen.is_none().then(|| Posed { id: self.id.clone(), pose: None }) }
        ROOM.with_borrow_mut(|room| {
            let out = |pose| Some(Posed { id: self.id.clone(), pose });
            if self.done == 1 {
                if room.as_ref().is_none_or(|r| r.0 != self.own) { let mut g = Game::bare(); for s in IDLE { g.registry.remove(s); } *room = self.own.iter().try_for_each(|f| g.world.library.add(f)).is_ok().then(|| (self.own.clone(), g)) }
                return None
            }
            let Some((_, game)) = room else { return out(None) };
            let floats = game.world.library.group(&self.id) == Group::Water;
            if self.done == 2 {
                // (a boat lies on a sea without an end)
                game.world.site = floats.then(sea).flatten();
                return if game.world.set_mode(&self.id, Some(From { at: if floats { [OFF, 0.0, OFF] } else { [0.0; 3] }, yaw: 0.0, vel: [0.0; 3], exact: false })).is_err() { out(None) } else { None }
            }
            if !floats && self.done < 3 + if game.world.car.is_some() { RESTS } else { 2 } { game.frame(1.0 / 60.0); return None }
            let w = &mut game.world;
            let (p, (f, _)) = (w.here(), w.heading());
            // (from near by it has all of its parts)
            w.camera.eye = [p[0] + 4.0, p[1] + 1.0, p[2]];
            // (what floats leans as the waves had it; on a floor it stands straight)
            let q = w.car_pose().1;
            let stands = if floats && w.car.is_some() { [turn(q, [1.0, 0.0, 0.0]), turn(q, [0.0, 1.0, 0.0])] } else { [[f[0], 0.0, f[1]], [0.0, 1.0, 0.0]] };
            self.still = Some((things(w), p, stands));
            None
        })
    }
}
/// a small map, and from there on nothing but water: so far off it is lain on
const OFF: f64 = 9000.0;
fn sea() -> Option<Site> {
    let mut s = Site::read(r#"{"slug": "sea", "bbox": [-1000, -1000, 1000, 1000], "frame": {"anchor": {"lon": -76.7, "lat": 39, "h": 0}}, "layers": {"pyramid": {"dir": "pyr", "zmax": 14, "zmin": 14, "list": [{"z": 14, "x": 4701, "y": 6284, "dem": {"zmin": 0, "zscale": 1}}]}}}"#.into(), Beside { bridges: None, outer: None }, Box::new(Nobody)).ok()?;
    s.sea = true;
    Some(s)
}
/// turned so that its nose is along x and its middle at nothing, and seen from as near as all of it is in the picture
fn pose(mut all: Vec<Thing>, at: V, [nose, up]: [V; 2], s: &Shapes) -> Option<Pose> {
    all.retain(|t| t.shape != DARK && (t.shape as usize) < s.parts.len());
    let to = [nose, up, [nose[1] * up[2] - nose[2] * up[1], nose[2] * up[0] - nose[0] * up[2], nose[0] * up[1] - nose[1] * up[0]]].map(|a| a.map(|v| v as f32));
    for t in &mut all { let m = t.m; for i in 0..4 { let v = |k: usize| m[k][i] - if i == 3 { at[k] as f32 } else { 0.0 }; for k in 0..3 { t.m[k][i] = to[k][0] * v(0) + to[k][1] * v(1) + to[k][2] * v(2) } } }
    let place = |t: &Thing, p: [f32; 3]| -> [f32; 3] { std::array::from_fn(|k| t.m[k][0] * p[0] + t.m[k][1] * p[1] + t.m[k][2] * p[2] + t.m[k][3]) };
    let corners = |t: &Thing| { let (a, n, _) = s.parts[t.shape as usize]; s.idx[a as usize..(a + n) as usize].iter().map(|i| &s.corners[*i as usize]).collect::<Vec<_>>() };
    let (mut lo, mut hi) = ([f32::MAX; 3], [f32::MIN; 3]);
    let mut points = vec![];
    for t in &all { for p in corners(t) { let p = place(t, p.at); for k in 0..3 { lo[k] = lo[k].min(p[k]); hi[k] = hi[k].max(p[k]) } points.push(p) } }
    if points.is_empty() || !(0..3).all(|k| hi[k] - lo[k] < 200.0) { return None }
    // (over the middle of what it stands on, so that it is in the middle of its floor; a round floor has room for that and for most of its length)
    let feet: Vec<_> = points.iter().filter(|p| p[1] < lo[1] + 0.03).collect();
    let edge = |k: usize| feet.iter().fold([f32::MAX, f32::MIN], |e, p| [e[0].min(p[k]), e[1].max(p[k])]);
    let foot = [edge(0), edge(2)].map(|e| (e[0] + e[1]) / 2.0);
    let long = (hi[0] - lo[0]).max(hi[2] - lo[2]);
    let mid = [foot[0].clamp(lo[0] + long * 0.42, (hi[0] - long * 0.42).max(lo[0] + long * 0.42)).clamp(lo[0], hi[0]), (lo[1] + hi[1]) / 2.0, (lo[2] + hi[2]) / 2.0];
    let round = feet.iter().map(|p| (p[0] - mid[0]).hypot(p[2] - mid[2]) * 1.2).fold((0.6 * long.min(6.0) + 0.3 * (long - 6.0).max(0.0)).max(0.4 * (hi[1] - lo[1])), f32::max);
    for t in &mut all { for k in 0..3 { t.m[k][3] -= mid[k] } }
    // (one of all that are in the same small box is enough)
    let step = (0..3).map(|k| hi[k] - lo[k]).fold(0.1, f32::max) / 60.0;
    let mut seen = HashSet::new();
    points.retain(|p| seen.insert(p.map(|v| (v / step) as i32)));
    let points: Vec<V> = points.iter().map(|p| std::array::from_fn(|k| f64::from(p[k] - mid[k]))).collect();
    let half = (FOV.to_radians() / 2.0).tan();
    // what touches with one small spot does not stand but flies: it is over its floor
    let size = |k: usize| { let e = edge(k); e[1] - e[0] };
    let flies = size(0).max(size(2)) < long * 0.2 && hi[1] - lo[1] < long * 0.6;
    let low = f64::from(lo[1] - mid[1]) - if flies { f64::from((hi[1] - lo[1]).max(long * 0.2)) * 0.5 } else { 0.0 };
    // (how far off depends on from how high, and that on how far off: the third time it is as good as exact)
    let (mut over, mut far, mut ways) = (f64::from(SLANT), 0.0, [[[0.0; 3]; 3]; 5]);
    for _ in 0..3 {
        ways = [-1.0, -0.5, 0.0, 0.5, 1.0].map(|k| way(ROUND + SWAY * k, over));
        far = ways.iter().flat_map(|w| points.iter().map(move |p| dot(p, &w[0]) + (dot(p, &w[1]).abs() / WIDE).max(dot(p, &w[2]).abs()) / half / PART)).fold(1.0, f64::max);
        over = (f64::from(SLANT) / (1.0 - f64::from(SLANT).powi(2)).sqrt() + low / far).max(0.02)
    }
    ways = [-1.0, -0.5, 0.0, 0.5, 1.0].map(|k| way(ROUND + SWAY * k, over));
    let mut b = [1.0f64, 1.0, 0.0, 0.0];
    for w in &ways { for p in &points { let (x, y) = put(p, w, far); b = [b[0].min(x), b[1].min(y), b[2].max(x), b[3].max(y)] } }
    Some(Pose { far, bounds: b.map(|v| v as f32), paint: GREY, low, round: f64::from(round), over, floor: None, things: Arc::new(all) })
}
/// How dark the ground is under it, in a light that comes from everywhere: how much of the sky it takes from each place. Dark where a wheel stands, and faint under what hangs high.
fn floor(all: &[Thing], y: f32, s: &Shapes) -> Floor {
    let mut at = vec![];
    for t in all { let (a, n, _) = s.parts[t.shape as usize]; for i in &s.idx[a as usize..(a + n) as usize] { let p = s.corners[*i as usize].at; at.push([0, 1, 2].map(|k: usize| t.m[k][0] * p[0] + t.m[k][1] * p[1] + t.m[k][2] * p[2] + t.m[k][3])) } }
    let (lo, hi) = at.iter().fold(([f32::MAX; 3], [f32::MIN; 3]), |(l, h), p| (std::array::from_fn(|k| l[k].min(p[k])), std::array::from_fn(|k| h[k].max(p[k]))));
    let pad = 0.2 + 0.12 * (hi[0] - lo[0]).max(hi[2] - lo[2]);
    let (x, z, w, d) = (lo[0] - pad, lo[2] - pad, hi[0] - lo[0] + 2.0 * pad, hi[2] - lo[2] + 2.0 * pad);
    let (nx, nz, sx, sz) = (CELLS[0], CELLS[1], w / CELLS[0] as f32, d / CELLS[1] as f32);
    // the lowest there is over each cell
    let mut low = vec![f32::MAX; nx * nz];
    for t in at.chunks_exact(3) {
        let q = [0, 1, 2].map(|i: usize| [(t[i][0] - x) / sx - 0.5, (t[i][2] - z) / sz - 0.5]);
        for i in 0..3 { let n = q[i][1].round() as usize * nx + q[i][0].round() as usize; low[n] = low[n].min(t[i][1] - y) }
        let twice = (q[1][0] - q[0][0]) * (q[2][1] - q[0][1]) - (q[2][0] - q[0][0]) * (q[1][1] - q[0][1]);
        if twice.abs() < 1e-6 { continue }
        let edge = |k: usize| (q.iter().map(|p| p[k]).fold(f32::MAX, f32::min).ceil() as usize, q.iter().map(|p| p[k]).fold(f32::MIN, f32::max).floor() as i32);
        let ((x0, x1), (z0, z1)) = (edge(0), edge(1));
        for j in z0 as i32..=z1 { for i in x0 as i32..=x1 {
            let p = [i as f32, j as f32];
            let part = |a: usize, b: usize| ((q[b][0] - q[a][0]) * (p[1] - q[a][1]) - (p[0] - q[a][0]) * (q[b][1] - q[a][1])) / twice;
            let (u, v, w) = (part(1, 2), part(2, 0), part(0, 1));
            if u < 0.0 || v < 0.0 || w < 0.0 { continue }
            let n = j as usize * nx + i as usize;
            low[n] = low[n].min(u * t[0][1] + v * t[1][1] + w * t[2][1] - y)
        } }
    }
    let over: Vec<[f32; 3]> = low.iter().enumerate().filter(|c| *c.1 < f32::MAX).map(|(n, h)| [(n % nx) as f32 * sx, (n / nx) as f32 * sz, (h + 0.03).max(0.5 * sx.max(sz)).powi(2)]).collect();
    let cells = (0..nx * nz).map(|n| { let (a, b) = ((n % nx) as f32 * sx, (n / nx) as f32 * sz); (over.iter().map(|o| o[2] / ((a - o[0]).powi(2) + (b - o[1]).powi(2) + o[2]).powi(2)).sum::<f32>() * sx * sz / std::f32::consts::PI).min(1.0) }).collect();
    Floor { at: [x, z, w, d], y, cells }
}
/// the colour most of it is painted in: of all that has one, by how much there is of it; what is known to be a car's paint counts first
fn paint(all: &[Thing], s: &Shapes) -> [f32; 3] {
    let mut heaps = [[([0.0f32; 3], 0.0f32); 24]; 2];
    for t in all {
        let (a, n, _) = s.parts[t.shape as usize];
        let k = (0..3).map(|i| (0..3).map(|j| t.m[j][i] * t.m[j][i]).sum::<f32>()).fold(0.0, f32::max);
        for c in s.idx[a as usize..(a + n) as usize].chunks_exact(3) {
            let [p, q, r] = [c[0], c[1], c[2]].map(|i| &s.corners[i as usize]);
            let (d, e): ([f32; 3], [f32; 3]) = (std::array::from_fn(|i| q.at[i] - p.at[i]), std::array::from_fn(|i| r.at[i] - p.at[i]));
            let area = ((d[1] * e[2] - d[2] * e[1]).powi(2) + (d[2] * e[0] - d[0] * e[2]).powi(2) + (d[0] * e[1] - d[1] * e[0]).powi(2)).sqrt() * k;
            let c = if p.n[3] > 0 { let v = t.tint[(p.n[3] as usize - 1).min(3)]; [v[0], v[1], v[2]] } else { [p.tint[0], p.tint[1], p.tint[2]] }.map(|v| (f32::from(v) / 255.0).powi(2));
            // (what is dark is seldom what one calls its colour, and glass and lamps never are)
            let mark = p.finish[3];
            if matches!(mark, 12..=20 | 22) || p.finish[2] > 0 { continue }
            let (most, least) = (c[0].max(c[1]).max(c[2]), c[0].min(c[1]).min(c[2]));
            if most < 0.02 || (most - least) / most < 0.25 { continue }
            let turn = if most == c[0] { ((c[1] - c[2]) / (most - least)).rem_euclid(6.0) } else if most == c[1] { (c[2] - c[0]) / (most - least) + 2.0 } else { (c[0] - c[1]) / (most - least) + 4.0 };
            let much = area * most.sqrt() * (most - least) / most;
            let h = &mut heaps[usize::from(!matches!(mark, 11 | 21))][(turn * 4.0) as usize % 24];
            for i in 0..3 { h.0[i] += c[i] * much }
            h.1 += much
        }
    }
    let best = |h: &[([f32; 3], f32); 24]| *h.iter().max_by(|a, b| a.1.total_cmp(&b.1)).unwrap();
    let b = if best(&heaps[0]).1 > 0.0 { best(&heaps[0]) } else { best(&heaps[1]) };
    if b.1 < 0.02 { GREY } else { b.0.map(|v| v / b.1) }
}
/// what has no colour stands in a room of a blue grey
pub(crate) const GREY: [f32; 3] = [0.105, 0.165, 0.26];

#[cfg(test)]
mod tests {
    use super::*;
    use piedmont_engine::Start;
    fn points(p: &Pose) -> Vec<V> {
        let s = shapes();
        p.things.iter().flat_map(|t| { let (a, n, _) = s.parts[t.shape as usize]; s.idx[a as usize..(a + n) as usize].iter().map(move |i| { let c = s.corners[*i as usize].at; [0, 1, 2].map(|k: usize| f64::from(t.m[k][0] * c[0] + t.m[k][1] * c[1] + t.m[k][2] * c[2] + t.m[k][3])) }) }).collect()
    }
    /// It stands level on wheels, skids, hull or feet, and the floor that is drawn is the one these are on, however it sways.
    #[test]
    fn whatever_it_stands_on_is_on_the_floor_that_is_drawn() {
        for id in Game::new(Start { traffic: 0, ..Start::default() }, None).unwrap().world.library.tabs() {
            let Some(p) = Job::new(id.clone(), vec![]).run().pose else { continue };
            let all = points(&p);
            let feet: Vec<_> = all.iter().filter(|q| q[1] < p.low + 0.03).collect();
            let span = |k: usize, v: &[&V]| v.iter().fold([f64::MAX, f64::MIN], |e, q| [e[0].min(q[k]), e[1].max(q[k])]);
            let whole: Vec<_> = all.iter().collect();
            let flat = span(1, &whole)[1] - span(1, &whole)[0];
            println!("{id:14} high {flat:.2} stands on x {:.2?} z {:.2?} of x {:.2?} z {:.2?}, floor {:.2} m", span(0, &feet), span(2, &feet), span(0, &whole), span(2, &whole), p.round);
            let ([l, t, r, b], half) = (p.stands().map(f64::from), |v: [f64; 2]| (v[1] - v[0]) / 2.0);
            let (rx, ry) = (half([l, r]), half([t, b]));
            let far = |q: &V, k: f64| { let (x, y) = put(q, &way(ROUND + SWAY * k, p.over), p.far); (((x - l) / rx - 1.0).powi(2) + ((y - t) / ry - 1.0).powi(2)).sqrt() };
            for k in [-1.0, 0.0, 1.0] {
                for i in 0..36 { let a = f64::from(i) * 0.1745; let d = far(&[p.round * a.cos(), p.low, p.round * a.sin()], k); assert!((d - 1.0).abs() < 0.03, "{id}: the round that is drawn is not the floor: {d}") }
                for q in &feet { let d = far(q, k); assert!(d < 1.0, "{id}: what it stands on is beside its floor: {d}") }
            }
            let slant = ry / rx / WIDE;
            assert!((slant - f64::from(SLANT)).abs() < 0.02, "{id}: its floor is {slant} as high as wide")
        }
    }
    #[test]
    fn whatever_is_offered_stands_there_with_all_of_it_in_the_picture() {
        let ids = Game::new(Start { traffic: 0, ..Start::default() }, None).unwrap().world.library.tabs();
        let (mut n, mut none) = (0, vec![]);
        for id in &ids {
            let Some(p) = Job::new(id.clone(), vec![]).run().pose else { none.push(id); continue };
            n += 1;
            let b = p.bounds;
            assert!(b[0] >= 0.0 && b[1] >= 0.0 && b[2] <= 1.0 && b[3] <= 1.0 && b[2] - b[0] > 0.1 && (b[2] - b[0] > 0.7 || b[3] - b[1] > 0.7), "{id}: {b:?}");
            assert!(p.paint.iter().all(|v| (0.0..=1.0).contains(v)) && !p.things.is_empty() && p.triangles() > 0, "{id}: {:?}", p.paint);
            println!("{id}: {} pieces, {} triangles, {:.1} m, {:.2?}, {:.2?}", p.things.len(), p.triangles(), p.far, b, p.paint)
        }
        println!("none of {none:?}");
        assert_eq!(n, ids.len())
    }
}
