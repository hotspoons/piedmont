//! The air traffic drawn (`visuals/flights.ts`; `piedmont_engine::flights` says what there is). Near, an aircraft is its
//! shape; so far off that it is a few dots, some strokes, its hull and its wings; at night, its lamps. Contrails are strokes too.
mod build;
mod parts;

use build::{build, Lamp, Sorts};
use piedmont_engine::{flights::{cross, kinds::{Kind, Sort}, Choice, Shown}, World};
use piedmont_render::{Airframe, Flown, Traffic};
use std::{collections::BTreeMap, sync::Arc};

/// dots long: under the first it is strokes alone, over the second its shape alone; and under the third there is nothing to see of it but its lamps
const STROKES: f64 = 7.0;
const SHAPE: f64 = 12.0;
const LEAST: f64 = 0.4;
/// of a kind, in all, and in all
const SHAPES: usize = 24;
const MOST: [usize; 2] = [2400, 900];
/// under this many metres over the ground the landing lights are on
const LIGHTS_ON: f64 = 3050.0;
/// candela, more or less
const LANDING: f64 = 160_000.0;
/// under this brightness a lamp is not seen
const DIM: f64 = 0.004;

struct Built { of: Arc<Kind>, shape: Arc<Airframe>, lamps: Vec<Lamp> }
/// what was made of the kinds seen so far
#[derive(Default)]
pub struct Fleet { shapes: BTreeMap<String, Built>, /** one was made for this picture */ made: bool }
impl Fleet {
    /// A kind's shape. One new one a picture: a sky full of them at once would be a tenth of a second. `all`: of a picture on its own, for which nobody waits.
    fn of(&mut self, k: &Arc<Kind>, all: bool) -> Option<&Built> {
        if self.shapes.get(&k.id).is_none_or(|b| !Arc::ptr_eq(&b.of, k)) {
            if self.made && !all { return None }
            self.made = true;
            let (s, lamps) = build(k);
            self.shapes.insert(k.id.clone(), Built { of: k.clone(), shape: Arc::new(s.out), lamps });
        }
        self.shapes.get(&k.id)
    }
    /// All of it that is in the picture; none: there is no traffic. `high`: dots of the picture
    pub fn see(&mut self, w: &World, size: [u32; 2], still: bool) -> Option<Traffic> {
        let f = &w.flights;
        if f.now(w) == Choice::Off && f.shown.is_empty() && f.falls.is_empty() { if !self.shapes.is_empty() { *self = Fleet::default() } return None }
        self.made = false;
        let (mut t, mut near) = (Traffic::default(), BTreeMap::<&str, Vec<Flown>>::new());
        let (c, night, air) = (&w.camera, w.night(), &w.weather.air);
        let half = (c.fov.to_radians() / 2.0).tan();
        let pixel = 2.0 * half / f64::from(size[1].max(1));
        let look = { let d: [f64; 3] = std::array::from_fn(|i| c.at[i] - c.eye[i]); let l = dot(d, d).sqrt().max(1e-9); d.map(|v| v / l) };
        // (all round what the corners of the picture reach, and a little more)
        let least = 1.0 / 1f64.hypot(half * (1.0f64).hypot(f64::from(size[0]) / f64::from(size[1].max(1)))) - 0.12;
        let damp = ((air.high.cover - 0.1) / 0.35).clamp(0.0, 1.0);
        for s in f.shown.values().chain(f.falls.iter().map(|f| &f.craft)) {
            let (k, to): (_, [f64; 3]) = (&s.kind, std::array::from_fn(|i| s.at[i] - c.eye[i]));
            let far = dot(to, to).sqrt().max(1.0);
            if f.numbers.contrails > 0.0 && k.jet() && s.above > 7800.0 && air.temperature - 0.0065 * s.above < -41.0 { trail(&mut t, s, f.numbers.contrails, damp) }
            if dot(to, look) / far < least && far > 400.0 { continue }
            let long = k.length / far / pixel;
            let shape = ((long - STROKES) / (SHAPE - STROKES)).clamp(0.0, 1.0);
            let paint = paints(s);
            let mut drawn = false;
            if shape > 0.0 && near.get(k.id.as_str()).is_none_or(|v| v.len() < SHAPES) && self.of(k, still).is_some() {
                drawn = true;
                let turned = (w.time * if k.rotor.is_some() { 38.0 } else { 60.0 } + number(&s.id) as f64 % 7.0) % std::f64::consts::TAU;
                let v = |a: [f64; 3], w: f64| [a[0] as f32, a[1] as f32, a[2] as f32, w as f32];
                near.entry(k.id.as_str()).or_default().push([v(s.at, s.show * (shape * 2.0).min(1.0)), v(s.nose, s.gear), v(s.back, s.flaps), v(paint[0], turned), v(paint[1], s.ailerons), v(paint[2], s.elevator)])
            }
            // (one whose shape is not made yet is strokes until it is)
            let thin = if drawn { 1.0 - (shape * 2.0 - 1.0).max(0.0) } else { 1.0 };
            if (shape < 1.0 || !drawn) && long > LEAST { strokes(&mut t, s, &paint, thin * s.show) }
            self.lamps(&mut t, w, s, far, to, night, still)
        }
        t.strokes.truncate(MOST[0]);
        t.craft = near.into_iter().filter_map(|(id, rows)| Some((id.to_string(), self.shapes.get(id)?.shape.clone(), rows))).collect();
        Some(t)
    }
    #[allow(clippy::too_many_arguments)]
    fn lamps(&mut self, t: &mut Traffic, w: &World, s: &Shown, far: f64, to: [f64; 3], night: f64, still: bool) {
        // by day an eye has the whole sky to see them against
        let (k, eye) = (&s.kind, (0.02 + 0.98 * night) * 100_000.0 * s.show * w.flights.numbers.lights / (far * far + 400.0));
        if LANDING * eye < DIM { return }
        let right = cross(s.nose, s.back);
        // toward the eye, in the aircraft's own ways
        let (ahead, aside) = (-dot(to, s.nose) / far, -dot(to, right) / far);
        let on = w.time + f64::from(number(&s.id) % 13) * 0.17;
        let flash = on % 1.15;
        let (strobe, beacon, small) = (flash < 0.05 || flash > 0.16 && flash < 0.21, on * 0.9 % 1.0 < 0.14, k.sort == Sort::Light);
        let Some(b) = self.of(k, still) else { return };
        for l in &b.lamps {
            let (candela, light, there) = match l.sort {
                Sorts::Red => (60.0, [1.0, 0.06, 0.04], aside <= 0.1 && ahead >= -0.35),
                Sorts::Green => (60.0, [0.05, 1.0, 0.35], aside >= -0.1 && ahead >= -0.35),
                Sorts::White => (60.0, [1.0, 0.95, 0.85], ahead <= 0.5),
                Sorts::Strobe => (500.0, [0.9, 0.95, 1.0], strobe && !s.ground),
                Sorts::Beacon => (140.0, [1.0, 0.08, 0.05], beacon),
                Sorts::Landing => (LANDING * if small { 0.35 } else { 1.0 } * ahead.max(0.0).powi(40).max(0.0004), [1.0, 0.95, 0.86], s.above <= LIGHTS_ON && !(s.ground && s.speed < 3.0) && (/* (the one on the nose wheel's leg goes in with it) */ small || k.rotor.is_some() || l.at[2] != 0.0 || s.gear > 0.5) && (small || k.rotor.is_some() || s.gear + s.flaps >= 0.02 || s.above <= 2000.0)),
            };
            let bright = candela * eye;
            if !there || bright < DIM || t.lamps.len() >= MOST[1] { continue }
            let shine = bright.min(if l.sort == Sorts::Landing { 9.0 } else { 5.0 });
            let at = place(s, right, l.at);
            t.lamps.push([[at[0] as f32, at[1] as f32, at[2] as f32, (3.0 + 2.2 * (1.0 + bright.min(200.0)).log2() * (0.4 + 0.6 * night)) as f32], [(light[0] * shine) as f32, (light[1] * shine) as f32, (light[2] * shine) as f32, 0.0]])
        }
    }
}
fn dot(a: [f64; 3], b: [f64; 3]) -> f64 { (0..3).map(|i| a[i] * b[i]).sum() }
/// a place of the aircraft's own, where it is in the world
fn place(s: &Shown, right: [f64; 3], p: [f64; 3]) -> [f64; 3] { std::array::from_fn(|i| s.at[i] + s.nose[i] * p[0] + s.back[i] * p[1] + right[i] * p[2]) }
fn stroke(t: &mut Traffic, (a, wide_a): ([f64; 3], f64), (b, wide_b): ([f64; 3], f64), [r, g, l]: [f64; 3], covers: f64, soft: [f64; 3]) {
    let f = |v: [f64; 4]| v.map(|v| v as f32);
    t.strokes.push([f([a[0], a[1], a[2], wide_a]), f([b[0], b[1], b[2], wide_b]), f([r, g, l, covers]), f([soft[0], soft[1], soft[2], 0.0])])
}
/// a hull, a pair of wings and a fin, as wide as they are; the shader dims what is thinner than a dot
fn strokes(t: &mut Traffic, s: &Shown, paint: &[[f64; 3]; 3], covers: f64) {
    if covers <= 0.01 { return }
    let (k, right) = (&s.kind, cross(s.nose, s.back));
    let (a, h) = (k.length * k.gear, k.axis);
    let (b, solid) = (a - k.length, [0.0, 1.0, 1.0]);
    let p = |x: f64, y: f64, z: f64| place(s, right, [x, y, z]);
    stroke(t, (p(a, h, 0.0), k.body * 0.8), (p(b, h, 0.0), k.body * 0.6), paint[0], covers, solid);
    if k.rotor.is_some() { return }
    let half = k.span / 2.0;
    for side in [half, -half] { stroke(t, (p(1.0, h, 0.0), (k.wing.root + k.wing.tip) * 0.42), (p(-half * k.wing.sweep.to_radians().tan() * 0.6, h, side), k.wing.tip), [0.4, 0.42, 0.44], covers, solid) }
    stroke(t, (p(b + k.length * 0.12, h, 0.0), k.length * 0.13), (p(b, k.height, 0.0), k.length * 0.06), paint[1], covers, solid)
}
/// ice behind the engines: a mile or two in dry air, all across the sky where cirrus stands already
fn trail(t: &mut Traffic, s: &Shown, much: f64, damp: f64) {
    let (k, v) = (&s.kind, dot(s.vel, s.vel).sqrt().max(1.0));
    let long = (2600.0 + f64::from(number(&s.id) % 1800)) * (1.0 + damp * 14.0);
    let at = |t: f64| { let back = (k.length * 0.9 + long * t) / v; [s.at[0] - s.vel[0] * back, s.at[1] + k.axis - s.vel[1] * back, s.at[2] - s.vel[2] * back] };
    let wide = |t: f64| k.span * 0.32 + (long * t).powf(0.62) * (0.8 + damp * 0.9);
    let dense = |t: f64| if t <= 0.0 { 0.5 } else { (1.0 - t).powf(1.3) * (0.85 - 0.25 * damp * t) };
    for c in [0.0, 0.06, 0.25, 0.6, 1.0].windows(2) { stroke(t, (at(c[0]), wide(c[0])), (at(c[1]), wide(c[1])), [1.0; 3], much.min(1.0) * s.show, [1.0, dense(c[0]), dense(c[1])]) }
}

/// always the same for the same aircraft, so that it keeps its colour
fn number(id: &str) -> u32 { id.bytes().fold(7, |h: u32, b| h.wrapping_mul(31).wrapping_add(u32::from(b))) }
const WHITE: u32 = 0xf1f2f3;
/// tails, and of small ones body and tail: plain colours, and nobody's in particular
const TAILS: [u32; 7] = [0x2c4f8c, 0x8c2f36, 0x3c6b57, 0x6b6f76, 0x7a5a2e, 0x24557a, 0x5a3b70];
const SMALL: [[u32; 2]; 6] = [[0xf2f2ee, 0xb03434], [0xf2f2ee, 0x2c55a0], [0xece4cf, 0x7a3f22], [0xf2f2ee, 0x2f7a4a], [0xdfe3e8, 0x33383e], [0xf0d24a, 0x33383e]];
/// body, tail and engines, as light
fn paints(s: &Shown) -> [[f64; 3]; 3] {
    let (n, k) = (number(&s.id) as usize, &s.kind);
    let [body, tail, engine] = match k.sort {
        _ if matches!(k.id.as_str(), "h60" | "h47") => [0x4d5344; 3],
        Sort::Fighter => [0x8d959b; 3],
        Sort::Military => [0x9aa2a7; 3],
        Sort::Glider => [WHITE; 3],
        Sort::Light => { let [b, t] = SMALL[n % SMALL.len()]; [b, t, b] }
        Sort::Helicopter => { let [b, t] = SMALL[n % SMALL.len()]; [t, b, t] }
        Sort::Business => [WHITE, if n % 3 > 0 { WHITE } else { TAILS[n % TAILS.len()] }, WHITE],
        _ => [WHITE, TAILS[n % TAILS.len()], 0xc9ced3],
    };
    let light = |c: u32, k: f64| [c >> 16, c >> 8 & 255, c & 255].map(|v| { let v = f64::from(v) / 255.0; k * if v <= 0.04045 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) } });
    [light(body, 0.88), light(tail, 1.0), light(engine, 0.88)]
}
/// The nearest of it for the map, which is little and near: its picture, what it is, and where, metres east and north
pub fn marks(w: &World) -> Vec<(&'static str, &'static str, [f64; 2])> {
    const NEAR: f64 = 15_000.0;
    let me = w.here();
    let mut v: Vec<(f64, &Shown)> = w.flights.shown.values().map(|s| ((s.at[0] - me[0]).hypot(s.at[2] - me[2]), s)).filter(|v| v.0 < NEAR).collect();
    v.sort_by(|a, b| a.0.total_cmp(&b.0));
    v.into_iter().take(12).map(|(_, s)| (if s.kind.rotor.is_some() { "m-helicopter" } else if s.kind.jet() { "m-jet" } else { "m-plane" }, s.kind.name(), [s.at[0], -s.at[2]])).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use piedmont_engine::flights::kinds::built_in;
    #[test]
    fn every_kind_is_as_large_as_its_maker_says() {
        for k in built_in().all() {
            let (s, lamps) = build(k);
            // (what spins reaches further, and a wheel may stand out)
            let still: Vec<_> = s.out.corners.iter().filter(|c| c.how[1] < 2.5).collect();
            let reach = |i: usize| still.iter().fold([f64::MAX, f64::MIN], |[a, b], c| [a.min(f64::from(c.at[i])), b.max(f64::from(c.at[i]))]);
            let ([back, front], [low, high], [left, right]) = (reach(0), reach(1), reach(2));
            assert!(s.out.corners.iter().all(|c| c.at.iter().chain(&c.n).chain(&c.pivot).all(|v| v.is_finite())), "{}", k.id);
            assert!((front - k.length * k.gear).abs() < k.length * 0.04 + 0.3 && (back - k.length * (k.gear - 1.0)).abs() < k.length * 0.06 + 0.6, "{}: {back:.1} to {front:.1} of {}", k.id, k.length);
            assert!(low > -0.4 && high < k.height * 1.12 + 0.6, "{}: {low:.2} to {high:.2} of {}", k.id, k.height);
            if k.rotor.is_none() { assert!((right - left - k.span).abs() < k.span * 0.04 + 0.4, "{}: {:.1} of {}", k.id, right - left, k.span) }
            assert!(s.out.idx.len() % 3 == 0 && s.out.idx.iter().all(|i| (*i as usize) < s.out.corners.len()) && (900..60_000).contains(&s.out.idx.len()), "{}: {}", k.id, s.out.idx.len());
            // what steers it is there, and is no part of what stands still
            if k.rotor.is_none() { for d in 6..=9 { assert!(s.out.corners.iter().any(|c| c.how[1] == d as f32), "{}: {d}", k.id) } }
            // both sides are lit, red on the left, which is less than nothing across
            assert!(lamps.iter().any(|l| l.sort == Sorts::Red && l.at[2] < 0.0) && lamps.iter().any(|l| l.sort == Sorts::Green && l.at[2] > 0.0), "{}", k.id);
        }
    }
    #[test]
    fn nothing_is_drawn_of_what_is_off() {
        let (mut f, w) = (Fleet::default(), World::default());
        assert!(f.see(&w, [1280, 720], false).is_none() && marks(&w).is_empty());
    }
}
