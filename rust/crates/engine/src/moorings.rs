//! The boats that lie at the shores of a map with water, for whoever comes by (`modes/moorings.ts`): what parked cars are to a street.
//! By rule, for the maps do not say where the piers and slipways are: a boat lies where water open enough for it meets dry ground
//! and a road comes near. The shore is cut into squares; what each has comes from its own number, so the same boats lie in the
//! same places every time. One square is looked at in a picture, and the boats of those far behind are taken away.
use crate::{modes::{place::water_room, row::Medium}, World};
use piedmont_core::Long;
use std::{collections::BTreeMap, f64::consts::{FRAC_PI_2, PI}};

/// m: how wide a square is, and how far apart the places in it are that are asked for water
const CELL: f64 = 110.0;
const STEP: f64 = 10.0;
const N: usize = 11;
/// m: boats are put out this far ahead, and taken in once they are further than that
const NEAR: f64 = 420.0;
const FAR: f64 = 620.0;
/// m from the water's edge to a road, at most
const ROAD: f64 = 75.0;
/// m of water there has to be off the bank, straight out or slanting along it: a creek has it and a pond in a park has not
const OPEN: f64 = 60.0;
/// s before a square with nothing in it is asked again: its water may not have been there
const AGAIN: f64 = 15.0;
/// so many pieces of work in a picture, each a dozen questions for water at most (the web game counts 1.5 ms)
const WORK: usize = 24;

/// what a shore is asked
pub trait Shore {
    /// is there water here, with or without a bridge over it: the edge of a bridge is no shore
    fn wet(&self, x: f64, z: f64) -> bool;
    /// is there a bridge over it: nobody keeps a boat there
    fn decked(&self, _x: f64, _z: f64) -> bool { false }
    /// m to the nearest road
    fn road(&self, x: f64, z: f64) -> f64;
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Berth { pub at: [f64; 2], /** as a boat's: 0 is north, and it grows to the east */ pub yaw: f64 }

/// a square that is being looked at, over as many pictures as it takes
struct Look { cell: (i32, i32), wet: Vec<bool>, edge: usize, out: Vec<Berth> }
impl Look {
    fn new(cell: (i32, i32)) -> Self { Look { cell, wet: vec![], edge: 0, out: vec![] } }
    /// one piece of the work; true: it is done
    fn step(&mut self, s: &dyn Shore) -> bool {
        let (x0, z0) = (f64::from(self.cell.0) * CELL, f64::from(self.cell.1) * CELL);
        const M: usize = N + 1;
        if self.wet.len() < M * M {
            for _ in 0..8 { let k = self.wet.len(); if k < M * M { self.wet.push(s.wet(x0 + (k % M) as f64 * STEP, z0 + (k / M) as f64 * STEP)) } }
            // (all water or all land: no shore)
            return self.wet.len() == M * M && self.wet.iter().all(|w| *w == self.wet[0])
        }
        // the next edge between wet and dry
        while self.edge < N * N * 2 {
            let (a, b, down) = (self.edge / 2 % N, self.edge / 2 / N, self.edge % 2 == 1);
            self.edge += 1;
            let (i, k) = if down { (0, 1) } else { (1, 0) };
            let here = self.wet[b * M + a];
            if self.wet[(b + k) * M + a + i] == here { continue }
            if let Some(b) = berth(s, [x0 + a as f64 * STEP, z0 + b as f64 * STEP], [i as f64, k as f64], here) { self.out.push(b) }
            return false
        }
        true
    }
}
fn berth(s: &dyn Shore, [x, z]: [f64; 2], [dx, dz]: [f64; 2], here: bool) -> Option<Berth> {
    let (mut lo, mut hi) = (0.0, STEP);
    for _ in 0..5 { let m = (lo + hi) / 2.0; if s.wet(x + dx * m, z + dz * m) == here { lo = m } else { hi = m } }
    let (ex, ez) = (x + dx * lo, z + dz * lo);
    // which way the water is, all round
    let (mut wx, mut wz) = (0.0, 0.0);
    for k in 0..12 { let (d, c) = (f64::from(k) * PI / 6.0).sin_cos(); if s.wet(ex + c * 7.0, ez + d * 7.0) { wx += c; wz += d } }
    let l = wx.long(wz);
    if l < 1.5 || s.road(ex, ez) > ROAD { return None }
    // out from the bank, and lying along it
    let (bx, bz) = (ex + wx / l * 2.6, ez + wz / l * 2.6);
    if s.decked(bx, bz) { return None }
    let out = wz.atan2(wx);
    let open = [0.0, -1.05, 1.05].iter().any(|t| { let (d, c) = (out + t).sin_cos(); (1..).map(|m| f64::from(m) * 12.0).take_while(|m| *m <= OPEN).all(|m| s.wet(bx + c * m, bz + d * m)) });
    open.then(|| Berth { at: [bx, bz], yaw: wx.atan2(-wz) + FRAC_PI_2 })
}
/// where along a square's shore a boat could lie, and the way the bank runs there
pub fn berths(i: i32, j: i32, s: &dyn Shore) -> Vec<Berth> { let mut l = Look::new((i, j)); while !l.step(s) {} l.out }

fn hash(a: i32, b: i32, c: i32) -> f64 {
    let h = a.wrapping_mul(374_761_393) ^ b.wrapping_mul(668_265_263) ^ c.wrapping_mul(2_147_483_647);
    let h = (h ^ ((h as u32) >> 13) as i32).wrapping_mul(1_274_126_177);
    f64::from((h ^ ((h as u32) >> 16) as i32) as u32) / 4_294_967_296.0
}
/// What lies in a square with these berths: which of `kinds`, where, and how it is turned. From data to data.
/// `room`: the nearest place there, a few metres round, where this boat floats clear of everything
pub fn lie(cell: (i32, i32), spots: &[Berth], many: f64, kinds: &[String], room: &mut dyn FnMut(&str, [f64; 2]) -> Option<[f64; 2]>) -> Vec<(String, Berth)> {
    let (x, z) = cell;
    let mut out: Vec<(String, Berth)> = vec![];
    if spots.is_empty() || kinds.is_empty() { return out }
    let want = (many * 0.9 * (0.3 + 1.4 * hash(x, z, 1)) + hash(x, z, 2)).floor() as i32;
    for go in 0..want * 3 {
        if out.len() as i32 >= want { break }
        let of = |salt: i32, n: usize| (hash(x, z, salt + go) * n as f64) as usize;
        let (s, id) = (spots[of(10, spots.len())], &kinds[of(40, kinds.len())]);
        if out.iter().any(|b| (b.1.at[0] - s.at[0]).long(b.1.at[1] - s.at[1]) < 9.0) { continue }
        let Some(at) = room(id, s.at) else { continue };
        out.push((id.clone(), Berth { at, yaw: s.yaw + if hash(x, z, 70 + go) < 0.5 { PI } else { 0.0 } + (hash(x, z, 90 + go) - 0.5) * 0.2 }))
    }
    out
}

struct Cell { boats: Vec<u32>, asked: f64, found: bool }
/// `many`: how many there are, 0 none to 3
pub struct Moorings { pub many: f64, cells: BTreeMap<(i32, i32), Cell>, looking: Option<Look>, now: f64, /** what lies at a shore, the commoner the oftener, and of how many vehicles that was made */ kinds: (usize, Vec<String>) }
impl Default for Moorings { fn default() -> Self { Moorings { many: 1.0, cells: BTreeMap::new(), looking: None, now: 0.0, kinds: (0, vec![]) } } }
impl Moorings {
    /// the squares that are far behind go; how many boats there were in each, by their numbers
    fn behind(&mut self, at: [f64; 2]) -> Vec<u32> {
        let (many, mut gone) = (self.many, vec![]);
        self.cells.retain(|k, c| { let stay = many > 0.0 && far(*k, at) <= FAR; if !stay { gone.append(&mut c.boats) } stay });
        if self.looking.as_ref().is_some_and(|l| !self.cells.contains_key(&l.cell)) { self.looking = None }
        gone
    }
    /// A little of the work: the square that is done, with its berths.
    fn look(&mut self, at: [f64; 2], s: &dyn Shore) -> Option<((i32, i32), Vec<Berth>)> {
        if self.looking.is_none() {
            let (r, i, j) = ((NEAR / CELL).ceil() as i32, (at[0] / CELL).floor() as i32, (at[1] / CELL).floor() as i32);
            let due = |k: &(i32, i32)| far(*k, at) <= NEAR && self.cells.get(k).is_none_or(|c| !c.found && self.now - c.asked >= AGAIN);
            let next = (-r..=r).flat_map(|b| (-r..=r).map(move |a| (i + a, j + b))).filter(due).min_by(|a, b| far(*a, at).total_cmp(&far(*b, at)))?;
            self.cells.insert(next, Cell { boats: vec![], asked: self.now, found: false });
            self.looking = Some(Look::new(next));
        }
        let l = self.looking.as_mut()?;
        if !(0..WORK).any(|_| l.step(s)) { return None }
        let l = self.looking.take()?;
        if let Some(c) = self.cells.get_mut(&l.cell) { c.found = !l.out.is_empty() }
        (!l.out.is_empty()).then_some((l.cell, l.out))
    }
}
fn far(k: (i32, i32), at: [f64; 2]) -> f64 { ((f64::from(k.0) + 0.5) * CELL - at[0]).long((f64::from(k.1) + 0.5) * CELL - at[1]) }

impl Shore for crate::site::Site {
    fn wet(&self, x: f64, z: f64) -> bool { self.water(x, z).is_some() }
    fn decked(&self, x: f64, z: f64) -> bool { self.decks.under(x, z, f64::MAX).is_some() }
    fn road(&self, x: f64, z: f64) -> f64 { self.plan.kerb_in(x, z, ROAD + 1.0).unwrap_or(f64::INFINITY) }
}
/// what a vehicle's file says in `places.moored` is how often it lies there
fn kinds(w: &World) -> Vec<String> {
    let mut v: Vec<(f64, f64, String)> = w.library.ids().filter_map(|id| {
        let many = w.library.resolve(id).ok()?;
        let (many, order) = (many["places"]["moored"].as_f64().filter(|m| *m > 0.0)?, many["order"].as_f64().unwrap_or(0.0));
        w.library.row(id).is_ok_and(|r| r.medium == Medium::Water && r.board.is_some()).then(|| (many, order, id.to_string()))
    }).collect();
    v.sort_by(|a, b| b.0.total_cmp(&a.0).then(b.1.total_cmp(&a.1)));
    v.into_iter().flat_map(|(n, _, id)| std::iter::repeat_n(id, n.ceil().min(20.0) as usize)).collect()
}
pub(crate) fn tick(w: &mut World, dt: f64) {
    let mut m = w.take::<Moorings>().unwrap_or_default();
    let at = { let p = w.seen_from(); [p[0], p[2]] };
    m.now += dt;
    for n in m.behind(at) { w.unleave(n) }
    if m.many > 0.0 {
        let stamp = w.library.ids().count();
        if m.kinds.0 != stamp { m.kinds = (stamp, kinds(w)) }
        if let (false, Some(s)) = (m.kinds.1.is_empty(), &w.site) { if let Some((cell, spots)) = m.look(at, s) {
            let may: Vec<String> = m.kinds.1.iter().filter(|k| w.may(k)).cloned().collect();
            let mut room = |id: &str, p: [f64; 2]| { let row = w.library.row(id).ok()?; w.around(None, |a| water_room(&row, [p[0], 0.0, p[1]], a, 9.0)).map(|v| [v[0], v[2]]) };
            let boats = lie(cell, &spots, m.many, &may, &mut room);
            let boats = boats.into_iter().filter_map(|(id, b)| w.leave(&id, b.at, b.yaw).ok()).collect();
            if let Some(c) = m.cells.get_mut(&cell) { c.boats = boats }
        } }
    }
    w.put(m)
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Of<W: Fn(f64, f64) -> bool, D: Fn(f64, f64) -> bool>(W, D, f64);
    impl<W: Fn(f64, f64) -> bool, D: Fn(f64, f64) -> bool> Shore for Of<W, D> { fn wet(&self, x: f64, z: f64) -> bool { self.0(x, z) } fn decked(&self, x: f64, z: f64) -> bool { self.1(x, z) } fn road(&self, _: f64, _: f64) -> f64 { self.2 } }
    fn none(_: f64, _: f64) -> bool { false }
    fn bank(x: f64, _: f64) -> bool { x > 33.0 }
    #[test]
    fn they_lie_just_off_the_bank_and_along_it_where_a_road_comes_near() {
        let b = berths(0, 0, &Of(bank, none, 20.0));
        assert!(b.len() > 5 && b.iter().all(|s| s.at[0] > 34.0 && s.at[0] < 38.0 && s.yaw.sin().abs() < 0.2), "{b:?}");
        assert!(berths(0, 0, &Of(bank, none, 500.0)).is_empty());
        assert!(berths(0, 0, &Of(|_, _| true, none, 20.0)).is_empty());
        // in a creek, and not in a pond
        assert!(berths(0, 0, &Of(|x, _| x > 33.0 && x < 70.0, none, 20.0)).len() > 5);
        assert!(berths(0, 0, &Of(|x: f64, z: f64| (x - 55.0).long(z - 55.0) < 25.0, none, 20.0)).is_empty());
        // a bridge over open water is no shore, and none lies under one
        assert!(berths(0, 0, &Of(|_, _| true, |x, _| x > 50.0 && x < 70.0, 0.0)).is_empty());
        assert!(berths(0, 0, &Of(bank, |_, _| true, 20.0)).is_empty());
    }
    #[test]
    fn they_are_the_same_every_time_and_go_when_they_are_far_behind() {
        let kinds: Vec<String> = ["motorboat", "rowboat", "kayak"].map(String::from).into();
        let all = || {
            let (mut m, mut v) = (Moorings::default(), vec![]);
            for _ in 0..400 { if let Some((c, b)) = m.look([0.0, 0.0], &Of(bank, none, 20.0)) { let l = lie(c, &b, 1.0, &kinds, &mut |_, p| Some(p)); m.cells.get_mut(&c).unwrap().boats = vec![v.len() as u32; l.len()]; v.extend(l) } }
            (m, v)
        };
        let (mut m, a) = all();
        assert!(a.len() > 1 && a == all().1);
        assert_eq!((m.behind([0.0, 0.0]).len(), m.behind([5000.0, 0.0]).len(), m.cells.len()), (0, a.len(), 0));
        let (mut m, _) = all();
        m.many = 0.0;
        assert_eq!(m.behind([0.0, 0.0]).len(), a.len());
    }
    #[test]
    fn a_square_takes_several_pictures() {
        let asked = std::cell::Cell::new(0);
        let s = Of(|x: f64, _: f64| { asked.set(asked.get() + 1); x > 33.0 }, none, 20.0);
        let mut m = Moorings::default();
        assert!(m.look([0.0, 0.0], &s).is_none() && asked.get() < WORK * 40);
        let first = asked.get();
        while m.look([0.0, 0.0], &s).is_none() { assert!(asked.get() < 5000) }
        assert!(asked.get() > first);
    }
}
