//! How a vehicle stands that the menu shows by itself: the engine puts it on bare ground in a world of its own and lets it come to rest, once
//! for each, and that is kept. It is done by whoever has time for it (`Menu::wants`): another thread, or a little in every picture.
use crate::figures::{shapes, things};
use piedmont_engine::{files::Nobody, modes::place::From, site::{Beside, Site}, vehicles::Group, Game};
use piedmont_render::{Eye, Shapes, Sitter, Thing, DARK};
use std::{cell::RefCell, collections::HashSet, sync::Arc};

type V = [f64; 3];
/// its picture is so much wider than high, and so many degrees high
pub(crate) const WIDE: f64 = 16.0 / 9.0;
const FOV: f64 = 26.0;
/// it is seen from so far round its nose, goes to and fro by so much, and from so much above
const ROUND: f64 = 0.62;
const SWAY: f64 = 0.11;
const OVER: f64 = 0.15;
/// how much of its picture it has at most, each way from the middle
const PART: f64 = 0.95;

/// One as it stands, its nose along x and its middle at nothing. `far`: m to who looks; `bounds`: left, top, right and lower edge of it in parts of its picture, however it sways; `paint`: the light its paint sends back
#[derive(Clone, Debug)]
pub struct Pose { things: Arc<Vec<Thing>>, far: f64, pub(crate) bounds: [f32; 4], pub(crate) paint: [f32; 3] }
impl Pose {
    pub(crate) fn sitter(&self, seconds: f64, high: u32) -> Sitter { Sitter { things: self.things.clone(), eye: from(self.far, ROUND + SWAY * (seconds * 0.45).sin()), size: [(f64::from(high) * WIDE) as u32, high] } }
    #[cfg(test)]
    pub(crate) fn triangles(&self) -> u32 { self.things.iter().filter_map(|t| shapes().parts.get(t.shape as usize)).map(|p| p.1 / 3).sum() }
}
fn from(far: f64, turn: f64) -> Eye { let (s, c) = turn.sin_cos(); let l = (1.0 + OVER * OVER).sqrt(); Eye { eye: [c * far / l, OVER * far / l, s * far / l], at: [0.0; 3], up: [0.0, 1.0, 0.0], fov: FOV } }
/// what came of it: none where it cannot stand by itself, and then its sign is all there is
pub struct Posed { pub(crate) id: String, pub(crate) pose: Option<Pose> }
/// One vehicle to be put there. `own`: the vehicle files that are not of the library.
pub struct Job { pub(crate) id: String, pub(crate) own: Vec<String>, done: u32, /** all of it as it came to rest, where, and its nose */ still: Option<(Vec<Thing>, V, [f64; 2])>, /** and as it is seen, but for its paint */ seen: Option<Pose> }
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
        // (the end of it is three steps, so that none of them is long)
        if let Some(mut p) = self.seen.take() { p.paint = paint(&p.things, shapes()); return Some(Posed { id: self.id.clone(), pose: Some(p) }) }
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
            self.still = Some((things(w), p, f));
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
fn pose(mut all: Vec<Thing>, at: V, nose: [f64; 2], s: &Shapes) -> Option<Pose> {
    all.retain(|t| t.shape != DARK && (t.shape as usize) < s.parts.len());
    let (c, n) = (nose[0] as f32, nose[1] as f32);
    for t in &mut all { let m = t.m; for i in 0..4 { let to = |k: usize| m[k][i] - if i == 3 { at[k] as f32 } else { 0.0 }; (t.m[0][i], t.m[1][i], t.m[2][i]) = (c * to(0) + n * to(2), to(1), c * to(2) - n * to(0)) } }
    let place = |t: &Thing, p: [f32; 3]| -> [f32; 3] { std::array::from_fn(|k| t.m[k][0] * p[0] + t.m[k][1] * p[1] + t.m[k][2] * p[2] + t.m[k][3]) };
    let corners = |t: &Thing| { let (a, n, _) = s.parts[t.shape as usize]; s.idx[a as usize..(a + n) as usize].iter().map(|i| &s.corners[*i as usize]).collect::<Vec<_>>() };
    let (mut lo, mut hi) = ([f32::MAX; 3], [f32::MIN; 3]);
    let mut points = vec![];
    for t in &all { for p in corners(t) { let p = place(t, p.at); for k in 0..3 { lo[k] = lo[k].min(p[k]); hi[k] = hi[k].max(p[k]) } points.push(p) } }
    if points.is_empty() || !(0..3).all(|k| hi[k] - lo[k] < 200.0) { return None }
    let mid: [f32; 3] = std::array::from_fn(|k| (lo[k] + hi[k]) / 2.0);
    for t in &mut all { for k in 0..3 { t.m[k][3] -= mid[k] } }
    // (one of all that are in the same small box is enough)
    let step = (0..3).map(|k| hi[k] - lo[k]).fold(0.1, f32::max) / 60.0;
    let mut seen = HashSet::new();
    points.retain(|p| seen.insert(p.map(|v| (v / step) as i32)));
    let points: Vec<V> = points.iter().map(|p| std::array::from_fn(|k| f64::from(p[k] - mid[k]))).collect();
    let half = (FOV.to_radians() / 2.0).tan();
    let ways = [-1.0, -0.5, 0.0, 0.5, 1.0].map(|k| { let e = from(1.0, ROUND + SWAY * k).eye; let l = e[0].hypot(e[2]); let r = [e[2] / l, 0.0, -e[0] / l]; let up = [-e[1] * e[0] / l, l, -e[1] * e[2] / l]; (e, r, up) });
    let dot = |a: &V, b: &V| a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    let far = ways.iter().flat_map(|w| points.iter().map(move |p| dot(p, &w.0) + (dot(p, &w.1).abs() / WIDE).max(dot(p, &w.2).abs()) / half / PART)).fold(1.0, f64::max);
    let mut b = [1.0f64, 1.0, 0.0, 0.0];
    for (e, r, up) in &ways { for p in &points { let k = 0.5 / (far - dot(p, e)) / half; let (x, y) = (0.5 + dot(p, r) * k / WIDE, 0.5 - dot(p, up) * k); b = [b[0].min(x), b[1].min(y), b[2].max(x), b[3].max(y)] } }
    Some(Pose { far, bounds: b.map(|v| v as f32), paint: GREY, things: Arc::new(all) })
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
