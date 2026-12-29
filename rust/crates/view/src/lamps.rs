//! Street lamps, and those of car parks (`world/roadside.ts`, `world/lotlamps.ts`): a globe or a cobra head along a city
//! street, a cobra head along a suburb's wide roads, a lantern at a subdivision's corners, and two boxes on a square pole
//! where cars are parked. Whether one stands at a place is worked out from what is round that place alone, so that two
//! tiles agree about what stands between them.
use crate::{house::Build, street::own};
use piedmont_core::Long;
use piedmont_engine::{files::breath, plan::{from_ring, within, area, Plan, Road, Zone}, site::Tile, stand::Post};
use crate::props::{put, Shape};
use piedmont_engine::solid::foot;
use piedmont_render::{Foot as Of, Lamp, Part, Shapes};

type P = [f64; 2];
type S = [f64; 3];
#[derive(Clone, Copy, PartialEq, Debug)]
enum Kind { Globe, Cobra, Lantern, Lot }
/// one that may stand: which way its arm goes, and what counts more where two are too near each other
struct May { at: P, arm: P, road: P, kind: Kind, apart: f64, first: (f64, usize, i64) }

const STEEL: S = [0.3, 0.305, 0.31];
const IRON: S = [0.02, 0.022, 0.022];
const BRONZE: S = [0.035, 0.03, 0.026];
const CONCRETE: S = [0.42, 0.41, 0.38];

/// the place so far along a line, and the way it runs there
pub fn along(line: &[P], mut s: f64) -> Option<(P, P)> {
    for w in line.windows(2) {
        let l = (w[1][0] - w[0][0]).long(w[1][1] - w[0][1]);
        if l < 1e-9 { continue }
        let d = [(w[1][0] - w[0][0]) / l, (w[1][1] - w[0][1]) / l];
        if s <= l { return Some(([w[0][0] + d[0] * s, w[0][1] + d[1] * s], d)) }
        s -= l;
    }
    None
}
/// the same for places further and further along: it goes on from where the last one was
struct Along<'a> { line: &'a [P], i: usize, from: f64 }
impl Along<'_> {
    fn at(&mut self, s: f64) -> Option<(P, P)> {
        while let Some(w) = self.line.get(self.i..self.i + 2) {
            let l = (w[1][0] - w[0][0]).long(w[1][1] - w[0][1]);
            let left = s - self.from;
            if l >= 1e-9 && left <= l { let d = [(w[1][0] - w[0][0]) / l, (w[1][1] - w[0][1]) / l]; return Some(([w[0][0] + d[0] * left, w[0][1] + d[1] * left], d)) }
            if l >= 1e-9 { self.from += l }
            self.i += 1;
        }
        None
    }
}
/// Is it a city's street: do large buildings stand on both sides of it, or on one of a wide one?
fn city(plan: &Plan, p: P, d: P, local: bool) -> bool {
    let mut side = [false; 2];
    for b in plan.homes(p[0], p[1], 150.0) {
        if (b.area < 400.0 && b.height < 12.0) || (b.mid[0] - p[0]).abs() > 150.0 || (b.mid[1] - p[1]).abs() > 150.0 || from_ring(&b.ring, p[0], p[1]) > 35.0 { continue }
        side[usize::from((b.mid[0] - p[0]) * d[1] - (b.mid[1] - p[1]) * d[0] > 0.0)] = true;
        if !local || side == [true; 2] { return true }
    }
    false
}
/// do people live or work about here?
fn lived_in(plan: &Plan, p: P) -> bool {
    match plan.zone(p[0], p[1]) { Some(z) => z == Zone::Kept, None => plan.homes(p[0], p[1], 70.0).any(|b| (b.mid[0] - p[0]).abs() < 70.0 && (b.mid[1] - p[1]).abs() < 70.0) }
}
/// Where one can stand beside a road, near a place on it: clear of every road and drive, a little further on if it must.
fn stand(plan: &Plan, r: &Road, s: f64, side: f64, back: f64, clear: f64) -> Option<(P, P, P)> {
    [0.0, 3.0, -3.0, 6.0, -6.0, 9.0, -9.0].iter().find_map(|n| {
        let s = s + n;
        if s < 0.0 || r.decks.iter().any(|d| d.has(s)) { return None }
        let (p, d) = along(&r.line, s)?;
        let right = [-d[1], d[0]];
        let out = r.off + side * (r.half + back);
        let at = [p[0] + right[0] * out, p[1] + right[1] * out];
        (plan.edge(at[0], at[1]).is_none_or(|e| e >= clear) && !plan.inside(at[0], at[1], 0.4)).then_some((at, [-side * right[0], -side * right[1]], p))
    })
}
async fn beside(plan: &Plan, lo: P, hi: P) -> Vec<May> {
    let mut all = vec![];
    let near = |p: &P, by: f64| (0..2).all(|i| p[i] > lo[i] - by && p[i] < hi[i] + by);
    for (i, r) in plan.roads.iter().enumerate() {
        // (motorways and their ramps have none, and a road nobody lives on neither)
        let class = r.rank.ceil();
        if !(1.0..=7.0).contains(&class) || (0.05..0.55).contains(&r.rank.fract()) || !r.line.windows(2).any(|w| near(&w[0], 60.0) || near(&w[1], 60.0) || crosses(w, lo, hi)) { continue }
        let (long, seed) = (r.length(), own(r.mark() ^ 77));
        let first = |k: usize| (r.rank, r.mark(), k as i64);
        let back = if r.kerbed { 0.65 } else { 2.2 };
        let local = class > 4.0;
        for town in [true, false] {
            if !town && local { continue }
            let (kind, gap) = if town && r.half <= 7.5 { (Kind::Globe, 20.0) } else if town { (Kind::Cobra, 30.0) } else { (Kind::Cobra, 45.0) };
            let mut s = gap * (0.3 + 0.4 * seed);
            let mut k = 0;
            let mut on = Along { line: &r.line, i: 0, from: 0.0 };
            while s < long - 4.0 {
                let here = on.at(s).filter(|h| near(&h.0, 40.0));
                if let Some((p, d)) = here { if city(plan, p, d, local) == town && (town || lived_in(plan, p)) {
                    if let Some((at, arm, road)) = stand(plan, r, s, if k % 2 == 0 { 1.0 } else { -1.0 }, back, 0.45) { all.push(May { at, arm, road, kind, apart: gap * 0.55, first: first(k) }) }
                } }
                if k % 16 == 15 { breath().await }
                s += gap; k += 1;
            }
        }
        // a lantern where it comes out on another
        if local { for (k, end) in [0.0, long].into_iter().enumerate() {
            let p = if k == 0 { r.line[0] } else { r.line[r.line.len() - 1] };
            if !near(&p, 40.0) { continue }
            let Some(other) = plan.roads.edge(p[0], p[1], |w| w != i).filter(|h| h.d < 0.5) else { continue };
            let s = 12.0f64.max(plan.roads[other.who].half + 4.0);
            if s > long * 0.6 || !lived_in(plan, p) { continue }
            if let Some((at, arm, road)) = stand(plan, r, (end - s).abs(), if own(r.mark() ^ k ^ 5) < 0.5 { -1.0 } else { 1.0 }, 0.75, 0.5) { all.push(May { at, arm, road, kind: Kind::Lantern, apart: 32.0, first: (r.rank + 10.0, r.mark(), k as i64) }) }
        } }
        breath().await;
    }
    // and where the map has one: over a wide road an arm, and else a globe
    for s in plan.stood.stands.iter().filter(|s| s.what == piedmont_engine::stand::What::Lamp && near(&s.at, 40.0)) {
        if plan.edge(s.at[0], s.at[1]).is_some_and(|e| e < 0.2) || plan.inside(s.at[0], s.at[1], 0.2) { continue }
        let road = plan.road_at(s.at[0], s.at[1], 14.0);
        let (arm, kind) = road.map_or(([1.0, 0.0], Kind::Globe), |(r, far, p, _)| { let l = far.max(0.01); ([(p[0] - s.at[0]) / l, (p[1] - s.at[1]) / l], if plan.roads[r].half > 4.2 { Kind::Cobra } else { Kind::Globe }) });
        all.push(May { at: s.at, arm, road: s.at, kind, apart: 9.0, first: (-2.0, (s.at[0] * 10.0) as i64 as usize, (s.at[1] * 10.0) as i64) });
    }
    for l in &plan.lots {
        // (rows of cars run along its longest side; the poles stand between them)
        if area(l).abs() < 900.0 || !l.iter().any(|p| near(p, 200.0)) { continue }
        let n = l.len();
        let Some((o, d)) = (0..n).map(|i| (l[i], l[(i + 1) % n])).map(|(a, b)| (a, [b[0] - a[0], b[1] - a[1]])).max_by(|a, b| a.1[0].long(a.1[1]).total_cmp(&b.1[0].long(b.1[1]))) else { continue };
        let w = d[0].long(d[1]).max(1e-9);
        let d = [d[0] / w, d[1] / w];
        let of = |p: &P| { let q = [p[0] - o[0], p[1] - o[1]]; [q[0] * d[0] + q[1] * d[1], q[1] * d[0] - q[0] * d[1]] };
        let (mut a, mut b) = ([f64::MAX; 2], [f64::MIN; 2]);
        for p in l.iter() { let q = of(p); for i in 0..2 { a[i] = a[i].min(q[i]); b[i] = b[i].max(q[i]) } }
        const EACH: f64 = 34.0;
        let rows = [0, 1].map(|i| ((b[i] - a[i]) / EACH).round().clamp(1.0, 40.0));
        for i in 0..rows[0] as i64 { for k in 0..rows[1] as i64 {
            let q = [a[0] + (i as f64 + 0.5) * (b[0] - a[0]) / rows[0], a[1] + (k as f64 + 0.5) * (b[1] - a[1]) / rows[1]];
            let at = [o[0] + d[0] * q[0] - d[1] * q[1], o[1] + d[1] * q[0] + d[0] * q[1]];
            if !near(&at, 40.0) || !within(l, at[0], at[1]) || from_ring(l, at[0], at[1]) < 1.0 || plan.kerb(at[0], at[1]).is_some_and(|e| e < 1.0) || plan.inside(at[0], at[1], 1.5) { continue }
            all.push(May { at, arm: d, road: at, kind: Kind::Lot, apart: 22.0, first: (-1.0, (at[0] * 10.0) as i64 as usize, (at[1] * 10.0) as i64) });
        } breath().await }
    }
    all.sort_by(|a, b| a.first.0.total_cmp(&b.first.0).then(a.first.1.cmp(&b.first.1)).then(a.first.2.cmp(&b.first.2)));
    let mut out: Vec<May> = vec![];
    for (i, m) in all.into_iter().enumerate() { if !out.iter().any(|o| (o.at[0] - m.at[0]).long(o.at[1] - m.at[1]) < m.apart) { out.push(m) } if i % 64 == 63 { breath().await } }
    out
}
/// may a stretch go over a box, both its ends outside?
fn crosses(w: &[P], lo: P, hi: P) -> bool { (0..2).all(|i| w[0][i].min(w[1][i]) < hi[i] + 60.0 && w[0][i].max(w[1][i]) > lo[i] - 60.0) }

/// where one is, and which way its arm goes: a place given along the arm, up, and across it
#[derive(Clone, Copy)]
struct Foot { at: P, y: f64, arm: P }
impl Foot { fn spot(&self, p: S) -> S { let (a, d) = (self.at, self.arm); [a[0] + d[0] * p[0] - d[1] * p[2], -(a[1] + d[1] * p[0] + d[0] * p[2]), self.y + p[1]] } }
/// a post of `n` sides between two heights
fn post(out: &mut Build, f: &Foot, n: usize, y: P, r: P, tint: S) {
    let at = |k: usize, i: usize| { let t = (k as f64 + 0.5) * std::f64::consts::TAU / n as f64; f.spot([t.cos() * r[i], y[i], -t.sin() * r[i]]) };
    for k in 0..n { out.plain(&[at(k, 0), at(k + 1, 0), at(k + 1, 1), at(k, 1)], tint) }
}
fn bar(out: &mut Build, f: &Foot, a: P, b: P, r: f64, tint: S) {
    let l = (b[0] - a[0]).long(b[1] - a[1]).max(1e-9);
    let n = [-(b[1] - a[1]) / l * r, (b[0] - a[0]) / l * r];
    let c = [[n[0], n[1], 0.0], [0.0, 0.0, r], [-n[0], -n[1], 0.0], [0.0, 0.0, -r]];
    let at = |p: P, k: usize| f.spot([p[0] + c[k % 4][0], p[1] + c[k % 4][1], c[k % 4][2]]);
    for k in 0..4 { out.plain(&[at(a, k), at(a, k + 1), at(b, k + 1), at(b, k)], tint) }
}
/// a box by its middle and its half sizes
fn case(out: &mut Build, f: &Foot, m: S, h: S, tint: S) {
    let c = |x: f64, y: f64, z: f64| f.spot([m[0] + x * h[0], m[1] + y * h[1], m[2] + z * h[2]]);
    let mut face = |p: [S; 4]| out.plain(&p.map(|p| c(p[0], p[1], p[2])), tint);
    face([[-1.0, 1.0, 1.0], [1.0, 1.0, 1.0], [1.0, 1.0, -1.0], [-1.0, 1.0, -1.0]]);
    face([[-1.0, -1.0, -1.0], [1.0, -1.0, -1.0], [1.0, -1.0, 1.0], [-1.0, -1.0, 1.0]]);
    face([[-1.0, -1.0, 1.0], [1.0, -1.0, 1.0], [1.0, 1.0, 1.0], [-1.0, 1.0, 1.0]]);
    face([[1.0, -1.0, -1.0], [-1.0, -1.0, -1.0], [-1.0, 1.0, -1.0], [1.0, 1.0, -1.0]]);
    face([[1.0, -1.0, 1.0], [1.0, -1.0, -1.0], [1.0, 1.0, -1.0], [1.0, 1.0, 1.0]]);
    face([[-1.0, -1.0, -1.0], [-1.0, -1.0, 1.0], [-1.0, 1.0, 1.0], [-1.0, 1.0, -1.0]]);
}
/// builds one, and says what it gives; `whole`: with its small parts
fn build(out: &mut Build, f: &Foot, kind: Kind, whole: bool) -> Lamp {
    const LED: [f32; 3] = [6.0, 5.2, 3.9];
    const WARM: [f32; 3] = [3.0, 2.1, 1.05];
    let lamp = |x: f64, y: f64, colour: [f32; 3], range: f32, down: Option<[f32; 2]>, glass: [f32; 3], wide: f32| {
        let p = f.spot([x, y, 0.0]);
        let [inner, outer] = down.unwrap_or([-2.0, -3.0]);
        Lamp { at: [p[0] as f32, p[2] as f32, -p[1] as f32], range, dir: [0.0, -1.0, 0.0], inner, colour, outer, glass, wide }
    };
    match kind {
        Kind::Cobra => {
            post(out, f, 6, [0.0, 8.3], [0.12, 0.07], STEEL);
            let bend = [[0.0, 8.2], [0.25, 8.62], [1.1, 8.86], [2.5, 8.9]];
            for w in bend.windows(2) { bar(out, f, w[0], w[1], 0.045, STEEL) }
            case(out, f, [2.6, 8.9, 0.0], [0.33, 0.05, 0.13], [0.26, 0.265, 0.27]);
            if whole { post(out, f, 6, [-0.3, 0.12], [0.2, 0.2], STEEL) }
            lamp(2.76, 8.8, [90.0, 80.0, 66.0], 26.0, Some([0.5, 0.13]), LED, 0.3)
        }
        Kind::Globe => {
            post(out, f, 6, [-0.3, 0.45], [0.2, 0.17], IRON);
            post(out, f, 6, [0.45, 3.85], [0.085, 0.06], IRON);
            post(out, f, 6, [3.85, 4.08], [0.07, 0.16], IRON);
            post(out, f, 8, [4.08, 4.32], [0.15, 0.22], [0.8, 0.78, 0.72]);
            post(out, f, 8, [4.32, 4.58], [0.22, 0.08], [0.8, 0.78, 0.72]);
            if whole { post(out, f, 4, [4.58, 4.75], [0.07, 0.01], IRON) }
            lamp(0.0, 4.32, [72.0, 57.0, 38.0], 26.0, None, WARM, 0.46)
        }
        Kind::Lantern => {
            post(out, f, 6, [-0.3, 3.2], [0.06, 0.045], IRON);
            post(out, f, 4, [3.2, 3.6], [0.11, 0.17], [0.6, 0.57, 0.5]);
            post(out, f, 4, [3.6, 3.8], [0.22, 0.03], IRON);
            lamp(0.0, 3.41, [34.0, 26.0, 16.0], 18.0, None, WARM, 0.2)
        }
        Kind::Lot => {
            post(out, f, 8, [-0.3, 0.76], [0.29, 0.29], CONCRETE);
            post(out, f, 4, [0.76, 8.4], [0.09, 0.09], BRONZE);
            for s in [-1.0, 1.0] { case(out, f, [s * 0.67, 8.34, 0.0], [0.33, 0.085, 0.2], BRONZE) }
            if whole { case(out, f, [0.0, 8.32, 0.0], [0.34, 0.03, 0.03], BRONZE); case(out, f, [0.0, 0.775, 0.0], [0.15, 0.015, 0.15], BRONZE) }
            lamp(0.0, 8.2, [170.0, 156.0, 132.0], 32.0, Some([0.45, 0.1]), [6.0, 5.5, 4.7], 0.5)
        }
    }
}
/// one of each kind on its own, its arm to the east
pub fn shapes(s: &mut Shapes) -> [u32; 4] {
    KINDS.map(|k| {
        let (mut b, mut o) = (Build::default(), Shape::new(s));
        build(&mut b, &Foot { at: [0.0; 2], y: 0.0, arm: [1.0, 0.0] }, k, true);
        let ids: Vec<u32> = b.v.iter().map(|v| { o.tint = [0, 1, 2].map(|i| (f64::from(v.tint[i]) / 255.0).powi(2)); o.point(v.at.map(f64::from), [0, 1, 2].map(|i| f64::from(v.n[i]) / 32767.0)) }).collect();
        for t in b.idx.chunks_exact(3) { o.three([0, 1, 2].map(|i| ids[t[i] as usize])) }
        o.done()
    })
}
const KINDS: [Kind; 4] = [Kind::Globe, Kind::Cobra, Kind::Lantern, Kind::Lot];
/// What lamps stand on a tile, and which corners of `out` each is. They give way as such poles do: one beside a road is made
/// to, one in a car park stands on a drum of concrete.
pub async fn all(t: &Tile, plan: &Plan, out: &mut Build) -> Vec<(Lamp, Post, Of)> {
    let c = [t.spot(0.0, 0.0), t.spot(1.0, 0.0), t.spot(0.0, 1.0), t.spot(1.0, 1.0)];
    let (lo, hi) = ([0, 1].map(|i| c.iter().fold(f64::MAX, |v, p| v.min(p[i]))), [0, 1].map(|i| c.iter().fold(f64::MIN, |v, p| v.max(p[i]))));
    let mut lamps = vec![];
    for m in beside(plan, lo, hi).await {
        let Some(y) = t.ground(m.at[0], m.at[1]) else { continue };
        // (not at the foot of a bank, nor on top of one)
        if t.beside(m.road[0], m.road[1]).is_some_and(|r| (r - y).abs() > 3.0) { continue }
        let first = out.v.len() as u32;
        let lamp = build(out, &Foot { at: m.at, y, arm: m.arm }, m.kind, t.fine);
        let i = KINDS.iter().position(|k| *k == m.kind).unwrap();
        let (high, kj, kg) = [(4.6, 35.0, 160.0), (8.6, 45.0, 180.0), (3.6, 12.0, 50.0), (8.4, 380.0, 220.0)][i];
        let loose = put(crate::figures::models().kit.lamps[i], [m.at[0], y, m.at[1]], (-m.arm[1]).atan2(m.arm[0]), [1.0; 3], [0.5; 3]);
        let arm = if m.kind == Kind::Cobra { [m.arm[0] * 2.2, 8.4, m.arm[1] * 2.2] } else { [0.0; 3] };
        lamps.push((lamp, Post { arm, ..Post::new(m.at, y, 0.14, high).breaks(kj, kg) }, Of { at: foot(m.at), part: Part::Walls(first, out.v.len() as u32, Some(loose)) }));
        breath().await;
    }
    lamps
}

#[cfg(test)]
mod tests {
    use super::*;
    fn plan() -> Plan {
        Plan::read(&serde_json::json!({ "branches": [
            { "id": "a", "highway": "secondary", "lanes": 2, "polyline": [[-400, 0], [400, 0]] },
            { "id": "b", "highway": "residential", "lanes": 2, "polyline": [[0, 0], [0, 300]] },
            { "id": "c", "highway": "motorway", "lanes": 3, "polyline": [[-400, -200], [400, -200]] }
        ], "zones": [] }))
    }
    #[test]
    #[ignore = "reads a baked map; says what stands along the roads of its middle"]
    fn along_the_middle() {
        use piedmont_engine::files::Work;
        let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/annapolis-md".into());
        let mut s = piedmont_os::site(std::path::Path::new(&map)).unwrap();
        s.settle(0.0, 0.0);
        let plan = s.plan.clone();
        for r in plan.roads.iter() {
            let mut n = [0; 6];
            let mut at = 5.0;
            while let Some((p, d)) = along(&r.line, at) { at += 20.0; if p[0].long(p[1]) > 250.0 { continue } n[0] += 1; if city(&plan, p, d, r.rank.ceil() > 4.0) { n[1] += 1 } if lived_in(&plan, p) { n[2] += 1 } for (i, k) in [1.0, -1.0].into_iter().enumerate() { if stand(&plan, r, at, k, if r.kerbed { 0.65 } else { 2.2 }, 0.45).is_some() { n[3 + i] += 1 } } if at + 4.0 > r.length() { n[5] += 1 } }
            if n[0] > 0 { println!("{} rank {:.4} half {} two_way {} long {:.0}: {n:?}", r.name, r.rank, r.half, r.two_way, r.length()) }
        }
        let p2 = plan.clone();
        let all = Work::new(None, move |_| async move { beside(&p2, [-250.0; 2], [250.0; 2]).await }).make(Ok(vec![])).finish();
        for m in &all { println!("[{:?} {:.0} {:.0} {:?}", m.kind, m.at[0], -m.at[1], s.tiles.values().filter_map(|t| t.ground(m.at[0], m.at[1])).next()) }
        println!("{:?}", [Kind::Globe, Kind::Cobra, Kind::Lantern, Kind::Lot].map(|k| all.iter().filter(|m| m.kind == k).count()));
    }
    #[test]
    fn a_part_says_the_same_as_the_whole() {
        use piedmont_engine::files::Work;
        let run = |lo: P, hi: P| Work::new(None, move |_| async move { beside(&plan(), lo, hi).await.into_iter().map(|m| (m.at, m.kind)).collect::<Vec<_>>() }).make(Ok(vec![])).finish();
        let whole = run([-500.0; 2], [500.0; 2]);
        let inside = |v: &[(P, Kind)]| { let mut v: Vec<_> = v.iter().filter(|m| m.0.iter().all(|c| c.abs() < 100.0)).map(|m| format!("{m:?}")).collect(); v.sort(); v };
        assert_eq!(inside(&whole), inside(&run([-100.0; 2], [100.0; 2])));
    }
}
