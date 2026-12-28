//! A pad, put in the browser's standard order (`piedmont_engine::input::Pad`). Not tried on a real one yet: the machine
//! this was written on has none.
use piedmont_engine::input::Pad;

#[cfg(target_os = "linux")]
pub struct Pads { dev: Option<evdev::Device>, look: std::time::Instant }
#[cfg(target_os = "linux")]
impl Pads {
    pub fn new() -> Self { Pads { dev: find(), look: std::time::Instant::now() } }
    pub fn read(&mut self) -> Pad {
        // one that is plugged in later is found within a few seconds
        if self.dev.is_none() && self.look.elapsed().as_secs() >= 3 { self.look = std::time::Instant::now(); self.dev = find() }
        let Some(d) = &self.dev else { return Pad::default() };
        match state(d) { Ok(p) => p, Err(_) => { self.dev = None; Pad::default() } }
    }
}
#[cfg(target_os = "linux")]
fn find() -> Option<evdev::Device> { evdev::enumerate().map(|(_, d)| d).find(|d| d.supported_keys().is_some_and(|k| k.contains(evdev::KeyCode::BTN_SOUTH))) }
#[cfg(target_os = "linux")]
fn state(d: &evdev::Device) -> std::io::Result<Pad> {
    use evdev::{AbsoluteAxisCode as A, KeyCode as K};
    let (keys, abs) = (d.get_key_state()?, d.get_abs_state()?);
    let mut p = Pad { connected: true, ..Default::default() };
    for (i, k) in [(0, K::BTN_SOUTH), (1, K::BTN_EAST), (2, K::BTN_WEST), (3, K::BTN_NORTH), (4, K::BTN_TL), (5, K::BTN_TR), (6, K::BTN_TL2), (7, K::BTN_TR2), (8, K::BTN_SELECT), (9, K::BTN_START), (10, K::BTN_THUMBL), (11, K::BTN_THUMBR), (16, K::BTN_MODE)] { if keys.contains(k) { p.buttons[i] = 1.0 } }
    let has = |a: A| d.supported_absolute_axes().is_some_and(|s| s.contains(a));
    let part = |a: A| { let i = &abs[a.0 as usize]; f64::from(i.value - i.minimum) / f64::from((i.maximum - i.minimum).max(1)) };
    for (i, a) in [(6, A::ABS_Z), (7, A::ABS_RZ)] { if has(a) { p.buttons[i] = part(a) } }
    for (i, a) in [A::ABS_X, A::ABS_Y, A::ABS_RX, A::ABS_RY].into_iter().enumerate() { if has(a) { p.axes[i] = part(a) * 2.0 - 1.0 } }
    for (a, less, more) in [(A::ABS_HAT0Y, 12, 13), (A::ABS_HAT0X, 14, 15)] { if has(a) { let v = abs[a.0 as usize].value; if v < 0 { p.buttons[less] = 1.0 } if v > 0 { p.buttons[more] = 1.0 } } }
    Ok(p)
}

#[cfg(any(windows, target_vendor = "apple"))]
pub struct Pads { all: Option<gilrs::Gilrs> }
#[cfg(any(windows, target_vendor = "apple"))]
impl Pads {
    pub fn new() -> Self { Pads { all: gilrs::Gilrs::new().ok() } }
    pub fn read(&mut self) -> Pad {
        use gilrs::{Axis as A, Button as B};
        let Some(all) = &mut self.all else { return Pad::default() };
        while all.next_event().is_some() {}
        let Some((_, g)) = all.gamepads().next() else { return Pad::default() };
        let mut p = Pad { connected: true, ..Default::default() };
        for (i, b) in [B::South, B::East, B::West, B::North, B::LeftTrigger, B::RightTrigger, B::LeftTrigger2, B::RightTrigger2, B::Select, B::Start, B::LeftThumb, B::RightThumb, B::DPadUp, B::DPadDown, B::DPadLeft, B::DPadRight, B::Mode].into_iter().enumerate() { p.buttons[i] = g.button_data(b).map_or(0.0, |d| f64::from(d.value())) }
        // (up is more there, and less in a browser)
        p.axes = [f64::from(g.value(A::LeftStickX)), -f64::from(g.value(A::LeftStickY)), f64::from(g.value(A::RightStickX)), -f64::from(g.value(A::RightStickY))];
        p
    }
}
#[cfg(not(any(target_os = "linux", windows, target_vendor = "apple")))]
pub struct Pads;
#[cfg(not(any(target_os = "linux", windows, target_vendor = "apple")))]
impl Pads { pub fn new() -> Self { Pads } pub fn read(&mut self) -> Pad { Pad::default() } }
