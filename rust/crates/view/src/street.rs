//! The streets of one tile of ground as the renderer's corners: ribbons of asphalt that lie on the ground, a gutter and
//! a kerb along those that have one, turned round the corners, walks, drives, and the lawn banked up behind a kerb.
use piedmont_core::Long;
use piedmont_engine::{bridge::{stations, Deck, On}, ends::{apart, tip, TURN}, files::{breath, doing, looked}, plan::{Hit, Plan, Road, Stop, Ways}, site::{Tile, SEA}, water::fall};
use piedmont_engine::plan::Fronts;
use piedmont_render::{way, Corner, Thing, Way};
use crate::{drives::Town, kept::Map};

type P = [f64; 2];
/// `KERB_H` of tuning.ts
const KERB: f64 = 0.12;
const LANE: f64 = 3.66;
pub const ROAD: u8 = 0;
pub const DRIVE: u8 = 1;
pub const WALK: u8 = 2;
/// the second number of a walk that is the pavement before a house: trees stand in it
pub const PAVEMENT: u8 = 1;
pub const EDGE: u8 = 3;
pub const BAR: u8 = 4;
/// what lies loose, in a colour of its own; paint of a colour; a rail; and a bay's line on a lot
pub const LAID: u8 = 5;
pub const PAINT: u8 = 6;
pub const STEEL: u8 = 7;
pub const LINE: u8 = 8;

/// m: how far the earth beside a walk or a drive comes out from under it, and how much that faces up (`poured` of road_look.wgsl knows it by that)
const SIDE: f64 = 0.07;
const SLOPE: f64 = 0.76;
/// a stable 0 to 1 out of a number
pub fn own(i: usize) -> f64 { let mut h = (i as u32).wrapping_mul(0x9e37_79b1); h ^= h >> 15; h = h.wrapping_mul(0x85eb_ca6b); h ^= h >> 13; f64::from(h) / 4_294_967_296.0 }
/// how old its asphalt is: mostly aged, here and there new (visuals/pavement.ts, PAVE_CLASSES)
fn age(r: &Road) -> [u8; 3] { let seed = own(r.mark()); if seed < 0.15 { [0.12, 0.05, 0.05] } else if seed > 0.85 { [0.75, 0.9, 0.85] } else { [0.6 + 0.16 * own(r.mark() ^ 77), 0.35, 0.55] }.map(|v: f64| (v * 255.0) as u8) }
/// the zero of its lanes: the middle, or on a one-way street the left lane's edge
fn zero(r: &Road) -> f64 { if r.two_way { 0.0 } else if r.kerbed { -r.lanes * LANE / 2.0 } else { r.off - r.half + 1.2 } }
pub struct Streets<'a> { pub(crate) t: &'a Tile, pub(crate) plan: &'a Plan, kept: &'a Map, /** the drives no map has, each with its width along it and what it is laid in */ pub made: Ways, wide: Vec<(Vec<f64>, f64)>, pub ways: Vec<Way>, pub idx: Vec<u32>, /** the banks behind the kerbs, for the ground's own mesh */ pub banks: Vec<[Corner; 4]>, /** m: how far each post of the ground is let down, so that it does not come up through what lies on it */ pub sunk: Vec<f32>, /** the sleepers of its tracks */ pub ties: Vec<Thing>, pub(crate) lo: P, pub(crate) hi: P, /** the road at hand turns about somewhere, or comes back beside itself */ back: bool }
/// one side of a road at a place: how far out its asphalt goes, how high its kerb stands, and whether it has one at all
#[derive(Clone, Copy, Default, PartialEq)]
struct Side { out: f64, tall: f64, kerb: bool }
/// a walk at a place: its edge to the road, the one behind, how far along, and whether it was cut there
#[derive(Clone, Copy)]
struct Flag { near: P, back: P, s: f64, cut: bool, /** 0 where a drive goes over it, 1 a metre from one */ by: f64 }
impl Flag { fn mid(&self) -> P { [(self.near[0] + self.back[0]) / 2.0, (self.near[1] + self.back[1]) / 2.0] } }
fn r_out(r: &Row, i: usize) -> f64 { r.side[i].out }
#[derive(Clone, Copy)]
struct Row { p: P, d: P, s: f64, off: f64, side: [Side; 2], open: f64, under: bool, /** may a road that counts more be over some of it? */ crossed: bool, /** m: how much further off its edges are than they lie, where another street comes in and there is none */ joined: P }

/// Does a road turn by more than a right angle within a few metres, or lie beside an earlier stretch of itself?
fn comes_back(r: &Road) -> bool {
    let near = 2.0 * r.half + TURN * 1.5;
    let cell = |p: &P| [(p[0] / near).floor() as i32, (p[1] / near).floor() as i32];
    let mut had: std::collections::HashMap<[i32; 2], f64> = std::collections::HashMap::new();
    let mut last: Option<P> = None;
    for (p, d, s) in stations(&r.line, 4.0) {
        if last.is_some_and(|l| l[0] * d[0] + l[1] * d[1] < 0.2) { return true }
        last = Some(d);
        let c = cell(&p);
        if (-1..=1).any(|x| (-1..=1).any(|z| had.get(&[c[0] + x, c[1] + z]).is_some_and(|b| s - b > 4.0 * near))) { return true }
        had.entry(c).or_insert(s);
    }
    false
}
impl<'a> Streets<'a> {
    pub async fn new(t: &'a Tile, town: &'a Town, kept: &'a Map) -> Self {
        let plan = &*town.plan;
        let (mut lo, mut hi) = ([f64::MAX; 2], [f64::MIN; 2]);
        for p in t.mesh.pos.chunks_exact(3) { for (i, v) in [(0, p[0]), (1, p[2])] { lo[i] = lo[i].min(f64::from(v)); hi[i] = hi[i].max(f64::from(v)) } }
        let near = |m: &P| t.fine && (0..2).all(|i| m[i] > lo[i] - 80.0 && m[i] < hi[i] + 80.0);
        let (mut made, mut wide) = (vec![], vec![]);
        for (i, _) in plan.buildings.iter().enumerate().filter(|b| near(&b.1.mid)) {
            breath().await;
            if let Some(d) = &town.house(i).drive { made.push(Road { line: d.line.iter().map(|p| [p[0], -p[1]]).collect(), half: d.half[0], ..Road::default() }); wide.push((d.half.clone(), d.tone)) }
        }
        Streets { t, plan, kept, made: Ways::new(made), wide, ways: vec![], idx: vec![], banks: vec![], sunk: vec![0.0; t.mesh.cols * t.mesh.rows], ties: vec![], lo, hi, back: false }
    }
    /// The ground is straight between its posts, some metres apart, and a street between other points of the same hill: so
    /// one shows through the other where the hill bends. The posts well inside a street go down a little, and those at its
    /// edge stay, or there would be a gap. `deep`: how far inside a place is, m. Only the picture has it: the ground that is driven on is as it was.
    pub(crate) fn sink(&mut self, lo: P, hi: P, deep: impl Fn(P) -> f64) {
        let (m, t) = (&self.t.mesh, self.t);
        let of = |p: P| t.place(p[0].clamp(self.lo[0], self.hi[0]), p[1].clamp(self.lo[1], self.hi[1])).map(|f| f.0);
        let (Some(a), Some(b)) = (of(lo), of(hi)) else { return };
        let of = |i: usize, n: usize| { let (x, y) = (a[i].min(b[i]) * (n - 1) as f64, a[i].max(b[i]) * (n - 1) as f64); (x - 1.5).max(0.0) as usize..((y + 2.5).max(0.0) as usize).min(n) };
        for k in of(1, m.rows) { for i in of(0, m.cols) {
            let at = k * m.cols + i;
            let d = deep([f64::from(m.pos[at * 3]), f64::from(m.pos[at * 3 + 2])]);
            self.sunk[at] = self.sunk[at].max(((d - 0.2) * 0.12).clamp(0.0, 0.14) as f32);
        } }
    }
    fn over(&self, r: &Road) -> bool { let near = |p: &P| (0..2).all(|i| p[i] > self.lo[i] - 60.0 && p[i] < self.hi[i] + 60.0); r.line.iter().any(near) }
    pub(crate) fn mine(&self, p: P) -> bool { self.t.ground(p[0], p[1]).is_some() }
    pub(crate) fn high(&self, p: P) -> Option<f64> { self.t.beside(p[0], p[1]) }
    pub(crate) fn corner(&mut self, p: P, y: f64, n: [f64; 3], road: [f64; 4], lane: [f64; 4], kind: [u8; 4]) -> u32 {
        looked(1);
        self.ways.push(Way { at: [p[0] as f32, y as f32, p[1] as f32], n: way(n.map(|v| v as f32)), road: road.map(|v| v as f32), lane: lane.map(|v| v as f32), kind });
        self.ways.len() as u32 - 1
    }
    /// four corners round, the first two at one end
    pub(crate) fn quad(&mut self, [a, b, c, d]: [u32; 4]) { self.idx.extend([a, c, b, b, c, d]) }
    pub async fn all(mut self) -> Self {
        let plan = self.plan;
        for (i, r) in plan.roads.iter().enumerate() { if self.over(r) { if r.round { self.circle(i, r).await } else { self.road(i, r).await } } }
        if self.t.fine { doing("corners"); for (i, r) in plan.roads.iter().enumerate() { if !r.round && self.over(r) { self.corners(i, r); breath().await } } }
        doing("bridges");
        for d in &plan.decks.all { if d.on == On::Road && d.rows.iter().any(|r| self.mine(r.p)) { self.deck(d); breath().await } }
        if !self.t.fine { self.keep().await; return self }
        doing("lanes");
        for r in plan.paths.iter() { if self.over(r) { let own = own(r.mark() ^ 9); self.strip(r, &|_| r.half - 0.4, 0.035, DRIVE, if matches!(r.name.as_str(), "driveway" | "") { own } else { own * 0.44 }).await } }
        doing("walks");
        // (these ask where the drives are, which are taken apart after that)
        for r in plan.walks.iter() { if self.over(r) { if r.name == "crossing" { if r.marked { self.bars(r) } else if self.lit(r) { self.rails(r) } } else { self.walk(r).await } breath().await } }
        doing("fronts");
        for (i, b) in plan.buildings.iter().enumerate() {
            if i % 64 == 63 { breath().await }
            if (0..2).any(|k| b.mid[k] < self.lo[k] - 150.0 || b.mid[k] > self.hi[k] + 150.0) { continue }
            // (in a town the ground itself is paved, all round and up to the next house)
            if let Some(f) = plan.fronts(i).filter(|f| !f.town()) { self.front(&b.ring, f).await }
        }
        doing("walks");
        looked(plan.stops.len());
        for s in &plan.stops { if (0..2).all(|i| s.at[i] > self.lo[i] - 40.0 && s.at[i] < self.hi[i] + 40.0) { self.halt(s) } }
        breath().await;
        doing("drives");
        let (made, wide) = (std::mem::take(&mut self.made), std::mem::take(&mut self.wide));
        for (r, (half, tone)) in made.iter().zip(&wide) {
            let run: Vec<f64> = std::iter::once(0.0).chain(r.line.windows(2).scan(0.0, |s, w| { *s += (w[1][0] - w[0][0]).long(w[1][1] - w[0][1]); Some(*s) })).collect();
            let at = |s: f64| { let i = run.partition_point(|r| *r < s).clamp(1, run.len() - 1); let t = ((s - run[i - 1]) / (run[i] - run[i - 1]).max(1e-6)).clamp(0.0, 1.0); half[i - 1] + (half[i] - half[i - 1]) * t };
            self.strip(r, &at, 0.032, DRIVE, *tone).await;
        }
        doing("car parks");
        self.made = made;
        for l in &plan.lots { self.lot(l).await; breath().await }
        doing("trails");
        for r in plan.trails.iter() { if self.over(r) { self.trail(r).await } }
        self.keep().await;
        self
    }
    /// Writes into every corner how well its place is kept, as `kept_of` of road_look.wgsl reads it: on a road and a lot in the fraction of `lane[2]`, on all else in `road[3]`.
    async fn keep(&mut self) {
        doing("upkeep of the streets");
        for some in self.ways.chunks_mut(512) {
            for w in some {
                let k = self.kept.at(f64::from(w.at[0]), f64::from(w.at[2]));
                if matches!(w.kind[0], ROAD | LINE) { w.lane[2] = w.lane[2].floor() + 0.05 + 0.9 * k } else { w.road[3] = k }
            }
            breath().await;
        }
    }
    /// how the edge of a road is at a place, `out` to its right or, less than nothing, to its left
    fn side(&self, who: usize, r: &Road, p: P, d: P, right: f64) -> Side {
        let at = |o: f64| { let o = r.off + right * o; [p[0] - d[1] * o, p[1] + d[0] * o] };
        // how far the nearest edge of another road is, and whether that one has kerbs
        let others = |o: f64| {
            let q = at(o);
            let far = self.plan.roads.beside_in(q[0], q[1], TURN * 1.5, |w| w != who && !tip(r, &self.plan.roads[w]) && !apart(r, &self.plan.roads[w], q)).map_or((99.0, false), |h| (h.d, self.plan.roads[h.who].kerbed));
            // (a road that comes back beside itself is there as another one would be)
            if !self.back { return far }
            self.plan.roads.beside_in(q[0], q[1], TURN * 1.5, |w| w == who).map(|h| h.d).filter(|d| *d < o - r.half - 0.3 && *d < far.0).map_or(far, |d| (d, true))
        };
        if !r.kerbed || !self.t.fine { return Side { out: r.half, tall: 0.0, kerb: false } }
        let first = others(r.half);
        if first.0 <= 0.0 { return Side { out: r.half, tall: 0.0, kerb: false } }
        // the corner between two streets is turned on a radius: out until both edges and the circle in it are behind
        let mut out = r.half;
        if first.0 < TURN * 1.5 {
            let free = |o: f64, b: f64| { let a = o - r.half; let u = [(TURN - a).max(0.0), (TURN - b).max(0.0)]; TURN.max(a.min(b)) - u[0].long(u[1]) >= 0.0 };
            let mut far = first;
            if !free(out, far.0) {
                loop {
                    let next = out + 0.4;
                    let f = others(next);
                    if next > r.half + TURN + 0.2 || f.0 <= 0.0 { return Side { out: next.min(r.half + TURN), tall: 0.0, kerb: false } }
                    if free(next, f.0) {
                        let (mut lo, mut hi) = (out, next);
                        far = f;
                        for _ in 0..5 { let m = (lo + hi) / 2.0; let f = others(m); if f.0 > 0.0 && free(m, f.0) { (hi, far) = (m, f) } else { lo = m } }
                        out = hi;
                        break
                    }
                    out = next;
                }
            }
            // (up to its middle, where both are as far out: the rest of the bend is the other street's)
            if far.1 && far.0 < out - r.half - 0.01 { return Side { out, tall: 0.0, kerb: false } }
        }
        let q = at(out + 0.4);
        // (a street that ends at a car park goes on into it)
        if r.round && { let q = at(out + 0.8); self.plan.parked(q[0], q[1]) } { return Side { out, tall: 0.0, kerb: false } }
        // it is lowered where a drive or a crossing goes over it
        let drive = self.drive(q);
        let ramp = self.plan.walks.edge_in(q[0], q[1], 1.0, |w| self.plan.walks[w].name == "crossing").map_or(9.0, |h| h.d);
        Side { out, tall: 0.042 + (KERB - 0.042) * drive.min(ramp).clamp(0.0, 1.0), kerb: true }
    }
    /// Of two streets over each other, is it `w` that is seen? The one that counts more, or else always the same.
    fn first(&self, w: usize, who: usize) -> bool { let (a, b) = (&self.plan.roads[w], &self.plan.roads[who]); w != who && (a.rank < b.rank || a.rank == b.rank && a.mark() < b.mark()) }
    fn row(&self, who: usize, r: &Road, (p, d, s): (P, P, f64)) -> Row {
        // (further off than this makes no difference below)
        let reach = (r.half + 1.0).max(2.0);
        let above = |x: f64, z: f64| self.plan.roads.beside_in(x, z, reach, |w| w != who && self.plan.roads[w].rank < r.rank);
        let c = [p[0] - d[1] * r.off, p[1] + d[0] * r.off];
        let mut near = if self.t.fine { above(c[0], c[1]).map_or(9.0, |h| h.d) } else { 9.0 };
        // (of two that count the same one gives way, but not to the next length of the same street)
        if self.t.fine { if let Some(h) = self.plan.roads.beside_in(c[0], c[1], reach, |w| self.plan.roads[w].rank == r.rank && self.first(w, who)) { if (h.dir[0] * d[0] + h.dir[1] * d[1]).abs() < 0.8 { near = near.min(h.d) } } }
        // (no line is painted into a turning circle)
        let clear = if self.t.fine { self.plan.roads.beside_in(c[0], c[1], reach, |w| w != who && self.plan.roads[w].round && self.plan.roads[w].half > r.half + 1.0).map_or(near, |h| near.min(h.d)) } else { near };
        // all of it under a road that counts more
        let under = near < 0.0 && [-1.0, 1.0].iter().all(|k| above(c[0] - d[1] * r.half * k, c[1] + d[0] * r.half * k).is_some_and(|h| h.d < -0.3));
        let side = [self.side(who, r, p, d, -1.0), self.side(who, r, p, d, 1.0)];
        let joined = [0, 1].map(|i| {
            if !self.t.fine || side[i].kerb { return 0.0 }
            // (a street with kerbs that has none here opens into another: no dirt gathers in the middle of that)
            // (more than any edge is off: the shader takes it for the joint between two streets' asphalt, `mouth` of road_look.wgsl)
            if r.kerbed { return 64.0 }
            let o = r.off + (side[i].out + 0.3) * if i == 0 { -1.0 } else { 1.0 };
            self.plan.roads.beside_in(p[0] - d[1] * o, p[1] + d[0] * o, 0.0, |w| w != who).map_or(0.0, |h| 3.0 * (-h.d / 0.5).clamp(0.0, 1.0))
        });
        Row { p, d, s, off: r.off, joined, side, open: ((clear - 0.5) / 1.5).clamp(0.0, 1.0), under, crossed: near < r.half + 1.0 }
    }
    /// More rows between two where the edge does something: halves of the way, as often as it takes to say it well.
    fn between(&self, who: usize, r: &Road, a: &Row, b: &Row, deep: u32, out: &mut Vec<Row>) {
        let turns = (0..2).any(|i| a.side[i].kerb != b.side[i].kerb);
        let busy = turns || (0..2).any(|i| (a.side[i].out - b.side[i].out).abs() > 0.3 || (a.side[i].tall - b.side[i].tall).abs() > 0.03);
        if !busy || deep == 0 || deep < 3 && !turns { return }
        let mix = |a: P, b: P| [(a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0];
        let m = self.row(who, r, (mix(a.p, b.p), mix(a.d, b.d), (a.s + b.s) / 2.0));
        self.between(who, r, a, &m, deep - 1, out);
        out.push(m);
        self.between(who, r, &m, b, deep - 1, out);
    }
    /// Leaves out the rows that the ones round them say as well: of a straight stretch on even ground two are enough.
    /// `at`: the corners of one, where they lie and how far along; `alike`: may one stand for the other?
    async fn thin<R: Copy + Send + Sync>(&self, run: Vec<R>, at: impl Fn(&Self, &R) -> Option<[[f64; 4]; 3]> + Sync, alike: impl Fn(&R, &R) -> bool + Send) -> Vec<R> {
        let mut all = Vec::with_capacity(run.len());
        for (i, r) in run.iter().enumerate() { if i % 32 == 31 { breath().await } all.push(at(self, r)) }
        // (what goes over the tile's edge stays as it is: the next tile has the same rows there, or there would be a gap between the two)
        let here: Vec<bool> = all.iter().map(|v| v.is_some_and(|v: [[f64; 4]; 3]| self.mine([v[1][0], v[1][2]]))).collect();
        let mut out: Vec<R> = vec![];
        let mut last = 0;
        for i in 0..run.len() {
            if i % 64 == 63 { breath().await }
            let spare = i > 0 && i + 1 < run.len() && here[last] && here[i] && here[i + 1] && alike(&run[last], &run[i]) && alike(&run[i], &run[i + 1]) && match (&all[last], &all[i + 1]) {
                (Some(a), Some(b)) => b[0][3] - a[0][3] < 16.0 && all[last + 1..=i].iter().all(|m| m.as_ref().is_some_and(|m| (0..3).all(|k| {
                    let t = (m[k][3] - a[k][3]) / (b[k][3] - a[k][3]).max(1e-6);
                    let off = |c: usize| (a[k][c] + (b[k][c] - a[k][c]) * t - m[k][c]).abs();
                    off(1) < 0.012 && off(0).max(off(2)) < 0.03
                }))),
                _ => false,
            };
            if !spare { out.push(run[i]); last = i }
        }
        out
    }
    async fn road(&mut self, who: usize, r: &Road) {
        self.back = self.t.fine && r.kerbed && comes_back(r);
        let mut st = stations(&r.line, 3.0);
        if !self.t.fine {
            // a fifth of them, and those on either side of the tile's edge, which the next tile has too
            let here: Vec<bool> = st.iter().map(|s| self.mine(s.0)).collect();
            let mut i = 0;
            st.retain(|_| { i += 1; let k = i - 1; k % 5 == 0 || i == here.len() || here[k] != here[k - 1] || here[k] != here[i] });
        }
        let (lo, hi) = (self.lo, self.hi);
        let near = |p: P| (0..2).all(|i| p[i] > lo[i] - 20.0 && p[i] < hi[i] + 20.0);
        let mut rows: Vec<Vec<Row>> = vec![vec![]];
        for s in st {
            // (up in the air it is somebody else's: `deck`)
            if !near(s.0) || r.decks.iter().any(|d| d.has(s.2)) { if rows.last().is_some_and(|r| !r.is_empty()) { rows.push(vec![]) } continue }
            breath().await;
            let b = self.row(who, r, s);
            // where the edge does something between two rows, a few more
            if let Some(a) = rows.last().and_then(|r| r.last()).copied() {
                if self.t.fine { self.between(who, r, &a, &b, 6, rows.last_mut().unwrap()) }
            }
            rows.last_mut().unwrap().push(b);
            if self.t.fine {
                // (behind a kerb the bank lies over it)
                let more = |s: Side| s.out + if s.kerb { 0.35 } else { 0.0 };
                let (l, h) = (r.off - more(b.side[0]), r.off + more(b.side[1]));
                let far = l.abs().max(h.abs()) + 2.0;
                self.sink([b.p[0] - far, b.p[1] - far], [b.p[0] + far, b.p[1] + far], |q| {
                    let v = [q[0] - b.p[0], q[1] - b.p[1]];
                    if (v[0] * b.d[0] + v[1] * b.d[1]).abs() > 2.0 { return 0.0 }
                    let o = v[1] * b.d[0] - v[0] * b.d[1];
                    (o - l).min(h - o)
                });
            }
        }
        let plan = self.plan;
        let seed = own(r.mark());
        // of two that lie on each other the one that counts more is drawn as if it were a little nearer
        let order = ((10.0 - r.rank) / 10.0 + 0.06 * (1.0 - (-r.length() / 1500.0).exp())).clamp(0.0, 1.0);
        let how = age(r);
        let kind = [ROAD, how[0], how[1], how[2]];
        let wide = r.lanes * LANE;
        let code = f64::from(u8::from(r.two_way) + 2 * u8::from(r.kerbed));
        let zero = zero(r);
        let lift = if self.t.fine { 0.03 - 0.0012 * r.rank.min(9.0) } else { 0.4 };
        for run in rows {
            let run = self.thin(run, |t, r| {
                let mut v = [[0.0; 4]; 3];
                for (v, o) in v.iter_mut().zip([r.off - r_out(r, 0), r.off, r.off + r_out(r, 1)]) { let q = [r.p[0] - r.d[1] * o, r.p[1] + r.d[0] * o]; *v = [q[0], t.high(q)?, q[1], r.s] }
                Some(v)
            }, |a, b| a.under == b.under && a.open == b.open && a.side == b.side && a.joined == b.joined && !a.crossed && !b.crossed).await;
            // which way is out from a kerb: square to its own line, which in a corner is not the road's
            let out: Vec<[P; 2]> = (0..run.len()).map(|i| [0, 1].map(|j| {
                let k = if j == 0 { -1.0 } else { 1.0 };
                let edge = |r: &Row| { let e = r.off + k * r.side[j].out; [r.p[0] - r.d[1] * e, r.p[1] + r.d[0] * e] };
                let beside = |n: Option<usize>| n.and_then(|n| run.get(n)).filter(|n| n.side[j].kerb).unwrap_or(&run[i]);
                let (a, b) = (edge(beside(i.checked_sub(1))), edge(beside(Some(i + 1))));
                let (v, plain) = ([b[0] - a[0], b[1] - a[1]], [-run[i].d[1] * k, run[i].d[0] * k]);
                let l = v[0].long(v[1]);
                let u = [-v[1] * k / l.max(1e-6), v[0] * k / l.max(1e-6)];
                // (in a bend it is to the middle of its circle, so that the two streets' halves of it end on one line)
                let a = run[i].side[j].out - r.half;
                if a >= 0.02 && a < TURN {
                    let wider = |n: Option<usize>| n.and_then(|n| run.get(n)).filter(|n| n.side[j].kerb).map(|n| n.side[j].out - run[i].side[j].out);
                    let grows = (1..5).find_map(|n| match (wider(Some(i + n)), wider(i.checked_sub(n))) { (Some(v), _) if v.abs() > 1e-3 => Some(v), (_, Some(v)) if v.abs() > 1e-3 => Some(-v), _ => None });
                    let (c, d) = ((TURN - a) / TURN, run[i].d);
                    let s = -(1.0 - c * c).sqrt() * grows.map_or(0.0, f64::signum);
                    if s != 0.0 { return [plain[0] * c + d[0] * s, plain[1] * c + d[1] * s] }
                }
                if l < 0.02 || u[0] * plain[0] + u[1] * plain[1] < 0.2 { plain } else { u }
            })).collect();
            let mut was: Option<(u32, Row, [Option<[u32; 8]>; 2], [Option<[P; 2]>; 2])> = None;
            for (i, row) in run.into_iter().enumerate() {
                let turned = out[i];
                if i % 8 == 0 { breath().await }
                let across = |o: f64| [row.p[0] - row.d[1] * o, row.p[1] + row.d[0] * o];
                let (l, h) = (r.off - row.side[0].out, r.off + row.side[1].out);
                // (the ground bends under a wide street; what is far off is not seen to)
                let n = if self.t.fine { 5 } else { 2 };
                let first = self.ways.len() as u32;
                let mut whole = true;
                for i in 0..n {
                    let o = l + (h - l) * i as f64 / (n - 1) as f64;
                    let q = across(o);
                    let Some(y) = self.high(q) else { whole = false; break };
                    // (where another one is over it, it goes down a little, or the two would show through each other)
                    let deep = if row.crossed && self.t.fine { plan.roads.beside_in(q[0], q[1], 0.0, |w| self.first(w, who)).map_or(0.0, |h| 0.02 * (-h.d / 0.4).clamp(0.0, 1.0)) } else { 0.0 };
                    self.corner(q, y + lift - deep, [0.0, 1.0, 0.0], [o - zero, row.s, o - l + row.joined[0], h - o + row.joined[1]], [wide, seed, code, row.open], kind);
                    self.ways.last_mut().unwrap().n[3] = (order * 32767.0) as i16;
                }
                if !whole { self.ways.truncate(first as usize); was = None; continue }
                // the gutter and the kerb, as `cut` in world/kerbs.ts: how far out, how high over the road
                let mut kerbs = [None; 2];
                let mut backs = [None; 2];
                for (i, k) in [(0, -1.0), (1, 1.0)] {
                    let side = row.side[i];
                    if !side.kerb { continue }
                    let e = r.off + k * side.out;
                    let (at, u) = (across(e), turned[i]);
                    let Some(l) = self.stone(at, u, side.tall, row.s, lift, seed) else { continue };
                    kerbs[i] = Some(l);
                    backs[i] = Some([0.18, 1.1].map(|o| [at[0] + u[0] * o, at[1] + u[1] * o]));
                }
                if let Some((f, a, ka, ba)) = was {
                    let mid = [(a.p[0] + row.p[0]) / 2.0, (a.p[1] + row.p[1]) / 2.0];
                    if self.mine(mid) {
                        // what lies wholly under a road that counts more is left out, or the two would show through each other
                        // (a link is there since the other one does not reach as far as its line says, so it stays whole)
                        let below = |me: &Self, i: u32| me.t.fine && !r.link && (a.crossed || row.crossed) && {
                            // (its corners may each be under another one, and its middle under none)
                            let c = [f + i, f + i + 1, first + i, first + i + 1].map(|c| { let p = me.ways[c as usize].at; [f64::from(p[0]), f64::from(p[2])] });
                            let mid = [0, 1].map(|k| c.iter().map(|c| c[k]).sum::<f64>() / 4.0);
                            [c[0], c[1], c[2], c[3], mid].iter().all(|p| plan.roads.beside_in(p[0], p[1], 0.0, |w| me.first(w, who)).is_some_and(|h| h.d < -0.05))
                        };
                        if self.t.fine || !(a.under && row.under) { for i in 0..n as u32 - 1 { if below(&self, i) { continue } self.quad([f + i, f + i + 1, first + i, first + i + 1]) } }
                        for i in 0..2 {
                            let (Some(p), Some(q)) = (ka[i], kerbs[i]) else { continue };
                            self.kerb(i == 0, p, q);
                            if let (Some(p), Some(q)) = (ba[i], backs[i]) { self.bank(i == 0, p, q, [a.side[i].tall, row.side[i].tall].map(|h| lift + h - 0.012)) }
                        }
                    }
                }
                was = Some((first, row, kerbs, backs));
            }
        }
    }
    /// the gutter and the kerb at a place of an edge, as `cut` in world/kerbs.ts; `out`: away from the asphalt
    fn stone(&mut self, at: P, out: P, h: f64, s: f64, lift: f64, seed: f64) -> Option<[u32; 8]> {
        let y = self.high(at)?;
        let up = [0.0, 1.0, 0.0];
        let face = [-out[0], 0.45, -out[1]];
        // (its nose is round: a hand could lie on it)
        let (r, half) = ((h - 0.034).clamp(0.004, 0.03), [-out[0] * 0.7, 0.7, -out[1] * 0.7]);
        let cut = [(-0.4, 0.008, up, 0.0), (0.0, 0.034, up, 0.4), (0.0, 0.034, face, 0.4), (0.012, h - r, face, 0.4 + h - r), (0.012 + r * 0.35, h - r * 0.3, half, 0.4 + h - r * 0.3), (0.015 + r, h, up, 0.42 + h), (0.17, h, up, 0.55 + h), (0.24, h - 0.05, [out[0], 0.6, out[1]], 0.62 + h)];
        Some(cut.map(|(o, up, n, u)| self.corner([at[0] + out[0] * o, at[1] + out[1] * o], y + lift + up, n, [u, s, 9.0, 9.0], [h, seed, 0.0, 1.0], [EDGE, 0, 0, 0])))
    }
    /// from one such place to the next; `left`: seen that way, the asphalt is on the right
    fn kerb(&mut self, left: bool, p: [u32; 8], q: [u32; 8]) { for j in [0, 2, 3, 4, 5, 6] { if left { self.quad([p[j + 1], p[j], q[j + 1], q[j]]) } else { self.quad([p[j], p[j + 1], q[j], q[j + 1]]) } } }
    /// Asphalt round a middle, as far as said each way: the ways follow each other from x to z, and the last is the first again where it goes all the way round.
    /// `like`: the road whose asphalt it is; `rings`: how many times the ground is felt from the middle out.
    /// `on`: it is the round end of that road, whose asphalt goes on over it: which way that runs, and how far along the end is. `isle`: how far the island in the middle reaches.
    fn fan(&mut self, like: &Road, m: P, spokes: &[(P, Side)], rings: usize, on: Option<(P, f64)>, isle: f64) {
        let lift = if self.t.fine { 0.029 - 0.0012 * like.rank.min(9.0) } else { 0.4 };
        let seed = own(like.mark());
        let how = if on.is_some() { age(like) } else { [0.6 + 0.16 * own(like.mark() ^ 77), 0.35, 0.55].map(|v: f64| (v * 255.0) as u8) };
        let order = ((10.0 - like.rank) / 10.0 - 0.02).clamp(0.0, 1.0);
        let Some(first) = self.high(m) else { return };
        // (all the way round there is no side that the street's own edge goes on along)
        let half = if spokes.len() > 2 && spokes[0].0 == spokes[spokes.len() - 1].0 { 0.0 } else { 1.0 };
        let put = |me: &mut Self, q: P, y: f64, edge: f64| {
            let v = [q[0] - m[0], q[1] - m[1]];
            let uv = on.map_or([v[0], v[1], edge, edge], |(d, s)| { let o = v[1] * d[0] - v[0] * d[1]; [like.off + o - zero(like), s + v[0] * d[0] + v[1] * d[1], edge + 2.0 * o.max(0.0) * half, edge + 2.0 * (-o).max(0.0) * half] });
            let i = me.corner(q, y + lift, [0.0, 1.0, 0.0], uv, [like.lanes * LANE, seed, 0.0, 0.0], [ROAD, how[0], how[1], how[2]]);
            me.ways[i as usize].n[3] = (order * 32767.0) as i16;
            i
        };
        let widest = spokes.iter().map(|s| s.1.out).fold(0.0, f64::max);
        let mid = put(self, m, first, widest);
        let mut was: Option<(Vec<u32>, P, Side, Option<[u32; 8]>)> = None;
        let mut inner: Option<(P, Option<[u32; 8]>)> = None;
        let mut s = 0.0;
        for (u, side) in spokes {
            let at = |o: f64| [m[0] + u[0] * o, m[1] + u[1] * o];
            let rim = at(side.out);
            if let Some((_, p, ..)) = &was { s += (rim[0] - p[0]).long(rim[1] - p[1]) }
            let out = |k: usize| isle + (side.out - isle) * k as f64 / rings as f64;
            let ys: Option<Vec<f64>> = (usize::from(isle == 0.0)..=rings).map(|k| { let p = at(out(k)); self.high(p) }).collect();
            let Some(ys) = ys else { was = None; inner = None; continue };
            let row: Vec<u32> = ys.iter().enumerate().map(|(k, y)| { let o = out(k + usize::from(isle == 0.0)); put(self, at(o), *y, side.out - o) }).collect();
            let stone = if side.kerb { self.stone(rim, *u, side.tall, s, lift, seed) } else { None };
            if let Some((a, p, before, had)) = &was {
                if self.mine([(p[0] + rim[0] + m[0]) / 3.0, (p[1] + rim[1] + m[1]) / 3.0]) {
                    if isle == 0.0 { self.idx.extend([mid, a[0], row[0]]) }
                    for k in 1..row.len() { self.quad([a[k], a[k - 1], row[k], row[k - 1]]) }
                    if let (Some(a), Some(b)) = (had, stone) {
                        self.kerb(true, *a, b);
                        let ends = |c: P, out: f64| { let l = (c[0] - m[0]).long(c[1] - m[1]).max(1e-6); [0.18, 1.1].map(|o| { let k = (out + o) / l; [m[0] + (c[0] - m[0]) * k, m[1] + (c[1] - m[1]) * k] }) };
                        self.bank(true, ends(*p, before.out), ends(rim, side.out), [before.tall, side.tall].map(|h| lift + h - 0.012))
                    }
                }
            }
            if isle > 0.0 && self.t.fine {
                // the island's own kerb, which looks the other way, and the lawn behind it
                let (rim, u) = (at(isle), [-u[0], -u[1]]);
                let stone = self.stone(rim, u, KERB, s * isle / side.out, lift, seed);
                if let (Some((p, Some(a))), Some(b)) = (inner, stone) {
                    if self.mine([(p[0] + rim[0]) / 2.0, (p[1] + rim[1]) / 2.0]) {
                        self.kerb(false, a, b);
                        let ends = |c: P| [0.18, 1.1].map(|o| { let k = 1.0 - o / isle; [m[0] + (c[0] - m[0]) * k, m[1] + (c[1] - m[1]) * k] });
                        self.bank(false, ends(p), ends(rim), [lift + KERB - 0.012; 2])
                    }
                }
                inner = Some((rim, stone));
            }
            was = Some((row, rim, *side, stone));
        }
    }
    /// the turning circle at the end of a street, with a kerb all round but where the street comes in
    async fn circle(&mut self, who: usize, r: &Road) {
        self.back = false;
        let m = [(r.line[0][0] + r.line[1][0]) / 2.0, (r.line[0][1] + r.line[1][1]) / 2.0];
        let whole = if self.t.fine { (r.half * 6.0) as usize } else { 12 } / 2 * 2;
        let step = std::f64::consts::TAU / whole as f64;
        // the round end of a street is the half that lies past it
        let plan = self.plan;
        let street = plan.roads.within(m[0], m[1], 1.0).into_iter().map(|w| &*plan.roads[w]).find(|s| !s.round && tip(r, s));
        // (a circle is laid with its street, and in one go)
        let goes = street.or_else(|| plan.roads.within(m[0], m[1], r.half).into_iter().map(|w| &*plan.roads[w]).find(|s| !s.round && s.id == r.id && s.name == r.name && s.ends.iter().any(|e| (e.at[0] - m[0]).long(e.at[1] - m[1]) < 0.1)));
        let on = goes.map(|s| { let to = |p: P| (p[0] - m[0]).long(p[1] - m[1]); let first = to(s.line[0]) < to(s.line[s.line.len() - 1]); let k = if first { -1.0 } else { 1.0 }; let d = [r.line[1][0] - r.line[0][0], r.line[1][1] - r.line[0][1]]; let l = d[0].long(d[1]); ([d[0] / l * k, d[1] / l * k], if first { -r.isle } else { s.length() + r.isle }) });
        let (n, from) = if street.is_some() { (whole / 2, (r.line[1][1] - r.line[0][1]).atan2(r.line[1][0] - r.line[0][0]) - std::f64::consts::FRAC_PI_2) } else { (whole, 0.0) };
        let mut spokes = Vec::with_capacity(n + 1);
        for i in 0..=n {
            if i % 4 == 0 { breath().await }
            let (s, c) = (from + (i % whole) as f64 * step).sin_cos();
            // (as if it were a road that goes round and has its edge there)
            let side = self.side(who, r, m, [s, -c], 1.0);
            spokes.push(([c, s], side));
        }
        // (where the kerb begins, up to there, or it and the street's would leave a gap between them; and more of them where it turns)
        let mut all = Vec::with_capacity(spokes.len() + 16);
        for i in 0..=n {
            if i > 0 && self.t.fine {
                let (a, b): (Side, Side) = (spokes[i - 1].1, spokes[i].1);
                let cut = |me: &Self, t: f64| { let (s, c) = (from + (i as f64 - 1.0 + t) * step).sin_cos(); ([c, s], me.side(who, r, m, [s, -c], 1.0)) };
                if a.kerb != b.kerb {
                    let (mut lo, mut hi) = (0.0, 1.0);
                    for _ in 0..6 { let t = (lo + hi) / 2.0; if cut(self, t).1.kerb == a.kerb { lo = t } else { hi = t } }
                    if lo > 0.4 { all.push(cut(self, lo / 2.0)) }
                    if lo > 0.0 { all.push(cut(self, lo)) }
                    if hi < 1.0 { all.push(cut(self, hi)) }
                    if hi < 0.6 { all.push(cut(self, (hi + 1.0) / 2.0)) }
                } else if (a.out - b.out).abs() > 0.1 { for t in [1.0 / 3.0, 2.0 / 3.0] { all.push(cut(self, t)) } }
                breath().await;
            }
            all.push(spokes[i]);
        }
        self.fan(goes.unwrap_or(r), m, &all, if self.t.fine { 4 } else { 1 }, on, r.isle);
        if self.t.fine { let far = r.half + 6.0; self.sink([m[0] - far, m[1] - far], [m[0] + far, m[1] + far], |q| {
            let v = [q[0] - m[0], q[1] - m[1]];
            let i = ((v[1].atan2(v[0]) - from).rem_euclid(std::f64::consts::TAU) / step).round() as usize;
            if i > n { return 0.0 }
            let side = spokes[i].1;
            let to = v[0].long(v[1]);
            (side.out + if side.kerb { 0.35 } else { 0.0 } - to).min(if r.isle > 0.0 { to - r.isle + 0.35 } else { f64::MAX })
        }) }
    }
    /// What the square ends of roads leave open where they meet: the outer side of a bend from one into another, and what lies
    /// about a hairpin. Each place is seen to by the first of the roads that end there.
    fn corners(&mut self, who: usize, r: &Road) {
        const SAME: f64 = 0.8;
        let plan = self.plan;
        for (k, p) in [r.line[0], r.line[r.line.len() - 1]].into_iter().enumerate() {
            if !self.mine(p) || r.decks.iter().any(|d| d.has(if k == 0 { 0.0 } else { r.length() })) || r.ends.iter().any(|e| (e.at[0] - p[0]).long(e.at[1] - p[1]) < e.r) { continue }
            // each way out of it: the way, the edges of that road left and right of the middle, and which road; `sharp`: it turns about here
            struct Arm { u: P, lo: f64, hi: f64, who: usize, sharp: bool }
            let mut arms: Vec<Arm> = vec![];
            let mut first = true;
            for w in plan.roads.within(p[0], p[1], 1.0) {
                let o = &plan.roads[w];
                if o.round { continue }
                let l = &o.line;
                let Some((i, near)) = l.iter().enumerate().map(|(i, q)| (i, (q[0] - p[0]).long(q[1] - p[1]))).min_by(|a, b| a.1.total_cmp(&b.1)) else { continue };
                if near > SAME {
                    // it goes by, and has no corner here
                    if let Some(h) = plan.roads.line_of(w, p, SAME) { for (u, k) in [(h, 1.0), ([-h[0], -h[1]], -1.0)] { arms.push(arm(u, k, o, w, false)) } }
                    continue
                }
                if w < who && (i == 0 || i == l.len() - 1) { first = false; break }
                // (a few metres on, so that a crooked last step does not say where it goes)
                let to = |mut it: Box<dyn Iterator<Item = &P> + '_>| { let mut last = None; for q in it.by_ref() { let v = [q[0] - p[0], q[1] - p[1]]; let d = v[0].long(v[1]); if d > 0.5 { last = Some([v[0] / d, v[1] / d]) } if d > 3.0 { break } } last };
                let (on, back) = (to(Box::new(l[i + 1..].iter())), to(Box::new(l[..i].iter().rev())));
                let sharp = matches!((on, back), (Some(a), Some(b)) if a[0] * b[0] + a[1] * b[1] > -0.3);
                if let Some(u) = on { arms.push(arm(u, 1.0, o, w, sharp)) }
                if let Some(u) = back { arms.push(arm(u, -1.0, o, w, sharp)) }
            }
            // (the corner beside a link is seen to like that of a hairpin)
            fn arm(u: P, k: f64, o: &Road, who: usize, sharp: bool) -> Arm { let sharp = sharp || o.link; let (a, b) = (o.off - o.half, o.off + o.half); if k > 0.0 { Arm { u, lo: a, hi: b, who, sharp } } else { Arm { u, lo: -b, hi: -a, who, sharp } } }
            if !first || arms.len() < 2 { continue }
            let turn = |a: &Arm| a.u[1].atan2(a.u[0]);
            arms.sort_by(|a, b| turn(a).total_cmp(&turn(b)));
            for i in 0..arms.len() {
                let (a, b) = (&arms[i], &arms[(i + 1) % arms.len()]);
                let gap = (turn(b) - turn(a)).rem_euclid(std::f64::consts::TAU);
                let past = gap - std::f64::consts::PI;
                let like = &plan.roads[if plan.roads[a.who].rank <= plan.roads[b.who].rank { a.who } else { b.who }];
                let (from, to) = (a.hi, -b.lo);
                if from < 0.5 || to < 0.5 { continue }
                if past > 0.05 {
                    let kerbed = plan.roads[a.who].kerbed && plan.roads[b.who].kerbed;
                    let n = (past / 0.2).ceil().max(2.0) as usize;
                    let spokes: Vec<(P, Side)> = (0..=n).map(|i| {
                        let t = i as f64 / n as f64;
                        let (s, c) = (turn(a) + std::f64::consts::FRAC_PI_2 + past * t).sin_cos();
                        let out = from + (to - from) * t;
                        let q = [p[0] + c * (out + 0.4), p[1] + s * (out + 0.4)];
                        let free = plan.roads.beside_in(q[0], q[1], 0.0, |w| w != a.who && w != b.who).is_none_or(|h| h.d > 0.0);
                        ([c, s], Side { out, tall: 0.042 + (KERB - 0.042) * self.drive(q), kerb: kerbed && free })
                    }).collect();
                    self.fan(like, p, &spokes, 2, None, 0.0)
                } else if (a.sharp || b.sharp) && gap > 0.4 {
                    // between two that go apart: from the end of one's edge to where the edges cross, and back to the other's
                    let (pa, pb) = ([p[0] - a.u[1] * a.hi, p[1] + a.u[0] * a.hi], [p[0] - b.u[1] * b.lo, p[1] + b.u[0] * b.lo]);
                    let x = a.u[0] * b.u[1] - a.u[1] * b.u[0];
                    let t = if x.abs() < 0.05 { 0.0 } else { ((pb[0] - pa[0]) * b.u[1] - (pb[1] - pa[1]) * b.u[0]) / x };
                    let far = t.clamp(0.0, 2.0 * from.max(to));
                    let c = [pa[0] + a.u[0] * far, pa[1] + a.u[1] * far];
                    let spokes: Vec<(P, Side)> = [pa, c, pb].into_iter().filter_map(|q| { let v = [q[0] - p[0], q[1] - p[1]]; let l = v[0].long(v[1]); (l > 0.3).then(|| ([v[0] / l, v[1] / l], Side { out: l, tall: 0.0, kerb: false })) }).collect();
                    self.fan(like, p, &spokes, 2, None, 0.0)
                }
            }
        }
    }
    /// the paving of a road that is up in the air; what carries it is `bridge::shape`
    fn deck(&mut self, d: &Deck) {
        let Some(r) = self.plan.roads.iter().find(|r| r.decks.iter().any(|e| std::ptr::eq(&**e, d))).cloned() else { return };
        let (seed, wide) = (own(r.mark()), r.lanes * LANE);
        let code = f64::from(u8::from(r.two_way) + 2 * u8::from(r.kerbed));
        let zero = if r.two_way { 0.0 } else if r.kerbed { -wide / 2.0 } else { r.off - r.half + 1.2 };
        let order = ((10.0 - r.rank) / 10.0 + 0.06 * (1.0 - (-r.length() / 1500.0).exp())).clamp(0.0, 1.0);
        let (l, h) = (r.off - r.half, r.off + r.half);
        let mut was: Option<(u32, P)> = None;
        for q in &d.rows {
            let first = self.ways.len() as u32;
            // (nothing grows in from beside it)
            for o in [l, h] {
                self.corner(q.across(o), q.y + 0.03 - 0.0012 * r.rank.min(9.0), [0.0, 1.0, 0.0], [o - zero, q.s, o - l + 0.4, h - o + 0.4], [wide, seed, code, 1.0], [ROAD, 150, 90, 130]);
                self.ways.last_mut().unwrap().n[3] = (order * 32767.0) as i16;
            }
            if let Some((f, p)) = was { if self.mine([(p[0] + q.p[0]) / 2.0, (p[1] + q.p[1]) / 2.0]) { self.quad([f, f + 1, first, first + 1]) } }
            was = Some((first, q.p));
        }
    }
    /// The lawn behind a kerb, up to its back; `p` and `q`: from there and out, at either end.
    fn bank(&mut self, left: bool, p: [P; 2], q: [P; 2], high: [f64; 2]) {
        let t = self.t;
        let at = |p: P, up: f64| t.place(p[0], p[1]).map(|(uv, y)| Corner { at: [p[0] as f32, (y + up) as f32, p[1] as f32], n: way([0.0, 1.0, 0.0]), uv: [uv[0] as f32, uv[1] as f32] });
        let (Some(a), Some(b), Some(c), Some(d)) = (at(p[0], high[0]), at(p[1], -0.03), at(q[0], high[1]), at(q[1], -0.03)) else { return };
        self.banks.push(if left { [b, a, d, c] } else { [a, b, c, d] });
    }
    /// 0 where a drive goes over a kerb or a walk, 1 a metre from it
    fn drive(&self, q: P) -> f64 { self.off_drive(q, 1.0).clamp(0.0, 1.0) }
    /// m from a place to the nearest drive, less than nothing on one, and 9 if there is none within `reach`
    fn off_drive(&self, q: P, reach: f64) -> f64 { self.plan.paths.edge_in(q[0], q[1], reach, |_| true).map_or(9.0, |h| h.d + 0.3).min(self.made.edge_in(q[0], q[1], reach, |_| true).map_or(9.0, |h| h.d)) }
    /// how much the lawn is raised at a place by the kerb beside it: a walk lies on that
    fn raised(&self, p: P) -> f64 { self.plan.roads.edge_in(p[0], p[1], 1.2, |w| self.plan.roads[w].kerbed).map_or(0.0, |h| if h.d < -0.3 { 0.0 } else { KERB * (1.0 - (h.d - 0.2) / 1.0).clamp(0.0, 1.0) }) }
    /// m from a place to the kerb that is turned round the corner of two streets, less than nothing on their side of it; none: there is no corner
    /// `near`: the nearest road's edge there, within `TURN`
    fn bend(&self, p: P, near: Option<Hit>) -> Option<f64> {
        let roads = &self.plan.roads;
        let a = near.and_then(|h| if roads[h.who].kerbed { Some(h) } else { roads.edge_in(p[0], p[1], TURN, |w| roads[w].kerbed) }).filter(|h| h.d > 0.0 && h.d < TURN)?;
        // (the next length of the same street makes no corner; a road is many stretches, and that is asked once for them all)
        let last = std::cell::Cell::new((usize::MAX, false));
        let crosses = |w: usize| { if last.get().0 != w { last.set((w, roads.line_of(w, a.at, 12.0).is_none_or(|d| (d[0] * a.dir[0] + d[1] * a.dir[1]).abs() < 0.9) && !opposite(&roads[w], &a, roads[a.who].half, p))) } last.get().1 };
        let other = roads.edge_in(p[0], p[1], TURN, |w| w != a.who && roads[w].kerbed && crosses(w) && !tip(&roads[a.who], &roads[w]) && !apart(&roads[a.who], &roads[w], p));
        // (nor is there one where the nearer of the two is what ends on the other)
        other.filter(|h| h.d > 0.0 && h.d < TURN && !opposite(&roads[a.who], h, roads[h.who].half, p)).map(|b| TURN - (TURN - a.d).long(TURN - b.d))
    }
    /// a plain ribbon that ends where a road begins
    async fn strip(&mut self, r: &Road, half: &(dyn Fn(f64) -> f64 + Sync), lift: f64, kind: u8, seed: f64) {
        let mut was: Option<([u32; 6], P)> = None;
        // (to the very edge of the street, and not to the last station before it)
        let on = |p: P| self.plan.roads.edge_in(p[0], p[1], 0.0, |_| true).is_some_and(|h| h.d < 0.0);
        // (each with whether it is on a street; what is on other tiles is not asked)
        let mut st: Vec<((P, P, f64), bool)> = vec![];
        let line = stations(&r.line, 2.0);
        for (i, &b) in line.iter().enumerate() {
            if i % 4 == 0 { breath().await }
            let road = line[i.saturating_sub(1)..(i + 2).min(line.len())].iter().any(|s| self.mine(s.0)) && on(b.0);
            if let Some((a, was)) = st.last().copied().filter(|(a, was)| (self.mine(a.0) || self.mine(b.0)) && *was != road) {
                let at = |t: f64| ([a.0[0] + (b.0[0] - a.0[0]) * t, a.0[1] + (b.0[1] - a.0[1]) * t], b.1, a.2 + (b.2 - a.2) * t);
                let (mut free, mut under) = if was { (1.0, 0.0) } else { (0.0, 1.0) };
                for _ in 0..6 { let m = (free + under) / 2.0; if on(at(m).0) { under = m } else { free = m } }
                if free > 0.02 && free < 0.98 { st.push((at(free), false)) }
            }
            st.push((b, road));
        }
        for (i, ((p, d, s), road)) in st.into_iter().enumerate() {
            if i % 4 == 0 { breath().await }
            if !self.mine(p) && was.is_none() { continue }
            let half = half(s);
            // (through a car park it is the lot's own asphalt)
            if [-2.5, 0.0, 2.5].iter().all(|k| self.plan.parked(p[0] + d[0] * k, p[1] + d[1] * k)) { was = None; continue }
            // up to the gutter
            if road { was = None; continue }
            self.sink([p[0] - half - 1.2, p[1] - half - 1.2], [p[0] + half + 1.2, p[1] + half + 1.2], |q| { let v = [q[0] - p[0], q[1] - p[1]]; if (v[0] * d[0] + v[1] * d[1]).abs() > 1.2 { 0.0 } else { half + 0.15 - (v[1] * d[0] - v[0] * d[1]).abs() } });
            let q = [-half, 0.0, half].map(|o| [p[0] - d[1] * o, p[1] + d[0] * o]);
            let [Some(a), Some(b), Some(c)] = q.map(|q| self.high(q)) else { was = None; continue };
            let y = [a, b, c].map(|v| v + lift);
            let (lane, kinds, n) = ([half, seed, 0.0, 1.0], [kind, 0, 0, 0], [0.0, 1.0, 0.0]);
            // three along the top, and at its sides a hand of earth that goes down into the ground
            let low = [-half - SIDE, half + SIDE].map(|o| [p[0] - d[1] * o, p[1] + d[0] * o]);
            let (l_, r_) = ([d[1] * 0.62, SLOPE, -d[0] * 0.62], [-d[1] * 0.62, SLOPE, d[0] * 0.62]);
            let row = [
                self.corner(low[0], y[0] - lift - 0.05, l_, [-half - 0.1, s, 9.0, 9.0], lane, kinds), self.corner(q[0], y[0], n, [-half, s, 9.0, 9.0], lane, kinds), self.corner(q[1], y[1], n, [0.0, s, 9.0, 9.0], lane, kinds),
                self.corner(q[2], y[2], n, [half, s, 9.0, 9.0], lane, kinds), self.corner(q[2], y[2], r_, [half, s, 9.0, 9.0], lane, kinds), self.corner(low[1], y[2] - lift - 0.05, r_, [half + 0.1, s, 9.0, 9.0], lane, kinds),
            ];
            if let Some((f, _)) = was { for (i, j) in [(0, 1), (1, 2), (2, 3), (4, 5)] { self.quad([f[i], f[j], row[i], row[j]]) } }
            was = self.mine(p).then_some((row, p));
        }
    }
    /// A walk (`buildSidewalks` of world/furniture.ts): behind the kerb of the road it runs along, and up to the kerb of
    /// any that it comes to, cut the way that one runs and let down to it there.
    async fn walk(&mut self, r: &Road) {
        let w = (r.half * 2.0).max(0.9);
        let mut st = stations(&r.line, 2.0);
        if st.len() < 2 { return }
        let plan = self.plan;
        let edge = |p: P| plan.roads.edge(p[0], p[1], |_| true);
        // its own road is the one it is nearest to most of the way
        let mut hits = vec![];
        let mut tally = std::collections::BTreeMap::<usize, usize>::new();
        for s in &st { let h = edge(s.0); if let Some(h) = h { *tally.entry(h.who).or_default() += 1 } hits.push(h); if hits.len() % 16 == 0 { breath().await } }
        let mine = tally.iter().max_by_key(|t| (*t.1, std::cmp::Reverse(*t.0))).map(|t| *t.0);
        let along = |h: &piedmont_engine::plan::Hit, p: P, d: P| { let g = [p[0] - h.at[0], p[1] - h.at[1]]; ((g[0] * d[0] + g[1] * d[1]) / g[0].long(g[1]).max(1e-6)).abs() < 0.6 };
        for (s, h) in st.iter_mut().zip(&hits) {
            let Some(h) = h.filter(|h| Some(h.who) == mine) else { continue };
            let short = w / 2.0 + 0.2 - h.d;
            if short <= 0.0 || short > 4.0 || !along(&h, s.0, s.1) { continue }
            let g = [s.0[0] - h.at[0], s.0[1] - h.at[1]];
            let l = g[0].long(g[1]).max(1e-6);
            s.0 = [s.0[0] + g[0] / l * short, s.0[1] + g[1] / l * short];
        }
        for i in 0..st.len() { let (a, b) = (st[i.saturating_sub(1)].0, st[(i + 1).min(st.len() - 1)].0); let l = (b[0] - a[0]).long(b[1] - a[1]); if l > 0.01 { st[i].1 = [(b[0] - a[0]) / l, (b[1] - a[1]) / l] } }
        // the road is on that side of it: 1 on its right
        let side = { let far = |k: f64| (0..4).map(|i| { let (p, d, _) = st[i * (st.len() - 1) / 3]; edge([p[0] - d[1] * 2.5 * k, p[1] + d[0] * 2.5 * k]).map_or(40.0, |h| h.d) }).sum::<f64>(); if far(1.0) < far(-1.0) { 1.0 } else { -1.0 } };
        let ring = |(p, d, s): (P, P, f64)| { let o = side * w / 2.0; Flag { near: [p[0] - d[1] * o, p[1] + d[0] * o], back: [p[0] + d[1] * o, p[1] - d[0] * o], s, cut: false, by: 1.0 } };
        let clear = |p: P, d: P| { let near = plan.roads.edge_in(p[0], p[1], TURN, |_| true); near.is_none_or(|h| h.d >= if Some(h.who) == mine && along(&h, p, d) { -0.3 } else { 0.18 }) && plan.paths.edge_in(p[0], p[1], 0.0, |i| plan.paths[i].name != "driveway").is_none_or(|h| h.d >= -0.2) && self.bend(p, near).is_none_or(|d| d >= 0.18) };
        let mut runs: Vec<Vec<Flag>> = vec![];
        let mut open: Vec<Flag> = vec![];
        for k in 1..st.len() {
            // (what of it is on other tiles is theirs)
            if ![k - 1, k].iter().any(|i| (0..2).all(|c| st[*i].0[c] > self.lo[c] - 12.0 && st[*i].0[c] < self.hi[c] + 12.0)) { if !open.is_empty() { runs.push(std::mem::take(&mut open)) } continue }
            breath().await;
            let (a, b, d) = (ring(st[k - 1]), ring(st[k]), st[k].1);
            let len = b.s - a.s;
            if len < 0.02 { continue }
            let mix = |t: f64| Flag { near: [0, 1].map(|i| a.near[i] + (b.near[i] - a.near[i]) * t), back: [0, 1].map(|i| a.back[i] + (b.back[i] - a.back[i]) * t), s: a.s + len * t, cut: false, by: 1.0 };
            let free = |t: f64| clear(mix(t).near, d);
            // the edge itself, and the back cut where it meets the street too
            let end = |mut yes: f64, mut no: f64| {
                let out = (no - yes).signum();
                for _ in 0..6 { let m = (yes + no) / 2.0; if free(m) { yes = m } else { no = m } }
                let mut f = Flag { cut: true, ..mix(yes) };
                let back = |u: f64| clear(mix(yes + out * u / len).back, d);
                let on = back(0.0);
                let (mut last, mut u) = (0.0, 0.5);
                while u <= 2.2 * w {
                    if back(if on { u } else { -u }) != on {
                        let (mut lo, mut hi) = (last, u);
                        for _ in 0..4 { let m = (lo + hi) / 2.0; if back(if on { m } else { -m }) == on { lo = m } else { hi = m } }
                        f.back = mix(yes + out * if on { lo } else { -hi } / len).back;
                        break
                    }
                    last = u; u += 0.5;
                }
                f
            };
            let n = (len / 1.0).ceil() as usize;
            let mut was = free(0.0);
            if was && open.is_empty() { open.push(a) }
            for i in 1..=n {
                let (t0, t1) = ((i - 1) as f64 / n as f64, i as f64 / n as f64);
                let now = free(t1);
                if now && !was { open.push(end(t1, t0)) }
                if was && !now { open.push(end(t0, t1)); runs.push(std::mem::take(&mut open)) }
                was = now;
            }
            if was { open.push(b) }
        }
        runs.push(open);
        let seed = own(r.mark() ^ 5);
        for mut run in runs {
            if run.len() < 2 || run[run.len() - 1].s - run[0].s < 0.4 { continue }
            // it comes down to the street in its last metre or so
            let (first, last) = (run[0], run[run.len() - 1]);
            let ends = [first, last].map(|f| f.cut.then_some(f.s));
            for (cut, back) in [(first.cut, false), (last.cut, true)] {
                if !cut { continue }
                let at = if back { last.s - 1.3 } else { first.s + 1.3 };
                let Some(i) = run.windows(2).position(|w| w[0].s < at - 0.05 && w[1].s > at + 0.05) else { continue };
                let (a, b) = (run[i], run[i + 1]);
                let t = (at - a.s) / (b.s - a.s);
                run.insert(i + 1, Flag { near: [0, 1].map(|k| a.near[k] + (b.near[k] - a.near[k]) * t), back: [0, 1].map(|k| a.back[k] + (b.back[k] - a.back[k]) * t), s: at, cut: true, by: 1.0 });
            }
            let run: Vec<Flag> = run.into_iter().filter(|f| self.mine(f.mid()) || self.high(f.mid()).is_some()).collect();
            let mut run = run;
            for part in run.chunks_mut(6) {
                breath().await;
                // (is there a drive anywhere near these? Most have none)
                let (a, b) = (part[0].mid(), part[part.len() - 1].mid());
                let (m, far) = ([(a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0], part.iter().map(|f| (f.s - part[0].s).abs()).fold(0.0, f64::max) / 2.0 + w + 1.5);
                if [&self.plan.paths, &self.made].iter().all(|l| l.edge_in(m[0], m[1], far, |_| true).is_none_or(|h| h.d > far)) { continue }
                for f in part { f.by = self.drive(f.near).min(self.drive(f.back)) }
            }
            // (a row at either side of a drive, and one a hand further out: from there to there one slab lies against the other)
            let mut rows: Vec<Flag> = Vec::with_capacity(run.len());
            for (i, b) in run.into_iter().enumerate() {
                if i % 16 == 0 { breath().await }
                if let Some(a) = rows.last().copied().filter(|a| (a.by <= 0.0) != (b.by <= 0.0)) {
                    let part = |t: f64, by: f64| { let mix = |p: P, q: P| [0, 1].map(|k| p[k] + (q[k] - p[k]) * t); Flag { near: mix(a.near, b.near), back: mix(a.back, b.back), s: a.s + (b.s - a.s) * t, cut: false, by } };
                    // (from the one that is off it as far as it says the drive is, and once more for a drive that comes aslant)
                    let (mut on, to) = if a.by <= 0.0 { (1.0, -1.0) } else { (0.0, 1.0) };
                    let len = (b.s - a.s).max(1e-6);
                    for _ in 0..2 { let f = part(on, 0.0); on = (on + to * self.off_drive(f.near, 3.0).min(self.off_drive(f.back, 3.0)).min(3.0) / len).clamp(0.0, 1.0) }
                    let mut two = [(on, 0.0), (on - to * 0.25 / len, 0.25)];
                    if to > 0.0 { two.swap(0, 1) }
                    breath().await;
                    rows.extend(two.into_iter().filter(|t| t.0 > 0.01 && t.0 < 0.99).map(|(t, by)| part(t, by)));
                }
                rows.push(b);
            }
            let run = rows;
            let up = |me: &Self, f: &Flag| { let down = ends.iter().flatten().map(|e| (f.s - e).abs() / 1.3).fold(1.0, f64::min); 0.036 + (0.024 + me.raised(f.near) * f.by) * down };
            let run = self.thin(run, |t, f| { let up = up(t, f); let mut v = [[0.0; 4]; 3]; for (v, p) in v.iter_mut().zip([f.near, f.mid(), f.back]) { *v = [p[0], t.high(p)? + up, p[1], f.s] } Some(v) }, |a, b| !a.cut && !b.cut && a.by == b.by).await;
            let mut was: Option<([u32; 6], Flag)> = None;
            for (i, f) in run.into_iter().enumerate() {
                if i % 16 == 0 { breath().await }
                // from its left to its right
                let q = if side > 0.0 { [f.back, f.mid(), f.near] } else { [f.near, f.mid(), f.back] };
                let [Some(a), Some(b), Some(c)] = q.map(|q| self.high(q)) else { was = None; continue };
                // (where a bridge takes it over the sea it is the bridge that has it, and none lies on the bed)
                if b < fall(q[1][0], q[1][1]) + SEA - 0.3 { was = None; continue }
                let up = up(self, &f);
                let y = [a, b, c].map(|v| v + up);
                let (o, l) = ([q[2][0] - q[0][0], q[2][1] - q[0][1]], w / 2.0);
                let d = o[0].long(o[1]).max(1e-6);
                let out = [o[0] / d, o[1] / d];
                // (`down` once more: where it goes down into the street nothing grows over it)
                // (nor where all beside it is paved)
                let ramp = if self.plan.floored(f.mid()[0], f.mid()[1]) { 1.0 } else { 1.0 - ends.iter().flatten().map(|e| (f.s - e).abs() / 1.3).fold(1.0, f64::min) };
                // (and where a drive meets it one slab lies against the other)
                let ramp = ramp.max(1.0 - f.by * 4.0);
                let (lane, kinds, n) = ([l, seed, ramp, 1.0], [WALK, 0, 0, 0], [0.0, 1.0, 0.0]);
                let (l_, r_) = ([-out[0] * 0.62, SLOPE, -out[1] * 0.62], [out[0] * 0.62, SLOPE, out[1] * 0.62]);
                let low = [[q[0][0] - out[0] * SIDE, q[0][1] - out[1] * SIDE], [q[2][0] + out[0] * SIDE, q[2][1] + out[1] * SIDE]];
                let row = [
                    self.corner(low[0], y[0] - up - 0.05, l_, [-l - 0.1, f.s, 9.0, 9.0], lane, kinds), self.corner(q[0], y[0], n, [-l, f.s, 9.0, 9.0], lane, kinds), self.corner(q[1], y[1], n, [0.0, f.s, 9.0, 9.0], lane, kinds),
                    self.corner(q[2], y[2], n, [l, f.s, 9.0, 9.0], lane, kinds), self.corner(q[2], y[2], r_, [l, f.s, 9.0, 9.0], lane, kinds), self.corner(low[1], y[2] - up - 0.05, r_, [l + 0.1, f.s, 9.0, 9.0], lane, kinds),
                ];
                if let Some((p, a)) = was { if self.mine([(a.near[0] + f.back[0]) / 2.0, (a.near[1] + f.back[1]) / 2.0]) { for (i, j) in [(0, 1), (1, 2), (2, 3), (4, 5)] { self.quad([p[i], p[j], row[i], row[j]]) } } }
                was = Some((row, f));
            }
        }
    }
    /// What is paved before a house, from its walls to the kerb or the walk it comes to. It lies a little lower than a walk, a drive or a car park, which go over it.
    async fn front(&mut self, ring: &[P], f: &Fronts) {
        let (n, round) = (ring.len(), piedmont_engine::plan::area(ring).signum());
        let side = |i: usize| { let (a, b) = (ring[i % n], ring[(i + 1) % n]); let l = (b[0] - a[0]).long(b[1] - a[1]).max(1e-6); (a, [(b[0] - a[0]) / l, (b[1] - a[1]) / l], l) };
        for i in 0..n {
            let (a, u, l) = side(i);
            if l < 0.05 || f.out(i, 0.5).is_none() { continue }
            breath().await;
            let out = [u[1] * round, -u[0] * round];
            // (round a corner it goes on as far as the pavement of the next side is deep)
            let more = |next: usize, end: f64, way: f64| { let (_, v, _) = side(next); let o = [v[1] * round, -v[0] * round]; if (o[0] * u[0] + o[1] * u[1]) * way > 0.3 { f.out(next % n, end).unwrap_or(0.0) } else { 0.0 } };
            // (and past the end of a wall up to a car park or a street that begins there, or a sliver of lawn is left between the two)
            let more = |next: usize, end: f64, way: f64| more(next, end, way).max({
                let (s, deep) = (if way > 0.0 { l } else { 0.0 }, f.out(i, if way > 0.0 { 1.0 } else { 0.0 }).unwrap_or(0.0) / 2.0);
                (1..=10).map(|k| f64::from(k) * 0.5).find(|t| { let s = s + t * way; let q = [a[0] + u[0] * s + out[0] * deep, a[1] + u[1] * s + out[1] * deep]; self.plan.parked(q[0], q[1]) || self.plan.roads.edge_in(q[0], q[1], 0.2, |_| true).is_some_and(|h| h.d < 0.2) }).map_or(0.0, |t| t + 0.5)
            });
            // (as far as the plan has it paved, but not into the house itself or the one next to it)
            let past = |s: f64| if self.plan.inside(a[0] + u[0] * s + out[0] * 0.5, a[1] + u[1] * s + out[1] * 0.5, 0.0) { 0.0 } else { piedmont_engine::plan::PAST };
            let (from, to) = (-more(i + n - 1, 1.0, -1.0).max(past(-piedmont_engine::plan::PAST)), l + more(i + 1, 0.0, 1.0).max(past(l + piedmont_engine::plan::PAST)));
            let many = ((to - from) / 1.5).ceil().max(1.0) as usize;
            // how deep it is at each row: up to the kerb, straight out of the wall
            let mut rows: Vec<(P, f64)> = Vec::with_capacity(many + 1);
            for k in 0..=many {
                if k % 8 == 7 { breath().await }
                let s = from + (to - from) * k as f64 / many as f64;
                let p = [a[0] + u[0] * s, a[1] + u[1] * s];
                let near = f.out(i, (s / l).clamp(0.0, 1.0)).unwrap_or(0.0);
                // (that is to the nearest of the kerb: straight out of the wall it is further where the street runs askew, and a sliver of lawn was left before it)
                let askew = self.plan.roads.edge_in(p[0], p[1], near + 1.0, |w| self.plan.roads[w].kerbed).is_some_and(|h| h.d <= near + 1.0);
                let least = near * 1.1 + 0.3;
                let most = if askew { (near * 1.7 + 0.3).min(piedmont_engine::plan::FRONT) } else { least };
                // (the kerb is turned round the corner of two streets, further in than the edge of either)
                let free = |t: f64| { let q = [p[0] + out[0] * t, p[1] + out[1] * t]; let near = self.plan.roads.edge_in(q[0], q[1], TURN, |_| true); near.is_none_or(|h| h.d >= 0.18) && self.bend(q, near).is_none_or(|d| d >= 0.18) };
                let mut deep = 0.0;
                while deep < most && free((deep + 1.0).min(most)) { deep = (deep + 1.0).min(most) }
                if deep < most { let (mut lo, mut hi) = (deep, (deep + 1.0).min(most)); for _ in 0..5 { let m = (lo + hi) / 2.0; if free(m) { lo = m } else { hi = m } } deep = lo } else { deep = least }
                rows.push((p, deep));
            }
            let wide = rows.iter().map(|r| r.1).fold(0.0, f64::max);
            if wide < 0.2 { continue }
            let ends = [rows[0].0, rows[many].0].map(|p| [p, [p[0] + out[0] * wide, p[1] + out[1] * wide]]);
            let of = |k: usize, f: fn(f64, f64) -> f64| ends.iter().flatten().map(|p| p[k]).reduce(f).unwrap();
            self.sink([of(0, f64::min), of(1, f64::min)], [of(0, f64::max), of(1, f64::max)], |q| {
                let v = [q[0] - a[0], q[1] - a[1]];
                let (s, o) = (v[0] * u[0] + v[1] * u[1], v[0] * out[0] + v[1] * out[1]);
                if s < from || s > to || o < 0.0 { return 0.0 }
                (rows[((s - from) / (to - from) * many as f64) as usize].1 - o).min(s - from).min(to - s).max(0.0)
            });
            breath().await;
            let across = (wide / 1.5).ceil().max(1.0) as usize;
            // (where two sides of a house look at each other's pavement, one of them lies over the other)
            let lift = 0.016 + 0.004 * (i % 3) as f64;
            let right = -u[1] * out[0] + u[0] * out[1] > 0.0;
            // (each with whether any of it is not on a car park, which has asphalt of its own)
            let mut was: Option<(Vec<u32>, bool)> = None;
            for (k, (p, deep)) in rows.into_iter().enumerate() {
                if k % 4 == 3 { breath().await }
                let s = from + (to - from) * k as f64 / many as f64;
                if deep < 0.05 || !self.mine(p) && was.is_none() { was = None; continue }
                let mut bare = false;
                let row: Option<Vec<u32>> = (0..=across).map(|c| {
                    let o = deep * if right { c } else { across - c } as f64 / across as f64;
                    let q = [p[0] + out[0] * o, p[1] + out[1] * o];
                    // (it comes up to the kerb, but where a car park or a drive is)
                    let lot = self.plan.parked(q[0], q[1]);
                    bare |= !lot;
                    let up = if lot { -0.06 } else { let r = self.raised(q); if r > 0.0 { r * self.drive(q).clamp(0.0, 1.0) } else { 0.0 } };
                    let y = self.high(q)? + lift + up;
                    Some(self.corner(q, y, [0.0, 1.0, 0.0], [o, s, 9.0, 9.0], [1e4, 0.37, 1.0, 1.0], [WALK, PAVEMENT, 0, 0]))
                }).collect();
                if let (Some((a, open)), Some(b)) = (&was, &row) { if bare || *open { for c in 0..across { self.quad([a[c], a[c + 1], b[c], b[c + 1]]) } } }
                was = row.filter(|_| self.mine(p)).map(|r| (r, bare));
            }
        }
    }
    /// does it cross where there are lights? Then it is painted, whatever the map knows of it
    fn lit(&self, r: &Road) -> bool { looked(self.plan.stops.len()); let (a, b) = (r.line[0], r.line[r.line.len() - 1]); let m = [(a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0]; self.plan.stops.iter().any(|s| s.lights && (s.at[0] - m[0]).long(s.at[1] - m[1]) < 26.0) }
    /// a patch of paint: from its middle half of it one way and the other, if all of it is on a road
    fn painted(&mut self, p: P, d: P, along: f64, across: f64) {
        if !self.mine(p) { return }
        let c = [(-across, -along), (across, -along), (-across, along), (across, along)].map(|(o, a)| [p[0] - d[1] * o + d[0] * a, p[1] + d[0] * o + d[1] * a]);
        if c.iter().any(|q| self.plan.roads.edge_in(q[0], q[1], 0.0, |_| true).is_none_or(|h| h.d > -0.25)) { return }
        let [Some(a), Some(b), Some(e), Some(f)] = c.map(|q| self.high(q)) else { return };
        let i = [a, b, e, f];
        let v = [0, 1, 2, 3].map(|k| self.corner(c[k], i[k] + 0.045, [0.0, 1.0, 0.0], [0.0, 0.0, 9.0, 9.0], [0.0, 0.5, 0.0, 1.0], [BAR, 0, 0, 0]));
        self.quad(v);
    }
    /// a crossing between two lines
    fn rails(&mut self, r: &Road) {
        for (p, d, _) in stations(&r.line, 1.5) { for o in [-1.0, 1.0] { let o = o * (r.half - 0.15); self.painted([p[0] - d[1] * o, p[1] + d[0] * o], d, 0.76, 0.15) } }
    }
    /// the line traffic stops at: across the lanes that come, a step before whoever walks there
    fn halt(&mut self, s: &Stop) {
        let plan = self.plan;
        let Some(h) = plan.roads.line(s.at[0], s.at[1], 4.0) else { return };
        let r = &plan.roads[h.who];
        let (a, b) = if r.two_way { (0.2, r.lanes * LANE / 2.0 - 0.15) } else { (0.15 - r.lanes * LANE / 2.0, r.lanes * LANE / 2.0 - 0.15) };
        let at = |back: f64, o: f64| [s.at[0] - s.dir[0] * back - s.dir[1] * o, s.at[1] - s.dir[1] * back + s.dir[0] * o];
        let walked = |back: f64| [a + 0.5, (a + b) / 2.0, b - 0.5].iter().any(|o| { let q = at(back, *o); plan.walks.edge_in(q[0], q[1], 1.2, |w| plan.walks[w].name == "crossing").is_some_and(|h| h.d < 1.2) });
        let back = (0..36).map(|i| f64::from(i) * 0.5).filter(|b| walked(*b)).last().map_or(0.0, |b| b + 0.5);
        let n = ((b - a) / 1.8).ceil().max(1.0);
        for i in 0..n as usize { let half = (b - a) / n / 2.0; self.painted(at(back, a + half * (2.0 * i as f64 + 1.0)), s.dir, 0.22, half) }
    }
    /// a crossing's bars, along the traffic
    fn bars(&mut self, r: &Road) {
        for (p, d, s) in stations(&r.line, 1.2) {
            if !self.mine(p) || self.plan.roads.edge_in(p[0], p[1], 0.0, |_| true).is_none_or(|h| h.d > -0.5) { continue }
            let c = [(-r.half, -0.25), (r.half, -0.25), (-r.half, 0.25), (r.half, 0.25)].map(|(o, a)| [p[0] - d[1] * o + d[0] * a, p[1] + d[0] * o + d[1] * a]);
            let [Some(a), Some(b), Some(e), Some(f)] = c.map(|q| self.high(q)) else { continue };
            let i = [a, b, e, f];
            let v = [0, 1, 2, 3].map(|k| self.corner(c[k], i[k] + 0.045, [0.0, 1.0, 0.0], [0.0, s, 9.0, 9.0], [0.0, 0.5, 0.0, 1.0], [BAR, 0, 0, 0]));
            self.quad(v);
        }
    }
}
/// Does a street end on the road whose edge is `a`, `half` wide to each side, and come to it from the other side than `p` is on? Then it has
/// no corner here, however wide it is: its asphalt only reaches through under that road.
fn opposite(r: &Road, a: &Hit, half: f64, p: P) -> bool {
    let side = |q: P| a.dir[0] * (q[1] - a.at[1]) - a.dir[1] * (q[0] - a.at[0]);
    let far = |a: P, b: P| (a[0] - b[0]).long(a[1] - b[1]);
    let from = |l: &mut dyn Iterator<Item = &P>| {
        let Some(&e) = l.next() else { return false };
        if side(e).abs() > half + 1.0 || far(e, p) > half * 2.0 + r.half + TURN { return false }
        let mut back = e;
        for &q in l { back = q; if far(e, q) >= half + 2.0 { break } }
        side(back) * side(p) < 0.0
    };
    !r.round && (from(&mut r.line.iter()) || from(&mut r.line.iter().rev()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{collections::HashMap, sync::Arc};
    /// A wide street that comes off a narrow one has two corners on its own side, and none on the other: the walk there goes on past its mouth.
    #[test]
    fn a_street_has_no_corner_across_the_road_it_ends_on() {
        use piedmont_core::{geo::{tile_bounds, Anchor, TileFrame}, terrain::Raster};
        let (z, key) = (16, (37_610, 46_970));
        let [w, s, e, n] = tile_bounds(z, key.0, key.1);
        let make = move |_| async move {
            let t = Tile::of(key, Raster { w: 65, h: 65, data: vec![40.0; 65 * 65] }, &TileFrame { bounds: [w, s, e, n], anchor: Anchor::new((w + e) / 2.0, (s + n) / 2.0, 0.0) }, None, None, true).await;
            let m = serde_json::json!({ "branches": [
                { "id": "narrow", "name": "narrow", "highway": "residential", "lanes": 1, "oneway": "yes", "coords": [[-90.0, 0.0], [90.0, 0.0]] },
                { "id": "wide", "name": "wide", "highway": "residential", "lanes": 4, "coords": [[0.0, 0.0], [0.0, 40.0], [0.0, 80.0]] },
            ] });
            let part = Arc::new(piedmont_engine::part::Part::of(&m, &Default::default()));
            let town = Arc::new(Town::new(Arc::new(Plan::join(&[part], [-500.0; 2], [500.0; 2]).await)));
            let kept = Map::of(&t, &town).await;
            let s = Streets::new(&t, &town, &kept).await;
            let of = |id: &str| town.plan.roads.iter().find(|r| r.name == id && !r.round).unwrap().half;
            let (a, b) = (of("narrow"), of("wide"));
            // (north is less: the wide one goes up from it)
            let at = |x: f64, y: f64| { let near = town.plan.roads.edge_in(x, y, TURN, |_| true); s.bend([x, y], near).is_some() };
            let past: Vec<bool> = (-12..=12).map(|x| at(f64::from(x), a + 0.9)).collect();
            (past, at(b + 0.9, -a - 0.9), at(-b - 0.9, -a - 0.9), [a, b])
        };
        let (past, right, left, wide) = piedmont_engine::files::Work::new(None, make).make(Ok(vec![])).finish();
        assert!(wide[0] < wide[1] && right && left, "{wide:?} {right} {left}");
        assert!(past.iter().all(|b| !b), "{past:?}");
    }
    struct Lain { idx: Vec<u32>, ways: Vec<Way> }
    /// the asphalt of some tiles by where it lies, and the places of their kerbs
    #[derive(Default)]
    struct Laid { at: HashMap<(i32, i32), Vec<[P; 3]>>, kerbs: HashMap<(i32, i32), Vec<P>> }
    impl Laid {
        fn of(tiles: Vec<Arc<Tile>>, town: &Arc<Town>) -> Laid {
            let mut out = Laid::default();
            for t in tiles {
                let s = { let town = town.clone(); piedmont_engine::files::Work::new(None, move |_| async move { let kept = Map::of(&t, &town).await; let s = Streets::new(&t, &town, &kept).await.all().await; Lain { idx: s.idx, ways: s.ways } }).make(Ok(vec![])).finish() };
                for w in s.ways.iter().filter(|w| w.kind[0] == EDGE) { let p = [f64::from(w.at[0]), f64::from(w.at[2])]; out.kerbs.entry(p.map(|v| v.floor() as i32).into()).or_default().push(p) }
                for i in s.idx.chunks_exact(3) {
                    if i.iter().any(|i| s.ways[*i as usize].kind[0] != ROAD) { continue }
                    let p = [0, 1, 2].map(|k| { let a = s.ways[i[k] as usize].at; [f64::from(a[0]), f64::from(a[2])] });
                    let of = |k: usize, f: fn(f64, f64) -> f64| (f(f(p[0][k], p[1][k]), p[2][k]) / 8.0).floor() as i32;
                    for x in of(0, f64::min)..=of(0, f64::max) { for z in of(1, f64::min)..=of(1, f64::max) { out.at.entry((x, z)).or_default().push(p) } }
                }
            }
            out
        }
        fn on(&self, q: P) -> bool {
            self.at.get(&((q[0] / 8.0).floor() as i32, (q[1] / 8.0).floor() as i32)).is_some_and(|v| v.iter().any(|t| {
                let side = |a: P, b: P| (b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]);
                let s = [side(t[0], t[1]), side(t[1], t[2]), side(t[2], t[0])];
                s.iter().all(|v| *v > -1e-3) || s.iter().all(|v| *v < 1e-3)
            }))
        }
        fn kerb(&self, q: P, reach: f64) -> bool { let [x, z] = q.map(|v| v.floor() as i32); (-1..=1).any(|i| (-1..=1).any(|k| self.kerbs.get(&(x + i, z + k)).is_some_and(|v| v.iter().any(|p| (p[0] - q[0]).long(p[1] - q[1]) < reach)))) }
        /// Every end of a street that lies on the tiles: how many there are, how many with an island, and those that are not round
        /// with a kerb all about, but where another road comes near.
        fn ends(&self, plan: &Plan, over: impl Fn(P) -> bool) -> (usize, usize, Vec<(String, P, String)>) {
            let (mut all, mut isles, mut bad) = (0, 0, vec![]);
            for (i, r) in plan.roads.iter().enumerate().filter(|r| r.1.round) {
                let m = [0, 1].map(|k| (r.line[0][k] + r.line[1][k]) / 2.0);
                let at = |n: u32, o: f64| { let (s, c) = (f64::from(n) * std::f64::consts::TAU / 24.0).sin_cos(); [m[0] + c * o, m[1] + s * o] };
                if !(0..24).all(|n| over(at(n, r.half + 8.0))) { continue }
                // (its own street comes in at its back)
                let own = plan.roads.iter().any(|s| tip(r, s) && s.ends.iter().any(|e| (e.at[0] - m[0]).long(e.at[1] - m[1]) < s.off.abs() + 0.1));
                let ahead = |q: P| !own || (q[0] - m[0]) * (r.line[1][0] - r.line[0][0]) + (q[1] - m[1]) * (r.line[1][1] - r.line[0][1]) > 0.02 * r.half;
                let free: Vec<u32> = (0..24).filter(|n| { let q = at(*n, r.half); let past = at(*n, r.half + 0.8); ahead(q) && !plan.parked(past[0], past[1]) && plan.roads.edge_in(q[0], q[1], TURN * 1.5, |w| w != i && !tip(r, &plan.roads[w])).is_none() }).collect();
                // (hemmed in by other streets)
                if free.len() < 6 { continue }
                all += 1;
                let short = free.iter().filter(|n| !self.on(at(**n, r.half - 0.4))).count();
                let past = free.iter().filter(|n| self.on(at(**n, r.half + 0.8))).count();
                let bare = if r.kerbed { free.iter().filter(|n| !self.kerb(at(**n, r.half), 0.9)).count() } else { 0 };
                let isle = r.isle > 0.0 && (self.on(m) || (0..24).any(|n| self.on(at(n, r.isle - 0.4)) || !self.on(at(n, r.isle + 0.6)) || r.kerbed && !self.kerb(at(n, r.isle), 0.9)));
                isles += usize::from(r.isle > 0.0);
                if short + past + bare > 0 || isle { bad.push((r.name.clone(), m.map(f64::round), format!("of {}: {short} short, {past} past it, {bare} without a kerb{}", free.len(), if isle { ", the island" } else { "" }))) }
            }
            (all, isles, bad)
        }
    }
    /// A street that ends has a round end with a kerb about it: a circle where the map has one, with an island if it is a loop, and
    /// the street's own width where it says no more.
    #[test]
    fn a_street_that_ends_is_round() {
        use piedmont_core::{geo::{tile_bounds, Anchor, TileFrame}, terrain::Raster};
        let (z, key) = (16, (37_610, 46_970));
        let [w, s, e, n] = tile_bounds(z, key.0, key.1);
        let make = move |_| async move {
            let t = Tile::of(key, Raster { w: 65, h: 65, data: (0..65 * 65).map(|i| 40.0 + (i % 65) as f32 * 0.03).collect() }, &TileFrame { bounds: [w, s, e, n], anchor: Anchor::new((w + e) / 2.0, (s + n) / 2.0, 0.0) }, None, None, true).await;
            let end = |s: f64, more: serde_json::Value| { let mut v = serde_json::json!({ "s": s, "kind": "cul_de_sac", "radius_m": 9 }); for (k, w) in more.as_object().unwrap() { v[k] = w.clone() } v };
            let road = |id: &str, x: f64, ends: serde_json::Value| serde_json::json!({ "id": id, "name": id, "highway": "residential", "lanes": 2, "coords": [[x, -90.0], [x, -20.0], [x + 6.0, 40.0]], "dead_ends": [ends] });
            let m = serde_json::json!({
                "spine": { "id": "main", "name": "Main", "highway": "secondary", "lanes": 2, "coords": [[-200.0, -90.0], [200.0, -90.0]] },
                "branches": [road("circle", -70.0, end(130.0, serde_json::json!({ "source": "osm", "osm": "turning_circle" }))), road("loop", 0.0, end(130.0, serde_json::json!({ "source": "osm", "osm": "turning_loop" }))), road("plain", 60.0, end(130.0, serde_json::json!({ "source": "assumed" })))],
            });
            let part = Arc::new(piedmont_engine::part::Part::of(&m, &Default::default()));
            (Arc::new(t), Arc::new(Town::new(Arc::new(Plan::join(&[part], [-500.0; 2], [500.0; 2]).await))))
        };
        let (t, town) = piedmont_engine::files::Work::new(None, make).make(Ok(vec![])).finish();
        let (all, isles, bad) = Laid::of(vec![t.clone()], &town).ends(&town.plan, |q| t.ground(q[0], q[1]).is_some());
        assert!(bad.is_empty(), "{bad:?}");
        assert_eq!((all, isles), (3, 1));
        let mut wide: Vec<f64> = town.plan.roads.iter().filter(|r| r.round).map(|r| r.half.round()).collect();
        wide.sort_by(f64::total_cmp);
        assert_eq!(wide, [4.0, 12.0, 12.0]);
    }
    /// The same of a real map, round a place of it (AT=x,z).
    #[test]
    #[ignore = "reads a baked map"]
    fn every_end_is_round() {
        let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-world".into());
        let at: Vec<f64> = std::env::var("AT").unwrap_or("0,0".into()).split(',').map(|v| v.parse().unwrap()).collect();
        let mut s = piedmont_os::site(std::path::Path::new(&map)).unwrap();
        s.settle(at[0], at[1]);
        let town = Arc::new(Town::new(s.plan.clone()));
        let fine: Vec<_> = s.nearest().into_iter().filter(|t| t.fine).cloned().collect();
        let (all, isles, bad) = Laid::of(fine.clone(), &town).ends(&s.plan, |q| fine.iter().any(|t| t.ground(q[0], q[1]).is_some()));
        println!("{all} ends, {isles} with an island, {} not round", bad.len());
        if std::env::var("SAY").is_ok() { for b in &bad { println!("{b:?}") } }
        assert!(all > 0 && bad.len() * 50 <= all);
    }
    /// Every street of a real map is there from end to end, over the edges of its tiles as well.
    #[test]
    #[ignore = "reads a baked map"]
    fn no_street_has_a_gap() {
        let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-md".into());
        let mut s = piedmont_os::site(std::path::Path::new(&map)).unwrap();
        s.settle(0.0, 0.0);
        let town = Arc::new(Town::new(s.plan.clone()));
        let fine: Vec<_> = s.nearest().into_iter().filter(|t| t.fine).cloned().collect();
        let laid = Laid::of(s.nearest().into_iter().cloned().collect(), &town);
        let on = |q: P| laid.on(q);
        let (mut all, mut gone) = (0, vec![]);
        for r in s.plan.roads.iter() { for (p, d, _) in stations(&r.line, 0.5) {
            let q = [p[0] - d[1] * (r.off + 0.7), p[1] + d[0] * (r.off + 0.7)];
            if !fine.iter().any(|t| t.ground(q[0], q[1]).is_some()) { continue }
            all += 1;
            if !on(q) { gone.push((r.name.clone(), q.map(f64::round))) }
        } }
        gone.dedup();
        println!("{} of {all} places have no street: {:?}", gone.len(), gone);
        assert!(gone.len() * 2000 < all);
    }
}
