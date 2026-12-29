//! The menu's page of keys and buttons: what does what, as the game has it now, and another for whatever one likes. Two
//! that ask for the same are shown and not forbidden: whoever wants it so has it so.
use super::Act;
use crate::style::{Caps, Card, Item, Kind, Pane};
use piedmont_engine::input::{Binds, Input, Pad};

/// how many keys one thing can have
const MOST: usize = 4;
/// what belongs to the program or to the system, and never to a game
const KEPT: [&str; 9] = ["Escape", "F5", "F6", "F11", "F12", "Backquote", "MetaLeft", "MetaRight", "ContextMenu"];

/// a title over some rows; what a player can do, and the name the game has for it; and what is always the same
enum Is { Over(&'static str), Does(&'static str, &'static str), Fixed(&'static str, &'static str, &'static str), Back }
use Is::*;
const ALL: &[Is] = &[
    Over("Everywhere"), Does("Get in or out", "enter"), Does("Back on the road", "recover"), Does("Next vehicle", "drive"), Fixed("The one before", "Shift Tab", "cross left"), Fixed("A new one of it", "the same, held", "the same, held"), Does("On foot", "walk"),
    Does("Camera", "camera"), Fixed("Look about", "mouse", "right stick"), Does("Fly freely", "freefly"), Does("Lights", "lights"), Does("Hide the display", "interface"), Fixed("Menu", "Escape", "Menu"),
    Over("The map"), Does("Open it", "map"), Does("Nearer", "mapIn"), Does("Further", "mapOut"), Does("As it was", "mapReset"),
    Over("Driving"), Does("Drive, walk", "throttle"), Does("Brake, back", "brake"), Does("Left", "steerLeft"), Does("Right", "steerRight"), Does("Handbrake", "handbrake"), Does("Horn", "horn"), Does("Fire a rocket", "fire"), Does("Fire the gun", "gun"),
    Over("On foot and as an animal"), Does("Jump", "jump"), Does("Run, while it is held", "sprint"), Does("Run, on and off", "run"), Does("Turn left", "turnLeft"), Does("Turn right", "turnRight"), Does("Bite, graze", "bite"), Does("Leave a heap", "poop"),
    Over("In the air"), Does("Up", "rise"), Does("Down", "sink"), Does("Nose up", "noseUp"), Does("Nose down", "noseDown"), Does("Roll left", "rollLeft"), Does("Roll right", "rollRight"), Does("Tail to the left", "yawLeft"), Does("Tail to the right", "yawRight"), Does("Fire the gun", "airFire"), Does("Fire a rocket", "airRocket"), Does("Lights", "airLights"),
    Over("Fighting and magic"), Does("Strike", "strike"), Does("Heavy blow", "heavy"), Does("Guard", "guard"), Does("Dodge", "dodge"), Does("Cast the spell", "cast"), Does("Next spell", "nextSpell"), Does("Next weapon", "nextWeapon"),
    Over("Games"), Does("Task before", "objPrev"), Does("Next task", "objNext"), Does("Fold the list", "objList"),
    Over(""), Back,
];
/// what people read for something the game has a name for; two of them are called the same, and it says which
fn called(action: &str) -> String {
    let (mut over, twice) = ("", |n: &str| ALL.iter().filter(|i| matches!(i, Does(l, _) if *l == n)).count() > 1);
    for i in ALL { match i { Over(o) => over = o, Does(l, a) if *a == action => return if twice(l) { format!("{l} ({})", over.to_lowercase()) } else { l.to_string() }, _ => {} } }
    action.into()
}
/// what is written on a key or a button
pub(super) fn name(c: &str) -> String {
    const PAD: [&str; 17] = ["A", "B", "X", "Y", "LB", "RB", "LT", "RT", "View", "Menu", "left stick in", "right stick in", "cross up", "cross down", "cross left", "cross right", "Home"];
    if let Some(n) = c.strip_prefix('b').and_then(|n| n.parse::<usize>().ok()) { return PAD.get(n).map_or(c.into(), |s| s.to_string()) }
    if let Some(a) = c.strip_prefix('a').filter(|a| a.ends_with(['+', '-'])) { let (n, s) = a.split_at(a.len() - 1); return format!("{} stick {}", if n < "2" { "left" } else { "right" }, match (n, s) { ("0" | "2", "-") => "left", ("0" | "2", _) => "right", (_, "-") => "up", _ => "down" }) }
    match c {
        "ShiftLeft" => "Shift", "ShiftRight" => "right Shift", "ControlLeft" => "Control", "ControlRight" => "right Control", "AltLeft" => "Alt", "AltRight" => "right Alt", "Mouse0" => "left click", "Mouse1" => "middle click", "Mouse2" => "right click",
        "Equal" => "=", "Minus" => "-", "Comma" => ",", "Period" => ".", "Slash" => "/", "Backslash" => "\\", "Semicolon" => ";", "Quote" => "'", "BracketLeft" => "[", "BracketRight" => "]", "NumpadAdd" => "Num +", "NumpadSubtract" => "Num -",
        c => return if let Some(n) = c.strip_prefix("Numpad") { format!("Num {n}") } else { ["Key", "Arrow", "Digit"].iter().find_map(|p| c.strip_prefix(p)).unwrap_or(c).into() },
    }.into()
}

/// What the page is doing. It has nothing of its own of what the keys are: that is the game's (`Input`) and what is kept (`Binds`).
#[derive(Default)]
pub(super) struct Page { pub open: bool, row: usize, /** the next key or button is for this row; true: besides those it has */ wait: Option<bool>, /** the key that was taken, while it is still down */ last: String, says: String }
impl Page {
    pub fn show(&mut self, on: bool) { *self = Page { open: on, row: 1, ..Page::default() } }
    pub fn waits(&self) -> bool { self.wait.is_some() }
    pub fn forget(&mut self) { self.wait = None; self.says = "It is as it was.".into() }
    fn action(&self) -> Option<&'static str> { match ALL[self.row] { Does(_, a) => Some(a), _ => None } }
    fn go(&mut self, by: isize) {
        let n = ALL.len() as isize;
        loop { self.row = (self.row as isize + by).rem_euclid(n) as usize; if matches!(ALL[self.row], Does(..) | Back) { break } }
        self.says.clear()
    }
    /// the row in hand, among all of them
    pub fn at(&self) -> usize { self.row }
    /// True: `b` is another now.
    pub fn act(&mut self, b: &mut Binds, a: Act) -> bool {
        if self.waits() { return false }
        match a {
            Act::Up => self.go(-1), Act::Down => self.go(1), Act::Back => self.open = false,
            Act::Take | Act::Right if self.action().is_some() => { self.wait = Some(a == Act::Right); self.says.clear() }
            Act::Take if matches!(ALL[self.row], Back) => { self.says = "Every key and button is as it came.".into(); let was = std::mem::take(b); return was != *b }
            Act::Left => if let Some(a) = self.action() { self.says = "As it came.".into(); let k = b.keys.remove(a).is_some(); return b.pads.remove(a).is_some() || k },
            _ => {}
        }
        false
    }
    /// this row has none, of the keys or of the pad's buttons
    pub fn none(&mut self, i: &Input, b: &mut Binds, pad: bool) -> bool {
        let Some(a) = self.action().filter(|_| !self.waits()) else { return false };
        self.says = if pad { "No button does it now." } else { "No key does it now." }.into();
        self.set(i, b, a, pad, vec![])
    }
    /// (the mouse's buttons stay: one cannot press them for it here, where they are the menu's)
    fn set(&self, i: &Input, b: &mut Binds, a: &str, pad: bool, mut codes: Vec<String>) -> bool {
        let has = i.of(a, pad);
        if !pad { codes.extend(has.iter().filter(|c| c.starts_with("Mouse")).cloned()) }
        if has == codes { return false }
        b.set(a, pad, codes);
        true
    }
    fn take(&mut self, i: &Input, b: &mut Binds, code: &str, pad: bool) -> bool {
        let (Some(more), Some(a)) = (self.wait, self.action()) else { return false };
        if KEPT.contains(&code) || code == "b9" { self.says = format!("{} is always the same. Another?", name(code)); return false }
        self.wait = None;
        let mut codes = if more { i.of(a, pad) } else { vec![] };
        codes.retain(|c| c != code && !c.starts_with("Mouse"));
        codes.push(code.into());
        if codes.len() > MOST { codes.remove(0); }
        self.set(i, b, a, pad, codes)
    }
    /// A key, before the menu makes anything of it. None: it is not for this. True: `b` is another now.
    pub fn key(&mut self, i: &Input, b: &mut Binds, code: &str, again: bool) -> Option<bool> {
        if again && self.last == code { return Some(false) }
        self.last.clear();
        if !self.waits() { return if matches!(code, "Backspace" | "Delete") { Some(!again && self.none(i, b, false)) } else { None } }
        if again { return Some(false) }
        if code == "Escape" { self.forget(); return Some(false) }
        self.last = code.into();
        Some(self.take(i, b, code, false))
    }
    /// The pad while a key or button is waited for. The right stick looks about, whatever else happens.
    pub fn pad(&mut self, i: &Input, b: &mut Binds, p: &Pad, was: &Pad) -> bool {
        if !p.connected { return false }
        let button = (0..p.buttons.len()).find(|n| p.buttons[*n] > 0.5 && was.buttons[*n] <= 0.5).map(|n| format!("b{n}"));
        let stick = || (0..2).flat_map(|n| [(n, 1.0, '+'), (n, -1.0, '-')]).find(|(n, s, _)| p.axes[*n] * s > 0.6 && was.axes[*n] * s <= 0.6).map(|(n, _, c)| format!("a{n}{c}"));
        button.or_else(stick).is_some_and(|c| self.take(i, b, &c, true))
    }
    /// the mouse over one of its rows
    pub fn over(&mut self, i: usize) -> bool {
        if self.waits() || !matches!(ALL.get(i), Some(Does(..) | Back)) { return false }
        if self.row != i { self.row = i; self.says.clear() }
        true
    }
    /// what is asked for, while it is
    pub fn card(&self) -> Option<Card> { let Some(Does(name, _)) = ALL.get(self.row).filter(|_| self.waits()) else { return None }; Some(Card { title: name.to_string(), ask: "Press a key, or a button of the pad".into(), help: if self.says.is_empty() { "Escape, or the pad's Menu: leave it as it was".into() } else { self.says.clone() } }) }
    pub fn pane(&self, i: &Input) -> Pane {
        let codes = |a: &str, pad: bool| {
            let all = i.of(a, pad);
            let mut c = Caps { caps: all.iter().map(|c| name(c)).collect(), words: String::new(), twice: !i.clashes(a, pad).is_empty() };
            match a {
                "recover" if pad && all.iter().any(|c| i.of("enter", true).contains(c)) => c.words = "held".into(),
                "drive" | "map" if pad && all.is_empty() => { let b = if a == "map" { "b13" } else { "b15" }; if !i.taken(b) { c.caps.push(name(b)) } }
                _ => {}
            }
            c
        };
        let row = |name: &str, kind: Kind| Item { name: name.into(), kind, ..Item::default() };
        let words = |s: &str| Caps { words: s.into(), ..Caps::default() };
        let rows = ALL.iter().map(|is| match is {
            Over(s) => row(s, Kind::Head),
            Does(l, a) => row(l, Kind::Keys([codes(a, false), codes(a, true)])),
            Fixed(l, k, p) => row(l, Kind::Keys([words(k), words(if *l == "The one before" && i.taken("b14") { "" } else { p })])),
            Back => row("Put every key back", Kind::Act),
        }).collect();
        Pane { title: "Keys and pad".into(), rows, help: Some(self.help(i)).filter(|s| !s.is_empty()), ..Pane::default() }
    }
    fn help(&self, i: &Input) -> String {
        let two: Vec<String> = self.action().into_iter().flat_map(|a| [false, true].into_iter().flat_map(move |pad| i.clashes(a, pad))).map(|(c, a)| format!("{} is also: {}", name(&c), called(a))).collect();
        if !two.is_empty() { return format!("! {}", two.join("; ")) }
        if !self.says.is_empty() { return self.says.clone() }
        // (what a hand can do here stands under the whole menu)
        String::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use piedmont_engine::input;
    #[test]
    fn every_row_is_something_the_game_knows_and_only_once() {
        let mut seen = std::collections::HashSet::new();
        for i in ALL { if let Does(l, a) = i { assert!(seen.insert(a) && input::usual(a, false).is_some(), "{l}: {a}") } }
        // (all but those that are always the same)
        for a in input::actions() { assert!(seen.contains(&a) || matches!(a, "pause" | "confirm"), "{a} cannot be changed") }
    }
    #[test]
    fn names_of_keys() { assert_eq!(["KeyW", "ArrowUp", "Digit0", "Numpad0", "b7", "a0-", "a1+", "Mouse0", "Tab"].map(name), ["W", "Up", "0", "Num 0", "RT", "left stick left", "left stick down", "left click", "Tab"]) }
}
