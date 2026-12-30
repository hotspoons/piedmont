//! The way there by road. The bake writes every road of a map as one graph (`roadgraph.bin`, docs/dev/roadgraph.md), so a
//! way is found from one end of the map to the other without any of its tiles. It is looked for away from the game, a
//! little at a time where there is only one thread, and it follows the drive: what is behind the player goes, and who
//! leaves it gets another one from where they are.
use crate::files::breath;
pub mod rule;
use std::{cmp::Reverse, collections::{BinaryHeap, HashMap}, f64::consts::{FRAC_PI_2, PI}, sync::Arc};

/// metres east, north and up
type P = [f64; 3];
/// m: the side of the squares by which a road is found
const SIDE: f64 = 250.0;
/// m: no road is looked for further off than that
const REACH: f64 = 700.0;
const BRIDGE_OR_NOT_DRAWN: u8 = 32;
const CIRCLE: u8 = 4;
const PRIVATE: u8 = 16;
/// s: what a turn costs, and turning back at the end of a street
const RIGHT: f64 = 4.0;
const LEFT: f64 = 7.0;
const BACK: f64 = 25.0;
/// s: setting off against the way one looks; and once under way, when going on is nearly always the better answer
const BEHIND: f64 = 14.0;
const BEHIND_AGAIN: f64 = 45.0;

/// every road of a map. An edge is driven as `2 * edge` from its first node to its last, and as `2 * edge + 1` the other way.
pub struct Graph {
    node: Vec<P>, piece: Vec<u32>, main: Vec<u8>,
    from: Vec<u32>, to: Vec<u32>, length: Vec<f32>, oneway: Vec<u8>, class: Vec<u8>, kmh: Vec<u8>, flags: Vec<u8>, name: Vec<u32>, number: Vec<u32>, at: Vec<u32>, points: Vec<P>,
    text: Vec<u8>, text_at: Vec<u32>, kind: Vec<u32>, link: Vec<bool>, banned: std::collections::HashSet<(u32, u32)>,
    /// the ways out of each node, one after the other, and where each node's begin
    out: Vec<u32>, out_at: Vec<u32>, near: HashMap<(i32, i32), Vec<u32>>, fastest: f64,
}
/// `at`: metres from the start
#[derive(Clone, Debug, PartialEq)]
pub struct Turn { pub at: f64, pub left: bool, pub road: String }
/// `s`: metres along at each point; `short`: metres from its end straight to where somebody asked to go
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Route { pub line: Vec<P>, pub s: Vec<f64>, pub turns: Vec<Turn>, pub short: f64, /** s it should take */ pub time: f64 }
/// What is asked for. `yaw`: counter-clockwise from east; `again`: under way already
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Ask { pub from: P, pub yaw: f64, pub to: [f64; 2], pub again: bool }
/// a place on an edge: metres along it as it is drawn here, and how far off it is
#[derive(Clone, Copy, Debug)]
struct On { edge: u32, s: f64, off: f64, way: [f64; 2] }

struct Tables<'a> { b: &'a [u8], of: HashMap<&'a str, (u32, usize, usize)> }
impl<'a> Tables<'a> {
    fn read(b: &'a [u8]) -> Result<Tables<'a>, String> {
        let n = |i: usize| b.get(i..i + 4).map(|v| u32::from_le_bytes(v.try_into().unwrap())).ok_or("the roads' file is too short");
        if b.get(..4) != Some(b"PMRG") || n(4)? != 1 { return Err("the roads' file is of another kind".into()) }
        let mut of = HashMap::new();
        for i in 0..n(8)? as usize {
            let at = 16 + i * 28;
            let name = b.get(at..at + 16).and_then(|v| std::str::from_utf8(v).ok()).ok_or("the roads' file has a table without a name")?.trim_end_matches('\0');
            let (kind, from, many) = (n(at + 16)?, n(at + 20)? as usize, n(at + 24)? as usize);
            let wide = if kind <= 2 { 1 } else { 4 };
            if many.checked_mul(wide).and_then(|l| l.checked_add(from)).is_none_or(|e| e > b.len()) { return Err(format!("the roads' file ends within {name}")) }
            of.insert(name, (kind, from, many));
        }
        Ok(Tables { b, of })
    }
    fn get<T>(&self, name: &str, kinds: &[u32], f: impl Fn([u8; 4]) -> T) -> Result<Vec<T>, String> {
        let (_, from, n) = *self.of.get(name).filter(|t| kinds.contains(&t.0)).ok_or_else(|| format!("the roads' file has no {name}"))?;
        Ok(if kinds[0] <= 2 { self.b[from..from + n].iter().map(|v| f([*v, 0, 0, 0])).collect() } else { self.b[from..from + 4 * n].chunks_exact(4).map(|v| f(v.try_into().unwrap())).collect() })
    }
    fn small(&self, name: &str) -> Result<Vec<u8>, String> { self.get(name, &[1], |v| v[0]) }
    fn whole(&self, name: &str) -> Result<Vec<u32>, String> { self.get(name, &[3], u32::from_le_bytes) }
    fn places(&self, what: &str) -> Result<Vec<P>, String> {
        let [x, y, z] = ["x", "y", "z"].map(|a| self.get(&format!("{what}_{a}"), &[4], |v| f64::from(i32::from_le_bytes(v)) / 10.0));
        let (x, y, z) = (x?, y?, z?);
        if x.len() != y.len() || x.len() != z.len() { return Err(format!("the roads' file has uneven {what}s")) }
        Ok((0..x.len()).map(|i| [x[i], y[i], z[i]]).collect())
    }
}

fn apart(a: &P, b: &P) -> f64 { (a[0] - b[0]).hypot(a[1] - b[1]) }
/// the short way round, more than nothing to the left
fn wrap(a: f64) -> f64 { (a + PI).rem_euclid(2.0 * PI) - PI }

impl Graph {
    pub async fn read(b: &[u8]) -> Result<Graph, String> {
        let t = Tables::read(b)?;
        let node = t.places("node")?;
        breath().await;
        let points = t.places("point")?;
        breath().await;
        let mut g = Graph {
            piece: t.whole("node_piece")?, main: t.small("node_main")?, from: t.whole("edge_from")?, to: t.whole("edge_to")?, length: t.get("edge_len", &[5], f32::from_le_bytes)?, oneway: t.small("edge_oneway")?, class: t.small("edge_class")?, kmh: t.small("edge_kmh")?, flags: t.small("edge_flags")?,
            name: t.whole("edge_name")?, number: t.whole("edge_ref")?, at: t.whole("edge_pts")?, text: t.small("text")?, text_at: t.whole("text_at")?, kind: t.whole("class_name")?, link: vec![], banned: t.whole("turn_from")?.into_iter().zip(t.whole("turn_to")?).collect(), node, points, out: vec![], out_at: vec![], near: HashMap::new(), fastest: 1.0,
        };
        let (n, e) = (g.node.len(), g.from.len());
        let even = [g.to.len(), g.length.len(), g.oneway.len(), g.class.len(), g.kmh.len(), g.flags.len(), g.name.len(), g.number.len()].iter().all(|l| *l == e) && g.at.len() == e + 1 && g.piece.len() == n && g.main.len() == n;
        if !even || g.from.iter().chain(&g.to).any(|k| *k as usize >= n) || g.at.windows(2).any(|w| w[0] > w[1]) || g.at[e] as usize > g.points.len() { return Err("the roads' file does not hold together".into()) }
        g.link = g.kind.iter().map(|c| g.say(*c).ends_with("_link")).collect();
        g.fastest = f64::from(g.kmh.iter().copied().max().unwrap_or(0).max(30)) / 3.6;
        breath().await;
        let goes = |e: usize| [(g.from[e], 2 * e as u32, g.oneway[e] != 2), (g.to[e], 2 * e as u32 + 1, g.oneway[e] != 1)];
        let mut at = vec![0u32; n + 1];
        for i in 0..e { for (k, _, on) in goes(i) { if on { at[k as usize + 1] += 1 } } }
        for i in 0..n { at[i + 1] += at[i] }
        let (mut next, mut out) = (at.clone(), vec![0u32; at[n] as usize]);
        for i in 0..e { for (k, d, on) in goes(i) { if on { out[next[k as usize] as usize] = d; next[k as usize] += 1 } } }
        (g.out, g.out_at) = (out, at);
        breath().await;
        for i in 0..e as u32 {
            let l = g.line(i);
            for w in l.windows(2) {
                let k = |f: fn(f64, f64) -> f64, a: usize| (f(w[0][a], w[1][a]) / SIDE).floor() as i32;
                for x in k(f64::min, 0)..=k(f64::max, 0) { for y in k(f64::min, 1)..=k(f64::max, 1) { let v = g.near.entry((x, y)).or_default(); if v.last() != Some(&i) { v.push(i) } } }
            }
            if i % 128 == 127 { breath().await }
        }
        Ok(g)
    }
    pub fn size(&self) -> (usize, usize) { (self.node.len(), self.from.len()) }
    fn say(&self, i: u32) -> &str { let i = i as usize; self.text_at.get(i..i + 2).and_then(|w| self.text.get(w[0] as usize..w[1] as usize)).and_then(|t| std::str::from_utf8(t).ok()).unwrap_or("") }
    /// what a street is called, or its number
    pub fn street(&self, edge: u32) -> &str { let n = self.say(self.name[edge as usize]); if n.is_empty() { self.say(self.number[edge as usize]) } else { n } }
    /// Every stretch of road that has a name or a number: what it is called, of which class it is, and a place half way along it.
    pub fn named(&self) -> impl Iterator<Item = (&str, &str, [f64; 2])> {
        (0..self.from.len() as u32).filter_map(|e| {
            let name = self.street(e);
            if name.is_empty() { return None }
            let l = self.line(e);
            let p = l[l.len() / 2];
            Some((name, self.kind.get(self.class[e as usize] as usize).map_or("", |k| self.say(*k)), [p[0], p[1]]))
        })
    }
    /// an edge from its first node to its last
    fn line(&self, e: u32) -> Vec<P> {
        let e = e as usize;
        let mut v = vec![self.node[self.from[e] as usize]];
        v.extend_from_slice(&self.points[self.at[e] as usize..self.at[e + 1] as usize]);
        v.push(self.node[self.to[e] as usize]);
        v
    }
    fn driven(&self, d: u32) -> Vec<P> { let mut l = self.line(d / 2); if d % 2 == 1 { l.reverse() } l }
    /// where an edge that is driven leads to
    fn end(&self, d: u32) -> u32 { if d.is_multiple_of(2) { self.to[d as usize / 2] } else { self.from[d as usize / 2] } }
    fn open(&self, d: u32) -> bool { self.oneway[d as usize / 2] != if d.is_multiple_of(2) { 2 } else { 1 } }
    fn speed(&self, e: u32) -> f64 { let e = e as usize; f64::from(self.kmh[e].max(10)) / 3.6 * if self.flags[e] & PRIVATE != 0 { 0.3 } else { 1.0 } }
    /// The nearest road. `from`: how high it is, and the way one looks: of two about as near, the one that runs that way and is not a bridge overhead.
    fn nearest(&self, at: [f64; 2], from: Option<(f64, f64)>, only: &dyn Fn(u32) -> bool) -> Option<On> {
        let (mut best, mut score) = (None, REACH);
        let c = at.map(|v| (v / SIDE).floor() as i32);
        for r in 0..=(REACH / SIDE).ceil() as i32 + 1 {
            // (nothing in this ring or past it can be nearer)
            if f64::from(r - 1) * SIDE > score { break }
            for x in c[0] - r..=c[0] + r { for y in c[1] - r..=c[1] + r {
                if (x - c[0]).abs() != r && (y - c[1]).abs() != r { continue }
                for e in self.near.get(&(x, y)).into_iter().flatten().filter(|e| only(**e)) {
                    let (l, mut s) = (self.line(*e), 0.0);
                    for w in l.windows(2) {
                        let d = [w[1][0] - w[0][0], w[1][1] - w[0][1]];
                        let long = d[0].hypot(d[1]).max(1e-9);
                        let t = (((at[0] - w[0][0]) * d[0] + (at[1] - w[0][1]) * d[1]) / (long * long)).clamp(0.0, 1.0);
                        let off = (w[0][0] + d[0] * t - at[0]).hypot(w[0][1] + d[1] * t - at[1]);
                        let more = from.map_or(0.0, |(up, yaw)| {
                            let c = (d[0] * yaw.cos() + d[1] * yaw.sin()) / long;
                            let c = match self.oneway[*e as usize] { 0 => c.abs(), 1 => c, _ => -c };
                            12.0 * (1.0 - c) + (((w[0][2] + (w[1][2] - w[0][2]) * t - up).abs() - 3.5).max(0.0) * 2.0).min(30.0)
                        });
                        if off + more < score { score = off + more; best = Some(On { edge: *e, s: s + long * t, off, way: d.map(|v| v / long) }) }
                        s += long;
                    }
                }
            } }
        }
        best
    }
    /// the way one goes at an end of a driven edge, over its first or last dozen metres
    fn way(&self, d: u32, last: bool) -> f64 {
        let mut l = self.driven(d);
        if last { l.reverse() }
        let o = l[0];
        let p = l.iter().find(|p| apart(p, &o) > 12.0).unwrap_or(&l[l.len() - 1]);
        let (x, y) = if last { (o[0] - p[0], o[1] - p[1]) } else { (p[0] - o[0], p[1] - o[1]) };
        y.atan2(x)
    }
    fn ways_out(&self, n: u32) -> &[u32] { &self.out[self.out_at[n as usize] as usize..self.out_at[n as usize + 1] as usize] }
    /// From where somebody is to where they want to be, by time. None: no roads go there.
    pub async fn find(&self, a: Ask) -> Option<Route> {
        // The main part of the graph, all of which can be reached from all of it; a small piece only when both ends are in the same.
        let looks = Some((a.from[2], a.yaw));
        let ends = |e: u32| [2 * e, 2 * e + 1].into_iter().filter(|d| self.open(*d));
        let leaves = |e: u32| ends(e).any(|d| self.main[self.end(d) as usize] & 2 != 0);
        let comes = |e: u32| ends(e).any(|d| self.main[self.end(d ^ 1) as usize] & 1 != 0);
        let near = (self.nearest([a.from[0], a.from[1]], looks, &|_| true)?, self.nearest(a.to, None, &|_| true)?);
        let piece = |o: &On| self.piece[self.from[o.edge as usize] as usize];
        let mut tries = vec![];
        if let (Some(x), Some(y)) = (self.nearest([a.from[0], a.from[1]], looks, &leaves), self.nearest(a.to, None, &comes)) { tries.push((x, y)) }
        if !(leaves(near.0.edge) && comes(near.1.edge)) && piece(&near.0) == piece(&near.1) { tries.insert(0, near) }
        let mut best: Option<Route> = None;
        for (x, y) in tries { if let Some(r) = self.search(x, y, &a).await { if best.as_ref().is_none_or(|b| r.short < b.short - 200.0) { best = Some(r) } } }
        best
    }
    async fn search(&self, a: On, b: On, ask: &Ask) -> Option<Route> {
        const NONE: u32 = u32::MAX;
        // the edge one stands on, driven the one way and the other
        const FIRST: u32 = u32::MAX - 2;
        const END: u32 = u32::MAX - 3;
        let many = self.from.len() * 2;
        let (mut cost, mut by, mut done) = (vec![f64::INFINITY; many], vec![NONE; many], vec![false; many]);
        let mut open: BinaryHeap<(Reverse<u64>, u32)> = BinaryHeap::new();
        let guess = |n: u32| { let p = self.node[n as usize]; (p[0] - ask.to[0]).hypot(p[1] - ask.to[1]) / self.fastest };
        let along = |d: u32, s: f64| if d.is_multiple_of(2) { s } else { f64::from(self.length[d as usize / 2]) - s };
        let (mut end, mut end_by) = (f64::INFINITY, NONE);
        // what comes after an edge, driven to its end at that cost
        let next = |d: u32, from: u32, c: f64, cost: &mut Vec<f64>, by: &mut Vec<u32>, done: &[bool], open: &mut BinaryHeap<(Reverse<u64>, u32)>| {
            let (n, all) = (self.end(d), self.ways_out(self.end(d)));
            let forks = all.iter().filter(|o| **o != d ^ 1).count();
            let came = self.way(d, true);
            for o in all {
                if done[*o as usize] || self.banned.contains(&(d / 2, o / 2)) { continue }
                let more = if *o == d ^ 1 { if forks > 0 { continue } BACK } else if forks < 2 { 0.0 } else { let t = wrap(self.way(*o, false) - came); if t.abs() < 0.6 { 0.5 } else if t.abs() > 2.8 { BACK } else if t > 0.0 { LEFT } else { RIGHT } };
                if c + more < cost[*o as usize] { (cost[*o as usize], by[*o as usize]) = (c + more, from); open.push((Reverse((c + more + guess(n)).to_bits()), *o)) }
            }
        };
        let facing = a.way[0] * ask.yaw.cos() + a.way[1] * ask.yaw.sin();
        for k in 0..2 {
            let d = 2 * a.edge + k;
            if !self.open(d) { continue }
            let behind = if facing * if k == 0 { 1.0 } else { -1.0 } < -0.2 { if ask.again { BEHIND_AGAIN } else { BEHIND } } else { 0.0 };
            let (s, v) = (along(d, a.s), self.speed(a.edge));
            if a.edge == b.edge { let g = along(d, b.s); if g >= s - 1.0 && behind + (g - s) / v < end { (end, end_by) = (behind + (g - s) / v, FIRST + k) } }
            next(d, FIRST + k, behind + (f64::from(self.length[a.edge as usize]) - s).max(0.0) / v, &mut cost, &mut by, &done, &mut open);
        }
        if end < f64::INFINITY { open.push((Reverse(end.to_bits()), END)) }
        let mut n = 0;
        while let Some((_, d)) = open.pop() {
            if d == END { break }
            if std::mem::replace(&mut done[d as usize], true) { continue }
            let (c, v) = (cost[d as usize], self.speed(d / 2));
            if d / 2 == b.edge { let t = c + along(d, b.s).max(0.0) / v; if t < end { (end, end_by) = (t, d); open.push((Reverse(t.to_bits()), END)) } }
            next(d, d, c + f64::from(self.length[d as usize / 2]) / v, &mut cost, &mut by, &done, &mut open);
            n += 1;
            if n % 64 == 0 { breath().await }
        }
        if end_by == NONE { return None }
        let mut chain = vec![];
        let mut d = end_by;
        while d < END { chain.push(d); d = by[d as usize] }
        chain.reverse();
        breath().await;
        Some(self.write(&a, &b, 2 * a.edge + (d - FIRST), &chain, end, ask))
    }
    /// the points and the turns of a way: over the rest of the edge `first`, the edges of `chain`, and the last of them as far as `b`
    fn write(&self, a: &On, b: &On, first: u32, chain: &[u32], time: f64, ask: &Ask) -> Route {
        let mut r = Route { time, ..Route::default() };
        let mut long = 0.0;
        let mut put = |r: &mut Route, p: P| { if let Some(q) = r.line.last() { let d = apart(q, &p); if d < 0.3 { return } long += d } r.line.push(p); r.s.push(long) };
        // a stretch of an edge, in the way it is driven; `from`, `to`: metres of its own line
        let part = |d: u32, from: Option<f64>, to: Option<f64>| {
            let l = self.driven(d);
            let all: f64 = l.windows(2).map(|w| apart(&w[0], &w[1])).sum();
            let turn = |s: f64| if d.is_multiple_of(2) { s } else { all - s };
            let (from, to) = (from.map_or(0.0, turn), to.map_or(all, turn));
            let (mut out, mut s) = (vec![], 0.0);
            for w in l.windows(2) {
                let long = apart(&w[0], &w[1]);
                let at = |v: f64| { let t = ((v - s) / long.max(1e-9)).clamp(0.0, 1.0); [0, 1, 2].map(|i| w[0][i] + (w[1][i] - w[0][i]) * t) };
                if s + long >= from && s <= to { if out.is_empty() { out.push(at(from)) } out.push(at(to)) }
                s += long;
            }
            out
        };
        for p in part(first, Some(a.s), chain.is_empty().then_some(b.s)) { put(&mut r, p) }
        let mut was = first;
        for (i, d) in chain.iter().enumerate() {
            let at = r.s.last().copied().unwrap_or(0.0);
            if let Some(left) = self.turns(was, *d) { let road = self.street(d / 2).to_string(); if r.turns.last().is_some_and(|t| at - t.at < 12.0 && t.left != left) { r.turns.pop(); } r.turns.push(Turn { at, left, road }) }
            for p in part(*d, None, (i == chain.len() - 1).then_some(b.s)) { put(&mut r, p) }
            was = *d;
        }
        if r.line.len() == 1 { r.line.push(r.line[0]); r.s.push(0.0) }
        r.short = r.line.last().map_or(b.off, |p| (p[0] - ask.to[0]).hypot(p[1] - ask.to[1]));
        r
    }
    /// Is that a turn one has to be told of, and to the left? A bend is none; a slip road that leaves beside the road one is on is.
    fn turns(&self, a: u32, b: u32) -> Option<bool> {
        let (ea, eb) = (a as usize / 2, b as usize / 2);
        if self.flags[ea] & self.flags[eb] & CIRCLE != 0 || self.flags[eb] & BRIDGE_OR_NOT_DRAWN != 0 { return None }
        let came = self.way(a, true);
        let bends = |d: u32| wrap(self.way(d, false) - came);
        let t = bends(b);
        let others: Vec<f64> = self.ways_out(self.end(a)).iter().filter(|o| **o != b && **o != a ^ 1).map(|o| bends(*o)).collect();
        if others.is_empty() { return None }
        if t.abs() > 0.6 { return Some(t > 0.0) }
        let link = |e: usize| self.link.get(self.class[e] as usize).copied().unwrap_or(false);
        // (which way it goes is told by the road that goes on)
        if link(eb) && !link(ea) { return others.iter().copied().min_by(|x, y| x.abs().total_cmp(&y.abs())).filter(|o| o.abs() < FRAC_PI_2).map(|o| t > o) }
        None
    }
}

/// m: by so much a part of the way that runs across counts as further off, and twice that where it runs against them
const AGAINST: f64 = 5.0;
/// where on a way somebody is, looking a little back and a good way on from where they were
#[derive(Clone, Debug)]
pub struct Follow { pub route: Route, /** metres along it, and off it */ pub along: f64, pub off: f64, i: usize, /** where they were a metre ago, and the way they have gone since */ from: Option<[f64; 2]>, goes: [f64; 2] }
impl Follow {
    pub fn new(route: Route) -> Self { Follow { route, along: 0.0, off: 0.0, i: 1, from: None, goes: [0.0; 2] } }
    pub fn go(&mut self, x: f64, y: f64) {
        let [fx, fy] = *self.from.get_or_insert([x, y]);
        let gone = (x - fx).hypot(y - fy);
        if gone > 1.0 { (self.from, self.goes) = (Some([x, y]), [(x - fx) / gone, (y - fy) / gone]) }
        let (l, s) = (&self.route.line, &self.route.s);
        let (mut best, mut at, was) = ((f64::INFINITY, 0.0), (self.i, self.along), self.along);
        for i in self.i.saturating_sub(6).max(1)..l.len() {
            if s[i - 1] > was + 400.0 { break }
            let (a, d) = (l[i - 1], [l[i][0] - l[i - 1][0], l[i][1] - l[i - 1][1]]);
            let long = d[0] * d[0] + d[1] * d[1];
            let t = if long > 0.0 { (((x - a[0]) * d[0] + (y - a[1]) * d[1]) / long).clamp(0.0, 1.0) } else { 0.0 };
            let off = (a[0] + d[0] * t - x).hypot(a[1] + d[1] * t - y);
            // (into a street without an end to it and out again the way lies on itself: they are on the part that runs as they go)
            let more = off + AGAINST * (1.0 - (d[0] * self.goes[0] + d[1] * self.goes[1]) / long.sqrt().max(1e-9));
            if more < best.0 { best = (more, off); at = (i, s[i - 1] + long.sqrt() * t) }
        }
        ((self.i, self.along), self.off) = (at, best.1);
    }
    /// metres by road and then across country
    pub fn left(&self) -> f64 { self.route.s.last().unwrap_or(&0.0) - self.along + if self.route.short > 40.0 { self.route.short } else { 0.0 } }
    /// the next turn, and how far it is
    pub fn next(&self) -> Option<(&Turn, f64)> { self.route.turns.iter().find(|t| t.at > self.along + 2.0).map(|t| (t, t.at - self.along)) }
    /// what is ahead of the player
    pub fn rest(&self) -> Vec<P> {
        let (l, s, i) = (&self.route.line, &self.route.s, self.i);
        let k = ((self.along - s[i - 1]) / (s[i] - s[i - 1]).max(1e-9)).clamp(0.0, 1.0);
        let mut v = vec![[0, 1, 2].map(|j| l[i - 1][j] + (l[i][j] - l[i - 1][j]) * k)];
        v.extend_from_slice(&l[i..]);
        v
    }
}
/// m and s: that far off for that long is off the way; and a way is looked for no more often than so many seconds
const OFF: f64 = 30.0;
const LOST: f64 = 2.0;
const OFTEN: f64 = 2.0;
/// Keeps a way for somebody who drives: says when to look for one, and takes what was found.
#[derive(Default)]
pub struct Guide { to: Option<[f64; 2]>, asked: Option<Ask>, last: Option<Ask>, since: f64, lost: f64, pub follow: Option<Follow>, /** there is no road there */ pub none: bool, /** another whenever the way is */ pub stamp: u32 }
impl Guide {
    /// Once a picture. `to`: where they want to go, if anywhere. What comes back is to be looked for, and then `found`.
    pub fn step(&mut self, to: Option<[f64; 2]>, from: P, yaw: f64, dt: f64) -> Option<Ask> {
        self.since += dt;
        let Some(to) = to else { if self.to.is_some() || self.follow.is_some() { *self = Guide { stamp: self.stamp + 1, ..Guide::default() } } return None };
        // what moves is looked for again when it has gone some way, and not with every step
        let moved = self.to.is_none_or(|t| (t[0] - to[0]).hypot(t[1] - to[1]) > if self.none { 4.0 } else { 25.0 });
        if self.to.is_none() { self.since = f64::INFINITY }
        if let Some(f) = &mut self.follow { f.go(from[0], from[1]); self.lost = if f.off > OFF { self.lost + dt } else { 0.0 } }
        // (who has gone on may have come to where there are roads)
        let gone = self.none && self.last.is_some_and(|l| apart(&l.from, &from) > 300.0);
        if self.asked.is_some() || self.since < OFTEN || !(moved || self.lost >= LOST || gone) { return None }
        let ask = Ask { from, yaw, to, again: !moved && self.follow.is_some() };
        if moved { (self.follow, self.none) = (None, false); self.stamp += 1 }
        (self.to, self.asked, self.last, self.since, self.lost) = (Some(to), Some(ask), Some(ask), 0.0, 0.0);
        Some(ask)
    }
    /// is one being looked for
    pub fn looks(&self) -> bool { self.asked.is_some() }
    /// true: there is none, and that is new
    pub fn found(&mut self, ask: &Ask, r: Option<Route>) -> bool {
        // (they may want to go somewhere else by now)
        if self.asked.as_ref() != Some(ask) { return false }
        self.asked = None;
        let new = r.is_none() && !self.none;
        self.none = r.is_none();
        self.follow = r.map(Follow::new);
        self.stamp += 1;
        new
    }
}
/// What whoever looks at a map has of their way, for those who draw the road itself: where it goes to, its line, metres along it at each point, where on it a turn
/// has to be told, and how far along they are. `stamp`: another whenever the line is; no line: no road goes there, or it is not known yet.
#[derive(Clone, Debug, Default)]
pub struct Ahead { pub to: Option<[f64; 2]>, pub line: Vec<P>, pub s: Vec<f64>, pub turns: Vec<f64>, pub along: f64, pub stamp: u32 }
impl Ahead {
    pub fn of(g: &Guide, to: Option<[f64; 2]>) -> Ahead { let r = g.follow.as_ref().map(|f| &f.route); Ahead { to, line: r.map_or(vec![], |r| r.line.clone()), s: r.map_or(vec![], |r| r.s.clone()), turns: r.map_or(vec![], |r| r.turns.iter().map(|t| t.at).collect()), along: g.follow.as_ref().map_or(0.0, |f| f.along), stamp: g.stamp } }
    /// a place that far along
    pub fn at(&self, d: f64) -> Option<P> {
        let i = self.s.partition_point(|v| *v <= d).clamp(1, self.s.len().max(2) - 1);
        let (a, b) = (self.line.get(i - 1)?, self.line.get(i)?);
        let t = ((d - self.s[i - 1]) / (self.s[i] - self.s[i - 1]).max(1e-9)).clamp(0.0, 1.0);
        Some([0, 1, 2].map(|k| a[k] + (b[k] - a[k]) * t))
    }
}
/// a search to be made away from the game
pub async fn look(g: Option<Arc<Graph>>, a: Ask) -> Option<Route> { g?.find(a).await }
