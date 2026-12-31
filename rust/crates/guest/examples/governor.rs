//! A small module that changes two subsystems and replaces neither: the throttle is let go over 15 m/s, whoever drives
//! the car and whatever moves it, and the camera stands two metres higher.
use piedmont_guest::{Batch, Module, Phase};

const VEHICLE_STEP: u32 = 2;
const CAMERA_PLACE: u32 = 4;
#[derive(Default)]
struct Governor;
impl Module for Governor {
    fn wants(&self, sub: u32, phase: Phase) -> bool { matches!((sub, phase), (VEHICLE_STEP, Phase::Pre) | (CAMERA_PLACE, Phase::Post)) }
    fn hook(&mut self, sub: u32, _: Phase, mut b: Batch) -> bool {
        if sub == CAMERA_PLACE { b.set(8, 0, b.get(8, 0) + 2.0); return true }
        let v = [10, 11, 12].map(|c| b.get(c, 0));
        if v[0] * v[0] + v[1] * v[1] + v[2] * v[2] < 225.0 { return false }
        b.set(14, 0, 0.0);
        true
    }
}
piedmont_guest::export!(Governor);
