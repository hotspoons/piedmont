//! Everyday people on the walks round the player: so many to a kilometre, fewer at night and in the rain
//! (`game/npc/passersby.ts` of the web game, and what of `world/walks.ts` it goes by). They come and go out of sight, cross where there is
//! a gap in the traffic, and get out of the way of a car on the walk. Nobody can hit them: what a game does with people is its own business.
use crate::{modes::wrap, plan::{Plan, Road}, World};
use piedmont_core::{drivers::Walker, jsmath::Rng};
use std::sync::Arc;

/// m: they are out to `OUT`, gone past `GONE`, and never come from nowhere nearer than `CLOSE` in plain sight
const OUT: f64 = 95.0;
const GONE: f64 = 135.0;
const CLOSE: f64 = 80.0;
/// s somebody waits at a crossing for a gap; then they step out, and the drivers stop
const WAIT: f64 = 9.0;
const MOST: usize = 60;
type P = [f64; 2];

/// `at`: metres east and south; `phase` counts their steps in pairs; `who`: a number of their own, for what they wear
#[derive(Clone)]
pub struct Person { pub at: P, pub yaw: f64, pub speed: f64, pub phase: f64, pub who: u32, pub jogs: bool, way: Arc<Road>, s: f64, dir: f64, side: f64, pace: f64, waits: f64, dodge: P }
impl Person { fn crossing(&self) -> bool { self.way.name == "crossing" } }
pub struct People { /** to a kilometre of walk, at noon; 0: nobody */ pub each: f64, pub all: Vec<Person>, want: usize, spots: Vec<(usize, f64)>, from: Option<P>, due: f64, fresh: bool, luck: Rng }
impl People { pub fn new(seed: u32) -> Self { People { each: 14.0, all: vec![], want: 0, spots: vec![], from: None, due: 0.0, fresh: true, luck: Rng::new(seed ^ 0x9e01) } } }

/// the share of them that are out at an hour of the day
fn out_at(hour: f64) -> f64 {
    const H: [(f64, f64); 10] = [(0.0, 0.08), (5.0, 0.05), (7.0, 0.55), (9.0, 0.8), (12.0, 1.0), (14.0, 0.85), (17.5, 1.0), (20.0, 0.7), (22.0, 0.3), (24.0, 0.08)];
    let h = hour.rem_euclid(24.0);
    let i = H.iter().position(|v| v.0 > h).unwrap_or(9).max(1);
    let ((a, p), (b, q)) = (H[i - 1], H[i]);
    p + (q - p) * (h - a) / (b - a)
}
/// a place along a walk, which way it goes there, and how long it is
fn along(r: &Road, s: f64) -> (P, P, f64) {
    let (mut run, mut last) = (0.0, (r.line[0], [1.0, 0.0]));
    let mut found = None;
    for w in r.line.windows(2) {
        let len = (w[1][0] - w[0][0]).hypot(w[1][1] - w[0][1]);
        if len < 1e-6 { continue }
        let d = [(w[1][0] - w[0][0]) / len, (w[1][1] - w[0][1]) / len];
        if found.is_none() && s <= run + len { let t = (s - run).max(0.0); found = Some(([w[0][0] + d[0] * t, w[0][1] + d[1] * t], d)) }
        run += len;
        last = (w[1], d);
    }
    let (p, d) = found.unwrap_or(last);
    (p, d, run)
}
/// how far along a walk the place nearest to another is
fn nearest(r: &Road, q: P) -> f64 {
    let (mut run, mut best) = (0.0, (f64::MAX, 0.0));
    for w in r.line.windows(2) {
        let (dx, dy) = (w[1][0] - w[0][0], w[1][1] - w[0][1]);
        let len = dx.hypot(dy);
        let t = if len < 1e-6 { 0.0 } else { (((q[0] - w[0][0]) * dx + (q[1] - w[0][1]) * dy) / (len * len)).clamp(0.0, 1.0) };
        let d = (w[0][0] + dx * t - q[0]).hypot(w[0][1] + dy * t - q[1]);
        if d < best.0 { best = (d, run + len * t) }
        run += len;
    }
    best.1
}
fn spot(p: &Person) -> (P, P, f64) {
    let (at, d, len) = along(&p.way, p.s);
    let o = (p.way.half - 0.35).clamp(0.0, 1.6) * p.side * p.dir;
    ([at[0] - d[1] * o, at[1] + d[0] * o], [d[0] * p.dir, d[1] * p.dir], len)
}
/// another walk that begins or goes by where this one ends
fn onward(plan: &Plan, p: &Person, luck: &mut Rng) -> Option<(Arc<Road>, f64, f64)> {
    let end = if p.dir > 0.0 { p.way.line[p.way.line.len() - 1] } else { p.way.line[0] };
    let mut some: Vec<usize> = vec![];
    while let Some(h) = plan.walks.edge(end[0], end[1], |w| !Arc::ptr_eq(&plan.walks[w], &p.way) && !some.contains(&w)).filter(|h| h.to < 2.5 && some.len() < 6) { some.push(h.who) }
    if some.is_empty() { return None }
    let way = plan.walks[some[(luck.next() * some.len() as f64) as usize % some.len()]].clone();
    let (s, len) = (nearest(&way, end), along(&way, 0.0).2);
    Some((way, s, if s < 1.0 { 1.0 } else if s > len - 1.0 || luck.next() < 0.5 { -1.0 } else { 1.0 }))
}

impl World {
    /// how high what somebody stands on is: a walk lies a little over the ground, and higher beside a kerb
    pub fn footing(&self, at: P) -> Option<f64> { let s = self.site.as_ref()?; Some(s.ground(at[0], at[1])? + if s.kerb(at[0], at[1]).is_some_and(|d| d < 0.0) { 0.03 } else { 0.06 }) }
    /// how fast the player goes east and south, m/s
    fn going(&self) -> P { let v = match (&self.rider, &self.car) { (Some(r), _) => r.state.vel, (_, Some(c)) => c.velocity(&self.physics), _ => [0.0; 3] }; [v[0], v[2]] }
    /// people, one picture on
    pub(crate) fn stroll(&mut self, dt: f64) {
        if self.site.is_none() || self.people.each <= 0.0 { self.people.all.clear(); return }
        let (here, eye, look) = (self.here(), self.camera.eye, [self.camera.at[0] - self.camera.eye[0], self.camera.at[2] - self.camera.eye[2]]);
        let (at, go) = ([here[0], here[2]], self.going());
        let hour = self.date / 3_600_000.0 + self.site.as_ref().map_or(0.0, |s| s.place[0]) / 15.0;
        let air = &self.weather.air;
        let foul = (air.rain / 5.0 + (-air.temperature - 2.0).max(0.0) / 25.0).min(1.0);
        let (wheels, luggage) = (self.car.is_some() || self.rider.as_ref().is_some_and(|r| !r.row.on_foot()), self.car.as_ref().map_or(0.6, |c| c.spec.half_width));
        let World { people: me, site: Some(site), traffic, .. } = self else { return };
        let plan = &site.plan;
        me.due -= dt;
        let gone = me.from.map_or(f64::MAX, |f| (f[0] - at[0]).hypot(f[1] - at[1]));
        if gone > 200.0 { me.fresh = true }
        if gone > 25.0 || me.due <= 0.0 {
            (me.from, me.due) = (Some(at), 4.0);
            me.spots.clear();
            let mut metres = 0.0;
            for (i, r) in plan.walks.within(at[0], at[1], OUT).into_iter().map(|i| (i, &plan.walks[i])).filter(|r| r.1.name != "steps" && r.1.name != "cycleway" && r.1.name != "bridleway") {
                let mut run = 0.0;
                for w in r.line.windows(2) {
                    let len = (w[1][0] - w[0][0]).hypot(w[1][1] - w[0][1]);
                    let n = (len / 8.0).ceil().max(1.0);
                    for k in 0..n as usize { let t = (k as f64 + 0.5) / n; if (w[0][0] + (w[1][0] - w[0][0]) * t - at[0]).hypot(w[0][1] + (w[1][1] - w[0][1]) * t - at[1]) < OUT { metres += len / n; if r.name != "crossing" { me.spots.push((i, run + len * t)) } } }
                    run += len;
                }
            }
            me.want = ((metres / 1000.0 * me.each * 0.6 * out_at(hour) * (1.0 - 0.75 * foul)).round() as usize).min(MOST);
        }
        let fast = go[0].hypot(go[1]);
        me.all.retain_mut(|p| {
            if (p.at[0] - at[0]).hypot(p.at[1] - at[1]) > GONE { return false }
            let cars = |q: P| traffic.as_ref().is_some_and(|t| t.t.d.cars.iter().any(|c| { let (dx, dy) = (q[0] - c.x, -q[1] - c.y); !c.out && c.v > 2.0 && dx.hypot(dy) < 24.0 && dx * c.yaw.cos() + dy * c.yaw.sin() > -2.0 }));
            // at the kerb they look, and wait for a gap
            let step = if p.waits > 0.0 { p.waits -= dt; if !cars(p.at) { p.waits = 0.0 } 0.0 } else { p.pace };
            p.s += step * p.dir * dt;
            let (mut to, mut d, len) = spot(p);
            if p.s <= 0.0 && p.dir < 0.0 || p.s >= len && p.dir > 0.0 {
                match onward(plan, p, &mut me.luck) { Some((way, s, dir)) => { let was = p.crossing(); (p.way, p.s, p.dir) = (way, s, dir); if p.crossing() && !was { p.waits = WAIT } } None => p.dir = -p.dir }
                (to, d, _) = spot(p);
            }
            // out of the way of whoever drives at them
            let by = [p.at[0] - at[0], p.at[1] - at[1]];
            if wheels && fast > 2.0 {
                let f = [go[0] / fast, go[1] / fast];
                let (ahead, right) = (by[0] * f[0] + by[1] * f[1], by[1] * f[0] - by[0] * f[1]);
                if ahead > -2.5 && ahead < 3.0 + fast * 1.1 && right.abs() < luggage + 0.8 { let k = if right < 0.0 { -6.0 } else { 6.0 } * dt; p.dodge = [p.dodge[0] - f[1] * k, p.dodge[1] + f[0] * k] }
            }
            let k = (-dt * 0.4).exp();
            p.dodge = p.dodge.map(|v| (v * k).clamp(-4.0, 4.0));
            // they go there, and are not put there: round a corner, or on to another walk
            let to = [to[0] + p.dodge[0] - p.at[0], to[1] + p.dodge[1] - p.at[1]];
            let far = to[0].hypot(to[1]);
            let most = (p.pace * 1.35).max(if p.dodge[0].hypot(p.dodge[1]) > 0.3 { 5.5 } else { 0.0 }) * dt;
            let k = if far > 1e-9 { (most / far).min(1.0) } else { 0.0 };
            // (the place they go to waits for whoever is behind it)
            if far > 1.0 { p.s -= step * p.dir * dt }
            p.at = [p.at[0] + to[0] * k, p.at[1] + to[1] * k];
            let moved = far * k / dt.max(1e-6);
            p.speed += (moved - p.speed) * (1.0 - (-dt * 8.0).exp());
            p.phase += far * k / if p.speed > 2.4 { 2.6 } else { 1.45 };
            let face = if far * k > 0.2 * dt { to[1].atan2(to[0]) } else { d[1].atan2(d[0]) };
            p.yaw = wrap(p.yaw + wrap(face - p.yaw) * (1.0 - (-dt * 6.0).exp()));
            true
        });
        // the first time a street is looked at they are all there; after that one comes round a corner now and then
        for _ in 0..if me.fresh { 400 } else { 1 } {
            if me.all.len() >= me.want || me.spots.is_empty() { break }
            let mut pick = || { let (i, s) = me.spots[(me.luck.next() * me.spots.len() as f64) as usize % me.spots.len()]; let p = plan.walks.get(i).map_or([f64::MAX; 2], |r| along(r, s).0); (i, s, (p[0] - at[0]).hypot(p[1] - at[1]), p) };
            // the nearer of two: a street is as full as it looks from where one stands, and there is far more of it far away
            let (one, two) = (pick(), pick());
            let (i, s, far, q) = if one.2 < two.2 { one } else { two };
            let off = [q[0] - eye[0], q[1] - eye[2]];
            let seen = off[0] * look[0] + off[1] * look[1] > 0.5 * off[0].hypot(off[1]) * look[0].hypot(look[1]);
            if far > OUT || far < if me.fresh { 9.0 } else { 40.0 } || (!me.fresh && far < CLOSE && seen) || me.all.iter().any(|p| (p.at[0] - q[0]).hypot(p.at[1] - q[1]) < 4.0) { continue }
            let mut r = || me.luck.next();
            let jogs = r() < 0.1 && foul < 0.5;
            let mut p = Person { at: q, yaw: 0.0, speed: 0.0, phase: r(), who: (r() * 1e6) as u32, jogs, way: plan.walks[i].clone(), s, dir: if r() < 0.5 { 1.0 } else { -1.0 }, side: 0.2 + r() * 0.7, pace: if jogs { 2.7 + r() * 0.6 } else { 1.1 + r() * 0.45 }, waits: 0.0, dodge: [0.0; 2] };
            let (to, d, _) = spot(&p);
            (p.at, p.yaw, p.speed) = (to, d[1].atan2(d[0]), p.pace);
            me.all.push(p);
        }
        if !me.spots.is_empty() { me.fresh = false }
    }
    /// those in a road, as the drivers see them; `y`: north
    pub(crate) fn in_road(&self) -> Vec<Walker> { self.people.all.iter().filter(|p| p.crossing() && p.waits <= 0.0).map(|p| Walker { x: p.at[0], y: -p.at[1], vx: p.yaw.cos() * p.speed, vy: -p.yaw.sin() * p.speed }).collect() }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn they_are_out_at_noon_and_asleep_at_night() { assert!(out_at(12.0) == 1.0 && out_at(3.0) < 0.08 && (out_at(24.0) - 0.08).abs() < 1e-9 && out_at(-12.0) == 1.0 && out_at(10.5) == 0.9) }
    #[test]
    fn a_walk_is_walked_from_end_to_end() {
        let r = Road { line: vec![[0.0, 0.0], [10.0, 0.0], [10.0, 5.0]], ..Road::default() };
        assert_eq!((along(&r, 12.0), along(&r, 99.0).0, nearest(&r, [11.0, 3.0])), (([10.0, 2.0], [0.0, 1.0], 15.0), [10.0, 5.0], 13.0));
    }
}
