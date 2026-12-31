//! What speed looks like (`move/speedfeel.ts`): the view widens, the camera is left behind by a hard push and catches up, and
//! low and fast, or on the burner, it trembles. It is told how fast whatever the player is in goes, and knows no jet from a car.
//!
//! Nobody has it who did not ask: `much` is 0 until whoever holds the window sets it, so no picture and no recorded run is
//! another for it. The game goes on without knowing: it is on the camera only where that is looked through (`Camera::seen`).
use crate::{camera::{add, cross, unit}, car::{dot, hypot3, V}, World};

piedmont_tune::knobs! {
    /// how much of it there is for a player who has all of it
    pub struct Speed "speed", "Sense of speed" in "speed" {
        wide: "View widens", "°", [0.0, 40.0, 1.0], 16.0, "How much wider the view gets, all of it at a jet's speed with the burner lit. 0 is never.";
        shake: "View trembles", "x", [0.0, 4.0, 0.1], 1.0, "How much the view trembles when low and fast or with the burner lit. 0 is not at all.";
        from: "Begins at", "m/s", [20.0, 150.0, 5.0], 45.0, "Slower than this nothing changes: driving in town looks as it always does.";
        full: "All of it at", "m/s", [160.0, 600.0, 10.0], 330.0, "The speed at which the view is as wide as it gets.";
    }
}
/// `speed`: m/s, whichever way; `lit`: the burner is on and answers; `height`: m over the ground; `much`: what the vehicle's own file says (`camera.feel`)
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Going { pub speed: f64, pub lit: bool, pub height: f64, pub much: f64 }

#[derive(Clone, Copy, Debug)]
pub struct Felt {
    /// how much of it the player wants, 0 to 1
    pub much: f64, pub knobs: Speed,
    /// degrees the view is wider by, times as far back as the camera would be, and degrees of tremble
    pub wide: f64, pub back: f64, pub tremble: f64,
    /// the game is paused, and so is the tremble
    still: bool, was: Option<f64>, push: f64, t: f64,
}
impl Default for Felt { fn default() -> Self { Felt { much: 0.0, knobs: Speed::default(), wide: 0.0, back: 1.0, tremble: 0.0, still: false, was: None, push: 0.0, t: 0.0 } } }

fn smooth(x: f64, a: f64, b: f64) -> f64 { let t = ((x - a) / (b - a)).clamp(0.0, 1.0); t * t * (3.0 - 2.0 * t) }

impl Felt {
    /// none: nothing that moves is being followed
    pub fn step(&mut self, dt: f64, g: Option<Going>) {
        if dt <= 0.0 { return }
        if self.much <= 0.0 { *self = Felt { much: 0.0, knobs: self.knobs, ..Felt::default() }; return }
        self.t += dt;
        let Speed { wide, shake, from, full } = self.knobs;
        let (speed, much) = (g.map_or(0.0, |g| g.speed), self.much * g.map_or(1.0, |g| g.much));
        // (a change of vehicle is not a push)
        let pushed = self.was.map(|w| speed - w).filter(|d| d.abs() <= 60.0 * dt + 4.0).map_or(0.0, |d| d / dt);
        self.was = g.map(|g| g.speed);
        self.push += (pushed - self.push) * (1.0 - (-3.0 * dt).exp());
        let (fast, lit) = (smooth(speed, from, full), if g.is_some_and(|g| g.lit) { smooth(speed, from, from * 2.0) } else { 0.0 });
        let k = 1.0 - (-2.2 * dt).exp();
        self.wide += (wide * (fast * 0.75 + lit * 0.25) * much - self.wide) * k;
        self.back += (1.0 + (self.push * 0.014).clamp(-0.12, 0.3) * smooth(speed, from * 0.5, from * 1.5) * much - self.back) * k;
        let low = g.map_or(0.0, |g| 1.0 - smooth(g.height, 25.0, 160.0));
        self.tremble += (shake * (smooth(speed, from * 2.0, full - 50.0) * low * 0.16 + lit * 0.07) * much - self.tremble) * k;
    }
    /// a camera as it is looked through: where it looks, its up, and its lens
    pub fn seen(&self, eye: V, at: V, up: V, fov: f64) -> (V, V, f64) {
        let fov = if self.wide < 0.02 { fov } else { fov + self.wide };
        if self.still || self.tremble < 0.002 { return (at, up, fov) }
        let (a, t) = (self.tremble.to_radians(), self.t);
        let (nod, turn) = (a * ((t * 71.0).sin() * 0.6 + (t * 113.0 + 1.0).sin() * 0.4), a * ((t * 83.0 + 2.0).sin() * 0.6 + (t * 131.0).sin() * 0.4));
        let d = add(at, eye, -1.0);
        let (l, f) = (dot(d, d).sqrt(), unit(d));
        let r = unit(cross(f, up));
        let u = cross(r, f);
        let (n, o) = (add(f.map(|v| v * nod.cos()), u, nod.sin()), add(u.map(|v| v * nod.cos()), f, -nod.sin()));
        (add(eye, add(n.map(|v| v * turn.cos()), r, -turn.sin()), l), o, fov)
    }
}

/// once a picture, when the camera is where it is
pub(crate) fn tick(w: &mut World, dt: f64) {
    w.camera.felt.still = w.paused;
    if w.paused { return }
    let g = if w.camera.felt.much <= 0.0 || w.camera.taken || w.fly.is_some() { None } else {
        let on = w.rider.as_ref().map(|r| (r.state.at, hypot3(r.state.vel[0], r.state.vel[1], r.state.vel[2]), r.state.lit, r.row.view.feel));
        on.or_else(|| w.car.as_ref().zip(w.car_def.as_ref()).map(|(c, d)| (w.now.0, c.state.speed.abs(), false, d.feel)))
    };
    // (how high is only asked where it matters)
    let g = g.map(|(at, speed, lit, much)| Going { speed, lit, much, height: if speed > 60.0 { at[1] - w.level(at[0], at[2], at[1]).unwrap_or(at[1]) } else { 0.0 } });
    w.camera.felt.step(dt, g)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{camera::Camera, modes::place::From, Game};
    const DT: f64 = 1.0 / 60.0;
    const UP: Going = Going { speed: 0.0, lit: false, height: 500.0, much: 1.0 };
    fn settle(g: Going, much: f64) -> Felt { let mut f = Felt { much, ..Felt::default() }; for _ in 0..400 { f.step(DT, Some(g)) } f }

    #[test]
    fn nothing_in_town_more_the_faster_and_most_on_the_burner() {
        let wide = |speed: f64, lit: bool| settle(Going { speed, lit, ..UP }, 1.0).wide;
        assert_eq!((wide(6.0, false), wide(30.0, false)), (0.0, 0.0));
        let (a, b, c) = (wide(120.0, false), wide(290.0, false), wide(290.0, true));
        assert!(a > 0.5 && b > a && c > b + 2.0, "{a} {b} {c}");
    }
    #[test]
    fn a_hard_push_leaves_the_camera_behind_and_it_catches_up() {
        let (mut f, mut v, mut most) = (settle(Going { speed: 150.0, ..UP }, 1.0), 150.0, 1.0f64);
        for _ in 0..240 { v += 24.0 / 60.0; f.step(DT, Some(Going { speed: v, lit: true, ..UP })); most = most.max(f.back) }
        assert!(most > 1.15 && most <= 1.3, "{most}");
        for _ in 0..300 { f.step(DT, Some(Going { speed: v, lit: true, ..UP })) }
        assert!((f.back - 1.0).abs() < 0.05);
    }
    #[test]
    fn it_trembles_only_low_and_fast_or_lit_and_finely() {
        let of = |height: f64, lit: bool, much: f64| settle(Going { speed: 290.0, height, lit, much: 1.0 }, much).tremble;
        let low = of(15.0, false, 1.0);
        assert!(of(500.0, false, 1.0) < 0.002 && low > 0.1 && low < 0.3 && of(500.0, true, 1.0) > 0.03);
        // half of it is half as much, and the vehicle has a say as well
        assert!((of(15.0, false, 0.5) - low * 0.5).abs() < 1e-9);
        assert_eq!(settle(Going { speed: 290.0, height: 15.0, lit: true, much: 0.0 }, 1.0).tremble, 0.0);
    }
    /// the same numbers as `SpeedFeel` of the web game, step by step: rust/tools/speed-fixtures.mjs
    #[test]
    fn it_is_what_the_web_game_has() {
        let (mut f, mut n, mut c) = (Felt { much: 1.0, ..Felt::default() }, 0, 0.0f64);
        for l in include_str!("../tests/fixtures/speed.txt").lines() {
            let v: Vec<f64> = l.split(' ').map(|v| v.parse().unwrap()).collect();
            f.step(DT, (v[0] >= 0.0).then_some(Going { speed: v[0], lit: v[1] > 0.0, height: v[2], much: 1.0 }));
            // (from the origin to the north with a lens of 60 degrees, as a camera of three.js looks when it is new)
            let (at, up, fov) = f.seen([0.0; 3], [0.0, 0.0, -1.0], [0.0, 1.0, 0.0], 60.0);
            for (a, b) in [f.wide, f.back, f.tremble, fov, at[0], at[1], at[2], up[0], up[1], up[2]].iter().zip(&v[3..]) { c = c.max((a - b).abs()) }
            n += 1;
        }
        println!("{n} pictures, at most {c:e} apart");
        assert!(n > 1000 && c < 2e-6, "{n} {c}");
    }
    fn fly(much: f64, id: &str, keys: &[&str]) -> (String, Camera) {
        let mut g = Game::bare();
        g.world.set_mode(id, Some(From { at: [0.0, 300.0, 0.0], yaw: 1.0, vel: [200.0, 0.0, 0.0], exact: false })).unwrap();
        g.world.camera.felt.much = much;
        for k in keys { g.world.input.press(k) }
        let mut s = String::new();
        for _ in 0..600 { g.frame(DT); let w = &g.world; s += &w.rider.as_ref().map_or_else(|| format!("{:?}", w.now), |r| format!("{:?}{:?}{:?}{:?}{:?}", r.state.at, r.state.vel, r.state.yaw, r.state.pitch, r.state.roll)) }
        (s, g.world.camera.clone())
    }
    /// where it goes is the same to the last digit, with all of it and without
    #[test]
    fn nothing_flies_or_drives_another_way_for_it() {
        for (id, keys) in [("jet", &["KeyW", "ShiftLeft", "KeyA"][..]), ("jet", &["KeyW", "ArrowDown"]), ("helicopter", &["KeyW", "KeyD"]), ("plane", &["KeyW", "ArrowLeft"]), ("drive", &["KeyW", "KeyA"])] {
            let (without, with) = (fly(0.0, id, keys), fly(1.0, id, keys));
            assert!(without.0 == with.0, "{id}");
            // who did not ask sees the camera as it is
            let c = &without.1;
            assert_eq!((c.seen(), c.felt.wide, c.felt.back), ((c.at, c.up, c.fov), 0.0, 1.0));
            if keys.contains(&"ShiftLeft") { assert!(with.1.seen().2 > c.fov + 5.0 && with.1.seen().0 != with.1.at) }
        }
    }
    #[test]
    fn a_pause_holds_it_still() {
        let mut g = Game::bare();
        g.world.set_mode("jet", Some(From { at: [0.0, 300.0, 0.0], yaw: 1.0, vel: [250.0, 0.0, 0.0], exact: false })).unwrap();
        g.world.camera.felt.much = 1.0;
        for k in ["KeyW", "ShiftLeft"] { g.world.input.press(k) }
        for _ in 0..300 { g.frame(DT); }
        let c = &g.world.camera;
        assert!(c.felt.tremble > 0.03 && c.seen().0 != c.at);
        g.world.paused = true;
        let wide = g.world.camera.felt.wide;
        for _ in 0..5 { g.frame(DT); let c = &g.world.camera; assert!(c.seen().0 == c.at && c.felt.wide == wide) }
    }
}
