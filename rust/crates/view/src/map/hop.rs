//! A long press on the map takes the player there, with what they are in: on the nearest road, or on the ground where
//! there is none. The game stands still and the map stays up until the ground there has come; if there is none, they are
//! back where they were and are told so.
use super::Atlas;
use piedmont_engine::{modes::{place::From, row::{Medium, Motion}, State}, World};
use std::f64::consts::FRAC_PI_2;

/// s: what has not come by then does not come
const PATIENCE: f64 = 20.0;
/// s: after so long coarse ground will do; and so long all has to be there before they are let go
const COARSE: f64 = 8.0;
const STILL: f64 = 0.3;
/// m: a road that far off is meant by whoever goes by road, and by whoever does not
const ROAD: f64 = 250.0;
const PATH: f64 = 30.0;

/// `to`: east and south; `up`: how high over the ground they were, where they flew; `spot`: where they are put down and which way they look then, once that is known, and since when all of it is there
pub struct Going { to: [f64; 2], from: From, was: Option<State>, up: Option<f64>, t: f64, spot: Option<([f64; 3], f64, f64)> }

impl Atlas {
    pub fn traveling(&self) -> bool { self.going.is_some() }
    /// `at`: metres east and north
    pub(super) fn hop(&mut self, w: &mut World, at: [f64; 2]) {
        if self.going.is_some() || !self.teleport { return }
        let to = [at[0], -at[1]];
        if !w.site.as_ref().is_some_and(|s| s.land(to[0], to[1])) || w.rules.bounds.is_some_and(|b| at[0] < b[0] || at[1] < b[1] || at[0] > b[2] || at[1] > b[3]) || (w.car.is_none() && w.rider.is_none()) { return self.say(w, "There is no ground there") }
        let from = w.whence();
        let was = w.rider.as_ref().map(|r| r.state);
        let up = w.rider.as_ref().filter(|r| r.row.medium == Medium::Air && !r.state.grounded).and_then(|r| Some((r.state.at[1] - w.ground(from.at[0], from.at[2])?).max(0.0)));
        self.going = Some(Going { to, from, was, up, t: 0.0, spot: None });
        // (it is the player who goes, and the ground comes where they are)
        w.fly = None;
        put(w, [to[0], from.at[1], to[1]], from.yaw);
    }
    /// the same for whoever is no hand on the map: metres east and north
    pub fn go(&mut self, w: &mut World, at: [f64; 2]) { self.show(w, true); self.hop(w, at) }
    /// they do not go after all
    pub(super) fn stay(&mut self, w: &mut World) {
        let Some(g) = self.going.take() else { return };
        put(w, g.from.at, g.from.yaw);
        if let (Some(r), Some(s)) = (&mut w.rider, g.was) { r.state = s }
    }
    pub(super) fn travel(&mut self, w: &mut World, dt: f64) {
        let Some(g) = &mut self.going else { return };
        g.t += dt;
        let ([x, z], late) = (g.spot.map_or(g.to, |s| [s.0[0], s.0[2]]), g.t > PATIENCE);
        // (all of the ground that a road may be on, and the finest there is of it)
        let here = w.finest(x, z) || g.t > COARSE && w.site.as_ref().is_some_and(|s| s.near(x, z) && !s.laying());
        let none = here && w.ground(x, z).is_none();
        if !here || none || g.spot.is_some() && !w.terrain.has(x, z) {
            if let Some(s) = &mut g.spot { s.2 = 0.0 }
            if late || none && g.t > 2.0 { self.stay(w); self.say(w, "There is no ground there") }
            return
        }
        let Some((at, yaw, still)) = &mut g.spot else {
            let (at, yaw) = spot(w, g);
            g.spot = Some((at, yaw, 0.0));
            put(w, at, yaw + FRAC_PI_2);
            let World { terrain, physics, .. } = w;
            return terrain.clear(physics)
        };
        *still += dt;
        if *still < STILL { return }
        let (at, yaw, up) = (*at, *yaw, g.up);
        let done = w.put_down([at[0], at[1] + up.unwrap_or(0.0), at[2]], yaw);
        if let Err(e) = done { self.stay(w); return self.say(w, &e) }
        self.going = None;
        self.show(w, false);
    }
}
/// there, whatever is there
fn put(w: &mut World, at: [f64; 3], yaw: f64) { if let Some(r) = &mut w.rider { r.state.at = at } else { w.place(at[0], at[2], yaw - FRAC_PI_2) } }
/// where to put them down, and which way the road goes there
fn spot(w: &World, g: &Going) -> ([f64; 3], f64) {
    let [x, z] = g.to;
    let reach = match &w.rider { None => ROAD, Some(_) if g.up.is_some() => 0.0, Some(r) if r.row.medium == Medium::Water => 0.0, Some(r) if matches!(r.row.motion, Motion::Wheels(_)) => ROAD, _ => PATH };
    if let Some(r) = (reach > 0.0).then(|| w.roadside(x, z, reach, g.from.yaw - FRAC_PI_2)).flatten() { return r }
    ([x, w.ground(x, z).unwrap_or(0.0), z], g.from.yaw - FRAC_PI_2)
}
