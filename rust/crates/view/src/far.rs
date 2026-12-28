//! The ground past the tiles one drives on, out to the haze: which of it is asked for, and how a tile of it is made. What
//! is chosen is chosen in the engine (outer.rs).
use crate::dress::{photograph, Made};
use piedmont_core::{geo::{tile_bounds, Anchor}, ktx2, pack, terrain::heights_slowly};
use piedmont_engine::{files::{breath, doing, Files, Work}, outer::{Far, Id}, site::Site};
use piedmont_render::{way, Corner, Form, Gpu, Photo, Scene, QUADS};
use std::collections::BTreeSet;

/// how many are asked for at a time, and while how much of the near ground is still being made
const AHEAD: usize = 6;
const BUSY: usize = 3;
#[derive(Default)]
pub(crate) struct Fars { wanted: Vec<Id>, asked: BTreeSet<Id>, have: BTreeSet<Id>, /** would not load */ broken: BTreeSet<Id>, /** what is drawn is to be thought over */ stale: bool, near: BTreeSet<(u32, u32)> }
impl Fars {
    pub fn waiting(&self) -> usize { self.asked.len() }
    pub fn done(&self) -> usize { self.have.len() }
    /// `near`: the tiles one drives on that are on the card; `busy`: how many more are being made; `up`: how high over the ground one is, m
    #[allow(clippy::too_many_arguments)]
    pub fn sync(&mut self, scene: &mut Scene, site: &mut Site, files: &mut dyn Files<Made>, near: impl Iterator<Item = (u32, u32)>, busy: usize, up: f64, all: bool) {
        let [x, z] = site.last();
        if let Some(w) = site.outer.wanted([x, z, up]) { self.wanted = w; self.stale = true }
        let near: BTreeSet<_> = near.collect();
        if near != self.near { self.near = near; self.stale = true }
        for id in &self.wanted {
            if !all && (self.asked.len() >= AHEAD || busy > BUSY) { break }
            if self.have.contains(id) || self.asked.contains(id) || self.broken.contains(id) { continue }
            self.asked.insert(*id);
            let (id, t, anchor) = (*id, site.outer.tiles[id].clone(), site.anchor);
            files.want(Work::new(Some(t.pack.clone()), move |b| async move { doing("far ground"); Made::Land(id, land(b, id, &t, &anchor).await.map(|l| (l, t.photo))) }));
        }
        if self.stale && (self.asked.is_empty() || !all) {
            self.stale = false;
            // (what is not wanted any more stays until what takes its place is there)
            if self.asked.is_empty() { let w: BTreeSet<_> = self.wanted.iter().copied().collect(); self.have.retain(|i| w.contains(i)); scene.keep_far(|i| w.contains(&i)) }
            scene.show_far(site.outer.shown(|i| self.have.contains(&i), &self.near));
        }
    }
    /// the shape of one is here: now its photograph is asked for
    pub fn land(&mut self, id: Id, l: Result<(Vec<Corner>, Option<String>), String>, form: Form, files: &mut dyn Files<Made>) {
        match l {
            Ok((ground, photo)) => files.want(Work::new(photo, move |b| async move { doing("photograph"); Made::Far(id, ground, photograph(b, form).await) })),
            Err(_) => { self.asked.remove(&id); self.broken.insert(id); }
        }
    }
    pub fn put(&mut self, g: &Gpu, scene: &mut Scene, id: Id, ground: &[Corner], photo: &Photo) { self.asked.remove(&id); scene.put_far(g, id, ground, photo); self.have.insert(id); self.stale = true }
}

/// Its corners: the posts of all four quarters row by row, and then for each quarter the foot of the wall that hangs
/// from its edge, as `piedmont_render` counts them (`far_idx`).
async fn land(b: Result<Vec<u8>, String>, (z, x, y): Id, t: &Far, anchor: &Anchor) -> Result<Vec<Corner>, String> {
    let b = b?;
    let dem = heights_slowly(pack::file(&b, "dem.png").ok_or("no dem.png")?, t.zmin, t.zscale, breath).await?;
    drop(b);
    breath().await;
    let [w, s, e, n] = tile_bounds(z, x, y);
    // between the four dots round it
    let height = |u: f64, v: f64| {
        let of = |t: f64, n: usize| { let p = (t * n as f64 - 0.5).clamp(0.0, (n - 1) as f64); let i = (p as usize).min(n.max(2) - 2); (i, p - i as f64) };
        let ((i, a), (k, b)) = (of(u, dem.w), of(v, dem.h));
        let h = |i: usize, k: usize| f64::from(dem.data[k.min(dem.h - 1) * dem.w + i.min(dem.w - 1)]);
        (h(i, k) * (1.0 - a) + h(i + 1, k) * a) * (1.0 - b) + (h(i, k + 1) * (1.0 - a) + h(i + 1, k + 1) * a) * b
    };
    const N: usize = QUADS as usize;
    let mut at: Vec<[f64; 3]> = Vec::with_capacity((N + 3) * (N + 3));
    // (one more all round, for the slopes at the edge)
    for r in 0..N + 3 { for c in 0..N + 3 {
        let (u, v) = ((c as f64 - 1.0) / N as f64, (r as f64 - 1.0) / N as f64);
        let p = anchor.to_local(w + (e - w) * u, n + (s - n) * v, height(u.clamp(0.0, 1.0), v.clamp(0.0, 1.0)));
        at.push([p[0], p[2], -p[1]]);
    } if r % 8 == 7 { breath().await } }
    let sub = |a: [f64; 3], b: [f64; 3]| [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    let mut out: Vec<Corner> = Vec::with_capacity((N + 1) * (N + 1) + 8 * N);
    for r in 0..=N { for c in 0..=N {
        let i = (r + 1) * (N + 3) + c + 1;
        let (a, b) = (sub(at[i + N + 3], at[i - N - 3]), sub(at[i + 1], at[i - 1]));
        let k = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
        let l = k.iter().map(|v| v * v).sum::<f64>().sqrt().max(1e-9);
        let mut n = way(k.map(|v| (v / l) as f32));
        // (it is far ground, and open water is painted on what is not the map's own: shaders/ground.wgsl)
        n[3] = if t.past { i16::MAX } else { i16::MAX / 2 };
        out.push(Corner { at: at[i].map(|v| v as f32), n, uv: [c as f32 / N as f32, r as f32 / N as f32] });
    } }
    breath().await;
    // deep enough for what a neighbour of another level may differ by
    let deep = ((at[N + 3 + N + 1][0] - at[N + 3 + 1][0]).abs() * 0.02).min(400.0) as f32 + 5.0;
    for q in 0..4 { for i in piedmont_render::far_rim(q) { let mut c = out[i as usize]; c.at[1] -= deep; out.push(c) } }
    Ok(out)
}

/// a photograph out of its file, as this card takes it; one that cannot be read has no sizes
pub(crate) async fn packed(b: &[u8], form: Form) -> Option<Photo> {
    let all = ktx2::read(b, breath).await.ok()?;
    // (a card takes only whole blocks)
    let form = if all[0].size.iter().all(|s| s % 4 == 0) { form } else { Form::Dots };
    let mut levels = Vec::with_capacity(all.len());
    for l in all {
        let rgba = match form { Form::Dots => l.dots(), Form::Etc => l.blocks.iter().flat_map(ktx2::Block::etc).collect(), Form::Bc => l.blocks.iter().flat_map(ktx2::Block::bc1).collect() };
        levels.push(piedmont_render::Level { size: l.size, rgba });
        breath().await;
    }
    Some(Photo { form, levels })
}
