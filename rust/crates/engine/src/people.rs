//! Everyday people on the walks round the player: so many to a kilometre, fewer at night and in the rain
//! (`game/npc/passersby.ts` of the web game, and what of `world/walks.ts` it goes by). They come and go out of sight, cross where there is
//! a gap in the traffic. A vehicle that hits one knocks them down or throws them (fight.rs) and drives on; whoever saw it runs. Nobody jumps
//! clear of a car unless a game asks for that (`People::dodge`).
use crate::{fight::{Act, Body, Hit, Mover, GIRTH}, modes::{row::Medium, wrap}, physics::{only, Layer, Physics}, plan::{Plan, Road}, roads::Roads, site::Site, World};
use piedmont_core::{drivers::Walker, jsmath::Rng};
use std::sync::Arc;

/// m: they are out to `OUT`, gone past `GONE`, and never come from nowhere nearer than `CLOSE` in plain sight
const OUT: f64 = 95.0;
const GONE: f64 = 135.0;
const CLOSE: f64 = 80.0;
/// s somebody waits at a crossing for a gap; then they step out, and the drivers stop
const WAIT: f64 = 9.0;
const MOST: usize = 60;
/// m: a blow is noticed from here, and s they keep running (`ALARM`, `SCARED`)
const ALARM: f64 = 22.0;
const SCARED: f64 = 9.0;
/// s the one who was hit minds it; and s a mark of a blow is seen
const MINDS: f64 = 12.0;
pub const SPARK: f64 = 0.16;
/// m/s: `run_ms` of the presets passer-by and jogger
const RUN: [f64; 2] = [3.6, 5.0];
type P = [f64; 2];

/// `at`: metres east and south; `phase` counts their steps in pairs; `who`: a number of their own, for what they wear
#[derive(Clone)]
pub struct Person { pub at: P, pub yaw: f64, pub speed: f64, pub phase: f64, pub who: u32, pub jogs: bool, way: Arc<Road>, s: f64, dir: f64, side: f64, pace: f64, waits: f64, /** what a vehicle did to them */ pub body: Body, /** until when they mind what happened, s of the people's own clock; and s they have been off their walk */ minds: f64, lost: f64 }
impl Person {
    fn crossing(&self) -> bool { self.way.name == "crossing" }
    /// four of five run from trouble, the fifth stands and stares
    fn timid(&self) -> bool { !self.who.is_multiple_of(5) }
}
pub struct People { /** to a kilometre of walk, at noon; 0: nobody */ pub each: f64, pub all: Vec<Person>, want: usize, spots: Vec<(usize, f64)>, from: Option<P>, due: f64, fresh: bool, luck: Rng,
    /// The share of them that jump clear of a car they see coming, 0 to 1 (`PEOPLE_DODGE` of the web game). Nobody does, unless a game asks for it.
    pub dodge: f64,
    /// who was hit since somebody listened: whoever makes it heard empties it
    pub unheard: Vec<Hit>,
    /// the marks of blows: where, how old, s, and how they are turned
    pub sparks: Vec<([f64; 3], f64, f64)>,
    now: f64, movers: Vec<Mover>,
}
piedmont_tune::knobs! {
    for People "people", "People" in "town" {
        each: "Pedestrians", "/km", [0.0, 80.0, 1.0], 14.0, "Per kilometer of sidewalk at noon, 60 at most. Fewer at night and in the rain.";
        dodge: "Pedestrians dodge cars", "", [0.0, 1.0, 0.05], 0.0, "Share of people who jump out of the way of a car they see coming." in "people";
    }
}
impl People {
    pub fn new(seed: u32) -> Self { People { each: 14.0, all: vec![], want: 0, spots: vec![], from: None, due: 0.0, fresh: true, luck: Rng::new(seed ^ 0x9e01), dodge: 0.0, unheard: vec![], sparks: vec![], now: 0.0, movers: vec![] } }
    /// somebody who stands at a place, looking `yaw`
    pub fn stand(&mut self, at: P, yaw: f64) {
        let way = Road { line: vec![at, [at[0] + 1e-3, at[1]]], ..Road::default() };
        self.all.push(Person { at, yaw, speed: 0.0, phase: 0.0, who: 1 + self.all.len() as u32, jogs: false, way: Arc::new(way), s: 5e-4, dir: 1.0, side: 0.0, pace: 0.0, waits: 0.0, body: Body::default(), minds: 0.0, lost: 0.0 });
    }
}
impl People {
    fn mark(&mut self, at: [f64; 3]) { if self.sparks.len() < 24 { let turn = self.luck.next() * std::f64::consts::PI; self.sparks.push((at, 0.0, turn)) } }
    /// a round hits somebody
    pub(crate) fn shot(&mut self, i: usize, dir: [f64; 3], hurt: f64, at: [f64; 3]) {
        let now = self.now;
        let Some(p) = self.all.get_mut(i) else { return };
        p.body.strike([dir[0] * 2.5, dir[2] * 2.5], 0.0, hurt, 22.0, p.yaw);
        p.minds = now + MINDS;
        self.mark(at)
    }
    /// An animal has its teeth in somebody. `vel`: the way that shoves them, m/s; `topple`: how hard they are to stand up against it.
    pub(crate) fn bitten(&mut self, i: usize, vel: P, hurt: f64, topple: f64, at: [f64; 3]) {
        let now = self.now;
        let Some(p) = self.all.get_mut(i) else { return };
        p.body.strike(vel, 0.0, hurt, topple, p.yaw);
        p.minds = now + MINDS;
        let q = p.at;
        self.mark(at);
        self.scare(q, ALARM)
    }
    /// A fist or a foot meets somebody: `bitten`, and they are off their stride.
    pub(crate) fn punched(&mut self, i: usize, vel: P, hurt: f64, topple: f64, at: [f64; 3]) {
        self.bitten(i, vel, hurt, topple, at);
        if let Some(p) = self.all.get_mut(i) { p.body.reel() }
    }
    /// Something goes off: whoever is within `reach` is thrown at up to `push` m/s. How many there were.
    pub(crate) fn blown(&mut self, at: [f64; 3], reach: f64, push: f64, hurt: f64, site: Option<&Site>) -> usize {
        let (now, mut n) = (self.now, 0);
        for p in &mut self.all {
            let d = [p.at[0] - at[0], p.at[1] - at[2]];
            if d[0].abs().max(d[1].abs()) > reach { continue }
            let y = site.map_or(Some(0.0), |s| footing(s, p.at)).unwrap_or(at[1]) + p.body.up + 0.9 - at[1];
            let k = 1.0 - (d[0] * d[0] + d[1] * d[1] + y * y).sqrt() / reach.max(0.1);
            if k <= 0.0 { continue }
            let (l, v) = (d[0].hypot(d[1]).max(0.1), (push * k * 0.6).min(16.0));
            p.body.strike([d[0] / l * v, d[1] / l * v], (push * k * 0.35).min(8.0), hurt * k, 300.0, p.yaw);
            p.minds = now + MINDS;
            n += 1
        }
        self.scare([at[0], at[2]], (reach * 4.0).max(38.0));
        n
    }
    /// something loud: the timid among those within `r` run
    pub(crate) fn scare(&mut self, at: P, r: f64) {
        let now = self.now;
        for p in &mut self.all { if p.timid() && now >= p.minds && !p.body.thrown() && (p.at[0] - at[0]).hypot(p.at[1] - at[1]) < r { p.minds = now + SCARED + self.luck.next() * 5.0 } }
    }
}
/// how high what somebody stands on is
fn footing(s: &Site, at: P) -> Option<f64> { Some(s.ground(at[0], at[1])? + if s.kerb(at[0], at[1]).is_some_and(|d| d < 0.0) { 0.03 } else { 0.06 }) }
/// One step at `v` m/s, and not through a wall: along it. `v` loses what went into the wall.
fn slide(physics: &Physics, at: P, y: f64, v: &mut P, dt: f64) -> P {
    for _ in 0..2 {
        let fast = v[0].hypot(v[1]);
        if fast < 0.05 { return at }
        let Some((d, n, _)) = physics.ray([at[0], y + 0.9, at[1]], [v[0] / fast, 0.0, v[1] / fast], fast * dt + GIRTH, only(Layer::Structure), None) else { break };
        let flat = n[0].hypot(n[2]);
        // (one who is in a wall already comes out of it)
        if flat < 0.3 || d <= 0.0 { break }
        let n = [n[0] / flat, n[2] / flat];
        let into = v[0] * n[0] + v[1] * n[1];
        if into >= 0.0 { break }
        *v = [v[0] - n[0] * into, v[1] - n[1] * into];
    }
    [at[0] + v[0] * dt, at[1] + v[1] * dt]
}
/// the traffic near the player that somebody could be hit by
fn passing(out: &mut Vec<Mover>, t: &Roads, site: &Site, at: P) {
    for (i, c) in t.t.d.cars.iter().enumerate() {
        if c.out || c.v <= 2.5 || (c.x - at[0]).abs() > 90.0 || (-c.y - at[1]).abs() > 90.0 { continue }
        let s = t.seat(i, site);
        if !s.seen { continue }
        let (m, ahead) = (t.models.get(s.model).copied().unwrap_or([2.2, 0.7, 0.9]), [s.yaw.cos(), s.yaw.sin()]);
        out.push(Mover { at: [s.at[0], s.at[2]], y: s.at[1], vel: ahead.map(|a| a * c.v), ahead, half: [m[0], m[2]], mine: false });
    }
}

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
    pub fn footing(&self, at: P) -> Option<f64> { footing(self.site.as_ref()?, at) }
    /// the player as somebody meets them who is on foot: any vehicle that is on the ground
    fn mover(&self) -> Option<Mover> {
        let (ahead, _) = self.heading();
        let l = ahead[0].hypot(ahead[1]).max(1e-6);
        let ahead = ahead.map(|v| v / l);
        if let Some(r) = &self.rider {
            if r.afoot() && r.row.on_foot() || !r.state.grounded || r.row.medium == Medium::Water { return None }
            let v = r.state.vel;
            return Some(Mover { at: [r.state.at[0], r.state.at[2]], y: r.state.at[1], vel: [v[0], v[2]], ahead, half: [r.row.size[0], r.row.size[1]].map(|v| (v / 2.0).max(r.row.body.radius)), mine: true })
        }
        let (c, d, (p, _)) = (self.car.as_ref()?, self.car_def.as_ref()?, self.car_pose());
        let v = c.velocity(&self.physics);
        Some(Mover { at: [p[0], p[2]], y: p[1], vel: [v[0], v[2]], ahead, half: [d.size[0] / 2.0, d.size[1] / 2.0], mine: true })
    }
    /// people, one picture on
    pub(crate) fn stroll(&mut self, dt: f64) {
        if self.people.each <= 0.0 { self.people.all.clear(); self.people.sparks.clear(); return }
        // (a hitch is a pause and not a leap)
        let dt = dt.min(0.05);
        let (here, eye, look) = (self.here(), self.camera.eye, [self.camera.at[0] - self.camera.eye[0], self.camera.at[2] - self.camera.eye[2]]);
        let (at, own) = ([here[0], here[2]], self.mover());
        let hour = self.date / 3_600_000.0 + self.site.as_ref().map_or(0.0, |s| s.place[0]) / 15.0;
        let air = &self.weather.air;
        let foul = (air.rain / 5.0 + (-air.temperature - 2.0).max(0.0) / 25.0).min(1.0);
        let World { people: me, site, traffic, physics, .. } = self;
        // (in a world with no map there is a floor, and nowhere to walk to)
        let (site, plan) = (site.as_ref(), site.as_ref().map(|s| &s.plan));
        let foot = |q: P| site.map_or(Some(0.0), |s| footing(s, q));
        me.due -= dt;
        let gone = me.from.map_or(f64::MAX, |f| (f[0] - at[0]).hypot(f[1] - at[1]));
        if gone > 200.0 { me.fresh = true }
        if let (Some(plan), true) = (plan, gone > 25.0 || me.due <= 0.0) {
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
        me.now += dt;
        let (now, share) = (me.now, me.dodge);
        me.sparks.retain_mut(|s| { s.1 += dt; s.1 < SPARK });
        me.movers.clear();
        me.movers.extend(own);
        if let (Some(t), Some(s), false) = (traffic.as_ref(), site, me.all.is_empty()) { passing(&mut me.movers, t, s, [eye[0], eye[2]]) }
        let in_sight = |q: P| { let off = [q[0] - eye[0], q[1] - eye[2]]; off[0] * look[0] + off[1] * look[1] > 0.5 * off[0].hypot(off[1]) * look[0].hypot(look[1]) };
        let mut alarm: Option<P> = None;
        me.all.retain_mut(|p| {
            let off = (p.at[0] - at[0]).hypot(p.at[1] - at[1]);
            // (somebody who lies there, or has lost the way, goes once nobody looks)
            if off > GONE || off > 40.0 && (p.body.act == Act::Out || p.lost > 20.0) && !in_sight(p.at) { return false }
            p.body.tick(dt);
            let y = if me.movers.is_empty() { 0.0 } else { foot(p.at).unwrap_or(0.0) };
            for m in &me.movers {
                let Some(fast) = p.body.meet(p.at, y + p.body.up, p.yaw, m, dt, now, share, &mut me.luck) else { continue };
                let hit = Hit { at: [p.at[0], y + 1.2, p.at[1]], fast, mine: m.mine };
                if me.unheard.len() < 50 { me.unheard.push(hit) }
                let to = [m.at[0] - p.at[0], m.at[1] - p.at[1]];
                let l = to[0].hypot(to[1]).max(0.01) / 0.25;
                if me.sparks.len() < 24 { me.sparks.push(([hit.at[0] + to[0] / l, hit.at[1], hit.at[2] + to[1] / l], 0.0, me.luck.next() * std::f64::consts::PI)) }
                if m.mine { alarm = Some(p.at); p.minds = now + MINDS }
                break;
            }
            // thrown, on the ground, or running from whoever did that: no walk has them now
            let runs = now < p.minds && p.timid();
            if p.body.thrown() || now < p.minds {
                let mut v = p.body.vel;
                if !p.body.thrown() {
                    let from = [p.at[0] - at[0], p.at[1] - at[1]];
                    // (away, bearing off a little, so that a crowd scatters)
                    let a = from[1].atan2(from[0]) + if p.who.is_multiple_of(2) { 0.35 } else { -0.35 };
                    let fast = if !runs { 0.0 } else if off < 30.0 { RUN[usize::from(p.jogs)] } else { 1.4 };
                    let k = 1.0 - (-9.0 * dt).exp();
                    p.speed += (fast - p.speed) * k;
                    v = [a.cos() * p.speed, a.sin() * p.speed];
                    let to = slide(physics, p.at, y, &mut v, dt);
                    p.phase += (to[0] - p.at[0]).hypot(to[1] - p.at[1]) / if p.speed > 2.4 { 2.6 } else { 1.45 };
                    p.at = to;
                    let face = if runs { v[1].atan2(v[0]) } else { (-from[1]).atan2(-from[0]) };
                    p.yaw = wrap(p.yaw + wrap(face - p.yaw) * (1.0 - (-dt * 8.0).exp()));
                } else {
                    p.at = slide(physics, p.at, y + p.body.up, &mut v, dt);
                    p.body.vel = v;
                    p.speed = 0.0;
                    let floor = if p.body.up > 0.0 { foot(p.at).unwrap_or(y) - y } else { 0.0 };
                    p.body.fall(dt, physics.falls(), floor);
                }
                (p.s, p.waits, p.lost) = (nearest(&p.way, p.at), 0.0, 0.0);
                return true
            }
            let Some(plan) = plan else { return true };
            let cars = |q: P| traffic.as_ref().is_some_and(|t| t.t.d.cars.iter().any(|c| { let (dx, dy) = (q[0] - c.x, -q[1] - c.y); !c.out && c.v > 2.0 && dx.hypot(dy) < 24.0 && dx * c.yaw.cos() + dy * c.yaw.sin() > -2.0 }));
            // at the kerb they look, and wait for a gap
            let step = if p.waits > 0.0 { p.waits -= dt; if !cars(p.at) { p.waits = 0.0 } 0.0 } else { p.pace };
            p.s += step * p.dir * dt;
            let (mut to, mut d, len) = spot(p);
            if p.s <= 0.0 && p.dir < 0.0 || p.s >= len && p.dir > 0.0 {
                match onward(plan, p, &mut me.luck) { Some((way, s, dir)) => { let was = p.crossing(); (p.way, p.s, p.dir) = (way, s, dir); if p.crossing() && !was { p.waits = WAIT } } None => p.dir = -p.dir }
                (to, d, _) = spot(p);
            }
            // they go there, and are not put there: round a corner, or on to another walk
            let to = [to[0] - p.at[0], to[1] - p.at[1]];
            let far = to[0].hypot(to[1]);
            let most = p.pace * 1.35 * dt;
            let k = if far > 1e-9 { (most / far).min(1.0) } else { 0.0 };
            // (the place they go to waits for whoever is behind it)
            if far > 1.0 { p.s -= step * p.dir * dt }
            p.lost = if far > 2.5 { p.lost + dt } else { 0.0 };
            // (back to the walk from wherever they ran to, and round what is in the way)
            if far > 2.5 { let mut v = to.map(|v| v * k / dt.max(1e-6)); p.at = slide(physics, p.at, foot(p.at).unwrap_or(0.0), &mut v, dt) } else { p.at = [p.at[0] + to[0] * k, p.at[1] + to[1] * k] }
            let moved = far * k / dt.max(1e-6);
            p.speed += (moved - p.speed) * (1.0 - (-dt * 8.0).exp());
            p.phase += far * k / if p.speed > 2.4 { 2.6 } else { 1.45 };
            let face = if far * k > 0.2 * dt { to[1].atan2(to[0]) } else { d[1].atan2(d[0]) };
            p.yaw = wrap(p.yaw + wrap(face - p.yaw) * (1.0 - (-dt * 6.0).exp()));
            true
        });
        // whoever saw it gets away from there
        if let Some(q) = alarm { me.scare(q, ALARM) }
        let Some(plan) = plan else { return };
        // the first time a street is looked at they are all there; after that one comes round a corner now and then
        for _ in 0..if me.fresh { 400 } else { 1 } {
            if me.all.len() >= me.want || me.spots.is_empty() { break }
            let mut pick = || { let (i, s) = me.spots[(me.luck.next() * me.spots.len() as f64) as usize % me.spots.len()]; let p = plan.walks.get(i).map_or([f64::MAX; 2], |r| along(r, s).0); (i, s, (p[0] - at[0]).hypot(p[1] - at[1]), p) };
            // the nearer of two: a street is as full as it looks from where one stands, and there is far more of it far away
            let (one, two) = (pick(), pick());
            let (i, s, far, q) = if one.2 < two.2 { one } else { two };
            let seen = in_sight(q);
            if far > OUT || far < if me.fresh { 9.0 } else { 40.0 } || (!me.fresh && far < CLOSE && seen) || me.all.iter().any(|p| (p.at[0] - q[0]).hypot(p.at[1] - q[1]) < 4.0) { continue }
            let mut r = || me.luck.next();
            let jogs = r() < 0.1 && foul < 0.5;
            let mut p = Person { at: q, yaw: 0.0, speed: 0.0, phase: r(), who: (r() * 1e6) as u32, jogs, way: plan.walks[i].clone(), s, dir: if r() < 0.5 { 1.0 } else { -1.0 }, side: 0.2 + r() * 0.7, pace: if jogs { 2.7 + r() * 0.6 } else { 1.1 + r() * 0.45 }, waits: 0.0, body: Body::default(), minds: 0.0, lost: 0.0 };
            let (to, d, _) = spot(&p);
            (p.at, p.yaw, p.speed) = (to, d[1].atan2(d[0]), p.pace);
            me.all.push(p);
        }
        if !me.spots.is_empty() { me.fresh = false }
    }
    /// those in a road, as the drivers see them, and whoever lies about or runs; `y`: north
    pub(crate) fn in_road(&self) -> Vec<Walker> { self.people.all.iter().filter(|p| p.crossing() && p.waits <= 0.0 || p.body.thrown() || self.people.now < p.minds).map(|p| Walker { x: p.at[0], y: -p.at[1], vx: p.yaw.cos() * p.speed, vy: -p.yaw.sin() * p.speed }).collect() }
}

#[cfg(test)]
mod tests {
    use super::*;
    /// The owner of this game wants to be able to hit people, and more than once somebody made them jump clear of every car again.
    #[test]
    fn nobody_jumps_clear_of_a_car_unless_a_game_asks_for_it() { assert_eq!((People::new(7).dodge, World::default().people.dodge, crate::Game::bare().world.people.dodge), (0.0, 0.0, 0.0)) }
    #[test]
    fn they_are_out_at_noon_and_asleep_at_night() { assert!(out_at(12.0) == 1.0 && out_at(3.0) < 0.08 && (out_at(24.0) - 0.08).abs() < 1e-9 && out_at(-12.0) == 1.0 && out_at(10.5) == 0.9) }
    #[test]
    fn a_walk_is_walked_from_end_to_end() {
        let r = Road { line: vec![[0.0, 0.0], [10.0, 0.0], [10.0, 5.0]], ..Road::default() };
        assert_eq!((along(&r, 12.0), along(&r, 99.0).0, nearest(&r, [11.0, 3.0])), (([10.0, 2.0], [0.0, 1.0], 15.0), [10.0, 5.0], 13.0));
    }
}
