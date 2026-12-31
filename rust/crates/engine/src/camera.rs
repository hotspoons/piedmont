//! The camera behind the car: `main.ts` (the chase camera) and `move/chaselook.ts`.
use crate::car::{dot, V};

pub const BACK: f64 = 7.5;
pub const UP: f64 = 2.6;
piedmont_tune::knobs! {
    /// how a car is followed
    pub struct Chase "camera", "Chase camera" in "drive" {
        back: "Distance", "x", [0.3, 5.0, 0.05], 1.0, "How far behind the car, relative to the car's own setting.";
        up: "Height", "x", [0.3, 5.0, 0.05], 1.0, "How far above the car, relative to the car's own setting.";
        ahead: "Look ahead", "m", [0.0, 25.0, 0.5], 6.0, "How far in front of the car the camera aims.";
        lag: "Follow stiffness", "/s", [1.0, 40.0, 0.5], 8.0, "Low is loose, high is stiff.";
        roll: "Tilt with car", "/s", [0.0, 30.0, 0.5], 6.0, "How quickly the camera takes on the car's tilt.";
        after: "Recenter after", "m", [0.0, 80.0, 1.0], 12.0, "Distance driven after you stop looking around before the view swings back.";
        home: "Recenter speed", "/s", [0.0, 10.0, 0.1], 2.6, "How fast the view swings back. 0 leaves it where you turned it.";
    }
}
/// m over the wheels that it stays, whatever it is asked
const LOWEST: f64 = 0.9;
/// rad: the most it looks up
const LIMIT: f64 = std::f64::consts::FRAC_PI_4;

pub(crate) fn add(a: V, b: V, k: f64) -> V { [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k] }
pub(crate) fn cross(a: V, b: V) -> V { [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] }
pub(crate) fn unit(a: V) -> V { let l = dot(a, a).sqrt(); if l > 0.0 { a.map(|v| v / l) } else { a } }
fn about(v: V, axis: V, by: f64) -> V {
    let (s, c) = by.sin_cos();
    let (x, d) = (cross(axis, v), dot(axis, v) * (1.0 - c));
    [0, 1, 2].map(|i| v[i] * c + x[i] * s + axis[i] * d)
}

#[derive(Clone, Debug)]
pub struct Camera {
    pub chase: Chase,
    pub eye: V, pub at: V, pub up: V, pub fov: f64,
    /// the mouse's look, and the stick's, which comes home when let go
    pub yaw: f64, pub pitch: f64, stick: [f64; 2], /** m driven since the mouse let go of it */ run: f64,
    /// next picture it is simply there
    pub snap: bool,
    /// somebody else (a program's `api.camera`) says where it is
    pub taken: bool,
    /// what speed does to it (speed.rs)
    pub felt: crate::speed::Felt,
}
impl Default for Camera { fn default() -> Self { Camera { chase: Chase::default(), eye: [0.0, 3.0, 0.0], at: [1.0, 3.0, 0.0], up: [0.0, 1.0, 0.0], fov: 60.0, yaw: 0.0, pitch: 0.0, stick: [0.0; 2], run: 0.0, snap: true, taken: false, felt: Default::default() } } }
/// what it follows
pub struct Seen { pub pos: V, pub forward: V, pub right: V, pub back: f64, pub up: f64 }

/// its height over the car for a pitch, and how far it tilts up once it can go no lower
pub fn chase_look(pitch: f64, up: f64) -> (f64, f64) {
    let p = pitch.clamp(-LIMIT, 0.8);
    let (low, height) = (LOWEST.min(up), up + p.tan() * 4.0);
    if height >= low { return (height, 0.0) }
    let stop = ((low - up) / 4.0).atan();
    (low, LIMIT * ((stop - p) / (stop + LIMIT).max(1e-3)))
}
impl Camera {
    /// as it is looked through: where it looks, its up, and its lens. Whoever draws asks this; the game goes by the camera itself.
    pub fn seen(&self) -> (V, V, f64) { self.felt.seen(self.eye, self.at, self.up, self.fov) }
    /// how far round (to the left) and down one looks from straight behind the car, rad: its weapons point there
    pub fn look(&self) -> [f64; 2] { [self.yaw + self.stick[0], (self.pitch + self.stick[1]).clamp(-0.8, 0.8)] }
    /// Looking round the car, and back: `session/looksettle.ts`. Once it has driven on a little the view swings home.
    pub fn settle(&mut self, speed: f64, holding: bool, dt: f64) {
        let Chase { after, home, .. } = self.chase;
        if holding || (self.yaw == 0.0 && self.pitch == 0.0) { self.run = 0.0; return }
        let s = speed.abs();
        self.run += s * dt;
        if self.run < after { return }
        // the short way round, however often it was turned
        self.yaw -= (self.yaw / std::f64::consts::TAU).round() * std::f64::consts::TAU;
        let k = 1.0 - (-home * (s / 9.0).min(1.0) * (0.15 + (self.run - after) / 10.0).min(1.0) * dt).exp();
        (self.yaw, self.pitch) = (self.yaw * (1.0 - k), self.pitch * (1.0 - k));
        if self.yaw.abs() < 1e-3 && self.pitch.abs() < 1e-3 { (self.yaw, self.pitch) = (0.0, 0.0) }
    }
    /// the stick's look comes home when it is let go
    fn lean(&mut self, look: [f64; 2], low: f64, dt: f64) -> [f64; 2] {
        let on = look != [0.0; 2];
        let to = [-look[0] * std::f64::consts::PI * 0.85, look[1] * if look[1] < 0.0 { low } else { 0.6 }];
        let k = 1.0 - (-(if on { 14.0 } else { 6.0 }) * dt).exp();
        for i in 0..2 { self.stick[i] += (if on { to[i] } else { 0.0 } - self.stick[i]) * k; if self.stick[i].abs() < 1e-3 { self.stick[i] = 0.0 } }
        [self.yaw + self.stick[0], (self.pitch + self.stick[1]).clamp(-0.8, 0.8)]
    }
    /// From the driver's seat; `eye`: ahead of the middle of the car, up, and to the right. The head leans with the car, though not all the way.
    pub fn seat(&mut self, c: &Seen, eye: V, look: [f64; 2], dt: f64) {
        let [yaw, pitch] = self.lean(look, 0.6, dt);
        let over = unit(cross(c.right, c.forward));
        let up = unit(add([0.0, 1.0, 0.0].map(|v| v * 0.4), over, 0.6));
        self.eye = add(add(add(c.pos, up, eye[1]), c.forward, eye[0]), c.right, eye[2]);
        self.at = add(add(self.eye, about(c.forward, up, yaw), 30.0), up, -pitch.tan() * 30.0 + 0.6);
        (self.up, self.snap) = (up, false);
    }
    pub fn follow(&mut self, c: &Seen, look: [f64; 2], dt: f64, ground: &dyn Fn(f64, f64) -> Option<f64>) {
        let k = |lag: f64| 1.0 - (-lag * dt).exp();
        let (chase, c) = (self.chase, &Seen { back: c.back * self.chase.back, up: c.up * self.chase.up, ..*c });
        // its up is the car's: on its side or in a loop it goes round with it
        let roll = if self.snap { 1.0 } else { k(chase.roll) };
        let want = add(self.up, add(unit(cross(c.right, c.forward)), self.up, -1.0), roll);
        if dot(want, want) > 1e-4 { self.up = unit(want) }
        let up = self.up;
        let [yaw, pitch] = self.lean(look, LIMIT, dt);
        let (height, tilt) = chase_look(pitch, c.up);
        let mut want = add(add(c.pos, about(c.forward, up, yaw), -c.back), up, height);
        let level = up[1] > 0.5;
        if let Some(g) = level.then(|| ground(want[0], want[2])).flatten() { want[1] = want[1].max(g + 1.2) }
        self.eye = add(self.eye, add(want, self.eye, -1.0), if self.snap { 1.0 } else { k(chase.lag) });
        // never under the road, and never under the car
        let under = LOWEST.min(c.up) - dot(add(self.eye, c.pos, -1.0), up);
        if under > 0.0 { self.eye = add(self.eye, up, under) }
        if let Some(g) = level.then(|| ground(self.eye[0], self.eye[2])).flatten() { self.eye[1] = self.eye[1].max(g + 0.6) }
        self.snap = false;
        let on_car = (self.stick[0].abs() / 0.35).min(1.0);
        self.at = add(add(c.pos, c.forward, chase.ahead * (1.0 - on_car)), up, 1.0);
        if tilt > 0.0 {
            let d = add(self.at, self.eye, -1.0);
            let rise = dot(d, up);
            let flat = add(d, up, -rise);
            let l = dot(flat, flat).sqrt();
            let was = rise.atan2(l);
            self.at = add(add(self.eye, flat, 1.0), up, was.max(LIMIT.min(was + tilt)).tan() * l);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn seen(x: f64) -> Seen { Seen { pos: [x, 0.0, 0.0], forward: [1.0, 0.0, 0.0], right: [0.0, 0.0, 1.0], back: BACK, up: UP } }
    #[test]
    fn behind_and_above_and_it_lags() {
        let mut c = Camera::default();
        c.follow(&seen(0.0), [0.0; 2], 1.0 / 60.0, &|_, _| None);
        assert!((c.eye[0] + BACK).abs() < 1e-9 && (c.eye[1] - UP).abs() < 1e-9 && c.at[0] == c.chase.ahead);
        c.follow(&seen(1.0), [0.0; 2], 1.0 / 60.0, &|_, _| None);
        assert!(c.eye[0] > -BACK && c.eye[0] < 1.0 - BACK);
    }
    #[test]
    fn every_knob_changes_what_is_seen() {
        let mut s = String::new();
        assert_eq!(piedmont_tune::faults(&mut Chase::default()), Vec::<String>::new());
        let drive = |k: &Chase| {
            let mut c = Camera { chase: *k, yaw: 1.0, ..Camera::default() };
            (0..200).map(|i| { let a = f64::from(i) * 0.01; c.settle(15.0, false, 1.0 / 60.0); c.follow(&Seen { right: [0.0, a.sin(), a.cos()], ..seen(f64::from(i) * 0.25) }, [0.0; 2], 1.0 / 60.0, &|_, _| None); format!("{:?}{:?}{:?}", c.eye, c.at, c.up) }).collect::<String>()
        };
        s.push_str(&piedmont_tune::idle(&Chase::default(), drive).join(" "));
        assert_eq!(s, "");
    }
    #[test]
    fn a_look_round_comes_home_and_a_driver_sees_the_road() {
        let mut c = Camera { yaw: 2.0, ..Camera::default() };
        for _ in 0..600 { c.settle(0.0, false, 1.0 / 60.0) }
        assert_eq!(c.yaw, 2.0);
        for _ in 0..600 { c.settle(15.0, false, 1.0 / 60.0) }
        assert_eq!(c.yaw, 0.0);
        c.seat(&seen(5.0), [0.35, 1.5, -0.38], [0.0; 2], 1.0 / 60.0);
        assert!((c.eye[0] - 5.35).abs() < 1e-9 && (c.eye[1] - 1.5).abs() < 1e-9 && (c.eye[2] + 0.38).abs() < 1e-9 && c.at[0] > 35.0);
        // the stick to the right looks to the right, which is south here
        for _ in 0..60 { c.seat(&seen(5.0), [0.35, 1.5, -0.38], [0.5, 0.0], 1.0 / 60.0) }
        assert!(c.at[2] > 25.0, "{:?}", c.at);
    }
    #[test]
    fn over_a_hill_and_never_in_it() {
        let mut c = Camera::default();
        c.follow(&seen(0.0), [0.0; 2], 1.0 / 60.0, &|_, _| Some(5.0));
        assert!((c.eye[1] - 6.2).abs() < 1e-9);
        c.pitch = -0.8;
        for _ in 0..200 { c.follow(&seen(0.0), [0.0; 2], 1.0 / 60.0, &|_, _| None) }
        assert!((c.eye[1] - LOWEST).abs() < 1e-3 && c.at[1] > 1.0);
    }
}
