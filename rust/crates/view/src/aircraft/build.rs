//! An aircraft's shape, worked out from the numbers of its kind (`visuals/aircraft.ts`). One generator for all of them: a
//! hull, wings, tail, engines, gear, and rotors where it has them. Stand-ins: right in size and proportion, plain in detail.
//!
//! Metres, nose along +x, up +y, right +z. The origin is on the ground between the main wheels.
use super::parts::{ring, section, Axis, Does, Paint, Ring, Section, Shape, V3};
use piedmont_engine::flights::kinds::{Hangs, Kind, Sort, Tail, Tip};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Sorts { Red, Green, White, Strobe, Beacon, Landing }
#[derive(Clone, Copy, Debug)]
pub struct Lamp { pub at: V3, pub sort: Sorts }

fn mix(a: f64, b: f64, t: f64) -> f64 { a + (b - a) * t }
/// A light aircraft from the nose back: share of the length, how wide, its lower and its upper line in shares of the half height.
/// A cowling, a windscreen that rises from it, a cabin with a roof, and a thin tail.
const CABIN: [[f64; 4]; 17] = [
    [0.0, 0.3, -0.45, 0.1], [0.012, 0.55, -0.62, 0.25], [0.05, 0.72, -0.8, 0.36], [0.11, 0.84, -0.92, 0.42], [0.185, 0.94, -1.0, 0.46], [0.25, 0.98, -1.0, 0.9], [0.275, 1.0, -1.0, 0.99], [0.288, 1.0, -1.0, 1.0],
    [0.36, 1.0, -1.0, 1.0], [0.374, 1.0, -1.0, 1.0], [0.455, 0.98, -0.98, 0.98], [0.47, 0.97, -0.96, 0.96], [0.54, 0.88, -0.86, 0.84], [0.63, 0.7, -0.66, 0.62], [0.76, 0.48, -0.36, 0.5], [0.89, 0.32, -0.1, 0.48], [1.0, 0.2, 0.08, 0.48],
];
fn tan(degrees: f64) -> f64 { degrees.to_radians().tan() }
const UP: V3 = [0.0, 1.0, 0.0];
const SIDE: V3 = [0.0, 0.0, 1.0];

pub fn build(k: &Kind) -> (Shape, Vec<Lamp>) {
    let mut b = Build { s: Shape::default(), k, nose: k.length * k.gear, w: k.body / 2.0, h: k.tall / 2.0, lamps: vec![] };
    if k.rotor.is_some() { b.helicopter() } else { b.fuselage(); b.wings(); b.tailplane(); b.engines(); b.gear() }
    (b.s, b.lamps)
}
/// where the main wing begins at a share of the half span, and how deep it is
#[derive(Clone, Copy)]
struct At { x: f64, y: f64, z: f64, chord: f64 }
/// `w`, `h`: half width and half height of the fuselage's middle part
struct Build<'a> { s: Shape, k: &'a Kind, nose: f64, w: f64, h: f64, lamps: Vec<Lamp> }
impl Build<'_> {
    fn lamp(&mut self, at: V3, sort: Sorts) { self.lamps.push(Lamp { at, sort }) }
    fn fuselage(&mut self) {
        let (k, nose, w, h) = (self.k, self.nose, self.w, self.h);
        let (d, long, big, light, fighter) = (h * 2.0, k.length, matches!(k.sort, Sort::Airliner | Sort::Regional | Sort::Military), k.small(), k.sort == Sort::Fighter);
        let front = if fighter { d * 3.0 } else if light { long * 0.2 } else { d * if big { 1.35 } else { 1.9 } };
        let back = if fighter { d * 1.5 } else if light { long * 0.62 } else { d * if big { 2.9 } else { 2.6 } };
        let single = k.engines.at == Hangs::Nose && light;
        // the nose: blunt on an airliner, long on what is fast; its tip hangs under the middle line
        let power = if fighter { 0.8 } else if big { 0.52 } else { 0.62 };
        let mut rings: Vec<Ring> = [0.0f64, 0.03, 0.1, 0.2, 0.32, 0.45, 0.6, 0.78, 1.0].map(|t| {
            let r = if single { mix(0.55, 1.0, (t * 1.3).min(1.0).powf(0.7)) * if t == 0.0 { 0.3 } else { 1.0 } } else { (t * std::f64::consts::FRAC_PI_2).sin().powf(2.0 * power * 0.72).max(0.03) };
            ring(nose - t * front, w * r, h * r, k.axis - h * 0.2 * (1.0 - t).powi(2))
        }).into();
        let middle = long - front - back;
        if middle > 0.5 { rings.extend((1..=4).map(|i| ring(nose - front - middle * f64::from(i) / 4.0, w, h, k.axis))) }
        // a freighter with a ramp sweeps up from below; others narrow to a point nearly level with their back
        let ramp = k.sort == Sort::Military && k.wing.high;
        rings.extend([0.15f64, 0.3, 0.45, 0.6, 0.75, 0.9, 1.0].map(|t| {
            let r = 1.0 - (1.0 - if light { 0.2 } else { 0.13 }) * t.powf(if light { 0.95 } else { 1.55 });
            ring(nose - long + back * (1.0 - t), w * if ramp { 1.0 - 0.8 * t.powf(2.2) } else { r }, h * r, k.axis + (h - h * r) * if light { 0.35 } else { 0.72 })
        }));
        let cabin = k.sort == Sort::Light;
        if cabin {
            // (what carries ten has a longer one)
            let end = if long > 10.0 { 0.6 } else { 0.47 };
            rings = CABIN.map(|[s, wide, low, top]| { let s = if s <= 0.288 { s } else if s <= 0.47 { mix(0.288, end, (s - 0.288) / 0.182) } else { mix(end, 1.0, (s - 0.47) / 0.53) }; ring(nose - long * s, w * wide, h * (top - low) / 2.0, k.axis + h * (top + low) / 2.0) }).into()
        }
        let sides = if cabin { 20 } else if light || fighter { 14 } else { 22 };
        // the flight deck's glass, by where a patch stands; a light aircraft has a cabin of it
        let glass = [if light { 0.75 } else if fighter { 0.55 } else { 0.18 }, if light { 1.15 } else if fighter { 1.05 } else { 0.5 }].map(|f| nose - front * f);
        let hump = k.deck > 0.0 && k.deck < 1.0;
        let paints = |r: usize, side: usize| {
            let x = (rings[r].x + rings[r + 1].x) / 2.0;
            let a = (side as f64 + 0.5) / sides as f64 * 360.0;
            let up = a.min(360.0 - a);
            // windscreen, two windows on either side with posts between them, and a small one behind
            if cabin { return if matches!(r, 4 | 5) && up < 80.0 || matches!(r, 7 | 9) && up > 36.0 && up < 90.0 || r == 11 && up > 36.0 && up < 72.0 { Paint::Glass } else if up > 125.0 { Paint::Belly } else { Paint::Body } }
            if light { return if x < glass[0] && x > nose - front - long * 0.17 && up > 28.0 && up < 82.0 { Paint::Glass } else if up > 125.0 { Paint::Belly } else { Paint::Body } }
            if fighter { return Paint::Body }
            if !hump && x < glass[0] && x > glass[1] && up < 78.0 && up > if big { 0.0 } else { 12.0 } { return Paint::Glass }
            if up > 128.0 { Paint::Belly } else { Paint::Body }
        };
        // seat windows: rows in a skin's own measure, drawn by the shader
        let business = k.sort == Sort::Business;
        let (pitch, high) = if business { (1.1, 0.42) } else { (0.53, 0.36) };
        let (line, from) = (k.axis + h * if k.deck == 1.0 { 0.02 } else { 0.16 }, nose - front * 1.15);
        let windows = |p: V3| if p[0] > nose - long + back * 0.55 { [(from - p[0]) / pitch, (p[1] - line) / high] } else { [0.0, 99.0] };
        let seats = !matches!(k.sort, Sort::Military | Sort::Fighter) && !light;
        self.s.hull_with(&rings, sides, Some(&paints), if seats { Some(&windows) } else { None });
        let row = |s: &mut Shape, first: f64, last: f64, y: f64, z: f64, size: V3| {
            s.paint = Paint::Glass;
            for side in [-1.0, 1.0] { let mut x = first; while x > last { s.cube([x, y, side * z], size); x -= 1.06 } }
        };
        if k.deck == 1.0 { row(&mut self.s, from - 1.0, nose - long + back, k.axis + h * 0.52, w * 0.865, [0.34, 0.4, 0.06]) }
        else if hump {
            let l = long * k.deck;
            let crown = [[0.0, 0.0], [0.04, 0.3], [0.09, 0.62], [0.15, 0.86], [0.24, 1.0], [0.6, 1.0], [0.75, 0.9], [0.88, 0.6], [1.0, 0.2]].map(|[t, r]| ring(nose - front * 0.3 - l * t, w * (0.3 + 0.5 * r), h * (0.12 + 0.85 * r), k.axis + h * 0.4));
            self.s.hull_with(&crown, 20, Some(&|r, side| { let a = (side as f64 + 0.5) / 20.0 * 360.0; if r == 2 && a.min(360.0 - a) < 72.0 { Paint::Glass } else { Paint::Body } }), None);
            row(&mut self.s, nose - front * 0.3 - l * 0.26, nose - front - l * 0.62, k.axis + h * 0.8, w * 0.735, [0.32, 0.36, 0.1])
        }
        if fighter {
            // a drop of glass on the back, with a bow between windscreen and hood, that goes over into a spine
            let hood = [[0.44, 0.12, 0.3], [0.52, 0.4, 0.62], [0.6, 0.52, 0.9], [0.615, 0.53, 0.93], [0.7, 0.56, 1.0], [0.85, 0.54, 0.98], [1.0, 0.48, 0.84], [1.12, 0.4, 0.66], [1.35, 0.3, 0.46], [1.7, 0.16, 0.3]];
            let hood = hood.map(|[f, wide, high]| ring(nose - front * f, w * wide, h * 0.72 * high, k.axis + h * 0.62));
            self.s.hull_with(&hood, 18, Some(&|r, _| if r == 2 || r > 6 { Paint::Body } else { Paint::Glass }), None)
        }
        self.s.paint = Paint::Body
    }
    fn wing_at(&self, t: f64) -> At {
        let (k, w, z) = (self.k, &self.k.wing, t * self.k.span / 2.0);
        let y = k.axis + if w.high { self.h * if k.sort == Sort::Light { 0.98 } else { 0.86 } } else { -self.h * 0.62 };
        // with a bend, the inner part's back edge runs nearly straight across
        const BEND: f64 = 0.36;
        let plain = |u: f64| mix(if w.kink { w.root * 0.76 } else { w.root }, w.tip, u);
        At { x: self.nose - w.x * k.length - z * tan(w.sweep), y: y + (z - self.w * 0.5).max(0.0) * tan(w.dihedral), z, chord: if w.kink && t < BEND { mix(w.root, plain(BEND), t / BEND) } else { plain(t) } }
    }
    fn wings(&mut self) {
        let (k, light, half) = (self.k, self.k.small(), self.k.span / 2.0);
        let jet = k.engines.prop <= 0.0;
        let tipped = match k.tips { Tip::None => 1.0, Tip::Blended | Tip::Split => 0.955, Tip::Raked => 0.93, Tip::Fence => 0.985 };
        for side in [1.0, -1.0] {
            self.s.paint = if light { Paint::Body } else { Paint::Wing };
            let mut parts: Vec<Section> = [0.0, 0.12, 0.36, 0.62, 0.85, tipped].map(|t| { let w = self.wing_at(t); section([w.x, w.y, w.z * side], w.chord, mix(if jet { 0.135 } else { 0.16 }, 0.1, t), UP) }).into();
            let (end, z0) = (parts[parts.len() - 1], half * tipped);
            let ([ex, ey, _], chord) = (end.at, end.chord);
            match k.tips {
                // up in a curve: the share of the way out, how high, how much is left of the depth, and how it leans
                Tip::Blended | Tip::Split => {
                    let tall = half * if k.tips == Tip::Split { 0.13 } else { 0.135 };
                    parts.extend([[0.5, 0.1, 0.86, 0.35], [0.82, 0.36, 0.66, 0.75], [1.0, 1.0, 0.34, 0.95]].map(|[o, h, c, lean]| section([ex - chord * 0.18 - h * tall * 0.75, ey + h * tall, side * mix(z0, half, o)], chord * c, 0.09, [0.0, 1.0 - lean, -side * lean])))
                }
                Tip::Raked => parts.extend([section([ex - (half - z0) * 0.85, ey + (half - z0) * 0.12, side * mix(z0, half, 0.6)], chord * 0.7, 0.09, UP), section([ex - (half - z0) * 1.7, ey + (half - z0) * 0.22, side * half], chord * 0.22, 0.08, UP)]),
                _ => {}
            }
            self.s.wing(&parts);
            if k.tips == Tip::Split { self.s.wing(&[section([ex - chord * 0.25, ey, side * mix(z0, half, 0.5)], chord * 0.6, 0.08, [0.0, 0.4, side * 0.9]), section([ex - chord * 0.75, ey - half * 0.055, side * half * 0.995], chord * 0.25, 0.08, [0.0, 0.3, side])]) }
            if k.tips == Tip::Fence {
                self.s.paint = Paint::Tail;
                for up in [1.0, -1.0] { self.s.wing(&[section([ex - chord * 0.1, ey, side * half * 0.99], chord * 0.85, 0.05, [0.0, 0.0, side]), section([ex - chord * 0.75, ey + up * half * 0.033, side * half], chord * 0.35, 0.05, [0.0, 0.0, side])]) }
            }
            let tip = parts[parts.len() - 1];
            self.lamp([ex - 0.1, ey, side * (half - 0.05)], if side > 0.0 { Sorts::Green } else { Sorts::Red });
            self.lamp([tip.at[0] - tip.chord, ey, side * half], Sorts::Strobe);
            // plates in the wing's back edge, which turn about their own front edge: flaps, and an aileron further out
            for (from, to, does) in [(0.13, 0.34, Does::Flap), (0.37, 0.66, Does::Flap), (0.69, 0.93, if side > 0.0 { Does::AileronRight } else { Does::AileronLeft })] {
                if k.sort == Sort::Glider && does == Does::Flap { continue }
                self.s.paint = if light { Paint::Body } else { Paint::Wing };
                let edge = |t: f64, f: f64, d: f64| { let w = self.wing_at(t); [w.x - w.chord * f, w.y + w.chord * d, w.z * side] };
                let (front, back) = ([edge(from, 0.74, -0.008), edge(to, 0.74, -0.008)], [edge(from, 0.985, 0.0), edge(to, 0.985, 0.0)]);
                self.s.plate(front, back, UP, does)
            }
            if k.wing.strut { let w = self.wing_at(0.52); self.s.paint = Paint::Body; self.s.rod([w.x - w.chord * 0.35, w.y - 0.05, w.z * side], [w.x - w.chord * 0.35 - 0.1, k.axis - self.h * 0.7, side * self.w * 0.8], 0.05) }
        }
        // where wing and hull meet, an airliner has a belly under it
        if jet && !k.wing.high && k.sort != Sort::Fighter {
            let w = self.wing_at(0.0);
            let (l, x) = (w.chord * 1.35, w.x + w.chord * 0.12);
            self.s.paint = Paint::Belly;
            self.s.hull(&[0.0, 0.15, 0.4, 0.7, 0.9, 1.0].map(|t: f64| { let r = ((if t < 0.4 { t / 0.4 } else { (1.0 - t) / 0.6 + 0.01 }).max(0.06) * 1.57).sin().powf(0.6); ring(x - l * t, self.w * 0.98 * r, self.h * 0.5 * r, k.axis - self.h * 0.62) }), 14)
        }
    }
    fn tailplane(&mut self) {
        let (k, h, nose, light) = (self.k, self.h, self.nose, self.k.small());
        let (end, jet, fighter, high) = (nose - k.length, k.engines.prop <= 0.0 && k.sort != Sort::Glider, k.sort == Sort::Fighter, k.tail == Tail::T);
        let small = light || fighter;
        let base = k.axis + h * if light { 0.35 } else { 0.72 };
        let (tall, sweep) = (k.height - base, tan(if jet { 38.0 } else if light { 28.0 } else { 30.0 }));
        // the fin: about as deep at the root as it is high
        let root = (k.length * 0.2).min(tall * if high { 0.76 } else { 0.78 });
        let (tip, back) = (root * if high { 0.74 } else { 0.38 }, end + if jet && !small { k.length * 0.035 } else { 0.0 });
        // nothing of it stands out behind the length the maker gives
        let x0 = (back + root * if high { 1.12 } else { 1.02 }).max(end + tall * sweep + tip * if high { 1.35 } else { 1.0 });
        let top = x0 - tall * sweep;
        let mut fin = |z: f64, lean: f64| {
            self.s.paint = Paint::Tail;
            self.s.wing(&[section([x0 + root * 0.28, base - h * 0.35, z], root * 1.24, 0.09, SIDE), section([x0, base + tall * 0.1, z], root, 0.1, SIDE), section([top, base + tall, z + lean], tip, 0.1, SIDE)]);
            let edge = |t: f64, f: f64| [mix(x0, top, t) - mix(root, tip, t) * f, base + tall * mix(0.1, 1.0, t), z + lean * t];
            self.s.plate([edge(0.06, 0.68), edge(0.94, 0.68)], [edge(0.06, 0.985), edge(0.94, 0.985)], SIDE, Does::Rudder)
        };
        if k.tail == Tail::Twin { for side in [1.0, -1.0] { fin(k.body * 0.55 * side, tall * 0.35 * side) } } else { fin(0.0, 0.0) }
        let span = k.span * if light { 0.32 } else if fighter { 0.55 } else if high { 0.33 } else { 0.36 };
        let chord = if high { tip * 0.95 } else { (root * 0.9).min(span * if light { 0.3 } else { 0.34 }) };
        let cross = k.tail == Tail::Cross;
        let y = if high { k.height - 0.1 } else if cross { base + tall * 0.42 } else { k.axis + h * if light { 0.4 } else { 0.55 } };
        let x = if high { top + chord * 0.12 } else if cross { x0 - tall * 0.42 * sweep - root * 0.05 } else { end + chord * if jet { 1.45 } else { 1.15 } };
        let lean = tan(if jet { 33.0 } else if light { 6.0 } else { 12.0 });
        self.s.paint = if light { Paint::Body } else { Paint::Wing };
        for side in [1.0, -1.0] { self.s.wing(&[section([x, y, 0.0], chord, 0.1, UP), section([x - span / 2.0 * lean, y + if high || light { 0.0 } else { span * 0.05 }, side * span / 2.0], chord * if light { 0.75 } else { 0.42 }, 0.09, UP)]);
            let edge = |t: f64, f: f64| [x - span / 2.0 * lean * t - chord * mix(1.0, if light { 0.75 } else { 0.42 }, t) * f, y + if high || light { 0.0 } else { span * 0.05 * t }, side * span / 2.0 * t];
            self.s.plate([edge(0.12, 0.66), edge(0.95, 0.66)], [edge(0.12, 0.985), edge(0.95, 0.985)], UP, Does::Elevator)
        }
        self.lamp([end - 0.05, k.axis + h * 0.6, 0.0], Sorts::White);
        self.lamp([nose - k.length * 0.45, k.axis + h * 1.02, 0.0], Sorts::Beacon);
        self.lamp([nose - k.length * 0.47, k.axis - h * 1.02, 0.0], Sorts::Beacon)
    }
    /// one engine, the middle of its front there
    fn engine(&mut self, [x, y, z]: V3) {
        let (k, e, s) = (self.k, &self.k.engines, &mut self.s);
        let (r, l) = (e.d / 2.0, e.l);
        let at = |t: f64, f: f64| Ring { x: x - l * t, w: r * f, h: r * f, y, z };
        if e.prop > 0.0 {
            s.paint = if k.sort == Sort::Military { Paint::Body } else { Paint::Engine };
            s.hull(&[at(0.0, 0.45), at(0.04, 0.8), at(0.2, 1.0), at(0.55, 1.0), at(0.85, 0.6), at(1.0, 0.12)], 12);
            s.paint = Paint::Metal;
            s.hull(&[at(-0.13, 0.04), at(-0.08, 0.28), at(0.01, 0.46)], 10);
            s.blades([x + l * 0.03, y, z], e.prop, e.blades, e.prop * 0.085, Axis::X, 0.12);
            return
        }
        s.paint = Paint::Metal;
        s.hull(&[at(0.07, 0.8), at(0.0, 0.88), at(0.0, 0.94), at(0.05, 0.99)], 18);
        s.paint = Paint::Engine;
        s.hull(&[at(0.05, 0.99), at(0.2, 1.0), at(0.45, 0.98), at(0.72, 0.83)], 18);
        s.paint = Paint::Metal;
        s.hull(&[at(0.68, 0.6), at(0.85, 0.5), at(1.0, 0.36)], 14);
        s.hull(&[at(0.95, 0.24), at(1.12, 0.03)], 10);
        s.paint = Paint::Dark;
        s.disc([x - l * 0.07, y, z], r * 0.82, 18);
        s.disc([x - l * 0.72, y, z], r * 0.82, 18);
        s.disc([x - l * 0.98, y, z], r * 0.34, 12);
        s.paint = Paint::Metal;
        s.hull(&[at(0.0, 0.03), at(0.07, 0.26)], 10)
    }
    fn engines(&mut self) {
        let (k, e, w, h, nose) = (self.k, &self.k.engines, self.w, self.h, self.nose);
        if e.at == Hangs::Nose {
            if e.prop <= 0.0 { return }
            self.s.paint = Paint::Metal;
            self.s.hull(&[[0.22, 0.03], [0.12, 0.2], [0.0, 0.3]].map(|[t, f]| ring(nose + t * k.body, w * f, h * f, k.axis - h * 0.18)), 10);
            self.s.blades([nose + 0.05 * k.body, k.axis - h * 0.18, 0.0], e.prop, e.blades, e.prop * 0.08, Axis::X, 0.12);
            return
        }
        if k.sort == Sort::Fighter {
            self.s.paint = Paint::Dark;
            self.s.hull(&[ring(nose - k.length + 0.9, 0.62, 0.62, k.axis), ring(nose - k.length - 0.1, 0.46, 0.46, k.axis)], 14);
            // an intake on either side: a lip, dark inside, and a trunk that goes over into the hull
            self.s.paint = Paint::Body;
            for z in [1.0, -1.0] {
                let at = |back: f64, wide: f64, high: f64| Ring { x: nose - k.length * 0.37 - back, w: 0.32 * wide, h: 0.44 * high, y: k.axis - 0.12, z: z * w * mix(1.08, 0.8, (back / (k.length * 0.33)).min(1.0)) };
                let l = k.length * 0.33;
                self.s.hull_with(&[at(0.5, 0.8, 0.84), at(0.0, 0.9, 0.93), at(0.0, 0.95, 0.97), at(0.12, 1.0, 1.0), at(l * 0.5, 1.0, 1.0), at(l * 0.8, 0.85, 0.85), at(l, 0.4, 0.5)], 16, Some(&|r, _| if r == 0 { Paint::Dark } else { Paint::Body }), None);
                let deep = at(0.45, 0.82, 0.86);
                self.s.paint = Paint::Dark;
                self.s.face(&(0..16).map(|i| { let (q, c) = (f64::from(i) / 16.0 * std::f64::consts::TAU).sin_cos(); [deep.x, deep.y + c * deep.h, deep.z + q * deep.w] }).collect::<Vec<_>>());
                self.s.paint = Paint::Body
            }
            return
        }
        if e.at == Hangs::Tail {
            let (out, y, x) = (w * 0.86 + e.d * 0.68, k.axis + h * 0.42, nose - k.length * if k.sort == Sort::Business { 0.63 } else { 0.72 });
            for z in [1.0, -1.0] {
                self.engine([x, y, z * out]);
                self.s.paint = Paint::Body;
                self.s.wing(&[section([x - e.l * 0.3, y - 0.05, z * w * 0.5], e.l * 0.5, 0.12, UP), section([x - e.l * 0.28, y, z * (out - e.d * 0.4)], e.l * 0.46, 0.12, UP)])
            }
            return
        }
        for (out, side) in e.out.iter().flat_map(|o| [(*o, 1.0), (*o, -1.0)]) {
            let at = self.wing_at(out);
            let z = at.z * side;
            match e.at {
                Hangs::Over => {
                    let y = at.y + e.d * 0.95;
                    self.engine([at.x - at.chord * 0.35, y, z]);
                    self.s.paint = Paint::Body;
                    self.s.wing(&[section([at.x - at.chord * 0.3, at.y, z], at.chord * 0.6, 0.1, SIDE), section([at.x - at.chord * 0.45, y - e.d * 0.4, z], e.l * 0.5, 0.1, SIDE)])
                }
                Hangs::Inside => self.engine([at.x + e.l * 0.42, at.y + if k.wing.high { -e.d * 0.18 } else { e.d * 0.08 } - if k.sort == Sort::Light { 0.02 } else { 0.0 }, z]),
                _ => {
                    // hung in front of and under the wing; never lower than a hand over the ground
                    let x = at.x + e.l * if k.id.starts_with("b7") || k.id.starts_with("b3") { 0.68 } else { 0.62 };
                    let y = (e.d / 2.0 + if k.length < 45.0 { 0.45 } else { 0.75 }).max(at.y - e.d * if k.wing.high { 0.72 } else { 0.6 });
                    self.engine([x, y, z]);
                    self.s.paint = Paint::Wing;
                    self.s.wing(&[section([x - e.l * 0.22, y + e.d * 0.42, z], e.l * 0.75, 0.08, SIDE), section([at.x + e.l * 0.05, at.y - at.chord * 0.01, z], at.chord * 0.55, 0.06, SIDE)])
                }
            }
        }
        if e.n == 3 {
            // the third in the fin's foot
            let (y, x) = (k.axis + h + e.d * 0.75, nose - k.length * 0.79);
            self.engine([x, y, 0.0]);
            self.s.paint = Paint::Tail;
            self.s.hull(&[ring(x - e.l * 0.6, e.d * 0.42, e.d * 0.42, y), ring(x - e.l * 1.7, e.d * 0.3, e.d * 0.3, y - 0.2)], 14);
            self.s.paint = Paint::Body;
            self.s.cube([x - e.l * 0.6, k.axis + h * 0.98, 0.0], [e.l * 1.1, e.d * 0.6, 0.6])
        }
    }
    fn leg(&mut self, [x, z]: [f64; 2], top: V3, rows: u32, size: f64, wide: f64, twin: bool) {
        let (s, light) = (&mut self.s, self.k.small());
        s.about = top;
        s.paint = Paint::Metal;
        s.rod(top, [x, size, z], if light { 0.05 } else { size * 0.24 });
        if rows > 1 { s.cube([x, size, z], [size * 2.3 * f64::from(rows - 1), size * 0.3, size * 0.3]) }
        s.paint = Paint::Dark;
        for i in 0..rows { for o in if twin { &[-1.0, 1.0][..] } else { &[0.0] } { s.wheel([x + (f64::from(i) - f64::from(rows - 1) / 2.0) * size * 2.25, size, z + o * wide * 0.85], size, wide) } }
    }
    fn gear(&mut self) {
        let (k, w, h, nose, light) = (self.k, self.w, self.h, self.nose, self.k.small());
        let heavy = k.length > 46.0 && k.span > 40.0;
        let r = if light { 0.22 } else if heavy { 0.66 } else if k.length > 28.0 { 0.55 } else { 0.34 };
        let wide = if light { 0.14 } else { r * 0.62 };
        let front = nose - if light { k.length * 0.13 } else { (k.length * 0.09).max(h * 1.8) };
        let track = if k.sort == Sort::Glider { 0.0 } else if k.wing.high && !light { w * 0.95 } else if light { k.span * 0.11 } else { (w * 1.05).max(k.span * if heavy { 0.085 } else { 0.098 }) };
        let (twin, tall) = (!light && k.length > 18.0, light && k.wing.high);
        self.s.does = if k.fixed { Does::Stay } else { Does::Gear };
        self.leg([front, 0.0], [front - 0.1, k.axis - h * 0.75, 0.0], 1, r * 0.72, wide, twin);
        let id = k.id.as_str();
        let rows = if heavy || matches!(id, "b752" | "b753" | "c130") { if id.starts_with("b77") || id == "a35k" { 3 } else { 2 } } else { 1 };
        for side in if track > 0.0 { &[1.0, -1.0][..] } else { &[1.0] } { self.leg([0.0, side * track], [if light { 0.1 } else { 0.25 }, k.axis - h * if tall { 0.7 } else { 0.55 }, side * if tall { w * 0.6 } else { track }], rows, r, wide, twin) }
        if k.span > 63.0 && k.engines.n == 4 { for side in [1.0, -1.0] { self.leg([-r * 2.4, side * w * 0.5], [-r * 2.0, k.axis - h * 0.7, side * w * 0.5], 2, r, wide, true) } }
        (self.s.does, self.s.about) = (Does::Stay, [0.0; 3]);
        self.lamp(if light { [nose, k.axis - h * 0.4, 0.0] } else { [front + 0.3, k.axis - h * 1.15, 0.0] }, Sorts::Landing);
        if !light { for side in [1.0, -1.0] { let at = self.wing_at(0.13); self.lamp([at.x + 0.1, at.y, side * at.z], Sorts::Landing) } }
    }
    fn helicopter(&mut self) {
        let (k, nose, long, w, y) = (self.k, self.nose, self.k.length, self.w, self.k.axis);
        let Some(rotor) = k.rotor else { return };
        let (h, end, wheels) = ((k.height * 0.27).min(w * 1.15), nose - long, matches!(k.id.as_str(), "h60" | "h47" | "a139"));
        let cabin = if rotor.tandem { long } else { long * if wheels { 0.6 } else { 0.46 } };
        let (hub, top) = (if rotor.tandem { nose - long * 0.1 } else { nose - cabin * 0.62 }, k.height - 0.15);
        let paints = |r: usize, side: usize| {
            let a = (side as f64 + 0.5) / 16.0 * 360.0;
            let up = a.min(360.0 - a);
            if r >= 1 && r <= if wheels { 2 } else { 3 } && up > 14.0 && up < if wheels { 88.0 } else { 112.0 } { Paint::Glass } else if up > 130.0 { Paint::Belly } else { Paint::Body }
        };
        let s = &mut self.s;
        if rotor.tandem {
            s.hull_with(&[[0.0, 0.05], [0.02, 0.5], [0.07, 0.85], [0.13, 1.0], [0.8, 1.0], [0.92, 0.85], [1.0, 0.6]].map(|[t, r]| ring(nose - long * t, w * r, h * r, y - h * 0.15 * (1.0 - r))), 16, Some(&paints), None);
            s.paint = Paint::Body;
            for [x, high, l] in [[hub, top - 0.9, 2.4], [end + long * 0.1, top, 3.4]] { s.cube([x, (y + h * 0.6 + high) / 2.0, 0.0], [l, high - y - h * 0.6, 1.1]) }
            s.blades([hub, top - 0.7, 0.0], rotor.d, rotor.blades, 0.75, Axis::Y, 0.12);
            s.blades([end + long * 0.1, top + 0.2, 0.0], rotor.d, rotor.blades, 0.75, Axis::Y, 0.12)
        } else {
            let (boom, th) = (y + h * 0.45, 0.16 * h);
            let mut rings: Vec<Ring> = [[0.0, 0.04], [0.05, 0.42], [0.16, 0.74], [0.32, 0.96], [0.5, 1.0], [0.72, 0.95], [0.88, 0.66], [1.0, 0.34f64]].map(|[t, r]| ring(nose - cabin * t, w * r, h * r, mix(y - h * 0.3 * (1.0 - (t * 3.0).min(1.0)), boom, ((t - 0.6) / 0.4).max(0.0)))).into();
            rings.extend([ring(mix(nose - cabin, end, 0.5), th * 1.5, th * 1.7, boom + 0.05), ring(end + 0.3, th, th * 1.1, boom + 0.15)]);
            s.hull_with(&rings, 16, Some(&paints), None);
            // engine deck and mast
            s.paint = Paint::Body;
            s.hull(&[[0.0, 0.1], [0.12, 0.75], [0.5, 1.0], [0.85, 0.8], [1.0, 0.2]].map(|[t, r]| ring(hub + cabin * 0.24 - cabin * 0.56 * t, w * 0.62 * r, h * 0.36 * r, y + h * 1.05)), 12);
            s.paint = Paint::Metal;
            s.rod([hub, y + h, 0.0], [hub, top, 0.0], 0.1 + w * 0.05);
            s.blades([hub, top, 0.0], rotor.d, rotor.blades, rotor.d * 0.038, Axis::Y, 0.05);
            // fin, little wings, tail rotor
            let (fin, foot, shut) = (if wheels { 1.9 } else { 1.1 }, boom + 0.1, rotor.shrouded);
            s.paint = Paint::Tail;
            s.wing(&[section([end + fin * 0.95, foot - fin * if shut { 0.8 } else { 0.45 }, 0.0], fin * 0.65, if shut { 0.35 } else { 0.12 }, SIDE), section([end + fin * 0.95, foot, 0.0], fin * 0.9, if shut { 0.3 } else { 0.14 }, SIDE), section([end + fin * 0.2, foot + fin, 0.0], fin * 0.55, 0.12, SIDE)]);
            s.paint = Paint::Body;
            for z in [1.0, -1.0] { s.wing(&[section([end + fin * 1.5, foot, 0.0], 0.6, 0.1, UP), section([end + fin * 1.5, foot, z * w * 1.1], 0.5, 0.1, UP)]) }
            let spin = rotor.d * if shut { 0.1 } else { 0.19 };
            s.blades([end + fin * 0.35, foot + fin * if shut { -0.1 } else { 0.75 }, if shut { 0.14 } else { 0.22 }], spin, if shut { 8 } else if wheels { 4 } else { 2 }, spin * 0.1, Axis::Z, 0.12)
        }
        if wheels {
            let back = -long * if rotor.tandem { 0.3 } else { 0.42 };
            for [x, z] in [[long * 0.17, w * 1.05], [long * 0.17, -w * 1.05], [back, w * 0.5], [back, -w * 0.5]] {
                let main = x > 0.0 || rotor.tandem;
                s.paint = Paint::Metal;
                s.rod([x, y + h * if main { -0.4 } else { 0.42 }, z * if main { 0.8 } else { 0.1 }], [x, 0.3, z], 0.08);
                s.paint = Paint::Dark;
                s.wheel([x, 0.32, z], 0.32, 0.24)
            }
        } else {
            s.paint = Paint::Metal;
            for z in [1.0, -1.0] {
                let (o, a, b) = (w * 1.25 * z, nose - cabin * 0.12, nose - cabin * 1.02);
                s.rod([a, 0.06, o], [b, 0.06, o], 0.05);
                s.rod([a + 0.3, 0.3, o], [a, 0.06, o], 0.05);
                for x in [nose - cabin * 0.38, nose - cabin * 0.78] { s.rod([x, y - h * 0.7, o * 0.45], [x, 0.06, o], 0.05) }
            }
        }
        for (at, sort) in [([hub, y, w * 1.1], Sorts::Green), ([hub, y, -w * 1.1], Sorts::Red), ([end, y + h * 0.5, 0.0], Sorts::White), ([end + 0.4, k.height * 0.95, 0.0], Sorts::Beacon), ([nose - 0.5, y - h, 0.0], Sorts::Landing)] { self.lamp(at, sort) }
    }
}
