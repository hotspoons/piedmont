//! The streets as a driver knows them: `apps/game/src/game/traffic/network.ts`. Arms have one number each across the
//! whole network, where the TypeScript passes the object about. `walk` (people crossing) is not ported.
use crate::jsmath::{atan2, hypot};
use std::collections::HashMap;

/// a road's line, by the metre
#[derive(Clone, Debug, Default)]
pub struct Line { pts: Vec<[f64; 2]>, at: Vec<f64> }
impl Line {
    pub fn new(pts: Vec<[f64; 2]>) -> Self {
        let mut at = vec![0.0];
        for w in pts.windows(2) { at.push(at[at.len() - 1] + hypot(w[1][0] - w[0][0], w[1][1] - w[0][1])) }
        Line { pts, at }
    }
    pub fn len(&self) -> f64 { self.at[self.at.len() - 1] }
    pub fn is_empty(&self) -> bool { self.pts.len() < 2 }
    pub fn at(&self, s: f64) -> [f64; 2] { self.get(s).0 }
    /// the point `s` metres along, and the step from the corner before it to the one after
    fn get(&self, s: f64) -> ([f64; 2], [f64; 2]) {
        let i = self.at.partition_point(|&a| a <= s).clamp(1, self.pts.len() - 1);
        let (a, b) = (self.pts[i - 1], self.pts[i]);
        let d = [b[0] - a[0], b[1] - a[1]];
        let span = self.at[i] - self.at[i - 1];
        let t = (s - self.at[i - 1]) / if span == 0.0 { 1.0 } else { span };
        ([a[0] + d[0] * t, a[1] + d[1] * t], d)
    }
}

#[derive(Clone, Debug)]
pub struct Road { pub id: String, pub line: Line, pub length: f64, pub lanes: f64, pub two_way: bool, pub limit: f64, pub half: Option<f64> }
impl Road {
    pub fn lanes_each(&self) -> i32 {
        let n = if self.lanes.is_finite() && self.lanes > 0.0 { self.lanes } else { 2.0 };
        (if self.two_way { (n / 2.0).floor() } else { crate::jsmath::round(n) }).max(1.0) as i32
    }
    /// metres right of the line
    pub fn across(&self, lane: i32, width: f64) -> f64 {
        let (n, lane) = (f64::from(self.lanes_each()), f64::from(lane));
        if !self.two_way { return (lane + 0.5 - n / 2.0) * width }
        (lane + 0.5 + if self.lanes >= 3.0 && self.lanes % 2.0 == 1.0 { 0.5 } else { 0.0 }) * width
    }
}

#[derive(Clone, Debug)]
pub struct Approach { pub road: String, pub s: f64, pub sgn: f64, pub stop: bool, pub superior: bool, pub at: [f64; 2] }
#[derive(Clone, Debug)]
pub struct Phase { pub arms: Vec<usize>, pub green: f64, pub amber: f64, pub all_red: f64 }
#[derive(Clone, Debug)]
pub struct Junction { pub x: f64, pub y: f64, pub control: String, pub offset: Option<f64>, pub approaches: Vec<Approach>, pub phases: Vec<Phase> }

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Turn { S, L, R, U }
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Light { Green, Amber, Red }
#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Move { pub arm: usize, pub turn: Turn }
#[derive(Clone, Copy, Debug)]
pub struct Arm { pub node: usize, pub i: usize, pub road: usize, pub dir: usize, pub line: f64, pub out: f64, pub stop: bool, pub superior: bool }
#[derive(Clone, Debug)]
pub struct Node { pub x: f64, pub y: f64, pub signals: bool, pub all_way: bool, pub arms: Vec<usize>, pub phases: Vec<Phase>, pub cycle: f64, pub offset: f64 }

const N: usize = 14;
const CLEAR: f64 = 2.7;
#[derive(Clone, Debug)]
pub struct Curve { pub pts: [[f32; 2]; N + 1], pub at: [f32; N + 1], pub len: f64, pub radius: f64, pub turn: Turn }
#[derive(Clone, Copy, Default, Debug)]
pub struct Ray { pub x: f64, pub y: f64, pub dx: f64, pub dy: f64 }

/// small whole-number keys need no stronger hash, and this is asked thousands of times a step
#[derive(Default, Clone, Copy)]
pub struct Quick(u64);
impl std::hash::Hasher for Quick {
    fn finish(&self) -> u64 { self.0 }
    fn write(&mut self, b: &[u8]) { for &b in b { self.write_u64(u64::from(b)) } }
    fn write_u64(&mut self, v: u64) { self.0 = (self.0.rotate_left(5) ^ v).wrapping_mul(0x517c_c1b7_2722_0a95) }
}
type Map<V> = HashMap<u64, V, std::hash::BuildHasherDefault<Quick>>;

pub struct Network {
    pub roads: Vec<Road>, pub nodes: Vec<Node>, pub arms: Vec<Arm>, pub width: f64,
    /// what a car comes to, by `road * 2 + dir`, nearest first
    pub ahead: Vec<Vec<usize>>,
    pub curves: Vec<Curve>,
    moves: Vec<Vec<Move>>, curve_of: Map<usize>, cross: Map<f64>,
}

impl Network {
    pub fn new(roads: Vec<Road>, junctions: &[Junction], width: f64) -> Self {
        let mut net = Network { nodes: vec![], arms: vec![], ahead: vec![vec![]; roads.len() * 2], curves: vec![], moves: vec![], curve_of: Map::default(), cross: Map::default(), roads, width };
        // (a junction names its streets: of two by one name it would get the wrong one, and cars would jump there. The first is the street)
        let mut by_id: HashMap<String, usize> = HashMap::with_capacity(net.roads.len());
        for (i, r) in net.roads.iter().enumerate() {
            let first = *by_id.entry(r.id.clone()).or_insert(i);
            debug_assert!(first == i, "two streets of the traffic are called {}: {:.1} m and {:.1} m long", r.id, net.roads[first].length, r.length);
        }
        for j in junctions {
            let mut node = Node { x: j.x, y: j.y, signals: j.control == "signals" && !j.phases.is_empty(), all_way: j.control == "all_way_stop", arms: vec![], phases: j.phases.clone(), cycle: 0.0, offset: 0.0 };
            for p in &node.phases { node.cycle += p.green + p.amber + p.all_red }
            node.offset = j.offset.unwrap_or(if node.cycle != 0.0 { ((j.x * 0.37 + j.y * 0.61).abs() % 1000.0) / 1000.0 * node.cycle } else { 0.0 });
            for (i, a) in j.approaches.iter().enumerate() {
                let Some(&road) = by_id.get(&a.road) else { continue };
                let r = &net.roads[road];
                let (c, _) = r.line.get(a.s.clamp(0.0, r.length));
                // (a street that was bent to meet another may be some metres shorter than when the junction was measured along it)
                let s = if a.s > r.length + 1.0 { r.length } else { a.s };
                net.arm(&mut node, i, road, s, usize::from(a.sgn <= 0.0), hypot(a.at[0] - c[0], a.at[1] - c[1]).clamp(3.0, 26.0), a.stop, a.superior);
            }
            if node.arms.len() > 1 { net.keep(node) }
        }
        net.join_ends();
        net.widen();
        let Network { ahead, arms, .. } = &mut net;
        for l in ahead { l.sort_by(|&a, &b| arms[a].line.partial_cmp(&arms[b].line).unwrap()) }
        net.moves = (0..net.arms.len()).map(|a| if net.arms[a].node < net.nodes.len() { net.find_moves(a) } else { vec![] }).collect();
        net
    }

    #[allow(clippy::too_many_arguments)]
    fn arm(&mut self, node: &mut Node, i: usize, road: usize, s: f64, dir: usize, back: f64, stop: bool, superior: bool) {
        let r = &self.roads[road];
        let t = if dir == 1 { r.length - s } else { s };
        let (line, out) = (t - back, r.length - t + back);
        let (arrives, leaves) = ((r.two_way || dir == 0) && line > 2.0, (r.two_way || dir == 1) && out < r.length - 4.0);
        if arrives || leaves {
            node.arms.push(self.arms.len());
            self.arms.push(Arm { node: self.nodes.len(), i, road, dir, line: if arrives { line } else { f64::NAN }, out: if leaves { out } else { f64::NAN }, stop, superior });
        }
    }
    fn keep(&mut self, node: Node) {
        for &a in &node.arms { let a_ = self.arms[a]; if !a_.line.is_nan() { self.ahead[a_.road * 2 + a_.dir].push(a) } }
        self.nodes.push(node);
    }
    fn join_ends(&mut self) {
        let mut ends = vec![];
        for (road, r) in self.roads.iter().enumerate() { for dir in 0..2 {
            let (p, _) = r.line.get(if dir == 1 { 0.0 } else { r.length });
            if self.nodes.iter().any(|n| hypot(n.x - p[0], n.y - p[1]) < 30.0 && n.arms.iter().any(|&a| self.arms[a].road == road && self.arms[a].dir == dir)) { continue }
            ends.push((road, dir, p));
        } }
        let mut done = vec![false; ends.len()];
        for k in 0..ends.len() {
            if done[k] { continue }
            let e = ends[k];
            let near: Vec<usize> = (0..ends.len()).filter(|&m| !done[m] && hypot(ends[m].2[0] - e.2[0], ends[m].2[1] - e.2[1]) < 6.0).collect();
            if near.len() < 2 { continue }
            let mut node = Node { x: e.2[0], y: e.2[1], signals: false, all_way: false, arms: vec![], phases: vec![], cycle: 0.0, offset: 0.0 };
            for (i, &m) in near.iter().enumerate() {
                done[m] = true;
                let (road, dir, _) = ends[m];
                let s = if dir == 1 { 0.0 } else { self.roads[road].length };
                self.arm(&mut node, i, road, s, dir, 3.0, false, true);
            }
            if node.arms.len() > 1 { self.keep(node) }
        }
    }
    fn widen(&mut self) {
        let (need, most) = (5.5f64, 9.0f64);
        for n in 0..self.nodes.len() { for k in 0..self.nodes[n].arms.len() {
            let a = self.nodes[n].arms[k];
            let line = self.arms[a].line;
            if line.is_nan() { continue }
            for m in self.find_moves(a) {
                if m.turn == Turn::S { continue }
                let lane = self.lane_for(a, m).max(0);
                let to = self.lane_after(m, lane);
                let (from, b) = (self.arms[a], self.arms[m.arm]);
                let p = self.point(from.road, from.dir, line, self.roads[from.road].across(lane, self.width));
                let q = self.point(b.road, 1 - b.dir, b.out, self.roads[b.road].across(to, self.width));
                let (tp, tq) = meet(p, q);
                if tp < need { let l = &mut self.arms[a].line; *l = l.min(line - most.min(need - tp)).max(2.1) }
                if tq < need { self.arms[m.arm].out = b.out.max(self.roads[b.road].length - 5.0).min(b.out + most.min(need - tq)) }
            }
        } }
    }

    /// a point on a road by travel metres, `across` metres right of its line, and the way it runs there
    pub fn point(&self, road: usize, dir: usize, t: f64, across: f64) -> Ray {
        let r = &self.roads[road];
        let (p, d) = r.line.get((if dir == 1 { r.length - t } else { t }).clamp(0.0, r.length));
        let l = hypot(d[0], d[1]);
        let k = if dir == 1 { -1.0 } else { 1.0 } / if l == 0.0 { 1.0 } else { l };
        let (dx, dy) = (d[0] * k, d[1] * k);
        Ray { x: p[0] + dy * across, y: p[1] - dx * across, dx, dy }
    }
    /// everywhere a car that came in by an arm may go
    pub fn moves(&self, a: usize) -> &[Move] { &self.moves[a] }
    fn find_moves(&self, a: usize) -> Vec<Move> {
        let from = self.arms[a];
        let p = self.point(from.road, from.dir, from.line, 0.0);
        self.nodes[from.node].arms.iter().filter_map(|&b| {
            let to = self.arms[b];
            if b == a || to.out.is_nan() { return None }
            let q = self.point(to.road, 1 - to.dir, to.out, 0.0);
            let turn = atan2(p.dx * q.dy - p.dy * q.dx, p.dx * q.dx + p.dy * q.dy) * 57.2958;
            if turn.abs() > 150.0 { return None }
            Some(Move { arm: b, turn: if turn.abs() < 38.0 { Turn::S } else if turn > 0.0 { Turn::L } else { Turn::R } })
        }).collect()
    }
    /// the lane a move is made from, or -1 for any
    pub fn lane_for(&self, a: usize, m: Move) -> i32 { match m.turn { Turn::R => self.roads[self.arms[a].road].lanes_each() - 1, Turn::L => 0, _ => -1 } }
    /// and the lane it ends in
    pub fn lane_after(&self, m: Move, lane: i32) -> i32 {
        let n = self.roads[self.arms[m.arm].road].lanes_each();
        match m.turn { Turn::R => n - 1, Turn::L => 0, _ => lane.min(n - 1) }
    }

    pub fn curve(&mut self, a: usize, lane: i32, m: Move) -> usize {
        let to = self.lane_after(m, lane);
        let key = (a as u64) << 32 | (m.arm as u64) << 8 | (lane as u64) << 4 | to as u64;
        if let Some(&c) = self.curve_of.get(&key) { return c }
        let (from, b) = (self.arms[a], self.arms[m.arm]);
        let p = self.point(from.road, from.dir, from.line, self.roads[from.road].across(lane, self.width));
        let q = self.point(b.road, 1 - b.dir, b.out, self.roads[b.road].across(to, self.width));
        self.bend(key, p, q, m.turn)
    }
    /// round the end of a road and back down the other side
    pub fn uturn(&mut self, road: usize, dir: usize, lane: i32, t: f64) -> usize {
        let key = 1 << 63 | (road as u64) << 8 | (dir as u64) << 4 | lane as u64;
        if let Some(&c) = self.curve_of.get(&key) { return c }
        let r = &self.roads[road];
        let p = self.point(road, dir, t, r.across(lane, self.width));
        let q = self.point(road, 1 - dir, r.length - t, r.across(0, self.width));
        self.bend(key, p, q, Turn::U)
    }
    fn bend(&mut self, key: u64, p: Ray, q: Ray, turn: Turn) -> usize {
        let gap = hypot(q.x - p.x, q.y - p.y);
        let k = if turn == Turn::U { (gap * 1.3).max(5.0) } else { gap * if turn == Turn::S { 0.36 } else { 0.46 } };
        let (tp, tq) = if matches!(turn, Turn::L | Turn::R) { meet(p, q) } else { (0.0, 0.0) };
        let round = tp > 1.0 && tq > 1.0 && tp < gap * 2.0 && tq < gap * 2.0;
        let (kp, kq) = if round { (tp * 0.56, tq * 0.56) } else { (k, k) };
        let (mut pts, mut at) = ([[0f32; 2]; N + 1], [0f32; N + 1]);
        let f = f64::from;
        for i in 0..=N {
            let t = i as f64 / N as f64;
            let u = 1.0 - t;
            let (a, b, c, d) = (u * u * u, 3.0 * u * u * t, 3.0 * u * t * t, t * t * t);
            pts[i] = [(a * p.x + b * (p.x + p.dx * kp) + c * (q.x - q.dx * kq) + d * q.x) as f32, (a * p.y + b * (p.y + p.dy * kp) + c * (q.y - q.dy * kq) + d * q.y) as f32];
            if i > 0 { at[i] = (f(at[i - 1]) + hypot(f(pts[i][0]) - f(pts[i - 1][0]), f(pts[i][1]) - f(pts[i - 1][1]))) as f32 }
        }
        let mut radius = f64::INFINITY;
        for i in 1..N {
            let (ax, ay) = (f(pts[i][0]) - f(pts[i - 1][0]), f(pts[i][1]) - f(pts[i - 1][1]));
            let (bx, by) = (f(pts[i + 1][0]) - f(pts[i][0]), f(pts[i + 1][1]) - f(pts[i][1]));
            let w = atan2(ax * by - ay * bx, ax * bx + ay * by).abs();
            if w > 1e-4 { radius = radius.min((f(at[i + 1]) - f(at[i - 1])) / 2.0 / w) }
        }
        self.curves.push(Curve { pts, at, len: f(at[N]).max(0.5), radius, turn });
        self.curve_of.insert(key, self.curves.len() - 1);
        self.curves.len() - 1
    }

    /// a point on a curve and the way it runs there
    pub fn along(&self, c: usize, s: f64) -> Ray {
        let c = &self.curves[c];
        let f = f64::from;
        let mut i = 1;
        while i < N && f(c.at[i]) < s { i += 1 }
        let span = f(c.at[i]) - f(c.at[i - 1]);
        let t = (s - f(c.at[i - 1])) / if span == 0.0 { 1.0 } else { span };
        let step = |i: usize| (f(c.pts[i][0]) - f(c.pts[i - 1][0]), f(c.pts[i][1]) - f(c.pts[i - 1][1]));
        let (dx, dy) = step(i);
        // the heading is blended over the joints, or a car turns in jerks
        let (ex, ey) = step(if t > 0.5 { i + 1 } else { i - 1 }.clamp(1, N));
        let w = (t.clamp(0.0, 1.0) - 0.5).abs();
        let (hx, hy) = (dx * (1.0 - w) + ex * w, dy * (1.0 - w) + ey * w);
        let l = hypot(hx, hy);
        let l = if l == 0.0 { 1.0 } else { l };
        Ray { x: f(c.pts[i - 1][0]) + dx * t, y: f(c.pts[i - 1][1]) + dy * t, dx: hx / l, dy: hy / l }
    }

    /// how far along `a` a car must be to have left everything `b` needs; 0 where they never meet
    pub fn crossing(&mut self, a: usize, b: usize) -> f64 {
        let key = (a as u64) << 32 | b as u64;
        if let Some(&v) = self.cross.get(&key) { return v }
        let (p, q) = (&self.curves[a], &self.curves[b]);
        let near = |i: usize| q.pts.iter().any(|t| hypot(f64::from(p.pts[i][0]) - f64::from(t[0]), f64::from(p.pts[i][1]) - f64::from(t[1])) < CLEAR);
        let v = (0..=N).rev().find(|&i| near(i)).map_or(0.0, |i| f64::from(p.at[i]).max(0.1));
        self.cross.insert(key, v);
        v
    }

    /// what an arm of a junction with signals is shown at world second `now`
    pub fn light(&self, a: usize, now: f64) -> Light {
        let arm = &self.arms[a];
        let n = &self.nodes[arm.node];
        if !n.signals || n.cycle == 0.0 { return Light::Green }
        let mut t = ((now + n.offset) % n.cycle + n.cycle) % n.cycle;
        for p in &n.phases {
            let mine = p.arms.contains(&arm.i);
            if t < p.green { return if mine { Light::Green } else { Light::Red } }
            if t < p.green + p.amber { return if mine { Light::Amber } else { Light::Red } }
            t -= p.green + p.amber + p.all_red;
            if t < 0.0 { return Light::Red }
        }
        Light::Red
    }

    /// The network as text, a thing a line, which is how it comes over the border from JavaScript:
    /// `W width`, `R id lanes twoWay limit half|- x y x y ...`, `J x y control offset|-`,
    /// `A road s sgn stop superior x y` and `P green amber red arm,arm` (both of the last J)
    pub fn read(text: &str) -> Result<Self, String> {
        let (mut roads, mut junctions, mut width) = (vec![], Vec::<Junction>::new(), 3.6);
        for (k, l) in text.lines().enumerate() {
            let bad = || format!("line {}: {}", k + 1, &l[..l.len().min(80)]);
            let f: Vec<&str> = l.split(' ').collect();
            let num = |i: usize| f.get(i).and_then(|v| v.parse::<f64>().ok()).ok_or_else(bad);
            let maybe = |i: usize| if f.get(i) == Some(&"-") { Ok(None) } else { num(i).map(Some) };
            match f[0] {
                "" => {}
                "W" => width = num(1)?,
                "R" => {
                    let xy = (6..f.len()).map(num).collect::<Result<Vec<_>, _>>()?;
                    let line = Line::new(xy.chunks_exact(2).map(|p| [p[0], p[1]]).collect());
                    if line.is_empty() { return Err(bad()) }
                    roads.push(Road { id: f[1].into(), length: line.len(), line, lanes: num(2)?, two_way: num(3)? != 0.0, limit: num(4)?, half: maybe(5)? });
                }
                "J" => junctions.push(Junction { x: num(1)?, y: num(2)?, control: f.get(3).ok_or_else(bad)?.to_string(), offset: maybe(4)?, approaches: vec![], phases: vec![] }),
                "A" => junctions.last_mut().ok_or_else(bad)?.approaches.push(Approach { road: f[1].into(), s: num(2)?, sgn: num(3)?, stop: num(4)? != 0.0, superior: num(5)? != 0.0, at: [num(6)?, num(7)?] }),
                "P" => junctions.last_mut().ok_or_else(bad)?.phases.push(Phase { green: num(1)?, amber: num(2)?, all_red: num(3)?, arms: f.get(4).unwrap_or(&"").split(',').filter_map(|v| v.parse().ok()).collect() }),
                _ => return Err(bad()),
            }
        }
        Ok(Network::new(roads, &junctions, width))
    }
}

/// where the way ahead of `p` meets the way back from `q`: metres on from p, metres back from q
fn meet(p: Ray, q: Ray) -> (f64, f64) {
    let det = p.dx * q.dy - p.dy * q.dx;
    let (x, y) = (q.x - p.x, q.y - p.y);
    if det.abs() < 0.2 { (f64::INFINITY, f64::INFINITY) } else { ((x * q.dy - y * q.dx) / det, -(x * p.dy - y * p.dx) / det) }
}

#[cfg(test)]
mod tests {
    use super::Network;
    const TWICE: &str = "W 3.6\nR a 2 1 11 3.6 0 0 200 0\nR b 2 1 11 3.6 100 0 100 200\nR a 2 1 11 3.6 200 0 200.1 0\nJ 100 0 none -\nA a 100 1 0 1 94 0\nA a 100 -1 0 1 106 0\nA b 0 -1 1 0 100 6\n";
    #[test]
    #[cfg(debug_assertions)]
    #[should_panic(expected = "two streets of the traffic are called a")]
    fn two_streets_by_one_name_are_told_of() { let _ = Network::read(TWICE); }
    #[test]
    #[cfg(not(debug_assertions))]
    fn of_two_streets_by_one_name_the_first_has_the_junctions() { assert!(Network::read(TWICE).unwrap().arms.iter().all(|a| a.road != 2)) }
}
