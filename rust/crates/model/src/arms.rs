//! Where a wheel goes when its spring gives, and how it leans and turns there (`rig/arms.ts`): two unequal arms, a fork, a
//! swinging arm, a stiff axle. The physics knows how far each spring is pushed in; this says what that looks like, and the
//! grip of the tyre follows the lean. In the vehicle's space: ahead, up, right, metres, from the middle on the ground, as it
//! stands at rest. Degrees in a file, radians here. A wheel leans by a minus angle when its top is nearer the middle.
use crate::{shape::{cross, dot, unit, V}, split::{Cut, Cylinder}};
use serde_json::{json, Map, Value};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Hang { Arms, Beam, Fork, Swingarm, Fixed }
impl Hang {
    pub fn name(self) -> &'static str { ["arms", "beam", "fork", "swingarm", "fixed"][self as usize] }
    pub fn called(s: &str) -> Option<Hang> { [Hang::Arms, Hang::Beam, Hang::Fork, Hang::Swingarm, Hang::Fixed].into_iter().find(|h| h.name() == s) }
}
/// out from the middle, and up from the ground
pub type Point = [f64; 2];
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Arm { pub inner: Point, pub outer: Point }
/// `turns`, `still`: nodes of the file by their names in it (`Node::name_in_file`)
#[derive(Clone, Debug, PartialEq)]
pub struct RigWheel { pub is: Cylinder, pub turns: Vec<String>, pub still: Vec<String>, pub cut: Option<Cut> }
/// `steer`: its share of what the driver asks for; `bump`: how far up it can go; `pivot`: ahead and up, what a swinging arm turns about
#[derive(Clone, Debug, PartialEq)]
pub struct Axle { pub steer: f64, pub hang: Hang, pub bump: f64, pub camber: f64, pub caster: f64, pub toe: f64, pub upper: Option<Arm>, pub lower: Option<Arm>, pub pivot: Option<Point>, pub wheels: Vec<RigWheel> }
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Rig { pub layout: String, pub ackermann: f64, pub ahead: f64, pub bars: Vec<String>, pub axles: Vec<Axle> }

/// more wheels than this no vehicle file has
const MOST: usize = 40;
impl Rig {
    /// as a vehicle file has it; none: it has none, or one that makes no sense
    pub fn read(v: &Value) -> Option<Rig> {
        let f = |v: &Value, or: f64| v.as_f64().filter(|v| v.is_finite() && v.abs() < 1e4).unwrap_or(or);
        let v3 = |v: &Value| Some([v[0].as_f64()?, v[1].as_f64()?, v[2].as_f64()?]).filter(|v: &V| v.iter().all(|v| v.is_finite() && v.abs() < 1e3));
        let names = |v: &Value| match v { Value::String(s) => vec![s.clone()], v => v.as_array().into_iter().flatten().filter_map(|s| s.as_str().map(String::from)).collect() };
        let point = |v: &Value| Some([v[0].as_f64()?, v[1].as_f64()?]);
        let arm = |v: &Value| Some(Arm { inner: point(&v["in"])?, outer: point(&v["out"])? });
        let mut axles = vec![];
        for a in v["axles"].as_array()? {
            let mut wheels = vec![];
            for w in a["wheels"].as_array()? {
                let radius = f(&w["radius"], 0.0);
                if !(radius > 0.02 && radius < 5.0) { return None }
                let axis = v3(&w["axis"]).filter(|a| dot(*a, *a) > 0.5).map(unit);
                wheels.push(RigWheel { is: Cylinder { at: v3(&w["at"])?, radius, width: f(&w["width"], radius * 0.6).clamp(0.005, 5.0), axis }, turns: names(&w["nodes"]), still: names(&w["still"]), cut: match w["cut"].as_str() { Some("parts") => Some(Cut::Parts), Some("faces") => Some(Cut::Faces), _ => None } })
            }
            if wheels.is_empty() { continue }
            axles.push(Axle { steer: f(&a["steer"], 0.0), hang: a["hang"].as_str().and_then(Hang::called).unwrap_or(Hang::Arms), bump: f(&a["bump"], 0.08).clamp(0.0, 1.5), camber: f(&a["camber_deg"], 0.0).to_radians(), caster: f(&a["caster_deg"], 0.0).clamp(-60.0, 60.0).to_radians(), toe: f(&a["toe_deg"], 0.0).to_radians(), upper: arm(&a["upper"]), lower: arm(&a["lower"]), pivot: point(&a["pivot"]), wheels })
        }
        if axles.len() < 2 || axles.iter().map(|a| a.wheels.len()).sum::<usize>() > MOST { return None }
        Some(Rig { layout: v["layout"].as_str().unwrap_or("car").into(), ackermann: f(&v["ackermann"], 0.6), ahead: f(&v["ahead"], 0.0), bars: names(&v["bars"]), axles })
    }
    /// the same again, for a vehicle file; what is as usual is not said
    pub fn write(&self) -> Value {
        let r = |v: f64| (v * 1000.0).round() / 1000.0 + 0.0;
        let deg = |v: f64| (v.to_degrees() * 100.0).round() / 100.0 + 0.0;
        let axles: Vec<Value> = self.axles.iter().map(|a| {
            let mut o = Map::new();
            let mut put = |k: &str, v: Value, usual: bool| if !usual { o.insert(k.into(), v); };
            put("steer", json!(a.steer), a.steer == 0.0);
            put("hang", json!(a.hang.name()), false);
            put("bump", json!(r(a.bump)), false);
            put("camber_deg", json!(deg(a.camber)), a.camber == 0.0);
            put("caster_deg", json!(deg(a.caster)), a.caster == 0.0);
            put("toe_deg", json!(deg(a.toe)), a.toe == 0.0);
            for (k, m) in [("upper", a.upper), ("lower", a.lower)] { if let Some(m) = m { put(k, json!({ "in": m.inner.map(r), "out": m.outer.map(r) }), false) } }
            if let Some(p) = a.pivot { put("pivot", json!(p.map(r)), false) }
            put("wheels", a.wheels.iter().map(|w| {
                let mut o = Map::new();
                let c = w.is;
                for (k, v) in [("at", json!(c.at.map(r))), ("radius", json!(r(c.radius))), ("width", json!(r(c.width)))] { o.insert(k.into(), v); }
                if let Some(x) = c.axis { o.insert("axis".into(), json!(x.map(|v| (v * 1e4).round() / 1e4 + 0.0))); }
                for (k, l) in [("nodes", &w.turns), ("still", &w.still)] { if !l.is_empty() { o.insert(k.into(), json!(l)); } }
                if let Some(c) = w.cut { o.insert("cut".into(), json!(if c == Cut::Parts { "parts" } else { "faces" })); }
                Value::Object(o)
            }).collect(), false);
            Value::Object(o)
        }).collect();
        let mut o = Map::new();
        o.insert("layout".into(), json!(self.layout));
        o.insert("ackermann".into(), json!(self.ackermann));
        if self.ahead != 0.0 { o.insert("ahead".into(), json!(r(self.ahead))); }
        if !self.bars.is_empty() { o.insert("bars".into(), json!(self.bars)); }
        o.insert("axles".into(), Value::Array(axles));
        Value::Object(o)
    }
}

const STEPS: usize = 24;
/// how one side moves: at each travel, how far out the middle of the wheel goes and how it leans
#[derive(Clone, Debug)]
struct Curve { from: f64, to: f64, out: [f64; STEPS + 1], lean: [f64; STEPS + 1] }
impl Curve {
    fn at(&self, l: &[f64; STEPS + 1], y: f64) -> f64 {
        if self.to - self.from < 1e-9 { return l[0] }
        let f = ((y - self.from) / (self.to - self.from)).clamp(0.0, 1.0) * STEPS as f64;
        let i = (f as usize).min(STEPS - 1);
        l[i] + (l[i + 1] - l[i]) * (f - i as f64)
    }
}
/// the lean and the scrub of two arms, from `down` to `up` metres of travel; none when they cannot be joined up
fn curve(upper: Arm, lower: Arm, wheel: Point, down: f64, up: f64) -> Option<Curve> {
    let (a, b, c, d) = (upper.inner, upper.outer, lower.inner, lower.outer);
    let span = |p: Point, q: Point| (p[0] - q[0]).hypot(p[1] - q[1]);
    let (top, low, post) = (span(a, b), span(c, d), span(b, d));
    let (at0, first) = ((b[1] - d[1]).atan2(b[0] - d[0]), (d[1] - c[1]).atan2(d[0] - c[0]));
    if !(top > 0.01 && low > 0.01 && post > 0.01) { return None }
    let side = if (d[0] - a[0]) * (b[1] - a[1]) - (d[1] - a[1]) * (b[0] - a[0]) < 0.0 { -1.0 } else { 1.0 };
    // the wheel's middle, held by the post
    let w = [wheel[0] - d[0], wheel[1] - d[1]];
    // out, up and the lean
    let pose = |angle: f64| -> Option<V> {
        let q = [c[0] + low * angle.cos(), c[1] + low * angle.sin()];
        let far = span(a, q);
        if far > top + post || far < (top - post).abs() || far < 1e-6 { return None }
        // where the upper arm's circle meets the post's: on the side it was on
        let on = (top * top - post * post + far * far) / (2.0 * far);
        let (off, ux, uy) = ((top * top - on * on).max(0.0).sqrt(), (q[0] - a[0]) / far, (q[1] - a[1]) / far);
        let p = [a[0] + ux * on - side * uy * off, a[1] + uy * on + side * ux * off];
        let t = (p[1] - q[1]).atan2(p[0] - q[0]) - at0;
        let (s, k) = (t.sin(), t.cos());
        Some([q[0] + w[0] * k - w[1] * s - wheel[0], q[1] + w[0] * s + w[1] * k - wheel[1], -s.atan2(k)])
    };
    pose(first)?;
    // walk the lower arm both ways until the wheel has gone far enough, or the arms are at their end
    let walk = |dir: f64, most: f64| {
        let (mut list, mut last) = (vec![], 0.0);
        for i in 1..=160 {
            let Some(p) = pose(first + dir * f64::from(i) * 0.0125).filter(|p| (p[1] - last) * dir > 0.0 && p[2].abs() <= 0.7) else { break };
            list.push(p);
            last = p[1];
            if p[1] * dir >= most { break }
        }
        list
    };
    let mut all = walk(-1.0, down);
    all.reverse();
    all.push([0.0; 3]);
    all.extend(walk(1.0, up));
    let mut o = Curve { from: (-down).max(all[0][1]), to: up.min(all[all.len() - 1][1]), out: [0.0; STEPS + 1], lean: [0.0; STEPS + 1] };
    let mut j = 0;
    for i in 0..=STEPS {
        let y = o.from + (o.to - o.from) * i as f64 / STEPS as f64;
        while j + 2 < all.len() && all[j + 1][1] < y { j += 1 }
        let (p, q) = (all[j], all[(j + 1).min(all.len() - 1)]);
        let k = if q[1] > p[1] { ((y - p[1]) / (q[1] - p[1])).clamp(0.0, 1.0) } else { 0.0 };
        o.out[i] = p[0] + (q[0] - p[0]) * k;
        o.lean[i] = p[2] + (q[2] - p[2]) * k;
    }
    Some(o)
}
/// Two arms for a wheel that has none given, as a road car has them. Seen from the front they point at one place, `reach`
/// away across the car, and as high as puts the roll centre a quarter of a wheel off the ground. The upper is shorter, so
/// that the lean grows as it goes up.
pub fn arms_for(out: f64, radius: f64, width: f64, reach: f64) -> (Arm, Arm) {
    let r3 = |v: f64| (v * 1000.0).round() / 1000.0;
    let (low, top) = ([out - (width * 0.18).min(out * 0.15), radius * 0.62], [out - (width * 0.45).min(out * 0.22), radius * 1.42]);
    let meet = [out - reach, radius * 0.25 * reach / out];
    let arm = |p: Point, x: f64| Arm { inner: [r3(x), r3(p[1] + (meet[1] - p[1]) * (p[0] - x) / (p[0] - meet[0]))], outer: p.map(r3) };
    (arm(top, out * 0.55), arm(low, out * 0.34))
}
/// turned about an axis by an angle, the right hand's way
pub fn about(v: V, k: V, angle: f64) -> V {
    let (s, c) = angle.sin_cos();
    let (d, x) = (dot(k, v) * (1.0 - c), cross(k, v));
    [0, 1, 2].map(|i| v[i] * c + x[i] * s + k[i] * d)
}
/// where a wheel is and how it stands. `axis`: its axle, to the right; `camber`: minus when the top is nearer the middle; `steer`: to the right
#[derive(Clone, Copy, Debug)]
pub struct Stand { pub at: V, pub axis: V, pub camber: f64, pub steer: f64 }
/// Which axle a wheel is on, which it is there, the one opposite by its number among all, and which side: -1, 0, 1.
#[derive(Clone, Copy, Debug)]
pub struct Who { pub axle: usize, pub wheel: usize, pub other: Option<usize>, pub side: f64 }
/// a rig worked out once, to be asked every picture. `wheels`: every one in order, front to back
#[derive(Clone, Debug)]
pub struct Rigged { pub rig: Rig, pub wheels: Vec<Who>, curves: Vec<Option<Curve>>, /** ahead of the middle: the line about which it turns, through the wheels that do not steer */ turns_at: f64 }
impl Rigged {
    /// `droop`: how far a wheel hangs down when nothing is under it, m
    pub fn new(rig: Rig, droop: f64) -> Rigged {
        let (mut wheels, mut curves) = (vec![], vec![]);
        for (n, a) in rig.axles.iter().enumerate() {
            let base = wheels.len();
            for (i, w) in a.wheels.iter().enumerate() {
                let (c, out) = (w.is, w.is.at[2].abs());
                let side = if out < c.radius * 0.12 { 0.0 } else { c.at[2].signum() };
                wheels.push(Who { axle: n, wheel: i, side, other: a.wheels.iter().position(|o| o.is.at[2] * c.at[2] < 0.0).map(|o| base + o) });
                if a.hang != Hang::Arms || side == 0.0 { curves.push(None); continue }
                let own = arms_for(out, c.radius, c.width, out * 2.6);
                let with = |u, l| curve(u, l, [out, c.at[1]], droop + 0.02, a.bump + 0.02);
                curves.push(with(a.upper.unwrap_or(own.0), a.lower.unwrap_or(own.1)).or_else(|| with(own.0, own.1)))
            }
        }
        let mean = |l: &mut dyn Iterator<Item = &Axle>| { let v: Vec<f64> = l.map(|a| a.wheels[0].is.at[0]).collect(); (!v.is_empty()).then(|| v.iter().sum::<f64>() / v.len() as f64) };
        let turns_at = mean(&mut rig.axles.iter().filter(|a| a.steer == 0.0)).or_else(|| mean(&mut rig.axles.iter())).unwrap_or(0.0);
        Rigged { rig, wheels, curves, turns_at }
    }
    pub fn wheel(&self, i: usize) -> (&RigWheel, &Axle) { let w = &self.wheels[i]; let a = &self.rig.axles[w.axle]; (&a.wheels[w.wheel], a) }
    /// the angle of one wheel when the driver's hands ask for `ask`, to the right: the inner one turns further
    pub fn steer(&self, i: usize, ask: f64) -> f64 {
        let (w, a) = self.wheel(i);
        if a.steer == 0.0 || ask == 0.0 { return 0.0 }
        let (t, ahead) = ((ask * a.steer).clamp(-1.35, 1.35).tan(), w.is.at[0] - self.turns_at);
        if ahead.abs() < 0.05 { return t.atan() }
        (t / (1.0 - self.rig.ackermann * w.is.at[2] * t / ahead).max(0.2)).atan()
    }
    /// `travel`: up from rest, m, for every wheel; `ask`: as for `steer`
    pub fn stand(&self, i: usize, travel: &[f64], ask: f64) -> Stand {
        let ((w, a), Who { other, side, .. }) = (self.wheel(i), self.wheels[i]);
        let (up, [x, y, z]) = (travel.get(i).copied().unwrap_or(0.0), w.is.at);
        let steer = self.steer(i, ask) - side * a.toe;
        let (mut lean, mut at, mut pin) = (a.camber, [x, y + up, z], [-a.caster.sin(), a.caster.cos(), 0.0]);
        match (a.hang, &self.curves[i]) {
            (Hang::Fixed, _) => at = w.is.at,
            (_, Some(c)) => {
                lean += c.at(&c.lean, up);
                at[2] = z + side * c.at(&c.out, up);
                if let (Some(u), Some(l)) = (a.upper, a.lower) { pin = unit([pin[0], pin[1], side * (u.outer[0] - l.outer[0]) / (u.outer[1] - l.outer[1]).max(0.05)]) }
            }
            // a stiff axle leans as a whole: what one wheel does, the other feels
            (Hang::Beam, _) => if let Some(o) = other { lean -= (up - travel.get(o).copied().unwrap_or(0.0)).atan2((z - self.wheel(o).0.is.at[2]).abs()) },
            (Hang::Fork, _) => at[0] = x + up * pin[0] / pin[1].max(0.2),
            (Hang::Swingarm, _) => {
                let [px, py] = a.pivot.unwrap_or([x + w.is.radius * 1.6 * if x < self.turns_at || a.steer == 0.0 { 1.0 } else { -1.0 }, y + w.is.radius * 0.25]);
                let long = (x - px).hypot(y - py);
                let dy = (y + up - py).clamp(-long * 0.95, long * 0.95);
                at = [px + if x > px { 1.0 } else { -1.0 } * (long * long - dy * dy).sqrt(), py + dy, z]
            }
            _ => {}
        }
        // leaning first, about the length of the vehicle; then steered about the line through the two outer joints
        let s = if side == 0.0 { 1.0 } else { side };
        let straight = [0.0, -s * lean.sin(), lean.cos()];
        let axis = if steer != 0.0 { about(straight, pin, -steer) } else { straight };
        Stand { at, axis, camber: if side == 0.0 { 0.0 } else { -(axis[1] * s).clamp(-1.0, 1.0).asin() }, steer }
    }
    /// the lean of a wheel at rest and in the middle: what its grip is measured from
    pub fn rest(&self, i: usize) -> f64 { self.stand(i, &[], 0.0).camber }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn wheel(x: f64, z: f64) -> RigWheel { RigWheel { is: Cylinder { at: [x, 0.33, z], radius: 0.33, width: 0.2, axis: None }, turns: vec![], still: vec![], cut: None } }
    fn car(hang: Hang) -> Rigged {
        let axle = |x: f64, steer: f64| Axle { steer, hang, bump: 0.1, camber: 0.0, caster: 0.1, toe: 0.0, upper: None, lower: None, pivot: None, wheels: vec![wheel(x, -0.8), wheel(x, 0.8)] };
        Rigged::new(Rig { layout: "car".into(), ackermann: 1.0, ahead: 0.0, bars: vec![], axles: vec![axle(1.4, 1.0), axle(-1.4, 0.0)] }, 0.05)
    }
    #[test]
    fn right_is_right_and_the_inner_wheel_turns_further() {
        let r = car(Hang::Arms);
        let (l, i) = (r.stand(0, &[0.0; 4], 0.4), r.stand(1, &[0.0; 4], 0.4));
        // an axle that points right points back as well when the wheel looks to the right
        assert!(l.axis[0] < -0.2 && i.axis[0] < l.axis[0], "{l:?} {i:?}");
        assert!(i.steer > l.steer && l.steer > 0.3);
        assert_eq!(r.stand(2, &[0.0; 4], 0.4).steer, 0.0);
    }
    #[test]
    fn a_wheel_goes_up_the_way_it_hangs() {
        let up = [0.07, 0.0, 0.0, 0.0];
        let r = car(Hang::Arms);
        assert!(r.stand(0, &[0.0; 4], 0.0).camber.abs() < 2e-3);
        let s = r.stand(0, &up, 0.0);
        assert!((s.at[1] - 0.40).abs() < 1e-3 && s.camber < -0.003, "{s:?}");
        // a stiff axle: the other leans as much, and the other way
        let r = car(Hang::Beam);
        let (a, b) = (r.stand(0, &up, 0.0), r.stand(1, &up, 0.0));
        assert!((a.camber + b.camber).abs() < 1e-9 && a.camber.abs() > 0.03);
        // a swinging arm keeps its length, a fork goes back as it goes up
        let r = car(Hang::Swingarm);
        let (p, a, b) = ([-1.4 + 0.33 * 1.6, 0.33 * 1.25], r.stand(2, &[0.0; 4], 0.0), r.stand(2, &[0.0, 0.0, 0.08, 0.0], 0.0));
        let long = |s: &Stand| (s.at[0] - p[0]).hypot(s.at[1] - p[1]);
        assert!((long(&a) - long(&b)).abs() < 1e-9 && a.at[0] < p[0] && b.at[1] > a.at[1] + 0.07);
        assert!(car(Hang::Fork).stand(0, &up, 0.0).at[0] < 1.4);
    }
    #[test]
    fn what_is_written_is_read() {
        let r = car(Hang::Arms).rig;
        assert_eq!(Rig::read(&Rig::read(&r.write()).unwrap().write()), Rig::read(&r.write()));
        assert!(Rig::read(&json!({ "axles": [{ "wheels": [{ "at": [0, 0, 0], "radius": -1 }] }] })).is_none());
    }
}
