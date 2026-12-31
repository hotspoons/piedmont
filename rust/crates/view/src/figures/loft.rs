//! A car's body from a page of numbers (`world/carloft.ts`): the plan outline, a rounded rectangle, swept up through a
//! profile, so that flanks, bumpers and corners are one skin; the arches lift its lower edge, and the glass is a second
//! sweep that leans in. Lamps, grille and seams are patches of the same skin. Nose at +x, up +y, right +z, wheels on 0.
use piedmont_core::Long;

type V = [f64; 3];
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Part { Paint, Glass, Trim, Head, Tail, Plate }
/// half its length and width; the wheels' places and radius; the sill; the belt line at the nose, the cowl, the rear deck and the tail; where the glasshouse meets the body and
/// where its roof runs, front and rear; how high that is; its half width at the belt and the roof; the middle pillar, and the shut lines
pub struct Spec { pub long: f64, pub wide: f64, pub axles: [f64; 2], pub wheel: f64, pub sill: f64, pub belt: [f64; 4], pub cabin: [f64; 2], pub roof: [f64; 2], pub top: f64, pub waist: f64, pub crown: f64, pub pillar: f64, pub seams: &'static [f64], /** a dark cover over the bed behind the cab */ pub cover: bool, /** no windows behind the middle pillar */ pub blind: bool }
pub const COUPE: Spec = Spec { long: 2.22, wide: 0.95, axles: [1.4, -1.4], wheel: 0.34, sill: 0.2, belt: [0.68, 0.88, 0.95, 0.9], cabin: [0.98, -1.75], roof: [0.18, -0.72], top: 1.3, waist: 0.8, crown: 0.58, pillar: -0.62, seams: &[0.86, -0.6], cover: false, blind: false };
pub const SEDAN: Spec = Spec { long: 2.38, wide: 0.92, axles: [1.42, -1.38], wheel: 0.34, sill: 0.22, belt: [0.72, 0.95, 1.0, 0.98], cabin: [1.02, -1.62], roof: [0.2, -0.98], top: 1.47, waist: 0.79, crown: 0.6, pillar: -0.32, seams: &[0.92, -0.3, -1.12], cover: false, blind: false };
pub const SUV: Spec = Spec { long: 2.34, wide: 0.96, axles: [1.4, -1.38], wheel: 0.38, sill: 0.3, belt: [0.92, 1.1, 1.14, 1.14], cabin: [1.12, -2.2], roof: [0.36, -1.88], top: 1.72, waist: 0.84, crown: 0.68, pillar: -0.26, seams: &[0.95, -0.26, -1.2], cover: false, blind: false };
pub const PICKUP: Spec = Spec { long: 2.95, wide: 1.015, axles: [2.0, -1.65], wheel: 0.38, sill: 0.42, belt: [1.08, 1.2, 1.24, 1.24], cabin: [1.2, -0.95], roof: [0.45, -0.75], top: 1.95, waist: 0.88, crown: 0.72, pillar: 0.0, seams: &[1.05, 0.0, -0.98], cover: true, blind: false };
pub const VAN: Spec = Spec { long: 2.75, wide: 0.98, axles: [1.75, -1.55], wheel: 0.36, sill: 0.32, belt: [0.95, 1.25, 1.3, 1.3], cabin: [1.95, -2.66], roof: [1.1, -2.6], top: 2.45, waist: 0.92, crown: 0.8, pillar: 0.35, seams: &[1.35, 0.35, -0.9], cover: false, blind: true };

#[derive(Default)]
pub struct Loft { pub at: Vec<V>, pub n: Vec<V>, pub faces: Vec<(Part, [usize; 3])> }
fn lerp(a: f64, b: f64, t: f64) -> f64 { a + (b - a) * t }
fn smooth(a: f64, b: f64, x: f64) -> f64 { let t = ((x - a) / (b - a)).clamp(0.0, 1.0); t * t * (3.0 - 2.0 * t) }
/// a curve through knots, eased between them
fn curve(k: &[(f64, f64)], x: f64) -> f64 {
    if x <= k[0].0 { return k[0].1 }
    for w in k.windows(2) { let ((x0, y0), (x1, y1)) = (w[0], w[1]); if x <= x1 { return lerp(y0, y1, smooth(x0, x1, x) * 0.5 + 0.5 * ((x - x0) / (x1 - x0))) } }
    k[k.len() - 1].1
}
#[derive(Clone, Copy)]
struct Station { x: f64, z: f64, nx: f64 }
/// the outline from the middle of the nose by the right flank to the tail and back; `xs`: more places on the flanks, where an edge has to be sharp
fn outline(front: f64, rear: f64, half: f64, rf: f64, rr: f64, step: f64, xs: &[f64]) -> Vec<Station> {
    let mut right: Vec<Station> = vec![];
    let few = step > 0.5;
    let cross = |out: &mut Vec<Station>, x: f64, w: f64, s: f64| { let n = (w / (step * 1.6)).round().max(if few { 1.0 } else { 2.0 }); for i in 0..n as usize { let d = w * i as f64 / n; out.push(Station { x, z: if s > 0.0 { d } else { w - d }, nx: s }) } };
    let arc = |out: &mut Vec<Station>, cx: f64, r: f64, a0: f64, a1: f64| { let n = (r * 1.57 / step).round().max(if few { 2.0 } else { 4.0 }); for i in 0..n as usize { let a = lerp(a0, a1, i as f64 / n); out.push(Station { x: cx + a.cos() * r, z: half - r + a.sin() * r, nx: a.cos() }) } };
    use std::f64::consts::{FRAC_PI_2, PI};
    cross(&mut right, front, half - rf, 1.0);
    arc(&mut right, front - rf, rf, 0.0, FRAC_PI_2);
    let n = ((front - rf - rear - rr) / step).round().max(4.0);
    let mut flank: Vec<f64> = (0..=n as usize).map(|i| lerp(front - rf, rear + rr, i as f64 / n)).chain(xs.iter().copied().filter(|x| *x < front - rf - 0.02 && *x > rear + rr + 0.02)).collect();
    flank.sort_by(|a, b| b.total_cmp(a));
    for i in 0..flank.len() - 1 { if i == 0 || flank[i - 1] - flank[i] > 1e-4 { right.push(Station { x: flank[i], z: half, nx: 0.0 }) } }
    arc(&mut right, rear + rr, rr, FRAC_PI_2, PI);
    cross(&mut right, rear, half - rr, -1.0);
    right.push(Station { x: rear, z: 0.0, nx: -1.0 });
    let left: Vec<Station> = right[1..right.len() - 1].iter().rev().map(|s| Station { z: -s.z, ..*s }).collect();
    right.extend(left);
    right
}
/// `detail`: 1 is the car one drives, 0.35 one at the kerb, 0.05 one across the car park
pub fn body(s: &Spec, detail: f64) -> Loft {
    let mut o = Loft::default();
    let step = 0.05 / detail.clamp(0.04, 1.0);
    let (fine, far, speck) = (detail > 0.6, detail < 0.3, detail < 0.1);
    fn quad(o: &mut Loft, p: Part, a: usize, b: usize, c: usize, d: usize) { o.faces.push((p, [a, b, c])); o.faces.push((p, [a, c, d])) }
    let knots = [(-s.long, s.belt[3]), (-s.long + 0.35, s.belt[3] + 0.02), (s.cabin[1] * 0.6, s.belt[2]), (s.cabin[0], s.belt[1]), (s.long - 0.55, lerp(s.belt[0], s.belt[1], 0.45)), (s.long, s.belt[0])];
    let belt = |x: f64| curve(&knots, x);
    let hole = s.wheel + 0.065;
    let arch = |x: f64| s.axles.iter().map(|a| hole * hole - (x - a).powi(2)).filter(|d| *d > 0.0).fold(0f64, |y, d| y.max(s.wheel + d.sqrt()));
    let flare = |x: f64| s.axles.iter().map(|a| (-((x - a) / 0.42).powi(2)).exp()).fold(0f64, f64::max);

    // the skin. How far up from the lower edge to the belt; the share of the half width there, and of the length
    let profile: &[(f64, f64, f64)] = if fine { &[(0.0, 0.955, 0.962), (0.05, 0.985, 0.985), (0.18, 0.994, 1.0), (0.34, 0.986, 0.999), (0.362, 0.982, 0.992), (0.376, 0.981, 0.978), (0.4, 0.982, 0.982), (0.55, 0.988, 0.985), (0.7, 0.997, 0.98), (0.775, 1.003, 0.976), (0.8, 0.991, 0.97), (0.9, 0.974, 0.955), (0.975, 0.945, 0.925), (1.0, 0.915, 0.9)] }
        else if speck { &[(0.0, 0.97, 0.975), (0.6, 0.99, 0.99), (1.0, 0.915, 0.9)] }
        else if far { &[(0.0, 0.97, 0.975), (0.45, 0.99, 0.99), (0.86, 0.985, 0.965), (1.0, 0.915, 0.9)] }
        else { &[(0.0, 0.96, 0.965), (0.18, 0.993, 1.0), (0.5, 0.985, 0.985), (0.8, 0.995, 0.97), (0.94, 0.965, 0.945), (1.0, 0.915, 0.9)] };
    let seam = 0.005;
    let mut xs: Vec<f64> = if fine { s.seams.iter().flat_map(|x| [x - seam, x + seam]).collect() } else { vec![] };
    let round: &[f64] = if fine { &[-1.0, -0.97, -0.88, -0.7, -0.5, -0.25, 0.0, 0.25, 0.5, 0.7, 0.88, 0.97, 1.0] } else if speck { &[-1.0, 0.0, 1.0] } else if far { &[-1.0, -0.6, 0.6, 1.0] } else { &[-1.0, -0.8, -0.4, 0.0, 0.4, 0.8, 1.0] };
    // where the bumpers end on the flanks
    let bumpers = [s.long - 0.47, 0.39 - s.long];
    if fine { xs.extend(bumpers.iter().flat_map(|x| [x - seam, x + seam])) }
    for a in s.axles { xs.extend(round.iter().map(|k| a + hole * k)) }
    let ring = outline(s.long, -s.long, s.wide, 0.42, 0.34, step, &xs);
    let n = ring.len();
    let flank = |p: &Station| (p.z.abs() - s.wide).abs() < 0.2 && p.nx.abs() < 0.5;
    for &(v, w, l) in profile { for p in &ring {
        let lower = (s.sill + if p.x.abs() > s.long - 0.5 { 0.05 } else { 0.0 }).max(if flank(p) { arch(p.x) } else { 0.0 });
        let bulge = 1.0 + 0.018 * flare(p.x) * (std::f64::consts::PI * (v * 1.05).clamp(0.0, 1.0)).sin();
        // (only the ends lean in, or the arches would leave their wheels; and an arch has a lip that stands out)
        let x = p.x - p.x.signum() * s.long * (1.0 - l) * smooth(s.long - 0.75, s.long - 0.3, p.x.abs());
        let lip = if flank(p) { s.axles.iter().map(|a| 1.0 - smooth(hole, hole + 0.12, (p.x - a).abs())).fold(0.0, f64::max) * (1.0 - smooth(0.05, 0.4, v)) } else { 0.0 };
        o.at.push([x, lerp(lower, belt(p.x), v), p.z * lerp(w * bulge, 1.012, lip)]);
    } }
    let at = |j: usize, i: usize| j * n + i % n;
    for j in 0..profile.len() - 1 {
        let v = (profile[j].0 + profile[j + 1].0) / 2.0;
        for i in 0..n {
            let (a, b) = (ring[i], ring[(i + 1) % n]);
            let (x, z, nx) = ((a.x + b.x) / 2.0, (a.z + b.z).abs() / 2.0, (a.nx + b.nx) / 2.0);
            let y = lerp(s.sill, belt(x), v);
            let (l, w) = (s.long, s.wide);
            let mut p = Part::Paint;
            if fine && (a.x - b.x).abs() < seam * 2.2 && nx == 0.0 && v < 0.97 && s.seams.iter().any(|q| (q - x).abs() < seam * 1.5) { p = Part::Trim }
            if v < 0.05 && flank(&a) { p = Part::Trim }
            if fine && v < 0.37 && nx == 0.0 && (a.x - b.x).abs() < seam * 2.2 && bumpers.iter().any(|q| (q - x).abs() < seam * 1.5) { p = Part::Trim }
            if fine && v > 0.363 && v < 0.375 && (x > bumpers[0] || x < bumpers[1]) { p = Part::Trim }
            // the nose: a lower intake, a slim grille, lamps that wrap the corner
            if nx > 0.5 && (v > 0.06 && v < 0.33 && z < w * 0.62 || v > 0.56 && v < 0.8 && z < w * 0.3) { p = Part::Trim }
            if nx > 0.12 && v > 0.69 && v < 0.9 && z > w * 0.5 && x > l - 0.4 { p = Part::Head }
            // a dark panel round the plate, and a lamp at either corner
            if nx < -0.5 && v > 0.56 && v < 0.84 && z < w * 0.36 { p = Part::Trim }
            if nx < -0.12 && v > 0.69 && v < 0.88 && z > w * 0.4 && x < -l + 0.3 { p = Part::Tail }
            if nx < -0.5 && v > 0.56 && v < 0.82 && z < w * 0.27 && y > 0.3 { p = Part::Plate }
            if nx < -0.5 && v < 0.2 && z < w * 0.72 { p = Part::Trim }
            quad(&mut o, p, at(j, i), at(j + 1, i), at(j + 1, i + 1), at(j, i + 1));
        }
    }
    // bonnet, boot and floor: the rims drawn in to the middle
    let lid = |o: &mut Loft, rim: usize, height: &dyn Fn(f64, f64) -> f64, part: Part, up: bool| {
        let rows: &[f64] = if fine { &[1.0, 0.93, 0.8, 0.6, 0.35, 0.12, 0.0] } else if speck { &[1.0, 0.0] } else if far { &[1.0, 0.6, 0.0] } else { &[1.0, 0.75, 0.4, 0.0] };
        let first = o.at.len();
        for r in &rows[1..] { for i in 0..n { let p = o.at[rim + i]; o.at.push([p[0], height(p[0], *r) + if up { p[1] } else { 0.0 }, p[2] * r]) } }
        let id = |r: usize, i: usize| if r == 0 { rim + i % n } else { first + (r - 1) * n + i % n };
        for r in 0..rows.len() - 1 { for i in 0..n { let [a, b, c, d] = [id(r, i), id(r + 1, i), id(r + 1, i + 1), id(r, i + 1)]; let x = (o.at[a][0] + o.at[d][0]) / 2.0; let part = if up && s.cover && (r > 0 || !fine) && x < s.cabin[1] - 0.03 && x > -s.long * 0.9 + 0.06 { Part::Trim } else { part }; if up { quad(o, part, a, b, c, d) } else { quad(o, part, a, d, c, b) } } }
    };
    lid(&mut o, at(profile.len() - 1, 0), &|x, t| 0.045 * (1.0 - t * t) + 0.014 * (-((t - 0.62) / 0.1).powi(2)).exp() * smooth(s.cabin[0] - 0.1, s.cabin[0] + 0.3, x), Part::Paint, true);
    if !speck {
        // the floor hangs level between the sills, so that an arch is a hole with a dark inside
        let rim = o.at.len();
        for k in [0.985, 0.62] { for i in 0..n { let p = o.at[i]; o.at.push([p[0] * 0.99, p[1], p[2] * k]) } }
        for i in 0..n { quad(&mut o, Part::Trim, rim + i, rim + (i + 1) % n, rim + n + (i + 1) % n, rim + n + i) }
        let mid = o.at.len();
        for i in 0..n { let p = o.at[i]; o.at.push([p[0] * 0.99, s.sill, p[2] * 0.62]) }
        for i in 0..n { quad(&mut o, Part::Trim, rim + n + i, rim + n + (i + 1) % n, mid + (i + 1) % n, mid + i) }
        lid(&mut o, mid, &|_, _| s.sill, Part::Trim, false);
    }
    // the glasshouse: its pillars are the corners of the plan, and a band either side of the middle one
    {
        let ([cf, cr], [rf, rr]) = (s.cabin, s.roof);
        let base = outline(cf, cr, s.waist, 0.2, 0.2, step, &[s.pillar - 0.045, s.pillar + 0.045]);
        let m = base.len();
        let rows: &[f64] = if fine { &[0.0, 0.06, 0.3, 0.6, 0.86, 0.95, 1.0] } else if speck { &[0.0, 0.88, 1.0] } else if far { &[0.0, 0.5, 0.92, 1.0] } else { &[0.0, 0.08, 0.5, 0.9, 1.0] };
        let first = o.at.len();
        for &v in rows { for p in &base {
            let (xt, zt) = (lerp(rr, rf, (p.x - cr) / (cf - cr)), p.z / s.waist * s.crown);
            let bow = (std::f64::consts::PI * v).sin() * 0.035;
            let y0 = belt(p.x) - 0.03 + 0.045 * (1.0 - (p.z.abs() / s.wide).min(1.0).powi(2));
            // the roof's edge turns over: the last rows run in, not up
            let (h, edge) = ((v * std::f64::consts::FRAC_PI_2).sin().powf(0.92), smooth(0.86, 1.0, v));
            let side = if p.z == 0.0 { 0.0 } else { p.z.signum() };
            o.at.push([lerp(p.x, xt, v * 0.94 + 0.06 * edge) + p.nx * bow, lerp(y0, s.top - 0.035, h), lerp(p.z, zt, v * 0.92 + 0.08 * edge) + side * bow * (1.0 - p.nx.abs())]);
        } }
        let g = |j: usize, i: usize| first + j * m + i % m;
        for j in 0..rows.len() - 1 { for i in 0..m {
            let (a, b) = (base[i], base[(i + 1) % m]);
            let (x, nx, v) = ((a.x + b.x) / 2.0, (a.nx + b.nx) / 2.0, (rows[j] + rows[j + 1]) / 2.0);
            let mut p = if nx.abs() > 0.1 && nx.abs() < 0.86 { Part::Paint } else { Part::Glass };
            if nx == 0.0 && (x - s.pillar).abs() < 0.046 { p = Part::Trim }
            if s.blind && x < s.pillar - 0.046 { p = Part::Paint }
            if v > 0.88 { p = Part::Paint }
            if v < 0.07 { p = Part::Trim }
            quad(&mut o, p, g(j, i), g(j + 1, i), g(j + 1, i + 1), g(j, i + 1));
        } }
        let rim = first + (rows.len() - 1) * m;
        let lids: &[f64] = if fine { &[1.0, 0.85, 0.55, 0.25, 0.0] } else if far { &[1.0, 0.0] } else { &[1.0, 0.5, 0.0] };
        let start = o.at.len();
        for r in &lids[1..] { for i in 0..m { let p = o.at[rim + i]; o.at.push([lerp((rf + rr) / 2.0, p[0], 1.0 - (1.0 - r) * 0.12), p[1] + 0.035 * (1.0 - r * r), p[2] * r]) } }
        let id = |r: usize, i: usize| if r == 0 { rim + i % m } else { start + (r - 1) * m + i % m };
        for r in 0..lids.len() - 1 { for i in 0..m { quad(&mut o, Part::Paint, id(r, i), id(r + 1, i), id(r + 1, i + 1), id(r, i + 1)) } }
    }
    // mirrors: eggs, squared off
    if !far { for side in [-1.0, 1.0] {
        let (c, r, a, b) = ([s.cabin[0] - 0.42, belt(s.cabin[0]) + 0.1, side * (s.wide + 0.02)], [0.07, 0.065, 0.11], if fine { 8 } else { 4 }, if fine { 12 } else { 6 });
        let first = o.at.len();
        let sq = |t: f64| if t == 0.0 { 0.0 } else { t.signum() * t.abs().powf(0.6) };
        for j in 0..=a { for i in 0..b { let (p, q) = (j as f64 / a as f64 * std::f64::consts::PI, i as f64 / b as f64 * std::f64::consts::TAU); o.at.push([c[0] + sq(p.sin() * q.cos()) * r[0], c[1] + sq(p.cos()) * r[1], c[2] + sq(p.sin() * q.sin()) * r[2]]) } }
        let id = |j: usize, i: usize| first + j * b + i % b;
        for j in 0..a { for i in 0..b { quad(&mut o, Part::Paint, id(j, i), id(j, i + 1), id(j + 1, i + 1), id(j + 1, i)) } }
    } }
    // a handle before the end of every door
    if fine { for x in &s.seams[1..] { for side in [-1.0, 1.0] {
        let (c, r) = ([x + 0.14, lerp(s.sill, belt(x + 0.14), 0.84), side * s.wide * 0.992], [0.085, 0.013, 0.022]);
        let first = o.at.len();
        for (i, j) in [(-1.0, -1.0), (1.0, -1.0), (1.0, 1.0), (-1.0, 1.0)] { for (k, out) in [(1.0, 0.0), (0.86, 1.0)] { o.at.push([c[0] + i * r[0] * k, c[1] + j * r[1] * k, c[2] + side * r[2] * out]) } }
        let id = |i: usize, k: usize| first + (i % 4) * 2 + k;
        for i in 0..4 { let q = [id(i, 0), id(i + 1, 0), id(i + 1, 1), id(i, 1)]; if side > 0.0 { quad(&mut o, Part::Paint, q[0], q[1], q[2], q[3]) } else { quad(&mut o, Part::Paint, q[3], q[2], q[1], q[0]) } }
        let q = [id(0, 1), id(1, 1), id(2, 1), id(3, 1)];
        if side > 0.0 { quad(&mut o, Part::Paint, q[0], q[1], q[2], q[3]) } else { quad(&mut o, Part::Paint, q[3], q[2], q[1], q[0]) }
    } } }
    // smooth over the whole skin, whatever part a face belongs to
    o.n = vec![[0.0; 3]; o.at.len()];
    for (_, f) in &o.faces {
        let [a, b, c] = f.map(|i| o.at[i]);
        let (e, g) = ([0, 1, 2].map(|i| b[i] - a[i]), [0, 1, 2].map(|i| c[i] - a[i]));
        let n = [e[1] * g[2] - e[2] * g[1], e[2] * g[0] - e[0] * g[2], e[0] * g[1] - e[1] * g[0]];
        for v in f { for i in 0..3 { o.n[*v][i] += n[i] } }
    }
    for (n, p) in o.n.iter_mut().zip(&o.at) {
        // (the two halves meet in corners of their own, each of which knows one side)
        if p[2].abs() < 1e-4 { n[2] = 0.0 }
        let l = n.iter().map(|v| v * v).sum::<f64>().sqrt().max(1e-12);
        *n = n.map(|v| v / l);
    }
    if fine { proud(&mut o) }
    o
}
/// The cover of a lamp stands a finger's width out of the skin, with a dark joint round it.
fn proud(o: &mut Loft) {
    use std::collections::{BTreeMap, BTreeSet};
    const OUT: f64 = 0.009;
    let mut own: BTreeMap<usize, usize> = BTreeMap::new();
    let mut edges: BTreeSet<(usize, usize)> = BTreeSet::new();
    for k in 0..o.faces.len() {
        let (part, f) = o.faces[k];
        if !matches!(part, Part::Head | Part::Tail) { continue }
        for i in 0..3 { let (a, b) = (f[i], f[(i + 1) % 3]); if !edges.remove(&(b, a)) { edges.insert((a, b)); } }
        let mut mine = f;
        for v in &mut mine { *v = *own.entry(*v).or_insert_with_key(|v| { let (p, n) = (o.at[*v], o.n[*v]); o.at.push([0, 1, 2].map(|i| p[i] + n[i] * OUT)); o.n.push(n); o.at.len() - 1 }) }
        o.faces[k].1 = mine;
    }
    // (what is left of the edges has a lamp on one side only)
    for (a, b) in edges { let (c, d) = (own[&a], own[&b]); o.faces.push((Part::Trim, [a, b, d])); o.faces.push((Part::Trim, [a, d, c])) }
}

/// Tyre and alloy, the axle along z, a face at either end: corners with their way and colour, light, and faces.
pub fn wheel(r: f64, width: f64, detail: f64) -> (Vec<(V, V, V)>, Vec<u32>) {
    use std::f64::consts::TAU;
    const RUBBER: V = [0.012, 0.012, 0.013];
    const ALLOY: V = [0.42, 0.43, 0.45];
    const DARK: V = [0.02, 0.02, 0.022];
    let (mut out, mut idx): (Vec<(V, V, V)>, Vec<u32>) = (vec![], vec![]);
    let n = if detail > 0.6 { 40 } else if detail < 0.1 { 6 } else if detail < 0.3 { 10 } else { 16 };
    let h = width / 2.0;
    // the section, from the middle of one face over the tread to the other
    let half: Vec<(f64, f64, V)> = if detail < 0.1 { vec![(0.02, 0.8, ALLOY), (0.66, 1.0, ALLOY), (1.0, 0.8, RUBBER)] }
        else if detail < 0.3 { vec![(0.02, 0.7, DARK), (0.3, 0.75, ALLOY), (0.68, 0.85, ALLOY), (0.7, 1.0, RUBBER), (1.0, 0.8, RUBBER)] }
        else { vec![(0.10, 0.62, DARK), (0.62, 0.45, DARK), (0.64, 0.8, ALLOY), (0.69, 0.9, ALLOY), (0.71, 0.86, RUBBER), (0.85, 1.0, RUBBER), (0.96, 0.92, RUBBER), (1.0, 0.7, RUBBER)] };
    let ring: Vec<(f64, f64, V)> = half.iter().map(|q| (q.0 * r, q.1 * h, q.2)).chain(half.iter().rev().map(|q| (q.0 * r, -q.1 * h, q.2))).collect();
    for j in 0..ring.len() - 1 {
        let ((r0, z0, c0), (r1, z1, c1)) = (ring[j], ring[j + 1]);
        let c = if j == half.len() - 1 { RUBBER } else if j < half.len() { c0 } else { c1 };
        let l = (r1 - r0).long(z1 - z0).max(1e-9);
        let (nr, nz) = (-(z1 - z0) / l, (r1 - r0) / l);
        let f = out.len() as u32;
        for i in 0..=n { let (y, x) = (f64::from(i) / f64::from(n) * TAU).sin_cos(); let w = [x * nr, y * nr, nz]; out.push(([x * r0, y * r0, z0], w, c)); out.push(([x * r1, y * r1, z1], w, c)) }
        for i in 0..n { let k = f + i * 2; idx.extend([k, k + 1, k + 3, k, k + 3, k + 2]) }
    }
    if detail < 0.3 { return (out, idx) }
    // five pairs of spokes and a hub, on both faces
    let mut quad = |p: [V; 4], c: V| {
        let (e, g) = ([0, 1, 2].map(|k| p[1][k] - p[0][k]), [0, 1, 2].map(|k| p[2][k] - p[0][k]));
        let m = [e[1] * g[2] - e[2] * g[1], e[2] * g[0] - e[0] * g[2], e[0] * g[1] - e[1] * g[0]];
        let l = m.iter().map(|v| v * v).sum::<f64>().sqrt().max(1e-12);
        let f = out.len() as u32;
        out.extend(p.map(|q| (q, m.map(|v| v / l), c)));
        idx.extend([f, f + 1, f + 2, f, f + 2, f + 3]);
    };
    for face in [1.0, -1.0] {
        for k in 0..5 { for o in [-0.17, 0.17] {
            let (cy, cx) = (f64::from(k) / 5.0 * TAU + o).sin_cos();
            let at = |d: f64, w: f64, z: f64| [cx * d - cy * w, cy * d + cx * w, z * face];
            let (i0, i1, w0, w1, z0, z1) = (r * 0.12, r * 0.655, r * 0.075, r * 0.05, h * 0.72, h * 0.84);
            let turn = |mut p: [V; 4], keep: bool| { if !keep { p.reverse() } p };
            quad(turn([at(i0, -w0, z0), at(i1, -w1, z1), at(i1, w1, z1), at(i0, w0, z0)], face > 0.0), ALLOY);
            for s in [-1.0, 1.0] { quad(turn([at(i0, s * w0, z0), at(i1, s * w1, z1), at(i1, s * w1, z1 - h * 0.4), at(i0, s * w0, z0 - h * 0.3)], s * face > 0.0), ALLOY.map(|q| q * 0.6)) }
        } }
        quad([[-0.12, -0.12, 0.8], [0.12, -0.12, 0.8], [0.12, 0.12, 0.8], [-0.12, 0.12, 0.8]].map(|p| [p[0] * r * face, p[1] * r, h * p[2] * face]), ALLOY);
    }
    (out, idx)
}
#[test]
fn a_car_is_closed_and_the_same_on_both_sides() {
    for (s, d, n) in [(&COUPE, 1.0, 6000), (&SEDAN, 0.35, 900), (&SUV, 0.05, 100), (&PICKUP, 0.65, 2500), (&VAN, 0.35, 900)] {
        let b = body(s, d);
        let (lo, hi) = b.at.iter().fold(([9.0f64; 3], [-9.0f64; 3]), |(a, c), p| ([0, 1, 2].map(|i| a[i].min(p[i])), [0, 1, 2].map(|i| c[i].max(p[i]))));
        assert!((lo[2] + hi[2]).abs() < 1e-9 && (hi[1] - s.top).abs() < 0.03 && b.faces.len() > n, "{lo:?} {hi:?} {}", b.faces.len());
        assert!(b.n.iter().all(|n| n.iter().all(|v| v.is_finite())));
    }
}
