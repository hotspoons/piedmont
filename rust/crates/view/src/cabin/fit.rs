//! What is fitted into a car, a lorry or a bus, whichever it is: a wheel, a seat, a vent, a knob, a pedal, a mirror.
use super::kit::*;
use piedmont_engine::car::{turn, V};
use std::f64::consts::TAU;

/// a steering wheel about its middle, its axle along x away from who holds it; `large`: a lorry's, which is thin, wide and nearly flat
pub fn wheel(k: &mut Kit, r: f64, large: bool) {
    let ring = |a: f64, r: f64, x: f64| [x, r * a.cos(), r * a.sin()];
    let way: Vec<V> = (0..56).map(|i| ring(i as f64 / 56.0 * TAU, r, 0.0)).collect();
    // (thicker where the thumbs lie)
    let thick = if large { 0.0145 } else { 0.0150 };
    k.tube(&LEATHER, &way, &|t| { let a = (t * TAU + 0.0).rem_euclid(TAU); let near = |b: f64| (-((a - b).abs().min(TAU - (a - b).abs()) / 0.22).powi(2)).exp(); thick * (1.0 + if large { 0.0 } else { 0.14 * (near(1.05) + near(TAU - 1.05)) }) }, 12, true);
    let hub = if large { [0.03, 0.075, 0.095] } else { [0.026, 0.052, 0.072] };
    k.pad(&SOFT, [0.022, 0.0, 0.0], hub, 0.022, STILL);
    k.lathe(&SATIN, [0.022 - hub[0], 0.004, 0.0], [-1.0, 0.0, 0.0], &[[0.013, -0.004], [0.013, 0.0012], [0.010, 0.002], [0.0, 0.002]], 24);
    // spokes: to either side, and one or two down
    let ways: &[f64] = if large { &[1.35, -1.35, 2.55, -2.55] } else { &[1.62, -1.62, 3.14159] };
    for (i, a) in ways.iter().enumerate() {
        let wide = if i > 1 { 0.017 } else { 0.021 };
        let rows: Vec<Vec<V>> = (0..=6).map(|j| {
            let t = j as f64 / 6.0; let d = lerp(hub[2] * 0.75, r - 0.008, t); let x = lerp(0.014, 0.0, t * t); let w = wide * (1.0 + 0.55 * (2.0 * t - 1.0).powi(2));
            let (s, c) = a.sin_cos();
            (0..=8).map(|q| { let b = f64::from(q) / 8.0 * TAU; let (u, v) = (b.cos() * w, b.sin() * 0.0075); [x + v, d * c - u * s, d * s + u * c] }).collect()
        }).collect();
        let m = ring(*a, (r + hub[2]) / 2.0, 0.004);
        k.sheet(if i > 1 { &SATIN } else { &HARD }, &rows, Some(m));
        if i < 2 && !large { for n in 0..3 { let q = ring(*a - 0.03, lerp(hub[2] + 0.018, r - 0.045, f64::from(n) / 2.0), -0.001); k.pad(&SHINY, q, [0.0045, 0.0085, 0.0095], 0.003, STILL) } }
    }
}
/// `hip`: where somebody sits; `lean`: of its back; `plain`: a bench in a lorry or a bus, with less to hold one
pub fn seat(k: &mut Kit, hip: V, wide: f64, lean: f64, cloth: &Stuff, plain: bool) {
    let (q, up) = (tilt(lean), turn(tilt(lean), [0.0, 1.0, 0.0]));
    let at = |x: f64, y: f64, z: f64, q| add(hip, turn(q, [x, y, z]));
    let low = tilt(0.13);
    k.pad(cloth, at(0.16, -0.075, 0.0, low), [0.27, 0.065, wide * 0.72], 0.05, low);
    k.pad(cloth, at(0.40, -0.085, 0.0, low), [0.06, 0.062, wide * 0.70], 0.05, low);
    let back = add(hip, [-0.13, 0.0, 0.0]);
    let on = |x: f64, y: f64, z: f64| add(back, turn(q, [x, y, z]));
    let high = if plain { 0.62 } else { 0.56 };
    k.pad(cloth, on(-0.02, high / 2.0, 0.0), [0.055, high / 2.0, wide * 0.72], 0.045, q);
    for s in [-1.0, 1.0] {
        if plain { break }
        k.pad(&LEATHER, at(0.15, -0.05, s * wide * 0.84, low), [0.25, 0.062, 0.045], 0.04, low);
        k.pad(&LEATHER, on(0.015, high * 0.44, s * wide * 0.84), [0.065, high * 0.40, 0.045], 0.042, then(q, yaw(s * 0.22)));
        k.rod(&CHROME, on(-0.02, high - 0.02, s * 0.06), on(-0.02, high + 0.09, s * 0.06), 0.006);
    }
    if !plain { k.pad(cloth, on(-0.012, high + 0.15, 0.0), [0.045, 0.085, 0.125], 0.04, q) }
    k.pad(&HARD, add(hip, [0.1, -0.19, 0.0]), [0.24, 0.06, wide * 0.6], 0.02, STILL);
    let _ = up;
}
/// an air vent that looks back: a frame, a dark hole and slats before it
pub fn vent(k: &mut Kit, f: &Flat, w: f64, h: f64) {
    let q = f.turn();
    let rim: Vec<V> = (0..40).map(|i| { let a = i as f64 / 40.0 * TAU; let e = |v: f64| v.signum() * v.abs().powf(0.35); f.over(0.002).on([w * e(a.cos()), h * e(a.sin())]) }).collect();
    k.tube(&SATIN, &rim, &|_| 0.0032, 6, true);
    k.fill(&RUBBER, f, &(0..40).map(|i| { let a = i as f64 / 40.0 * TAU; let e = |v: f64| v.signum() * v.abs().powf(0.35); [w * e(a.cos()), h * e(a.sin())] }).collect::<Vec<_>>());
    let n = (h / 0.0085).round().max(3.0) as usize;
    for i in 0..n { let y = h * (2.0 * (i as f64 + 0.5) / n as f64 - 1.0); k.pad(&HARD, f.over(0.004).on([0.0, y]), [w * 0.95, 0.0016, 0.006], 0.0014, then(q, piedmont_turn(0.45))) }
    k.pad(&SHINY, f.over(0.009).on([0.0, 0.0]), [0.006, h * 0.42, 0.005], 0.003, q);
}
/// about the first way of a face: a slat that looks down
fn piedmont_turn(a: f64) -> [f64; 4] { [(a / 2.0).sin(), 0.0, 0.0, (a / 2.0).cos()] }
pub fn knob(k: &mut Kit, f: &Flat, r: f64, s: &Stuff) {
    k.lathe(&SATIN, f.at, f.n, &[[r * 1.22, -0.002], [r * 1.22, 0.003], [r * 1.05, 0.004]], 28);
    k.lathe(s, f.at, f.n, &[[r, 0.002], [r * 0.95, 0.017], [r * 0.85, 0.019], [0.0, 0.019]], 28);
    k.stroke(&MARK, &f.over(0.0195), [0.0, r * 0.35], [0.0, r * 0.8], r * 0.12);
}
/// three of them, or two: how far apart, under the feet
pub fn pedals(k: &mut Kit, at: V, n: usize) {
    for i in 0..n { let z = (i as f64 - (n as f64 - 1.0) / 2.0) * 0.105; let p = add(at, [0.0, 0.12, z]); k.pad(&RUBBER, p, [0.008, if i + 1 == n { 0.075 } else { 0.035 }, 0.032], 0.006, tilt(-0.55)); k.rod(&SATIN, add(p, [0.01, 0.0, 0.0]), add(p, [0.12, 0.16, 0.0]), 0.007) }
}
/// a mirror in its shell, that looks back to whoever drives; `half`: how high and how wide
pub fn mirror(k: &mut Kit, at: V, half: [f64; 2], look: [f64; 2], shell: &Stuff) {
    let q = then(yaw(look[0]), tilt(-look[1]));
    k.pad(shell, at, [0.016, half[0], half[1]], 0.014, q);
    let p = |y: f64, z: f64| add(at, turn(q, [-0.0168, y * half[0] * 0.88, z * half[1] * 0.93]));
    let e = |v: f64| v.signum() * v.abs().powf(0.4);
    k.plate(&MIRROR, &(0..28).map(|i| { let (s, c) = (i as f64 / 28.0 * TAU).sin_cos(); p(e(s), e(c)) }).collect::<Vec<_>>());
}
/// A gear lever: its boot, its rod and its knob
pub fn lever(k: &mut Kit, at: V, high: f64) {
    k.lathe(&LEATHER, at, [0.0, 1.0, 0.0], &[[0.055, 0.0], [0.045, 0.02], [0.022, 0.045], [0.013, 0.06]], 18);
    k.rod(&CHROME, add(at, [0.0, 0.05, 0.0]), add(at, [-0.015, high, 0.0]), 0.006);
    k.pad(&LEATHER, add(at, [-0.018, high + 0.02, 0.0]), [0.022, 0.034, 0.021], 0.018, tilt(0.12));
    k.pad(&SATIN, add(at, [-0.018, high + 0.045, 0.0]), [0.014, 0.010, 0.013], 0.008, tilt(0.12));
}
