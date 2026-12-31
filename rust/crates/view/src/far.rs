//! The ground past the tiles one drives on, out to the haze: which of it is asked for, and how a tile of it is made. What
//! is chosen is chosen in the engine (outer.rs).
use crate::{dress::{photograph, Made}, trees::{trunks, woods, Grove}};
use piedmont_core::{geo::Anchor, ktx2, pack, terrain::bytes_slowly};
use piedmont_engine::{files::{breath, doing, Files, Work}, site::Crowns, outer::{posts, Far, Id, Lie, Look}, site::Site, solid::{Yonder, SPREAD}};
use piedmont_render::{way, Corner, Form, Gpu, Photo, Scene, Tree, QUADS};
use std::{collections::{BTreeMap, BTreeSet}, sync::Arc};

/// the shape of a tile, and the trees that stand on each of its quarters; none: nobody looked for any
pub type Shape = (Vec<Corner>, Option<[Vec<Tree>; 4]>);

/// how many are asked for at a time
const AHEAD: usize = 8;
/// after so many pictures one that failed is asked for again, the last of these over and over
const AGAIN_AT: [u32; 4] = [30, 120, 360, 900];
/// What a metre counts of a tile over which something coarser is drawn already; with nothing there it comes before all. It is four
/// finest tiles in one, with their woods, for a fifth of the bytes: where the network is slow it is what there is to be seen.
const COVERED: f64 = 0.3;
/// m round the place somebody flies to: what lies under the fine tiles there is asked for before all others
const UNDER: f64 = 1500.0;
#[derive(Default)]
pub(crate) struct Fars { /** the map was told that somebody new asks */ begun: bool, /** and how soon, m */ wanted: Vec<(Id, f64)>, asked: BTreeSet<Id>, have: BTreeSet<Id>, /** what failed, or came without its photograph: how often, and at which call it is asked for again */ tries: BTreeMap<Id, (usize, u32)>, calls: u32, /** what is drawn is to be thought over */ stale: bool, near: BTreeSet<(u32, u32)>, /** what is wanted from where the eye is */ seen: Vec<(Id, f64)>, /** somebody flies to a far place */ aloft: bool, /** the fine ones that wait for what lies beside them */ veiled: BTreeSet<(u32, u32)> }
impl Fars {
    pub fn waiting(&self) -> usize { self.asked.len() }
    pub fn done(&self) -> usize { self.have.len() }
    /// `near`: the tiles one drives on that are on the card; `up`: how high over the ground one is, m
    #[allow(clippy::too_many_arguments)]
    pub fn sync(&mut self, g: &Gpu, scene: &mut Scene, site: &mut Site, files: &mut dyn Files<Made>, near: impl Iterator<Item = (u32, u32)>, grove: Option<&Arc<Grove>>, up: f64, all: bool) {
        if !std::mem::replace(&mut self.begun, true) { site.outer.forget() }
        // (whoever flies over the map to a far place sees the far ground first, and from where they are)
        site.high(up);
        self.calls += 1;
        let by = match site.eye { Some(at) => vec![Look::still(at, up)], None => site.looks().to_vec() };
        let (near, aloft, wanted): (BTreeSet<_>, _, _) = (near.collect(), site.eye.is_some(), site.outer.wanted(&by));
        let (moved, other) = (wanted.is_some(), near != self.near);
        if let Some(w) = wanted { self.seen = w }
        if other { self.near = near; self.stale = true }
        if moved || aloft != self.aloft || other {
            // (from high up only the coarsest are wanted, and between those and the fine tiles there would be a hole)
            let (to, mut had) = (site.last(), BTreeSet::new());
            let mut under: Vec<_> = if aloft { site.off(to[0], to[1], UNDER).collect() } else { vec![] };
            under.sort_by(|a, b| a.1.total_cmp(&b.1));
            // (the coarsest first: one of them is ground as far as one sees)
            let mut under: Vec<_> = under.iter().map(|o| o.0).chain(self.near.iter().copied().filter(|_| aloft)).flat_map(|k| site.outer.above(k)).collect();
            under.sort_by_key(|i| i.0);
            // (and whatever lies under a fine tile, however far off: beside it the coarse one is drawn)
            let below: BTreeSet<Id> = self.near.iter().flat_map(|k| site.outer.above(*k)).collect();
            self.wanted = under.into_iter().map(|i| (i, 0.0)).chain(self.seen.iter().copied()).chain(below.into_iter().map(|i| (i, 5e3))).filter(|i| had.insert(i.0)).collect();
            (self.aloft, self.stale) = (aloft, true)
        }
        for (id, d) in &self.wanted {
            if !all && self.asked.len() >= AHEAD { break }
            let due = self.tries.get(id).map(|t| t.1 <= self.calls);
            if self.have.contains(id) && due != Some(true) || self.asked.contains(id) || due == Some(false) { continue }
            let bare = !self.have.contains(id) && !(1..=id.0).any(|up| self.have.contains(&(id.0 - up, id.1 >> up, id.2 >> up)));
            let off = if aloft || bare { 0.0 } else { d * COVERED };
            self.asked.insert(*id);
            // (a quarter of one of these is a finest tile: until that has its own trees, these stand there)
            let grove = grove.filter(|_| id.0 + 1 == site.outer.finest()).cloned();
            let (id, t, anchor) = (*id, site.outer.tiles[id].clone(), site.anchor);
            files.want(Work::new(Some(t.pack.clone()), move |b| async move { doing("far ground"); Made::Land(id, off, land(b, id, &t, &anchor, grove).await.map(|l| (l, t.photo))) }).off(off));
        }
        if self.stale && (self.asked.is_empty() || !all) {
            self.stale = false;
            let s = site.outer.shown(|i| self.have.contains(&i), &self.near);
            self.veiled = s.wait;
            // (what is not wanted any more stays until what takes its place is there)
            let w: BTreeSet<Id> = self.wanted.iter().map(|w| w.0).chain(s.far.iter().map(|d| d.0)).collect();
            self.have.retain(|i| w.contains(i));
            self.tries.retain(|i, _| w.contains(i));
            let mut seen: Vec<Id> = s.far.iter().map(|d| d.0).collect();
            seen.sort_by_key(|i| std::cmp::Reverse(i.0));
            site.seen = seen.into_iter().filter_map(|i| { let t = &site.outer.tiles[&i]; Some((t.mid, t.half, Lie::of(scene.posts(i)?))) }).collect();
            scene.show_far(g, s.far);
            scene.keep_far(|i| w.contains(&i));
        }
        scene.veil(&self.veiled);
        // what somebody fires at out there
        for c in std::mem::take(&mut site.yonder.asked) {
            let [lo, hi] = Yonder::square(c);
            site.yonder.had.insert(c, grove.map_or(vec![], |g| trunks(&scene.yonder(lo, hi), g)));
        }
    }
    /// the shape of one is here: now its photograph is asked for
    pub fn land(&mut self, id: Id, off: f64, l: Result<(Shape, Option<String>), String>, form: Form, files: &mut dyn Files<Made>) {
        match l {
            Ok((ground, photo)) => files.want(Work::new(photo.clone(), move |b| async move { doing("photograph"); let bad = photo.is_some() && b.is_err(); Made::Far(id, ground, photograph(b, form).await, bad) }).off(off)),
            Err(_) => { self.asked.remove(&id); self.later(id) }
        }
    }
    fn later(&mut self, id: Id) { let t = self.tries.entry(id).or_default(); *t = ((t.0 + 1).min(AGAIN_AT.len() - 1), self.calls + AGAIN_AT[t.0]) }
    /// `bad`: its photograph did not come. It is ground all the same, and what it looks like is asked for later.
    pub fn put(&mut self, g: &Gpu, scene: &mut Scene, id: Id, (ground, trees): &Shape, photo: &Photo, bad: bool) { self.asked.remove(&id); if bad { self.later(id); if self.have.contains(&id) { return } } else { self.tries.remove(&id); } scene.put_far(g, id, ground, photo, trees.as_ref()); self.have.insert(id); self.stale = true }
}

const _: () = assert!(QUADS as usize == piedmont_engine::outer::QUADS, "what is drawn is what is stood on");
const _: () = assert!(piedmont_render::SPREAD == SPREAD, "what is gone is not stood against");
/// Its corners: the posts of all four quarters row by row, and then for each quarter the foot of the wall that hangs
/// from its edge, as `piedmont_render` counts them (`far_idx`).
async fn land(b: Result<Vec<u8>, String>, (z, x, y): Id, t: &Far, anchor: &Anchor, grove: Option<Arc<Grove>>) -> Result<Shape, String> {
    let b = b?;
    const N: usize = QUADS as usize;
    let at = posts(&b, (z, x, y), t.zmin, t.zscale, anchor).await?;
    let crowns = match pack::file(&b, "chm.png").filter(|_| grove.is_some()) { Some(c) => bytes_slowly(c, breath).await.ok().map(|(w, h, data)| Crowns { w, h, data }), None => None };
    drop(b);
    breath().await;
    let trees = match (&grove, &crowns) {
        (Some(g), Some(c)) => {
            let post = |i: usize, k: usize| at[(k + 1) * (N + 3) + i + 1];
            let on = |u: f64, v: f64| {
                let (a, b) = (u * N as f64, v * N as f64);
                let (i, k) = ((a as usize).min(N - 1), (b as usize).min(N - 1));
                let (a, b) = (a - i as f64, b - k as f64);
                [0, 1, 2].map(|n| (post(i, k)[n] * (1.0 - a) + post(i + 1, k)[n] * a) * (1.0 - b) + (post(i, k + 1)[n] * (1.0 - a) + post(i + 1, k + 1)[n] * a) * b)
            };
            Some(woods(g, 2.0 * t.half, |u, v| c.at(u, v), on).await)
        }
        (Some(_), None) => Some(Default::default()),
        _ => None,
    };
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
    Ok((out, trees))
}

/// a photograph out of its file, as this card takes it, the north on top as the ground asks for it; one that cannot be read has no sizes
pub(crate) async fn packed(b: &[u8], form: Form) -> Option<Photo> {
    let all = ktx2::read(b, breath).await.ok()?;
    let below = ktx2::from_below(b);
    // (a card takes only whole blocks, and only whole ones can be turned over)
    let form = if all[0].size.iter().all(|s| s % 4 == 0) && (!below || all.iter().all(|l| l.size[1] % 4 == 0 || l.size[1] < 4)) { form } else { Form::Dots };
    let mut levels = Vec::with_capacity(all.len());
    for mut l in all {
        let whole = below && l.turned();
        let rgba = match form { Form::Dots if below && !whole => l.dots().chunks(l.size[0] as usize * 4).rev().flatten().copied().collect(), Form::Dots => l.dots(), Form::Etc => l.blocks.iter().flat_map(ktx2::Block::etc).collect(), Form::Bc => l.blocks.iter().flat_map(ktx2::Block::bc1).collect() };
        levels.push(piedmont_render::Level { size: l.size, rgba });
        breath().await;
    }
    Some(Photo { form, levels })
}

#[cfg(test)]
mod tests {
    use super::*;
    /// Red above and blue below, with white in the corner that is north and west: made with the bake's own call (bake/piedmont_bake/ktx2.py),
    /// so its first row is the lowest.
    #[test]
    fn north_is_on_top() {
        let b = include_bytes!("../../core/tests/fixtures/north.ktx2");
        assert!(ktx2::from_below(b));
        let p = Work::new(None, |b| async move { packed(&b.unwrap(), Form::Dots).await }).make(Ok(b.to_vec())).finish().unwrap();
        assert_eq!(p.levels[0].size, [16, 16]);
        // (the third is one block, and a block has one colour)
        for l in &p.levels[..2] {
            let [w, h] = l.size;
            let at = |x: u32, y: u32| { let i = ((y * w + x) * 4) as usize; [l.rgba[i], l.rgba[i + 1], l.rgba[i + 2]] };
            let (corner, above, below) = (at(0, 0), at(w - 1, 0), at(w - 1, h - 1));
            // (in the smaller ones a block has more than one colour to hold)
            assert!(w < 16 || corner[2] > 150 && corner[0] > 150, "{w}: {corner:?}");
            assert!(above[0] > 150 && above[2] < 100, "{w}: {above:?}");
            assert!(below[2] > 150 && below[0] < 100, "{w}: {below:?}");
        }
    }
    /// A map's packed photographs against the plain ones they were made from: how many blocks of eight by eight dots are another colour, in every size.
    #[test]
    #[ignore = "reads all photographs of a baked map"]
    fn packed_photographs_are_what_they_were() {
        let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-md".into());
        let mut all: Vec<_> = std::fs::read_dir(format!("{map}/web/pyr")).unwrap().flatten().filter_map(|d| std::fs::read_dir(d.path()).ok()).flat_map(|d| d.flatten().map(|f| f.path())).filter(|p| p.extension().is_some_and(|e| e == "ktx2") && p.with_extension("jpg").exists()).collect();
        all.sort();
        let (mut wrong, mut seen) = (vec![], 0);
        for p in &all {
            let (plain, b) = (image::open(p.with_extension("jpg")).unwrap().to_rgb8(), std::fs::read(p).unwrap());
            let levels = Work::new(None, |b| async move { packed(&b.unwrap(), Form::Dots).await }).make(Ok(b)).finish().expect("it can be read").levels;
            let mut off = vec![];
            for l in &levels[..levels.len().min(5)] {
                let [w, h] = l.size;
                let small = image::imageops::thumbnail(&plain, w, h);
                let mean = |of: &dyn Fn(u32, u32, usize) -> f64, x: u32, y: u32| [0, 1, 2].map(|c| (0..64).map(|i| of((x + i % 8).min(w - 1), (y + i / 8).min(h - 1), c)).sum::<f64>() / 64.0);
                off.push((0..h).step_by(8).flat_map(|y| (0..w).step_by(8).map(move |x| (x, y))).filter(|(x, y)| {
                    seen += 1;
                    let (a, b) = (mean(&|x, y, c| f64::from(l.rgba[((y * w + x) * 4) as usize + c]), *x, *y), mean(&|x, y, c| f64::from(small.get_pixel(x, y).0[c]), *x, *y));
                    (0..3).any(|c| (a[c] - b[c]).abs() > 48.0)
                }).count());
            }
            // (a few blocks are coarser than what they were made from; a photograph that is another, or lies another way, has hundreds)
            if off[0] > 40 { wrong.push((p.file_name().unwrap().to_string_lossy().to_string(), off)) }
        }
        println!("{} of {} photographs, of {seen} blocks: {wrong:?}", wrong.len(), all.len());
        assert!(wrong.is_empty());
    }
}
