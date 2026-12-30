//! The ground past where the finest tiles are drawn, out to the haze (world/outerground.ts, lod/pyramidstream.ts): the
//! coarser levels of the map's own tiles, joined with those that were baked round the map. Here is which of them are wanted
//! from a place, and which quarters of which are drawn, so that there is never a hole and never two on one place; and, for
//! whoever goes on past the map's own ground, how high it lies (`Lie`): the world has no edge there.
use crate::files::breath;
use piedmont_core::{geo::{tile_bounds, Anchor, TileFrame}, pack, terrain::{heights_slowly, Raster}};
use serde_json::Value;
use std::{collections::{BTreeMap, BTreeSet}, sync::Arc};

/// level, column and row
pub type Id = (u32, u32, u32);
/// Somebody who looks at the ground: where from, metres east and south, how high over it, and how fast they go east and south, m/s.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Look { pub at: [f64; 2], pub up: f64, pub vel: [f64; 2] }
/// s: where somebody will be by then counts as well as where they are; and how much a metre counts that they fly until then
const SOON: [f64; 4] = [1.5, 3.0, 6.0, 12.0];
const FLOWN: f64 = 0.35;
impl Look {
    pub fn still(at: [f64; 2], up: f64) -> Look { Look { at, up, vel: [0.0; 2] } }
    pub fn speed(&self) -> f64 { self.vel[0].hypot(self.vel[1]) }
    /// The least of `off` over all places they come by, each as much more as it is far to fly there: for who stands still, what it is here.
    fn least(&self, off: impl Fn([f64; 2]) -> f64) -> f64 {
        let v = self.speed();
        if v < 1.0 { return off(self.at) }
        SOON.iter().map(|t| off([0, 1].map(|i| self.at[i] + self.vel[i] * t)) + v * t * FLOWN).fold(off(self.at), f64::min)
    }
    /// how soon a square is wanted, in metres: how far off it is, and less where they are on their way to it
    pub fn soon(&self, mid: [f64; 2], half: f64) -> f64 { self.least(|p| crate::site::square(mid, half, p[0], p[1])) }
    /// have they moved, or turned, so little that what was said for them still holds?
    fn same(&self, o: &Look) -> bool { (0..2).all(|i| (self.at[i] - o.at[i]).abs() < 60.0 && (self.vel[i] - o.vel[i]).abs() < 20.0) && (self.up - o.up).abs() < 60.0 }
}
/// `past`: it is not the map's own, and its open water is painted
#[derive(Clone, Debug)]
pub struct Far { pub zmin: f64, pub zscale: f64, pub pack: String, pub photo: Option<String>, pub past: bool, pub mid: [f64; 2], pub half: f64 }
/// `finest`: the level that is not here, for it is what one drives on (site.rs)
/// a tile that is drawn: which of its quarters, north-west, north-east, south-west, south-east, and which finer tiles are left out of them
pub type Drawn = (Id, [bool; 4], Vec<Id>);
/// `wait`: tiles of the finest level that are on the card and are not drawn yet, for what is drawn there cannot leave them out
#[derive(Debug, Default, PartialEq)]
pub struct Shown { pub far: Vec<Drawn>, pub wait: BTreeSet<(u32, u32)> }
/// so many levels below a tile its squares still end where a finer tile does: 48 of them are three to each of sixteen
pub const CUT: u32 = 4;
#[derive(Default)]
pub struct Outer { pub tiles: BTreeMap<Id, Far>, roots: Vec<Id>, /** those that no other lies over, however much coarser */ tops: Vec<Id>, /** all tiles, and whatever lies over one */ holds: BTreeSet<Id>, finest: u32, /** those that are drawn by their quarters at present */ split: BTreeSet<Id>, /** what each of those who look wanted when they were asked last */ asks: Vec<Wants> }
/// `all`: what matters most first, with how much and how soon, m
struct Wants { by: Look, all: Vec<(f64, f64, Id)>, split: BTreeSet<Id> }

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
pub struct Lie { at: Arc<Vec<[f32; 3]>>, /** how many posts there are all round it that are not its own */ ring: usize }
impl Lie {
    pub async fn read(b: Result<Vec<u8>, String>, id: Id, t: &Far, anchor: &Anchor) -> Result<Lie, String> { Ok(Lie { at: Arc::new(posts(&b?, id, t.zmin, t.zscale, anchor).await?.into_iter().map(|p| p.map(|v| v as f32)).collect()), ring: 1 }) }
    /// out of its own posts alone
    pub fn of(at: Arc<Vec<[f32; 3]>>) -> Lie { Lie { at, ring: 0 } }
    /// how high it is at a place, if that is on this tile
    pub fn height(&self, x: f64, z: f64) -> Option<f64> {
        let p = |i: usize, k: usize| self.at[(k + self.ring) * (QUADS + 1 + 2 * self.ring) + i + self.ring].map(f64::from);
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
impl Outer {
    /// The tiles that are the finest there are of some of their ground, which is not the map's own (`own`: has it that one?): one goes on over these.
    pub fn rim(&self, own: impl Fn((u32, u32)) -> bool) -> Vec<Id> {
        let mut v: Vec<Id> = self.tiles.keys().filter(|id| kids(**id).iter().any(|k| if k.0 == self.finest { !own((k.1, k.2)) } else { !self.tiles.contains_key(k) })).copied().collect();
        v.sort_by_key(|id| std::cmp::Reverse(id.0));
        v
    }
    /// the finest of them that a tile of the finest level lies on
    pub fn over(&self, (x, y): (u32, u32)) -> Option<Id> { (1..=self.finest).map(|up| (self.finest - up, x >> up, y >> up)).find(|i| self.tiles.contains_key(i)) }
    /// the level of the tiles one drives on
    pub fn finest(&self) -> u32 { self.finest }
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
        let above = |id: Id| (1..=id.0).map(move |up| (id.0 - up, id.1 >> up, id.2 >> up));
        let tops = tiles.keys().filter(|id| !above(**id).any(|a| tiles.contains_key(&a))).copied().collect();
        let holds = tiles.keys().flat_map(|id| above(*id).chain([*id])).collect();
        Outer { tiles, roots, tops, holds, finest, split: BTreeSet::new(), asks: vec![] }
    }
    /// Somebody new asks, who has nothing yet: what was said to whoever asked before does not count.
    pub fn forget(&mut self) { self.asks.clear(); self.split.clear() }
    /// All that anybody wants who looks, what matters most to any of them first, and how soon each is wanted, m; none: it is what
    /// it was. Who has not moved is not asked again.
    pub fn wanted(&mut self, by: &[Look]) -> Option<Vec<(Id, f64)>> {
        let mut new = self.asks.len() != by.len();
        let mut had = std::mem::take(&mut self.asks);
        had.truncate(by.len());
        for (i, l) in by.iter().enumerate() {
            if had.get(i).is_some_and(|a| a.by.same(l)) { continue }
            new = true;
            let w = self.wants(l, had.get(i).map(|a| &a.split));
            if i < had.len() { had[i] = w } else { had.push(w) }
        }
        self.asks = had;
        if !new { return None }
        self.split = self.asks.iter().flat_map(|a| a.split.iter().copied()).collect();
        let mut most: BTreeMap<Id, (f64, f64)> = BTreeMap::new();
        for (k, d, id) in self.asks.iter().flat_map(|a| &a.all) { let m = most.entry(*id).or_insert((*k, *d)); *m = (m.0.min(*k), m.1.min(*d)) }
        let mut all: Vec<_> = most.into_iter().collect();
        all.sort_by(|a, b| a.1.0.total_cmp(&b.1.0));
        Some(all.into_iter().map(|(id, m)| (id, m.1)).collect())
    }
    /// what one of them wants, who had these taken apart before
    fn wants(&self, l: &Look, was: Option<&BTreeSet<Id>>) -> Wants {
        let (mut all, mut open, mut split) = (vec![], self.roots.clone(), BTreeSet::new());
        while let Some(id) = open.pop() {
            let t = &self.tiles[&id];
            let far = l.least(|p| { let d = [0, 1].map(|i| ((t.mid[i] - p[i]).abs() - t.half).max(0.0)); d[0].hypot(d[1]).hypot(l.up) });
            // (how high they are says how fine it is to be, and not how soon they are there)
            all.push((far / t.half, l.soon(t.mid, t.half), id));
            // (a little more to take one apart than to keep it so)
            if far < 2.0 * t.half * NEAR * if was.is_some_and(|w| w.contains(&id)) { 1.15 } else { 1.0 } && (id.0 + 1 == self.finest || kids(id).iter().any(|k| self.tiles.contains_key(k))) {
                split.insert(id);
                if id.0 + 1 < self.finest { open.extend(kids(id).iter().filter(|k| self.tiles.contains_key(k))) }
            }
        }
        Wants { by: *l, all, split }
    }
    /// all the coarser ones that a tile of the finest level lies on, the finest first
    pub fn above(&self, (x, y): (u32, u32)) -> impl Iterator<Item = Id> + '_ { (1..=self.finest).map(move |up| (self.finest - up, x >> up, y >> up)).filter(|i| self.tiles.contains_key(i)) }
    /// What is drawn. `have`: is it on the card? `near`: the finest ones that are. Wherever anything at all is there to be
    /// drawn exactly one thing is: a quarter is left to what lies below it when that covers all of it. Until then it is drawn
    /// itself, but for the squares over which something finer is there.
    pub fn shown(&self, have: impl Fn(Id) -> bool, near: &BTreeSet<(u32, u32)>) -> Shown {
        let mut over = BTreeSet::new();
        for (x, y) in near { for up in 0..=self.finest { if !over.insert((self.finest - up, x >> up, y >> up)) { break } } }
        let all: Vec<Drawn> = self.tops.iter().flat_map(|r| self.cover(*r, &have, &over)).flat_map(|c| c.1).collect();
        let (fine, far): (Vec<Drawn>, Vec<Drawn>) = all.into_iter().partition(|d| d.0.0 == self.finest);
        let fine: BTreeSet<(u32, u32)> = fine.into_iter().map(|d| (d.0.1, d.0.2)).collect();
        // (one that lies on none of these is not theirs to hide)
        Shown { wait: near.iter().filter(|k| !fine.contains(k) && self.above(**k).next().is_some()).copied().collect(), far }
    }
    /// The tiles that are covered whole, of this one and those below it, and what is drawn for each: this one alone, if it can be.
    fn cover(&self, id: Id, have: &impl Fn(Id) -> bool, over: &BTreeSet<Id>) -> Vec<(Id, Vec<Drawn>)> {
        if id.0 == self.finest { return if over.contains(&id) { vec![(id, vec![(id, [true; 4], vec![])])] } else { vec![] } }
        let (here, ks) = (have(id), kids(id));
        let mut by = ks.map(|k| if over.contains(&k) || self.holds.contains(&k) && (!here || self.split.contains(&id)) { self.cover(k, have, over) } else { vec![] });
        let whole = [0, 1, 2, 3].map(|i| by[i].len() == 1 && by[i][0].0 == ks[i]);
        if !here && whole.contains(&false) { return by.into_iter().flatten().collect() }
        let (mut out, mut cut) = (vec![], vec![]);
        for (i, b) in by.iter_mut().enumerate() { for (k, d) in b.drain(..) {
            if whole[i] { out.extend(d) } else if k.0 <= id.0 + CUT { cut.push(k); out.extend(d) }
        } }
        if whole.contains(&false) { out.push((id, whole.map(|w| !w), cut)) }
        vec![(id, out)]
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn it_is_as_high_as_its_triangles() {
        // twenty metres a square, a little askew, on a slope that is bent in every square
        let q = 20.0;
        let at = (0..(QUADS + 3) * (QUADS + 3)).map(|n| { let (c, r) = ((n % (QUADS + 3)) as f32 - 1.0, (n / (QUADS + 3)) as f32 - 1.0); [c * q + r * 0.1, c * 2.0 + (n % 2) as f32, r * q - c * 0.1] }).collect();
        let l = Lie { at: Arc::new(at), ring: 1 };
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
        let seam = [((0, -1), Arc::new(Lie { at: Arc::new(at), ring: 1 }))];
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
        let o = small();
        // its four quarters are there, and nothing under them
        assert_eq!(o.rim(|_| false).len(), 4);
        // and under one of them all that the map has itself
        assert_eq!(o.rim(|k| k.0 / 2 == 2000 && k.1 / 2 == 3000).len(), 3);
    }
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
        let here = |at: f64| [Look::still([at, 0.0], 0.0)];
        let all = o.wanted(&here(0.0)).unwrap();
        assert_eq!(all.len(), 5);
        assert!(o.wanted(&here(10.0)).is_none());
        // (another scene of the same map, where nobody has moved)
        o.forget();
        assert_eq!(o.wanted(&here(0.0)).unwrap(), all);
        let none = BTreeSet::new();
        let top = (12, 1000, 1500);
        let far = |o: &Outer, have: &dyn Fn(Id) -> bool| o.shown(have, &none).far;
        assert_eq!(far(&o, &|_| false), []);
        // the coarse one alone, then with one of its four, then not at all
        assert_eq!(far(&o, &|i| i == top), [(top, [true; 4], vec![])]);
        assert_eq!(far(&o, &|i| i == top || i == (13, 2001, 3000)), [((13, 2001, 3000), [true; 4], vec![]), (top, [true, false, true, true], vec![])]);
        assert_eq!(far(&o, &|_| true).len(), 4);
        // a tile one drives on takes its quarter from the one over it, and nothing coarser is drawn there
        let near = BTreeSet::from([(4000, 6001)]);
        let s = o.shown(|_| true, &near);
        assert!(s.far.contains(&((13, 2000, 3000), [true, true, false, true], vec![])) && s.far.len() == 4 && s.wait.is_empty());
        // (and where the one between is not there, out of the coarse one over that)
        assert_eq!(o.shown(|i| i == top, &near), Shown { far: vec![(top, [true; 4], vec![(14, 4000, 6001)])], wait: none.clone() });
        let deep = BTreeSet::from([(4000, 6001), (4002, 6000)]);
        assert_eq!(o.shown(|i| i == top, &deep), Shown { far: vec![(top, [true; 4], vec![(14, 4000, 6001), (14, 4002, 6000)])], wait: none.clone() });
        assert_eq!(o.above((4000, 6001)).collect::<Vec<_>>(), [(13, 2000, 3000), top]);
        // (all of the finest there, and the one between not)
        let four = BTreeSet::from(kids((13, 2000, 3000)).map(|k| (k.1, k.2)));
        assert_eq!(o.shown(|i| i == top, &four), Shown { far: vec![(top, [false, true, true, true], vec![])], wait: none.clone() });
        // from far off nothing is taken apart
        assert_eq!(o.wanted(&here(5e5)).unwrap().iter().map(|w| w.0).collect::<Vec<_>>(), [top]);
        // (but for somebody else, who stands here: kept while any of them needs it, and as soon as the soonest does)
        let two = [here(5e5)[0], here(0.0)[0]];
        assert_eq!(o.wanted(&two).unwrap(), all);
        assert!(o.wanted(&two).is_none());
        assert_eq!(o.wanted(&here(5e5)).unwrap().len(), 1);
        assert_eq!(o.shown(|_| true, &none).far, [(top, [true; 4], vec![])]);
        // (and what is there is drawn also where nobody wants it any more and the coarse one is gone)
        assert_eq!(o.shown(|i| i == (13, 2001, 3000), &none).far, [((13, 2001, 3000), [true; 4], vec![])]);
    }
    #[test]
    fn what_one_flies_to_is_wanted_sooner() {
        let l = Look { at: [0.0; 2], up: 100.0, vel: [300.0, 0.0] };
        let (ahead, beside, behind) = (l.soon([3000.0, 0.0], 500.0), l.soon([0.0, 3000.0], 500.0), l.soon([-3000.0, 0.0], 500.0));
        // (in six seconds they have flown 1800 m, and 700 are left)
        assert_eq!((ahead, beside, behind), (700.0 + 1800.0 * FLOWN, 2500.0, 2500.0));
        assert_eq!(Look::still([0.0; 2], 100.0).soon([3000.0, 0.0], 500.0), 2500.0);
        assert_eq!(l.soon([0.0, 0.0], 500.0), 0.0);
    }
    /// Six levels with some of them missing here and there. Whatever has come and whatever has not, wherever anything of a
    /// place is there exactly one thing is drawn; and nothing fine waits unless what is drawn there is far coarser.
    #[test]
    fn no_network_makes_a_hole() {
        let mut luck = 7u32;
        let mut dice = |n: u32| { luck = luck.wrapping_mul(1_664_525).wrapping_add(1_013_904_223); (luck >> 16) % n };
        let e = |(z, x, y): Id| serde_json::json!({"z": z, "x": x, "y": y, "dem": {"zmin": 0, "zscale": 1}});
        const Z: u32 = 14;
        const N: u32 = 6;
        let (cx, cy) = (62u32, 93u32);
        let b = tile_bounds(Z - N, cx, cy);
        for map in 0..12 {
            let mut list = vec![];
            for z in Z - N..Z { let s = 1 << (z - (Z - N)); for y in 0..s { for x in 0..s { if map == 0 || dice(12) > 0 { list.push(e((z, cx * s + x, cy * s + y))) } } } }
            let mut o = Outer::read(&serde_json::json!({"zmax": Z, "dir": "pyr", "texture": "jpg", "list": list}), None, &Anchor::new(b[0], b[3], 0.0));
            let far: Vec<Id> = o.tiles.keys().copied().collect();
            let side = 1 << N;
            for _ in 0..40 {
                o.forget();
                o.wanted(&[Look { at: [f64::from(dice(40)) * 1500.0, f64::from(dice(40)) * 1500.0], up: f64::from(dice(3)) * 800.0, vel: [f64::from(dice(3)) * 200.0, 0.0] }]);
                let (some, few) = (1 + dice(9), 1 + dice(30));
                let have: BTreeSet<Id> = far.iter().copied().filter(|_| dice(10) < some).collect();
                let near: BTreeSet<(u32, u32)> = (0..side * side).map(|i| (cx * side + i % side, cy * side + i / side)).filter(|_| dice(40) < few).collect();
                let s = o.shown(|i| have.contains(&i), &near);
                assert!(s.far.iter().all(|d| have.contains(&d.0) && d.2.iter().all(|c| c.0 <= d.0.0 + CUT)));
                for (x, y) in (0..side * side).map(|i| (cx * side + i % side, cy * side + i / side)) {
                    let on = |i: &Id| { let up = Z - i.0; (i.1, i.2) == (x >> up, y >> up) };
                    let by: Vec<_> = s.far.iter().filter(|(i, q, cut)| on(i) && { let up = Z - i.0; q[((y >> (up - 1) & 1) * 2 + (x >> (up - 1) & 1)) as usize] } && !cut.iter().any(on)).collect();
                    let fine = near.contains(&(x, y));
                    let any = fine || o.above((x, y)).any(|i| have.contains(&i));
                    assert_eq!(by.len() + usize::from(fine && !s.wait.contains(&(x, y))), usize::from(any), "{map} {x} {y}: {by:?}");
                    assert!(!s.wait.contains(&(x, y)) || by[0].0.0 + CUT < Z);
                }
            }
        }
    }
}
