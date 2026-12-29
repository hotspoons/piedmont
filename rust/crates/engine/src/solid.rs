//! What is solid near the player: the ground, the houses, the decks, and trunks, posts and walls. It is added a little in
//! every picture, the nearest first and well ahead of whoever comes, and nothing walks through the whole map: posts and
//! houses are kept by squares, and only the squares round the player are looked at. One call does `STEP` work at most.
use crate::{bridge, physics::{self, Physics}, plan, site::Key, stand::Post, World};
use piedmont_core::Long;
use rapier3d::prelude::*;
use std::collections::{BTreeMap, BTreeSet, HashMap};

type Cell = (i32, i32);
/// m: how wide a square of posts is
const WIDE: f64 = 16.0;
fn cell(v: f64) -> i32 { (v / WIDE).floor() as i32 }
/// What stands on a tile, by squares. It is made with the tile's picture, off the clock.
#[derive(Default)]
pub struct Posts(HashMap<Cell, Vec<Post>>);
impl Posts {
    pub fn of(all: Vec<Post>) -> Posts { let mut m: HashMap<Cell, Vec<Post>> = HashMap::new(); for p in all { m.entry((cell(p.at[0]), cell(p.at[1]))).or_default().push(p) } Posts(m) }
    pub fn len(&self) -> usize { self.0.values().map(Vec::len).sum() }
    /// how many there are within `r` of a place
    pub fn near(&self, x: f64, z: f64, r: f64) -> usize { self.0.values().flatten().filter(|p| (p.at[0] - x).long(p.at[1] - z) < r).count() }
    pub fn is_empty(&self) -> bool { self.0.is_empty() }
}
/// What one call may do. What each thing costs is counted and not timed, so that it is the same on every computer.
pub const STEP: usize = 24;
/// a post is 1; so many corners of a house, faces of a deck or rows of the ground are 1 as well
const CORNERS: usize = 3;
const FACES: usize = 8;
const ROWS: usize = 1;
/// m: posts are there this far off, and are let go a little further
const NEAR: f64 = 60.0;
const GONE: f64 = 85.0;

#[derive(Default)]
pub struct Solid {
    walls: BTreeMap<[u64; 2], ([f64; 2], RigidBodyHandle)>,
    posts: BTreeMap<(Key, Cell), ([f64; 2], Vec<RigidBodyHandle>, usize)>,
    /// houses and decks no body can be made of
    bad: BTreeSet<[u64; 2]>,
    /// where all was there, for which ground, and on how many tiles it was known what stands
    done: Option<([f64; 2], u64, usize)>,
    /// how much the last call did
    pub did: usize,
}
impl Solid {
    /// posts that are solid now
    pub fn posts(&self) -> usize { self.posts.values().map(|p| p.1.len()).sum() }
    /// looks again at what is to be solid
    pub fn fill(&mut self) { self.done = None }
    /// a building's solid box goes: it has walls and rooms of its own now
    pub fn hollow(&mut self, physics: &mut Physics, id: [u64; 2]) { if let Some((_, h)) = self.walls.remove(&id) { physics.remove(h) } }
}

/// Once all is there, it is looked at again when the player has gone some metres or the ground has changed.
pub fn solid(w: &mut World, budget: usize) {
    let at = w.here();
    let World { site: Some(site), terrain, physics, solid: s, .. } = w else { return };
    let now = site.changes;
    s.did = 0;
    let told = site.tiles.values().filter(|t| t.posts.get().is_some()).count();
    if s.done.is_some_and(|(p, c, n)| (c, n) == (now, told) && (p[0] - at[0]).abs().max((p[1] - at[2]).abs()) < 4.0) { return }
    let mut did = 0;
    let away = |m: &[f64; 2]| (m[0] - at[0]).long(m[1] - at[2]);

    // the posts first: they are what one runs into
    s.posts.retain(|_, (m, all, _)| { let keep = away(m) < GONE; if !keep { for h in all.drain(..) { physics.remove(h) } } keep });
    let mut todo = vec![];
    for t in site.within_reach(at[0], at[2], NEAR + WIDE) {
        let Some(posts) = t.posts.get() else { continue };
        for x in cell(at[0] - NEAR)..=cell(at[0] + NEAR) { for z in cell(at[2] - NEAR)..=cell(at[2] + NEAR) {
            let Some(all) = posts.0.get(&(x, z)) else { continue };
            let mid = [(f64::from(x) + 0.5) * WIDE, (f64::from(z) + 0.5) * WIDE];
            let k = (t.key, (x, z));
            if away(&mid) < NEAR + WIDE * 0.71 && s.posts.get(&k).is_none_or(|h| h.2 < all.len()) { todo.push((away(&mid), k, mid, all)) }
        } }
    }
    todo.sort_by(|a, b| a.0.total_cmp(&b.0));
    for (_, k, mid, all) in &todo {
        let (_, h, n) = s.posts.entry(*k).or_insert_with(|| (*mid, vec![], 0));
        // (a square with a great many goes on where it stopped)
        while *n < all.len() && did < budget { h.push(physics.fixed([0.0; 3], Physics::describe(all[*n].collider().friction(0.6).user_data(physics::THIN), physics::Layer::Structure, true))); *n += 1; did += 1 }
        if did >= budget { break }
    }

    let mut all = did < budget;
    s.walls.retain(|_, (m, h)| { let keep = away(m) < 220.0; if !keep { physics.remove(*h) } keep });
    // (a building is known by where it is: the list is another one when the player has gone on)
    let mut near: Vec<(f64, &plan::Building)> = if all { site.homes(at[0], at[2], 150.0).filter(|b| { let i = b.mid.map(f64::to_bits); away(&b.mid) <= 150.0 && !s.walls.contains_key(&i) && !s.bad.contains(&i) && !site.doors.hollow(i) }).map(|b| (away(&b.mid), b)).collect() } else { vec![] };
    near.sort_by(|a, b| a.0.total_cmp(&b.0));
    for (_, b) in near {
        if did >= budget { all = false; break }
        let i = b.mid.map(f64::to_bits);
        let Some(y) = site.ground(b.mid[0], b.mid[1]) else { continue };
        let n = b.ring.len() as u32;
        // walls from under the ground up, and a flat roof to stand on
        let points: Vec<_> = [y - 4.0, y + b.height].iter().flat_map(|h| b.ring.iter().map(|p| Vector::new(p[0] as f32, *h as f32, p[1] as f32).into())).collect();
        // Every face looks out of the house, whichever way its ring goes: a contact is only pushed the way its face looks.
        let area: f64 = (0..b.ring.len()).map(|i| { let (a, c) = (b.ring[i], b.ring[(i + 1) % b.ring.len()]); a[0] * c[1] - c[0] * a[1] }).sum();
        let out = |[a, b, c]: [u32; 3]| if area > 0.0 { [a, c, b] } else { [a, b, c] };
        let faces: Vec<_> = (0..n).flat_map(|k| { let j = (k + 1) % n; [out([k, j, n + j]), out([k, n + j, n + k])] }).chain(plan::ears(&b.ring).iter().map(|t| [n + t[0] as u32, n + t[2] as u32, n + t[1] as u32])).collect();
        did += 1 + b.ring.len() / CORNERS;
        if let Ok(c) = ColliderBuilder::trimesh_with_flags(points, faces, TriMeshFlags::FIX_INTERNAL_EDGES) { s.walls.insert(i, (b.mid, physics.fixed([0.0; 3], Physics::describe(c.friction(0.8), physics::Layer::Structure, true)))); } else { s.bad.insert(i); }
    }
    // and the decks round about, sixty metres or so at a time
    'decks: for d in &site.decks.all { for from in (0..d.rows.len() - 1).step_by(12) {
        if did >= budget { all = false; break 'decks }
        let to = (from + 12).min(d.rows.len() - 1);
        let (a, b) = (&d.rows[from], &d.rows[to]);
        let mid = [(a.p[0] + b.p[0]) / 2.0, (a.p[1] + b.p[1]) / 2.0];
        if away(&mid) > 170.0 { continue }
        let i = [mid[0].to_bits(), mid[1].to_bits() ^ a.y.to_bits()];
        if s.walls.contains_key(&i) || s.bad.contains(&i) { continue }
        let faces: Vec<_> = bridge::shape(site, d, &|k| k >= from && k < to, &|p| site.ground(p[0], p[1])).into_iter().filter(|f| f.solid).collect();
        let points: Vec<_> = faces.iter().flat_map(|f| f.at).map(|p| Vector::new(p[0] as f32, p[1] as f32, p[2] as f32).into()).collect();
        let idx = (0..faces.len() as u32).flat_map(|f| [[f * 4, f * 4 + 1, f * 4 + 2], [f * 4, f * 4 + 2, f * 4 + 3]]).collect();
        did += 1 + faces.len() / FACES;
        // (a face that is no face, where a deck is let down to nothing, would be refused with all the others)
        if let Ok(c) = ColliderBuilder::trimesh_with_flags(points, idx, TriMeshFlags::FIX_INTERNAL_EDGES | TriMeshFlags::DELETE_DEGENERATE_TRIANGLES) { s.walls.insert(i, (mid, physics.fixed([0.0; 3], Physics::describe(c.friction(0.9), physics::Layer::Structure, true)))); } else { s.bad.insert(i); }
    } }

    // The ground always has some of it: it is what one would fall through. What one stands on comes whole.
    let rows = budget.saturating_sub(did).max(STEP / 3).saturating_mul(ROWS);
    let (made, whole) = terrain.step(physics, at[0], at[2], rows, &|x, z| site.ground(x, z), &site.decks.mouths, now);
    s.did = did + made / ROWS;
    s.done = (all && whole).then_some(([at[0], at[2]], now, told));
}
