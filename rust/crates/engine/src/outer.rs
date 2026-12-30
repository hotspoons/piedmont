//! The ground past where the finest tiles are drawn, out to the haze (world/outerground.ts, lod/pyramidstream.ts): the
//! coarser levels of the map's own tiles, joined with those that were baked round the map. Here is which of them are wanted
//! from a place, and which quarters of which are drawn, so that there is never a hole and never two on one place; and, for
//! whoever goes on past the map's own ground, how high it lies (`Lie`): the world has no edge there.
use crate::{files::breath, index::{Index, Is, Row}};
use piedmont_core::{geo::{tile_bounds, Anchor, TileFrame}, pack, terrain::{heights_slowly, Raster}};
use std::{collections::BTreeSet, sync::Arc};

/// level, column and row
pub type Id = (u32, u32, u32);
/// What is drawn of the levels over the finest, which is what one drives on (site.rs). What there is, the index says.
#[derive(Default)]
pub struct Outer { /** those that are drawn by their quarters at present */ split: BTreeSet<Id>, at: Option<[f64; 3]> }

/// a tile is taken apart when it is nearer than so many of its sides
const NEAR: f64 = 1.3;
fn kids((z, x, y): Id) -> [Id; 4] { [(z + 1, x * 2, y * 2), (z + 1, x * 2 + 1, y * 2), (z + 1, x * 2, y * 2 + 1), (z + 1, x * 2 + 1, y * 2 + 1)] }
/// squares along a side of a tile of it, as it is drawn and as it is stood on
pub const QUADS: usize = 48;
/// Where the posts of a tile are, metres east, up and south, row by row from its north-west corner, and one more all round, for the slopes at the edge.
pub async fn posts(b: &[u8], (z, x, y): Id, zmin: f64, zscale: f64, anchor: &Anchor) -> Result<Vec<[f64; 3]>, String> {
    let dem = heights_slowly(pack::file(b, "dem.png").ok_or("no dem.png")?, zmin, zscale, breath).await?;
    breath().await;
    let [w, s, e, n] = tile_bounds(z, x, y);
    // between the four dots round it
    let height = |u: f64, v: f64| {
        let of = |t: f64, n: usize| { let p = (t * n as f64 - 0.5).clamp(0.0, (n - 1) as f64); let i = (p as usize).min(n.max(2) - 2); (i, p - i as f64) };
        let ((i, a), (k, b)) = (of(u, dem.w), of(v, dem.h));
        let h = |i: usize, k: usize| f64::from(dem.data[k.min(dem.h - 1) * dem.w + i.min(dem.w - 1)]);
        (h(i, k) * (1.0 - a) + h(i + 1, k) * a) * (1.0 - b) + (h(i, k + 1) * (1.0 - a) + h(i + 1, k + 1) * a) * b
    };
    const N: usize = QUADS;
    let mut at: Vec<[f64; 3]> = Vec::with_capacity((N + 3) * (N + 3));
    for r in 0..N + 3 { for c in 0..N + 3 {
        let (u, v) = ((c as f64 - 1.0) / N as f64, (r as f64 - 1.0) / N as f64);
        let p = anchor.to_local(w + (e - w) * u, n + (s - n) * v, height(u.clamp(0.0, 1.0), v.clamp(0.0, 1.0)));
        at.push([p[0], p[2], -p[1]]);
    } if r % 8 == 7 { breath().await } }
    Ok(at)
}
/// How one of them lies, for whoever stands on it: the triangles that are drawn.
pub struct Lie { at: Vec<[f32; 3]> }
impl Lie {
    pub async fn read(b: Result<Vec<u8>, String>, id: Id, t: &Row, anchor: &Anchor) -> Result<Lie, String> { Ok(Lie { at: posts(&b?, id, t.zmin, t.zscale, anchor).await?.into_iter().map(|p| p.map(|v| v as f32)).collect() }) }
    /// how high it is at a place, if that is on this tile
    pub fn height(&self, x: f64, z: f64) -> Option<f64> {
        let p = |i: usize, k: usize| self.at[(k + 1) * (QUADS + 3) + i + 1].map(f64::from);
        // how many steps from a post, by the steps to the next one east and the next one south
        let steps = |q: [f64; 3], e: [f64; 3], s: [f64; 3], n: f64| {
            let (a, b, d) = ([(e[0] - q[0]) / n, (e[2] - q[2]) / n], [(s[0] - q[0]) / n, (s[2] - q[2]) / n], [x - q[0], z - q[2]]);
            let det = a[0] * b[1] - a[1] * b[0];
            [(d[0] * b[1] - d[1] * b[0]) / det, (a[0] * d[1] - a[1] * d[0]) / det]
        };
        let [mut u, mut v] = steps(p(0, 0), p(QUADS, 0), p(0, QUADS), QUADS as f64);
        let post = |v: f64| (v.max(0.0) as usize).min(QUADS - 1);
        for _ in 0..2 { let (i, k) = (post(u), post(v)); let d = steps(p(i, k), p(i + 1, k), p(i, k + 1), 1.0); (u, v) = (i as f64 + d[0], k as f64 + d[1]) }
        // (two tiles do not quite meet)
        const EDGE: f64 = 0.01;
        let most = QUADS as f64 + EDGE;
        if !(u >= -EDGE && v >= -EDGE && u <= most && v <= most) { return None }
        let (i, k) = (post(u), post(v));
        let (a, b, h) = (u - i as f64, v - k as f64, |i: usize, k: usize| p(i, k)[1]);
        Some(if a + b <= 1.0 { h(i, k) + (h(i + 1, k) - h(i, k)) * a + (h(i, k + 1) - h(i, k)) * b } else { let o = h(i + 1, k + 1); o + (h(i, k + 1) - o) * (1.0 - a) + (h(i + 1, k) - o) * (1.0 - b) })
    }
}
/// m from its edge that the map's own ground is bent to meet what lies past it
const MEET: f64 = 60.0;
/// The map's own tile at its edge is let down or raised over its last metres to where the ground past it is drawn: that has
/// a post every fifty metres and could not follow. `seam`: which of the eight tiles round it are not the map's own, east and south, and how it lies there.
pub(crate) async fn meet(dem: &mut Raster, f: &TileFrame, seam: &[((i32, i32), Arc<Lie>)]) {
    if seam.is_empty() { return }
    let (w, h) = (dem.w, dem.h);
    let of = |i: usize, n: usize| if i == 0 { 0.0 } else if i == n - 1 { 1.0 } else { (i as f64 + 0.5) / n as f64 };
    let size = { let (a, b, c) = (f.to_enu(0.0, 0.0, 0.0), f.to_enu(1.0, 0.0, 0.0), f.to_enu(0.0, 1.0, 0.0)); [(b[0] - a[0]).hypot(b[1] - a[1]), (c[0] - a[0]).hypot(c[1] - a[1])] };
    let end = |d: i32, n: usize| if d < 0 { 0 } else { n - 1 };
    // how much higher the other one is, all along where they meet
    let mut off: Vec<((i32, i32), Vec<f64>)> = vec![];
    for (d, l) in seam {
        let n = match d { (0, _) => w, (_, 0) => h, _ => 1 };
        let by = (0..n).map(|i| {
            let (c, r) = match d { (0, y) => (i, end(*y, h)), (x, 0) => (end(*x, w), i), (x, y) => (end(*x, w), end(*y, h)) };
            let p = f.to_enu(of(c, w), of(r, h), f64::from(dem.data[r * w + c]));
            l.height(p[0], -p[1]).map_or(0.0, |y| y - p[2])
        }).collect();
        off.push((*d, by));
        breath().await;
    }
    let far = |d: i32, i: usize, n: usize, m: f64| match d { 0 => 0.0, d if d < 0 => of(i, n) * m, _ => (1.0 - of(i, n)) * m };
    let band = [0, 1].map(|k| (MEET / size[k] * [w, h][k] as f64) as usize + 2);
    for r in 0..h {
        let edge = r < band[1] || r + band[1] >= h;
        for c in 0..w {
            if !edge && c >= band[0] && c + band[0] < w { continue }
            // (where two of them are near, the nearer one counts more)
            let (mut near, mut sum, mut all) = (MEET, 0.0, 0.0);
            for ((x, y), by) in &off {
                let d = far(*x, c, w, size[0]).hypot(far(*y, r, h, size[1]));
                if d >= MEET { continue }
                let k = 1.0 / (d * d + 1e-6);
                near = near.min(d);
                sum += k * by[match (x, y) { (0, _) => c, (_, 0) => r, _ => 0 }];
                all += k;
            }
            if all == 0.0 { continue }
            let t = 1.0 - near / MEET;
            dem.data[r * w + c] += (sum / all * t * t * (3.0 - 2.0 * t)) as f32;
        }
        breath().await;
    }
}
/// Near a place, the tiles that are the finest there are of some of their ground, the finest first: one goes on over these past
/// the map's own ground, and wherever it is not known yet what lies under them.
pub fn open(ix: &dyn Index, x: f64, z: f64, r: f64) -> impl Iterator<Item = Id> + '_ {
    (0..ix.finest()).rev().flat_map(move |l| ix.near(l, x, z, r)).filter(|i| ix.at(*i).there().is_some() && kids(*i).iter().any(|k| ix.at(*k).there().is_none()))
}
/// all the coarser ones that a tile of the finest level lies on, the finest first
pub fn above(ix: &dyn Index, (x, y): (u32, u32)) -> impl Iterator<Item = Id> + '_ { let finest = ix.finest(); (1..=finest).map(move |up| (finest - up, x >> up, y >> up)).filter(|i| ix.at(*i).there().is_some()) }
/// Which of the eight round a tile of the finest level are none themselves, east and south, and what lies there instead; none: that is not known yet.
pub fn seam(ix: &dyn Index, k: (u32, u32)) -> Option<Vec<((i32, i32), Id)>> {
    let mut v = vec![];
    for (x, y) in (-1..=1).flat_map(|y| (-1..=1).map(move |x| (x, y))) {
        let o = (k.0.wrapping_add_signed(x), k.1.wrapping_add_signed(y));
        match ix.at((ix.finest(), o.0, o.1)) { Is::There(_) => {} Is::Unread => return None, Is::Nothing => v.extend(above(ix, o).next().map(|i| ((x, y), i))) }
    }
    Some(v)
}
impl Outer {
    /// more is known of what there is: it is thought over again
    pub fn anew(&mut self) { self.at = None }
    /// All that is wanted from a place (metres east and south, and how high over the ground), what matters most first; none: it is what it was.
    pub fn wanted(&mut self, ix: &dyn Index, at: [f64; 3]) -> Option<Vec<Id>> {
        if self.at.is_some_and(|a| (0..3).all(|i| (a[i] - at[i]).abs() < 60.0)) { return None }
        self.at = Some(at);
        let was = std::mem::take(&mut self.split);
        let (mut all, mut open) = (vec![], ix.roots().to_vec());
        while let Some(id) = open.pop() {
            let Some(t) = ix.at(id).there() else { continue };
            let d = [0, 1].map(|i| ((t.mid[i] - at[i]).abs() - t.half).max(0.0));
            let far = d[0].hypot(d[1]).hypot(at[2]);
            all.push((far / t.half, id));
            // (a little more to take one apart than to keep it so)
            if far < 2.0 * t.half * NEAR * if was.contains(&id) { 1.15 } else { 1.0 } && (id.0 + 1 == ix.finest() || kids(id).iter().any(|k| ix.at(*k).there().is_some())) {
                self.split.insert(id);
                if id.0 + 1 < ix.finest() { open.extend(kids(id).iter().filter(|k| ix.at(**k).there().is_some())) }
            }
        }
        all.sort_by(|a, b| a.0.total_cmp(&b.0));
        Some(all.into_iter().map(|a| a.1).collect())
    }
    /// Which quarters of which tiles are drawn, north-west, north-east, south-west, south-east. `have`: is it on the card?
    /// `near`: the finest ones that are. A quarter is left to the four below it as soon as they are all there.
    /// `bare`: rather nothing is drawn beside the finest than coarse ground over it; from high up that would be a hole kilometres wide.
    pub fn shown(&self, ix: &dyn Index, have: impl Fn(Id) -> bool, near: &BTreeSet<(u32, u32)>, bare: bool) -> Vec<(Id, [bool; 4])> {
        let mut over = BTreeSet::new();
        for (x, y) in near { for up in 0..=ix.finest() { if !over.insert((ix.finest() - up, x >> up, y >> up)) { break } } }
        ix.roots().iter().flat_map(|r| self.cover(ix, *r, &have, &over, bare).1).collect()
    }
    /// is all of a tile's ground drawn, and by which?
    fn cover(&self, ix: &dyn Index, id: Id, have: &impl Fn(Id) -> bool, over: &BTreeSet<Id>, bare: bool) -> (bool, Vec<(Id, [bool; 4])>) {
        if id.0 == ix.finest() { return (over.contains(&id), vec![]) }
        let (mut out, mut mine, mut whole, here) = (vec![], [false; 4], true, have(id));
        for (i, k) in kids(id).into_iter().enumerate() {
            let (all, by) = if over.contains(&k) || k.0 == ix.finest() || ix.at(k).there().is_some() && self.split.contains(&id) { self.cover(ix, k, have, over, bare) } else { (false, vec![]) };
            // (what one drives on is never drawn over: rather nothing, until all that lies beside it is there. A level may be missing
            // altogether: there too it counts whether all four of the finest are there)
            if all || !here || over.contains(&k) && (bare || have(k)) { out.extend(by); whole &= all } else { mine[i] = true }
        }
        if mine.contains(&true) { out.push((id, mine)) }
        (here || whole, out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::index::Whole;
    #[test]
    fn it_is_as_high_as_its_triangles() {
        // twenty metres a square, a little askew, on a slope that is bent in every square
        let q = 20.0;
        let at = (0..(QUADS + 3) * (QUADS + 3)).map(|n| { let (c, r) = ((n % (QUADS + 3)) as f32 - 1.0, (n / (QUADS + 3)) as f32 - 1.0); [c * q + r * 0.1, c * 2.0 + (n % 2) as f32, r * q - c * 0.1] }).collect();
        let l = Lie { at };
        let p = |c: usize, r: usize| l.at[(r + 1) * (QUADS + 3) + c + 1].map(f64::from);
        for (c, r) in [(0, 0), (7, 11), (47, 3), (48, 48)] { let a = p(c, r); assert!((l.height(a[0], a[2]).unwrap() - a[1]).abs() < 1e-3) }
        let (a, b, c) = (p(5, 5), p(6, 5), p(5, 6));
        let m = [0, 1, 2].map(|i| (a[i] + b[i] + c[i]) / 3.0);
        assert!((l.height(m[0], m[2]).unwrap() - m[1]).abs() < 1e-3);
        assert!(l.height(-5.0, 100.0).is_none() && l.height(100.0, 48.0 * 20.0 + 5.0).is_none());
    }
    #[test]
    fn the_maps_own_ground_ends_as_high_as_what_is_past_it() {
        // a flat tile ten metres up, with ground four metres lower to the north of it, and nothing to the south
        let b = tile_bounds(14, 4000, 6000);
        let anchor = Anchor::new(b[0], b[3], 0.0);
        let f = TileFrame { bounds: b, anchor };
        const D: usize = 512;
        let mut dem = Raster { w: D, h: D, data: vec![10.0; D * D] };
        let n = tile_bounds(14, 4000, 5999);
        let g = TileFrame { bounds: n, anchor };
        let at = (0..(QUADS + 3) * (QUADS + 3)).map(|i| {
            // (`to_enu` holds what is outside at its edge, and the ring round it is not asked for here)
            let (c, r) = (((i % (QUADS + 3)) as f64 - 1.0) / QUADS as f64, ((i / (QUADS + 3)) as f64 - 1.0) / QUADS as f64);
            let p = g.to_enu(c, r, 6.0);
            [p[0] as f32, p[2] as f32, -p[1] as f32]
        }).collect();
        let seam = [((0, -1), Arc::new(Lie { at }))];
        let mut m = Box::pin(meet(&mut dem, &f, &seam));
        while std::future::Future::poll(m.as_mut(), &mut std::task::Context::from_waker(std::task::Waker::noop())).is_pending() {}
        drop(m);
        let row = |r: usize| dem.data[r * D + 100];
        assert!((row(0) - 6.0).abs() < 0.02, "{}", row(0));
        assert!((1..40).all(|r| row(r) >= row(r - 1) - 1e-3 && row(r) - row(r - 1) < 0.7), "a step");
        assert!(row(40) == 10.0 && row(D - 1) == 10.0);
    }
    #[test]
    fn one_goes_on_over_the_finest_there_is() {
        // its four quarters are there, and nothing under them
        assert_eq!(open(&small(&[]), 0.0, 0.0, 1e9).count(), 4);
        // and under one of them all that the map has itself
        let own = small(&kids((13, 2000, 3000)));
        assert_eq!(open(&own, 0.0, 0.0, 1e9).count(), 3);
        // to the east and the south of its last one lies ground of the level over it, and to the west of the first nothing at all
        assert_eq!(seam(&own, (4001, 6001)).unwrap(), [((1, -1), (13, 2001, 3000)), ((1, 0), (13, 2001, 3000)), ((-1, 1), (13, 2000, 3001)), ((0, 1), (13, 2000, 3001)), ((1, 1), (13, 2001, 3001))]);
        assert_eq!(seam(&own, (4000, 6000)).unwrap(), []);
    }
    /// two levels round a map whose finest is the third
    fn small(own: &[Id]) -> Whole {
        let e = |z: u32, x: u32, y: u32| serde_json::json!({"z": z, "x": x, "y": y, "dem": {"zmin": 0, "zscale": 1}});
        let mut list = vec![e(12, 1000, 1500)];
        for k in kids((12, 1000, 1500)) { list.push(e(k.0, k.1, k.2)) }
        list.extend(own.iter().map(|k| e(k.0, k.1, k.2)));
        let b = tile_bounds(12, 1000, 1500);
        Whole::read(&serde_json::json!({"zmax": 14, "dir": "pyr", "texture": "jpg", "list": list}), None, &serde_json::Value::Null, &Anchor::new(b[0], b[1], 0.0))
    }
    #[test]
    fn a_quarter_is_drawn_once() {
        let (mut o, ix) = (Outer::default(), small(&[]));
        let all = o.wanted(&ix, [0.0; 3]).unwrap();
        assert_eq!(all.len(), 5);
        assert!(o.wanted(&ix, [10.0; 3]).is_none());
        let none = BTreeSet::new();
        let top = (12, 1000, 1500);
        assert_eq!(o.shown(&ix, |_| false, &none, true), []);
        // the coarse one alone, then with one of its four, then not at all
        assert_eq!(o.shown(&ix, |i| i == top, &none, true), [(top, [true; 4])]);
        assert_eq!(o.shown(&ix, |i| i == top || i == (13, 2001, 3000), &none, true), [((13, 2001, 3000), [true; 4]), (top, [true, false, true, true])]);
        assert_eq!(o.shown(&ix, |_| true, &none, true).len(), 4);
        // a tile one drives on takes its quarter from the one over it, and nothing coarser is drawn there
        let near = BTreeSet::from([(4000, 6001)]);
        let s = o.shown(&ix, |_| true, &near, true);
        assert!(s.contains(&((13, 2000, 3000), [true, true, false, true])) && s.len() == 4);
        assert_eq!(o.shown(&ix, |i| i == top, &near, true), [(top, [false, true, true, true])]);
        // (and where the one between is not there: nothing, or the coarse one over it)
        let deep = BTreeSet::from([(4000, 6001), (4002, 6000)]);
        assert_eq!(o.shown(&ix, |i| i == top, &deep, true), [(top, [false, false, true, true])]);
        assert_eq!(o.shown(&ix, |i| i == top, &deep, false), [(top, [true; 4])]);
        assert_eq!(above(&ix, (4000, 6001)).collect::<Vec<_>>(), [(13, 2000, 3000), top]);
        // (all of the finest there, and the one between not)
        let four = BTreeSet::from(kids((13, 2000, 3000)).map(|k| (k.1, k.2)));
        assert_eq!(o.shown(&ix, |i| i == top, &four, false), [(top, [false, true, true, true])]);
        // from far off nothing is taken apart
        assert_eq!(o.wanted(&ix, [5e5, 0.0, 0.0]).unwrap(), [top]);
        assert_eq!(o.shown(&ix, |_| true, &none, true), [(top, [true; 4])]);
    }
}
