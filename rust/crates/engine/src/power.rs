//! Power lines and what they hang from (`world/power.ts`): poles, frames and towers, and the wires between them. The
//! bake says what each point of a line hangs from; a bake from before that leaves it to whatever stands within 25 m.
use piedmont_core::Long;
use serde_json::Value;
use std::sync::Arc;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind { Pole, Portal, Tower }
/// `at`: metres east and south; `z`: the ground there as the bake had it; `yaw`: the way its line runs, from south to east
#[derive(Clone, Debug)]
pub struct Support { pub at: [f64; 2], pub z: f64, pub high: f64, pub kind: Kind, pub yaw: f64 }
/// `three`: it has three wires and not two times three
#[derive(Clone, Debug)]
pub struct Span { pub ends: [Support; 2], pub three: bool }
#[derive(Debug, Clone, Default)]
pub struct Power { pub supports: Vec<Arc<Support>>, pub spans: Vec<Arc<Span>> }

/// the bake writes this where the map has no height; a line's voltage says more
const UNTAGGED: f64 = 26.0;
fn tall(tagged: f64, volts: f64) -> f64 { if tagged > 0.0 && tagged != UNTAGGED { tagged } else if volts >= 345_000.0 { 42.0 } else if volts >= 200_000.0 { 34.0 } else { UNTAGGED } }
fn kind(v: &Value) -> Kind { match v.as_str() { Some("tower") => Kind::Tower, Some("portal") => Kind::Portal, _ => Kind::Pole } }
fn n(v: &Value) -> f64 { v.as_f64().unwrap_or(0.0) }

impl Power {
    pub fn read(m: &Value) -> Power {
        let mut all: Vec<(Support, bool)> = m["supports"].as_array().into_iter().flatten().map(|s| {
            let kind = kind(&s["kind"]);
            let high = Some(n(&s["height_m"])).filter(|h| *h > 0.0).unwrap_or(if kind == Kind::Pole { 10.0 } else { UNTAGGED });
            (Support { at: [n(&s["x"]), -n(&s["y"])], z: n(&s["z"]), high, kind, yaw: n(&s["yaw"]) }, s["yaw"].is_number())
        }).collect();
        let mut spans = vec![];
        for l in m["lines"].as_array().into_iter().flatten() {
            let volts = l["voltage"].as_str().unwrap_or("").split(';').filter_map(|v| v.trim().parse::<f64>().ok()).fold(0.0, f64::max);
            let high = l["kind"] == "line";
            let points: Vec<[f64; 3]> = l["coords"].as_array().into_iter().flatten().map(|c| [n(&c[0]), -n(&c[1]), n(&c[2])]).collect();
            let way = |i: usize| {
                let to = |a: usize, b: usize| { let d = [points[b][0] - points[a][0], points[b][1] - points[a][1]]; let l = d[0].long(d[1]).max(1e-6); [d[0] / l, d[1] / l] };
                let (a, b) = (to(i.saturating_sub(1), i), to(i, (i + 1).min(points.len() - 1)));
                (a[0] + b[0]).atan2(a[1] + b[1])
            };
            let mut at = vec![];
            for (i, p) in points.iter().enumerate() {
                let on = &l["on"][i];
                if on.is_array() { at.push(Support { at: [p[0], p[1]], z: p[2], high: n(&on[1]), kind: kind(&on[0]), yaw: n(&on[2]) }); continue }
                let far = |s: &Support| (s.at[0] - p[0]).long(s.at[1] - p[1]);
                match all.iter_mut().filter(|s| far(&s.0) < 25.0).min_by(|a, b| far(&a.0).total_cmp(&far(&b.0))) {
                    Some((s, turned)) => {
                        if s.kind == Kind::Tower { s.high = s.high.max(tall(s.high, volts)) }
                        if !*turned { (s.yaw, *turned) = (way(i), true) }
                        at.push(s.clone());
                    }
                    None => at.push(Support { at: [p[0], p[1]], z: p[2], high: if high { tall(0.0, volts) } else { 10.0 }, kind: if high { Kind::Tower } else { Kind::Pole }, yaw: way(i) }),
                }
            }
            for w in at.windows(2) {
                let long = (w[1].at[0] - w[0].at[0]).long(w[1].at[1] - w[0].at[1]);
                if (1.0..=600.0).contains(&long) { spans.push(Arc::new(Span { three: !(high && w.iter().all(|s| s.kind == Kind::Tower)), ends: [w[0].clone(), w[1].clone()] })) }
            }
        }
        Power { supports: all.into_iter().map(|s| Arc::new(s.0)).collect(), spans }
    }
}
impl Support {
    /// where the conductors hang on each kind, right of its line and up, in heights; the earth wire last
    pub fn hangs(kind: Kind) -> [[f64; 2]; 7] {
        match kind {
            Kind::Tower => [[-0.13, 0.625], [-0.16, 0.745], [-0.12, 0.865], [0.13, 0.625], [0.16, 0.745], [0.12, 0.865], [0.0, 1.0]],
            Kind::Portal => [[-0.27, 0.8], [0.0, 0.8], [0.27, 0.8], [-0.27, 0.8], [0.0, 0.8], [0.27, 0.8], [0.17, 1.0]],
            Kind::Pole => [[-0.1, 0.955], [0.034, 0.955], [0.1, 0.955], [-0.1, 0.955], [0.034, 0.955], [0.1, 0.955], [0.016, 0.81]],
        }
    }
    /// a place on it: `x` across its line, `y` up and `z` along it, in heights, when its foot is at `foot`
    pub fn spot(&self, foot: f64, [x, y, z]: [f64; 3]) -> [f64; 3] {
        let (s, c, h) = (self.yaw.sin(), self.yaw.cos(), self.high);
        [self.at[0] + (c * x + s * z) * h, foot + y * h, self.at[1] + (c * z - s * x) * h]
    }
}
impl Span {
    /// every wire, from one end to the other in short pieces: `feet`, how high the ground is at the two
    pub fn wires(&self, feet: [f64; 2]) -> Vec<([f64; 3], [f64; 3])> {
        let [a, b] = &self.ends;
        let d = [b.at[0] - a.at[0], b.at[1] - a.at[1]];
        let long = d[0].long(d[1]);
        // the sag is what makes a wire look like one
        let sag = (long * 0.035).min(6.0);
        let n = (long / 12.0).round().clamp(2.0, 16.0) as usize;
        let mut out = vec![];
        for k in if self.three { vec![0, 1, 2, 6] } else { (0..7).collect() } {
            // the same wire is on the same side of the line at both ends, whichever way what it hangs from was turned
            let hang = |s: &Support, foot: f64| { let flip = if s.yaw.sin() * d[0] + s.yaw.cos() * d[1] < 0.0 { -1.0 } else { 1.0 }; let [x, y] = Support::hangs(s.kind)[k]; s.spot(foot, [x * flip, y, 0.0]) };
            let (p, e, sag) = (hang(a, feet[0]), hang(b, feet[1]), if k == 6 { sag * 0.7 } else { sag });
            let at = |t: f64| [p[0] + (e[0] - p[0]) * t, p[1] + (e[1] - p[1]) * t - sag * 4.0 * t * (1.0 - t), p[2] + (e[2] - p[2]) * t];
            for j in 0..n { out.push((at(j as f64 / n as f64), at((j + 1) as f64 / n as f64))) }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_wire_hangs_between_its_supports() {
        let m = serde_json::json!({ "lines": [{ "kind": "line", "voltage": "500000;115000", "coords": [[0, 0, 5], [0, 100, 5], [0, 200, 6]] }], "supports": [{ "kind": "tower", "x": 2, "y": 1, "z": 5, "height_m": 26 }] });
        let p = Power::read(&m);
        assert_eq!((p.supports.len(), p.spans.len(), p.supports[0].high), (1, 2, 42.0));
        // it runs north, which is minus z here
        assert!((p.supports[0].yaw.cos() + 1.0).abs() < 1e-3);
        let w = p.spans[0].wires([5.0, 5.0]);
        assert_eq!(w.len(), 7 * 8);
        let low = w.iter().map(|w| w.0[1]).fold(f64::MAX, f64::min);
        assert!((low - (5.0 + 42.0 * 0.625 - 3.5)).abs() < 0.1, "{low}");
        assert!((w[0].0[0] - w[7].1[0]).abs() < 2.1, "on the same side at both ends");
    }
}
