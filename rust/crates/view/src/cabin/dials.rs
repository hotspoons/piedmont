//! Round dials: a face with its strokes and numbers, a ring round it, and a needle that is a part of its own. Where a needle
//! points is worked out by the same line that drew the strokes, so that the two cannot disagree.
use super::kit::{tilt, Flat, Kit, Stuff, FACE, MARK, NEEDLE, RUBBER};
use piedmont_engine::car::{Quat, V};

/// `sweep`: where its first and its last stroke are, rad from straight up, the way a clock goes
#[derive(Clone, Copy, Debug)]
pub struct Dial { pub at: V, pub face: Quat, pub part: usize, pub range: [f64; 2], pub sweep: [f64; 2] }
impl Dial {
    /// where a value is on the face, rad from straight up; past either end the needle rests against its pin
    pub fn angle(&self, v: f64) -> f64 { angle(self.range, self.sweep, v) }
    /// the needle for a value
    pub fn turn(&self, v: f64) -> Quat { super::kit::then(self.face, tilt(-self.angle(v))) }
}
fn angle([lo, hi]: [f64; 2], [a, b]: [f64; 2], v: f64) -> f64 { a + (b - a) * ((v - lo) / (hi - lo)).clamp(-0.02, 1.02) }
/// how a dial is drawn. `step`: between two numbers; `parts`: strokes to each of these; `shown`: what the numbers are divided by; `red`: from there on it is too much
pub struct Look<'a> { pub r: f64, pub range: [f64; 2], pub sweep: [f64; 2], pub step: f64, pub parts: usize, pub shown: f64, pub red: Option<f64>, pub name: &'a str, pub face: Stuff, pub mark: Stuff, pub needle: Stuff, /** how large the numbers are, of its radius */ pub digits: f64 }
impl Default for Look<'_> { fn default() -> Self { Look { r: 0.05, range: [0.0, 1.0], sweep: [-2.2, 2.2], step: 1.0, parts: 2, shown: 1.0, red: None, name: "", face: FACE, mark: MARK, needle: NEEDLE, digits: 0.17 } } }

pub fn dial(k: &mut Kit, f: &Flat, l: &Look) -> Dial {
    let r = l.r;
    k.disc(&l.face, f, [0.0, 0.0], r, 40);
    let over = f.over(0.0008);
    let put = |a: f64, d: f64| [a.sin() * d, a.cos() * d];
    let n = ((l.range[1] - l.range[0]) / l.step).round() as usize;
    for i in 0..=n * l.parts {
        let v = l.range[0] + l.step * i as f64 / l.parts as f64;
        let (a, large) = (angle(l.range, l.sweep, v), i % l.parts == 0);
        let red = l.red.is_some_and(|x| v >= x - 1e-9);
        k.stroke(if red { &l.needle } else { &l.mark }, &over, put(a, r * if large { 0.80 } else { 0.87 }), put(a, r * 0.95), r * if large { 0.032 } else { 0.018 });
        if large { k.write(&l.mark, &over, put(a, r * 0.62), r * l.digits, &format!("{}", (v / l.shown).round())) }
    }
    if !l.name.is_empty() { k.write(&l.mark, &over, [0.0, -r * 0.42], r * 0.13, l.name) }
    let face = f.turn();
    let from = [0.0; 3];
    let part = k.moves(f.over(0.003).at, face, |k| {
        let f = Flat { at: from, u: [1.0, 0.0, 0.0], v: [0.0, 1.0, 0.0], n: [0.0, 0.0, 1.0] };
        k.fill(&l.needle, &f, &[[-r * 0.035, -r * 0.2], [r * 0.035, -r * 0.2], [r * 0.012, r * 0.86], [-r * 0.012, r * 0.86]]);
        k.lathe(&RUBBER, [0.0; 3], [0.0, 0.0, 1.0], &[[r * 0.11, 0.0], [r * 0.10, 0.003], [0.0, 0.0035]], 16);
    });
    Dial { at: f.over(0.003).at, face, part, range: l.range, sweep: l.sweep }
}

#[cfg(test)]
mod tests {
    use super::*;
    use piedmont_engine::car::turn;
    #[test]
    fn a_needle_points_at_the_stroke_of_its_value() {
        let mut k = Kit::new([-1.0, 0.0, 0.0]);
        let f = Flat::back([0.0; 3], 0.3);
        let d = dial(&mut k, &f, &Look { r: 0.05, range: [0.0, 100.0], step: 20.0, ..Look::default() });
        for v in [0.0, 20.0, 50.0, 100.0] {
            let tip = turn(d.turn(v), [0.0, 1.0, 0.0]);
            let a = d.angle(v);
            let want = [0, 1, 2].map(|i| f.u[i] * a.sin() + f.v[i] * a.cos());
            assert!((0..3).all(|i| (tip[i] - want[i]).abs() < 1e-9), "{v}: {tip:?} {want:?}");
        }
        assert!(d.angle(1e6) < d.sweep[1] + 0.1 && d.angle(-5.0) >= d.sweep[0] - 0.1);
    }
}
