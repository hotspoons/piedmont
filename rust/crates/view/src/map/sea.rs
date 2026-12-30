//! The sea and every tidal river on the map, from the heights the map has (`game/map/mapsea.ts`). The bake lists streams
//! and ponds; tidal water is in no list. So the waterline is traced in the ground's own tiles, at the level that suits
//! the picture. Each tile says how low its ground goes, and one that stays above the sea is never asked for.
use super::cells::{Box4, Cell, WATER};
use piedmont_core::{geo::{tile_bounds, Anchor, TileFrame}, pack, terrain::{heights_slowly, Raster}};
use piedmont_engine::{files::breath, round::Round};
use piedmont_render::{Mesh, Patch, Sheet};
use serde_json::Value;

/// m: ground lower than this is under a sea that stands at its level (world/channels.ts, seaLine)
const LINE: f64 = 0.25;
/// no more tiles than this in one picture: past it, a coarser level
const MOST: usize = 20;
/// low ground of fewer samples than this is a cellar or a pit, and no sea
const SPECK: usize = 12;
/// open water is in pieces no longer than this, so that a straight edge stays on a curved earth
const RUN: usize = 32;

/// `bare`: the ground without what was graded over it: water goes on under a bridge
#[derive(Clone, Debug)]
pub struct Tile { pub id: (u32, u32, u32), code: [f64; 2], bare: Option<[f64; 2]>, pub seen: Box4 }
#[derive(Clone, Debug, Default)]
pub struct Sea { pub dir: String, pub tiles: Vec<Tile>, /** how far apart a level's samples are, m, and its tiles by where they are */ step: Vec<(u32, f64, Round<usize>)> }
impl Sea {
    pub fn read(dir: &str, list: &[Value], anchor: &Anchor) -> Sea {
        let code = |v: &Value| Some([v["zmin"].as_f64()?, v["zscale"].as_f64()?]);
        let mut s = Sea { dir: dir.into(), ..Sea::default() };
        for t in list.iter().filter(|t| t["empty"] != true) {
            let (Some(dem), bare) = (code(&t["dem"]), code(&t["bare"])) else { continue };
            let n = |k: &str| t[k].as_u64().unwrap_or(0) as u32;
            let id @ (z, x, y) = (n("z"), n("x"), n("y"));
            let b = tile_bounds(z, x, y);
            let p = [[b[0], b[1]], [b[2], b[1]], [b[0], b[3]], [b[2], b[3]]].map(|[lon, lat]| anchor.to_local(lon, lat, 0.0));
            let of = |i: usize, f: fn(f64, f64) -> f64| p.iter().map(|p| p[i]).reduce(f).unwrap();
            let seen = [of(0, f64::min), of(1, f64::min), of(0, f64::max), of(1, f64::max)];
            if !s.step.iter().any(|l| l.0 == z) { s.step.push((z, (seen[3] - seen[1]) / 512.0, Round::default())) }
            if dem[0].min(bare.map_or(f64::INFINITY, |b| b[0])) < LINE { s.tiles.push(Tile { id, code: dem, bare, seen }) }
        }
        s.step.sort_unstable_by_key(|l| l.0);
        for l in &mut s.step { l.2 = Round::new(s.tiles.iter().enumerate().filter(|t| t.1.id.0 == l.0).map(|(i, t)| { let b = t.seen; (i, [(b[0] + b[2]) / 2.0, (b[1] + b[3]) / 2.0], (b[2] - b[0]).max(b[3] - b[1]) / 2.0) })) }
        s
    }
    /// the tiles with sea in them for a picture that has so many dots to a metre: the coarsest whose sample is no more than two dots, and coarser still if that is too many
    pub fn want(&self, b: Box4, scale: f64) -> Vec<usize> {
        let mut k = self.step.iter().position(|l| l.1 * scale <= 2.0).unwrap_or(self.step.len().saturating_sub(1));
        loop {
            let Some((_, _, near)) = self.step.get(k) else { return vec![] };
            let v: Vec<usize> = near.touch([b[0], b[1]], [b[2], b[3]]).into_iter().map(|i| (i, &self.tiles[i])).filter(|(_, t)| t.seen[0] < b[2] && t.seen[2] > b[0] && t.seen[1] < b[3] && t.seen[3] > b[1]).map(|t| t.0).collect();
            if v.len() <= MOST || k == 0 { return v }
            k -= 1;
        }
    }
    pub fn file(&self, i: usize) -> String { let (z, x, y) = self.tiles[i].id; format!("{}/{z}/{x}_{y}.pack", self.dir) }
}
/// `map`: outside of it its last heights are drawn out for ever, and would be a sea with square corners
pub async fn build(bytes: &[u8], t: &Tile, anchor: Anchor, map: Box4) -> Result<Cell, String> {
    let (png, code) = match (pack::file(bytes, "bare.png"), t.bare) { (Some(p), Some(c)) => (p, c), _ => (pack::file(bytes, "dem.png").ok_or("it has no heights")?, t.code) };
    let mut g = heights_slowly(png, code[0], code[1], breath).await?;
    breath().await;
    let (z, x, y) = t.id;
    let f = TileFrame { bounds: tile_bounds(z, x, y), anchor };
    let at = |u: f64, v: f64| { let p = f.to_enu(u, v, 0.0); [p[0], p[1]] };
    let s = t.seen;
    if !(s[0] >= map[0] && s[1] >= map[1] && s[2] <= map[2] && s[3] <= map[3]) {
        for r in 0..g.h {
            for c in 0..g.w {
                let i = r * g.w + c;
                if f64::from(g.data[i]) >= LINE { continue }
                let p = at((c as f64 + 0.5) / g.w as f64, (r as f64 + 0.5) / g.h as f64);
                if p[0] < map[0] || p[0] > map[2] || p[1] < map[1] || p[1] > map[3] { g.data[i] = 2.0 * LINE as f32 - g.data[i] + 0.01 }
            }
            if r % 16 == 15 { breath().await }
        }
    }
    let mid = [(s[0] + s[2]) / 2.0, (s[1] + s[3]) / 2.0];
    let fills = wet(&g, LINE as f32, &at, mid).await;
    Ok(Cell { mid, own: s, reach: s, sheet: Sheet { fills, ..Sheet::default() }, names: vec![], places: vec![] })
}
/// The ground under `line`, as triangles: the shore runs between the samples, where the ground crosses it. `at` takes a
/// share of the picture, from its north-west, to metres.
pub async fn wet(g: &Raster, line: f32, at: &(dyn Fn(f64, f64) -> [f64; 2] + Sync), mid: [f64; 2]) -> Mesh<Patch> {
    let (w, h, z) = (g.w, g.h, &g.data);
    let mut wet: Vec<bool> = z.iter().map(|z| *z < line).collect();
    let mut m = Mesh::default();
    if w < 2 || h < 2 || !wet.contains(&true) { return m }
    dry_specks(&mut wet, w, h);
    breath().await;
    // a tile's outer samples are its very edge, and the ones between are the middles of theirs: tiles meet
    let share = |c: f64, n: usize| { let e = |i: usize| if i == 0 { 0.0 } else if i >= n - 1 { 1.0 } else { (i as f64 + 0.5) / n as f64 }; let i = c as usize; let t = c - i as f64; if t > 0.0 { e(i) * (1.0 - t) + e(i + 1) * t } else { e(i) } };
    let mut fan = |p: &[[f64; 2]]| {
        let k = m.v.len() as u32;
        m.v.extend(p.iter().map(|p| { let q = at(share(p[0], w), share(p[1], h)); Patch { at: [(q[0] - mid[0]) as f32, (q[1] - mid[1]) as f32], kind: WATER } }));
        for i in 2..p.len() as u32 { m.i.extend([k, k + i - 1, k + i]) }
    };
    let mut full = vec![false; w * h];
    for r in 0..h - 1 {
        for c in 0..w - 1 {
            let i = r * w + c;
            let corners = [(c, r, i), (c + 1, r, i + 1), (c + 1, r + 1, i + w + 1), (c, r + 1, i + w)];
            let on = corners.iter().filter(|k| wet[k.2]).count();
            if on == 4 { full[i] = true; continue }
            if on == 0 { continue }
            let (mut p, mut n) = ([[0.0; 2]; 8], 0);
            for k in 0..4 {
                let (a, b) = (corners[k], corners[(k + 1) % 4]);
                let f = |q: (usize, usize, usize)| [q.0 as f64, q.1 as f64];
                if wet[a.2] { p[n] = f(a); n += 1 }
                if wet[a.2] != wet[b.2] {
                    // where it crosses; about the middle beside a speck that was let go, which is as low as the water
                    let d = z[b.2] - z[a.2];
                    let t = if d.abs() > 1e-6 { f64::from((line - z[a.2]) / d) } else { 0.5 };
                    let t = if (0.0..=1.0).contains(&t) { t } else { 0.5 };
                    let (a, b) = (f(a), f(b));
                    p[n] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
                    n += 1;
                }
            }
            fan(&p[..n]);
        }
        if r % 16 == 15 { breath().await }
    }
    // open water in as few pieces as will do, each a hair into the next
    for r in 0..h - 1 {
        for c in 0..w - 1 {
            if !full[r * w + c] { continue }
            let c1 = (c..(c + RUN).min(w - 1)).find(|q| !full[r * w + q]).unwrap_or((c + RUN).min(w - 1));
            let r1 = (r + 1..(r + RUN).min(h - 1)).find(|q| full[q * w + c..q * w + c1].contains(&false)).unwrap_or((r + RUN).min(h - 1));
            for q in r..r1 { full[q * w + c..q * w + c1].fill(false) }
            let (e, s) = ((c1 as f64 + 0.02).min((w - 1) as f64), (r1 as f64 + 0.02).min((h - 1) as f64));
            fan(&[[c as f64, r as f64], [e, r as f64], [e, s], [c as f64, s]]);
        }
        if r % 16 == 15 { breath().await }
    }
    m
}
/// low spots of a few samples are dry, unless they run off the edge into the next tile
fn dry_specks(wet: &mut [bool], w: usize, h: usize) {
    let (mut seen, mut open, mut few) = (vec![false; wet.len()], vec![], vec![]);
    for s in 0..wet.len() {
        if !wet[s] || seen[s] { continue }
        few.clear();
        let (mut count, mut edge) = (0, false);
        open.push(s);
        seen[s] = true;
        while let Some(i) = open.pop() {
            let (c, r) = (i % w, i / w);
            count += 1;
            if count <= SPECK { few.push(i) }
            edge |= c == 0 || r == 0 || c == w - 1 || r == h - 1;
            for (there, k) in [(c > 0, i.wrapping_sub(1)), (c < w - 1, i + 1), (r > 0, i.wrapping_sub(w)), (r < h - 1, i + w)] { if there && wet[k] && !seen[k] { seen[k] = true; open.push(k) } }
        }
        if count < SPECK && !edge { for i in &few { wet[*i] = false } }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use piedmont_engine::files::Work;
    #[test]
    fn a_shore_runs_where_the_ground_crosses_the_line() {
        // ground that rises to the east from two metres under the line, and a pit in the hill
        let mut data: Vec<f32> = (0..64 * 64).map(|i| (i % 64) as f32 * 0.1 - 2.0).collect();
        data[30 * 64 + 50] = -5.0;
        let m = Work::new(None, move |_| async move { wet(&Raster { w: 64, h: 64, data }, 0.0, &|u, v| [u * 640.0, -v * 640.0], [0.0; 2]).await }).make(Ok(vec![])).finish();
        let east = m.v.iter().map(|p| p.at[0]).fold(0.0, f32::max);
        assert!((east - 205.0).abs() < 1.0, "{east}");
        let area: f32 = m.i.chunks(3).map(|t| { let p = [0, 1, 2].map(|i| m.v[t[i] as usize].at); ((p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1])).abs() / 2.0 }).sum();
        assert!((area / (205.0 * 640.0) - 1.0).abs() < 0.01, "{area}");
    }
}
