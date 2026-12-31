//! What is solid near the player: the ground, the houses, the decks, and trunks, posts and walls. It is added a little in
//! every picture, the nearest first and well ahead of whoever comes, and nothing walks through the whole map: posts and
//! houses are kept by squares, and only the squares round the player are looked at. One call does `STEP` work at most.
use crate::{bridge, bridgework, physics::{self, Physics}, plan, site::{self, Key}, stand::Post, wreck::{marks, Wreck}, World};
use piedmont_core::Long;
use rapier3d::prelude::*;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet, VecDeque};

pub type Cell = (i32, i32);
/// m: how wide a square of posts is
const WIDE: f64 = 16.0;
fn cell(v: f64) -> i32 { (v / WIDE).floor() as i32 }
/// what a thing that stands is known by, on any tile and however fine: where it does, to 10 cm
pub fn foot(at: [f64; 2]) -> [i32; 2] { at.map(|v| (v * 10.0).round() as i32) }
/// What stands on a tile, by squares. It is made with the tile's picture, off the clock.
#[derive(Default)]
pub struct Posts(HashMap<Cell, Vec<Post>>);
impl Posts {
    pub fn of(all: Vec<Post>) -> Posts { let mut m: HashMap<Cell, Vec<Post>> = HashMap::new(); for p in all { m.entry((cell(p.at[0]), cell(p.at[1]))).or_default().push(p) } Posts(m) }
    pub fn len(&self) -> usize { self.0.values().map(Vec::len).sum() }
    pub fn all(&self) -> impl Iterator<Item = &Post> { self.0.values().flatten() }
    /// how many there are within `r` of a place
    pub fn near(&self, x: f64, z: f64, r: f64) -> usize { self.0.values().flatten().filter(|p| (p.at[0] - x).long(p.at[1] - z) < r).count() }
    pub fn is_empty(&self) -> bool { self.0.is_empty() }
}
/// The trees of the far ground, which only whoever draws knows of: the squares that something is fired into are asked for
/// here, and what stands on each is put down. It is let go when nothing is on its way any more.
#[derive(Default)]
pub struct Yonder { pub asked: BTreeSet<Cell>, pub had: HashMap<Cell, Vec<Post>> }
impl Yonder {
    /// from where to where a square lies, metres east and south
    pub fn square(c: Cell) -> [[f64; 2]; 2] { let p = [c.0, c.1].map(f64::from); [p.map(|v| v * WIDE), p.map(|v| (v + 1.0) * WIDE)] }
    pub(crate) fn clear(&mut self) { if !self.asked.is_empty() || !self.had.is_empty() { self.asked.clear(); self.had.clear() } }
}
/// their squares, beside those of the tiles
const YONDER: Key = (u32::MAX, u32::MAX);
/// m: each of those stands for all that grow so near to it; where one fell, none of them stands once the tile is there
pub const SPREAD: f64 = 9.0;
/// s ahead of what is fired that squares are asked for
const AHEAD: f64 = 1.0;
/// What one call may do. What each thing costs is counted and not timed, so that it is the same on every computer.
pub const STEP: usize = 24;
/// a post is 1; so many corners of a house, faces of a deck or rows of the ground are 1 as well
const CORNERS: usize = 3;
const FACES: usize = 8;
const ROWS: usize = 1;
/// so many cuts of a deck at a time
const SOME: usize = 8;
/// m: posts are there this far off, and are let go a little further
const NEAR: f64 = 60.0;
const GONE: f64 = 85.0;
/// m over the ground: what is fired and still higher meets nothing that stands there
const TALL: f64 = 45.0;
/// squares that are solid for what was fired and not for the player: so many at most, the last ones
const AFAR: usize = 64;
/// m: how wide a piece of ground is that is made for what was thrown far off, and its heights along a side
const FLOOR: f64 = 32.0;
const HEIGHTS: usize = 17;

#[derive(Default)]
pub struct Solid {
    walls: BTreeMap<[u64; 2], ([f64; 2], RigidBodyHandle)>,
    posts: BTreeMap<(Key, Cell), ([f64; 2], Vec<RigidBodyHandle>, usize)>,
    /// the parapets and railings of a stretch of a deck
    rails: BTreeMap<[u64; 2], Vec<RigidBodyHandle>>,
    /// what each of the posts and railings is that can be hit now, and all that were broken: they do not come back
    pub who: HashMap<ColliderHandle, (Post, RigidBodyHandle)>, pub gone: HashSet<[i32; 2]>, pub wreck: Wreck,
    /// those of `gone` that were trees of the far ground
    pub swept: HashSet<[i32; 2]>,
    /// those in the order in which they fell; of a railing also which stretch of a deck it is of; and how often something was raised again: whoever draws looks then
    fell: VecDeque<[i32; 2]>, torn: BTreeMap<[i32; 2], ([u64; 2], Post)>, pub raised: u64,
    /// houses and decks no body can be made of
    bad: BTreeSet<[u64; 2]>,
    /// where all was there, for which ground, and on how many tiles it was known what stands
    done: Option<([f64; 2], u64, usize)>,
    /// how much the last call did
    pub did: usize,
    /// the squares that something was fired into, far from the player; and the ground under what was thrown there
    afar: VecDeque<(Key, Cell)>, floors: BTreeMap<Cell, RigidBodyHandle>,
}
/// so many that were broken are known, wherever they stood
pub const DOWN: usize = 20_000;
/// m: over that the one that fell longest ago stands again, of those that are further than this from the player
const UNSEEN: f64 = 300.0;
/// where something stood that is known by its `foot`
fn place(k: [i32; 2]) -> [f64; 2] { k.map(|v| f64::from(v) / 10.0) }
impl Solid {
    /// it stands there no more
    pub(crate) fn down(&mut self, post: &Post, body: RigidBodyHandle) {
        let k = foot(post.at);
        if self.gone.insert(k) { self.fell.push_back(k) }
        if self.posts.iter().any(|(k, p)| k.0 == YONDER && p.1.contains(&body)) { self.swept.insert(k); }
        if let Some((i, _)) = self.rails.iter().find(|r| r.1.contains(&body)) { self.torn.insert(k, (*i, *post)); }
    }
    /// has it been broken off, or did the one fall that stood for it from far off?
    fn lost(&self, p: &Post) -> bool { self.gone.contains(&foot(p.at)) || p.tree > 0.0 && self.swept.iter().any(|k| { let q = place(*k); (q[0] - p.at[0]).long(q[1] - p.at[1]) < SPREAD }) }
    /// which are too many
    fn over(&self, at: [f64; 2]) -> HashSet<[i32; 2]> {
        let n = self.gone.len().saturating_sub(DOWN);
        if n == 0 { return HashSet::new() }
        let mut out: HashSet<_> = self.fell.iter().filter(|k| { let p = place(**k); (p[0] - at[0]).long(p[1] - at[1]) > UNSEEN }).take(n).copied().collect();
        // (that many round about one: then the oldest all the same)
        for k in &self.fell { if out.len() >= n { break } out.insert(*k); }
        out
    }
    /// posts that are solid now
    pub fn posts(&self) -> usize { self.posts.values().map(|p| p.1.len()).sum() }
    /// looks again at what is to be solid
    pub fn fill(&mut self) { self.done = None }
    /// a building's solid box goes: it has walls and rooms of its own now
    pub fn hollow(&mut self, physics: &mut Physics, id: [u64; 2]) { if let Some((_, h)) = self.walls.remove(&id) { physics.remove(h) } }
}

impl World {
    /// Repairs what was broken or dented within `r` m of a place, metres east and south, or everywhere: trees, poles and railings
    /// stand again, and the parked cars in their bays. How many stand again that had fallen. (The player's own car is not of it: R does that.)
    pub fn mend(&mut self, within: Option<([f64; 2], f64)>) -> usize {
        let near = |p: [f64; 2]| within.is_none_or(|(c, r)| (p[0] - c[0]).long(p[1] - c[1]) <= r);
        let feet: HashSet<_> = self.solid.gone.iter().filter(|k| near(place(**k))).copied().collect();
        self.solid.wreck.scars.retain(|_, s| !near(s.post.at));
        self.raise(&feet);
        self.mend_cars(near);
        feet.len()
    }
    /// no more are kept than `DOWN`
    pub(crate) fn tidy(&mut self) {
        if self.solid.gone.len() <= DOWN { return }
        let at = self.here();
        let over = self.solid.over([at[0], at[2]]);
        self.raise(&over)
    }
    /// these stand again, and what is left of them goes
    fn raise(&mut self, feet: &HashSet<[i32; 2]>) {
        if feet.is_empty() { return }
        let World { solid: s, physics, .. } = self;
        s.gone.retain(|k| !feet.contains(k));
        s.fell.retain(|k| !feet.contains(k));
        let back: Vec<_> = s.swept.iter().filter(|k| feet.contains(*k)).copied().collect();
        for k in &back { s.swept.remove(k); }
        s.wreck.all.retain(|f| { let keep = !feet.contains(&foot(f.post.at)); if !keep { f.leave(physics) } keep });
        // (their squares are made solid anew; a foot is known to 5 cm, and may lie just over the line)
        let cells: HashSet<Cell> = feet.iter().flat_map(|k| { let p = place(*k); [-0.06, 0.06].into_iter().flat_map(move |x| [-0.06, 0.06].map(|z| (cell(p[0] + x), cell(p[1] + z)))) }).chain(back.iter().flat_map(|k| { let p = place(*k); [-SPREAD, SPREAD].into_iter().flat_map(move |x| [-SPREAD, SPREAD].map(|z| (cell(p[0] + x), cell(p[1] + z)))) })).collect();
        s.posts.retain(|(_, c), (_, all, _)| { let keep = !cells.contains(c); if !keep { away_with(physics, &mut s.who, std::mem::take(all)) } keep });
        // (a deck stays as it is, somebody may be on it: only its railing is put back)
        for k in feet { if let Some((i, p)) = s.torn.remove(k) { if let Some(all) = s.rails.get_mut(&i) { all.push(stand(physics, &mut s.who, &p)) } } }
        s.raised += 1;
        s.done = None;
    }
    /// something solid that is on no map, for as long as the game goes on
    pub fn plant(&mut self, p: &Post) { stand(&mut self.physics, &mut self.solid.who, p); }
    /// What stands within `r` of a place can be hit from now on, however far from the player that is: whatever goes off or
    /// flies past there asks for it first. Only the squares it touches are looked at.
    pub(crate) fn rouse(&mut self, at: [f64; 2], r: f64) {
        self.rouse_cars(at, r);
        let here = self.here();
        let World { site: Some(site), physics, solid: s, .. } = self else { return };
        // (a piece of a wall reaches a little out of its square)
        let r = r + 2.0;
        let squares = || (cell(at[0] - r)..=cell(at[0] + r)).flat_map(|x| (cell(at[1] - r)..=cell(at[1] + r)).map(move |z| (x, z)));
        let mut todo: Vec<((Key, Cell), &Vec<Post>)> = vec![];
        for t in site.within_reach(at[0], at[1], r) { if let Some(posts) = t.posts.get() { todo.extend(squares().filter_map(|c| Some(((t.key, c), posts.0.get(&c)?)))) } }
        if !site.yonder.had.is_empty() { todo.extend(squares().filter(|c| !told(site, *c)).filter_map(|c| Some(((YONDER, c), site.yonder.had.get(&c)?)))) }
        for (k, all) in todo {
            if s.posts.get(&k).is_some_and(|h| h.2 >= all.len()) { continue }
            if !s.posts.contains_key(&k) { s.afar.push_back(k) }
            let (_, mut h, mut n) = s.posts.remove(&k).unwrap_or_default();
            while n < all.len() { if !s.lost(&all[n]) { h.push(stand(physics, &mut s.who, &all[n])) } n += 1 }
            s.posts.insert(k, ([k.1.0, k.1.1].map(|v| (f64::from(v) + 0.5) * WIDE), h, n));
        }
        while s.afar.len() > AFAR {
            let Some(k) = s.afar.pop_front() else { break };
            if s.posts.get(&k).is_some_and(|p| (p.0[0] - here[0]).long(p.0[1] - here[2]) >= GONE) { if let Some(p) = s.posts.remove(&k) { away_with(physics, &mut s.who, p.1) } }
        }
    }
    /// Where something fired comes near the ground soon: what stands there on ground without a tile of its own is asked for.
    pub(crate) fn ask_yonder(&mut self, from: [f64; 3], vel: [f64; 3], r: f64) {
        const LOOKS: usize = 10;
        for i in 0..=LOOKS {
            let p = [0, 1, 2].map(|k| from[k] + vel[k] * AHEAD * i as f64 / LOOKS as f64);
            let Some(site) = &mut self.site else { return };
            if site.beyond(p[0], p[2], p[1]).is_none_or(|g| p[1] >= g + TALL) { continue }
            let r = r + 2.0;
            for x in cell(p[0] - r)..=cell(p[0] + r) { for z in cell(p[2] - r)..=cell(p[2] + r) {
                if !site.yonder.had.contains_key(&(x, z)) && !site.yonder.asked.contains(&(x, z)) && !told(site, (x, z)) { site.yonder.asked.insert((x, z)); }
            } }
        }
    }
    /// the same all along a way, as far as it is near the ground
    pub(crate) fn rouse_along(&mut self, from: [f64; 3], dir: [f64; 3], far: f64) {
        const EACH: f64 = 12.0;
        let n = (far / EACH).ceil().max(1.0);
        for i in 0..n as usize {
            let p = [0, 1, 2].map(|k| from[k] + dir[k] * far * (i as f64 + 0.5) / n);
            if self.site.as_ref().and_then(|s| s.beyond(p[0], p[2], p[1])).is_some_and(|g| p[1] < g + TALL) { self.rouse([p[0], p[2]], far / n / 2.0 + 2.0) }
        }
    }
    /// What was thrown far from the player, where no ground is solid, has a piece of it under it, until it is no longer there.
    pub(crate) fn floors(&mut self) {
        let mut want = BTreeSet::new();
        let thrown = self.solid.wreck.all.iter().filter_map(|f| f.body).chain(self.arms.flung.iter().map(|f| f.body)).chain(self.standing.loose.values().filter_map(|l| l.body()));
        for b in thrown {
            let Some(b) = self.physics.bodies.get(b) else { continue };
            let (p, v) = (b.translation(), b.linvel());
            for ahead in [0.0, 0.3] {
                let (x, z) = (f64::from(p.x + v.x * ahead), f64::from(p.z + v.z * ahead));
                if !self.terrain.has(x, z) { want.insert(((x / FLOOR).floor() as i32, (z / FLOOR).floor() as i32, (f64::from(p.y) + 2.0) as i32)); }
            }
        }
        if want.is_empty() && self.solid.floors.is_empty() { return }
        let World { site: Some(site), physics, solid: s, .. } = self else { return };
        s.floors.retain(|k, b| { let keep = want.iter().any(|w| (w.0, w.1) == *k); if !keep { physics.remove(*b) } keep });
        for (i, k, y) in want {
            if s.floors.contains_key(&(i, k)) { continue }
            let (x0, z0, step) = (f64::from(i) * FLOOR, f64::from(k) * FLOOR, FLOOR / (HEIGHTS - 1) as f64);
            let h: Vec<Option<f64>> = (0..HEIGHTS * HEIGHTS).map(|n| site.beyond(x0 + (n / HEIGHTS) as f64 * step, z0 + (n % HEIGHTS) as f64 * step, f64::from(y))).collect();
            let some: Vec<f64> = h.iter().flatten().copied().collect();
            if some.is_empty() { continue }
            let mean = some.iter().sum::<f64>() / some.len() as f64;
            let field = HeightField::new(Array2::new(HEIGHTS, HEIGHTS, h.into_iter().map(|h| h.unwrap_or(mean) as f32).collect()), Vector::new(FLOOR as f32, 1.0, FLOOR as f32));
            s.floors.insert((i, k), physics.fixed([x0 + FLOOR / 2.0, 0.0, z0 + FLOOR / 2.0], Physics::describe(ColliderBuilder::new(SharedShape::new(field)).friction(1.0), physics::Layer::Terrain, false)));
        }
    }
}
/// Once all is there, it is looked at again when the player has gone some metres or the ground has changed.
fn stand(p: &mut Physics, who: &mut HashMap<ColliderHandle, (Post, RigidBodyHandle)>, post: &Post) -> RigidBodyHandle {
    let b = p.fixed([0.0; 3], Physics::describe(post.collider().friction(if post.run == [0.0; 2] { 0.6 } else { 0.3 }).user_data(marks(post)), physics::Layer::Structure, true));
    if let Some(c) = p.bodies[b].colliders().first() { who.insert(*c, (*post, b)); }
    b
}
fn away_with(p: &mut Physics, who: &mut HashMap<ColliderHandle, (Post, RigidBodyHandle)>, all: Vec<RigidBodyHandle>) {
    for h in all { if let Some(c) = p.bodies.get(h).and_then(|b| b.colliders().first().copied()) { who.remove(&c); p.remove(h) } }
}
/// is there a tile that says what stands on a square?
fn told(site: &site::Site, c: Cell) -> bool { let m = [c.0, c.1].map(|v| (f64::from(v) + 0.5) * WIDE); site.within_reach(m[0], m[1], 0.01).any(|t| t.posts.get().is_some()) }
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
    s.posts.retain(|_, (m, all, _)| { let keep = away(m) < GONE; if !keep { away_with(physics, &mut s.who, std::mem::take(all)) } keep });
    if !s.afar.is_empty() { let Solid { posts, afar, .. } = &mut *s; afar.retain(|k| posts.contains_key(k)) }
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
        let (_, mut h, mut n) = s.posts.remove(k).unwrap_or_default();
        // (a square with a great many goes on where it stopped)
        while n < all.len() && did < budget { if !s.lost(&all[n]) { h.push(stand(physics, &mut s.who, &all[n])) } n += 1; did += 1 }
        s.posts.insert(*k, (*mid, h, n));
        if did >= budget { break }
    }

    let mut all = did < budget;
    s.walls.retain(|i, (m, h)| { let keep = away(m) < 220.0; if !keep { physics.remove(*h); if let Some(r) = s.rails.remove(i) { away_with(physics, &mut s.who, r) } } keep });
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
    // and the decks round about, forty metres or so at a time
    'decks: for d in &site.decks.all { for from in (0..d.rows.len() - 1).step_by(SOME) {
        if did >= budget { all = false; break 'decks }
        let to = (from + SOME).min(d.rows.len() - 1);
        let (a, b) = (&d.rows[from], &d.rows[to]);
        let mid = [(a.p[0] + b.p[0]) / 2.0, (a.p[1] + b.p[1]) / 2.0];
        if away(&mid) > 170.0 { continue }
        let i = [mid[0].to_bits(), mid[1].to_bits() ^ a.y.to_bits()];
        if s.walls.contains_key(&i) || s.bad.contains(&i) { continue }
        let faces: Vec<_> = bridge::shape(site, d, &|k| k >= from && k < to, &|p| site.ground(p[0], p[1])).into_iter().filter(|f| f.solid).collect();
        // (one that comes with its railings is more than is done at once: nothing else is done before it)
        if did > 0 && did + 1 + faces.len() / FACES + 2 * (to - from) > budget { all = false; break 'decks }
        let (mut sides, faces): (Vec<_>, Vec<_>) = faces.into_iter().partition(|f| f.rail.is_some());
        sides.sort_by_key(|f| f.rail);
        sides.dedup_by_key(|f| f.rail);
        let points: Vec<_> = faces.iter().flat_map(|f| f.at).map(|p| Vector::new(p[0] as f32, p[1] as f32, p[2] as f32).into()).collect();
        let idx = (0..faces.len() as u32).flat_map(|f| [[f * 4, f * 4 + 1, f * 4 + 2], [f * 4, f * 4 + 2, f * 4 + 3]]).collect();
        did += 1 + faces.len() / FACES + sides.len();
        let mut rails = vec![];
        for (k, side) in sides.iter().filter_map(|f| f.rail) { let p = bridgework::rail(d, k as usize, side); if !s.gone.contains(&foot(p.at)) { rails.push(stand(physics, &mut s.who, &p)) } }
        s.rails.insert(i, rails);
        // (a face that is no face, where a deck is let down to nothing, would be refused with all the others)
        if let Ok(c) = ColliderBuilder::trimesh_with_flags(points, idx, TriMeshFlags::FIX_INTERNAL_EDGES | TriMeshFlags::DELETE_DEGENERATE_TRIANGLES) { s.walls.insert(i, (mid, physics.fixed([0.0; 3], Physics::describe(c.friction(0.9), physics::Layer::Structure, true)))); } else { s.bad.insert(i); }
    } }

    // The ground always has some of it: it is what one would fall through. What one stands on comes whole.
    let rows = budget.saturating_sub(did).max(STEP / 3).saturating_mul(ROWS);
    let (made, whole) = terrain.step(physics, at[0], at[2], rows, &|x, z| site.ground(x, z).or_else(|| site.nothing(x, z).then_some(f64::NAN)), &site.decks.mouths, now);
    s.did = did + made / ROWS;
    s.done = (all && whole).then_some(([at[0], at[2]], now, told));
}

#[cfg(test)]
mod tests {
    use super::*;
    /// No more are known than there is room for: the oldest far off stands again first, and one near by only where all are.
    #[test]
    fn what_is_down_has_a_limit() {
        let mut s = Solid::default();
        let post = |i: usize, far: bool| Post::new([(i % 150) as f64, (i / 150) as f64 + if far { 1000.0 } else { 0.0 }], 0.0, 0.1, 5.0);
        for i in 0..50 { s.down(&post(i, false), RigidBodyHandle::invalid()) }
        for i in 0..DOWN - 50 { s.down(&post(i, true), RigidBodyHandle::invalid()) }
        assert!(s.gone.len() == DOWN && s.over([0.0; 2]).is_empty());
        for i in 0..10 { s.down(&post(DOWN + i, true), RigidBodyHandle::invalid()) }
        assert_eq!(s.over([0.0; 2]), (0..10).map(|i| foot(post(i, true).at)).collect());
        // (whoever is among the far ones keeps those, and loses the first of the others)
        assert_eq!(s.over([75.0, 1070.0]), (0..10).map(|i| foot(post(i, false).at)).collect());
        // (all of them near: the oldest)
        assert_eq!(s.over([75.0, 500.0]).len(), 10);
    }
}
