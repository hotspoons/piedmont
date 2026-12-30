//! What stands about and does not move: the shapes of it, each made once, and one of them put in a place.
use crate::figures::{models, root};
pub use crate::kit::Kit;
use crate::kit::{HEAD, LENSES, POLE_HIGH};
use piedmont_core::{net::{Light, Node}, Long};
use piedmont_engine::{World, files::breath, outcrops::{Slopes, Stone}, regions::Regions, plan::Plan, rapier3d::math::Pose, site::Tile, solid::foot, stand::{Made, Named, Post, Run, What}, streams::Beds, wreck::Fallen};
use piedmont_render::{Foot, Gpu, Lamp, Part, Point, Scene, Shapes, Thing, Tree};

type S = [f64; 3];

/// a shape in the making: flat faces, each with its colour and its finish (how rough, how much of a metal, how much of a lamp)
pub struct Shape<'a> { s: &'a mut Shapes, first: u32, start: u32, pub tint: S, pub finish: [u8; 3], /** 1 to 4: whoever puts it somewhere says the colour */ pub slot: i8, /** what it is made of, where that is not for its finish to say: 3 poured, 4 laid of blocks, 5 poured and beside a lane (cast_look.wgsl), 6 the sheeting of a sign, that sends a headlamp's light back */ pub mark: u8 }
impl<'a> Shape<'a> {
    pub fn new(s: &'a mut Shapes) -> Self { let (first, start) = (s.corners.len() as u32, s.idx.len() as u32); Shape { s, first, start, tint: [0.5; 3], finish: [180, 0, 0], slot: 0, mark: 0 } }
    pub fn done(self) -> u32 { self.s.end(self.first, self.start) }
    pub fn point(&mut self, at: S, n: S) -> u32 {
        let b = |v: f64| (v * 127.0) as i8;
        self.s.corners.push(Point { at: at.map(|v| v as f32), n: [b(n[0]), b(n[1]), b(n[2]), self.slot], tint: root(self.tint), finish: [self.finish[0], self.finish[1], self.finish[2], self.mark] });
        self.s.corners.len() as u32 - 1
    }
    pub fn three(&mut self, i: [u32; 3]) { self.s.idx.extend(i) }
    /// how many corners there are by now, and those from one on
    pub fn len(&self) -> usize { self.s.corners.len() }
    pub fn corners(&mut self, from: usize) -> &mut [Point] { &mut self.s.corners[from..] }
}
fn unit(a: S) -> S { let l = a.iter().map(|v| v * v).sum::<f64>().sqrt().max(1e-9); a.map(|v| v / l) }
fn cross(a: S, b: S) -> S { [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] }
fn less(a: S, b: S) -> S { [a[0] - b[0], a[1] - b[1], a[2] - b[2]] }

/// a stone a metre long, a third of it in the ground: a ball of eighty faces, pushed about
fn rock(s: &mut Shapes, own: f64) -> u32 {
    let g = (1.0 + 5f64.sqrt()) / 2.0;
    let mut v: Vec<S> = [(-1.0, g, 0.0), (1.0, g, 0.0), (-1.0, -g, 0.0), (1.0, -g, 0.0), (0.0, -1.0, g), (0.0, 1.0, g), (0.0, -1.0, -g), (0.0, 1.0, -g), (g, 0.0, -1.0), (g, 0.0, 1.0), (-g, 0.0, -1.0), (-g, 0.0, 1.0)].map(|p| unit([p.0, p.1, p.2])).to_vec();
    let mut f: Vec<[usize; 3]> = vec![[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
    let mut mid = std::collections::HashMap::new();
    f = f.iter().flat_map(|&[a, b, c]| {
        let mut half = |a: usize, b: usize| *mid.entry((a.min(b), a.max(b))).or_insert_with(|| { v.push(unit([0, 1, 2].map(|i| v[a][i] + v[b][i]))); v.len() - 1 });
        let (d, e, g) = (half(a, b), half(b, c), half(c, a));
        [[a, d, g], [b, e, d], [c, g, e], [d, e, g]]
    }).collect();
    // cut off by a few planes, which is how a stone breaks, and a little uneven
    let wave = |p: S, k: f64| ((p[0] * 2.7 + own * 3.1 + k).sin() + (p[1] * 3.3 + own * 5.7 + k * 1.7).sin() + (p[2] * 2.9 + own * 7.9 + k * 2.3).sin()) / 3.0;
    let cuts: Vec<(S, f64)> = (0..7).map(|k| { let a = f64::from(k) * 2.399 + own * 9.0; let y = 1.0 - 2.0 * (f64::from(k) + 0.5) / 7.0; let r = (1.0 - y * y).sqrt(); ([a.cos() * r, y, a.sin() * r], 0.66 + 0.2 * ((f64::from(k) * 1.7 + own * 13.0).sin() * 0.5 + 0.5)) }).collect();
    let p: Vec<S> = v.iter().map(|q| {
        let far = cuts.iter().fold(1.0 + 0.16 * wave(*q, 1.0), |l, (n, d)| { let c = n[0] * q[0] + n[1] * q[1] + n[2] * q[2]; if c > 0.05 { l.min(d / c) } else { l } });
        [q[0] * far * 0.56, q[1] * far * (0.3 + 0.1 * own) + 0.1, q[2] * far * (0.36 + 0.1 * (1.0 - own))]
    }).collect();
    let mut n = vec![[0.0; 3]; p.len()];
    for t in &f { let c = cross(less(p[t[1]], p[t[0]]), less(p[t[2]], p[t[0]])); for i in t { for k in 0..3 { n[*i][k] += c[k] } } }
    let mut o = Shape::new(s);
    (o.slot, o.finish) = (1, [225, 0, 0]);
    let ids: Vec<u32> = p.iter().zip(&n).map(|(p, n)| o.point(*p, unit(*n))).collect();
    for t in &f { o.three(t.map(|i| ids[i])) }
    o.done()
}
pub fn shapes(s: &mut Shapes) -> Kit {
    let rocks = [0.1, 0.4, 0.65, 0.95].map(|o| rock(s, o));
    let first = s.corners.len();
    let lamps = crate::lamps::shapes(s);
    for p in &mut s.corners[first..] { p.finish[3] = if p.finish[2] > 0 { 0 } else { 1 } }
    let (arms, heap, litter) = (crate::arms::shapes(s), crate::heaps::shape(s), crate::litter::shapes(s));
    let marks = crate::markers::forms::shapes(s);
    // (a pole of wood)
    let first = s.corners.len();
    let utility = crate::pylon::shape(s);
    for p in &mut s.corners[first..] { p.finish[3] = 2 }
    let first = s.corners.len();
    let kit = Kit { marks, lamps, arms, utility, heap, litter, ..crate::kit::kit(s, rocks) };
    // What gives light, glass and water stay clean, and so does a hedge; what is rough and no metal is concrete or wood, which does not rust.
    for p in &mut s.corners[first..] { let [rough, metal, lamp, mark] = p.finish; p.finish[3] = if mark > 0 { mark } else if lamp > 0 || !(40..240).contains(&rough) { 0 } else if metal == 0 && rough >= 180 { 2 } else { 1 } }
    kit
}

/// one of a shape at a place, turned from east to north, so much larger each way
pub fn put(shape: u32, at: S, yaw: f64, size: S, tint: S) -> Thing {
    let (s, c) = yaw.sin_cos();
    Thing { shape, m: [[(c * size[0]) as f32, 0.0, (s * size[2]) as f32, at[0] as f32], [0.0, size[1] as f32, 0.0, at[1] as f32], [(-s * size[0]) as f32, 0.0, (c * size[2]) as f32, at[2] as f32]], tint: [root(tint); 4] }
}
/// a stable 0 to 1 out of a place
pub fn chance(a: f64, b: f64) -> f64 { crate::street::own(((a * 16.0).round() as i64 as u32).wrapping_mul(73_856_093) as usize ^ ((b * 16.0).round() as i64 as u32).wrapping_mul(19_349_663) as usize) }

/// The rocks of a stream (`world/streamrocks.ts`), by the points of its fine ground, `each` of which stands for so many
/// square metres: boulders in a rocky reach and up its steep banks, cobbles on a gravel one, next to none in sand.
pub fn rocks(beds: &Beds, plan: &Plan, points: &[[f32; 3]], each: f64) -> Vec<Thing> {
    const MANY: [f64; 4] = [0.0, 0.004, 0.05, 0.11];
    const MOST: usize = 1500;
    let mut out: Vec<(f64, Thing)> = vec![];
    for p in points {
        let [x, y, z] = p.map(f64::from);
        let c = chance(x, z);
        if c > 0.2 * each { continue }
        let Some(n) = beds.near(x, z).filter(|n| n.whole >= 1.0 && n.share() > 0.25) else { continue };
        let wild = (0.35 + n.rough / 9.0 + n.slope * 12.0).min(1.8);
        if c >= MANY[usize::from(n.bed.min(3))] * n.stones * wild * each || plan.edge_in(x, z, 1.0).is_some_and(|d| d < 1.0) || plan.interchange(x, z) { continue }
        let (a, b) = (chance(z, x + 7.0), chance(x + 31.0, z));
        // many small and few big; the big ones where it is wild, and none wider than a third of the stream
        let size = if n.bed == 3 { 0.4 + 1.9 * a * a * wild } else { 0.2 + 0.5 * a * a }.min(0.3 + n.half * 0.6);
        let grey = 0.06 + 0.07 * b;
        out.push((size, put(models().kit.rocks[(a * 997.0) as usize % 4], [x, y, z], b * 6.283, [size; 3], [grey * 1.04, grey, grey * 0.92])));
    }
    out.sort_by(|a, b| b.0.total_cmp(&a.0));
    out.truncate(MOST);
    out.into_iter().map(|o| o.1).collect()
}

/// The rock of steep places and what the map marks as rock, as far as it is on this tile (outcrops.rs of the engine).
pub async fn outcrops(t: &Tile, plan: &Plan, r: &Regions) -> Vec<Thing> {
    let mut out = vec![];
    // (deeper in the ground than a loose one: it is the hill itself that shows there)
    let put_ = |s: &Stone, y: f64, deep: f64| put(models().kit.rocks[(s.own * 997.0) as usize % 4], [s.at[0], y - deep * s.size, s.at[1]], s.own * 6.283, [s.size; 3], s.tint);
    if let Some(mut s) = Slopes::of(t, plan, r) {
        for k in s.rows() { s.row(k); if k % 8 == 7 { breath().await } }
        for (i, s) in s.done().iter().enumerate() { if let Some(y) = t.beside(s.at[0], s.at[1]) { out.push(put_(s, y, 0.16)) } if i % 256 == 255 { breath().await } }
    }
    for o in &plan.outcrops {
        breath().await;
        for s in o.stones(plan) {
            if t.ground(s.at[0], s.at[1]).is_none() { continue }
            let Some(y) = t.beside(s.at[0], s.at[1]) else { continue };
            out.push(put_(&s, y, 0.12))
        }
    }
    out
}

/// looking at a bearing, clockwise from north
fn facing(shape: u32, at: S, bearing: f64) -> Thing { put(shape, at, std::f64::consts::PI - bearing.to_radians(), [1.0; 3], [0.5; 3]) }
/// the same, so much longer from left to right
fn drawn(shape: u32, at: S, bearing: f64, long: f64) -> Thing { put(shape, at, std::f64::consts::PI - bearing.to_radians(), [long, 1.0, 1.0], [0.5; 3]) }
/// What the signals near by show: the lens that is lit in each head, and its light.
pub fn signals(w: &World) -> (Vec<Thing>, Vec<Lamp>) {
    const SEEN: f64 = 260.0;
    let (mut lit, mut lamps) = (vec![], vec![]);
    let Some(site) = &w.site else { return (lit, lamps) };
    let eye = w.camera.eye;
    let net = w.traffic.as_ref().map(|t| (&t.t.d.net, t.t.d.clock.unwrap_or(t.t.d.now)));
    let nodes: Vec<&Node> = net.iter().flat_map(|n| &n.0.nodes).filter(|n| n.signals && (n.x - eye[0]).long(-n.y - eye[2]) < SEEN + 50.0).collect();
    for (at, b, pole) in site.drawn.values().filter_map(|t| t.heads.get()).flatten() {
        if !w.solid.gone.is_empty() && w.solid.gone.contains(&foot(*pole)) { continue }
        if (at[0] - eye[0]).long(at[2] - eye[2]) > SEEN { continue }
        // the arm of the nearest junction that comes the way this one looks against
        let (sin, cos) = b.to_radians().sin_cos();
        let near = nodes.iter().map(|n| ((n.x - at[0]).long(-n.y - at[2]), n)).min_by(|a, b| a.0.total_cmp(&b.0)).filter(|n| n.0 < 45.0);
        let arm = near.and_then(|(_, n)| { let (net, now) = net?; n.arms.iter().filter(|a| !net.arms[**a].line.is_nan()).map(|a| { let r = net.arms[*a]; let p = net.point(r.road, r.dir, r.line, 0.0); (-(p.dx * sin + p.dy * cos), *a) }).max_by(|a, b| a.0.total_cmp(&b.0)).filter(|a| a.0 > 0.5).map(|a| net.light(a.1, now)) });
        // (where no traffic goes, one way and the other in turn)
        let show = arm.unwrap_or_else(|| { let t = (w.time + if sin.abs() > cos.abs() { 30.0 } else { 0.0 }) % 60.0; if t < 25.0 { Light::Green } else if t < 29.0 { Light::Amber } else { Light::Red } });
        let (i, glass) = match show { Light::Red => (0, [1.0, 0.03, 0.015]), Light::Amber => (1, [1.0, 0.42, 0.02]), Light::Green => (2, [0.03, 0.85, 0.42]) };
        let p = [at[0], at[1] + LENSES[i], at[2]];
        lit.push(Thing { tint: [root(glass); 4], ..facing(models().kit.lens, p, *b) });
        let c = glass.map(|v| v as f32);
        lamps.push(Lamp { at: [(p[0] + sin * 0.2) as f32, p[1] as f32, (p[2] - cos * 0.2) as f32], range: 9.0, dir: [sin as f32, -0.25, -cos as f32], inner: 0.8, colour: c.map(|v| v * 9.0), outer: 0.1, glass: c.map(|v| v * 3.0), wide: 0.13 });
    }
    (lit, lamps)
}
/// the way a road runs, as a bearing
fn bearing(d: [f64; 2]) -> f64 { d[0].atan2(-d[1]).to_degrees() }

/// The nearest place to the right or the left of somebody at `p` that is `clear` metres off every road and drive.
fn kerbside(plan: &Plan, p: [f64; 2], right: [f64; 2], clear: f64) -> Option<([f64; 2], bool)> {
    for i in 0..32 {
        let d = f64::from(i) * 0.5;
        for side in [1.0, -1.0] {
            let q = [p[0] + right[0] * d * side, p[1] + right[1] * d * side];
            if plan.edge_in(q[0], q[1], clear).is_none_or(|e| e >= clear) && !plan.inside(q[0], q[1], 0.3) { return Some((q, side > 0.0)) }
        }
    }
    None
}
/// A signal's pole: the map has all of a junction's in its middle. It goes to the right hand corner past the junction,
/// where whoever waits for it sees it ahead; `way`: the way they go.
fn over_there(plan: &Plan, p: [f64; 2], way: [f64; 2], right: [f64; 2]) -> Option<([f64; 2], bool)> {
    let mut best: Option<(f64, [f64; 2])> = None;
    for i in 0..16 { for k in 4..44 {
        let (on, by) = (f64::from(i) * 2.0, f64::from(k) * 0.5);
        if best.is_some_and(|b| b.0 <= on * 0.6 + by) { break }
        let q = [p[0] + way[0] * on + right[0] * by, p[1] + way[1] * on + right[1] * by];
        if plan.edge_in(q[0], q[1], 0.7).is_none_or(|e| e >= 0.7) && !plan.inside(q[0], q[1], 0.3) { best = Some((on * 0.6 + by, q)); break }
    } }
    best.map(|b| (b.1, true))
}
/// What the map says stands on this tile, as shapes in their places. `solid` gets what can be run into, and `feet` which of the shapes it is.
pub async fn stood(t: &Tile, plan: &Plan, solid: &mut Vec<Post>, feet: &mut Vec<Foot>) -> Vec<Thing> {
    let mut heads = vec![];
    let k = &models().kit;
    let mut out = vec![];
    let ground = |p: [f64; 2]| t.beside(p[0], p[1]);
    let mut had: Vec<[f64; 2]> = vec![];
    for (i, s) in plan.stood.stands.iter().enumerate() {
        if i % 64 == 63 { breath().await }
        if t.ground(s.at[0], s.at[1]).is_none() || plan.edge(s.at[0], s.at[1]).is_none_or(|e| e > 30.0) && matches!(s.what, What::Signal | What::Stop | What::GiveWay) { continue }
        let sign = match s.what { What::Stop => k.stop, What::GiveWay => k.give_way, What::School => k.school, What::SchoolEnd => k.school_end, What::Exit => k.exit, _ => 0 };
        if sign > 0 || s.what == What::Signal {
            let b = s.yaw.unwrap_or(0.0);
            // (whoever reads it comes from where it looks, and has their right on its left)
            let (sin, cos) = b.to_radians().sin_cos();
            let right = [-cos, -sin];
            let Some((p, own)) = (if s.what == What::Signal { over_there(plan, s.at, [-sin, cos], right) } else { None }).or_else(|| kerbside(plan, s.at, right, 0.6)) else { continue };
            let Some(y) = ground(p) else { continue };
            if sign > 0 {
                if had.iter().any(|q| (q[0] - p[0]).abs() + (q[1] - p[1]).abs() < 0.8) { continue }
                had.push(p);
                stands(solid, feet, out.len(), 1, Post::new(p, y, 0.035, 2.6).breaks(2.0, 18.0));
                out.push(facing(sign, [p[0], y, p[1]], b));
                continue;
            }
            // its arm goes out over the road, as far as it must
            let over = if own { [-right[0], -right[1]] } else { right };
            let Some(hit) = (1..=28).map(|i| f64::from(i) * 0.5).find(|d| plan.edge_in(p[0] + over[0] * d, p[1] + over[1] * d, 0.0).is_some_and(|e| e < 0.0)) else { continue };
            let long = (hit + s.arm * 0.5).clamp(4.0, 14.0);
            let at = [p[0], y, p[1]];
            let first = out.len();
            if !had.iter().any(|q| (q[0] - p[0]).abs() + (q[1] - p[1]).abs() < 0.6) { had.push(p); out.push(facing(k.mast, at, b)); solid.push(Post::new(p, y, 0.2, 6.4).breaks(450.0, 420.0)) }
            out.push(drawn(k.arm, at, if own { b } else { b + 180.0 }, long));
            if let Some(p) = solid.last_mut().filter(|q| q.at == p) { let (sin, cos) = (if own { b } else { b + 180.0 }).to_radians().sin_cos(); p.arm = [cos * long, 6.0, sin * long] }
            for i in 0..s.lanes {
                let f = long * if s.lanes == 1 { 0.62 } else { 0.3 + 0.66 * f64::from(i) / f64::from(s.lanes - 1) };
                let at = [p[0] + over[0] * f, y + HEAD, p[1] + over[1] * f];
                heads.push((at, b, p));
                out.push(facing(k.head, at, b));
            }
            feet.push(Foot { at: foot(p), part: Part::Props(first as u32, out.len() as u32) });
            continue;
        }
        let shape = match s.what { What::Bench => k.bench, What::Bin => k.bin, What::Hydrant => k.hydrant, What::BusStop => k.bus_stop, What::Shelter => k.shelter, What::Bollard => k.bollard, What::Rack => k.rack, What::Table => k.table, What::Flagpole => k.flagpole, What::Fountain => k.fountain, What::PostBox => k.post_box, What::Machine => k.machine, What::Clock => k.clock, What::Stone => k.stone, _ => continue };
        let road = plan.road_at(s.at[0], s.at[1], 30.0);
        // (a map's point is often in the road it belongs to)
        let clear = match s.what { What::Bollard => -9.0, What::Shelter => 1.4, What::Hydrant | What::BusStop | What::Bench | What::Bin => 0.5, _ => 0.3 };
        let right = road.map_or([1.0, 0.0], |(_, _, q, d)| { let r = [-d[1], d[0]]; if (s.at[0] - q[0]) * r[0] + (s.at[1] - q[1]) * r[1] < 0.0 { [-r[0], -r[1]] } else { r } });
        let p = if plan.edge_in(s.at[0], s.at[1], clear).is_none_or(|e| e >= clear) { s.at } else { match kerbside(plan, s.at, right, clear) { Some(p) => p.0, None => continue } };
        if plan.inside(p[0], p[1], 0.2) { continue }
        let Some(y) = ground(p) else { continue };
        // it looks where the map says, or at its road; a stop's sign looks along it, at who drives up on that side
        let b = s.yaw.unwrap_or_else(|| match (s.what, road) {
            (What::BusStop, Some((_, _, q, d))) => { let r = (p[0] - q[0]) * -d[1] + (p[1] - q[1]) * d[0] > 0.0; bearing(if r { [-d[0], -d[1]] } else { d }) }
            (_, Some((_, _, q, _))) if q != p => bearing([q[0] - p[0], q[1] - p[1]]),
            _ => chance(p[0], p[1]) * 360.0,
        });
        // what it takes to break each, kJ of a vehicle, and what then comes off, kg; long ones lie across the way they look
        let post = |r: f64, high: f64| Post::new(p, y, r, high);
        let long = |half: f64, r: f64, high: f64| { let (sin, cos) = b.to_radians().sin_cos(); Post { run: [cos * half, sin * half], ..post(r, high) } };
        let it = match s.what {
            What::Hydrant => post(0.17, 0.8).breaks(45.0, 70.0), What::Bollard => post(0.1, 0.96).breaks(110.0, 60.0), What::Flagpole => post(0.1, 9.0).breaks(40.0, 90.0),
            What::PostBox => post(0.3, 1.2).breaks(12.0, 60.0), What::Machine => post(0.4, 1.7).breaks(15.0, 250.0), What::Clock => post(0.15, 3.8).breaks(60.0, 200.0),
            What::Bench => long(0.85, 0.25, 0.85).breaks(6.0, 60.0).of(Made::Wood), What::Table => long(0.9, 0.75, 0.75).breaks(6.0, 70.0).of(Made::Wood), What::Rack => post(0.4, 0.85).breaks(6.0, 40.0), What::Shelter => long(1.7, 0.6, 2.4).breaks(25.0, 350.0).of(Made::Glass),
            What::Bin => post(0.28, 1.0).breaks(1.5, 25.0), What::BusStop => post(0.035, 2.7).breaks(2.0, 18.0), What::Fountain => post(2.0, 0.5), _ => post(0.55, 1.3),
        };
        stands(solid, feet, out.len(), 1, it);
        out.push(facing(shape, [p[0], y, p[1]], b));
    }
    let _ = t.heads.set(heads);
    limits(t, plan, &mut had, &mut out, solid, feet).await;
    for j in &plan.stood.names { breath().await; let all = names(t, plan, j); if let Some(p) = all.first() { let [x, y, z] = [0, 1, 2].map(|i| f64::from(p.m[i][3])); stands(solid, feet, out.len(), all.len(), Post::new([x, z], y, 0.04, 3.4).breaks(2.0, 20.0)) } out.extend(all) }
    for b in &plan.stood.barriers {
        breath().await;
        let shape = k.runs[b.run as usize];
        let held = if b.run == Run::Holds { held(&b.line, &ground, &|p| plan.edge_in(p[0], p[1], 0.5).is_none_or(|e| e > 0.3)).await } else { vec![] };
        for (i, w) in b.line.windows(2).enumerate() {
            let m = [(w[0][0] + w[1][0]) / 2.0, (w[0][1] + w[1][1]) / 2.0];
            // (none across a road or a drive: the map's line goes on where there is a gate)
            if t.ground(m[0], m[1]).is_none() || plan.edge_in(m[0], m[1], 0.2).is_some_and(|e| e < match b.run { Run::Guard => 0.2, Run::Jersey | Run::Cable => -1.2, _ => 0.05 }) { continue }
            let (dx, dz) = (w[1][0] - w[0][0], w[1][1] - w[0][1]);
            let l = dx.long(dz);
            if !(0.2..=12.0).contains(&l) { continue }
            let (Some(mut y0), Some(mut y1)) = (ground(w[0]), ground(w[1])) else { continue };
            // (one that is well over the ground is on a deck, and the map says how high)
            if let Some([a, c]) = b.up.get(i..i + 2) { if a - y0 > 1.5 && c - y1 > 1.5 { (y0, y1) = (*a, *c) } }
            let mut high = b.high;
            let n = [-dz / l, dx / l];
            let mut flip = false;
            let (mut w, mut m, mut deep) = ([w[0], w[1]], m, 1.0);
            let (mut dx, mut dz, mut l, mut n) = (dx, dz, l, n);
            if let Some([a, c]) = held.get(i..i + 2) {
                // from under the lower ground to one line along the top, and as thick as it is to the bank behind it
                let thick = a.thick.max(c.thick);
                let on = |h: &Held, p: [f64; 2]| [0, 1].map(|k| p[k] + h.to[k] * (h.front + thick / 2.0));
                w = [on(a, w[0]), on(c, w[1])];
                (dx, dz, m) = (w[1][0] - w[0][0], w[1][1] - w[0][1], [0, 1].map(|k| (w[0][k] + w[1][k]) / 2.0));
                l = dx.long(dz);
                if l < 0.05 { continue }
                n = [-dz / l, dx / l];
                high = (a.top - a.foot).max(c.top - c.foot) + 0.1;
                (y0, y1, deep) = (a.top - high, c.top - high, thick / 0.36);
                // (where it turns, each length goes on until it meets the face of the other)
                let more = |h: &Held| { let c = (h.to[0] * n[0] + h.to[1] * n[1]).abs().clamp(0.7, 1.0); thick / 2.0 * (1.0 - c * c).sqrt() / c / l };
                let (e, g) = (more(a), more(c));
                (w[0], y0) = ([w[0][0] - dx * e, w[0][1] - dz * e], y0 - (y1 - y0) * e);
                (dx, dz, l) = (dx * (1.0 + e + g), dz * (1.0 + e + g), l * (1.0 + e + g));
            } else if b.run == Run::Guard { high = 0.8; flip = plan.road_at(m[0], m[1], 40.0).is_some_and(|(_, _, q, _)| (q[0] - m[0]) * n[0] + (q[1] - m[1]) * n[1] < 0.0) }
            let (from, dx, dz, y, dy, n) = if flip { (w[1], -dx, -dz, y1, y0 - y1, [-n[0], -n[1]]) } else { (w[0], dx, dz, y0, y1 - y0, n) };
            out.push(Thing { shape, m: [[dx as f32, 0.0, (n[0] * deep) as f32, from[0] as f32], [dy as f32, high as f32, 0.0, y as f32], [dz as f32, 0.0, (n[1] * deep) as f32, from[1] as f32]], tint: [root([0.5; 3]); 4] });
            if b.run != Run::Hedge {
                let p = Post { run: [dx / 2.0, dz / 2.0], ..Post::new(m, y0.min(y1), match b.run { Run::Wall => 0.18, Run::Holds => 0.18 * deep, Run::Jersey => 0.2, _ => 0.08 }, high + (y1 - y0).abs()) };
                let (kj, kg) = match b.run { Run::Boards => (4.0, 14.0), Run::Mesh => (8.0, 9.0), Run::Bars => (18.0, 16.0), Run::Rails => (5.0, 12.0), Run::Wall => (65.0 * high.max(0.5), 700.0 * high), Run::Jersey => (600.0, 600.0), Run::Cable => (100.0, 8.0), _ => (140.0, 14.0) };
                feet.push(Foot { at: foot(m), part: Part::Props(out.len() as u32 - 1, out.len() as u32) });
                // (what holds a bank up has the bank behind it)
                let p = p.of(match b.run { Run::Boards | Run::Rails => Made::Wood, Run::Wall | Run::Holds | Run::Jersey => Made::Stone, _ => Made::Metal });
                solid.push(if b.run == Run::Holds { p } else { p.breaks(kj * l / 2.0, kg * l) })
            }
        }
    }
    out
}
/// What holds a bank up, at a point of its line: the way to the bank, how far that way its face is, the ground at its foot, its upper edge, and how thick it is
struct Held { to: [f64; 2], front: f64, foot: f64, top: f64, thick: f64 }
/// The map draws such a wall somewhere on the slope, and the ground, which has a post every few metres, takes some of them to
/// climb what is one step: a wall on its line is under the grass. So it stands where the slope begins, and is as thick as it
/// takes to meet the slope behind it, or as high as a thick one does. `free`: is a place beside the road
async fn held(line: &[[f64; 2]], ground: &impl Fn([f64; 2]) -> Option<f64>, free: &impl Fn([f64; 2]) -> bool) -> Vec<Held> {
    const STEP: f64 = 0.3;
    let side = |i: usize| { let (a, b) = (line[i.saturating_sub(1)], line[(i + 1).min(line.len() - 1)]); let l = (b[0] - a[0]).long(b[1] - a[1]).max(1e-6); [-(b[1] - a[1]) / l, (b[0] - a[0]) / l] };
    let at = |p: [f64; 2], n: [f64; 2], k: f64| [p[0] + n[0] * k, p[1] + n[1] * k];
    // (one side of all of it is the bank)
    let mut sum = 0.0;
    for (i, p) in line.iter().enumerate() { if i % 8 == 0 { breath().await } let n = side(i); if let (Some(a), Some(b)) = (ground(at(*p, n, 3.0)), ground(at(*p, n, -3.0))) { sum += a - b } }
    let sign = if sum < 0.0 { -1.0 } else { 1.0 };
    let mut out = vec![];
    for (i, p) in line.iter().enumerate() {
        if i % 4 == 0 { breath().await }
        let to = side(i).map(|v| v * sign);
        let here = ground(*p).unwrap_or(0.0);
        let high = |k: f64| ground(at(*p, to, k)).unwrap_or(here);
        let (mut front, mut foot) = (0.0, here);
        while front > -5.0 { let q = high(front - 2.0 * STEP); if foot - q < 0.14 || !free(at(*p, to, front - 2.0 * STEP)) { break } front -= STEP; foot = high(front) }
        let (mut thick, mut top) = (STEP, high(front + STEP));
        while thick < 1.25 { let q = high(front + thick + STEP); if q - top < 0.05 { break } thick += STEP; top = q }
        // (where there is no bank to speak of it is a low wall)
        out.push(Held { to, front, foot, top: (top + 0.1).max(foot + 0.45), thick: thick.max(0.36) });
    }
    for _ in 0..3 {
        let was: Vec<[f64; 2]> = out.iter().map(|h| [h.front, h.top]).collect();
        for i in 1..out.len().max(1) - 1 { let v = [0, 1].map(|k| (was[i - 1][k] + 2.0 * was[i][k] + was[i + 1][k]) / 4.0); (out[i].front, out[i].top) = (v[0], v[1].max(out[i].foot + 0.3)) }
    }
    out
}
/// The names of the streets that meet at a junction, on a post at its best corner (`buildBlades` in world/intersections.ts).
/// A corner is a way to go rather than a place: outwards, until there is ground to stand on.
fn names(t: &Tile, plan: &Plan, j: &Named) -> Vec<Thing> {
    const HIGH: f64 = 0.26;
    let k = &models().kit;
    let spot = j.corners.iter().find_map(|c| {
        let d = [c[0] - j.at[0], c[1] - j.at[1]];
        let far = d[0].long(d[1]).max(0.01);
        (0..=14).map(|i| { let f = (far + f64::from(i)) / far; [j.at[0] + d[0] * f, j.at[1] + d[1] * f] }).find(|p| plan.edge_in(p[0], p[1], 0.5).is_none_or(|e| e >= 0.5) && !plan.inside(p[0], p[1], 0.2))
    });
    let Some((p, y)) = spot.filter(|p| t.ground(p[0], p[1]).is_some()).and_then(|p| Some((p, t.beside(p[0], p[1])?))) else { return vec![] };
    let mut out = vec![put(k.pole, [p[0], y, p[1]], 0.0, [1.0; 3], [0.5; 3])];
    let cap = HIGH * 0.5;
    for (i, (name, bearing)) in j.blades.iter().enumerate() {
        let wide: f64 = name.chars().filter_map(|c| k.letters.get(&c)).map(|l| l.1 * cap).sum();
        let (sin, cos) = bearing.to_radians().sin_cos();
        let yaw = (-cos).atan2(-sin);
        let high = y + POLE_HIGH + i as f64 * (HIGH + 0.035) + HIGH / 2.0;
        let long = (HIGH * 2.6).max(wide + HIGH * 0.7);
        out.push(put(k.blade, [p[0], high, p[1]], yaw, [long, HIGH, 0.008], [0.52, 0.52, 0.5]));
        out.push(put(k.blade, [p[0], high, p[1]], yaw, [long - 0.03, HIGH - 0.03, 0.014], [0.008, 0.13, 0.062]));
        // (it is read from either side)
        for yaw in [yaw, yaw + std::f64::consts::PI] {
            let (s, c) = yaw.sin_cos();
            let mut x = -wide / 2.0;
            for ch in name.chars() {
                let Some(l) = k.letters.get(&ch) else { continue };
                if l.0 > 0 { out.push(put(l.0, [p[0] + c * x + s * 0.011, high - cap / 2.0, p[1] - s * x + c * 0.011], yaw, [cap; 3], [0.5; 3])) }
                x += l.1 * cap;
            }
        }
    }
    out
}
/// What a road's limit is, on a sign after each of its beginnings and now and then along it (`world/roadsigns.ts`): by
/// its class, as the region's law has it, since the map's own word for it is not read.
async fn limits(t: &Tile, plan: &Plan, had: &mut Vec<[f64; 2]>, out: &mut Vec<Thing>, solid: &mut Vec<Post>, feet: &mut Vec<Foot>) {
    for r in plan.roads.iter() {
        breath().await;
        let mph = match r.law[2] { v if v < 12.0 => 25, v if v < 16.0 => 30, v if v < 19.0 => 40, v if v < 21.0 => 45, _ => 55 };
        let (long, wide) = (r.length(), mph > 25);
        if r.rank.ceil() > 7.0 || (0.05..0.55).contains(&r.rank.fract()) || long < if wide { 180.0 } else { 260.0 } { continue }
        for way in [1.0, -1.0] {
            if way < 0.0 && !r.two_way { continue }
            let mut s = if wide { 85.0 } else { 45.0 };
            while s < long - 40.0 {
                for by in [0.0, 5.0, -5.0, 10.0, -10.0] {
                    let along = if way > 0.0 { s + by } else { long - s - by };
                    let Some((p, d)) = crate::lamps::along(&r.line, along) else { continue };
                    if (p[0] - t.spot(0.5, 0.5)[0]).abs() > 400.0 || (p[1] - t.spot(0.5, 0.5)[1]).abs() > 400.0 || r.decks.iter().any(|q| q.has(along)) { continue }
                    let d = [d[0] * way, d[1] * way];
                    let o = r.off * way + r.half + if r.kerbed { 0.75 } else { 1.9 };
                    let q = [p[0] - d[1] * o, p[1] + d[0] * o];
                    if t.ground(q[0], q[1]).is_none() || plan.edge_in(q[0], q[1], 0.5).is_some_and(|e| e < 0.5) || had.iter().any(|h| (h[0] - q[0]).long(h[1] - q[1]) < 6.0) { continue }
                    let Some(y) = t.beside(q[0], q[1]) else { continue };
                    had.push(q);
                    let shape = models().kit.limits.iter().find(|l| l.0 == mph).map_or(0, |l| l.1);
                    stands(solid, feet, out.len(), 1, Post::new(q, y, 0.035, 2.6).breaks(2.0, 18.0));
                    out.push(facing(shape, [q[0], y, q[1]], bearing([-d[0], -d[1]])));
                    break;
                }
                s += if wide { 650.0 } else { 1e9 };
            }
        }
    }
}
/// something that can be run into, and is the next `n` shapes
fn stands(solid: &mut Vec<Post>, feet: &mut Vec<Foot>, first: usize, n: usize, p: Post) {
    feet.push(Foot { at: foot(p.at), part: Part::Props(first as u32, (first + n) as u32) });
    solid.push(p)
}
/// a stretch of a parapet or a railing once it is off its bridge, in its colour (as the eye has it)
pub fn slab(p: &Post, tint: S) -> Thing {
    let [dx, dz] = p.run;
    let l = dx.long(dz).max(1e-6);
    let light = tint.map(|c| if c <= 0.04045 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) });
    put(models().kit.blade, [p.at[0], p.y + p.high / 2.0, p.at[1]], (-dz).atan2(dx), [l * 1.94, p.high, if p.mass > 100.0 * l { p.r * 1.8 } else { 0.05 }], light)
}
/// What a blast did to the trees that still stand: burnt bark on the side it came from, and pale wood torn out of it, the
/// more the less they hold. Those nearest to the eye, so many at most.
pub fn scars(w: &World) -> Vec<Thing> {
    const FAR: f64 = 200.0;
    const MOST: usize = 150;
    let eye = w.camera.eye;
    let mut near: Vec<_> = w.solid.wreck.scars.values().filter(|s| s.post.tree > 0.0 && s.took > 0.08).map(|s| ((s.post.at[0] - eye[0]).long(s.post.at[1] - eye[2]), s)).filter(|s| s.0 < FAR).collect();
    near.sort_by(|a, b| a.0.total_cmp(&b.0));
    near.truncate(MOST);
    let (splinter, [burnt, torn]) = (models().kit.splinter, models().kit.wounds);
    near.iter().flat_map(|(_, s)| {
        let ([x, z], r, y) = (s.post.at, if s.post.bark > 0.0 { s.post.bark } else { s.post.r }, s.post.y + s.high);
        let to = s.way[0].atan2(s.way[1]);
        // (`size`: across, up and out of the trunk; `out`: how far its top leans away from it)
        let put = |shape: u32, a: f64, off: f64, foot: f64, size: S, out: f64, c: S| {
            let ((sin, cos), [w, l, d]) = (a.sin_cos(), size);
            Thing { shape, m: [[(cos * w) as f32, (sin * out * l) as f32, (sin * d) as f32, (x + sin * off) as f32], [0.0, l as f32, 0.0, foot as f32], [(-sin * w) as f32, (cos * out * l) as f32, (cos * d) as f32, (z + cos * off) as f32]], tint: [root(c); 4] }
        };
        let (dark, open) = ((1.0 + 1.6 * s.took).min(s.high * 1.9), (0.5 + 1.1 * s.took).min(s.high * 1.6));
        let mut all = vec![put(burnt, to, 0.0, y - dark / 2.0, [r * 1.05, dark, r * 1.05], 0.0, [1.0; 3])];
        // (what hardly reached it only blackened it)
        if s.took < 0.2 { return all }
        all.push(put(torn, to, 0.0, y - open / 2.0, [r * 1.085, open, r * 1.085], 0.0, [1.0; 3]));
        // (long and thin, as wood breaks: they stand out all round the edge of the hollow, the lower ones the furthest)
        let n = 10 + (s.took * 16.0) as usize;
        for i in 0..n {
            let c = |k: f64| chance(x + i as f64 * 3.7 + k, z - i as f64 * 1.9 - k);
            let round = (i as f64 + 0.7 * c(0.0)) / n as f64 * std::f64::consts::TAU;
            let (side, up) = round.sin_cos();
            let (wide, long) = (r * (0.04 + 0.07 * c(1.0)), (0.14 + 0.36 * c(2.0) * c(6.0)) * (0.7 + 0.5 * s.took));
            let k = 0.65 + 0.5 * c(5.0);
            all.push(put(splinter, to + side * 0.7, r * 1.02, y + up * open * 0.4 - if up > 0.0 { long * 0.5 } else { 0.0 }, [wide, long, wide * 0.9], 0.15 + 0.35 * c(3.0) + 0.3 * (-up).max(0.0), [0.42 * k, 0.26 * k, 0.13 * k]))
        }
        all
    }).collect()
}
/// Everything that was broken off, on its way or lying there: its shapes, and the trees go to the scene.
pub fn fallen(g: &Gpu, s: &mut Scene, w: &World) -> Vec<Thing> {
    let all = &w.solid.wreck.all;
    // (what was repaired since the last picture)
    if s.raised != w.solid.raised { s.raised = w.solid.raised; let back: Vec<_> = s.gone.iter().filter(|k| !w.solid.gone.contains(*k)).copied().collect(); s.raise(&back) }
    if w.solid.gone.is_empty() { s.forget(); return vec![] }
    if all.is_empty() && s.loose.is_empty() { return vec![] }
    for f in all { if !s.loose.contains_key(&f.n) { let had = s.lose(g, foot(f.post.at)); s.loose.insert(f.n, had); } }
    let mut out = vec![];
    s.fallen.clear();
    let mut had = std::mem::take(&mut s.loose);
    had.retain(|n, _| all.iter().any(|f| f.n == *n));
    for f in all {
        let Some((things, tree)) = had.get(&f.n) else { continue };
        let by = |v: f64| (v * f.lean / std::f64::consts::PI * 32767.0).clamp(-32767.0, 32767.0) as i16;
        s.fallen.extend(tree.map(|t| Tree { lean: f.way.map(by), ..t }));
        out.extend(moved(w, f, things))
    }
    s.loose = had;
    out
}
fn moved<'a>(w: &World, f: &Fallen, things: &'a [Thing]) -> impl Iterator<Item = Thing> + 'a {
    let by: Pose = w.lies(f) * f.from.inverse();
    let c = [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]].map(|[x, y, z]| by.rotation * piedmont_engine::rapier3d::math::Vector::new(x, y, z));
    let r = [0, 1, 2].map(|i| [c[0][i], c[1][i], c[2][i]]);
    things.iter().map(move |t| Thing { m: [0, 1, 2].map(|i| [0, 1, 2, 3].map(|k| (0..3).map(|j| r[i][j] * t.m[j][k]).sum::<f32>() + if k == 3 { by.translation[i] } else { 0.0 })), ..*t })
}

#[cfg(test)]
mod tests {
    use super::*;
    /// a car that is driven along its lane, with a post in it and without
    #[test]
    #[ignore = "wants a baked map, PIEDMONT_MAP"]
    fn a_post_stops_a_car() {
        let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-md".into());
        let gone = |posted: bool| {
            let site = piedmont_os::site(std::path::Path::new(&map)).unwrap();
            let mut g = piedmont_engine::Game::new(piedmont_engine::Start { traffic: 0, ..Default::default() }, Some(site)).unwrap();
            g.world.patient = true;
            while !g.ready(true).unwrap() {}
            for _ in 0..30 { g.frame(1.0 / 60.0); }
            let from = g.world.here();
            let ([dx, dz], _) = g.world.heading();
            let l = dx.hypot(dz);
            if posted { for t in g.world.site.as_ref().unwrap().tiles.values() { let p = [from[0] + dx / l * 12.0, from[2] + dz / l * 12.0]; if let Some(y) = t.ground(p[0], p[1]) { let _ = t.posts.set(piedmont_engine::solid::Posts::of(vec![Post::new(p, y, 0.2, 5.0)])); } } }
            for _ in 0..240 { g.world.cruise(12.0, 1.0 / 60.0); g.frame(1.0 / 60.0); }
            let to = g.world.here();
            (to[0] - from[0]).hypot(to[2] - from[2])
        };
        let (free, held) = (gone(false), gone(true));
        println!("{free:.1} m without it, {held:.1} m with it");
        assert!(free > 20.0 && held < 12.0);
    }
}
