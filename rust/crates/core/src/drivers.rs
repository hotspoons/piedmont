//! How the traffic drives: `apps/game/src/game/traffic/drivers.ts`, whose rules are adapted from slop-newyork (MIT,
//! Copyright (c) 2026 Mr.doob; LICENSE-slop-newyork beside this file). The comments there explain the rules; this
//! keeps its order of work exactly, because who decides first matters: a car that commits is seen by the next one.
use crate::jsmath::{atan2, cos, pow, sign, sin, Rng};
use crate::net::{Light, Move, Network, Turn};

/// What a script sees of it is listed in bind.rs. `repr(C)`, so that each field has a place a script can be told.
#[derive(Clone, Debug)]
#[repr(C)]
pub struct Car {
    pub road: usize, pub dir: usize, pub lane: i32,
    pub s: f64, pub v: f64, pub half: f64,
    pub off: f64, pub dodge: f64, pub lean: f64, pub give: Option<f64>, pub waited: f64, pub beside: f64,
    /// an arm of the junction it is coming to, and what it will do there
    pub next: Option<usize>, pub mv: Option<Move>,
    pub curve: Option<usize>, pub cs: f64,
    pub go: bool, pub committed: bool, pub stood: bool, pub wait: f64,
    pub braking: bool, pub signal: i32,
    pub keen: f64, pub a: f64, pub b: f64, pub t: f64, pub s0: f64, pub obeys: bool,
    pub out: bool, pub held: bool,
    pub gap: f64, pub leader: i32,
    pub x: f64, pub y: f64, pub yaw: f64,
    /// how fast it goes for what is allowed, 1 for the driver's own habit; and what sort of driver (traffic.rs)
    pub pace: f64, pub kind: u32,
}
#[derive(Clone, Copy, Debug)]
struct Seen { c: usize, s: f64 }
#[derive(Clone, Copy, Debug)]
pub struct Walker { pub x: f64, pub y: f64, pub vx: f64, pub vy: f64 }
/// what is ahead in a car's way that is not traffic: metres to it, and how much faster the car is
pub type Ahead<'a> = &'a dyn Fn(f64, f64, f64, f64) -> Option<(f64, f64)>;
#[derive(Clone, Copy, Default)]
pub struct StepOpts<'a> {
    pub in_range: Option<&'a dyn Fn(f64, f64) -> bool>,
    pub obstacle: Option<Ahead<'a>>,
    pub people: &'a [Walker],
    pub blind: bool,
}

const LOOK: f64 = 70.0;
const SIDE: f64 = 0.96;
const PARKED: f64 = 0.96;
const MOST: f64 = 0.75;
const BERTH: f64 = SIDE + 0.45;
const ELBOW: f64 = 1.1;
const PATIENT: f64 = 7.0;
const A_LAT: f64 = 2.6;
const B_MAX: f64 = 8.0;
const LANES: usize = 16;
const INF: f64 = f64::INFINITY;
/// m, half: a vehicle longer than this is a truck or a bus, and keeps to roads where more than this is allowed, m/s
pub const LONG: f64 = 3.5;
pub const LARGE: f64 = 13.0;

/// How all of them drive, against how each does by itself: how fast, how long behind the one ahead, how near they stand to it,
/// how fast round a bend, and how hard they set off.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Ways { pub speed: f64, pub behind: f64, pub gap: f64, pub bend: f64, pub start: f64 }
impl Default for Ways { fn default() -> Self { Ways { speed: 1.0, behind: 1.0, gap: 1.0, bend: 1.0, start: 1.0 } } }
pub struct Drivers {
    pub ways: Ways,
    pub net: Network, pub cars: Vec<Car>, pub now: f64,
    /// the lights' clock, when something else draws them
    pub clock: Option<f64>,
    /// the cars standing along each road: metres along it as drawn, metres right of its line
    pub parked: Vec<Vec<(f64, f64)>>,
    rand: Rng,
    lanes: Vec<Vec<Seen>>, used: Vec<usize>,
    /// who is in each junction; after them the turning places at the roads' ends
    boxes: Vec<Vec<usize>>, full: Vec<usize>,
    met: Vec<(f64, f64, f64)>,
    /// who was driven in this step, and what each decided, m/s²
    pub live: Vec<u32>, pub acc: Vec<f64>,
}
fn key(road: usize, dir: usize, lane: i32) -> usize { (road * 2 + dir) * LANES + lane as usize }

impl Drivers {
    pub fn new(net: Network, rand: Rng) -> Self {
        Drivers {
            ways: Ways::default(),
            lanes: vec![vec![]; net.roads.len() * 2 * LANES], used: vec![], boxes: vec![vec![]; net.nodes.len() + net.roads.len() * 2], full: vec![],
            parked: vec![vec![]; net.roads.len()], cars: vec![], now: 0.0, clock: None, met: vec![], live: vec![], acc: vec![], net, rand,
        }
    }
    pub fn add(&mut self, half: f64, obeys: bool) -> usize {
        let r = &mut self.rand;
        let (keen, a, b, t, s0) = (0.86 + r.next() * 0.3, 1.5 + r.next() * 0.9, 2.4 + r.next() * 1.1, 1.0 + r.next() * 0.7, 1.7 + r.next() * 1.1);
        self.cars.push(Car {
            road: 0, dir: 0, lane: 0, s: 0.0, v: 0.0, half, off: 0.0, dodge: 0.0, lean: 0.0, give: None, waited: 0.0, beside: 0.0, next: None, mv: None, curve: None, cs: 0.0,
            go: false, committed: false, stood: false, wait: 0.0, braking: false, signal: 0, keen, a, b, t, s0, obeys, out: true, held: false, gap: INF, leader: -1, x: 0.0, y: 0.0, yaw: 0.0, pace: 1.0, kind: 0,
        });
        self.cars.len() - 1
    }
    pub fn place(&mut self, i: usize, road: usize, dir: usize, lane: i32, s: f64, v: Option<f64>) {
        let r = &self.net.roads[road];
        let c = &mut self.cars[i];
        c.road = road; c.dir = dir; c.lane = lane.min(r.lanes_each() - 1); c.s = s;
        c.v = v.unwrap_or(r.limit * c.keen * 0.8 * c.pace);
        c.off = 0.0; c.dodge = 0.0; c.give = None; c.waited = 0.0; c.beside = 0.0; c.curve = None; c.cs = 0.0; c.out = false; c.wait = 0.0; c.held = false;
        self.cars[i].dodge = self.room(i);
        self.plan(i);
        self.pose(i);
        let k = key(road, dir, self.cars[i].lane);
        self.put(k, i, s);
    }

    /// is a stretch of lane free of cars? as of the last step
    pub fn free(&self, road: usize, dir: usize, lane: i32, s: f64, m: f64) -> bool {
        self.lanes[key(road, dir, lane)].iter().all(|o| (o.s - s).abs() >= m + self.cars[o.c].half)
    }
    /// `n` cars put down wherever there is room, the same ones for the same seed: for tests and measurements
    pub fn scatter(&mut self, n: usize) {
        let roads: Vec<usize> = (0..self.net.roads.len()).filter(|&r| self.net.roads[r].length > 60.0).collect();
        if roads.is_empty() { return }
        for _ in 0..n {
            let obeys = self.rand.next() < 0.97;
            let c = self.add(2.3, obeys);
            for _ in 0..20 {
                let road = roads[((self.rand.next() * roads.len() as f64) as usize).min(roads.len() - 1)];
                let r = &self.net.roads[road];
                let dir = usize::from(r.two_way && self.rand.next() < 0.5);
                let lane = (self.rand.next() * f64::from(r.lanes_each())) as i32;
                let s = 20.0 + self.rand.next() * (r.length - 40.0);
                if self.free(road, dir, lane, s, 6.0) { self.place(c, road, dir, lane, s, None); break }
            }
        }
    }

    fn plan(&mut self, i: usize) {
        let c = &mut self.cars[i];
        c.go = false; c.committed = false; c.stood = false;
        let arms = &self.net.arms;
        c.next = self.net.ahead[c.road * 2 + c.dir].iter().copied().find(|&a| arms[a].line > c.s + 0.5);
        let mv = self.cars[i].next.and_then(|_| self.choose(i, false));
        self.cars[i].mv = mv;
        self.cars[i].signal = blink(mv);
    }
    fn choose(&mut self, i: usize, from_lane: bool) -> Option<Move> {
        let c = &self.cars[i];
        let a = c.next?;
        let (left, mut best, mut sum) = (self.net.arms[a].line - c.s, None, 0.0);
        let moves = self.net.moves(a);
        for &m in moves {
            let lane = self.net.lane_for(a, m);
            let over = if lane < 0 { 0 } else { (lane - c.lane).abs() };
            if from_lane && over != 0 { continue }
            let limit = self.net.roads[self.net.arms[m.arm].road].limit;
            let w = if m.turn == Turn::S { 3.0 } else { 1.0 } * if f64::from(over) * 30.0 > left { 0.03 } else { 1.0 } * (0.5 + limit / 18.0);
            let w = if c.half > LONG && limit < LARGE { w * 0.02 } else { w };
            sum += w;
            if self.rand.next() * sum < w { best = Some(m) }
        }
        best.or(if from_lane { moves.first().copied() } else { None })
    }

    fn put(&mut self, k: usize, c: usize, s: f64) {
        if self.lanes[k].is_empty() { self.used.push(k) }
        self.lanes[k].push(Seen { c, s });
    }
    fn see(&mut self) {
        for k in self.used.drain(..) { self.lanes[k].clear() }
        for k in self.full.drain(..) { self.boxes[k].clear() }
        for i in 0..self.cars.len() {
            let c = self.cars[i].clone();
            if c.out { continue }
            if let Some(q) = c.curve {
                let len = self.net.curves[q].len;
                if let Some(a) = c.next {
                    let a = self.net.arms[a];
                    if c.cs < c.half * 2.0 + if c.mv.is_some_and(|m| m.turn != Turn::S) { 7.0 } else { 2.0 } { self.put(key(a.road, a.dir, c.lane), i, a.line + c.cs) }
                }
                if let (Some(m), Some(_)) = (c.mv, c.next) {
                    let b = self.net.arms[m.arm];
                    self.put(key(b.road, 1 - b.dir, self.net.lane_after(m, c.lane)), i, b.out - (len - c.cs));
                } else {
                    self.put(key(c.road, 1 - c.dir, 0), i, self.net.roads[c.road].length - c.s - (len - c.cs));
                }
            } else {
                self.put(key(c.road, c.dir, c.lane), i, c.s);
                let side = self.straddles(&c);
                if side != 0 { self.put(key(c.road, c.dir, c.lane + side), i, c.s) }
            }
            if c.curve.is_some() || c.committed { self.enter(i) }
        }
        for &k in &self.used { self.lanes[k].sort_by(|a, b| a.s.partial_cmp(&b.s).unwrap()) }
    }
    fn end_box(&self, c: &Car) -> usize { self.net.nodes.len() + c.road * 2 + c.dir }
    fn enter(&mut self, i: usize) {
        let c = &self.cars[i];
        let k = c.next.map_or_else(|| self.end_box(c), |a| self.net.arms[a].node);
        if self.boxes[k].is_empty() { self.full.push(k) }
        if !self.boxes[k].contains(&i) { self.boxes[k].push(i) }
    }
    fn commit(&mut self, i: usize) { self.cars[i].committed = true; self.enter(i) }
    fn straddles(&self, c: &Car) -> i32 {
        let side = sign(c.off) as i32;
        let to = c.lane + side;
        if c.off.abs() > 0.9 && to >= 0 && to < self.net.roads[c.road].lanes_each() { side } else { 0 }
    }
    fn beyond(&self, m: Move, lane: i32, s: f64, i: usize) -> Option<Seen> {
        let b = self.net.arms[m.arm];
        self.lanes[key(b.road, 1 - b.dir, lane)].iter().copied().find(|o| {
            if o.c == i || o.s < s || (o.s == s && o.c < i) { return false }
            let c = &self.cars[o.c];
            !(o.s < b.out && (c.curve.is_none() || c.mv.map(|x| x.arm) != Some(m.arm)))
        })
    }
    fn leader(&self, k: usize, s: f64, i: usize) -> Option<Seen> {
        let next = self.cars[i].next;
        self.lanes[k].iter().copied().find(|o| {
            if o.c == i || o.s < s || (o.s == s && o.c < i) { return false }
            let c = &self.cars[o.c];
            !(c.curve.is_some() && matches!((c.next, next), (Some(p), Some(q)) if p != q && self.net.arms[p].node == self.net.arms[q].node))
        })
    }

    fn can_stop(c: &Car, d: f64) -> bool { c.v < 0.3 || (c.v * c.v) / (2.0 * c.b) < d - 0.3 }
    fn bend(&self, q: usize) -> f64 { (A_LAT * self.ways.bend * self.net.curves[q].radius.min(400.0).max(3.2)).sqrt() }
    fn follow(&mut self, i: usize, o: Option<Seen>, s: f64) -> f64 {
        let Some(o) = o else { return 0.0 };
        let (half, v, w) = (self.cars[o.c].half, self.cars[o.c].v, self.ways);
        let c = &mut self.cars[i];
        let gap = o.s - half - s - c.half;
        if gap > LOOK { return 0.0 }
        if gap < c.gap { c.gap = gap; c.leader = o.c as i32 }
        brake(c, gap, v, c.s0 * w.gap, c.t * w.behind)
    }
    /// metres to a parked car that has a lane beside another to itself
    fn shut(&self, c: &Car, lane: i32, back: f64) -> f64 {
        if lane <= 0 || c.curve.is_some() { return INF }
        let r = &self.net.roads[c.road];
        let mine = r.across(lane, self.net.width);
        let mut to = INF;
        for &(s, o) in &self.parked[c.road] {
            let d = if c.dir == 1 { r.length - s } else { s } - c.s - 2.4 - c.half;
            let o = if c.dir == 1 { -o } else { o };
            if o > 0.0 && d > back && d < to && mine - (o - PARKED - SIDE - 0.3) > MOST { to = d }
        }
        to
    }
    /// how far to keep left of the lane here
    fn room(&self, i: usize) -> f64 {
        let c = &self.cars[i];
        let list = &self.parked[c.road];
        if list.is_empty() || c.curve.is_some() { return 0.0 }
        let r = &self.net.roads[c.road];
        let mine = r.across(c.lane, self.net.width);
        let (mut left, mut right) = (0f64, 0f64);
        for &(s, o) in list {
            let d = if c.dir == 1 { r.length - s } else { s } - c.s;
            if d < -6.0 || d > 9.0 + c.v * 1.3 { continue }
            let o = if c.dir == 1 { -o } else { o };
            if o > 0.0 { left = left.max(mine - (o - PARKED - SIDE - 0.3)) }
            else if let Some(half) = r.half.filter(|h| *h != 0.0 && *h < 5.0) { right = right.max((half - SIDE - 0.25 - mine).min(0.55)) }
        }
        if left > 0.02 { if c.lane > 0 { left.min(MOST) } else { left } } else { -right }
    }

    fn walkers(&mut self, i: usize, list: &[Walker], dt: f64) -> (f64, f64) {
        let (mut acc, mut cap) = (0f64, INF);
        self.cars[i].give = None;
        let c = self.cars[i].clone();
        let (co, si) = (cos(c.yaw - c.lean), sin(c.yaw - c.lean));
        let far = 10.0 + c.v * 1.5 + (c.v * c.v) / 4.0 + c.half;
        let mut met = core::mem::take(&mut self.met);
        met.clear();
        let mut beside = false;
        for w in list {
            let (dx, dy) = (w.x - c.x, w.y - c.y);
            if dx.abs() > far || dy.abs() > far { continue }
            let along = dx * co + dy * si;
            let gap = along - c.half - 0.4;
            if along > far || along < -c.half - 0.5 { continue }
            let now = dy * co - dx * si;
            beside |= gap < 0.6 && now.abs() < SIDE + ELBOW;
            let soon = now + (w.vy * co - w.vx * si) * (gap.max(0.0) / c.v.max(1.5)).min(2.5);
            let (lo, hi) = (now.min(soon), now.max(soon));
            if lo > 6.0 || hi < -6.0 { continue }
            met.push((gap, lo + c.dodge, hi + c.dodge));
        }
        if !beside { self.cars[i].beside = 0.0 }
        else if c.v < 0.6 { self.cars[i].beside += dt; if self.cars[i].beside < PATIENT { acc = -B_MAX } }
        if met.is_empty() { self.cars[i].waited = 0.0; self.met = met; return (acc, cap) }
        let hits = |at: f64, ahead: bool| met.iter().any(|m| (!ahead || m.0 > -0.6) && m.1 < at + BERTH && m.2 > at - BERTH);
        let base = self.room(i);
        let mut want = None;
        if !hits(base, false) { want = Some(base) }
        else if c.curve.is_none() && !c.next.is_some_and(|a| self.net.arms[a].line - c.s < 12.0 + c.half) {
            let r = &self.net.roads[c.road];
            let over = (c.waited > 3.0 || c.dodge > MOST + 0.05) && if c.lane > 0 { self.safe(i, c.lane - 1, -3.0) } else { r.two_way && self.oncoming(&c) > 60.0 };
            let (left, right) = (if over { 3.3 } else { MOST }, if c.lane == r.lanes_each() - 1 { -0.5 } else { -0.3 });
            for m in &met { for at in [m.2 + BERTH + 0.02, m.1 - BERTH - 0.02] {
                if at > left || at < right || hits(at, false) { continue }
                if want.is_none_or(|w: f64| (at - base).abs() < (w - base).abs()) { want = Some(at) }
            } }
        }
        if want.is_some_and(|w| w != base) { self.cars[i].give = want }
        let mut near = INF;
        for m in &met {
            if m.0 < -0.6 { continue }
            if m.1 < c.dodge + BERTH + 1.0 && m.2 > c.dodge - BERTH - 1.0 { cap = cap.min((if want.is_some_and(|w| w.abs() > MOST) { 6.0 } else { 36.0 } + 5.0 * m.0.max(0.0)).sqrt()) }
            if m.1 < c.dodge + BERTH && m.2 > c.dodge - BERTH { near = near.min(m.0) }
        }
        if near < INF {
            let need = want.map_or(INF, |w| (w - c.dodge).abs() * 1.75 + 0.3);
            if near < need + if want.is_none() { 0.0 } else { c.v * 0.6 } {
                if want.is_none() || near < need { acc = acc.min(if near < 0.5 && c.v < 0.5 && want.is_none() { -B_MAX } else { brake(&c, near.max(0.1), 0.0, if want.is_none() { 6.0 } else { 0.6 }, 0.0) }) }
                if near < c.gap { self.cars[i].gap = near; self.cars[i].leader = -1 }
            }
        }
        if c.v < 0.6 && hits(base, true) { self.cars[i].waited += dt }
        self.met = met;
        (acc, cap)
    }
    fn oncoming(&self, c: &Car) -> f64 {
        let mine = self.net.roads[c.road].length - c.s;
        let mut to = INF;
        for o in &self.lanes[key(c.road, 1 - c.dir, 0)] { if o.s < mine + 8.0 && self.cars[o.c].v + self.cars[o.c].a > 0.0 { to = to.min((mine - o.s).max(0.0)) } }
        to
    }
    fn limit(&self, c: &Car) -> f64 { self.net.roads[c.road].limit * c.keen * c.pace * self.ways.speed }

    /// 0 has the right of way, 1 turns across it, 2 has a sign or a red to go by; -1 may not go at all
    fn rank(&self, i: usize, d: f64) -> i32 {
        let c = &self.cars[i];
        let a = c.next.unwrap();
        let arm = &self.net.arms[a];
        let n = &self.net.nodes[arm.node];
        let turn = c.mv.map(|m| m.turn);
        let left = i32::from(turn == Some(Turn::L));
        if n.signals {
            return match self.net.light(a, self.clock.unwrap_or(self.now)) {
                Light::Green => left,
                Light::Amber => if Self::can_stop(c, d) { -1 } else { 0 },
                Light::Red if !c.obeys => 2,
                Light::Red => if turn == Some(Turn::R) && c.stood { 2 } else { -1 },
            };
        }
        if arm.stop || n.all_way { return if c.stood { 2 } else { -1 } }
        if arm.superior { left } else { 2 }
    }

    /// may it go into the junction, its nose `d` metres short of the line?
    fn may(&mut self, i: usize, d: f64) -> bool {
        if self.cars[i].committed { return true }
        let a = self.cars[i].next.unwrap();
        let node = self.net.arms[a].node;
        let lane = self.net.lane_for(a, self.cars[i].mv.unwrap());
        if lane >= 0 && lane != self.cars[i].lane {
            if d > 14.0 { return false }
            let mv = self.choose(i, true);
            self.cars[i].mv = mv;
            if mv.is_none() { return false }
            self.cars[i].signal = blink(mv);
        }
        let mine = self.rank(i, d);
        if mine < 0 { return false }
        let c = self.cars[i].clone();
        let m = c.mv.unwrap();
        let q = self.net.curve(a, c.lane, m);
        for k in 0..self.boxes[node].len() {
            let j = self.boxes[node][k];
            let o = self.cars[j].clone();
            let Some(om) = o.mv else { continue };
            if j == i || (o.next == Some(a) && o.lane == c.lane) { continue }
            let oq = o.curve.unwrap_or_else(|| self.net.curve(o.next.unwrap(), o.lane, om));
            let until = self.net.crossing(oq, q);
            if until > 0.0 && (if o.curve.is_some() { o.cs - o.half } else { -1.0 }) < until && !(o.held && c.wait > 15.0) { return false }
        }
        let (out, len) = (self.net.arms[m.arm].out, self.net.curves[q].len);
        if let Some(t) = self.beyond(m, self.net.lane_after(m, c.lane), out - len, i) {
            let tail = &self.cars[t.c];
            if t.s - tail.half - out < c.half * 2.0 + 1.5 && tail.v < 3.0 { return false }
        }
        let far = d.max(0.0) + len * 0.85 + c.half * 2.0;
        let clear = far / c.v.max(((c.a * far) / 2.0).sqrt()).max(0.5) + if c.wait > 10.0 { 0.2 } else { 1.0 };
        for k in 0..self.net.nodes[node].arms.len() {
            let b = self.net.nodes[node].arms[k];
            let arm = self.net.arms[b];
            if b == a || arm.line.is_nan() { continue }
            for l in 0..self.net.roads[arm.road].lanes_each() {
                let list = key(arm.road, arm.dir, l);
                for at in (0..self.lanes[list].len()).rev() {
                    let Seen { c: j, s } = self.lanes[list][at];
                    let o = &self.cars[j];
                    let (Some(om), true) = (o.mv, o.next == Some(b) && o.curve.is_none() && !o.committed && !o.held) else { continue };
                    let od = arm.line - s - o.half;
                    if od > 110.0 { break }
                    let (ov, owait) = (o.v, o.wait);
                    let oq = self.net.curve(b, o.lane, om);
                    if self.net.crossing(oq, q) == 0.0 { continue }
                    let theirs = self.rank(j, od);
                    if ov < 0.6 {
                        if theirs >= 0 && od < 4.0 && theirs <= mine && (owait > c.wait || (owait == c.wait && j < i)) && c.wait < 20.0 { return false }
                        break;
                    }
                    if theirs < 0 || (theirs > mine && Self::can_stop(&self.cars[j], od)) { break }
                    if theirs == mine && mine == 0 { break }
                    if od.max(0.0) / ov.max(2.0) < clear { return false }
                    break;
                }
            }
        }
        true
    }

    fn safe(&self, i: usize, lane: i32, hard: f64) -> bool {
        let c = &self.cars[i];
        let (mut lead, mut back) = (None, None);
        for o in &self.lanes[key(c.road, c.dir, lane)] {
            if o.c == i { continue }
            if o.s > c.s { lead = Some(*o); break }
            back = Some(*o);
        }
        if let Some(l) = lead {
            let g = l.s - self.cars[l.c].half - c.s - c.half;
            if g < 1.5 || brake(c, g, self.cars[l.c].v, c.s0, c.t) < hard { return false }
        }
        if let Some(b) = back {
            let o = &self.cars[b.c];
            let g = c.s - c.half - b.s - o.half;
            if g < 1.5 || brake(o, g, c.v, o.s0, o.t) < hard { return false }
        }
        true
    }
    fn change(&mut self, i: usize) {
        let c = &self.cars[i];
        let r = &self.net.roads[c.road];
        let n = r.lanes_each();
        let line = c.next.map(|a| self.net.arms[a].line);
        if n < 2 || c.curve.is_some() || c.committed || c.off.abs() > 0.4 || line.is_some_and(|l| l - c.s < 14.0) { return }
        let want = match (c.next, c.mv) { (Some(a), Some(m)) => self.net.lane_for(a, m), _ => -1 };
        let mut to = -1;
        let shut = self.shut(c, c.lane, -5.0);
        if shut < 70.0 {
            if (shut > 2.6 * c.v || shut < 11.0) && self.safe(i, c.lane - 1, if shut < 25.0 { -4.0 } else { -3.0 }) { to = c.lane - 1 }
        } else if want >= 0 && want != c.lane {
            if line.unwrap() - c.s < 260.0 {
                let t = c.lane + (want - c.lane).signum();
                if self.safe(i, t, -4.0) && self.shut(c, t, -12.0) > 40.0 { to = t }
            }
        } else if c.v > 2.0 && want < 0 {
            let pull = |l: i32| self.leader(key(c.road, c.dir, l), c.s, i).map_or(0.0, |o| { let x = &self.cars[o.c]; brake(c, o.s - x.half - c.s - c.half, x.v, c.s0, c.t) });
            let mut best = pull(c.lane) + 0.6;
            for t in [c.lane - 1, c.lane + 1] {
                if t < 0 || t >= n || !self.safe(i, t, -3.0) || self.shut(c, t, -12.0) < 120.0 { continue }
                let v = pull(t);
                if v > best { best = v; to = t }
            }
        }
        if to < 0 { return }
        if let Some(l) = self.leader(key(c.road, c.dir, c.lane), c.s, i) { if l.s - self.cars[l.c].half - c.s - c.half < 5.0 + c.v { return } }
        let by = r.across(c.lane, self.net.width) - r.across(to, self.net.width);
        self.cars[i].off += by;
        self.cars[i].lane = to;
    }

    fn think(&mut self, i: usize, dt: f64, o: &StepOpts) -> f64 {
        self.cars[i].gap = INF;
        self.cars[i].leader = -1;
        let c = self.cars[i].clone();
        let v0 = if c.dodge > 0.7 { self.limit(&c).min(9.0) } else { self.limit(&c) };
        let free = c.a * self.ways.start * (1.0 - pow(c.v / v0.max(0.5), 4.0));
        if o.blind { return free }
        let (mut worst, mut cap) = (0f64, INF);
        if let Some(q) = c.curve {
            cap = self.bend(q);
            if let (Some(m), Some(a)) = (c.mv, c.next) {
                let a = self.net.arms[a];
                let s = self.net.arms[m.arm].out - (self.net.curves[q].len - c.cs);
                let one = self.follow(i, self.beyond(m, self.net.lane_after(m, c.lane), s, i), s);
                let two = self.follow(i, self.leader(key(a.road, a.dir, c.lane), a.line + c.cs, i), a.line + c.cs);
                worst = one.min(two);
            }
        } else {
            worst = self.follow(i, self.leader(key(c.road, c.dir, c.lane), c.s, i), c.s);
            let side = self.straddles(&c);
            if side != 0 { worst = worst.min(self.follow(i, self.leader(key(c.road, c.dir, c.lane + side), c.s, i), c.s)) }
            let shut = self.shut(&c, c.lane, -5.0);
            if shut < LOOK && c.off.abs() < 0.9 { worst = worst.min(brake(&c, (shut - 12.0).max(0.2), 0.0, 1.0, 0.0)) }
            if let Some(a) = c.next {
                let line = self.net.arms[a].line;
                let d = line - c.s - c.half;
                if c.mv.is_some() && d < LOOK {
                    if d < 3.0 && c.v < 0.35 { self.cars[i].stood = true }
                    if c.v < 0.5 && d < 4.0 { self.cars[i].wait += dt }
                    let go = self.may(i, d);
                    self.cars[i].go = go;
                    // (it may have chosen another way on; one that found none stands, and has no bend to slow for)
                    let Some(m) = self.cars[i].mv else { return self.rest(i, dt, o, free, worst.min(brake(&c, d, 0.0, 1.0, 0.0)), cap) };
                    let q = self.net.curve(a, c.lane, m);
                    if !go { worst = worst.min(brake(&c, d, 0.0, 1.0, 0.0)) } else {
                        if d < 0.4 || !Self::can_stop(&c, d) { self.commit(i) }
                        let s = c.s - line - self.net.curves[q].len + self.net.arms[m.arm].out;
                        worst = worst.min(self.follow(i, self.beyond(m, self.net.lane_after(m, c.lane), s, i), s));
                    }
                    let vt = self.bend(q);
                    cap = (vt * vt + 4.4 * d.max(0.0)).sqrt();
                }
            } else {
                let r = &self.net.roads[c.road];
                let d = r.length - 7.0 - c.s;
                cap = (9.0 + 4.0 * d.max(0.0)).sqrt();
                if d < LOOK && r.two_way {
                    let other = self.boxes[self.end_box(&c)].iter().any(|&o| o != i)
                        || self.lanes[key(c.road, 1 - c.dir, 0)].iter().any(|o| (o.s - 7.0).abs() < 6.0 + self.cars[o.c].half);
                    if !c.committed && other { worst = worst.min(brake(&c, d - c.half, 0.0, 1.0, 0.0)) } else if d - c.half < 1.5 { self.commit(i) }
                }
            }
        }
        self.rest(i, dt, o, free, worst, cap)
    }
    /// people, the player, and what it all comes to
    fn rest(&mut self, i: usize, dt: f64, o: &StepOpts, free: f64, mut worst: f64, mut cap: f64) -> f64 {
        if o.people.is_empty() { self.cars[i].give = None; self.cars[i].waited = 0.0 }
        else { let (a, c) = self.walkers(i, o.people, dt); worst = worst.min(a); cap = cap.min(c) }
        let c = &mut self.cars[i];
        if let Some((gap, dv)) = o.obstacle.and_then(|f| f(c.x, c.y, c.yaw, c.v)) {
            if gap < LOOK {
                worst = worst.min(brake(c, gap, c.v - dv, c.s0, c.t));
                if gap < c.gap { c.gap = gap; c.leader = -1 }
            }
        }
        (free + worst).min((cap - c.v) * 2.0)
    }

    fn pose(&mut self, i: usize) {
        let c = &self.cars[i];
        let p = match c.curve {
            Some(q) => self.net.along(q, c.cs),
            None => self.net.point(c.road, c.dir, c.s, self.net.roads[c.road].across(c.lane, self.net.width) + c.off - c.dodge),
        };
        let c = &mut self.cars[i];
        c.x = p.x; c.y = p.y;
        c.yaw = atan2(p.dy, p.dx) + if c.curve.is_some() { 0.0 } else { c.off * 0.035 * (c.v / 6.0).min(1.0) + c.lean };
    }

    pub fn step(&mut self, dt: f64, o: &StepOpts) {
        self.look(dt, o);
        self.decide(dt, o);
        self.apply(dt);
    }
    /// the first third of a step: who is where, and who is to be driven (`live`)
    pub fn look(&mut self, dt: f64, o: &StepOpts) {
        self.now += dt;
        self.see();
        self.live.clear();
        for (i, c) in self.cars.iter().enumerate() { if !c.out && !c.held && o.in_range.is_none_or(|f| f(c.x, c.y)) { self.live.push(i as u32) } }
    }
    /// the second: what each of them does (`acc`)
    pub fn decide(&mut self, dt: f64, o: &StepOpts) {
        self.acc.clear();
        for k in 0..self.live.len() {
            let i = self.live[k] as usize;
            self.change(i);
            let a = self.think(i, dt, o);
            self.acc.push(a);
        }
    }
    /// metres to whoever is ahead in its lane and how fast they go, and metres to its stop line and the light there
    pub fn ahead_of(&self, i: usize) -> [f64; 4] {
        let c = &self.cars[i];
        let lead = if c.curve.is_some() { None } else { self.leader(key(c.road, c.dir, c.lane), c.s, i) };
        let (gap, v) = lead.map_or((1e9, 0.0), |o| (o.s - self.cars[o.c].half - c.s - c.half, self.cars[o.c].v));
        let line = if c.curve.is_some() { None } else { c.next };
        let (line, light) = line.map_or((1e9, 0.0), |a| (self.net.arms[a].line - c.s - c.half, match self.net.light(a, self.clock.unwrap_or(self.now)) { Light::Green => 0.0, Light::Amber => 1.0, Light::Red => 2.0 }));
        [gap, v, line, light]
    }
    /// the last: they do it
    pub fn apply(&mut self, dt: f64) {
        for k in 0..self.live.len() {
            let (i, acc) = (self.live[k] as usize, self.acc[k]);
            let c = &mut self.cars[i];
            let a = c.a.min(acc).max(-B_MAX);
            let was = c.v;
            c.v = (c.v + a * dt).max(0.0);
            c.braking = a < -0.7 || c.v < 0.2;
            let go = ((was + c.v) / 2.0) * dt;
            c.off -= sign(c.off) * c.off.abs().min((c.v * 0.3).min(1.5) * dt);
            let c = &self.cars[i];
            let room = c.give.unwrap_or_else(|| self.room(i));
            let pull = (if c.give.is_none() { c.v * 0.3 } else { (c.v * 0.6).max(if c.waited > 3.0 { 0.35 } else { 0.0 }) }).min(1.7) * dt;
            let to = pull.min(room - c.dodge).max(-pull);
            let c = &mut self.cars[i];
            c.dodge += to;
            c.lean = if dt > 0.0 { to / dt / c.v.max(2.0) } else { 0.0 };
            if let Some(q) = c.curve {
                c.cs += go;
                if c.cs >= self.net.curves[q].len { self.leave(i) }
            } else {
                c.s += go;
                let (road, dir, lane, s) = (c.road, c.dir, c.lane, c.s);
                if let Some(a) = c.next {
                    let line = self.net.arms[a].line;
                    if s >= line {
                        if let Some(m) = c.mv {
                            let q = self.net.curve(a, lane, m);
                            let c = &mut self.cars[i];
                            c.curve = Some(q); c.cs = s - line; c.wait = 0.0; c.off = 0.0;
                        } else { self.plan(i) }
                    }
                } else {
                    let r = &self.net.roads[road];
                    let (len, two) = (r.length, r.two_way);
                    if s >= len - 7.0 {
                        if !two || len < 20.0 { c.out = true } else {
                            let q = self.net.uturn(road, dir, lane, len - 7.0);
                            let c = &mut self.cars[i];
                            c.curve = Some(q); c.cs = 0.0; c.off = 0.0;
                        }
                    }
                }
            }
            self.pose(i);
        }
    }
    fn leave(&mut self, i: usize) {
        let c = &mut self.cars[i];
        let over = c.cs - self.net.curves[c.curve.unwrap()].len;
        c.curve = None;
        if let (Some(_), Some(m)) = (c.next, c.mv) {
            let b = self.net.arms[m.arm];
            c.lane = self.net.lane_after(m, c.lane);
            c.road = b.road; c.dir = 1 - b.dir; c.s = b.out + over;
        } else { c.s = 7.0 + over; c.dir = 1 - c.dir; c.lane = 0 }
        c.wait = 0.0;
        self.plan(i);
    }
}

fn blink(m: Option<Move>) -> i32 { match m.map(|m| m.turn) { None | Some(Turn::S) => 0, Some(Turn::R) => 1, _ => -1 } }
/// the Intelligent Driver Model's braking for something `gap` metres ahead that moves at `v`
fn brake(c: &Car, gap: f64, v: f64, s0: f64, t: f64) -> f64 {
    let want = s0 + (c.v * t + (c.v * (c.v - v)) / (2.0 * (c.a * c.b).sqrt())).max(0.0);
    -c.a * pow(want / gap.max(0.1), 2.0)
}
