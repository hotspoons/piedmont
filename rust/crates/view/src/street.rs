//! The streets of one tile of ground as the renderer's corners: ribbons of asphalt that lie on the ground, a gutter and
//! a kerb along those that have one, turned round the corners, walks, drives, and the lawn banked up behind a kerb.
use piedmont_engine::{files::breath, plan::{area, ears, from_ring, within, Plan, Road, Ways}, site::Tile};
use piedmont_render::{way, Corner, Way};
use crate::drives::Town;

type P = [f64; 2];
/// `KERB_CORNER_R` and `KERB_H` of tuning.ts
const TURN: f64 = 4.5;
const KERB: f64 = 0.12;
const LANE: f64 = 3.66;
pub const ROAD: u8 = 0;
pub const DRIVE: u8 = 1;
pub const WALK: u8 = 2;
pub const EDGE: u8 = 3;
pub const BAR: u8 = 4;

/// a stable 0 to 1 out of a number
pub fn own(i: usize) -> f64 { let mut h = (i as u32).wrapping_mul(0x9e37_79b1); h ^= h >> 15; h = h.wrapping_mul(0x85eb_ca6b); h ^= h >> 13; f64::from(h) / 4_294_967_296.0 }
/// a line with a point every `step` metres at most, bent smoothly through its own points; each with its way there and how far along it is
fn stations(l: &[P], step: f64) -> Vec<(P, P, f64)> {
    let mut out: Vec<(P, P, f64)> = vec![];
    let mut s = 0.0;
    for i in 0..l.len() - 1 {
        let (a, b) = (l[i], l[i + 1]);
        let len = (b[0] - a[0]).hypot(b[1] - a[1]);
        if len < 0.05 { continue }
        let (p, q) = (l[i.saturating_sub(1)], l[(i + 2).min(l.len() - 1)]);
        let n = (len / step).ceil().max(1.0) as usize;
        for k in usize::from(!out.is_empty())..=n {
            let t = k as f64 / n as f64;
            let of = |c: usize| {
                // slopes as if the points on either side were as far off as these two are from each other
                let far = |u: P, v: P| (v[0] - u[0]).hypot(v[1] - u[1]).max(0.05);
                let m0 = if i == 0 { b[c] - a[c] } else { 0.5 * ((a[c] - p[c]) / far(p, a) + (b[c] - a[c]) / len) * len };
                let m1 = if i + 2 >= l.len() { b[c] - a[c] } else { 0.5 * ((q[c] - b[c]) / far(b, q) + (b[c] - a[c]) / len) * len };
                let (t2, t3) = (t * t, t * t * t);
                ((2.0 * t3 - 3.0 * t2 + 1.0) * a[c] + (t3 - 2.0 * t2 + t) * m0 + (3.0 * t2 - 2.0 * t3) * b[c] + (t3 - t2) * m1,
                 (6.0 * t2 - 6.0 * t) * a[c] + (3.0 * t2 - 4.0 * t + 1.0) * m0 + (6.0 * t - 6.0 * t2) * b[c] + (3.0 * t2 - 2.0 * t) * m1)
            };
            let (x, z) = (of(0), of(1));
            let d = x.1.hypot(z.1).max(1e-9);
            out.push(([x.0, z.0], [x.1 / d, z.1 / d], s + len * t));
        }
        s += len;
    }
    out
}

pub struct Streets<'a> { t: &'a Tile, plan: &'a Plan, /** the drives no map has, each with its width along it and what it is laid in */ made: Ways, wide: Vec<(Vec<f64>, f64)>, pub ways: Vec<Way>, pub idx: Vec<u32>, /** the banks behind the kerbs, for the ground's own mesh */ pub banks: Vec<[Corner; 4]>, /** m: how far each post of the ground is let down, so that it does not come up through what lies on it */ pub sunk: Vec<f32>, lo: P, hi: P }
/// one side of a road at a place: how far out its asphalt goes, how high its kerb stands, and whether it has one at all
#[derive(Clone, Copy, Default, PartialEq)]
struct Side { out: f64, tall: f64, kerb: bool }
#[derive(Clone, Copy)]
struct Row { p: P, d: P, s: f64, side: [Side; 2], open: f64, under: bool }

impl<'a> Streets<'a> {
    pub async fn new(t: &'a Tile, town: &'a Town) -> Self {
        let plan = &*town.plan;
        let (mut lo, mut hi) = ([f64::MAX; 2], [f64::MIN; 2]);
        for p in t.mesh.pos.chunks_exact(3) { for (i, v) in [(0, p[0]), (1, p[2])] { lo[i] = lo[i].min(f64::from(v)); hi[i] = hi[i].max(f64::from(v)) } }
        let near = |m: &P| t.fine && (0..2).all(|i| m[i] > lo[i] - 80.0 && m[i] < hi[i] + 80.0);
        let (mut made, mut wide) = (vec![], vec![]);
        for (i, _) in plan.buildings.iter().enumerate().filter(|b| near(&b.1.mid)) {
            breath().await;
            if let Some(d) = &town.house(i).drive { made.push(Road { line: d.line.iter().map(|p| [p[0], -p[1]]).collect(), half: d.half[0], ..Road::default() }); wide.push((d.half.clone(), d.tone)) }
        }
        Streets { t, plan, made: Ways::new(made), wide, ways: vec![], idx: vec![], banks: vec![], sunk: vec![0.0; t.mesh.cols * t.mesh.rows], lo, hi }
    }
    /// The ground is straight between its posts, some metres apart, and a street between other points of the same hill: so
    /// one shows through the other where the hill bends. The posts well inside a street go down a little, and those at its
    /// edge stay, or there would be a gap. `deep`: how far inside a place is, m. Only the picture has it: the ground that is driven on is as it was.
    fn sink(&mut self, lo: P, hi: P, deep: impl Fn(P) -> f64) {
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
    fn mine(&self, p: P) -> bool { self.t.ground(p[0], p[1]).is_some() }
    fn high(&self, p: P) -> Option<f64> { self.t.beside(p[0], p[1]) }
    fn corner(&mut self, p: P, y: f64, n: [f64; 3], road: [f64; 4], lane: [f64; 4], kind: [u8; 4]) -> u32 {
        self.ways.push(Way { at: [p[0] as f32, y as f32, p[1] as f32], n: way(n.map(|v| v as f32)), road: road.map(|v| v as f32), lane: lane.map(|v| v as f32), kind });
        self.ways.len() as u32 - 1
    }
    /// four corners round, the first two at one end
    fn quad(&mut self, [a, b, c, d]: [u32; 4]) { self.idx.extend([a, c, b, b, c, d]) }
    pub async fn all(mut self) -> Self {
        let plan = self.plan;
        for (i, r) in plan.roads.iter().enumerate() { if self.over(r) { self.road(i, r).await } }
        if !self.t.fine { return self }
        for (i, r) in plan.paths.iter().enumerate() { if self.over(r) { self.strip(r, &|_| r.half - 0.4, 0.035, DRIVE, own(i + 9000)); breath().await } }
        let (made, wide) = (std::mem::take(&mut self.made), std::mem::take(&mut self.wide));
        for (r, (half, tone)) in made.iter().zip(&wide) {
            let run: Vec<f64> = std::iter::once(0.0).chain(r.line.windows(2).scan(0.0, |s, w| { *s += (w[1][0] - w[0][0]).hypot(w[1][1] - w[0][1]); Some(*s) })).collect();
            let at = |s: f64| { let i = run.partition_point(|r| *r < s).clamp(1, run.len() - 1); let t = ((s - run[i - 1]) / (run[i] - run[i - 1]).max(1e-6)).clamp(0.0, 1.0); half[i - 1] + (half[i] - half[i - 1]) * t };
            self.strip(r, &at, 0.032, DRIVE, *tone);
            breath().await;
        }
        for (i, r) in plan.walks.iter().enumerate() { if self.over(r) { if r.name == "crossing" { if r.marked { self.bars(r) } } else { self.strip(r, &|_| r.half, 0.06, WALK, own(i + 5000)) } breath().await } }
        for (i, r) in plan.lots.iter().enumerate() { self.lot(r, own(i + 7000)); breath().await }
        self
    }
    /// how the edge of a road is at a place, `out` to its right or, less than nothing, to its left
    fn side(&self, who: usize, r: &Road, p: P, d: P, right: f64) -> Side {
        let at = |o: f64| { let o = r.off + right * o; [p[0] - d[1] * o, p[1] + d[0] * o] };
        let others = |o: f64| { let q = at(o); self.plan.roads.edge(q[0], q[1], |w| w != who).map_or(99.0, |h| h.d) };
        if !r.kerbed || !self.t.fine { return Side { out: r.half, tall: 0.0, kerb: false } }
        let first = others(r.half);
        if first <= 0.0 { return Side { out: r.half, tall: 0.0, kerb: false } }
        // the corner between two streets is turned on a radius: out until both edges and the circle in it are behind
        let mut out = r.half;
        if first < TURN * 1.5 {
            let free = |o: f64| { let (a, b) = (o - r.half, others(o)); let u = [(TURN - a).max(0.0), (TURN - b).max(0.0)]; TURN.max(a.min(b)) - u[0].hypot(u[1]) >= 0.0 };
            while !free(out) { out += 0.2; if out > r.half + TURN + 0.2 || others(out) <= 0.0 { return Side { out: out.min(r.half + TURN), tall: 0.0, kerb: false } } }
        }
        let q = at(out + 0.4);
        // it is lowered where a drive or a crossing goes over it
        let drive = self.plan.paths.edge(q[0], q[1], |_| true).map_or(9.0, |h| h.d + 0.3).min(self.made.edge(q[0], q[1], |_| true).map_or(9.0, |h| h.d));
        let ramp = self.plan.walks.edge(q[0], q[1], |w| self.plan.walks[w].name == "crossing").map_or(9.0, |h| h.d);
        Side { out, tall: 0.042 + (KERB - 0.042) * drive.min(ramp).clamp(0.0, 1.0), kerb: true }
    }
    fn row(&self, who: usize, r: &Road, (p, d, s): (P, P, f64)) -> Row {
        let above = |x: f64, z: f64| self.plan.roads.edge(x, z, |w| w != who && self.plan.roads[w].rank < r.rank);
        let c = [p[0] - d[1] * r.off, p[1] + d[0] * r.off];
        let near = if self.t.fine { above(c[0], c[1]).map_or(9.0, |h| h.d) } else { 9.0 };
        // all of it under a road that counts more
        let under = near < 0.0 && [-1.0, 1.0].iter().all(|k| above(c[0] - d[1] * r.half * k, c[1] + d[0] * r.half * k).is_some_and(|h| h.d < -0.3));
        Row { p, d, s, side: [self.side(who, r, p, d, -1.0), self.side(who, r, p, d, 1.0)], open: ((near - 0.5) / 1.5).clamp(0.0, 1.0), under }
    }
    async fn road(&mut self, who: usize, r: &Road) {
        let st = stations(&r.line, if self.t.fine { 3.0 } else { 14.0 });
        let (lo, hi) = (self.lo, self.hi);
        let near = |p: P| (0..2).all(|i| p[i] > lo[i] - 20.0 && p[i] < hi[i] + 20.0);
        let mut rows: Vec<Vec<Row>> = vec![vec![]];
        for s in st {
            if !near(s.0) { if rows.last().is_some_and(|r| !r.is_empty()) { rows.push(vec![]) } continue }
            breath().await;
            let b = self.row(who, r, s);
            // where the edge does something between two rows, a few more
            if let Some(a) = rows.last().and_then(|r| r.last()).copied() {
                let busy = |a: &Row, b: &Row| (0..2).any(|i| (a.side[i].out - b.side[i].out).abs() > 0.15 || (a.side[i].tall - b.side[i].tall).abs() > 0.02 || a.side[i].kerb != b.side[i].kerb);
                if self.t.fine && busy(&a, &b) {
                    let n = 6;
                    for k in 1..n {
                        let t = f64::from(k) / f64::from(n);
                        let mix = |a: P, b: P| [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
                        let m = self.row(who, r, (mix(a.p, b.p), mix(a.d, b.d), a.s + (b.s - a.s) * t));
                        rows.last_mut().unwrap().push(m);
                    }
                }
            }
            rows.last_mut().unwrap().push(b);
            if self.t.fine {
                let (l, h) = (r.off - b.side[0].out, r.off + b.side[1].out);
                let far = l.abs().max(h.abs()) + 2.0;
                self.sink([b.p[0] - far, b.p[1] - far], [b.p[0] + far, b.p[1] + far], |q| {
                    let v = [q[0] - b.p[0], q[1] - b.p[1]];
                    if (v[0] * b.d[0] + v[1] * b.d[1]).abs() > 2.0 { return 0.0 }
                    let o = v[1] * b.d[0] - v[0] * b.d[1];
                    (o - l).min(h - o)
                });
            }
        }
        let seed = own(who + 1);
        // how old: mostly aged, here and there new (visuals/pavement.ts, PAVE_CLASSES)
        let how = if seed < 0.15 { [0.12, 0.05, 0.05] } else if seed > 0.85 { [0.75, 0.9, 0.85] } else { [0.6 + 0.16 * own(who + 77), 0.35, 0.55] }.map(|v: f64| (v * 255.0) as u8);
        let kind = [ROAD, how[0], how[1], how[2]];
        let wide = r.lanes * LANE;
        let code = f64::from(u8::from(r.two_way) + 2 * u8::from(r.kerbed));
        // the zero of the lanes: the middle, or on a one-way street the left lane's edge
        let zero = if r.two_way { 0.0 } else if r.kerbed { -wide / 2.0 } else { r.off - r.half + 1.2 };
        let lift = if self.t.fine { 0.03 - 0.0012 * r.rank.min(9.0) } else { 0.4 };
        for run in rows {
            let mut was: Option<(u32, Row, [Option<[u32; 8]>; 2], [Option<[P; 2]>; 2])> = None;
            for (i, row) in run.into_iter().enumerate() {
                if i % 8 == 0 { breath().await }
                let across = |o: f64| [row.p[0] - row.d[1] * o, row.p[1] + row.d[0] * o];
                let (l, h) = (r.off - row.side[0].out, r.off + row.side[1].out);
                const N: usize = 5;
                let first = self.ways.len() as u32;
                let mut whole = true;
                for i in 0..N {
                    let o = l + (h - l) * i as f64 / (N - 1) as f64;
                    let q = across(o);
                    let Some(y) = self.high(q) else { whole = false; break };
                    self.corner(q, y + lift, [0.0, 1.0, 0.0], [o - zero, row.s, o - l, h - o], [wide, seed, code, row.open], kind);
                }
                if !whole { self.ways.truncate(first as usize); was = None; continue }
                // the gutter and the kerb, as `cut` in world/kerbs.ts: how far out, how high over the road
                let mut kerbs = [None; 2];
                let mut backs = [None; 2];
                for (i, k) in [(0, -1.0), (1, 1.0)] {
                    let side = row.side[i];
                    if !side.kerb { continue }
                    let (e, h) = (r.off + k * side.out, side.tall);
                    let Some(y) = self.high(across(e)) else { continue };
                    let out = [row.d[1] * -k, row.d[0] * k];
                    let up = [0.0, 1.0, 0.0];
                    let face = [-out[0], 0.15, -out[1]];
                    let cut = [(-0.4, 0.008, up, 0.0), (0.0, 0.038, up, 0.4), (0.0, 0.038, face, 0.4), (0.02, h, face, 0.4 + h), (0.02, h, up, 0.4 + h), (0.17, h, up, 0.55 + h), (0.17, h, [out[0], 0.3, out[1]], 0.55 + h), (0.24, h - 0.05, [out[0], 0.3, out[1]], 0.62 + h)];
                    kerbs[i] = Some(cut.map(|(o, up, n, u)| self.corner(across(e + k * o), y + lift + up, n, [u, row.s, 9.0, 9.0], [0.0, seed, 0.0, 1.0], [EDGE, 0, 0, 0])));
                    backs[i] = Some([across(e + k * 0.18), across(e + k * 1.1)]);
                }
                if let Some((f, a, ka, ba)) = was {
                    let mid = [(a.p[0] + row.p[0]) / 2.0, (a.p[1] + row.p[1]) / 2.0];
                    if self.mine(mid) {
                        if !(a.under && row.under) { for i in 0..N as u32 - 1 { self.quad([f + i, f + i + 1, first + i, first + i + 1]) } }
                        for i in 0..2 {
                            let (Some(p), Some(q)) = (ka[i], kerbs[i]) else { continue };
                            for j in [0, 2, 4, 6] { if i == 0 { self.quad([p[j + 1], p[j], q[j + 1], q[j]]) } else { self.quad([p[j], p[j + 1], q[j], q[j + 1]]) } }
                            if let (Some(p), Some(q)) = (ba[i], backs[i]) { self.bank(i == 0, p, q, [a.side[i].tall, row.side[i].tall].map(|h| lift + h - 0.012)) }
                        }
                    }
                }
                was = Some((first, row, kerbs, backs));
            }
        }
    }
    /// The lawn behind a kerb, up to its back; `p` and `q`: from there and out, at either end.
    fn bank(&mut self, left: bool, p: [P; 2], q: [P; 2], high: [f64; 2]) {
        let t = self.t;
        let at = |p: P, up: f64| t.place(p[0], p[1]).map(|(uv, y)| Corner { at: [p[0] as f32, (y + up) as f32, p[1] as f32], n: way([0.0, 1.0, 0.0]), uv: [uv[0] as f32, uv[1] as f32] });
        let (Some(a), Some(b), Some(c), Some(d)) = (at(p[0], high[0]), at(p[1], -0.03), at(q[0], high[1]), at(q[1], -0.03)) else { return };
        self.banks.push(if left { [b, a, d, c] } else { [a, b, c, d] });
    }
    /// how much the lawn is raised at a place by the kerb beside it: a walk lies on that
    fn raised(&self, p: P) -> f64 { self.plan.roads.edge(p[0], p[1], |w| self.plan.roads[w].kerbed).map_or(0.0, |h| if h.d < 0.2 { 0.0 } else { KERB * (1.0 - (h.d - 0.2) / 1.0).clamp(0.0, 1.0) }) }
    /// a plain ribbon that ends where a road begins
    fn strip(&mut self, r: &Road, half: &dyn Fn(f64) -> f64, lift: f64, kind: u8, seed: f64) {
        let mut was: Option<([u32; 6], P)> = None;
        for (p, d, s) in stations(&r.line, 2.0) {
            if !self.mine(p) && was.is_none() { continue }
            let half = half(s);
            // a walk goes no further than a gutter, a drive up to it
            let clear = self.plan.roads.edge(p[0], p[1], |_| true).map_or(9.0, |h| h.d);
            if clear < if kind == WALK { 0.35 + half * 0.6 } else { 0.0 } || (kind == WALK && self.plan.paths.edge(p[0], p[1], |_| true).is_some_and(|h| h.d < -0.2)) { was = None; continue }
            let q = [-half, 0.0, half].map(|o| [p[0] - d[1] * o, p[1] + d[0] * o]);
            let [Some(a), Some(b), Some(c)] = q.map(|q| self.high(q)) else { was = None; continue };
            let up = lift + if kind == WALK { self.raised(p) } else { 0.0 };
            let y = [a, b, c].map(|v| v + up);
            let (lane, kinds, n) = ([0.0, seed, 0.0, 1.0], [kind, 0, 0, 0], [0.0, 1.0, 0.0]);
            // three along the top, and its sides down into the ground
            let row = [
                self.corner(q[0], y[0] - 0.12, [d[1], 0.2, -d[0]], [-half - 0.1, s, 9.0, 9.0], lane, kinds), self.corner(q[0], y[0], n, [-half, s, 9.0, 9.0], lane, kinds), self.corner(q[1], y[1], n, [0.0, s, 9.0, 9.0], lane, kinds),
                self.corner(q[2], y[2], n, [half, s, 9.0, 9.0], lane, kinds), self.corner(q[2], y[2], [-d[1], 0.2, d[0]], [half, s, 9.0, 9.0], lane, kinds), self.corner(q[2], y[2] - 0.12, [-d[1], 0.2, d[0]], [half + 0.1, s, 9.0, 9.0], lane, kinds),
            ];
            if let Some((f, _)) = was { for (i, j) in [(0, 1), (1, 2), (2, 3), (4, 5)] { self.quad([f[i], f[j], row[i], row[j]]) } }
            was = self.mine(p).then_some((row, p));
        }
    }
    /// a crossing's bars, along the traffic
    fn bars(&mut self, r: &Road) {
        for (p, d, s) in stations(&r.line, 1.2) {
            if !self.mine(p) || self.plan.roads.edge(p[0], p[1], |_| true).is_none_or(|h| h.d > -0.5) { continue }
            let c = [(-r.half, -0.25), (r.half, -0.25), (-r.half, 0.25), (r.half, 0.25)].map(|(o, a)| [p[0] - d[1] * o + d[0] * a, p[1] + d[0] * o + d[1] * a]);
            let [Some(a), Some(b), Some(e), Some(f)] = c.map(|q| self.high(q)) else { continue };
            let i = [a, b, e, f];
            let v = [0, 1, 2, 3].map(|k| self.corner(c[k], i[k] + 0.045, [0.0, 1.0, 0.0], [0.0, s, 9.0, 9.0], [0.0, 0.5, 0.0, 1.0], [BAR, 0, 0, 0]));
            self.quad(v);
        }
    }
    /// a car park, cut up so that it lies on the ground
    fn lot(&mut self, ring: &[P], seed: f64) {
        let mut ring = ring.to_vec();
        if ring.first() == ring.last() { ring.pop(); }
        if ring.len() < 3 || !ring.iter().any(|p| (0..2).all(|i| p[i] > self.lo[i] && p[i] < self.hi[i])) { return }
        if area(&ring) < 0.0 { ring.reverse() }
        let (lo, hi) = ring.iter().fold(([f64::MAX; 2], [f64::MIN; 2]), |(a, b), p| ([a[0].min(p[0]), a[1].min(p[1])], [b[0].max(p[0]), b[1].max(p[1])]));
        self.sink(lo, hi, |q| if within(&ring, q[0], q[1]) { from_ring(&ring, q[0], q[1]) } else { 0.0 });
        let tris = ears(&ring);
        let mut open: Vec<[P; 3]> = tris.iter().map(|t| t.map(|i| ring[i])).collect();
        while let Some([a, b, c]) = open.pop() {
            let far = |a: P, b: P| (a[0] - b[0]).hypot(a[1] - b[1]);
            let (l, [a, b, c]) = [(far(a, b), [a, b, c]), (far(b, c), [b, c, a]), (far(c, a), [c, a, b])].into_iter().max_by(|a, b| a.0.total_cmp(&b.0)).unwrap();
            if l > 12.0 { let m = [(a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0]; open.push([a, m, c]); open.push([m, b, c]); continue }
            if !self.mine([(a[0] + b[0] + c[0]) / 3.0, (a[1] + b[1] + c[1]) / 3.0]) { continue }
            let [Some(x), Some(y), Some(z)] = [a, b, c].map(|p| self.high(p)) else { continue };
            let v = [(a, x), (b, y), (c, z)].map(|(p, y)| self.corner(p, y + 0.028, [0.0, 1.0, 0.0], [p[0], p[1], 9.0, 9.0], [0.0, seed, 2.0, 0.0], [ROAD, 170, 60, 140]));
            // (x east and z south: a ring that turns left on the map is seen from below)
            self.idx.extend([v[0], v[2], v[1]]);
        }
    }
}
