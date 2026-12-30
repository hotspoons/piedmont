//! What a lorry and a bus have besides the few blocks their files write down: arches over the wheels, a cab that leans back,
//! wheels of pressed steel, and what hangs under a floor and on a door. All of it follows from the blocks and wheels.
use super::models::{Piece, HALL, PAINT, CAB, RIM, RUBBER, TRIM};
use crate::props::Shape;
use piedmont_engine::car::V;
use std::f64::consts::{PI, TAU};

type P2 = [f64; 2];
/// a wheel as its file has it: where, how large, how wide, and does it steer
pub(super) type Wheel = (V, f64, f64, bool);
const DARK: V = [0.012, 0.012, 0.013];
const STEEL: V = [0.4, 0.41, 0.42];

/// A flat face with its corners and the way each looks, turned so that it is seen from `out`.
fn face(o: &mut Shape, pts: &[(V, V)], out: V) {
    let (u, v) = ([0, 1, 2].map(|i| pts[1].0[i] - pts[0].0[i]), [0, 1, 2].map(|i| pts[2].0[i] - pts[0].0[i]));
    let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    let right = (0..3).map(|i| n[i] * out[i]).sum::<f64>() > 0.0;
    let ids: Vec<u32> = pts.iter().map(|p| o.point(p.0, p.1)).collect();
    for k in 1..ids.len() - 1 { o.three(if right { [ids[0], ids[k], ids[k + 1]] } else { [ids[0], ids[k + 1], ids[k]] }) }
}
fn unit(v: V) -> V { let l = v.iter().map(|x| x * x).sum::<f64>().sqrt().max(1e-9); v.map(|x| x / l) }
/// a rod, a pipe or a tank from one place to another
fn rod(o: &mut Shape, a: V, b: V, r: f64, n: usize) {
    let d = unit([0, 1, 2].map(|i| b[i] - a[i]));
    let u = unit(if d[1].abs() > 0.9 { [d[1], -d[0], 0.0] } else { [-d[2], 0.0, d[0]] });
    let w = [d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0]];
    let out = |k: usize| { let (s, c) = (k as f64 / n as f64 * TAU).sin_cos(); [0, 1, 2].map(|i| u[i] * c + w[i] * s) };
    let at = |p: V, k: usize| { let e = out(k); [0, 1, 2].map(|i| p[i] + e[i] * r) };
    for k in 0..n { let (e, f) = (out(k), out(k + 1)); face(o, &[(at(a, k), e), (at(b, k), e), (at(b, k + 1), f), (at(a, k + 1), f)], [0, 1, 2].map(|i| e[i] + f[i])) }
    let back = d.map(|v| -v);
    face(o, &(0..n).map(|k| (at(a, k), back)).collect::<Vec<_>>(), back);
    face(o, &(0..n).map(|k| (at(b, k), d)).collect::<Vec<_>>(), d);
}
/// a box about its middle
fn about(o: &mut Shape, at: V, size: V) { let t = o.tint; o.block([0, 1, 2].map(|i| at[i] - size[i] / 2.0), [0, 1, 2].map(|i| at[i] + size[i] / 2.0), t) }
/// how high a line of points is at `x`
fn high(line: &[P2], x: f64) -> f64 {
    line.windows(2).find(|w| x <= w[1][0]).map_or(line[line.len() - 1][1], |w| w[0][1] + (w[1][1] - w[0][1]) * ((x - w[0][0]) / (w[1][0] - w[0][0]).max(1e-9)).clamp(0.0, 1.0))
}
/// how far from the middle of a wheel its arch is
fn arch(r: f64) -> f64 { r * 1.17 }
/// A body as sheet metal goes round it: its `top` as a line from back to front, its lower edge at `lo` with an arch over each wheel,
/// `half` its width, and `r` the radius of its upright edges at both ends.
fn shell(o: &mut Shape, top: &[P2], lo: f64, wheels: &[Wheel], half: f64, r: f64) {
    let (x0, x1) = (top[0][0], top[top.len() - 1][0]);
    let mut xs: Vec<f64> = top.iter().map(|p| p[0]).collect();
    if r > 0.0 { for k in [0.3, 1.0] { xs.extend([x0 + r * k, x1 - r * k]) } }
    for w in wheels {
        let (big, up) = (arch(w.1), lo - w.0[1]);
        let end = if up > 0.0 { (up / big).asin() } else { 0.0 };
        xs.extend((0..=14).map(|k| w.0[0] + big * (end + (PI - 2.0 * end) * f64::from(k) / 14.0).cos()));
    }
    xs.retain(|x| *x >= x0 && *x <= x1);
    xs.sort_by(f64::total_cmp);
    xs.dedup_by(|a, b| (*a - *b).abs() < 1e-4);
    let low = |x: f64| wheels.iter().map(|w| { let (d, big) = (x - w.0[0], arch(w.1)); if d.abs() < big { w.0[1] + (big * big - d * d).sqrt() } else { lo } }).fold(lo, f64::max).min(high(top, x) - 0.015);
    let bent = |x: f64| { let s = if r > 0.0 { (1.0 - (x - x0).min(x1 - x) / r).clamp(0.0, 1.0) } else { 0.0 }; (half - r * (1.0 - (1.0 - s * s).sqrt()), if x - x0 < x1 - x { -s } else { s }) };
    let c = r * 0.7;
    let mut was = None;
    for w in xs.windows(2) {
        let (a, b) = (w[0], w[1]);
        let ((ha, sa), (hb, sb)) = (bent(a), bent(b));
        let (la, lb, ta, tb) = (low(a + 1e-5), low(b - 1e-5), high(top, a), high(top, b));
        let up = unit([ta - tb, b - a, 0.0]);
        for z in [-1.0, 1.0] {
            let n = |s: f64| [s, 0.0, z * (1.0 - s * s).sqrt()];
            face(o, &[([a, la, z * ha], n(sa)), ([b, lb, z * hb], n(sb)), ([b, tb - c, z * hb], n(sb)), ([a, ta - c, z * ha], n(sa))], [0.0, 0.0, z]);
            if c > 0.0 { face(o, &[([a, ta - c, z * ha], n(sa)), ([b, tb - c, z * hb], n(sb)), ([b, tb, z * (hb - c)], up), ([a, ta, z * (ha - c)], up)], [up[0], up[1], z]) }
        }
        face(o, &[([a, ta, c - ha], up), ([b, tb, c - hb], up), ([b, tb, hb - c], up), ([a, ta, ha - c], up)], up);
        let down = unit([la - lb, a - b, 0.0]);
        let down = down.map(|v| if down[1] > 0.0 { -v } else { v });
        // (nobody paints a floor from below, or an arch from within)
        let was_ = (o.slot, o.finish, o.mark, o.tint);
        Large::trim(o, [0.018; 3]);
        face(o, &[([a, la, -ha], down), ([b, lb, -hb], down), ([b, lb, hb], down), ([a, la, ha], down)], down);
        (o.slot, o.finish, o.mark, o.tint) = was_;
        // (an arch whose foot is under the middle of its wheel has upright ends)
        if let Some(l) = was.filter(|l: &f64| (l - la).abs() > 0.01) { let n = [if la > l { 1.0 } else { -1.0 }, 0.0, 0.0]; face(o, &[([a, l, -ha], n), ([a, la, -ha], n), ([a, la, ha], n), ([a, l, ha], n)], n) }
        was = Some(lb);
    }
    for (x, s) in [(x0, -1.0), (x1, 1.0)] {
        let (h, t, l) = (bent(x).0, high(top, x), low(x));
        let n = [s, 0.0, 0.0];
        let all = [[l, -h], [t - c, -h], [t, c - h], [t, h - c], [t - c, h], [l, h]].map(|[y, z]| ([x, y, z], n));
        face(o, &all, n);
    }
}
/// the black lip of an arch, on both sides of a body
fn lips(o: &mut Shape, w: &Wheel, lo: f64, half: f64) {
    let (r, wide) = (arch(w.1), 0.055);
    let end = ((lo - w.0[1]) / r).clamp(-0.4, 0.9).asin();
    let at = |k: usize, r: f64, z: f64| { let (s, c) = (end + (PI - 2.0 * end) * k as f64 / 14.0).sin_cos(); ([w.0[0] + r * c, w.0[1] + r * s, z], [c, s, 0.0]) };
    let z = w.0[2].signum(); let (n, y) = ([0.0, 0.0, z], z * (half + 0.03));
    for k in 0..14 {
        let q = [at(k, r - 0.004, y).0, at(k + 1, r - 0.004, y).0, at(k + 1, r + wide, y).0, at(k, r + wide, y).0];
        face(o, &q.map(|p| (p, n)), n);
        let e = at(k, r, 0.0).1;
        face(o, &[at(k, r + wide, y), at(k + 1, r + wide, y), at(k + 1, r + wide, z * (half - 0.02)), at(k, r + wide, z * (half - 0.02))], e);
        let (a, b) = (at(k, r - 0.004, y), at(k + 1, r - 0.004, y)); let b_ = |v: (V, V)| (v.0, v.1.map(|x| -x)); let deep = |v: (V, V)| ([v.0[0], v.0[1], z * (half - 0.02)], v.1);
        face(o, &[b_(a), b_(b), b_(deep(b)), b_(deep(a))], e.map(|x| -x));
    }
}
/// A pane or a sign by its four corners, from the lower one at the left of who looks at it, against the clock; its corners say where on it they are (`placed` of models.rs)
fn pane(o: &mut Shape, q: [V; 4], n: V, wide: f64) {
    let from = o.len();
    face(o, &q.map(|p| (p, n)), n);
    for (p, [u, v]) in o.corners(from).iter_mut().zip([[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0]]) { p.tint = super::models::root([u, v, wide / 4.0]) }
}

/// A wheel of a lorry, its outer face toward the side `at` is on: a disc of pressed steel with holes for a hand, its hub and its nuts.
/// One that steers has the disc far out, one that drives deep in, and where it is wide two tyres stand beside each other. `n`: how many corners it has round; `fine`: nuts and holes
pub(super) fn wheel(o: &mut Shape, at: V, side: f64, (r, wide, steers): (f64, f64, bool), n: usize, fine: bool) {
    let h = wide / 2.0; let twin = wide > 0.8 * r;
    // (how far out in halves of its width, how far from its middle in radii: from the hub outwards and round to the back)
    let turn = |o: &mut Shape, mark: u8, tint: V, line: &[P2]| {
        (o.mark, o.tint, o.finish, o.slot) = (mark, tint, if mark == RIM { [140, 51, 0] } else { [230, 0, 0] }, 0);
        let way: Vec<P2> = line.windows(2).map(|w| { let (z, q) = ((w[1][0] - w[0][0]) * h, (w[1][1] - w[0][1]) * r); let l = z.hypot(q).max(1e-9); [q / l, -z / l] }).collect();
        let n_at = |i: usize| { let (a, b) = (way[i.saturating_sub(1)], way[i.min(way.len() - 1)]); let v = [a[0] + b[0], a[1] + b[1]]; let l = v[0].hypot(v[1]).max(1e-9); [v[0] / l, v[1] / l] };
        let put = |i: usize, k: usize| { let (s, c) = (k as f64 / n as f64 * TAU).sin_cos(); let (p, m) = (line[i], n_at(i)); ([at[0] + p[1] * r * c, at[1] + p[1] * r * s, at[2] + side * p[0] * h], [m[1] * c, m[1] * s, side * m[0]]) };
        for i in 0..line.len() - 1 { for k in 0..n {
            let (s, c) = ((k as f64 + 0.5) / n as f64 * TAU).sin_cos();
            let out = [way[i][1] * c, way[i][1] * s, side * way[i][0]];
            let q = [put(i, k), put(i + 1, k), put(i + 1, k + 1), put(i, k + 1)];
            if line[i][1] < 1e-6 { face(o, &q[..3], out) } else if line[i + 1][1] < 1e-6 { face(o, &[q[0], q[1], q[3]], out) } else { face(o, &q, out) }
        } }
    };
    let (disc, ring) = if steers { (0.9, 0.3) } else if twin { (0.12, 0.33) } else { (0.2, 0.33) };
    let black = [0.017, 0.017, 0.018];
    // (from farther off than its spokes can be told: a dish in a ring)
    if n <= 10 {
        turn(o, RIM, STEEL, &[[disc, 0.0], [1.0, 0.575]]);
        turn(o, RUBBER, black, &[[1.0, 0.575], [0.97, 0.955], [0.84, 1.0]]);
        turn(o, RUBBER, black, &[[0.84, 1.0], [-0.84, 1.0], [-0.7, 0.0]]);
        return
    }
    if steers {
        turn(o, RIM, STEEL, &[[1.12, 0.0], [1.12, 0.12], [1.04, 0.15]]);
        turn(o, RIM, STEEL, &[[1.04, 0.15], [disc, 0.155]]);
        turn(o, RIM, STEEL, &[[disc, 0.155], [disc + 0.02, ring], [disc - 0.06, 0.43], [0.5, 0.5]]);
        turn(o, RIM, STEEL, &[[0.5, 0.5], [0.6, 0.53], [0.95, 0.545], [1.0, 0.575]]);
    } else {
        turn(o, RIM, STEEL, &[[0.9, 0.0], [0.9, 0.13], [0.8, 0.17]]);
        turn(o, RIM, STEEL, &[[0.8, 0.17], [disc, 0.19]]);
        turn(o, RIM, STEEL, &[[disc, 0.19], [disc - 0.02, 0.43], [disc + 0.05, 0.5]]);
        turn(o, RIM, STEEL, &[[disc + 0.05, 0.5], [0.92, 0.53], [1.0, 0.575]]);
    }
    turn(o, RUBBER, black, &[[1.0, 0.575], [1.05, 0.7], [1.04, 0.86], [0.97, 0.955], [0.84, 1.0]]);
    if twin { turn(o, RUBBER, black, &[[0.84, 1.0], [0.16, 1.0], [0.05, 0.94], [0.03, 0.75], [-0.03, 0.75], [-0.05, 0.94], [-0.16, 1.0], [-0.84, 1.0]]) } else { turn(o, RUBBER, black, &[[0.84, 1.0], [-0.84, 1.0]]) }
    turn(o, RUBBER, black, &[[-0.84, 1.0], [-1.0, 0.9], [-1.0, 0.56], [-0.7, 0.0]]);
    if !fine { return }
    let z = |k: f64| at[2] + side * k * h;
    for k in 0..10 {
        let (s, c) = (f64::from(k) / 10.0 * TAU).sin_cos();
        (o.mark, o.tint, o.finish) = (RIM, [0.24; 3], [150, 40, 0]);
        let (q, end) = ([at[0] + 0.235 * r * c, at[1] + 0.235 * r * s], z(disc) + side * 0.035);
        rod(o, [q[0], q[1], z(disc)], [q[0], q[1], end], 0.024 * r, 6);
        if k % 2 == 1 { continue }
        // the holes, dark, longer the way it turns
        (o.mark, o.tint, o.finish) = (TRIM, [0.006; 3], [240, 0, 0]);
        let mid = 0.375; let n = [0.0, 0.0, side];
        let hole: Vec<(V, V)> = (0..8).map(|j| { let (u, v) = (f64::from(j) / 8.0 * TAU).sin_cos(); let (d, a) = (mid + 0.038 * v, 0.055 * u); ([at[0] + r * (d * c - a * s), at[1] + r * (d * s + a * c), z(disc) + side * 0.012], n) }).collect();
        face(o, &hole, n);
    }
}

/// What of a lorry or a bus is made here, and not as one block each
pub(super) struct Large { /** the blocks that are not drawn as they are */ gone: Vec<usize>, cab: Option<Cab>, /** blocks with a wheel in them */ cut: Vec<(Piece, Vec<Wheel>)>, /** what closes the gap over a wheel between two parts of a skirt */ arches: Vec<(P2, Piece, Wheel)>, screen: Option<Screen>, blocks: Vec<Piece>, wheels: Vec<Wheel>, hall: bool, long: f64 }
struct Cab { body: Piece, top: Vec<P2>, sides: Vec<Piece> }
/// a windscreen: the middle of its lower edge, the way up along it, how high and half how wide it is
struct Screen { at: V, up: P2, tall: f64, half: f64, tint_wide: f64 }
fn ends(b: &Piece, i: usize) -> P2 { [b.0[i] - b.1[i] / 2.0, b.0[i] + b.1[i] / 2.0] }
fn thin(b: &Piece, i: usize) -> bool { b.3 && b.1[i] < 0.1 }

impl Large {
    /// `long`: how far it reaches to the front; `hall`: it has a row of windows
    pub(super) fn of(blocks: &[Piece], wheels: &[Wheel], hall: bool, long: f64) -> Large {
        let mut l = Large { gone: vec![], cab: None, cut: vec![], arches: vec![], screen: None, blocks: blocks.to_vec(), wheels: wheels.to_vec(), hall, long };
        let front = blocks.iter().enumerate().filter(|(_, b)| thin(b, 0) && b.0[0] > 0.0).max_by(|a, b| a.1.0[0].total_cmp(&b.1.0[0]));
        if let Some((i, s)) = front {
            let [y0, y1] = ends(s, 1);
            // the cab is the short painted block the windscreen is on
            let cab = blocks.iter().enumerate().find(|(_, b)| !hall && !b.3 && b.1[0] < 3.2 && b.1[1] > 1.2 && (ends(b, 0)[1] - s.0[0]).abs() < 0.12 && ends(b, 1)[0] < y0 && ends(b, 1)[1] > y1);
            if let Some((k, b)) = cab {
                let ([x0, x1], [_, t]) = (ends(b, 0), ends(b, 1));
                let foot = y0 - 0.07;
                let lean = ((t - foot) * 0.3).min(b.1[0] * 0.3);
                let roof = x1 - lean;
                let top = vec![[x0, t - 0.03], [x0 + 0.1, t], [roof - 0.2, t], [roof - 0.03, t - 0.05], [x1 - 0.02, foot], [x1, foot - 0.03]];
                let (a, c) = (top[4], top[3]);
                let d = (c[0] - a[0]).hypot(c[1] - a[1]);
                let up = [(c[0] - a[0]) / d, (c[1] - a[1]) / d];
                let from = 0.07 / up[1];
                let tall = (y1.min(t - 0.13) - y0) / up[1];
                l.screen = Some(Screen { at: [a[0] + up[0] * from + up[1] * 0.012, a[1] + up[1] * from - up[0] * 0.012, 0.0], up, tall, half: (s.1[2] / 2.0).min(b.1[2] / 2.0 - 0.2), tint_wide: s.1[2] });
                let sides: Vec<usize> = (0..blocks.len()).filter(|j| thin(&blocks[*j], 2) && blocks[*j].0[0] > x0 && blocks[*j].0[0] < x1).collect();
                l.cab = Some(Cab { body: *b, top, sides: sides.iter().map(|j| blocks[*j]).collect() });
                l.gone.extend([i, k]); l.gone.extend(sides);
            } else { l.screen = Some(Screen { at: [ends(s, 0)[1], y0, 0.0], up: [0.0, 1.0], tall: y1 - y0, half: s.1[2] / 2.0, tint_wide: 0.0 }) }
        }
        let paint = |b: &Piece| !b.3 && b.1[1] > 0.3 && b.1[0] > 0.6 && b.2.is_none_or(|c| c[0].max(c[1]).max(c[2]) >= 0.06);
        for (i, b) in blocks.iter().enumerate() {
            if l.gone.contains(&i) || !paint(b) { continue }
            let [x, y] = [ends(b, 0), ends(b, 1)];
            let on: Vec<Wheel> = wheels.iter().filter(|w| w.0[0] + w.1 > x[0] && w.0[0] - w.1 < x[1] && w.0[1] + w.1 > y[0] && b.1[2] / 2.0 > w.0[2].abs()).copied().collect();
            if !on.is_empty() && !hall { l.gone.push(i); l.cut.push((*b, on)); }
            // a skirt in pieces with the wheels between them
            if !hall { continue }
            let next = blocks.iter().filter(|c| paint(c) && (c.0[1] - b.0[1]).abs() < 0.02 && (c.1[2] - b.1[2]).abs() < 0.02 && ends(c, 0)[0] > x[1]).min_by(|a, c| a.0[0].total_cmp(&c.0[0]));
            let Some(gap) = next.map(|c| [x[1], ends(c, 0)[0]]) else { continue };
            if let Some(w) = wheels.iter().find(|w| w.0[0] - w.1 > gap[0] && w.0[0] + w.1 < gap[1]) { l.arches.push((gap, *b, *w)) }
        }
        l
    }
    pub(super) fn takes(&self, i: usize) -> bool { self.gone.contains(&i) }
    fn paint(o: &mut Shape, own: Option<[f32; 3]>, mark: u8) { (o.slot, o.finish, o.mark, o.tint) = (i8::from(own.is_none()), [90, 40, 0], mark, own.map_or([1.0; 3], |c| c.map(f64::from))) }
    fn trim(o: &mut Shape, tint: V) { (o.slot, o.finish, o.mark, o.tint) = (0, [200, 0, 0], TRIM, tint) }
    /// `fine`: with all that is seen from near by alone
    pub(super) fn draw(&self, o: &mut Shape, large: u8, fine: bool) {
        for (b, on) in &self.cut {
            let ([x0, x1], [lo, t]) = (ends(b, 0), ends(b, 1));
            Self::paint(o, b.2, large);
            shell(o, &[[x0, t], [x1, t]], lo, on, b.1[2] / 2.0, 0.035);
        }
        for ([x0, x1], b, w) in &self.arches {
            let [lo, t] = ends(b, 1);
            Self::paint(o, b.2, large);
            shell(o, &[[*x0, t], [*x1, t]], lo, &[*w], b.1[2] / 2.0, 0.0);
        }
        if let Some(c) = &self.cab {
            let (lo, half) = (ends(&c.body, 1)[0], c.body.1[2] / 2.0);
            let on: Vec<Wheel> = self.wheels.iter().filter(|w| w.3).copied().collect();
            Self::paint(o, c.body.2, PAINT);
            shell(o, &c.top, lo, &on, half, 0.1);
            (o.slot, o.mark, o.finish) = (0, CAB, [18, 51, 0]);
            if let Some(s) = &self.screen {
                let p = |z: f64, k: f64| [s.at[0] + s.up[0] * s.tall * k, s.at[1] + s.up[1] * s.tall * k, z];
                pane(o, [p(s.half, 0.0), p(-s.half, 0.0), p(-s.half, 1.0), p(s.half, 1.0)], [s.up[1], -s.up[0], 0.0], s.tint_wide);
            }
            for b in &c.sides {
                let ([x0, x1], [y0, y1], z) = (ends(b, 0), ends(b, 1), b.0[2].signum());
                let far = |y: f64| x1.min(self.lean(y) - 0.12);
                let p = |x: f64, y: f64| [x, y, z * (half + 0.012)];
                let q = [p(x0, y0), p(far(y0), y0), p(far(y1), y1), p(x0, y1)];
                pane(o, if z > 0.0 { q } else { [q[1], q[0], q[3], q[2]] }, [0.0, 0.0, z], x1 - x0);
            }
        }
        if fine { self.fittings(o) }
    }
    /// how far to the front a leaning cab is at a height
    fn lean(&self, y: f64) -> f64 { self.screen.as_ref().map_or(self.long, |s| s.at[0] + if y > s.at[1] { s.up[0] / s.up[1] * (y - s.at[1]) } else { 0.0 }) }
    fn fittings(&self, o: &mut Shape) {
        let half = self.blocks.iter().filter(|b| b.1[1] > 0.5).map(|b| b.1[2] / 2.0).fold(0.0, f64::max);
        Self::trim(o, DARK);
        // a lip round every arch, and behind every wheel a flap of rubber
        for (b, on) in &self.cut { if ends(b, 1)[0] < 0.7 { for w in on { lips(o, w, ends(b, 1)[0], b.1[2] / 2.0) } } }
        for (_, b, w) in &self.arches { for z in [-1.0, 1.0] { lips(o, &([w.0[0], w.0[1], z * w.0[2].abs()], w.1 * 0.96, w.2, w.3), ends(b, 1)[0], b.1[2] / 2.0) } }
        if let Some(c) = &self.cab { for w in self.wheels.iter().filter(|w| w.3) { lips(o, w, ends(&c.body, 1)[0], c.body.1[2] / 2.0) } }
        for w in &self.wheels { let (lo, hi) = (0.2, w.0[1] + w.1 * 0.55); about(o, [w.0[0] - w.1 * 1.24, (lo + hi) / 2.0, w.0[2]], [0.015, hi - lo, w.2 + 0.04]) }
        if let Some(s) = &self.screen {
            // two wipers at rest: an arm each, and its blade along the lower edge
            let p = |z: f64, k: f64| [s.at[0] + s.up[0] * k + s.up[1] * 0.03, s.at[1] + s.up[1] * k - s.up[0] * 0.03, z];
            for z in [-0.48, 0.48] { let (z, w) = (z * s.half, s.half * 0.42); rod(o, p(z + w, -0.05), p(z, 0.09), 0.009, 5); rod(o, p(z - w, 0.05), p(z + w * 0.9, 0.13), 0.011, 5) }
        }
        if self.hall { self.of_a_bus(o) } else { self.of_a_lorry(o, half) }
    }
    /// a line where two sheets meet, on a side of it
    fn seam(o: &mut Shape, a: P2, b: P2, z: f64) {
        let l = (b[0] - a[0]).hypot(b[1] - a[1]).max(1e-9); let (u, v) = (-(b[1] - a[1]) / l * 0.007, (b[0] - a[0]) / l * 0.007);
        let n = [0.0, 0.0, z.signum()]; let y = z + 0.004 * z.signum();
        face(o, &[([a[0] - u, a[1] - v, y], n), ([b[0] - u, b[1] - v, y], n), ([b[0] + u, b[1] + v, y], n), ([a[0] + u, a[1] + v, y], n)], n);
    }
    fn of_a_lorry(&self, o: &mut Shape, half: f64) {
        let axle = |steers: bool| self.wheels.iter().filter(|w| w.3 == steers).map(|w| (w.0[0], w.1)).max_by(|a, b| a.0.total_cmp(&b.0));
        if let (Some(c), Some(s)) = (&self.cab, &self.screen) {
            let ([_, x1], [lo, _], h) = (ends(&c.body, 0), ends(&c.body, 1), c.body.1[2] / 2.0);
            // a grille between the lamps and the windscreen
            let lamps = self.blocks.iter().filter(|b| b.1[0] < 0.12 && b.0[0] > x1 - 0.1 && b.1[1] < 0.5 && !b.3 && b.1[2] < 0.6).map(|b| ends(b, 1)[1]).fold(lo, f64::max);
            let (a, b) = (lamps + 0.07, s.at[1] - 0.15);
            if b - a > 0.15 {
                Self::trim(o, [0.006; 3]); about(o, [x1, (a + b) / 2.0, 0.0], [0.016, b - a, h * 1.3]);
                Self::trim(o, [0.3, 0.31, 0.32]);
                let n = ((b - a) / 0.075).floor().max(2.0);
                for k in 0..n as usize { about(o, [x1 + 0.014, a + (b - a) * (k as f64 + 0.5) / n, 0.0], [0.02, 0.026, h * 1.26]) }
            }
            // over the windscreen a visor, and on the roof the five lamps the law wants
            let t = [s.at[0] + s.up[0] * (s.tall + 0.03), s.at[1] + s.up[1] * (s.tall + 0.03)];
            Self::trim(o, DARK); about(o, [t[0] + 0.08, t[1] + 0.02, 0.0], [0.2, 0.025, s.half * 2.0]);
            Self::trim(o, [0.6, 0.2, 0.02]);
            let roof = c.top[2]; for k in [-0.8, -0.16, 0.0, 0.16, 0.8] { about(o, [roof[0] - 0.05, roof[1] + 0.02, k * h], [0.05, 0.05, 0.1]) }
            for b in &c.sides {
                // the door round its window, with a handle at its rear edge, and a step under it
                let z = b.0[2].signum() * h; let ([p0, p1], [y0, y1]) = (ends(b, 0), ends(b, 1));
                let (rear, foot, top) = (p0 - 0.09, lo + 0.05, y1 + 0.07);
                let front = |y: f64| (p1 + 0.08).min(self.lean(y) - 0.05);
                Self::trim(o, [0.004; 3]);
                for (a, b) in [([rear, foot], [rear, top]), ([rear, foot], [front(foot), foot]), ([front(foot), foot], [front(y0), y0]), ([front(y0), y0], [front(top), top]), ([rear, top], [front(top), top])] { Self::seam(o, a, b, z) }
                let out = z.signum();
                Self::trim(o, DARK);
                about(o, [rear + 0.16, y0 - 0.14, z + out * 0.03], [0.2, 0.035, 0.02]);
                for x in [rear + 0.08, rear + 0.24] { about(o, [x, y0 - 0.14, z + out * 0.015], [0.02, 0.03, 0.03]) }
                rod(o, [rear - 0.05, y0 - 0.1, z + out * 0.05], [rear - 0.05, y1, z + out * 0.05], 0.013, 6);
                let (x, w) = ((rear + p1) / 2.0, (p1 - rear) * 0.6);
                about(o, [x, lo - 0.21, z - out * 0.13], [w, 0.035, 0.24]);
                for e in [-0.5, 0.5] { about(o, [x + e * w, lo - 0.1, z - out * 0.13], [0.02, 0.24, 0.24]) }
            }
        }
        // the largest block behind the cab is what it carries things in
        let Some(b) = self.blocks.iter().filter(|b| !b.3 && b.1[0] > 3.0 && b.1[1] > 1.2).max_by(|a, b| (a.1[0] * a.1[1]).total_cmp(&(b.1[0] * b.1[1]))) else { return };
        let ([x0, x1], [lo, hi], h) = (ends(b, 0), ends(b, 1), b.1[2] / 2.0);
        // rails of aluminium along its edges, and beams across under its floor
        Self::trim(o, [0.3, 0.31, 0.32]);
        for z in [-1.0, 1.0] {
            about(o, [(x0 + x1) / 2.0, hi - 0.05, z * h], [x1 - x0, 0.1, 0.016]);
            for x in [x0 + 0.035, x1 - 0.035] { about(o, [x, (lo + hi) / 2.0, z * h], [0.07, hi - lo - 0.06, 0.016]) }
            for (a, b) in self.under(x0 + 0.05, x1 - 0.05) { about(o, [(a + b) / 2.0, lo + 0.05, z * h], [b - a, 0.12, 0.02]) }
        }
        Self::trim(o, [0.02; 3]);
        let mut x = x0 + 0.25;
        while x < x1 { if self.wheels.iter().all(|w| (w.0[0] - x).abs() > w.1 * 1.25) { about(o, [x, lo - 0.045, 0.0], [0.05, 0.085, h * 2.0 - 0.08]) } x += 0.45 }
        // doors at the back: two leaves, rods to lock them with, hinges
        Self::trim(o, [0.3, 0.31, 0.32]);
        about(o, [x0, lo + 0.06, 0.0], [0.03, 0.12, h * 2.0 - 0.04]); about(o, [x0, hi - 0.05, 0.0], [0.03, 0.1, h * 2.0 - 0.04]);
        for z in [-1.0, 1.0] {
            Self::trim(o, [0.3, 0.31, 0.32]); about(o, [x0, (lo + hi) / 2.0, z * (h - 0.03)], [0.03, hi - lo - 0.1, 0.05]);
            for k in [0.16, 0.62] { rod(o, [x0 - 0.03, lo + 0.1, z * h * k], [x0 - 0.03, hi - 0.08, z * h * k], 0.014, 6); for y in [0.12, 0.45, 0.8] { about(o, [x0 - 0.02, lo + (hi - lo) * y, z * h * k], [0.03, 0.05, 0.07]) } }
            rod(o, [x0 - 0.05, lo + 0.62, z * h * 0.16], [x0 - 0.05, lo + 0.62, z * h * 0.42], 0.013, 5);
            for k in 0..4 { about(o, [x0 - 0.008, lo + (hi - lo) * (0.14 + 0.24 * f64::from(k)), z * (h - 0.12)], [0.02, 0.06, 0.2]) }
            Self::trim(o, [0.004; 3]); about(o, [x0 - 0.004, (lo + hi) / 2.0, z * 0.008], [0.014, hi - lo - 0.2, 0.009]);
            // the hangers of the bar that keeps cars from going under it
            Self::trim(o, DARK); about(o, [x0 + 0.05, lo - 0.17, z * h * 0.45], [0.07, 0.36, 0.05]);
        }
        // red and white by turns, for headlamps
        for k in 0..12 { Self::trim(o, if k % 2 == 0 { [0.36, 0.02, 0.015] } else { [0.62; 3] }); about(o, [x0 - 0.014, lo + 0.06, (f64::from(k) - 5.5) * h / 6.2], [0.006, 0.05, h / 6.2]) }
        for z in [-1.0, 1.0] { for (a, b) in self.under(x0 + 0.05, x1 - 0.05) { let n = ((b - a) / 0.9) as usize; for k in 0..n { let x = a + (b - a) * (k as f64 + 0.5) / n as f64; for (e, c) in [(-0.075, [0.36, 0.02, 0.015]), (0.075, [0.62; 3])] { Self::trim(o, c); about(o, [x + e, lo + 0.05, z * (h + 0.011)], [0.15, 0.05, 0.004]) } } } }
        // between the axles: a tank on one side, on the other the batteries and two bottles of air; and the exhaust goes up behind the cab
        let (Some((rear, r)), Some((front, _))) = (axle(false), axle(true)) else { return };
        let (from, to) = (rear + r * 1.45, front - r * 1.75);
        if to - from < 0.9 { return }
        let (long, big, z) = ((to - from).min(1.25), (lo * 0.31).min(0.29), half - 0.36);
        let (a, y) = (to - long, lo - 0.1 - (lo * 0.31).min(0.29));
        (o.slot, o.finish, o.mark, o.tint) = (0, [120, 180, 0], RIM, [0.42, 0.43, 0.44]);
        rod(o, [a, y, -z], [to, y, -z], big, 18);
        for x in [0.3, 0.8] { rod(o, [a + long * x, y + 0.1, z + 0.12], [a + long * (x + 0.02), y + 0.1, z + 0.12], 0.1, 8) }
        Self::trim(o, DARK);
        for k in [0.2, 0.8] { rod(o, [a + long * k - 0.03, y, -z], [a + long * k + 0.03, y, -z], big + 0.012, 18); about(o, [a + long * k, y + big * 0.8, -z + 0.2], [0.06, big * 0.7, 0.4]) }
        rod(o, [to - 0.12, y + big * 0.6, -z - big * 0.6], [to - 0.12, y + big * 0.95, -z - big * 0.9], 0.05, 8);
        about(o, [a + 0.3, y + 0.03, z], [0.6, big * 1.7, 0.42]);
        Self::trim(o, [0.05; 3]); rod(o, [a + 0.75, y + 0.1, z], [to, y + 0.1, z], 0.13, 12);
        Self::trim(o, [0.03; 3]);
        // a bar along each side under the box
        for z in [-1.0, 1.0] { if a - from > 0.5 { about(o, [(from + a) / 2.0, y, z * (half - 0.12)], [a - from - 0.12, 0.09, 0.03]) } }
        if let Some(c) = &self.cab {
            let back = ends(&c.body, 0)[0];
            if back - x1 > 0.12 { (o.slot, o.finish, o.mark, o.tint) = (0, [120, 150, 0], RIM, [0.3; 3]); let (x, z) = ((back + x1) / 2.0, half - 0.28); rod(o, [x, lo, z], [x, hi - 0.3, z], 0.055, 10); rod(o, [x, hi - 0.3, z], [x - 0.12, hi - 0.16, z], 0.05, 10) }
        }
    }
    /// what of a stretch has no wheel under it
    fn under(&self, x0: f64, x1: f64) -> Vec<(f64, f64)> {
        let mut at: Vec<P2> = self.wheels.iter().filter(|w| w.0[2] > 0.0).map(|w| [w.0[0] - arch(w.1), w.0[0] + arch(w.1)]).filter(|w| w[1] > x0 && w[0] < x1).collect();
        at.sort_by(|a, b| a[0].total_cmp(&b[0]));
        let (mut out, mut x) = (vec![], x0);
        for [a, b] in at { if a > x + 0.05 { out.push((x, a)) } x = x.max(b) }
        if x1 > x + 0.05 { out.push((x, x1)) }
        out
    }
    fn of_a_bus(&self, o: &mut Shape) {
        let Some((_, skirt, _)) = self.arches.first() else { return };
        let ([lo, _], h) = (ends(skirt, 1), skirt.1[2] / 2.0);
        // doors before the front axle, at the side where the kerb is: two leaves of glass between the last window and the front
        let side: Vec<&Piece> = self.blocks.iter().filter(|b| thin(b, 2) && b.0[2] > 0.0).collect();
        let (a, top) = (side.iter().map(|b| ends(b, 0)[1]).fold(0.0, f64::max) + 0.08, side.iter().map(|b| ends(b, 1)[1]).fold(0.0, f64::max) + 0.07);
        let b = self.long - 0.2;
        if b - a > 0.5 && !side.is_empty() {
            Self::trim(o, DARK); about(o, [(a + b) / 2.0, (lo + 0.05 + top) / 2.0, h - 0.045], [b - a, top - lo - 0.05, 0.11]);
            (o.slot, o.mark, o.finish) = (0, HALL, [18, 51, 0]);
            let m = (a + b) / 2.0; let z = h + 0.014;
            for (p, q) in [(a + 0.03, m - 0.006), (m + 0.006, b - 0.03)] { pane(o, [[p, lo + 0.1, z], [q, lo + 0.1, z], [q, top - 0.04, z], [p, top - 0.04, z]], [0.0, 0.0, 1.0], q - p) }
        }
        // louvres before the engine, and on the roof what keeps it cool inside
        Self::trim(o, [0.006; 3]); about(o, [-self.long + 0.03, lo + 0.17, 0.0], [0.05, 0.28, h * 1.2]);
        Self::trim(o, [0.035; 3]); for k in 0..6 { about(o, [-self.long + 0.006, lo + 0.06 + 0.045 * f64::from(k), 0.0], [0.02, 0.018, h * 1.18]) }
        let roof = self.blocks.iter().map(|b| ends(b, 1)[1]).fold(0.0, f64::max);
        Self::trim(o, [0.42; 3]); about(o, [-self.long * 0.45, roof + 0.03, 0.0], [2.4, 0.1, h * 1.25]); about(o, [self.long * 0.4, roof + 0.02, 0.0], [0.7, 0.06, 0.7]);
        // lids along the skirt
        Self::trim(o, [0.004; 3]);
        for z in [-h, h] { for (b, c) in [(0.18, 0.42), (0.58, 0.82)] { let (x0, w) = (ends(skirt, 0)[0], skirt.1[0]); let (p, q, u, v) = (x0 + w * b, x0 + w * c, lo + 0.1, lo + skirt.1[1] - 0.1); for (a, e) in [([p, u], [q, u]), ([q, u], [q, v]), ([q, v], [p, v]), ([p, v], [p, u])] { Self::seam(o, a, e, z) } } }
    }
}

/// the wheels of a lorry have holes, and every body has a finite, whole shape
#[test]
fn a_lorry_has_arches_and_a_leaning_cab() {
    let mut s = piedmont_render::Shapes::default();
    let blocks: Vec<Piece> = vec![([-1.15, 2.13, 0.0], [6.7, 2.54, 2.5], None, false), ([3.45, 1.62, 0.0], [2.05, 2.0, 2.3], Some([0.1, 0.2, 0.4]), false), ([4.47, 2.02, 0.0], [0.05, 0.8, 2.0], Some([0.01; 3]), true)];
    let wheels: Vec<Wheel> = vec![([2.4, 0.52, 1.02], 0.52, 0.3, true), ([-2.4, 0.52, 0.96], 0.52, 0.5, false)];
    let l = Large::of(&blocks, &wheels, false, 4.5);
    assert!(l.cab.is_some() && l.cut.len() == 1 && l.lean(2.4) < l.lean(1.6) - 0.15);
    let mut o = Shape::new(&mut s);
    l.draw(&mut o, 21, true);
    wheel(&mut o, [0.0; 3], 1.0, (0.52, 0.5, false), 24, true);
    drop(o);
    assert!(s.corners.iter().all(|p| p.at.iter().all(|v| v.is_finite() && v.abs() < 4.8)));
    // nothing of the cab or the box is where a wheel is
    let big = 0.52 * 1.1;
    let body = |m: u8| m == 21 || m == PAINT;
    assert!(s.corners.iter().filter(|p| body(p.finish[3])).all(|p| wheels.iter().all(|w| (f64::from(p.at[0]) - w.0[0]).hypot(f64::from(p.at[1]) - w.0[1]) > big)));
}
