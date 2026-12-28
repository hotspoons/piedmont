//! A long press on the map takes the player there, with what they are in: on the nearest road, or on the ground where
//! there is none. The game stands still and the map stays up until the ground there has come; if there is none, they are
//! back where they were and are told so.
use super::Atlas;
use piedmont_engine::{modes::{place::From, row::{Medium, Motion}, State}, World};
use std::f64::consts::FRAC_PI_2;

/// s: what has not come by then does not come
const PATIENCE: f64 = 20.0;
/// m: a road that far off is meant by whoever goes by road, and by whoever does not
const ROAD: f64 = 250.0;
const PATH: f64 = 30.0;

/// `to`: east and south; `up`: how high over the ground they were, where they flew
pub struct Going { to: [f64; 2], from: From, was: Option<State>, up: Option<f64>, t: f64 }

impl Atlas {
    pub fn traveling(&self) -> bool { self.going.is_some() }
    /// `at`: metres east and north
    pub(super) fn hop(&mut self, w: &mut World, at: [f64; 2]) {
        if self.going.is_some() || !self.teleport { return }
        let to = [at[0], -at[1]];
        if self.squares.index.as_ref().is_none_or(|i| at[0] < i.bbox[0] || at[1] < i.bbox[1] || at[0] > i.bbox[2] || at[1] > i.bbox[3]) || (w.car.is_none() && w.rider.is_none()) { return self.say(w, "There is no ground there") }
        let from = w.whence();
        let was = w.rider.as_ref().map(|r| r.state);
        let up = w.rider.as_ref().filter(|r| r.row.medium == Medium::Air && !r.state.grounded).and_then(|r| Some((r.state.at[1] - w.ground(from.at[0], from.at[2])?).max(0.0)));
        self.going = Some(Going { to, from, was, up, t: 0.0 });
        put(w, [to[0], from.at[1], to[1]], from.yaw);
    }
    /// they do not go after all
    pub(super) fn stay(&mut self, w: &mut World) {
        let Some(g) = self.going.take() else { return };
        put(w, g.from.at, g.from.yaw);
        if let (Some(r), Some(s)) = (&mut w.rider, g.was) { r.state = s }
    }
    pub(super) fn travel(&mut self, w: &mut World, dt: f64) {
        let Some(g) = &mut self.going else { return };
        g.t += dt;
        let ([x, z], late) = (g.to, g.t > PATIENCE);
        let here = w.site.as_ref().is_some_and(|s| s.near(x, z));
        let there = here && w.ground(x, z).is_some() && w.terrain.has(x, z);
        if !there { if late || (here && g.t > 2.0 && w.ground(x, z).is_none()) { self.stay(w); self.say(w, "There is no ground there") } return }
        let g = self.going.take().unwrap();
        let old = (g.from, g.was);
        if let Err(e) = land(w, &g) { self.going = Some(Going { from: old.0, was: old.1, ..g }); self.stay(w); return self.say(w, &e) }
        self.show(w, false);
    }
}
/// there, whatever is there
fn put(w: &mut World, at: [f64; 3], yaw: f64) { if let Some(r) = &mut w.rider { r.state.at = at } else { w.place(at[0], at[2], yaw - FRAC_PI_2) } }
fn land(w: &mut World, g: &Going) -> Result<(), String> {
    let [x, z] = g.to;
    let reach = match &w.rider { None => ROAD, Some(_) if g.up.is_some() => 0.0, Some(r) if r.row.medium == Medium::Water => 0.0, Some(r) if matches!(r.row.motion, Motion::Wheels(_)) => ROAD, _ => PATH };
    // on the right of the road, the way that is nearer to the one they looked
    let road = w.site.as_ref().filter(|_| reach > 0.0).and_then(|s| s.road_at(x, z, reach).map(|(r, _, p, d)| {
        let way = if d[0] * g.from.yaw.sin() - d[1] * g.from.yaw.cos() < 0.0 && s.roads[r].two_way { -1.0 } else { 1.0 };
        let (d, o) = (d.map(|v| v * way), s.roads[r].half / 2.0);
        ([p[0] - d[1] * o, p[1] + d[0] * o], d[1].atan2(d[0]))
    })).filter(|(p, _)| w.ground(p[0], p[1]).is_some());
    let ([x, z], yaw) = road.unwrap_or((g.to, g.from.yaw - FRAC_PI_2));
    // (a road may be on a bridge)
    let floor = w.ground(x, z).unwrap_or(0.0);
    let y = w.level(x, z, floor + 80.0).unwrap_or(floor);
    if w.rider.is_none() { w.set_down([x, y, z], yaw); return Ok(()) }
    let id = w.mode().to_string();
    w.set_mode(&id, Some(From { at: [x, y + g.up.unwrap_or(0.1), z], yaw: yaw + FRAC_PI_2, vel: [0.0; 3], exact: false }))
}
