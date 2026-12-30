//! The inside of a car, a van and a pickup: what the body leaves round whoever sits in it, and what is fitted there. Every measure
//! follows from the room (`engine::seat`) and from where the eyes are, so a low car's dash is low and a van's is high.
use super::{dials::{dial, Dial, Look}, fit::{knob, lever, mirror, pedals, seat, vent, wheel}, kit::*};
use crate::figures::{loft::{body, Part}, models::SPECS};
use piedmont_engine::{car::V, seat::{Room, Shell}};

/// what a car's inside is asked for with: the numbers its dials go to, m/s and 1/min, km/h or miles, and its paint
#[derive(Clone, Copy, Debug)]
pub struct Told { pub top: f64, pub redline: f64, pub metric: bool, pub paint: V, /** the dials alone */ pub bare: bool }
/// which of its parts are what
#[derive(Clone, Debug)]
pub struct Moving { /** where the wheel is, and how it leans */ pub wheel: Option<usize>, pub speed: Dial, pub revs: Dial, /** of fuel and of warmth: the game knows neither, and they stand still */ pub idle: [(Dial, f64); 2], pub wipers: Vec<usize> }

/// Where things are, from the eyes and the room.
pub struct Plan { pub eye: V, /** how far ahead the dash ends toward the driver, and how high it is there */ pub lip: f64, pub top: f64, /** the wheel's middle, its lean and how large it is */ pub hub: V, pub lean: f64, pub r: f64, pub cluster: V }
impl Plan {
    pub fn of(r: &Room, eye: V) -> Plan {
        let loft = matches!(r.shell, Shell::Loft(_));
        let lip = (eye[0] + 0.66).min(r.cowl[0] - 0.13);
        // (a dash that lies too low to be seen is raised before who drives a lorry)
        let top = (r.cowl[1] - 0.012).max(eye[1] - if loft { 0.40 } else { 0.36 }).min(eye[1] - 0.2);
        let (lean, size): (f64, f64) = match r.shell { Shell::Loft(4) => (0.62, 0.195), Shell::Loft(_) => (0.42, 0.184), Shell::Cab => (0.72, 0.222), Shell::Hall => (0.95, 0.232) };
        let cluster = [lip - 0.012, top - 0.012, eye[2]];
        // in a car the dials are read under the wheel's upper edge: a look over their tops goes by just beneath it
        let look = (eye[1] - cluster[1] - 0.074) / (cluster[0] - eye[0]);
        let low = if loft { (eye[1] - look * (lip - 0.17 + size * lean.sin() - eye[0]) - size * lean.cos() + 0.018).clamp(eye[1] - 0.42, eye[1] - 0.26) } else { (eye[1] - 0.345).min(top - 0.085) };
        Plan { eye, lip, top, hub: [lip - 0.17, low, eye[2]], lean, r: size, cluster }
    }
}
/// The dials in their hood. A car's are two large ones and two small ones between them.
pub fn cluster(k: &mut Kit, p: &Plan, t: &Told) -> (Dial, Dial, [(Dial, f64); 2]) {
    let look = ((p.eye[1] - p.cluster[1]) / (p.cluster[0] - p.eye[0])).atan();
    let f = Flat::back(p.cluster, look * 0.8);
    let e = |a: f64| { let (s, c) = a.sin_cos(); let q = |v: f64, n: f64| v.signum() * v.abs().powf(n); [0.178 * q(c, 0.5), 0.062 * q(s, 0.6) - 0.002] };
    let rim = |x: f64, k_: f64| (0..=48).map(|i| { let q = e(i as f64 / 48.0 * std::f64::consts::TAU); let o = f.on([q[0] * k_, q[1] * k_]); add(o, if x < 0.0 { by(f.n, -x) } else { [x, 0.0, 0.0] }) }).collect::<Vec<V>>();
    k.fill(&FACE.of([0.010, 0.0105, 0.012]), &f, &(0..48).map(|i| e(i as f64 / 48.0 * std::f64::consts::TAU)).collect::<Vec<_>>());
    // a hood that comes out over it, thick at its edge
    let c = p.cluster;
    k.sheet(&HARD, &[rim(0.0, 1.0), rim(-0.022, 1.02), rim(-0.05, 1.05)], None);
    k.sheet(&SOFT, &[rim(-0.05, 1.05), rim(-0.057, 1.09), rim(-0.054, 1.13), rim(-0.03, 1.17), rim(0.03, 1.2), rim(0.10, 1.1)], Some(c));
    let per = if t.metric { 3.6 } else { 2.236_94 };
    let most = t.top * per * 1.08;
    let step = if most > 190.0 { 40.0 } else if most > 90.0 { 20.0 } else { 10.0 };
    let hi = (most / step).ceil() * step;
    let speed = dial(k, &f.moved([0.088, 0.0]).over(0.001), &Look { r: 0.0545, range: [0.0, hi], step, parts: 4, name: if t.metric { "KM/H" } else { "MPH" }, digits: 0.155, ..Look::default() });
    let last = (t.redline / 1000.0 + 0.6).ceil() * 1000.0;
    let revs = dial(k, &f.moved([-0.088, 0.0]).over(0.001), &Look { r: 0.0545, range: [0.0, last], step: if last > 5000.0 { 1000.0 } else { 500.0 }, parts: if last > 5000.0 { 4 } else { 2 }, shown: if last > 5000.0 { 1000.0 } else { 100.0 }, red: Some(t.redline), name: if last > 5000.0 { "X1000" } else { "X100" }, digits: 0.18, ..Look::default() });
    let small = |k: &mut Kit, y: f64, name: &'static str, at: f64| {
        let f = f.moved([0.0, y]).over(0.001);
        let d = dial(k, &f, &Look { r: 0.0225, range: [0.0, 1.0], sweep: [-1.2, 1.2], step: 1.0, parts: 4, digits: 0.0, ..Look::default() });
        k.write(&MARK, &f.over(0.001), [0.0, -0.013], 0.0065, name);
        (d, at)
    };
    let idle = [small(k, 0.026, "FUEL", 0.72), small(k, -0.026, "TEMP", 0.5)];
    for (x, d) in [(0.088, 0.0545), (-0.088, 0.0545), (0.0, 0.0)] { if d > 0.0 { let g = f.moved([x, 0.0]).over(0.002); let ring: Vec<V> = (0..48).map(|i| { let (s, c) = (i as f64 / 48.0 * std::f64::consts::TAU).sin_cos(); g.on([c * d * 1.03, s * d * 1.03]) }).collect(); k.tube(&SATIN, &ring, &|_| 0.0017, 6, true) } }
    // the glass over them, that mirrors a little
    let row = |s: f64| (0..=12).map(|i| { let a = std::f64::consts::PI * i as f64 / 12.0; let q = e(a); f.over(0.018).on([q[0], q[1] * s]) }).collect::<Vec<V>>();
    k.pane([0.6, 0.7, 0.8], 0.025, 1, &[row(1.0), row(-1.0)]);
    (speed, revs, idle)
}
/// how much narrower the room is where the windscreen's foot goes round to the sides
fn narrow(r: &Room, x: f64) -> f64 { if matches!(r.shell, Shell::Loft(_)) { 1.0 - 0.20 * smooth(r.cowl[0] - 0.24, r.cowl[0] + 0.02, x) } else { 1.0 } }
/// The dash from door to door, as a line that is drawn along it: its pad, its face, and what goes down to the feet.
pub fn dash(k: &mut Kit, r: &Room, p: &Plan, trim: &Stuff, wide: f64) {
    let (e, base) = (p.eye, (r.cowl[1] - 0.012).min(p.top));
    let n = 72;
    let line = |i: usize| -> Vec<V> {
        let u = 2.0 * i as f64 / n as f64 - 1.0; let z = u * wide;
        let near = (-((z - e[2]) / 0.25).powi(4)).exp();
        // (it gives way to who sits beside, and comes forward again to the doors)
        let xl = (p.lip + 0.05 * (1.0 - near) - 0.03 * smooth(0.75, 1.0, u.abs())).min(r.cowl[0] - 0.09);
        let top = lerp(base, p.top, near) - 0.012 * u * u; let c = r.cowl;
        let dx = c[0] - xl;
        let q = [
            [c[0] + 0.012, c[1] - 0.05], [c[0] - dx * 0.12, c[1] - 0.028], [c[0] - dx * 0.30, lerp(c[1] - 0.02, top, 0.7)], [c[0] - dx * 0.62, top + 0.006], [xl + 0.03, top + 0.004], [xl + 0.008, top - 0.004], [xl, top - 0.018], [xl + 0.006, top - 0.034],
            [xl + 0.022, top - 0.05], [xl + 0.030, top - 0.075], [xl + 0.030, top - 0.115], [xl + 0.022, top - 0.135],
            [xl + 0.012, top - 0.142], [xl + 0.008, top - 0.150], [xl + 0.008, top - 0.168], [xl + 0.012, top - 0.176],
            [xl + 0.010, top - 0.184], [xl + 0.006, top - 0.215], [xl + 0.018, top - 0.27], [xl + 0.055, top - 0.345], [xl + 0.12, top - 0.41], [xl + 0.20, (top - 0.44).max(r.floor + 0.1)],
        ];
        q.iter().map(|q| [q[0], q[1], z * narrow(r, q[0])]).collect()
    };
    let all: Vec<Vec<V>> = (0..=n).map(line).collect();
    let part = |a: usize, b: usize| all.iter().map(|l| l[a..=b].to_vec()).collect::<Vec<_>>();
    k.sheet(&SOFT, &part(0, 8), None);
    k.sheet(&HARD.of([0.030, 0.031, 0.034]), &part(8, 11), None);
    k.sheet(trim, &part(11, 15), None);
    k.sheet(&SOFT.of([0.026, 0.027, 0.029]), &part(15, 21), None);
    // (a fine seam where the pad was sewn)
    let seam: Vec<V> = all.iter().map(|l| add(l[7], [-0.0012, 0.0, 0.0])).collect();
    k.tube(&HARD.of([0.075, 0.076, 0.08]), &seam, &|_| 0.0011, 4, false);
    k.boxes.push([[p.lip + 0.04, r.floor, -wide], [r.cowl[0] - 0.04, base - 0.05, wide]]);
}
/// what stands in the middle of a dash and between the seats
fn middle(k: &mut Kit, r: &Room, p: &Plan, cushion: f64) {
    let x = p.lip + 0.05;
    let y = p.top.min(r.cowl[1]);
    let lean = 0.22;
    // a screen that is off: what would be on it is on the map
    let q = tilt(-lean);
    let at = [x - 0.02, y - 0.015, 0.03];
    k.pad(&HARD, at, [0.006, 0.0735, 0.1235], 0.006, q);
    k.pad(&SHINY.rough(0.3), add(at, piedmont_engine::car::turn(q, [-0.003, 0.0, 0.0])), [0.0055, 0.072, 0.122], 0.005, q);
    let f = |dy: f64, z: f64, out: f64| Flat::back([x + 0.028 - out, y + dy, z], 0.12);
    for z in [-0.045, 0.105] { vent(k, &f(-0.117, z, 0.004), 0.058, 0.021) }
    let low = Flat::back([x + 0.004, y - 0.232, 0.03], 0.16);
    for z in [-0.075, 0.0, 0.075] { knob(k, &low.moved([z, 0.0]), if z == 0.0 { 0.017 } else { 0.021 }, &SHINY) }
    for i in 0..6 { k.pad(&HARD.of([0.045, 0.046, 0.05]), low.moved([-0.0625 + 0.025 * f64::from(i), -0.042]).over(0.002).at, [0.004, 0.006, 0.0105], 0.002, tilt(-0.16)) }
    // the tunnel between the seats
    let (x0, x1) = (p.eye[0] - 0.42, p.lip + 0.13);
    let top = |x: f64| lerp(cushion + 0.13, (y - 0.33).max(cushion + 0.14), smooth(p.eye[0] + 0.15, x1, x));
    let rows: Vec<Vec<V>> = (0..=20).map(|i| { let x = lerp(x0, x1, i as f64 / 20.0); let h = top(x); [[r.floor, 0.105], [h - 0.05, 0.102], [h - 0.015, 0.098], [h, 0.085], [h - 0.004, 0.07], [h - 0.010, 0.0]].iter().map(|q| [x, q[0], q[1]]).chain([[h - 0.004, -0.07], [h, -0.085], [h - 0.015, -0.098], [h - 0.05, -0.102], [r.floor, -0.105]].iter().map(|q| [x, q[0], q[1]])).collect() }).collect();
    k.sheet(&HARD, &rows, Some([(x0 + x1) / 2.0, r.floor, 0.0]));
    k.boxes.push([[x0, r.floor, -0.10], [x1, cushion + 0.10, 0.10]]);
    let g = p.eye[0] + 0.30;
    k.pad(&SHINY, [g, top(g) - 0.006, 0.0], [0.115, 0.006, 0.066], 0.005, tilt((top(g + 0.1) - top(g - 0.1)).atan2(0.2)));
    lever(k, [g + 0.02, top(g + 0.02), 0.0], 0.11);
    for z in [-0.032, 0.036] { let x = g - 0.17; k.lathe(&SATIN, [x, top(x) - 0.006, z], [0.0, 1.0, 0.0], &[[0.036, 0.0], [0.036, 0.004], [0.032, 0.004], [0.031, -0.03], [0.0, -0.03]], 24) }
    k.pad(&LEATHER, [p.eye[0] - 0.2, cushion + 0.165, 0.0], [0.17, 0.035, 0.088], 0.03, STILL);
}
/// The doors and what goes on behind them, from the belt down. `belt`: how high that is at a place along the car
fn sides(k: &mut Kit, r: &Room, p: &Plan, belt: &dyn Fn(f64) -> f64, pillar: f64, cloth: &Stuff, trim: &Stuff) {
    let (x0, x1) = (r.back + 0.12, r.cowl[0] + 0.005);
    let end = |x: f64| narrow(r, x) * (1.0 - 0.2 * (1.0 - smooth(r.back, r.back + 0.24, x)));
    for s in [-1.0, 1.0] {
        let n = 54;
        let all: Vec<Vec<V>> = (0..=n).map(|i| {
            let x = lerp(x0, x1, i as f64 / n as f64); let (b, w) = (belt(x), r.half[0]);
            let arm = smooth(pillar + 0.12, pillar + 0.2, x) * (1.0 - smooth(p.lip - 0.16, p.lip - 0.02, x));
            let q = [[b + 0.024, w + 0.045], [b + 0.022, w - 0.012], [b + 0.012, w - 0.030], [b - 0.012, w - 0.040], [b - 0.05, w - 0.040], [b - 0.075, w - 0.032], [b - 0.085, w - 0.024], [b - 0.17, w - 0.018], [b - 0.205, w - 0.022 - 0.012 * arm], [b - 0.218, w - 0.028 - 0.055 * arm], [b - 0.232, w - 0.032 - 0.066 * arm], [b - 0.268, w - 0.032 - 0.060 * arm], [b - 0.30, w - 0.026 - 0.02 * arm], [(b - 0.42).max(r.floor + 0.12), w - 0.02], [r.floor + 0.06, w - 0.022], [r.floor, w - 0.05]];
            q.iter().map(|q| [x, q[0].max(r.floor), s * q[1] * end(x)]).collect()
        }).collect();
        let part = |a: usize, b: usize| all.iter().map(|l| l[a..=b].to_vec()).collect::<Vec<_>>();
        k.sheet(&SOFT, &part(0, 6), None);
        k.sheet(cloth, &part(6, 8), None);
        k.sheet(&LEATHER, &part(8, 12), None);
        k.sheet(&HARD, &part(12, 15), None);
        let line: Vec<V> = all.iter().filter(|l| l[6][0] > pillar + 0.05 && l[6][0] < p.lip + 0.05).map(|l| add(l[6], [0.0, 0.003, -s * 0.001])).collect();
        if line.len() > 1 { k.tube(trim, &line, &|_| 0.0045, 6, false) }
        // a handle in its cup, the switches of the windows, and what sound comes out of
        let w = s * r.half[0]; let at = |x: f64, y: f64, d: f64| [x, belt(x) + y, w - s * d];
        let x = p.lip - 0.26;
        k.pad(&RUBBER, at(x, -0.128, 0.022), [0.055, 0.022, 0.004], 0.004, STILL);
        k.pad(&CHROME, at(x + 0.008, -0.126, 0.034), [0.040, 0.0085, 0.0055], 0.005, yaw(-s * 0.1));
        for i in 0..if s < 0.0 { 3 } else { 1 } { k.pad(&SHINY, at(p.lip - 0.24 - 0.04 * f64::from(i), -0.216, 0.062), [0.013, 0.006, 0.010], 0.004, tilt(0.1)) }
        let low = [p.lip - 0.08, (belt(p.lip) - 0.44).max(r.floor + 0.12), w - s * 0.021];
        k.lathe(&HARD.of([0.012; 3]), low, [0.0, 0.0, -s], &[[0.078, 0.0], [0.076, 0.004], [0.070, 0.005], [0.066, 0.002], [0.0, 0.004]], 28);
    }
}

pub fn car(r: &Room, eye: V, t: &Told) -> (Kit, Moving) {
    let mut kit = Kit::new(eye); let k = &mut kit;
    let p = Plan::of(r, eye);
    if t.bare { let (speed, revs, idle) = cluster(k, &p, t); return (kit, Moving { wheel: None, speed, revs, idle, wipers: vec![] }) }
    let Shell::Loft(kind) = r.shell else { return super::cab::cab(kit, r, &p, t) };
    let (spec, s) = (SPECS[kind], r.scale);
    // (one row of seats before a wall, or two)
    let (short, van) = (matches!(kind, 3 | 4), kind == 4);
    let trim = if kind == 0 { SATIN.of([0.10, 0.105, 0.11]).rough(0.3) } else if van || short { HARD.of([0.055, 0.057, 0.06]) } else { SATIN };
    let cloth = if van || short { CLOTH } else if kind == 1 { LEATHER.of([0.075, 0.066, 0.056]) } else { LEATHER };
    let belt = |x: f64| { let x = x / s[0]; let (a, b) = (spec.cabin[0], spec.cabin[1] * 0.6); let k = ((a - x) / (a - b)).clamp(0.0, 1.0); (lerp(spec.belt[1], spec.belt[2], k) + 0.012) * s[1] };
    let pillar = spec.pillar * s[0];
    shell(k, r, kind, t);
    dash(k, r, &p, &trim, r.half[0] - 0.012);
    let hip = [eye[0] - 0.10, (eye[1] - 0.70).max(r.floor + 0.18), eye[2]];
    middle(k, r, &p, hip[1]);
    let (speed, revs, idle) = cluster(k, &p, t);
    sides(k, r, &p, &belt, pillar, &if van { HARD.of([0.05, 0.052, 0.056]) } else { cloth }, &trim);
    // vents at both ends of the dash, and a line where the lid of the glove box is
    for u in [-1.0, 1.0] { let f = Flat::back([p.lip + 0.045 - if u < 0.0 { 0.032 } else { 0.0 }, p.top.min(r.cowl[1] - 0.012) - 0.096, u * (r.half[0] - 0.105)], 0.12); vent(k, &f, 0.05, 0.021) }
    let lid = Flat::back([p.lip + 0.055, p.top.min(r.cowl[1]) - 0.268, -eye[2]], -0.18);
    for (a, b) in [([-0.17, 0.045], [0.17, 0.045]), ([-0.17, -0.06], [-0.17, 0.045]), ([0.17, -0.06], [0.17, 0.045])] { k.stroke(&RUBBER, &lid, a, b, 0.003) }
    k.pad(&SATIN, lid.moved([0.0, 0.028]).over(0.003).at, [0.004, 0.007, 0.028], 0.003, STILL);
    // the column with its two stalks, and the wheel on it
    let q = tilt(-p.lean);
    let on = |x: f64, y: f64, z: f64| add(p.hub, piedmont_engine::car::turn(q, [x, y, z]));
    k.pad(&HARD, on(0.13, -0.012, 0.0), [0.10, 0.042, 0.05], 0.03, q);
    for s in [-1.0, 1.0] { k.tube(&HARD, &[on(0.075, 0.004, s * 0.03), on(0.068, 0.010, s * 0.09), on(0.055, 0.018, s * 0.152)], &|t| 0.0055 + 0.002 * t, 8, false); k.pad(&SHINY, on(0.054, 0.019, s * 0.158), [0.008, 0.009, 0.014], 0.007, q) }
    let turns = k.moves(p.hub, q, |k| wheel(k, p.r, false));
    pedals(k, [p.lip + 0.12, r.floor, eye[2]], if kind == 0 { 3 } else { 2 });
    // seats
    let wide = (r.half[0] - 0.44).clamp(0.22, 0.27);
    for z in [eye[2], -eye[2]] { seat(k, [hip[0], hip[1], z], wide, 0.36, &cloth, false); k.boxes.push([[hip[0] - 0.2, r.floor, z - wide], [hip[0] + 0.4, hip[1] - 0.05, z + wide]]); k.boxes.push([[hip[0] - 0.42, hip[1], z - wide], [hip[0] - 0.2, hip[1] + 0.55, z + wide]]) }
    let floor = |k: &mut Kit, x0: f64| k.sheet(&CARPET, &[vec![[x0, r.floor, -r.half[0]], [x0, r.floor, r.half[0]]], vec![[p.lip + 0.05, r.floor, -r.half[0]], [p.lip + 0.05, r.floor, r.half[0]]], vec![[p.lip + 0.36, r.floor + 0.28, -r.half[0]], [p.lip + 0.36, r.floor + 0.28, r.half[0]]]], None);
    if short {
        let x = (hip[0] - 0.56).max(r.back + 0.02);
        floor(k, x);
        let (w, y1) = (r.half[0] + 0.01, if van { r.roof } else { belt(x) });
        k.plate(&if van { HARD.of([0.16, 0.165, 0.17]) } else { SOFT }, &[[x, r.floor, -w], [x, r.floor, w], [x, y1, w * if van { 0.9 } else { 1.0 }], [x, y1, -w * if van { 0.9 } else { 1.0 }]]);
    } else {
        floor(k, r.back + 0.5);
        let b = [(hip[0] - 0.86).max(r.back + 0.62), hip[1] + 0.02, 0.0];
        seat(k, b, r.half[0] * 1.22, 0.42, &cloth, true);
        for z in [eye[2], -eye[2]] { k.pad(&cloth, [b[0] - 0.42, b[1] + 0.66, z], [0.04, 0.07, 0.12], 0.035, tilt(0.4)) }
        let (y, x) = (b[1] + 0.56, b[0] - 0.40);
        k.sheet(&CLOTH.of([0.03, 0.031, 0.033]), &[vec![[x, y, -r.half[0]], [x, y, r.half[0]]], vec![[r.back + 0.02, belt(r.back) + 0.02, -r.half[0] * 0.82], [r.back + 0.02, belt(r.back) + 0.02, r.half[0] * 0.82]]], None);
    }
    // over the windscreen: a mirror, two visors, a lamp to read by
    let h = r.header;
    let up = if van { None } else { Some([h[0] + 0.015, h[1] - 0.052, 0.0]) };
    if let Some(m) = up { k.rod(&HARD, add(m, [0.02, 0.02, 0.0]), [h[0] + 0.045, h[1] + 0.012, 0.0], 0.008); mirror(k, m, [0.031, 0.118], [(eye[2] / (m[0] - eye[0]).max(0.1)).atan() * 0.5, 0.06], &SHINY) }
    for z in [-1.0, 1.0] { k.pad(&LINING, [h[0] - 0.115, h[1] - 0.004, z * r.screen[1] * 0.56], [0.085, 0.008, r.screen[1] * 0.36], 0.007, tilt(-0.10)) }
    k.pad(&HARD.of([0.12, 0.12, 0.115]), [h[0] - 0.13, r.roof - 0.012, 0.0], [0.07, 0.016, 0.07], 0.012, STILL);
    for z in [-0.03, 0.03] { k.lathe(&LINING.of([0.55; 3]), [h[0] - 0.13, r.roof - 0.028, z], [0.0, -1.0, 0.0], &[[0.02, 0.0], [0.018, 0.003], [0.0, 0.004]], 16) }
    let wipers = wipers(k, r);
    (kit, Moving { wheel: Some(turns), speed, revs, idle, wipers })
}
/// rad: how far a wiper goes, from where it lies (`wiped` of cabin.wgsl)
pub const SWEEP: f64 = 1.85;
/// Two arms before the windscreen, each a part that turns about its foot; `at`: how it stands at an angle is `wiper` of mod.rs
pub fn wipers(k: &mut Kit, r: &Room) -> Vec<usize> {
    let up = unit([r.header[0] - r.cowl[0], r.header[1] - r.cowl[1], 0.0]);
    k.lean = [[0.0, 0.0, 1.0], up];
    let out = [up[1], -up[0], 0.0];
    let tall = (r.header[0] - r.cowl[0]).hypot(r.header[1] - r.cowl[1]);
    let long = (r.screen[0] * 0.80).min(tall * 0.92);
    [0.06, 0.70].iter().map(|z| {
        let at = add([r.cowl[0], r.cowl[1], z * r.screen[0]], add(by(out, 0.018), by(up, -0.02)));
        k.wipers.push((at, long));
        k.moves(at, piedmont_engine::arms::basis([0.0, 0.0, -1.0], up, cross([0.0, 0.0, -1.0], up)), |k| {
            k.pad(&RUBBER, [0.0; 3], [0.018, 0.018, 0.012], 0.008, STILL);
            k.tube(&RUBBER, &[[0.0, 0.0, 0.0], [long * 0.55, 0.0, 0.004]], &|t| 0.006 - 0.002 * t, 6, false);
            k.pad(&RUBBER, [long * 0.58, 0.0, -0.004], [long * 0.42, 0.006, 0.006], 0.004, STILL);
        })
    }).collect()
}
/// What the body itself is from within: its pillars, its roof, and what of it one sees through its panes.
fn shell(k: &mut Kit, r: &Room, kind: usize, t: &Told) {
    let (spec, s) = (SPECS[kind], r.scale);
    let b = body(spec, 1.0);
    let at: Vec<V> = b.at.iter().map(|p| [p[0] * s[0], p[1] * s[1], p[2] * s[2]]).collect();
    let n: Vec<V> = b.n.iter().map(|n| unit([n[0] / s[0], n[1] / s[1], n[2] / s[2]])).collect();
    let mid_of = |f: &[usize; 3]| [0, 1, 2].map(|i| (b.at[f[0]][i] + b.at[f[1]][i] + b.at[f[2]][i]) / 3.0);
    // (what is over the belt, within the glasshouse, and is no egg of a mirror)
    let line = |x: f64| { let t = ((spec.cabin[0] - x) / (spec.cabin[0] - spec.cabin[1] * 0.6)).clamp(0.0, 1.0); lerp(spec.belt[1], spec.belt[2], t) };
    let house = |m: &V| m[1] > line(m[0]) + 0.02 + 0.03 * (1.0 - (m[2].abs() / spec.wide).powi(2)) && m[0] < spec.cabin[0] + 0.05 && m[0] > spec.cabin[1] - 0.05 && m[2].abs() < spec.waist + 0.05;
    let egg = |m: &V| m[2].abs() > (spec.wide - 0.12).max(spec.waist) && m[1] > line(m[0]) + 0.01 && m[0] < spec.cabin[0] - 0.3;
    let (mut within, mut without, mut dark) = (vec![], vec![], vec![]);
    let mut edges = std::collections::BTreeSet::new();
    for (part, f) in &b.faces {
        let m = mid_of(f);
        if house(&m) && !egg(&m) {
            if *part == Part::Glass { continue }
            within.push(*f);
            for i in 0..3 { let (a, c) = (f[i], f[(i + 1) % 3]); if !edges.remove(&(c, a)) { edges.insert((a, c)); } }
        } else if m[1] > line(m[0]) - 0.22 || m[0] > spec.cabin[0] - 0.05 && m[1] > spec.belt[0] * 0.7 { if *part == Part::Paint { without.push(*f) } else if *part != Part::Glass { dark.push(*f) } }
    }
    const THICK: f64 = 0.016;
    let inner: Vec<V> = at.iter().zip(&n).map(|(p, n)| sub(*p, by(*n, THICK))).collect();
    let back: Vec<V> = n.iter().map(|n| by(*n, -1.0)).collect();
    let post = if kind >= 3 { HARD.of([0.09, 0.092, 0.095]) } else { LINING };
    k.faces(&|_| post, &inner, &back, &within);
    // between the skin and what lines it: a dark rubber round every pane
    for (a, c) in &edges { k.sheet(&RUBBER, &[vec![at[*a], at[*c]], vec![inner[*a], inner[*c]]], None) }
    // The body goes on under the glass, where the room is: there it ends, and at the glass's foot it goes down behind the dash.
    let room = |p: &V| p[0] < spec.cabin[0] - 0.03 && p[0] > spec.cabin[1] + 0.03 && p[2].abs() < (spec.waist - 0.03) * (1.0 - 0.2 * smooth(spec.cabin[0] - 0.24, spec.cabin[0] + 0.02, p[0]));
    let in_it: Vec<bool> = b.at.iter().map(room).collect();
    for l in [&mut without, &mut dark] { l.retain(|f| { let m = mid_of(f); let beside = m[0] < spec.cabin[0] - 0.01 && m[1] < line(m[0]) + 0.02 && f.iter().any(|i| in_it[*i]); !beside && !f.iter().all(|i| in_it[*i]) }) }
    let at_all = at.clone();
    let at: Vec<V> = at.iter().zip(&in_it).map(|(p, i)| if *i { add(*p, [0.0, -0.09, 0.0]) } else { *p }).collect();
    let paint = Stuff { tint: t.paint, rough: 0.32, metal: 0.3, glow: 0.0, kind: 10 };
    k.faces(&|_| paint, &at, &n, &without);
    k.faces(&|_| Stuff { kind: 11, ..HARD.of([0.012, 0.012, 0.013]) }, &at, &n, &dark);
    // glass in the mirrors outside, turned to who drives
    for z in [-1.0, 1.0] {
        let c = [(spec.cabin[0] - 0.42 - 0.071) * s[0], (line(spec.cabin[0]) + 0.1) * s[1], z * (spec.wide + 0.02) * s[2]];
        let away = sub(c, k.eye);
        mirror(k, c, [0.050, 0.088], [-(away[2] / away[0].abs().max(0.2)).atan() * 0.5, 0.05], &Stuff { kind: 11, ..HARD });
    }
    // the panes: what light comes in by, and what is seen through
    let (c, h, w, g) = (r.cowl, r.header, r.screen, r.half);
    let quad = |a: V, b: V, c: V, d: V| [a, b, c, d];
    k.panes.push((quad([c[0], c[1], -w[0]], [c[0], c[1], w[0]], [h[0], h[1], w[1]], [h[0], h[1], -w[1]]), 0.82));
    let ([x0, x1], [y0, y1]) = (r.side[0], r.side[1]);
    let (rear, blind) = ([r.back + 0.18, (spec.roof[1] - 0.05) * s[0]], spec.blind);
    for z in [-1.0, 1.0] {
        k.panes.push((quad([x0, y0, z * g[0]], [x1, y0, z * g[0]], [(h[0] - 0.05).min(x1), y1, z * g[1]], [x0, y1, z * g[1]]), 0.82));
        if !blind { k.panes.push((quad([rear[0], y0 + 0.03, z * g[0]], [x0 - 0.1 * s[0], y0 + 0.03, z * g[0]], [x0 - 0.1 * s[0], y1, z * g[1]], [rear[1], y1, z * g[1]]), 0.6)) }
    }
    if !blind { k.panes.push((quad([r.back + 0.02, y0 + 0.05, -g[0] * 0.75], [r.back + 0.02, y0 + 0.05, g[0] * 0.75], [rear[1] - 0.06, y1, g[1] * 0.8], [rear[1] - 0.06, y1, -g[1] * 0.8]), 0.5)) }
    // (a pane is drawn where the body has one)
    let mut own: std::collections::BTreeMap<bool, Vec<[usize; 3]>> = Default::default();
    for (part, f) in &b.faces { if *part == Part::Glass { own.entry(n[f[0]][0] > 0.25 && mid_of(f)[0] > spec.pillar).or_default().push(*f) } }
    for (front, f) in own { k.through([0.5, 0.62, 0.66], if front { 0.02 } else { 0.05 }, if front { 0 } else { 2 }, &at_all, &n, &f) }
}
