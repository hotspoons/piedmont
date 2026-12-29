//! Vehicles from somebody's own model file (crates/model): which there are, and how one stands. Its wheels go up and down
//! with their springs, lean and steer as what holds them lets them, and turn; what hangs by a wheel goes with it.
use super::models::{matrix, on, Look, M};
use piedmont_engine::car::{Quat, V};
use piedmont_model::{arms::{about, Rigged}, shape::{cross, unit}, Joint, Model};
use piedmont_render::{body_shape, Thing};
use std::{collections::BTreeMap, sync::{Arc, RwLock}};

pub struct Given { number: u32, joints: Vec<Joint>, rig: Rigged, high: f64, long: f64, model: Arc<Model> }
static ALL: RwLock<BTreeMap<String, &'static Given>> = RwLock::new(BTreeMap::new());

/// From now on the vehicle of this id looks like this model. One that does not drive has no wheels to stand on, and is none.
pub fn keep(id: &str, model: Arc<Model>) {
    let Some(rig) = model.rig.clone() else { return };
    let mut all = ALL.write().unwrap();
    let number = all.values().map(|g| g.number).max().unwrap_or(0) + 1;
    let [lo, hi] = model.bounds;
    // (as many as a person tries in an evening, and each of a few hundred bytes beside its model, which goes when the next of its name comes)
    let g = Box::leak(Box::new(Given { number, joints: model.joints(), rig, high: f64::from(hi[1]), long: f64::from(hi[0] - lo[0]) / 2.0, model }));
    all.insert(id.into(), g);
}
pub fn given(id: &str) -> Option<&'static Given> { ALL.read().unwrap().get(id).copied() }
/// tells the renderer of those it does not have, and lets go of those that are none any more
pub fn tell(g: &piedmont_render::Gpu, s: &mut piedmont_render::Scene) {
    let all = ALL.read().unwrap();
    if all.is_empty() { return }
    s.bodies.keep(|n| all.values().any(|v| v.number == n));
    for v in all.values() { if !s.bodies.has(v.number) { s.bodies.put(g, v.number, v.model.clone()) } }
}
/// the turn whose third axis is a wheel's, turned about it by `spin`, and where it is
fn stands(at: V, axis: V, spin: f64) -> M {
    let y = unit(cross(axis, [1.0, 0.0, 0.0]));
    let x = cross(y, axis);
    let (s, c) = (-spin).rem_euclid(std::f64::consts::TAU).sin_cos();
    [0, 1, 2].map(|r| [x[r] * c + y[r] * s, y[r] * c - x[r] * s, axis[r], at[r]])
}
impl Given {
    pub fn stand(&self, out: &mut Vec<Thing>, (at, q): (V, Quat), k: Look, off: f64) {
        let own = matrix((q, at), [1.0; 3]);
        let b = |v: f64| (v * 50.0).round().clamp(0.0, 255.0) as u8;
        let says = [if k.aboard { 255 } else { 0 }, k.says, b(self.long), b(self.high)];
        let up = k.up.map(f64::from);
        let mut put = |i: usize, m: &M, dents: [u8; 8]| { let [a, b, c, d, e, f, g, h] = dents; out.push(Thing { shape: body_shape(self.number, i), m: m.map(|r| r.map(|v| v as f32)), tint: [k.paint, says, [a, b, c, d], [e, f, g, h]] }) };
        for (i, j) in self.joints.iter().enumerate() {
            match *j {
                Joint::Body => put(i, &own, k.dents),
                Joint::Driver => put(i, &own, [0; 8]),
                Joint::Wheel(w) | Joint::Still(w) => {
                    let s = self.rig.stand(w.into(), &up, k.steer);
                    let spin = if matches!(j, Joint::Wheel(_)) { k.spin * k.radius / self.rig.wheel(w.into()).0.is.radius } else { 0.0 };
                    put(i, &on(&own, &stands(s.at, s.axis, spin)), [0; 8])
                }
                // the bars and what is on them turn about the line the fork turns about
                Joint::Bars => {
                    let ((w, a), t) = (self.rig.wheel(0), -self.rig.steer(0, k.steer));
                    let pin = [-a.caster.sin(), a.caster.cos(), 0.0];
                    let [x, y, z] = [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]].map(|v| about(v, pin, t));
                    put(i, &on(&own, &[0, 1, 2].map(|r| [x[r], y[r], z[r], w.is.at[r]])), [0; 8])
                }
            }
        }
        if off < 90.0 { out.push(Thing { shape: piedmont_render::DARK, m: matrix((q, at), [self.long / 2.4, 1.0, f64::from(self.model.bounds[1][2]).max(0.2) / 0.95]).map(|r| r.map(|v| v as f32)), tint: [k.paint, says, [0; 4], [0; 4]] }) }
    }
}
