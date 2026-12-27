//! The traffic as a subsystem: the drivers, kinds of driver that a game can add to, and the hooks round deciding.
use crate::drivers::{Drivers, StepOpts};
use crate::hooks::{Batch, Host, Phase, TRAFFIC_DECIDE};
use crate::jsmath::Rng;
use crate::net::Network;

/// A kind of driver is data: what is given takes the place of what the car drew for itself. Kind 0 is everybody.
/// `scripted`: the host is asked about cars of this kind once the core has decided for them.
#[derive(Clone, Copy, Debug, Default)]
pub struct Kind { pub keen: Option<f64>, pub a: Option<f64>, pub b: Option<f64>, pub t: Option<f64>, pub s0: Option<f64>, pub half: Option<f64>, pub pace: Option<f64>, pub scripted: bool }

pub struct Traffic {
    pub d: Drivers, pub kinds: Vec<Kind>,
    batch: Batch,
    /// the cars a script is being asked about, and what the core decided for each
    pub which: Vec<u32>, pub part: Vec<f64>,
}
fn fill(to: &mut [f64], v: impl Iterator<Item = f64>) { for (to, v) in to.iter_mut().zip(v) { *to = v } }

impl Traffic {
    pub fn new(net: Network, seed: u32, cars: usize) -> Self {
        let mut d = Drivers::new(net, Rng::new(seed));
        d.scatter(cars);
        Traffic { d, kinds: vec![Kind::default()], batch: Batch::default(), which: vec![], part: vec![] }
    }
    pub fn add_kind(&mut self, k: Kind) -> u32 { self.kinds.push(k); self.kinds.len() as u32 - 1 }
    /// makes a car one of a kind; false for a car or a kind there is none of
    pub fn set_kind(&mut self, car: usize, kind: u32) -> bool {
        let (Some(c), Some(k)) = (self.d.cars.get_mut(car), self.kinds.get(kind as usize)) else { return false };
        c.kind = kind;
        for (to, v) in [(&mut c.keen, k.keen), (&mut c.a, k.a), (&mut c.b, k.b), (&mut c.t, k.t), (&mut c.s0, k.s0), (&mut c.half, k.half), (&mut c.pace, k.pace)] { if let Some(v) = v { *to = v } }
        true
    }

    fn lay_out(&mut self, phase: Phase, dt: f64) {
        let (d, b) = (&self.d, &mut self.batch);
        b.begin(TRAFFIC_DECIDE, phase, d.live.len(), dt, d.now);
        let cars = || d.live.iter().map(|&i| &d.cars[i as usize]);
                fill(b.column(0), d.live.iter().map(|&i| f64::from(i)));
        fill(b.column(1), cars().map(|c| c.x));
        fill(b.column(2), cars().map(|c| c.y));
        fill(b.column(3), cars().map(|c| c.yaw));
        fill(b.column(4), cars().map(|c| c.v));
        fill(b.column(5), cars().map(|c| c.pace));
        fill(b.column(6), cars().map(|c| c.a));
        fill(b.column(7), cars().map(|c| d.net.roads[c.road].limit * c.keen));
        if phase == Phase::Replace {
            for (k, &i) in d.live.iter().enumerate() { for (j, v) in d.ahead_of(i as usize).into_iter().enumerate() { b.column(8 + j)[k] = v } }
        } else {
            fill(b.column(8), cars().map(|c| c.gap.min(1e9)));
            fill(b.column(9), cars().map(|c| if c.leader >= 0 { d.cars[c.leader as usize].v } else { 0.0 }));
        }
        if phase == Phase::Post { fill(b.column(12), d.acc.iter().copied()) }
    }
    pub fn step(&mut self, dt: f64, o: &StepOpts, host: &mut dyn Host) {
        self.d.look(dt, o);
        // (what PRE changes lasts for this step: the car's own is put back)
        let mut own = vec![];
        if host.wants(TRAFFIC_DECIDE, Phase::Pre) {
            self.lay_out(Phase::Pre, dt);
            if host.hook(TRAFFIC_DECIDE, Phase::Pre, &mut self.batch) {
                for (&i, &v) in self.d.live.iter().zip(&*self.batch.column(5)) { let c = &mut self.d.cars[i as usize]; own.push(c.pace); c.pace = v }
            }
        }
        let mut done = false;
        if host.wants(TRAFFIC_DECIDE, Phase::Replace) {
            self.lay_out(Phase::Replace, dt);
            done = host.hook(TRAFFIC_DECIDE, Phase::Replace, &mut self.batch);
            if done { self.d.acc.clear(); self.d.acc.extend(&*self.batch.column(12)) }
        }
        if !done { self.d.decide(dt, o) }
        for kind in 1..self.kinds.len() {
            if !self.kinds[kind].scripted { continue }
            self.which.clear();
            self.part.clear();
            for (&i, &a) in self.d.live.iter().zip(&self.d.acc) { if self.d.cars[i as usize].kind == kind as u32 { self.which.push(i); self.part.push(a) } }
            if self.which.is_empty() || !host.each(TRAFFIC_DECIDE, kind as u32, &self.which, &mut self.part) || !self.part.iter().all(|v| v.is_finite()) { continue }
            let mut said = self.part.iter();
            for (&i, a) in self.d.live.iter().zip(&mut self.d.acc) { if self.d.cars[i as usize].kind == kind as u32 { *a = *said.next().unwrap() } }
        }
        if host.wants(TRAFFIC_DECIDE, Phase::Post) {
            self.lay_out(Phase::Post, dt);
            if host.hook(TRAFFIC_DECIDE, Phase::Post, &mut self.batch) { self.d.acc.copy_from_slice(self.batch.column(12)) }
        }
        for (&i, pace) in self.d.live.iter().zip(own) { self.d.cars[i as usize].pace = pace }
        self.d.apply(dt);
    }
}
