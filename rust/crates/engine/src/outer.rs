//! The ground past where the finest tiles are drawn, out to the haze (world/outerground.ts, lod/pyramidstream.ts): the
//! coarser levels of the map's own tiles, joined with those that were baked round the map. It is only looked at. Here is
//! which of them are wanted from a place, and which quarters of which are drawn, so that there is never a hole and never two on one place.
use piedmont_core::geo::{tile_bounds, Anchor};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

/// level, column and row
pub type Id = (u32, u32, u32);
/// `past`: it is not the map's own, and its open water is painted
#[derive(Clone, Debug)]
pub struct Far { pub zmin: f64, pub zscale: f64, pub pack: String, pub photo: Option<String>, pub past: bool, mid: [f64; 2], half: f64 }
/// `finest`: the level that is not here, for it is what one drives on (site.rs)
#[derive(Default)]
pub struct Outer { pub tiles: BTreeMap<Id, Far>, roots: Vec<Id>, finest: u32, /** those that are drawn by their quarters at present */ split: BTreeSet<Id>, at: Option<[f64; 3]> }

/// a tile is taken apart when it is nearer than so many of its sides
const NEAR: f64 = 1.3;
fn kids((z, x, y): Id) -> [Id; 4] { [(z + 1, x * 2, y * 2), (z + 1, x * 2 + 1, y * 2), (z + 1, x * 2, y * 2 + 1), (z + 1, x * 2 + 1, y * 2 + 1)] }
/// where a tile's files are, by the index it is in; its photograph packed for a card where there is one
pub fn files(index: &Value, e: &Value) -> (String, Option<String>) {
    let n = |k: &str| e[k].as_u64().unwrap_or(0);
    let stem = format!("{}/{}/{}_{}", index["dir"].as_str().unwrap_or("pyr"), n("z"), n("x"), n("y"));
    let kind = index["texture_ktx2"].as_str().or(index["texture"].as_str()).unwrap_or("jpg");
    (format!("{stem}.pack"), (e["naip"] != Value::Bool(false)).then(|| format!("{stem}.{kind}")))
}
impl Outer {
    /// `own`: the map's own index and `past`: the one of what lies round it. Where both have a tile, the second has it whole.
    pub fn read(own: &Value, past: Option<&Value>, anchor: &Anchor) -> Outer {
        let finest = own["zmax"].as_u64().unwrap_or(14) as u32;
        let mut tiles = BTreeMap::new();
        for (index, past) in [Some((own, false)), past.map(|p| (p, true))].into_iter().flatten() {
            for e in index["list"].as_array().into_iter().flatten().filter(|e| e["dem"].is_object()) {
                let n = |v: &Value| v.as_f64().unwrap_or(0.0);
                let id @ (z, x, y) = (n(&e["z"]) as u32, n(&e["x"]) as u32, n(&e["y"]) as u32);
                if z >= finest { continue }
                let b = tile_bounds(z, x, y);
                let (c, k) = (anchor.to_local((b[0] + b[2]) / 2.0, (b[1] + b[3]) / 2.0, 0.0), anchor.to_local(b[2], b[3], 0.0));
                let (pack, photo) = files(index, e);
                tiles.insert(id, Far { zmin: n(&e["dem"]["zmin"]), zscale: n(&e["dem"]["zscale"]), pack, photo, past, mid: [c[0], -c[1]], half: (k[0] - c[0]).abs().max((k[1] - c[1]).abs()) });
            }
        }
        let roots = tiles.keys().filter(|(z, x, y)| *z == 0 || !tiles.contains_key(&(z - 1, x / 2, y / 2))).copied().collect();
        Outer { tiles, roots, finest, split: BTreeSet::new(), at: None }
    }
    /// All that is wanted from a place (metres east and south, and how high over the ground), what matters most first; none: it is what it was.
    pub fn wanted(&mut self, at: [f64; 3]) -> Option<Vec<Id>> {
        if self.at.is_some_and(|a| (0..3).all(|i| (a[i] - at[i]).abs() < 60.0)) { return None }
        self.at = Some(at);
        let was = std::mem::take(&mut self.split);
        let (mut all, mut open) = (vec![], self.roots.clone());
        while let Some(id) = open.pop() {
            let t = &self.tiles[&id];
            let d = [0, 1].map(|i| ((t.mid[i] - at[i]).abs() - t.half).max(0.0));
            let far = d[0].hypot(d[1]).hypot(at[2]);
            all.push((far / t.half, id));
            // (a little more to take one apart than to keep it so)
            if far < 2.0 * t.half * NEAR * if was.contains(&id) { 1.15 } else { 1.0 } && (id.0 + 1 == self.finest || kids(id).iter().any(|k| self.tiles.contains_key(k))) {
                self.split.insert(id);
                if id.0 + 1 < self.finest { open.extend(kids(id).iter().filter(|k| self.tiles.contains_key(k))) }
            }
        }
        all.sort_by(|a, b| a.0.total_cmp(&b.0));
        Some(all.into_iter().map(|a| a.1).collect())
    }
    /// Which quarters of which tiles are drawn, north-west, north-east, south-west, south-east. `have`: is it on the card?
    /// `near`: the finest ones that are. A quarter is left to the four below it as soon as they are all there.
    pub fn shown(&self, have: impl Fn(Id) -> bool, near: &BTreeSet<(u32, u32)>) -> Vec<(Id, [bool; 4])> {
        let mut over = BTreeSet::new();
        for (x, y) in near { for up in 0..=self.finest { if !over.insert((self.finest - up, x >> up, y >> up)) { break } } }
        self.roots.iter().flat_map(|r| self.cover(*r, &have, &over).1).collect()
    }
    /// is all of a tile's ground drawn, and by which?
    fn cover(&self, id: Id, have: &impl Fn(Id) -> bool, over: &BTreeSet<Id>) -> (bool, Vec<(Id, [bool; 4])>) {
        if id.0 == self.finest { return (over.contains(&id), vec![]) }
        let (mut out, mut mine, mut whole, here) = (vec![], [false; 4], true, have(id));
        for (i, k) in kids(id).into_iter().enumerate() {
            let (all, by) = if k.0 == self.finest || self.tiles.contains_key(&k) && (self.split.contains(&id) || over.contains(&k)) { self.cover(k, have, over) } else { (false, vec![]) };
            // (what one drives on is never drawn over: rather nothing, until all that lies beside it is there)
            if all || !here || over.contains(&k) { out.extend(by); whole &= all } else { mine[i] = true }
        }
        if mine.contains(&true) { out.push((id, mine)) }
        (here || whole, out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    /// two levels round a map whose finest is the third
    fn small() -> Outer {
        let e = |z: u32, x: u32, y: u32| serde_json::json!({"z": z, "x": x, "y": y, "dem": {"zmin": 0, "zscale": 1}});
        let mut list = vec![e(12, 1000, 1500)];
        for k in kids((12, 1000, 1500)) { list.push(e(k.0, k.1, k.2)) }
        let b = tile_bounds(12, 1000, 1500);
        Outer::read(&serde_json::json!({"zmax": 14, "dir": "pyr", "texture": "jpg", "list": list}), None, &Anchor::new(b[0], b[1], 0.0))
    }
    #[test]
    fn a_quarter_is_drawn_once() {
        let mut o = small();
        let all = o.wanted([0.0; 3]).unwrap();
        assert_eq!(all.len(), 5);
        assert!(o.wanted([10.0; 3]).is_none());
        let none = BTreeSet::new();
        let top = (12, 1000, 1500);
        assert_eq!(o.shown(|_| false, &none), []);
        // the coarse one alone, then with one of its four, then not at all
        assert_eq!(o.shown(|i| i == top, &none), [(top, [true; 4])]);
        assert_eq!(o.shown(|i| i == top || i == (13, 2001, 3000), &none), [((13, 2001, 3000), [true; 4]), (top, [true, false, true, true])]);
        assert_eq!(o.shown(|_| true, &none).len(), 4);
        // a tile one drives on takes its quarter from the one over it, and nothing coarser is drawn there
        let near = BTreeSet::from([(4000, 6001)]);
        let s = o.shown(|_| true, &near);
        assert!(s.contains(&((13, 2000, 3000), [true, true, false, true])) && s.len() == 4);
        assert_eq!(o.shown(|i| i == top, &near), [(top, [false, true, true, true])]);
        // from far off nothing is taken apart
        assert_eq!(o.wanted([5e5, 0.0, 0.0]).unwrap(), [top]);
        assert_eq!(o.shown(|_| true, &none), [(top, [true; 4])]);
    }
}
