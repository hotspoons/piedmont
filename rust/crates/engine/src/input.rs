//! Keys and a pad, and what they ask of a car: `game/move/gameinput.ts` and the shared engine's `GamepadSource`. Names
//! are the browser's: `KeyW`, `ArrowUp`, a pad's buttons `b0` to `b16` and its axes `a0-` `a0+`, in the standard layout.
use crate::car::Controls;
use std::collections::{BTreeMap, HashSet};

/// a pad as the standard layout has it; whoever reads the device puts it in this order
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Pad { pub connected: bool, pub buttons: [f64; 17], pub axes: [f64; 4] }

pub struct Input {
    down: HashSet<String>, edges: HashSet<String>, now: HashSet<String>,
    pub pad: Pad, was: Pad,
    pub keys: BTreeMap<String, Vec<String>>, pub pads: BTreeMap<String, Vec<String>>,
    /// the mouse's drag since the last picture, pixels
    pub drag: [f64; 2],
}
const KEYS: &[(&str, &[&str])] = &[
    ("throttle", &["KeyW", "ArrowUp"]), ("brake", &["KeyS", "ArrowDown"]), ("steerLeft", &["KeyA", "ArrowLeft"]), ("steerRight", &["KeyD", "ArrowRight"]), ("handbrake", &["ShiftLeft"]),
    ("recover", &["KeyR"]), ("enter", &["KeyG"]), ("camera", &["KeyC"]), ("fire", &["ControlLeft"]), ("jump", &["Space"]), ("sprint", &["ShiftLeft"]),
    ("turnLeft", &["KeyQ"]), ("turnRight", &["KeyE"]), ("rise", &["KeyR"]), ("sink", &["KeyF"]), ("noseUp", &["ArrowDown"]), ("noseDown", &["ArrowUp"]), ("rollLeft", &["ArrowLeft"]), ("rollRight", &["ArrowRight"]), ("yawLeft", &["KeyQ"]), ("yawRight", &["KeyE"]), ("stunt", &["KeyX"]),
    ("pause", &["Escape"]),
];
const PADS: &[(&str, &[&str])] = &[
    ("throttle", &["b7"]), ("brake", &["b6"]), ("steerLeft", &["a0-"]), ("steerRight", &["a0+"]), ("handbrake", &["b0"]), ("recover", &["b3"]), ("enter", &["b3"]), ("camera", &["b8"]), ("fire", &["b5"]), ("jump", &["b0"]), ("yawLeft", &["b4"]), ("yawRight", &["b5"]), ("stunt", &["b10"]), ("pause", &["b9"]),
];
impl Default for Input {
    fn default() -> Self {
        let table = |t: &[(&str, &[&str])]| t.iter().map(|(a, c)| (a.to_string(), c.iter().map(|c| c.to_string()).collect())).collect();
        Input { down: HashSet::new(), edges: HashSet::new(), now: HashSet::new(), pad: Pad::default(), was: Pad::default(), keys: table(KEYS), pads: table(PADS), drag: [0.0; 2] }
    }
}
/// a stick's deadzone and curve
pub fn shape(v: f64) -> f64 {
    const DEAD: f64 = 0.12;
    let a = v.abs();
    if a < DEAD { return 0.0 }
    let t = ((a - DEAD) / (1.0 - DEAD)).min(1.0);
    v.signum() * t * t
}
impl Input {
    pub fn press(&mut self, code: &str) { if self.down.insert(code.into()) { self.edges.insert(code.into()); } }
    pub fn release(&mut self, code: &str) { self.down.remove(code); }
    /// the window is no longer looked at: nothing is held
    pub fn let_go(&mut self) { self.down.clear() }
    /// Once a picture, before its steps: what was pressed since the last one, however short, is pressed in this one.
    pub fn begin(&mut self) { self.now = std::mem::take(&mut self.edges) }
    /// Once a picture, after everything has read it.
    pub fn end(&mut self) { self.was = self.pad; self.drag = [0.0; 2]; self.now.clear() }
    fn button(p: &Pad, code: &str) -> f64 {
        if !p.connected { return 0.0 }
        let axis = |c: &str| c[..c.len() - 1].parse::<usize>().ok().and_then(|i| p.axes.get(i)).map_or(0.0, |v| if c.ends_with('+') { shape(*v).max(0.0) } else { (-shape(*v)).max(0.0) });
        match code.split_at_checked(1) { Some(("b", i)) => i.parse::<usize>().ok().and_then(|i| p.buttons.get(i)).copied().unwrap_or(0.0), Some(("a", c)) if c.len() > 1 => axis(c), _ => 0.0 }
    }
    fn is_pad(code: &str) -> bool { matches!(code.as_bytes(), [b'a' | b'b', d, ..] if d.is_ascii_digit()) }
    pub fn is_down(&self, code: &str) -> bool { if Self::is_pad(code) { Self::button(&self.pad, code) > 0.5 } else { self.down.contains(code) } }
    pub fn went_down(&self, code: &str) -> bool { if Self::is_pad(code) { Self::button(&self.pad, code) > 0.5 && Self::button(&self.was, code) <= 0.5 } else { self.now.contains(code) } }
    fn codes<'a>(t: &'a BTreeMap<String, Vec<String>>, action: &str) -> impl Iterator<Item = &'a String> { t.get(action).into_iter().flatten() }
    fn key(&self, action: &str) -> bool { Self::codes(&self.keys, action).any(|c| self.down.contains(c)) }
    pub fn value(&self, action: &str) -> f64 { Self::codes(&self.pads, action).map(|c| Self::button(&self.pad, c)).fold(if self.key(action) { 1.0 } else { 0.0 }, f64::max) }
    pub fn held(&self, action: &str) -> bool { self.value(action) > 0.5 }
    pub fn tapped(&self, action: &str) -> bool { Self::codes(&self.keys, action).chain(Self::codes(&self.pads, action)).any(|c| self.went_down(c)) }
    pub fn drive(&self) -> Controls {
        let side = |a: &str| { let k = if self.key(a) { 1.0 } else { 0.0 }; k + Self::codes(&self.pads, a).map(|c| Self::button(&self.pad, c)).fold(0.0, f64::max) };
        Controls { throttle: self.value("throttle"), brake: self.value("brake"), steer: (side("steerRight") - side("steerLeft")).clamp(-1.0, 1.0), handbrake: self.held("handbrake"), pitch: None }
    }
    /// the right stick
    pub fn look(&self) -> [f64; 2] { if self.pad.connected { [shape(self.pad.axes[2]), shape(self.pad.axes[3])] } else { [0.0; 2] } }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_tap_between_two_pictures_is_seen_once() {
        let mut i = Input::default();
        i.press("KeyR");
        i.release("KeyR");
        i.begin();
        assert!(i.tapped("recover") && !i.held("recover"));
        i.end();
        i.begin();
        assert!(!i.tapped("recover"));
    }
    #[test]
    fn keys_and_a_pad_drive() {
        let mut i = Input::default();
        i.press("KeyW");
        i.press("KeyA");
        assert_eq!(i.drive(), Controls { throttle: 1.0, steer: -1.0, ..Default::default() });
        i.let_go();
        i.pad.connected = true;
        i.pad.buttons[7] = 0.4;
        i.pad.axes[0] = 1.0;
        i.pad.buttons[0] = 1.0;
        assert_eq!(i.drive(), Controls { throttle: 0.4, steer: 1.0, handbrake: true, ..Default::default() });
        assert!(i.went_down("b0"));
        i.end();
        assert!(!i.went_down("b0") && i.is_down("b0"));
        i.pad.axes[0] = 0.1;
        assert_eq!(i.drive().steer, 0.0);
    }
}
