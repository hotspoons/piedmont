//! Nobody is let go over ground that is not there yet, and nobody stays under it (`game/world/firmground.ts`). Ground
//! comes coarse and then finer, the finer can lie metres higher, and it is solid from above only. So after a jump, however
//! it came about, a car is held until the finest ground there is solid; and whoever is well below it all the same is put
//! back on the nearest road.
use crate::{modes::place::From, World};
use piedmont_core::Long;
use std::f64::consts::FRAC_PI_2;

/// m in one picture, over what the speed explains, that make a jump
const JUMP: f64 = 40.0;
/// s the ground has to have been solid and fine; and after so long any ground will do
const CALM: f64 = 0.3;
const MOST: f64 = 8.0;
/// m round about that are to be as fine as they get: so far the ground is made solid
const ROUND: f64 = 250.0;
/// m below the lowest ground there is and for how many s, and m below the last good height where there is none
const DEEP: f64 = 3.0;
const LONG: f64 = 0.4;
const VOID: f64 = 60.0;
/// m: no road further off than this is one to be put back on
const REACH: f64 = 400.0;

#[derive(Default)]
pub struct Net {
    last: Option<[f64; 2]>, good: Option<[f64; 3]>, deep: f64,
    /// since when they wait after a jump, how long all has been there, and whether what was solid before is gone
    wait: Option<(f64, f64, bool)>,
}
impl Net {
    pub fn holds(&self) -> bool { self.wait.is_some() }
    /// is somebody who stands that high lost? `low`: the lowest ground to stand on there
    fn lost(&mut self, at: [f64; 3], low: Option<f64>, dt: f64) -> bool {
        if at.iter().any(|v| !v.is_finite()) { return true }
        let under = low.map_or(self.good.is_some_and(|g| at[1] < g[1] - VOID), |l| at[1] < l - DEEP);
        self.deep = if under { self.deep + dt.min(0.1) } else { 0.0 };
        if low.is_some_and(|l| at[1] > l - 0.5) { self.good = Some(at) }
        self.deep > LONG
    }
}
impl World {
    /// The nearest road, on the ground, on a bridge or in a tunnel: a place on its right side and the way it goes there,
    /// as `place` has it, the nearer one to `yaw`.
    pub fn roadside(&self, x: f64, z: f64, reach: f64, yaw: f64) -> Option<([f64; 3], f64)> {
        let s = self.site.as_ref()?;
        let side = |p: [f64; 2], d: [f64; 2], two: bool, half: f64, y: Option<f64>| {
            let way = if two && d[0] * yaw.cos() + d[1] * yaw.sin() < 0.0 { -1.0 } else { 1.0 };
            let (d, o) = (d.map(|v| v * way), if two { half / 2.0 } else { 0.0 });
            let (x, z) = (p[0] - d[1] * o, p[1] + d[0] * o);
            Some(([x, y.or_else(|| self.ground(x, z))?, z], d[1].atan2(d[0])))
        };
        let land = s.road_at(x, z, reach);
        // (`road_at` knows only roads on the ground)
        if let Some((d, r, _)) = s.decks.nearest(x, z, land.map_or(reach, |l| l.1)) { return side(r.across(d.off), r.d, s.roads.iter().any(|r| r.id == d.road && r.two_way), d.half, Some(r.y)) }
        let (r, _, p, d) = land?;
        side(p, d, s.roads[r].two_way, s.roads[r].half, None)
    }
    /// is all the ground about a place as fine as it gets, and what lies on it known?
    pub fn finest(&self, x: f64, z: f64) -> bool { self.site.as_ref().is_some_and(|s| s.near(x, z) && !s.laying() && s.within_reach(x, z, ROUND).all(|t| t.fine)) }
    /// puts the player down at rest, with what they are in; `yaw` as `place` has it
    pub fn put_down(&mut self, at: [f64; 3], yaw: f64) -> Result<(), String> {
        if self.rider.is_none() { self.set_down(at, yaw); return Ok(()) }
        let id = self.mode().to_string();
        self.set_mode(&id, Some(From { at: [at[0], at[1] + 0.1, at[2]], yaw: yaw + FRAC_PI_2, vel: [0.0; 3], exact: false }))
    }
    pub(crate) fn catch(&mut self, dt: f64) {
        if self.site.is_none() || (self.car.is_none() && self.rider.is_none()) { return }
        let at = if self.rider.is_some() { self.here() } else { self.car_pose().0 };
        let ([x, y, z], (f, speed)) = (at, self.heading());
        let yaw = f[1].atan2(f[0]);
        let was = self.net.last.replace([x, z]);
        // (who stands still while the map is open is moved by the map, which waits by itself; and with patience all is there)
        if self.paused { return }
        if !self.patient && self.car.is_some() && was.is_some_and(|w| (w[0] - x).long(w[1] - z) > JUMP + speed * dt * 3.0) { self.net.wait = Some((0.0, 0.0, false)); self.net.deep = 0.0 }
        if let Some((t, calm, clean)) = self.net.wait {
            let t = t + dt.min(0.1);
            let there = self.finest(x, z) || t > MOST && self.ground(x, z).is_some();
            if there && !clean { self.terrain.clear(&mut self.physics) }
            let calm = if there && clean && self.terrain.has(x, z) { calm + dt.min(0.1) } else { 0.0 };
            self.net.wait = Some((t, calm, clean || there));
            if calm < CALM && self.car.is_some() { return }
            self.net.wait = None;
            let floor = self.ground(x, z).unwrap_or(y);
            // (on a bridge or in a tunnel if that is where they were sent, and never under the ground otherwise)
            let tube = self.site.as_ref().and_then(|s| s.decks.below(x, z, y + 1.0, floor));
            let y = tube.or_else(|| self.level(x, z, y.max(floor) + 1.0)).unwrap_or(floor);
            if self.car.is_some() { self.set_down([x, y, z], yaw) }
            return
        }
        let low = self.site.as_ref().and_then(|s| { let g = s.ground(x, z)?; Some(s.decks.over(x, z, 1.0).filter(|d| d.0.under.is_some()).map(|d| d.1).fold(g, f64::min)) });
        if !self.net.lost(at, low, dt) { return }
        self.net.deep = 0.0;
        let from = if x.is_finite() && z.is_finite() { Some([x, z]) } else { self.net.good.map(|g| [g[0], g[2]]) };
        let Some((to, yaw)) = from.and_then(|p| self.roadside(p[0], p[1], REACH, if yaw.is_finite() { yaw } else { 0.0 })).or_else(|| low.map(|l| ([x, l, z], yaw))).or(self.net.good.map(|g| (g, 0.0))) else { return };
        match self.put_down(to, yaw) { Ok(()) => { self.net.last = Some([to[0], to[2]]); self.said.push("Back on the ground".into()) } Err(e) => self.said.push(e) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_who_stays_well_below_the_ground_is_lost() {
        let mut n = Net::default();
        let mut long = |y: f64, low: Option<f64>, s: f64| (0..(s * 60.0) as usize).any(|_| n.lost([0.0, y, 0.0], low, 1.0 / 60.0));
        assert!(!long(10.0, Some(10.0), 2.0) && !long(8.0, Some(10.0), 2.0) && !long(5.0, Some(10.0), 0.3));
        assert!(!long(10.0, Some(10.0), 0.1) && long(5.0, Some(10.0), 0.6));
        // where the map has no ground it is a matter of how far they have fallen
        assert!(!long(10.0, Some(10.0), 0.1) && !long(-40.0, None, 2.0) && long(-60.0, None, 0.6));
        assert!(long(f64::NAN, None, 0.1));
    }
}
