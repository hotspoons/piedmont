//! Keys and a pad, and what they ask of whatever the player is in: `game/move/gameinput.ts`, `move/doorbutton.ts`, the
//! tables of `session/gamesettings.ts` and the shared engine's `GamepadSource`. Names are the browser's: `KeyW`,
//! `ArrowUp`, a pad's buttons `b0` to `b16` and its axes `a0-` `a0+`, in the standard layout; `Mouse0` to `Mouse2` too.
use crate::{car::Controls, modes::Intent};
use std::collections::{BTreeMap, HashSet};

/// a pad as the standard layout has it; whoever reads the device puts it in this order
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Pad { pub connected: bool, pub buttons: [f64; 17], pub axes: [f64; 4] }
/// The buttons that closed a menu or a map, until each is let go: none of them is also a jump. All else of the pad counts at once,
/// the sticks and the triggers too, and one button that never comes up takes nothing with it but itself.
#[derive(Clone, Copy, Debug, Default)]
pub struct Rests([bool; 17]);
impl Rests {
    pub fn hold(&mut self, p: &Pad) { self.0 = std::array::from_fn(|i| p.connected && p.buttons[i] > 0.5 && !matches!(i, 6 | 7)) }
    pub fn over(&mut self, mut p: Pad) -> Pad {
        for (held, b) in self.0.iter_mut().zip(&mut p.buttons) { *held &= p.connected && *b > 0.5; if *held { *b = 0.0 } }
        p
    }
}

pub struct Input {
    down: HashSet<String>, edges: HashSet<String>, now: HashSet<String>,
    pub pad: Pad, was: Pad,
    pub keys: BTreeMap<String, Vec<String>>, pub pads: BTreeMap<String, Vec<String>>,
    /// the mouse's drag since the last picture, pixels
    pub drag: [f64; 2],
    /// up and down of the camera are the other way round: by the mouse, and by the pad's right stick. Not the stick that flies
    pub invert: [bool; 2],
    /// how the player gets about: `car`, `foot`, `ground`, `boat`, `rotor`, `wing` or `flap`. Its own controls come before
    /// anything else on the same key: R is up in a helicopter and the way back to the road in a car
    pub scheme: String,
    /// on its own feet, whatever else it can do
    pub afoot: bool,
    /// there is somebody to hit; there is something to get into, or a lift, and they are told so. The pad's Y goes by these
    pub hands: bool, pub door: bool,
    /// a game says that it is its own people there is a fight with, and its own fists they are hit with (`fists.rs`)
    pub told: bool,
    /// an animal: what it bites with means nothing else then, and neither does what it leaves a heap with
    pub beast: bool,
    /// running goes on until the stick has rested (a click of it switches it)
    pub running: bool, rested: f64,
    held: Option<Held>, claimed: Option<String>, answer: Option<&'static str>,
    /// what went down in this picture of `GAME`: up, down, left, right, yes and back, for whatever a game has put on them
    pub game: [bool; 6], again: Option<(usize, f64)>,
    /// a game's menu is open and has all of `GAME` to itself; and what was down when it shut, until it is let go
    menu: bool, spent: HashSet<String>,
    /// somebody wants the map, who did not press its key
    pub map: bool,
    /// s the press that got into a vehicle is held before it brings a new one
    pub patience: f64,
    /// which of the player's own keys these are, for whoever has them to count (`bind`)
    pub bound: u32,
}
/// The player's own keys and buttons: what is not here is as it came, so that whatever is new comes to everybody.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Binds { pub keys: BTreeMap<String, Vec<String>>, pub pads: BTreeMap<String, Vec<String>> }
impl Binds {
    pub fn set(&mut self, action: &str, pad: bool, codes: Vec<String>) {
        let t = if pad { &mut self.pads } else { &mut self.keys };
        if usual(action, pad).as_ref() == Some(&codes) { t.remove(action); } else { t.insert(action.into(), codes); }
    }
}
/// what an action has when nobody has changed it; none: there is no such action
pub fn usual(action: &str, pad: bool) -> Option<Vec<String>> {
    let of = |t: Table| t.iter().find(|t| t.0 == action).map(|t| t.1.iter().map(|c| c.to_string()).collect());
    let (k, p) = (of(KEYS), of(PADS));
    if k.is_none() && p.is_none() { return None }
    Some(if pad { p } else { k }.unwrap_or_default())
}
pub fn actions() -> Vec<&'static str> { let mut v: Vec<_> = KEYS.iter().chain(PADS).map(|t| t.0).collect(); v.sort_unstable(); v.dedup(); v }
/// is it a pad's button or stick, and not a key?
pub fn is_pad(code: &str) -> bool { Input::is_pad(code) }
/// the cross of a pad, A and B, and the keys that stand for them in a game's menu
const GAME: [[&str; 2]; 6] = [["b12", "ArrowUp"], ["b13", "ArrowDown"], ["b14", "ArrowLeft"], ["b15", "ArrowRight"], ["b0", "Enter"], ["b1", "Backspace"]];
/// A key or button that is kept down, and what comes of it once it has been for `need` seconds. There is one at a time.
struct Held { what: &'static str, code: String, t: f64, need: f64, spent: bool }
/// s the pad's Y is held before it is the reset and not the door
const HOLD: f64 = 0.7;
/// s before a hold is shown: a tap is none
const TAP: f64 = 0.15;
/// s the stick is at rest before running is over
const REST: f64 = 0.2;
type Table = &'static [(&'static str, &'static [&'static str])];
const KEYS: Table = &[
    ("throttle", &["KeyW", "ArrowUp"]), ("brake", &["KeyS", "ArrowDown"]), ("steerLeft", &["KeyA", "ArrowLeft"]), ("steerRight", &["KeyD", "ArrowRight"]), ("handbrake", &["ShiftLeft"]),
    ("drive", &["Tab"]), ("kind", &["KeyH"]), ("freefly", &["KeyV"]), ("lights", &["KeyL"]), ("map", &["KeyN"]), ("interface", &["KeyM"]), ("walk", &["KeyB"]), ("enter", &["KeyG"]), ("recover", &["KeyR"]), ("camera", &["KeyC"]), ("horn", &["KeyF"]), ("fire", &["ControlLeft"]), ("gun", &["Space"]), ("sprint", &["ShiftLeft"]), ("run", &[]), ("jump", &["Space"]),
    ("turnLeft", &["KeyQ"]), ("turnRight", &["KeyE"]), ("rise", &["KeyR"]), ("sink", &["KeyF"]), ("noseUp", &["ArrowDown"]), ("noseDown", &["ArrowUp"]), ("rollLeft", &["ArrowLeft"]), ("rollRight", &["ArrowRight"]),
    ("yawLeft", &["KeyQ"]), ("yawRight", &["KeyE"]), ("airFire", &["ControlLeft"]), ("airRocket", &["KeyX"]), ("strike", &["KeyJ", "Mouse0"]), ("heavy", &["KeyK", "Mouse1"]), ("guard", &["KeyI", "Mouse2"]), ("dodge", &["KeyX"]), ("bite", &["KeyJ", "Mouse0"]), ("poop", &["KeyX"]),
    ("cast", &["KeyT"]), ("nextSpell", &["KeyZ"]), ("nextWeapon", &["KeyY"]), ("objPrev", &["KeyQ"]), ("objNext", &["KeyE"]), ("objList", &["KeyO"]),
    ("mapIn", &["Equal", "NumpadAdd"]), ("mapOut", &["Minus", "NumpadSubtract"]), ("mapReset", &["Digit0", "Numpad0"]), ("pause", &["Escape"]), ("confirm", &["Enter"]),
];
const PADS: Table = &[
    ("throttle", &["b7"]), ("brake", &["b6"]), ("steerLeft", &["a0-"]), ("steerRight", &["a0+"]), ("handbrake", &["b0"]), ("enter", &["b3"]), ("recover", &["b3"]), ("camera", &["b8"]), ("lights", &["b2"]), ("horn", &[]), ("fire", &["b5"]), ("gun", &["b4"]), ("run", &["b10"]), ("jump", &["b0"]),
    ("yawLeft", &["b4"]), ("yawRight", &["b5"]), ("airFire", &["b2"]), ("airRocket", &["b1"]), ("airLights", &["b10"]), ("strike", &["b2"]), ("heavy", &["b3"]), ("guard", &["b4"]), ("dodge", &["b1"]), ("bite", &["b2"]), ("poop", &["b1"]), ("cast", &["b11"]), ("nextWeapon", &["b5"]), ("pause", &["b9"]), ("confirm", &["b0"]),
];
const SCHEMES: [&str; 7] = ["car", "foot", "ground", "boat", "rotor", "wing", "flap"];
const FIGHT: &[&str] = &["strike", "heavy", "guard", "dodge"];
const BEAST: [&str; 2] = ["bite", "poop"];
const AIR: &[&str] = &["sprint", "jump", "rise", "sink", "noseUp", "noseDown", "rollLeft", "rollRight", "yawLeft", "yawRight", "airFire", "airRocket", "airLights"];
/// the controls that mean something only out of the car, and only to the schemes that have them
fn special(a: &str) -> bool { AIR.contains(&a) || FIGHT.contains(&a) || matches!(a, "run" | "turnLeft" | "turnRight") }
/// `SCHEME_ACTIONS`
fn own(scheme: &str, a: &str) -> bool {
    match scheme {
        "foot" => FIGHT.contains(&a) || matches!(a, "sprint" | "run" | "jump" | "turnLeft" | "turnRight"),
        "ground" | "boat" => matches!(a, "sprint" | "jump"),
        "wing" | "rotor" | "flap" => AIR.contains(&a),
        _ => false,
    }
}
/// Is this of any use to somebody who gets about so? What both of two are of use for, they cannot both have a key for.
fn used(scheme: &str, a: &str) -> bool {
    match a {
        "handbrake" | "horn" | "fire" | "gun" => matches!(scheme, "car" | "ground" | "boat"),
        "cast" | "nextSpell" | "nextWeapon" => scheme == "foot",
        "bite" | "poop" => matches!(scheme, "foot" | "flap"),
        _ => own(scheme, a) || !special(a),
    }
}
fn table(t: Table) -> BTreeMap<String, Vec<String>> { t.iter().map(|(a, c)| (a.to_string(), c.iter().map(|c| c.to_string()).collect())).collect() }
impl Default for Input {
    fn default() -> Self {
        Input {
            down: HashSet::new(), edges: HashSet::new(), now: HashSet::new(), pad: Pad::default(), was: Pad::default(), keys: table(KEYS), pads: table(PADS), drag: [0.0; 2], invert: [false; 2], scheme: "car".into(), afoot: false, hands: false, told: false, door: false, beast: false,
            running: false, rested: 0.0, held: None, claimed: None, answer: None, game: [false; 6], again: None, menu: false, spent: HashSet::new(), map: false, patience: 0.5, bound: 0,
        }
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
fn one(v: f64) -> f64 { v.clamp(-1.0, 1.0) }
impl Input {
    pub fn press(&mut self, code: &str) { if self.down.insert(code.into()) { self.edges.insert(code.into()); } }
    pub fn release(&mut self, code: &str) { self.down.remove(code); }
    /// the window is no longer looked at: nothing is held
    pub fn let_go(&mut self) { self.down.clear() }
    /// Once a picture, before its steps: what was pressed since the last one, however short, is pressed in this one.
    pub fn begin(&mut self, dt: f64) {
        self.now = std::mem::take(&mut self.edges);
        let mut spent = std::mem::take(&mut self.spent);
        spent.retain(|c| self.is_down(c));
        self.spent = spent;
        self.cross(dt);
        self.run(dt);
        self.door(dt);
    }
    /// Once a picture, after everything has read it.
    pub fn end(&mut self) { self.was = self.pad; self.drag = [0.0; 2]; self.map = false; self.now.clear() }
    /// up and down go on while they are held; the keys count only while a game's menu is open
    fn cross(&mut self, dt: f64) {
        let of = |i: usize| GAME[i].into_iter().take(if self.menu { 2 } else { 1 });
        self.game = std::array::from_fn(|i| of(i).any(|c| self.went_down(c)));
        if let Some(i) = (0..2).find(|i| self.game[*i]) { self.again = Some((i, 0.38)); return }
        let Some((i, t)) = self.again else { return };
        self.again = of(i).any(|c| self.is_down(c)).then(|| if t <= dt { self.game[i] = true; (i, 0.11) } else { (i, t - dt) });
    }
    /// A game's menu opens or shuts. What chose from it is nobody else's until it is let go.
    pub fn claim(&mut self, on: bool) {
        if self.menu && !on { self.spent = GAME.iter().flatten().filter(|c| self.is_down(c)).map(|c| c.to_string()).collect() }
        self.menu = on;
    }
    fn free(&self, code: &str) -> bool { !(self.menu && GAME.iter().flatten().any(|c| *c == code)) && !self.spent.contains(code) }
    /// all of it as it came, but for what the player has changed
    pub fn bind(&mut self, b: &Binds) {
        (self.keys, self.pads) = (table(KEYS), table(PADS));
        self.keys.extend(b.keys.clone());
        self.pads.extend(b.pads.clone());
    }
    /// the keys of an action, or its buttons
    pub fn of(&self, action: &str, pad: bool) -> Vec<String> { Self::codes(if pad { &self.pads } else { &self.keys }, action).cloned().collect() }
    /// What else a code of this action does at the same time. Two that share one as they came are meant to, and are none.
    pub fn clashes(&self, action: &str, pad: bool) -> Vec<(String, &'static str)> {
        let came = usual(action, pad).unwrap_or_default();
        let mut v = vec![];
        for c in self.of(action, pad) {
            for a in actions() {
                if a == action || matches!(a, "pause" | "confirm") || !self.of(a, pad).contains(&c) || usual(a, pad).is_some_and(|u| u.iter().any(|c| came.contains(c))) { continue }
                // (no animal has fists)
                if [(a, action), (action, a)].iter().any(|(a, b)| BEAST.contains(a) && FIGHT.contains(b)) { continue }
                if SCHEMES.iter().any(|s| used(s, action) && used(s, a)) { v.push((c.clone(), a)) }
            }
        }
        v
    }
    /// how far a pad has this down, 0 to 1
    pub fn far(p: &Pad, code: &str) -> f64 { Self::button(p, code) }
    /// is this button of the pad some action's?
    pub fn taken(&self, code: &str) -> bool { self.pads.values().flatten().any(|c| c == code) }
    /// the left stick to the right and up, and the triggers, right over left: how the free camera is moved
    pub fn moves(&self) -> [f64; 3] { let b = |c: &str| Self::button(&self.pad, c); [b("a0+") - b("a0-"), b("a1-") - b("a1+"), b("b7") - b("b6")] }
    fn run(&mut self, dt: f64) {
        if self.tapped("run") { self.running = !self.running; self.rested = 0.0 }
        let going = ["throttle", "brake", "steerLeft", "steerRight"].iter().any(|a| self.key(a)) || self.stick("steerLeft") > 0.1 || self.stick("steerRight") > 0.1 || Self::button(&self.pad, "a1-").max(Self::button(&self.pad, "a1+")) > 0.1;
        self.rested = if going { 0.0 } else { self.rested + dt };
        if self.rested > REST || !self.afoot { self.running = false }
    }
    /// The pad's Y: pressed it is the door, held it is the reset. On foot, where they are told of a door, it is that at once and nothing
    /// else, as the key is, whoever they are fighting; with no door there and somebody to hit it is the blow.
    fn door(&mut self, dt: f64) {
        self.answer = None;
        if self.claimed.as_ref().is_some_and(|c| self.held.is_none() && !self.is_down(c)) { self.claimed = None }
        let codes: Vec<String> = Self::codes(&self.pads, "enter").chain(Self::codes(&self.pads, "recover")).cloned().collect();
        for c in codes {
            if self.held.as_ref().is_some_and(|h| h.what == "recover") || self.claimed.is_some() || !self.went_down(&c) { continue }
            let has = |a: &str| Self::codes(&self.pads, a).any(|k| *k == c);
            let blow = self.scheme == "foot" && has("heavy") && self.fists() && !self.door;
            match (has("enter"), has("recover")) {
                (true, _) if blow => {}
                (true, _) if self.door => { self.claimed = Some(c); self.answer = Some("enter") }
                (true, true) => { self.claimed = Some(c.clone()); self.held = Some(Held { what: "recover", code: c, t: 0.0, need: HOLD, spent: false }) }
                (true, false) => self.answer = Some("enter"),
                _ => self.answer = Some("recover"),
            }
        }
        let Some(mut h) = self.held.take() else { return };
        if !self.is_down(&h.code) { if !h.spent && h.what == "recover" { self.answer = Some("enter") } return }
        h.t += dt;
        if !h.spent && h.t >= h.need { h.spent = true; self.answer = Some(h.what) }
        self.held = Some(h);
    }
    /// What went down of these in this picture is kept down from now on, and `tapped(what)` says when it has been for `need` seconds.
    pub fn hold(&mut self, what: &'static str, codes: &[String], need: f64) { if let Some(c) = codes.iter().find(|c| self.went_down(c)) { self.held = Some(Held { what, code: c.clone(), t: 0.0, need, spent: false }) } }
    /// what is being held at the moment, and how much of its time is over, 0 to 1
    pub fn holding(&self) -> Option<(&'static str, f64)> { self.held.as_ref().filter(|h| !h.spent && h.t > TAP).map(|h| (h.what, h.t / h.need)) }
    fn button(p: &Pad, code: &str) -> f64 {
        if !p.connected { return 0.0 }
        let axis = |c: &str| c[..c.len() - 1].parse::<usize>().ok().and_then(|i| p.axes.get(i)).map_or(0.0, |v| if c.ends_with('+') { shape(*v).max(0.0) } else { (-shape(*v)).max(0.0) });
        match code.split_at_checked(1) { Some(("b", i)) => i.parse::<usize>().ok().and_then(|i| p.buttons.get(i)).copied().unwrap_or(0.0), Some(("a", c)) if c.len() > 1 => axis(c), _ => 0.0 }
    }
    fn is_pad(code: &str) -> bool { matches!(code.as_bytes(), [b'a' | b'b', d, ..] if d.is_ascii_digit()) }
    pub fn is_down(&self, code: &str) -> bool { if Self::is_pad(code) { Self::button(&self.pad, code) > 0.5 } else { self.down.contains(code) } }
    pub fn went_down(&self, code: &str) -> bool { if Self::is_pad(code) { Self::button(&self.pad, code) > 0.5 && Self::button(&self.was, code) <= 0.5 } else { self.now.contains(code) } }
    fn codes<'a>(t: &'a BTreeMap<String, Vec<String>>, action: &str) -> impl Iterator<Item = &'a String> + use<'a> { t.get(action).into_iter().flatten() }
    /// there is somebody to hit, and something to do it with: whoever is an animal, or sits on one, has the buttons for other things
    fn fists(&self) -> bool { self.hands && !self.beast }
    /// Is this what a button is for that is two things? A gun is held out of a car or from a saddle with the one that is the next weapon on foot.
    fn meant(&self, a: &str) -> bool {
        let saddle = self.beast && self.scheme == "foot";
        match a { "pause" | "confirm" => false, "fire" | "gun" if saddle => true, "nextWeapon" if saddle => false, _ => used(&self.scheme, a) && (self.fists() || !FIGHT.contains(&a)) }
    }
    /// Is this control's to hear: not one of another scheme's, and not a code that the scheme has for something of its own.
    fn hears(&self, t: &BTreeMap<String, Vec<String>>, action: &str, code: &str) -> bool {
        if self.claimed.as_deref() == Some(code) || !self.free(code) { return false }
        if BEAST.contains(&action) { return self.beast }
        if self.beast && BEAST.iter().any(|a| Self::codes(t, a).any(|c| c == code)) { return false }
        if own(&self.scheme, action) || (action == "run" && self.afoot) { return self.fists() || !FIGHT.contains(&action) }
        if !self.meant(action) && t.iter().any(|(a, c)| c.iter().any(|c| c == code) && self.meant(a)) { return false }
        !special(action) && !t.iter().any(|(a, c)| c.iter().any(|c| c == code) && own(&self.scheme, a) && (self.fists() || !FIGHT.contains(&a.as_str())))
    }
    fn key(&self, action: &str) -> bool { Self::codes(&self.keys, action).any(|c| self.down.contains(c) && self.free(c)) }
    /// the pad's share, whoever else has the button
    fn stick(&self, action: &str) -> f64 { Self::codes(&self.pads, action).filter(|c| self.claimed.as_ref() != Some(c) && self.free(c)).map(|c| Self::button(&self.pad, c)).fold(0.0, f64::max) }
    pub fn value(&self, action: &str) -> f64 {
        let key = Self::codes(&self.keys, action).any(|c| self.down.contains(c) && self.hears(&self.keys, action, c));
        Self::codes(&self.pads, action).filter(|c| self.hears(&self.pads, action, c)).map(|c| Self::button(&self.pad, c)).fold(if key { 1.0 } else { 0.0 }, f64::max)
    }
    pub fn held(&self, action: &str) -> bool { self.value(action) > 0.5 }
    pub fn tapped(&self, action: &str) -> bool {
        if action == "map" && self.map { return true }
        if action == "fresh" { return self.answer == Some(action) }
        // (these two share a button, and `door` has the answer)
        if matches!(action, "enter" | "recover") { return self.answer == Some(action) || Self::codes(&self.keys, action).any(|c| self.went_down(c) && self.hears(&self.keys, action, c)) }
        Self::codes(&self.keys, action).any(|c| self.went_down(c) && self.hears(&self.keys, action, c)) || Self::codes(&self.pads, action).any(|c| self.went_down(c) && self.hears(&self.pads, action, c))
    }
    /// the pedals and the wheel of a car
    pub fn drive(&self) -> Controls {
        let side = |a: &str| if self.key(a) { 1.0 } else { 0.0 } + self.stick(a);
        let most = |a: &str| self.stick(a).max(if self.key(a) { 1.0 } else { 0.0 });
        Controls { throttle: most("throttle"), brake: most("brake"), steer: one(side("steerRight") - side("steerLeft")), handbrake: most("handbrake") > 0.5, pitch: None }
    }
    /// What the player asks of anything else: the same keys as the car's where they mean the same, and the scheme's own
    /// first where one key is two things.
    pub fn intent(&self) -> Intent {
        let scheme = self.scheme.as_str();
        if scheme == "car" { return Intent::default() }
        let taken = |code: &str| self.keys.iter().any(|(a, c)| own(scheme, a) && c.iter().any(|c| c == code));
        let key = |a: &str| if Self::codes(&self.keys, a).any(|c| (own(scheme, a) || !taken(c)) && self.down.contains(c) && self.free(c)) { 1.0 } else { 0.0 };
        let axis = |more: &str, less: &str| one(key(more) - key(less) + self.stick(more) - self.stick(less));
        let on = |a: &str| own(scheme, a) && (key(a) > 0.0 || self.stick(a) > 0.5);
        let stick = Self::button(&self.pad, "a1-") - Self::button(&self.pad, "a1+");
        let (keys, pedals, floored) = (key("throttle") - key("brake"), self.stick("throttle") - self.stick("brake"), self.stick("throttle") > 0.92);
        let mut o = Intent { side: axis("steerRight", "steerLeft"), boost: on("sprint"), jump: on("jump"), ..Default::default() };
        match scheme {
            "foot" => { o.turn = axis("turnRight", "turnLeft"); o.fwd = one(keys + stick) }
            // the trigger to the floor is all it has
            "ground" | "boat" => { o.fwd = one(keys + pedals); o.boost |= floored }
            _ => {
                o.turn = axis("yawRight", "yawLeft");
                let nose = axis("noseUp", "noseDown");
                o.strafe = axis("rollRight", "rollLeft");
                o.lift = axis("rise", "sink");
                if scheme == "rotor" {
                    // the pad's stick is the cyclic, both ways; the shoulder buttons are the pedals, and A is for haste
                    o.boost = on("sprint") || self.stick("jump") > 0.5;
                    o.jump = key("jump") > 0.0;
                    o.fwd = one(keys + stick - nose);
                    o.side = one(key("steerRight") - key("steerLeft"));
                    o.strafe = one(o.strafe + self.stick("steerRight") - self.stick("steerLeft"));
                    o.lift = one(o.lift + pedals);
                } else {
                    o.boost = on("sprint") || (!self.afoot && floored);
                    // standing, the stick walks it; flying, forward is down
                    o.fwd = one(keys + pedals + if self.afoot { stick } else { 0.0 });
                    o.nose = one(nose - stick);
                }
            }
        }
        if self.afoot && self.running { o.boost = true }
        o
    }
    /// what the right stick asks the camera to turn: to the right, and up
    pub fn look(&self) -> [f64; 2] { if self.pad.connected { let y = shape(self.pad.axes[3]); [shape(self.pad.axes[2]), if self.invert[1] { y } else { -y }] } else { [0.0; 2] } }
    /// and what the mouse does, pixels: to the right, and up
    pub fn dragged(&self) -> [f64; 2] { [self.drag[0], if self.invert[0] { self.drag[1] } else { -self.drag[1] }] }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_tap_between_two_pictures_is_seen_once() {
        let mut i = Input::default();
        i.press("KeyR");
        i.release("KeyR");
        i.begin(1.0 / 60.0);
        assert!(i.tapped("recover") && !i.held("recover"));
        i.end();
        i.begin(1.0 / 60.0);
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
    /// a made-up pad, held so for so many pictures; what each picture answered
    fn hold(i: &mut Input, pictures: usize, set: &[(usize, f64)], mut each: impl FnMut(&Input)) {
        i.pad = Pad { connected: true, axes: i.pad.axes, ..Default::default() };
        for (b, v) in set { i.pad.buttons[*b] = *v }
        for _ in 0..pictures { i.begin(1.0 / 60.0); each(i); i.end() }
    }
    #[test]
    fn a_pads_y_is_the_door_pressed_and_the_reset_held() {
        let mut i = Input::default();
        let mut said = vec![];
        let mut hear = |i: &Input| for a in ["enter", "recover", "heavy"] { if i.tapped(a) { said.push(a) } };
        hold(&mut i, 10, &[(3, 1.0)], &mut hear);
        hold(&mut i, 2, &[], &mut hear);
        hold(&mut i, 80, &[(3, 1.0)], &mut hear);
        hold(&mut i, 2, &[], &mut hear);
        // on foot with somebody to hit it is the heavy blow, and beside a horse it is the door, once, however long it is held
        (i.scheme, i.afoot, i.hands, i.door) = ("foot".into(), true, true, false);
        hold(&mut i, 10, &[(3, 1.0)], &mut hear);
        hold(&mut i, 2, &[], &mut hear);
        i.door = true;
        hold(&mut i, 80, &[(3, 1.0)], &mut hear);
        hold(&mut i, 2, &[], &mut hear);
        assert_eq!(said, ["enter", "recover", "heavy", "enter"]);
    }
    #[test]
    fn a_pad_in_everything_that_is_no_car() {
        let mut i = Input::default();
        i.pad.axes = [1.0, -1.0, 0.0, 0.0];
        i.scheme = "foot".into();
        i.afoot = true;
        hold(&mut i, 1, &[(0, 1.0)], |i| assert_eq!(i.intent(), Intent { fwd: 1.0, side: 1.0, jump: true, ..Default::default() }));
        // a click of the stick switches running on, and it goes on
        hold(&mut i, 1, &[(10, 1.0)], |_| ());
        hold(&mut i, 5, &[], |i| assert!(i.intent().boost));
        i.pad.axes = [0.0; 4];
        hold(&mut i, 20, &[], |_| ());
        assert!(!i.running);
        (i.scheme, i.afoot) = ("rotor".into(), false);
        i.pad.axes = [-1.0, -1.0, 0.0, 0.0];
        hold(&mut i, 1, &[(7, 1.0), (5, 1.0)], |i| assert_eq!(i.intent(), Intent { fwd: 1.0, side: 0.0, strafe: -1.0, lift: 1.0, turn: 1.0, ..Default::default() }));
        i.scheme = "wing".into();
        i.pad.axes = [1.0, -1.0, 0.0, 0.0];
        hold(&mut i, 1, &[(7, 1.0), (4, 1.0), (10, 1.0)], |i| assert_eq!(i.intent(), Intent { fwd: 1.0, side: 1.0, nose: -1.0, turn: -1.0, boost: true, ..Default::default() }));
        i.scheme = "ground".into();
        i.pad.axes = [0.0; 4];
        hold(&mut i, 1, &[(6, 0.5), (0, 1.0)], |i| assert_eq!(i.intent(), Intent { fwd: -0.5, jump: true, ..Default::default() }));
    }
    #[test]
    fn a_games_menu_has_the_cross_to_itself() {
        let mut i = Input::default();
        i.press("ArrowUp");
        i.begin(0.02);
        assert!(i.drive().throttle == 1.0 && i.game == [false; 6]);
        i.end();
        i.claim(true);
        assert_eq!(i.drive().throttle, 0.0);
        i.let_go();
        i.press("Enter");
        hold(&mut i, 1, &[(0, 1.0)], |i| assert!(i.game[4] && !i.drive().handbrake));
        // the A that chose is not also the handbrake
        i.claim(false);
        hold(&mut i, 2, &[(0, 1.0)], |i| assert!(!i.drive().handbrake));
        hold(&mut i, 1, &[], |_| ());
        hold(&mut i, 1, &[(0, 1.0)], |i| assert!(i.drive().handbrake));
        // held, it goes on: once, after 0.38 s, and then every 0.11 s
        let mut n = 0;
        hold(&mut i, 60, &[(13, 1.0)], |i| n += usize::from(i.game[1]));
        assert!((6..=8).contains(&n), "{n}");
        assert!(!i.taken("b13") && i.taken("b2"));
    }
    #[test]
    fn a_button_is_the_lights_or_a_blow() {
        let mut i = Input::default();
        hold(&mut i, 1, &[(2, 1.0), (6, 1.0)], |i| assert!(i.tapped("lights") && !i.tapped("map") && !i.tapped("strike")));
        hold(&mut i, 1, &[], |_| ());
        (i.scheme, i.afoot, i.hands) = ("foot".into(), true, true);
        hold(&mut i, 1, &[(2, 1.0), (6, 1.0)], |i| assert!(!i.tapped("lights") && !i.tapped("map") && i.tapped("strike")));
    }
    #[test]
    fn an_animals_mouth_has_its_buttons_to_itself() {
        let mut i = Input::default();
        let set = [(1, 1.0), (2, 1.0)];
        for (scheme, afoot) in [("foot", true), ("flap", false), ("flap", true)] {
            (i.scheme, i.afoot, i.beast) = (scheme.into(), afoot, true);
            hold(&mut i, 1, &set, |i| assert!(i.tapped("bite") && i.tapped("poop") && !["lights", "airFire", "airRocket", "dodge", "strike"].iter().any(|a| i.tapped(a))));
            hold(&mut i, 1, &[], |_| ());
            i.press("KeyX");
            hold(&mut i, 1, &[], |i| assert!(i.tapped("poop") && !i.tapped("airRocket")));
            i.release("KeyX");
        }
        // and nobody else has one
        (i.scheme, i.beast) = ("car".into(), false);
        hold(&mut i, 1, &set, |i| assert!(!i.tapped("bite") && !i.tapped("poop") && i.tapped("lights")));
    }
    #[test]
    fn a_player_has_keys_of_their_own() {
        let (mut i, mut b) = (Input::default(), Binds::default());
        for a in actions() { for pad in [false, true] { assert_eq!(i.clashes(a, pad), [], "{a}, as it came") } }
        b.set("horn", false, vec!["KeyP".into()]);
        b.set("horn", true, vec!["b11".into()]);
        i.bind(&b);
        i.press("KeyF");
        i.begin(0.01);
        assert!(!i.tapped("horn") && i.tapped("lights") == false);
        i.end();
        i.press("KeyP");
        hold(&mut i, 1, &[], |i| assert!(i.tapped("horn")));
        i.let_go();
        hold(&mut i, 1, &[(11, 1.0)], |i| assert!(i.tapped("horn")));
        assert_eq!(i.clashes("horn", true), []);
        // two at once in a car; a jump is for those on foot, who then cannot get in; and a blow is no trouble to a driver
        for (a, code, other) in [("horn", "KeyL", Some("lights")), ("jump", "KeyG", Some("enter")), ("strike", "ShiftLeft", Some("sprint")), ("heavy", "ControlLeft", None)] {
            let mut b = Binds::default();
            b.set(a, false, vec![code.into()]);
            i.bind(&b);
            assert_eq!(i.clashes(a, false).iter().map(|c| c.1).collect::<Vec<_>>(), other.into_iter().collect::<Vec<_>>(), "{a}");
            if let Some(o) = other { assert!(i.clashes(o, false).iter().any(|c| c.1 == a)) }
        }
        // back to what it was is no change
        b.set("horn", false, vec!["KeyF".into()]);
        b.set("horn", true, vec![]);
        assert_eq!(b, Binds::default());
    }
    #[test]
    fn one_key_is_two_things() {
        let mut i = Input::default();
        i.press("KeyR");
        i.begin(0.01);
        assert!(i.tapped("recover") && !i.held("rise"));
        i.scheme = "rotor".into();
        assert!(!i.tapped("recover") && i.intent().lift == 1.0);
        i.end();
        // the arrows are a pilot's stick and a driver's pedals
        i.let_go();
        i.press("ArrowUp");
        assert_eq!((i.intent().fwd, i.drive().throttle), (1.0, 1.0));
        i.scheme = "wing".into();
        assert_eq!((i.intent().fwd, i.intent().nose), (0.0, -1.0));
    }
}
