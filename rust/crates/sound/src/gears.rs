//! Road speed in, engine speed out: `Drivetrain` of `@apex/enginesim`, `game/vehicle/riding.ts`, and the gearbox a car's
//! document describes (`enginesound.ts`).
use serde_json::Value;

#[derive(Clone, Debug, PartialEq)]
pub struct Gears { pub ratios: Vec<f64>, pub last: f64, pub radius: f64, pub idle: f64, pub redline: f64, pub up: f64, pub down: f64, pub shift: f64 }
/// what a car without an engine of its own is given (`tuning.ts`)
impl Default for Gears { fn default() -> Self { Gears { ratios: vec![3.9, 2.35, 1.62, 1.24, 1.0, 0.82], last: 1.3939, radius: 0.34, idle: 850.0, redline: 7000.0, up: 6500.0, down: 2200.0, shift: 0.18 } } }
impl Gears {
    /// Of a car without an engine of its own: top gear is at the redline at the speed the car gets to (`autoGearToVmax`).
    pub fn to(vmax: f64) -> Gears {
        let g = Gears::default();
        if !(vmax > 0.0) { return g }
        let last = (g.redline / 60.0 * 2.0 * std::f64::consts::PI * g.radius / (g.ratios[g.ratios.len() - 1] * vmax)).clamp(1.0, 6.0);
        Gears { last, ..g }
    }
    /// of a car that brings its own engine: it changes up near its own redline
    pub fn of(def: &Value, radius: f64) -> Option<Gears> {
        let e = &def["engine"];
        let (idle, redline) = (e["idle_rpm"].as_f64()?, e["redline_rpm"].as_f64()?);
        let ratios: Vec<f64> = e["gears"].as_array()?.iter().filter_map(Value::as_f64).filter(|g| *g > 0.0).collect();
        if ratios.is_empty() { return None }
        // the widest step between two gears: changing down any sooner than this lands past where it changes up
        let step = ratios.windows(2).map(|w| w[0] / w[1]).fold(1.0, f64::max);
        let up = idle + (redline - idle) * 0.85;
        Some(Gears { ratios, last: e["final_drive"].as_f64()?, radius, idle, redline, up, down: (idle + (redline - idle) * 0.35).min(up / step * 0.9), shift: if redline < 3500.0 { 0.45 } else { 0.18 } })
    }
}
piedmont_tune::knobs! {
    /// how the gears of the player's car are changed, as far as one hears it
    pub struct Changes "engine", "Engine sound" in "heard" {
        up: "Upshift point", "x", [0.4, 1.15, 0.01], 1.0, "Engine speed for shifting up, relative to the car's own.";
        down: "Downshift point", "x", [0.3, 1.0, 0.01], 1.0, "Engine speed for shifting down, relative to the car's own.";
        time: "Shift time", "x", [0.2, 6.0, 0.1], 1.0, "Relative to the usual fifth of a second.";
    }
}
/// the engine speed a road speed asks for, with the gap of a gear being changed
#[derive(Clone, Debug)]
pub struct Drivetrain { pub changes: Changes, pub gears: Gears, pub gear: usize, pub rpm: f64, /** what the engine sees, which in the middle of a change is not what the driver presses */ pub pedal: f64, left: f64, from: f64 }
impl Drivetrain {
    pub fn new(gears: Gears) -> Self { let rpm = gears.idle; Drivetrain { changes: Changes::default(), gears, gear: 0, rpm, pedal: 0.0, left: 0.0, from: 0.0 } }
    pub fn reset(&mut self) { (self.gear, self.rpm, self.pedal, self.left) = (0, self.gears.idle, 0.0, 0.0) }
    fn geared(&self, speed: f64) -> f64 { speed.abs() / self.gears.radius * (self.gears.ratios[self.gear] * self.gears.last) * (60.0 / (2.0 * std::f64::consts::PI)) }
    pub fn update(&mut self, speed: f64, throttle: f64, dt: f64) {
        if self.left > 0.0 {
            self.left = (self.left - dt).max(0.0);
            let done = 1.0 - self.left / (self.gears.shift * self.changes.time);
            let target = self.geared(speed).max(self.gears.idle);
            // off load it falls towards idle before the new gear picks it up
            let dip = self.from.min(target) * 0.72;
            self.rpm = if done < 0.55 { self.from + (dip - self.from) * (done / 0.55) } else { dip + (target - dip) * ((done - 0.55) / 0.45) };
            self.pedal = throttle * 0.12;
            return
        }
        let geared = self.geared(speed);
        if self.gear + 1 < self.gears.ratios.len() && geared > self.gears.up * self.changes.up { return self.shift(self.gear + 1, geared) }
        // (who changes up sooner changes down as much sooner, or it would never settle)
        if self.gear > 0 && geared < self.gears.down * self.changes.down * self.changes.up.min(1.0) { return self.shift(self.gear - 1, geared) }
        self.rpm = geared.max(self.gears.idle).min(self.gears.redline);
        self.pedal = throttle;
    }
    fn shift(&mut self, to: usize, from: f64) { (self.from, self.gear, self.left, self.pedal) = (from.max(self.gears.idle), to, self.gears.shift * self.changes.time, 0.0) }
}

/// how what one rides, sails or flies is geared
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum How { Wheels, Boat, Wing, Rotor }
/// `free`: nothing holds the engine back; `parked`: nobody is at the lever
#[derive(Clone, Copy, Debug)]
pub struct Load { pub how: How, pub speed: f64, pub top: f64, pub effort: f64, pub free: bool, pub parked: bool }
#[derive(Default)]
pub struct Riding { pub rpm: f64, pub pedal: f64, gearbox: Option<([f64; 3], Drivetrain)> }
impl Riding {
    pub fn tick(&mut self, dt: f64, r: &Load, idle: f64, redline: f64) {
        if self.rpm == 0.0 { self.rpm = idle }
        let effort = r.effort.clamp(0.0, 1.0);
        if r.how == How::Wheels {
            let key = [idle, redline, r.top];
            if self.gearbox.as_ref().is_none_or(|b| b.0 != key) {
                // flat out in top gear is just short of the redline
                let last = redline * 0.95 * 2.0 * std::f64::consts::PI * 0.3 / (60.0 * r.top.max(1.0));
                self.gearbox = Some((key, Drivetrain::new(Gears { ratios: vec![2.9, 2.05, 1.55, 1.22, 1.0], last, radius: 0.3, idle, redline, up: idle + (redline - idle) * 0.8, down: idle + (redline - idle) * 0.3, shift: 0.14 })));
            }
            let Some((_, b)) = &mut self.gearbox else { return };
            b.update(r.speed, r.effort, dt);
            // pulling away the clutch slips: it turns faster than the wheels ask
            let slip = if b.gear == 0 { idle + (redline - idle) * 0.28 * effort } else { 0.0 };
            let to = b.rpm.max(slip).max(if r.free { self.rpm + (redline - self.rpm) * r.effort * 0.3 } else { 0.0 }).min(redline);
            self.pedal = b.pedal;
            return self.ease(to, dt, 14.0)
        }
        let fast = (r.speed.abs() / r.top.max(1.0)).clamp(0.0, 1.0);
        let share = match r.how {
            How::Boat => (r.effort * 0.45 + fast * 0.47 + if r.free { 0.3 * r.effort } else { 0.0 }).clamp(0.0, 1.0),
            // the air turns a propeller too, so it speeds up in a dive with the throttle where it was
            How::Wing => if r.parked { 0.0 } else { (r.effort * 0.8 + fast * 0.18).clamp(0.0, 1.0) },
            // a governor holds the blades at their speed, and the engine with them
            _ => if r.parked { 0.0 } else { 0.94 + 0.04 * r.effort },
        };
        self.ease(idle + (redline - idle) * share, dt, if r.how == How::Rotor { 0.9 } else { 3.5 });
        self.pedal = if r.how == How::Rotor { if r.parked { 0.05 } else { 0.45 + 0.5 * effort } } else { effort.max(0.05) };
    }
    fn ease(&mut self, to: f64, dt: f64, k: f64) { self.rpm += (to - self.rpm) * (dt * k).min(1.0) }
}
