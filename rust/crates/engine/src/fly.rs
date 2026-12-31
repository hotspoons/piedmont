//! The camera with nobody under it: `move/fly.ts`. W A S D move it over the land, R and F raise and lower it, Q and E
//! turn it, T and G go nearer and further, Shift is for haste. It goes the faster the further off what it looks at is.
use crate::{camera::{add, cross, unit}, car::{dot, V}, input::Input};

piedmont_tune::knobs! {
    /// how the camera flies when nobody is under it
    pub struct Flying "fly", "Free camera" in "fly" {
        speed: "Speed", "/s", [0.05, 5.0, 0.05], 0.8, "Per second, relative to the distance of what the camera looks at.";
        speed_floor: "Minimum speed distance", "m", [1.0, 200.0, 1.0], 12.0, "Closer than this, the camera gets no slower.";
        sprint: "Sprint multiplier", "x", [1.0, 20.0, 0.5], 3.0, "While Shift is held.";
        lift: "Vertical speed", "/s", [0.05, 5.0, 0.05], 0.6, "Per second, relative to the distance of what the camera looks at.";
        lift_floor: "Minimum vertical distance", "m", [1.0, 400.0, 1.0], 60.0, "Closer than this, it rises no slower.";
        zoom: "Zoom speed", "/s", [0.1, 5.0, 0.05], 0.9, "With T and G.";
        look: "Turn speed", "rad/s", [0.1, 6.0, 0.1], 1.2, "With Q and E.";
    }
}
/// m over the ground at least
const LOW: f64 = 1.0;
/// rad: never quite straight up or down
const STEEP: f64 = 1.45;

pub struct Fly { pub eye: V, /** what it looks at, which says how fast it goes */ pub at: V, ground: Option<f64> }
impl Fly {
    /// from where a picture was taken, the way it looked
    pub fn from(eye: V, at: V) -> Fly { Fly { eye, at: add(eye, unit(add(at, eye, -1.0)), 25.0), ground: None } }
    /// the way it looks on the flat: 0 north, growing to the east
    pub fn yaw(&self) -> f64 { (self.at[0] - self.eye[0]).atan2(self.eye[2] - self.at[2]) }
    fn look(&mut self, yaw: f64, pitch: f64) {
        let d = add(self.at, self.eye, -1.0);
        let l = dot(d, d).sqrt().max(1e-6);
        let up = (d[1] / l).clamp(-1.0, 1.0).asin();
        let (way, up) = (self.yaw() + yaw, (up + pitch).clamp(-STEEP, STEEP));
        self.at = add(self.eye, [way.sin() * up.cos(), up.sin(), -way.cos() * up.cos()], l);
    }
    pub fn go(&mut self, k: &Flying, i: &Input, dt: f64, ground: &dyn Fn(f64, f64) -> Option<f64>) {
        let d = dt.min(0.1);
        let on = |a: &str, b: &str| if i.is_down(a) || i.is_down(b) { 1.0 } else { 0.0 };
        let haste = d * if on("ShiftLeft", "ShiftRight") > 0.0 { k.sprint } else { 1.0 };
        let (stick, eyes, drag) = (i.moves(), i.look(), i.dragged());
        let ahead = on("KeyW", "ArrowUp") - on("KeyS", "ArrowDown") + stick[1];
        let side = on("KeyD", "ArrowRight") - on("KeyA", "ArrowLeft") + stick[0];
        let lift = on("KeyR", "KeyR") - on("KeyF", "KeyF") + stick[2];
        let zoom = on("KeyG", "KeyG") - on("KeyT", "KeyT");
        self.look((on("KeyE", "KeyE") - on("KeyQ", "KeyQ")) * k.look * haste + eyes[0] * 2.0 * d + drag[0] * 0.0035, eyes[1] * 1.5 * d + drag[1] * 0.0035);
        if zoom != 0.0 { self.eye = add(self.at, add(self.eye, self.at, -1.0), (zoom * k.zoom * haste).exp()) }
        let off = add(self.at, self.eye, -1.0);
        let far = dot(off, off).sqrt();
        let mut by = [0.0, lift * far.max(k.lift_floor) * k.lift * haste, 0.0];
        if ahead != 0.0 || side != 0.0 {
            let (s, c) = self.yaw().sin_cos();
            let step = far.max(k.speed_floor) * k.speed * haste;
            by = add(add(by, [s, 0.0, -c], ahead * step), [c, 0.0, s], side * step);
        }
        self.shift(by);
        // over a ridge it goes up with the land, and the way it looks stays as it is
        let now = ground(self.eye[0], self.eye[2]);
        if let (Some(g), Some(was)) = (now, self.ground) { if (g - was).abs() < 100.0 { self.shift([0.0, g - was, 0.0]) } }
        self.ground = now;
        if let Some(g) = now { if self.eye[1] < g + LOW { self.shift([0.0, g + LOW - self.eye[1], 0.0]) } }
    }
    fn shift(&mut self, by: V) { self.eye = add(self.eye, by, 1.0); self.at = add(self.at, by, 1.0) }
    pub fn up(&self) -> V { let d = unit(add(self.at, self.eye, -1.0)); unit(cross(cross(d, [0.0, 1.0, 0.0]), d)) }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn every_knob_changes_the_flight() {
        assert_eq!(piedmont_tune::faults(&mut Flying::default()), Vec::<String>::new());
        let fly = |k: &Flying| {
            // (from far off and from near by: the slowest there is counts only there)
            [2.0, 500.0].map(|far| ["KeyW", "KeyR", "KeyG", "KeyE"].map(|key| {
                let mut f = Fly { eye: [0.0; 3], at: [0.0, 0.0, -far], ground: None };
                let mut i = Input::default();
                i.press(key);
                i.press("ShiftLeft");
                f.go(k, &i, 1.0 / 60.0, &|_, _| None);
                format!("{:?}{:?}", f.eye, f.at)
            }).concat()).concat()
        };
        assert_eq!(piedmont_tune::idle(&Flying::default(), fly), Vec::<&str>::new());
    }
    #[test]
    fn it_flies_over_a_hill_and_looks_the_same_way() {
        let mut f = Fly::from([0.0, 5.0, 0.0], [0.0, 5.0, -10.0]);
        let mut i = Input::default();
        i.press("KeyW");
        for _ in 0..60 { f.go(&Flying::default(), &i, 1.0 / 60.0, &|_, z| Some(-z)) }
        // north, and as much higher as the land is
        assert!(f.eye[2] < -15.0 && (f.eye[1] - 5.0 + f.eye[2]).abs() < 0.5 && (f.at[1] - f.eye[1]).abs() < 1e-9 && f.yaw().abs() < 1e-9, "{:?}", f.eye);
        i.let_go();
        i.press("KeyF");
        for _ in 0..600 { f.go(&Flying::default(), &i, 1.0 / 60.0, &|_, _| Some(20.0)) }
        assert!((f.eye[1] - 21.0).abs() < 1e-9);
        i.drag = [0.0, -5000.0];
        f.go(&Flying::default(), &i, 1.0 / 60.0, &|_, _| None);
        assert!(f.at[1] - f.eye[1] > 24.0 && f.yaw().abs() < 1e-6);
    }
}
