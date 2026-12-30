//! What is at a tile: the one question everybody asks who wants ground or what lies on it (docs/dev/world-format.md,
//! section 3). There are three answers and never two: a part of the index that is still on its way must not be taken for the
//! edge of the world, or one falls through ground that is only unread.
//! `Whole` answers for a map as it was baked until now, whose manifest lists all of it: it never says `Unread`.
use crate::{outer::Id, round::Round, site::Cell};
use piedmont_core::geo::{tile_bounds, Anchor};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Is<T> { There(T), /** there is none, and none will come */ Nothing, /** the index is not read that far yet */ Unread }
impl<T> Is<T> {
    pub fn there(self) -> Option<T> { match self { Is::There(t) => Some(t), _ => None } }
    pub fn unread(&self) -> bool { matches!(self, Is::Unread) }
}
/// The ground of one tile: how its heights are written, whether it has a photograph, and where it lies: its middle, metres
/// east and south, and half its width. `past`: it is not the map's own, and its open water is painted.
#[derive(Clone, Debug, PartialEq)]
pub struct Row { pub zmin: f64, pub zscale: f64, pub photo: bool, pub past: bool, pub mid: [f64; 2], pub half: f64 }
/// a file with what lies on the ground between two corners, metres east and south
#[derive(Clone, Debug, PartialEq)]
pub struct Piece { pub file: String, pub lo: [f64; 2], pub hi: [f64; 2] }

/// a part of an index as it was read
pub enum Found { Block(piedmont_world::block::Block), /** another map that touches this one */ Map(Box<crate::joined::Land>) }

pub trait Index {
    /// the finest level, which is what one drives on
    fn finest(&self) -> u32;
    /// the coarsest tiles there are: all others lie under them
    fn roots(&self) -> &[Id];
    /// Under a tile of which it is known that there is none there is nothing either, and that is no longer `Unread`: at the edge
    /// of the world a tile waits for what lies beside it.
    fn at(&self, id: Id) -> Is<&Row>;
    /// The names of the files of a tile that is there: its ground and its photograph.
    fn files(&self, id: Id) -> Option<(String, Option<String>)>;
    /// The tiles of a level that may lie within `r` of a place by the longer way, in the order of their numbers: those that
    /// are there and those that are not known yet. Some may be further off.
    fn near(&self, level: u32, x: f64, z: f64, r: f64) -> Vec<Id>;
    /// The pieces with what lies on the ground between two corners. `Nothing`: this map has all of it in one piece.
    fn land(&self, lo: [f64; 2], hi: [f64; 2]) -> Is<Vec<Cell>>;
    fn piece(&self, c: Cell) -> Piece;
    /// Somebody is at these places: what is not read yet round them is asked for. True: more is known now than the last time.
    fn seek(&mut self, _: &[[f64; 2]]) -> bool { false }
    /// The parts of the index that are wanted since it was last asked: the tile each hangs on, its file, and how far off it is, m.
    fn asks(&mut self) -> Vec<(Id, String, f64)> { vec![] }
    /// one of them has come, or it cannot be had
    fn take(&mut self, _: Id, _: Result<Found, String>) {}
    /// The same as `land` of one of several maps that are joined (`joined.rs`), by its number: the one that was opened is 0.
    fn land_of(&self, slot: i32, lo: [f64; 2], hi: [f64; 2]) -> Is<Vec<Cell>> { if slot == 0 { self.land(lo, hi) } else { Is::Nothing } }
    /// which of them a tile of the finest level is of, and what lies on it
    fn slot(&self, _: crate::site::Key) -> i32 { 0 }
    /// what there is of another for all of it, if it is read
    fn guest(&self, _: i32) -> Option<&crate::joined::Land> { None }
    fn owners(&self) -> Option<std::sync::Arc<crate::joined::Owners>> { None }
    /// a part that is wanted and is no block, but another map; and how its places become ours
    fn reads(&self, _: Id) -> Option<std::sync::Arc<crate::joined::Way>> { None }
}
/// where a tile lies, whether there is one or not: its middle and half its width
pub fn place((z, x, y): Id, a: &Anchor) -> ([f64; 2], f64) {
    let b = tile_bounds(z, x, y);
    let (c, k) = (a.to_local((b[0] + b[2]) / 2.0, (b[1] + b[3]) / 2.0, 0.0), a.to_local(b[2], b[3], 0.0));
    ([c[0], -c[1]], (k[0] - c[0]).abs().max((k[1] - c[1]).abs()))
}

/// a map whose manifest, and whose index of the ground round it, list all there is
pub struct Whole { finest: u32, rows: BTreeMap<Id, Row>, roots: Vec<Id>, /** by level */ round: Vec<Round<Id>>, /** folder and kind of photograph: the map's own, and past it */ dirs: [[String; 2]; 2], /** the folder of the pieces, and a side of one, m */ vt: (String, f64), there: BTreeSet<Cell> }
impl Whole {
    /// `own`: the pyramid of the manifest, `past`: the index of what lies round it, `vt`: which pieces there are
    pub fn read(own: &Value, past: Option<&Value>, vt: &Value, a: &Anchor) -> Whole {
        let n = |v: &Value| v.as_f64().unwrap_or(0.0);
        let finest = own["zmax"].as_u64().unwrap_or(14) as u32;
        let mut rows = BTreeMap::new();
        // (Where both have a tile the second has it whole. Of its finest it has those at the map's edge again, and only there they go on past what was surveyed.)
        for (ix, past) in [Some((own, false)), past.map(|p| (p, true))].into_iter().flatten() {
            for e in ix["list"].as_array().into_iter().flatten().filter(|e| e["dem"].is_object()) {
                let id = (n(&e["z"]) as u32, n(&e["x"]) as u32, n(&e["y"]) as u32);
                if id.0 > finest || id.0 == finest && past && e["edge"] != true { continue }
                let (mid, half) = place(id, a);
                rows.insert(id, Row { zmin: n(&e["dem"]["zmin"]), zscale: n(&e["dem"]["zscale"]), photo: e["naip"] != false, past, mid, half });
            }
        }
        let roots = rows.keys().filter(|(z, x, y)| *z < finest && (*z == 0 || !rows.contains_key(&(z - 1, x / 2, y / 2)))).copied().collect();
        let round = (0..=finest).map(|z| Round::new(rows.range((z, 0, 0)..(z + 1, 0, 0)).map(|(k, r)| (*k, r.mid, r.half)))).collect();
        let dir = |ix: &Value| [ix["dir"].as_str().unwrap_or("pyr"), ix["texture_ktx2"].as_str().or(ix["texture"].as_str()).unwrap_or("jpg")].map(String::from);
        let there = ["cells", "buildings", "branch"].iter().flat_map(|k| vt[*k].as_array().into_iter().flatten()).map(|c| (n(&c["x"]) as i32, n(&c["y"]) as i32)).collect();
        Whole { finest, rows, roots, round, dirs: [dir(own), past.map(dir).unwrap_or_default()], vt: (vt["dir"].as_str().unwrap_or("vt/0").into(), vt["size_m"].as_f64().unwrap_or(1000.0)), there }
    }
    /// how many tiles of the finest level there are
    pub fn count(&self) -> usize { self.round[self.finest as usize].len() }
    /// all tiles of a level
    pub fn level(&self, z: u32) -> Vec<Id> { self.rows.range((z, 0, 0)..(z + 1, 0, 0)).map(|r| *r.0).collect() }
    /// m: a side of a piece
    pub fn side(&self) -> f64 { self.vt.1 }
}
impl Index for Whole {
    fn finest(&self) -> u32 { self.finest }
    fn roots(&self) -> &[Id] { &self.roots }
    fn at(&self, id: Id) -> Is<&Row> { self.rows.get(&id).map_or(Is::Nothing, Is::There) }
    fn files(&self, id: Id) -> Option<(String, Option<String>)> {
        let r = self.rows.get(&id)?;
        let [dir, kind] = &self.dirs[usize::from(r.past)];
        let stem = format!("{dir}/{}/{}_{}", id.0, id.1, id.2);
        Some((format!("{stem}.pack"), r.photo.then(|| format!("{stem}.{kind}"))))
    }
    fn near(&self, level: u32, x: f64, z: f64, r: f64) -> Vec<Id> { self.round.get(level as usize).map_or(vec![], |l| l.near(x, z, r)) }
    fn land(&self, lo: [f64; 2], hi: [f64; 2]) -> Is<Vec<Cell>> {
        if self.there.is_empty() { return Is::Nothing }
        let c = |v: f64| (v / self.vt.1).floor() as i32;
        let (xs, ys) = (c(lo[0])..=c(hi[0]), c(-hi[1])..=c(-lo[1]));
        Is::There(xs.flat_map(|x| ys.clone().map(move |y| (x, y))).filter(|k| self.there.contains(k)).collect())
    }
    fn piece(&self, (x, y): Cell) -> Piece {
        let s = self.vt.1;
        let lo = [f64::from(x) * s, -f64::from(y) * s - s];
        Piece { file: format!("{}/{x}_{y}.json", self.vt.0), lo, hi: [lo[0] + s, lo[1] + s] }
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use serde_json::json;
    use std::{cell::RefCell, rc::Rc};
    /// Another index of which only some is read: whatever `knows` does not say yes to is `Unread`, with all under it.
    pub(crate) struct Late { pub all: Box<dyn Index>, pub knows: Rc<RefCell<BTreeSet<Id>>>, pub level: u32, pub at: Anchor, pub seen: usize, /** where it was told that somebody is */ pub told: Rc<RefCell<Vec<[f64; 2]>>> }
    impl Late { fn read(&self, (z, x, y): Id) -> bool { z <= self.level || { let over = (self.level, x >> (z - self.level), y >> (z - self.level)); self.knows.borrow().contains(&over) || self.all.at(over).there().is_none() } } }
    impl Index for Late {
        fn finest(&self) -> u32 { self.all.finest() }
        fn roots(&self) -> &[Id] { self.all.roots() }
        fn at(&self, id: Id) -> Is<&Row> { if self.read(id) { self.all.at(id) } else { Is::Unread } }
        fn files(&self, id: Id) -> Option<(String, Option<String>)> { self.all.files(id).filter(|_| self.read(id)) }
        fn near(&self, level: u32, x: f64, z: f64, r: f64) -> Vec<Id> {
            let mut v: Vec<Id> = self.all.near(level, x, z, r).into_iter().filter(|i| self.read(*i)).collect();
            // (what is not read may be anywhere under what is)
            for k in self.all.near(self.level, x, z, r) { if level > self.level && !self.read((level, k.1 << (level - self.level), k.2 << (level - self.level))) { let up = level - self.level; for a in 0..1 << up { for b in 0..1 << up { v.push((level, (k.1 << up) + a, (k.2 << up) + b)) } } } }
            v.retain(|i| { let (m, h) = place(*i, &self.at); (m[0] - x).abs().max((m[1] - z).abs()) - h * 1.05 - 1.0 <= r });
            v.sort_unstable();
            v
        }
        fn land(&self, lo: [f64; 2], hi: [f64; 2]) -> Is<Vec<Cell>> { self.all.land(lo, hi) }
        fn piece(&self, c: Cell) -> Piece { self.all.piece(c) }
        fn seek(&mut self, at: &[[f64; 2]]) -> bool { *self.told.borrow_mut() = at.to_vec(); let n = self.knows.borrow().len(); std::mem::replace(&mut self.seen, n) != n }
    }
    #[test]
    fn a_map_that_lists_all_it_has_answers_for_every_tile() {
        let b = tile_bounds(14, 4000, 6000);
        let a = Anchor::new(b[0], b[3], 0.0);
        let e = |z: u32, x: u32, y: u32, more: Value| { let mut v = json!({ "z": z, "x": x, "y": y, "dem": { "zmin": 1, "zscale": 0.5 } }); v.as_object_mut().unwrap().extend(more.as_object().unwrap().clone()); v };
        let own = json!({ "zmax": 14, "dir": "pyr", "texture": "jpg", "list": [e(14, 4000, 6000, json!({})), e(14, 4001, 6000, json!({ "naip": false })), e(13, 2000, 3000, json!({})), { "z": 14, "x": 4000, "y": 6001 }] });
        let past = json!({ "dir": "outer", "texture": "jpg", "texture_ktx2": "ktx2", "list": [e(14, 4001, 6000, json!({ "edge": true })), e(14, 4002, 6000, json!({})), e(13, 2001, 3000, json!({}))] });
        let w = Whole::read(&own, Some(&past), &json!({ "size_m": 500, "dir": "vt/0", "cells": [{ "x": 0, "y": -1 }] }), &a);
        assert_eq!((w.finest(), w.count(), w.roots()), (14, 2, &[(13, 2000, 3000), (13, 2001, 3000)][..]));
        // one without heights is none, and of what lies round the map the finest counts only at its edge
        assert!(w.at((14, 4000, 6001)) == Is::Nothing && w.at((14, 4002, 6000)) == Is::Nothing && w.at((15, 0, 0)) == Is::Nothing);
        assert_eq!(w.files((14, 4000, 6000)), Some(("pyr/14/4000_6000.pack".into(), Some("pyr/14/4000_6000.jpg".into()))));
        assert_eq!(w.files((14, 4001, 6000)), Some(("outer/14/4001_6000.pack".into(), Some("outer/14/4001_6000.ktx2".into()))));
        assert!(w.at((14, 4001, 6000)).there().unwrap().past && w.files((14, 4002, 6000)).is_none());
        assert_eq!((w.near(14, 900.0, 100.0, 0.0), w.near(20, 0.0, 0.0, 1e9)), (vec![(14, 4000, 6000), (14, 4001, 6000)], vec![]));
        // the piece is south of the middle: its row is counted to the north
        assert_eq!(w.land([10.0, 10.0], [20.0, 700.0]), Is::There(vec![(0, -1)]));
        assert_eq!(w.piece((0, -1)), Piece { file: "vt/0/0_-1.json".into(), lo: [0.0, 0.0], hi: [500.0, 500.0] });
        assert!(Whole::read(&own, None, &Value::Null, &a).land([0.0; 2], [1.0; 2]) == Is::Nothing);
    }
}
