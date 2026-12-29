//! What is seen on the way to a far place: steeply up until one looks down on the map, over it, and down again as the
//! ground there comes. How long that takes goes by how far it is. Whatever the ground does, the picture never stands: who
//! has arrived over the place and must wait sinks on, slower and slower, and turns a little.
use super::lens::turn;
use piedmont_engine::camera::Camera;

type V = [f64; 3];
/// s: the shortest way and the longest, without coming down at the end, and m that take a second more
const LASTS: [f64; 2] = [2.1, 3.5];
const PACE: f64 = 13_000.0;
/// m over the ground: how high it goes for each metre of the way, at least and at most; and where one waits for what is not there yet
const HIGH: f64 = 0.3;
const TOPS: [f64; 2] = [700.0, 4500.0];
const WAITS: f64 = 220.0;
/// rad: how one looks down on the way, and over the place
const DOWN: [f64; 2] = [-1.36, -1.05];
/// s: from there to behind whatever the player is in
pub const LANDS: f64 = 1.7;

fn mix(a: f64, b: f64, k: f64) -> f64 { a + (b - a) * k }
/// 0 to 1, without a jerk at either end
fn soft(t: f64) -> f64 { let t = t.clamp(0.0, 1.0); t * t * t * (t * (t * 6.0 - 15.0) + 10.0) }

/// `yaw`: from east to south
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Pose { pub eye: V, pub yaw: f64, pub pitch: f64 }
impl Pose {
    pub fn of(c: &Camera) -> Pose {
        let d = [0, 1, 2].map(|i| c.at[i] - c.eye[i]);
        Pose { eye: c.eye, yaw: d[2].atan2(d[0]), pitch: d[1].atan2(d[0].hypot(d[2])) }
    }
    pub fn set(&self, c: &mut Camera) {
        let ((s, k), (up, flat)) = (self.yaw.sin_cos(), self.pitch.sin_cos());
        (c.eye, c.at, c.up) = (self.eye, [self.eye[0] + k * flat * 20.0, self.eye[1] + up * 20.0, self.eye[2] + s * flat * 20.0], [-k * up, flat, -s * up]);
    }
}
pub struct Flight { from: Pose, /** m: how high the ground is where it began, and where it goes to as far as that is known */ low: f64, base: f64, to: [f64; 2], way: f64, top: f64, /** s */ all: f64 }
impl Flight {
    /// `low`: how high the ground is there; `to`: metres east and south
    pub fn new(from: Pose, low: f64, to: [f64; 2]) -> Flight {
        let d = [to[0] - from.eye[0], to[1] - from.eye[2]];
        let far = d[0].hypot(d[1]);
        Flight { from, low, base: low, to, way: if far < 50.0 { from.yaw } else { d[1].atan2(d[0]) }, top: (far * HIGH).clamp(TOPS[0], TOPS[1]).max(from.eye[1] - low), all: (LASTS[0] + far / PACE).min(LASTS[1]) }
    }
    /// it goes to a place beside the one it was to go to
    pub fn aim(&mut self, to: [f64; 2]) { self.to = to }
    /// has it come as far as it goes by itself?
    pub fn over(&self, t: f64) -> bool { t >= self.all * 0.92 }
    /// `t`: s since it began; `ground`: how high it is at the place, once that is known
    pub fn pose(&mut self, t: f64, dt: f64, ground: Option<f64>) -> Pose {
        if let Some(g) = ground { self.base = mix(self.base, g, 1.0 - (-1.5 * dt).exp()) }
        let (up, across) = (soft(t / (self.all * 0.45)), soft((t - self.all * 0.2) / (self.all * 0.8)));
        let x = ((t / self.all - 0.55) / 0.45).max(0.0);
        let down = x * x / (1.0 + x * x);
        // (by its logarithm: a hill of the same height goes by as fast near the ground as high up)
        let high = (mix((self.from.eye[1] - self.low).max(2.0).ln(), self.top.ln(), up) + (WAITS / self.top).min(1.0).ln() * down).exp();
        let late = (t - self.all).max(0.0);
        let yaw = self.from.yaw + turn(self.from.yaw, self.way) * soft(t / (self.all * 0.5)) + 0.04 * (late - 1.0 + (-late).exp());
        let pitch = mix(mix(self.from.pitch, DOWN[0], up), DOWN[1], down);
        // the place comes to the middle of the picture
        let back = high / (-pitch).max(0.5).tan() * across;
        let end = [self.to[0] - yaw.cos() * back, self.to[1] - yaw.sin() * back];
        Pose { eye: [mix(self.from.eye[0], end[0], across), mix(self.low, self.base, across) + high, mix(self.from.eye[2], end[1], across)], yaw, pitch }
    }
    /// from where it is now to how the game sees it, `k` of the way
    pub fn land(&self, p: Pose, to: Pose, k: f64) -> Pose {
        if k >= 1.0 { return to }
        let k = soft(k);
        let high = |p: &Pose| (p.eye[1] - self.base).max(1.0).ln();
        // (in a straight line: the nearer the ground, the slower it goes sideways as well)
        let (from, end, now) = (high(&p).exp(), high(&to).exp(), mix(high(&p), high(&to), k).exp());
        let along = if (from - end).abs() < 1.0 { k } else { (from - now) / (from - end) };
        Pose { eye: [mix(p.eye[0], to.eye[0], along), self.base + now, mix(p.eye[2], to.eye[2], along)], yaw: p.yaw + turn(p.yaw, to.yaw) * k, pitch: mix(p.pitch, to.pitch, k) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const DT: f64 = 1.0 / 60.0;
    fn begin(far: f64) -> Flight { Flight::new(Pose { eye: [0.0, 43.0, 0.0], yaw: 2.0, pitch: -0.1 }, 40.0, [far * 0.6, far * 0.8]) }
    #[test]
    fn it_neither_jumps_nor_stands() {
        for far in [1000.0, 6000.0, 19_000.0, 60_000.0] {
            let mut f = begin(far);
            let mut was = f.pose(0.0, DT, None);
            assert!((was.eye[1] - 43.0).abs() < 1e-6 && was.eye[0].abs() < 1e-6 && was.yaw == 2.0);
            let mut most = 0f64;
            for i in 1..60 * 40 {
                let t = f64::from(i) * DT;
                let p = f.pose(t, DT, (t > 3.0).then_some(12.0));
                let gone = (0..3).map(|i| (p.eye[i] - was.eye[i]).powi(2)).sum::<f64>().sqrt();
                // what one sees goes by as fast as one goes for how high one is
                let high = p.eye[1] - 40.0;
                most = most.max(gone / DT / high.max(3.0));
                assert!((p.yaw - was.yaw).abs() < 0.08 && (p.pitch - was.pitch).abs() < 0.08 && gone / DT > if i < 10 { 0.0 } else { 1.0 }, "{far} m, {t:.2} s: {was:?} {p:?}");
                was = p;
            }
            assert!(most < 12.0, "{far} m: {most} heights a second");
            // it waits over the place, which is in the middle of the picture
            let l = (p_high(&was)) / (-was.pitch).tan();
            assert!((was.eye[0] + was.yaw.cos() * l - far * 0.6).abs() < 6.0 && (was.eye[2] + was.yaw.sin() * l - far * 0.8).abs() < 6.0, "{was:?}");
        }
    }
    fn p_high(p: &Pose) -> f64 { p.eye[1] - 12.0 }
    #[test]
    fn it_ends_as_the_game_sees_it() {
        let mut f = begin(9000.0);
        for i in 0..400 { f.pose(f64::from(i) * DT, DT, Some(12.0)); }
        let p = f.pose(6.7, DT, Some(12.0));
        let to = Pose { eye: [5400.0, 15.0, 7190.0], yaw: -2.5, pitch: -0.12 };
        assert_eq!((f.land(p, to, 0.0), f.land(p, to, 1.0)), (Pose { eye: f.land(p, to, 0.0).eye, ..p }, to));
        let near = f.land(p, to, 0.999);
        assert!((0..3).all(|i| (near.eye[i] - to.eye[i]).abs() < 0.05) && turn(near.yaw, to.yaw).abs() < 1e-3);
        // never under the ground
        assert!((0..=100).all(|i| f.land(p, to, f64::from(i) / 100.0).eye[1] > 12.9));
        let mut c = Camera::default();
        to.set(&mut c);
        let q = Pose::of(&c);
        assert!((q.yaw - to.yaw).abs() < 1e-9 && (q.pitch - to.pitch).abs() < 1e-9 && c.up[1] > 0.9);
    }
    #[test]
    fn the_farther_the_longer() { assert!([500.0, 1000.0, 9000.0, 16_000.0].windows(2).all(|w| begin(w[0]).all < begin(w[1]).all) && begin(500.0).all * 0.92 + LANDS >= 2.0 && begin(1e6).all * 0.92 + LANDS <= 5.0) }
}
