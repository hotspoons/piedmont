//! What is seen of guns and missiles (`game/combat/weaponfx.ts`): the launcher on the roof, the guns on the bonnet and under
//! an aircraft, what flies, and fire, smoke and dust. All of it is worked out from what `engine::arms` says and how old
//! that is, so that the same moment is the same picture.
use crate::{figures::models, kit::Shape};
use piedmont_engine::{arms::{Hung, FIRE, FLASH, STREAK}, car::{turn, V}, clock::HZ, World};
use piedmont_render::{Lamp, Puff, Shapes, Thing};

const STEEL: V = [0.042, 0.046, 0.054];
const DARK: V = [0.012, 0.012, 0.014];
/// the launcher, a gun, and a missile, each pointing east: the numbers of `builtinLauncher`, `builtinGun` and `builtinMissile`
pub fn shapes(s: &mut Shapes) -> [u32; 3] {
    let launcher = { let mut o = Shape::new(s);
        o.finish = [178, 102, 0]; o.block([-0.6, 0.0, -0.35], [0.6, 0.08, 0.35], DARK);
        for z in [-0.2, 0.2] {
            o.finish = [178, 102, 0]; o.block([-0.05, 0.06, z - 0.04], [0.05, 0.22, z + 0.04], DARK);
            o.finish = [140, 178, 0]; o.tube([-0.6, 0.22, z], [0.7, 0.22, z], [0.11, 0.11], 12, STEEL);
            // (the mouth is open: dark, and a little inside)
            o.tube([0.7, 0.22, z], [0.702, 0.22, z], [0.09, 0.09], 12, [0.002; 3]);
        }
        o.done() };
    let gun = { let mut o = Shape::new(s);
        o.finish = [178, 102, 0]; o.block([-0.25, 0.02, -0.07], [0.25, 0.18, 0.07], DARK); o.tube([0.0, -0.04, 0.0], [0.0, 0.06, 0.0], [0.05, 0.04], 8, DARK);
        o.finish = [140, 178, 0]; o.tube([0.15, 0.12, 0.0], [0.85, 0.12, 0.0], [0.035, 0.03], 8, STEEL); o.tube([0.74, 0.12, 0.0], [0.86, 0.12, 0.0], [0.045, 0.045], 8, STEEL);
        o.finish = [204, 0, 0]; o.block([-0.16, 0.03, 0.09], [0.06, 0.17, 0.19], [0.074, 0.102, 0.042]);
        o.done() };
    let missile = { let mut o = Shape::new(s);
        o.finish = [102, 128, 0]; o.tube([-0.4, 0.0, 0.0], [0.4, 0.0, 0.0], [0.09, 0.09], 10, [0.72; 3]);
        o.finish = [128, 0, 0]; o.tube([0.4, 0.0, 0.0], [0.7, 0.0, 0.0], [0.09, 0.005], 10, [0.64, 0.045, 0.013]);
        o.finish = [178, 102, 0]; for (a, b) in [([-0.42, 0.04, -0.005], [-0.22, 0.2, 0.005]), ([-0.42, -0.2, -0.005], [-0.22, -0.04, 0.005]), ([-0.42, -0.005, 0.04], [-0.22, 0.005, 0.2]), ([-0.42, -0.005, -0.2], [-0.22, 0.005, -0.04])] { o.block(a, b, DARK) }
        o.done() };
    [launcher, gun, missile]
}
fn plus(a: V, b: V, k: f64) -> V { [0, 1, 2].map(|i| a[i] + b[i] * k) }
fn unit(a: V) -> V { let l = a.iter().map(|v| v * v).sum::<f64>().sqrt().max(1e-9); a.map(|v| v / l) }
fn cross(a: V, b: V) -> V { [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] }
/// a shape at a place whose east looks along `f` and whose top looks along `u`
fn at(shape: u32, p: V, f: V, u: V) -> Thing {
    let r = cross(f, u);
    Thing { shape, m: [0, 1, 2].map(|i| [f[i] as f32, u[i] as f32, r[i] as f32, p[i] as f32]), tint: [[128, 128, 128, 255]; 4] }
}
/// a missile where it is between two steps, and which way it goes
fn missiles(w: &World) -> impl Iterator<Item = (V, V, f64)> + '_ {
    let late = (1.0 - w.alpha) / HZ;
    w.arms.missiles.iter().map(move |m| (plus(m.at, m.vel, -late), unit(m.vel), m.flown))
}
pub fn things(w: &World) -> Vec<Thing> {
    let ids = models().kit.arms;
    let mut out = vec![];
    if !w.first() { for (what, p, q) in w.hardware() { out.push(at(ids[match what { Hung::Launcher => 0, Hung::Gun => 1, Hung::Missile => 2 }], p, turn(q, [1.0, 0.0, 0.0]), turn(q, [0.0, 1.0, 0.0]))) } }
    for (p, f, _) in missiles(w) { let r = unit(cross(f, if f[1].abs() > 0.95 { [1.0, 0.0, 0.0] } else { [0.0, 1.0, 0.0] })); out.push(at(ids[2], p, f, cross(r, f))) }
    out
}
/// a number from 0 to 1 that is the same for the same thing
fn luck(p: &V, i: u32) -> f64 {
    let mut h = 0x9e37_79b9u32 ^ i.wrapping_mul(0x85eb_ca6b);
    for v in p { h = (h ^ (v * 64.0) as i64 as u32).wrapping_mul(0xc2b2_ae35); h ^= h >> 15 }
    f64::from(h ^ h >> 13) / f64::from(u32::MAX)
}
fn puff(p: V, size: f64, colour: [f64; 3], alpha: f64, own: f64, seed: f64) -> Puff { Puff { at: p.map(|v| v as f32), size: size as f32, colour: colour.map(|v| v as f32), alpha: alpha as f32, axis: [0.0; 4], own: own as f32, seed: seed as f32, more: [0.0; 2] } }
fn ribbon(a: V, b: V, wide: f64, colour: [f64; 3], alpha: f64) -> Puff { Puff { axis: [((b[0] - a[0]) / 2.0) as f32, ((b[1] - a[1]) / 2.0) as f32, ((b[2] - a[2]) / 2.0) as f32, 0.0], ..puff([0, 1, 2].map(|i| (a[i] + b[i]) / 2.0), wide, colour, alpha, 1.0, 0.0) } }
/// all that burns, smokes and flashes now
pub fn puffs(w: &World) -> Vec<Puff> {
    let mut out = vec![];
    for (p, f, flown) in missiles(w) {
        out.push(puff(plus(p, f, -0.62), 0.24, [60.0, 26.0, 7.0], 0.95, 1.0, (flown * 0.37).fract()));
        out.push(puff(plus(p, f, -0.95), 0.17, [36.0, 11.0, 2.0], 0.8, 1.0, (flown * 0.61).fract()));
        // a thread of smoke, where it has been
        const EACH: f64 = 1.6;
        let first = flown.rem_euclid(EACH);
        for i in 0..((flown / EACH) as usize).min(30) {
            let (back, k) = (first + i as f64 * EACH + 1.2, i as f64 / 30.0);
            if back > flown { break }
            let n = (flown / EACH) as u32 - i as u32;
            out.push(puff(plus(plus(p, f, -back), [luck(&[0.0; 3], n) - 0.5, 0.6 * k, luck(&[1.0; 3], n) - 0.5], 0.5 * k + 0.05), 0.2 + 0.75 * k, [0.62; 3], 0.5 * (1.0 - k).powf(1.4), 0.0, luck(&[2.0; 3], n)))
        }
    }
    for (a, b, age) in &w.arms.streaks { out.push(ribbon(*a, *b, 0.03, [26.0, 17.0, 6.0], 0.85 * (1.0 - age / STREAK))) }
    for (p, size, age) in &w.arms.flashes { out.push(puff(*p, size * (0.42 + 0.2 * luck(p, 1)), [48.0, 28.0, 9.0], 1.0 - age / FLASH, 1.0, luck(p, 2))) }
    for (p, reach, age) in &w.arms.fires { fire(&mut out, w, p, *reach, *age) }
    out
}
/// a blast: a flash, balls of fire that cool as they go out, smoke that rises from them, dust along the ground, and sparks
fn fire(out: &mut Vec<Puff>, w: &World, p: &V, reach: f64, age: f64) {
    let r = |i: u32| luck(p, i);
    // a way out, more up than down
    let way = |i: u32| { let (a, y) = (r(i) * std::f64::consts::TAU, r(i + 1) * 1.15 - 0.15); let l = (1.0 - y * y).max(0.0).sqrt(); [a.cos() * l, y, a.sin() * l] };
    let gone = 1.0 - (-age * 6.5).exp();
    if age < 0.14 { out.push(puff(plus(*p, [0.0, 1.0, 0.0], reach * 0.08), reach * (0.3 + age * 2.0), [150.0, 110.0, 62.0], 1.0 - age / 0.14, 1.0, r(1))) }
    for i in 0..18 {
        let n = 10 + i * 5;
        let t = age / (0.42 + 0.5 * r(n + 2));
        if t >= 1.0 { continue }
        let at = plus(plus(*p, way(n), reach * (0.1 + 0.32 * r(n + 3)) * gone), [0.0, 1.0, 0.0], age * 2.2);
        let hot = (1.0 - t).powi(2);
        out.push(puff(at, reach * (0.09 + 0.14 * gone) * (0.7 + 0.6 * r(n + 4)), [2.2 + 34.0 * hot, 0.32 + 15.0 * hot * hot.sqrt(), 0.04 + 4.5 * hot * hot], 0.95 * (1.0 - t).powf(0.6), 1.0, r(n)))
    }
    let left = (1.0 - age / FIRE).max(0.0);
    for i in 0..20 {
        let n = 120 + i * 5;
        let on = ((age - 0.08 - 0.25 * r(n + 2)) / 0.45).clamp(0.0, 1.0);
        if on <= 0.0 { continue }
        let d = way(n);
        let high = 5.0 * (1.0 - (-age * 0.6).exp()) * (0.5 + r(n + 3));
        let at = [p[0] + d[0] * reach * 0.36 * gone + age * 0.5, p[1] + d[1].max(0.0) * reach * 0.36 * gone + high + 0.3, p[2] + d[2] * reach * 0.36 * gone + age * 0.25];
        let grey = 0.035 + 0.1 * r(n + 4) + 0.05 * age / FIRE;
        out.push(puff(at, reach * (0.13 + 0.16 * (age / FIRE).sqrt()) * (0.75 + 0.5 * r(n + 1)), [grey, grey * 0.96, grey * 0.9], 0.8 * on * left.powf(1.3), 0.0, r(n)))
    }
    // (in the air there is no dust)
    let floor = w.level(p[0], p[2], p[1] + 1.0).unwrap_or(p[1]);
    if (p[1] - floor).abs() < 3.0 && age < 2.2 { for i in 0..14 {
        let n = 260 + i * 3;
        let a = (f64::from(i) + r(n)) / 14.0 * std::f64::consts::TAU;
        let far = reach * (0.35 + 0.5 * r(n + 1)) * (1.0 - (-age * 3.2).exp());
        out.push(puff([p[0] + a.cos() * far, floor + 0.35 + age * 0.4, p[2] + a.sin() * far], reach * 0.12 * (0.7 + age * 0.6), [0.3, 0.265, 0.215], 0.5 * (1.0 - age / 2.2).powf(1.5), 0.0, r(n + 2)))
    } }
    if age < 1.3 { for i in 0..22 {
        let n = 320 + i * 4;
        let v = way(n).map(|c| c * (9.0 + 17.0 * r(n + 2)));
        let k = (1.0 - (-1.1 * age).exp()) / 1.1;
        let at = plus(plus(*p, v, k), [0.0, -4.9, 0.0], age * age);
        let now = plus(v.map(|c| c * (-1.1 * age).exp()), [0.0, -9.8, 0.0], age);
        if at[1] < floor - 0.2 && p[1] > floor - 0.5 { continue }
        out.push(ribbon(plus(at, now, -0.03), at, 0.035, [40.0, 17.0, 4.0], (1.0 - age / (0.6 + 0.7 * r(n + 3))).max(0.0)))
    } }
}
/// the light they throw round them at night
pub fn lamps(w: &World) -> Vec<Lamp> {
    let one = |p: V, k: f64, range: f32| Lamp { at: p.map(|v| v as f32), range, dir: [0.0, -1.0, 0.0], inner: -2.0, colour: [1500.0, 640.0, 160.0].map(|v| (v * k) as f32), outer: -3.0, glass: [0.0; 3], wide: 0.0 };
    let mut out: Vec<Lamp> = w.arms.fires.iter().filter(|f| f.2 < 0.7).map(|(p, reach, age)| one(plus(*p, [0.0, 1.0, 0.0], 1.6), (1.0 - age / 0.7).powi(2) * (reach / 11.0).powi(2), (reach * 4.0) as f32)).collect();
    out.extend(missiles(w).map(|(p, f, _)| one(plus(p, f, -0.8), 0.035, 14.0)));
    out.extend(w.arms.flashes.iter().rev().take(3).map(|(p, size, age)| one(*p, 0.05 * size * (1.0 - age / FLASH), 14.0)));
    out
}
