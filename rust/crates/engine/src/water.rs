//! Is there water here, how high does it stand and how deep is it: `world/waterindex.ts`. Site metres: x east, y north.
//! Not here: the earth's roundness over a great lake, the sea of a map that has one, and waves.
use crate::modes::Water;
use piedmont_core::jsmath::hypot;
use serde_json::Value;
use std::collections::HashMap;

const CELL: f64 = 64.0;
/// `WATER_DEPTH` in tuning.ts: how high a stream stands over its bed
const STANDS: f64 = 0.25;
enum Item { Area { ring: Vec<[f64; 2]>, z: f64 }, Line { a: [f64; 3], b: [f64; 3], half: [f64; 2] } }
#[derive(Default)]
pub struct Waters { items: Vec<Item>, grid: HashMap<(i32, i32), Vec<u32>> }
impl Waters {
    /// `m`: the manifest's `water`
    pub fn read(m: &Value) -> Self {
        let mut w = Waters::default();
        let n = |v: &Value| v.as_f64().unwrap_or(0.0);
        for a in m["areas"].as_array().into_iter().flatten() {
            let ring: Vec<[f64; 2]> = a["ring"].as_array().into_iter().flatten().map(|p| [n(&p[0]), n(&p[1])]).collect();
            if ring.len() < 3 { continue }
            let edge = |f: fn(f64, f64) -> f64, k: usize, o: f64| ring.iter().map(|p| p[k]).fold(o, f);
            let (lo, hi) = ([0, 1].map(|k| edge(f64::min, k, f64::INFINITY)), [0, 1].map(|k| edge(f64::max, k, f64::NEG_INFINITY)));
            w.put(Item::Area { ring, z: n(&a["z"]) }, lo, hi);
        }
        for l in m["lines"].as_array().into_iter().flatten().filter(|l| l["culvert"] != true) {
            let p: Vec<&Value> = l["pts"].as_array().into_iter().flatten().collect();
            let half = |v: &Value| 0.3f64.max(v[3].as_f64().unwrap_or(n(&l["width_m"])) / 2.0);
            for s in p.windows(2) {
                let ([a, b], half) = ([s[0], s[1]].map(|v| [n(&v[0]), n(&v[1]), n(&v[2])]), [half(s[0]), half(s[1])]);
                let r = half[0].max(half[1]);
                w.put(Item::Line { a, b, half }, [0, 1].map(|k| a[k].min(b[k]) - r), [0, 1].map(|k| a[k].max(b[k]) + r));
            }
        }
        w
    }
    fn put(&mut self, i: Item, lo: [f64; 2], hi: [f64; 2]) {
        let (n, c) = (self.items.len() as u32, |v: f64| (v / CELL).floor() as i32);
        for x in c(lo[0])..=c(hi[0]) { for y in c(lo[1])..=c(hi[1]) { self.grid.entry((x, y)).or_default().push(n) } }
        self.items.push(i);
    }
    pub fn at(&self, x: f64, y: f64) -> Option<Water> {
        let mut best: Option<Water> = None;
        let mut deeper = |y: f64, depth: f64| if best.is_none_or(|b| depth > b.depth) { best = Some(Water { y, depth, under: false }) };
        for i in self.grid.get(&((x / CELL).floor() as i32, (y / CELL).floor() as i32)).into_iter().flatten() {
            match &self.items[*i as usize] {
                Item::Area { ring, z } => {
                    // how far inside, by the nearest bank
                    let (mut inside, mut d) = (false, f64::INFINITY);
                    for i in 0..ring.len() {
                        let ([bx, by], [ax, ay]) = (ring[i], ring[(i + ring.len() - 1) % ring.len()]);
                        if (ay > y) != (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax { inside = !inside }
                        d = d.min(near(x, y, [ax, ay], [bx, by]).0);
                    }
                    if inside { deeper(z + STANDS * 0.5, 3f64.min(d * 0.5)) }
                }
                Item::Line { a, b, half } => {
                    let (d, t) = near(x, y, [a[0], a[1]], [b[0], b[1]]);
                    let h = half[0] + (half[1] - half[0]) * t;
                    if d < h { deeper(a[2] + (b[2] - a[2]) * t + STANDS, 2.5f64.min(h * 0.25) * (1.0 - (d / h) * (d / h))) }
                }
            }
        }
        best
    }
}
fn near(x: f64, y: f64, a: [f64; 2], b: [f64; 2]) -> (f64, f64) {
    let (dx, dy) = (b[0] - a[0], b[1] - a[1]);
    let l = dx * dx + dy * dy;
    let t = (((x - a[0]) * dx + (y - a[1]) * dy) / if l == 0.0 { 1.0 } else { l }).clamp(0.0, 1.0);
    (hypot(x - a[0] - dx * t, y - a[1] - dy * t), t)
}
#[test]
fn a_pond_and_a_stream() {
    let w = Waters::read(&serde_json::json!({ "areas": [{ "ring": [[0, 0], [40, 0], [40, 40], [0, 40]], "z": 5 }], "lines": [{ "pts": [[100, 0, 1, 8], [200, 0, 2, 8]], "width_m": 3 }, { "culvert": true, "pts": [[0, 100, 1], [9, 100, 1]], "width_m": 3 }] }));
    assert_eq!(w.at(4.0, 20.0), Some(Water { y: 5.125, depth: 2.0, under: false }));
    assert_eq!(w.at(150.0, 0.0), Some(Water { y: 1.75, depth: 1.0, under: false }));
    assert!(w.at(150.0, 5.0).is_none() && w.at(5.0, 100.0).is_none() && w.at(-1.0, 20.0).is_none());
}
