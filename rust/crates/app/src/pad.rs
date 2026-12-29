//! A pad, put in the browser's standard order (`piedmont_engine::input::Pad`). Not tried on a real one yet: the machine
//! this was written on has none.
use piedmont_engine::{feel::Shake, input::Pad};

/// a motor's strength as the drivers count it
#[cfg(any(target_os = "linux", windows, test))]
fn hard(v: f64) -> u16 { (v.clamp(0.0, 1.0) * 65_535.0).round() as u16 }

#[cfg(target_os = "linux")]
pub struct Pads { dev: Option<evdev::Device>, look: std::time::Instant, /** what it does now; it stops when this is let go */ effect: Option<evdev::FFEffect> }
#[cfg(target_os = "linux")]
impl Pads {
    pub fn new() -> Self { Pads { dev: find(), look: std::time::Instant::now(), effect: None } }
    pub fn read(&mut self) -> Pad {
        // one that is plugged in later is found within a few seconds
        if self.dev.is_none() && self.look.elapsed().as_secs() >= 3 { self.look = std::time::Instant::now(); self.dev = find() }
        let Some(d) = &self.dev else { return Pad::default() };
        match state(d) { Ok(p) => p, Err(_) => { (self.dev, self.effect) = (None, None); Pad::default() } }
    }
    /// why no pad can be shaken
    pub fn still(&self) -> Option<&'static str> { None }
    /// (one that has no motors, or that this user may only read, stays still)
    pub fn shake(&mut self, s: Shake) {
        let Some(d) = self.dev.as_mut().filter(|d| d.supported_ff().is_some_and(|f| f.contains(evdev::FFEffectCode::FF_RUMBLE))) else { return };
        self.effect = None;
        let kind = evdev::FFEffectKind::Rumble { strong_magnitude: hard(s.strong), weak_magnitude: hard(s.weak) };
        let what = evdev::FFEffectData { direction: 0, trigger: Default::default(), replay: evdev::FFReplay { length: (s.s * 1000.0) as u16, delay: 0 }, kind };
        if let Ok(mut e) = d.upload_ff_effect(what) { if e.play(1).is_ok() { self.effect = Some(e) } }
    }
}
#[cfg(target_os = "linux")]
fn find() -> Option<evdev::Device> { evdev::enumerate().map(|(_, d)| d).find(|d| d.supported_keys().is_some_and(|k| k.contains(evdev::KeyCode::BTN_SOUTH))) }
#[cfg(target_os = "linux")]
fn state(d: &evdev::Device) -> std::io::Result<Pad> {
    let (keys, abs) = (d.get_key_state()?, d.get_abs_state()?);
    Ok(arrange(d.input_id().vendor(), &|k| keys.contains(evdev::KeyCode(k)), &|a| {
        d.supported_absolute_axes().is_some_and(|s| s.contains(evdev::AbsoluteAxisCode(a))).then(|| { let i = &abs[a as usize]; [i.value, i.minimum, i.maximum] })
    }))
}
/// What Linux says of a pad, in the browser's order. `down` answers for a key's number and `axis` with the value, the
/// least and the most of an axis that is there. Numbers and not names: the names say more than the drivers keep to.
#[cfg(any(target_os = "linux", test))]
fn arrange(vendor: u16, down: &dyn Fn(u16) -> bool, axis: &dyn Fn(u16) -> Option<[i32; 3]>) -> Pad {
    let mut p = Pad { connected: true, ..Default::default() };
    // 0x133 and 0x134 are the upper and the left button to the drivers of Sony and Nintendo, who go by the place. All
    // others go by the letter of an Xbox pad, where X is on the left and Y above.
    let (left, upper) = if matches!(vendor, 0x054c | 0x057e) { (0x134, 0x133) } else { (0x133, 0x134) };
    for (i, k) in [(0, 0x130), (1, 0x131), (2, left), (3, upper), (4, 0x136), (5, 0x137), (6, 0x138), (7, 0x139), (8, 0x13a), (9, 0x13b), (10, 0x13d), (11, 0x13e), (12, 0x220), (13, 0x221), (14, 0x222), (15, 0x223), (16, 0x13c)] { if down(k) { p.buttons[i] = 1.0 } }
    let part = |a: u16| axis(a).map(|[v, lo, hi]| f64::from(v - lo) / f64::from((hi - lo).max(1)));
    // Over Bluetooth some pads have the triggers as brake and gas, and the right stick where the triggers would be.
    let far = axis(3).is_none() && axis(9).is_some() && axis(10).is_some();
    let (triggers, right) = if far { ([10, 9], [2, 5]) } else { ([2, 5], [3, 4]) };
    for (i, a) in triggers.into_iter().enumerate() { if let Some(v) = part(a) { p.buttons[6 + i] = v } }
    for (i, a) in [0, 1, right[0], right[1]].into_iter().enumerate() { if let Some(v) = part(a) { p.axes[i] = v * 2.0 - 1.0 } }
    for (a, less, more) in [(17, 12, 13), (16, 14, 15)] { if let Some([v, ..]) = axis(a) { if v < 0 { p.buttons[less] = 1.0 } if v > 0 { p.buttons[more] = 1.0 } } }
    p
}

#[cfg(any(windows, target_vendor = "apple"))]
pub struct Pads { all: Option<gilrs::Gilrs>, /** the cross of each pad, by what is told of it: up, down, left, right */ cross: std::collections::HashMap<gilrs::GamepadId, [bool; 4]>, /** what the motors do now */ #[cfg(windows)] effect: Option<gilrs::ff::Effect> }
#[cfg(any(windows, target_vendor = "apple"))]
impl Pads {
    pub fn new() -> Self { Pads { all: gilrs::Gilrs::new().map_err(|e| eprintln!("piedmont: no pads: {e}")).ok(), cross: Default::default(), #[cfg(windows)] effect: None } }
    pub fn read(&mut self) -> Pad {
        use gilrs::{Axis as A, Button as B, EventType as E};
        let Some(all) = &mut self.all else { return Pad::default() };
        while let Some(e) = all.next_event() {
            let (b, on) = match e.event { E::ButtonPressed(b, _) => (b, true), E::ButtonReleased(b, _) => (b, false), E::Connected => { eprintln!("piedmont: a pad: {}", all.gamepad(e.id).name()); continue } _ => continue };
            if let Some(i) = [B::DPadUp, B::DPadDown, B::DPadLeft, B::DPadRight].iter().position(|d| *d == b) { self.cross.entry(e.id).or_default()[i] = on }
        }
        let Some((id, g)) = all.gamepads().next() else { return Pad::default() };
        let mut p = Pad { connected: true, ..Default::default() };
        for (i, b) in [B::South, B::East, B::West, B::North, B::LeftTrigger, B::RightTrigger, B::LeftTrigger2, B::RightTrigger2, B::Select, B::Start, B::LeftThumb, B::RightThumb, B::DPadUp, B::DPadDown, B::DPadLeft, B::DPadRight, B::Mode].into_iter().enumerate() { p.buttons[i] = g.button_data(b).map_or(0.0, |d| f64::from(d.value())) }
        // Where the cross is one switch, as on a Mac, its four ways are told in turn, and nobody can be asked how they stand.
        if let Some(c) = self.cross.get(&id) { for i in 0..4 { if c[i] { p.buttons[12 + i] = 1.0 } } }
        // (up is more there, and less in a browser)
        p.axes = [f64::from(g.value(A::LeftStickX)), -f64::from(g.value(A::LeftStickY)), f64::from(g.value(A::RightStickX)), -f64::from(g.value(A::RightStickY))];
        p
    }
    #[cfg(windows)]
    pub fn still(&self) -> Option<&'static str> { None }
    /// (gilrs has force feedback for Linux and for Windows by XInput, and none for a Mac)
    #[cfg(not(windows))]
    pub fn still(&self) -> Option<&'static str> { Some("On a Mac this program can read a pad and not shake it. The page can, where the browser does") }
    #[cfg(not(windows))]
    pub fn shake(&mut self, _: Shake) {}
    /// The same pad that is read, by XInput. It counts time in pieces of 50 ms.
    #[cfg(windows)]
    pub fn shake(&mut self, s: Shake) {
        use gilrs::ff::{BaseEffect, BaseEffectType as K, EffectBuilder, Replay, Ticks};
        let Some(all) = &mut self.all else { return };
        let Some(id) = all.gamepads().next().filter(|g| g.1.is_ff_supported()).map(|g| g.0) else { return };
        let one = |kind| BaseEffect { kind, scheduling: Replay { play_for: Ticks::from_ms((s.s * 1000.0) as u32), ..Default::default() }, envelope: Default::default() };
        self.effect = EffectBuilder::new().add_effect(one(K::Strong { magnitude: hard(s.strong) })).add_effect(one(K::Weak { magnitude: hard(s.weak) })).repeat(gilrs::ff::Repeat::For(Ticks::from_ms((s.s * 1000.0) as u32))).gamepads(&[id]).finish(all).ok();
        if let Some(e) = &self.effect { let _ = e.play(); }
    }
}
#[cfg(not(any(target_os = "linux", windows, target_vendor = "apple")))]
pub struct Pads;
#[cfg(not(any(target_os = "linux", windows, target_vendor = "apple")))]
impl Pads { pub fn new() -> Self { Pads } pub fn read(&mut self) -> Pad { Pad::default() } pub fn still(&self) -> Option<&'static str> { Some("Pads are not read here") } pub fn shake(&mut self, _: Shake) {} }

#[cfg(test)]
mod tests {
    use super::*;
    use piedmont_engine::input::Input;
    use std::collections::BTreeMap;

    /// a pad that is not there: its maker, what is held, and where its axes are
    fn made_up(vendor: u16, keys: &[u16], axes: &[(u16, [i32; 3])]) -> Pad {
        let axes: BTreeMap<_, _> = axes.iter().copied().collect();
        arrange(vendor, &|k| keys.contains(&k), &|a| axes.get(&a).copied())
    }
    const STICK: [i32; 3] = [0, -32768, 32767];
    #[test]
    fn a_motor_at_its_most() { assert_eq!([0.0, 0.5, 1.0, 7.0].map(hard), [0, 32_768, 65_535, 65_535]) }
    #[test]
    fn a_made_up_xbox_pad_drives() {
        // right trigger half in, left stick to the right, by a cable
        let axes = [(0, [32767, -32768, 32767]), (1, STICK), (2, [0, 0, 1023]), (3, STICK), (4, STICK), (5, [512, 0, 1023]), (16, [0, -1, 1]), (17, [-1, -1, 1])];
        let mut i = Input::default();
        i.pad = made_up(0x045e, &[0x133], &axes);
        assert_eq!((i.pad.buttons[2], i.pad.buttons[3], i.pad.buttons[12]), (1.0, 0.0, 1.0));
        assert!((i.pad.buttons[7] - 0.5).abs() < 0.01 && i.pad.buttons[6] == 0.0 && i.pad.axes[0] == 1.0 && i.pad.axes[1].abs() < 1e-4);
        let c = i.drive();
        assert!(c.throttle > 0.3 && c.throttle < 0.7 && c.brake == 0.0 && c.steer != 0.0, "{c:?}");
        i.pad = made_up(0x045e, &[0x134], &axes);
        assert_eq!((i.pad.buttons[2], i.pad.buttons[3]), (0.0, 1.0));
    }
    #[test]
    fn the_buttons_of_other_makers_and_ways_are_where_they_should_be() {
        // Sony's driver goes by the place: 0x134 is the square, on the left
        assert_eq!(made_up(0x054c, &[0x134], &[]).buttons[2], 1.0);
        assert_eq!(made_up(0x054c, &[0x133], &[]).buttons[3], 1.0);
        // by Bluetooth: the right stick on 2 and 5, the triggers on 10 (left) and 9
        let p = made_up(0x045e, &[], &[(0, STICK), (1, STICK), (2, [65535, 0, 65535]), (5, [0, 0, 65535]), (9, [1023, 0, 1023]), (10, [0, 0, 1023])]);
        assert_eq!((p.axes[2], p.axes[3], p.buttons[6], p.buttons[7]), (1.0, -1.0, 0.0, 1.0));
        // a cross that is four buttons
        assert_eq!(made_up(0x057e, &[0x223], &[]).buttons[15], 1.0);
    }
}
