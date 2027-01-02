//! The solid world: the shared engine's `physics/world.ts`, `layers.ts` and `terrain.ts` on Rapier itself. The axes
//! are the scene's: x east, y up, z south.
use crate::tunnel::Mouth;
use rapier3d::parry::shape::HeightFieldCellStatus;
use rapier3d::prelude::*;
use piedmont_core::Long;
use std::{collections::{BTreeMap, BTreeSet}, sync::Mutex};

/// what a thing is, as a bit, and what it touches (`layers.ts`)
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
#[repr(u32)]
pub enum Layer { Terrain = 0, Structure = 1, Prop = 2, Vehicle = 3, Character = 6 }
const PROJECTILE: u32 = 8;
const TRACK: u32 = 11;
pub fn groups(l: Layer) -> InteractionGroups {
    let bits = |b: &[u32]| b.iter().fold(0, |m, b| m | 1 << b);
    let touches = match l {
        Layer::Terrain => bits(&[3, 4, 5, 6, 7, PROJECTILE, 2, 1]),
        Layer::Structure => bits(&[3, 4, 5, 6, 7, PROJECTILE, 2]),
        Layer::Prop => bits(&[0, 1, 3, 4, 5, 6, 7, PROJECTILE]),
        Layer::Vehicle => bits(&[0, 1, 2, 3, 6, 7, PROJECTILE, 9]),
        Layer::Character => bits(&[0, 1, 2, 3, 5, PROJECTILE, 9]),
    };
    InteractionGroups::new(Group::from_bits_truncate(1 << l as u32), Group::from_bits_truncate(touches), InteractionTestMode::And)
}
/// what a wheel, a foot or a falling thing stands on
pub fn ground_query() -> InteractionGroups { InteractionGroups::new(Group::from_bits_truncate(0xffff), Group::from_bits_truncate(1 | 2 | 4 | 1 << TRACK), InteractionTestMode::And) }
pub fn only(l: Layer) -> InteractionGroups { InteractionGroups::new(Group::from_bits_truncate(0xffff), Group::from_bits_truncate(1 << l as u32), InteractionTestMode::And) }
/// what a pointer can hit: the ground, what stands on it, and whoever is there
pub fn pick_query() -> InteractionGroups {
    let bits = |b: &[u32]| b.iter().fold(0, |m, b| m | 1 << b);
    InteractionGroups::new(Group::from_bits_truncate(0xffff), Group::from_bits_truncate(bits(&[Layer::Terrain as u32, Layer::Structure as u32, Layer::Prop as u32, Layer::Vehicle as u32, Layer::Character as u32])), InteractionTestMode::And)
}
/// what a collider is, by the layer it was put on
pub fn kind_of(c: &Collider) -> &'static str {
    match c.collision_groups().memberships.bits() {
        b if b == 1 << Layer::Terrain as u32 => "ground",
        b if b == 1 << Layer::Structure as u32 => "structure",
        b if b == 1 << Layer::Prop as u32 => "prop",
        b if b == 1 << Layer::Vehicle as u32 => "vehicle",
        b if b == 1 << Layer::Character as u32 => "person",
        _ => "solid",
    }
}

/// two things that hit each other hard, and how hard, N·s
#[derive(Clone, Copy, Debug)]
pub struct Impact { pub a: ColliderHandle, pub b: ColliderHandle, pub impulse: f64, /** the most at one point, and where */ pub peak: f64, pub at: [f64; 3], /** where the two touch */ pub spot: [f64; 3] }
#[derive(Default)]
struct Hits(Mutex<Vec<Impact>>);
impl EventHandler for Hits {
    fn handle_collision_event(&self, _: &RigidBodySet, _: &ColliderSet, _: CollisionEvent, _: Option<&ContactPair>) {}
    fn handle_contact_force_event(&self, _: Real, _: &RigidBodySet, colliders: &ColliderSet, pair: &ContactPair, _: Real) {
        // Contacts with a mesh are solved in clusters and the plain manifolds hold nothing. The TypeScript reads the
        // plain ones, so its ground never does damage, and nor may ours; its houses are boxes and do, and ours are meshes.
        let ground = [pair.collider1, pair.collider2].iter().any(|c| colliders.get(*c).is_some_and(|c| c.collision_groups().memberships.bits() == 1 << Layer::Terrain as u32));
        let (mut impulse, mut peak) = (0.0, 0f64);
        // (told by the one that is a vehicle: what it hits may be a mesh, whose contacts are put together out of many)
        let one = [pair.collider1, pair.collider2].map(|c| colliders.get(c).filter(|c| c.collision_groups().memberships.bits() == 1 << Layer::Vehicle as u32).map(|c| *c.position()));
        let mut sum = [0.0; 3];
        for m in if ground { pair.manifolds() } else { pair.solver_manifolds() } {
            for p in m.points.iter().take(m.data.solver_contacts.len()) {
                let j = f64::from(p.data.impulse);
                (impulse, peak) = (impulse + j, peak.max(j));
                let q = match one { [Some(c), _] => c * p.local_p1, [_, Some(c)] => c * p.local_p2, _ => continue };
                for (s, v) in sum.iter_mut().zip([q.x, q.y, q.z]) { *s += f64::from(v) * j }
            }
        }
        // (where: at the vehicle's middle, which is near enough to hear it by)
        let at = [pair.collider1, pair.collider2].iter().filter_map(|c| colliders.get(*c)).max_by_key(|c| c.collision_groups().memberships.bits() == 1 << Layer::Vehicle as u32).map_or([0.0; 3], |c| { let t = c.translation(); [t.x, t.y, t.z].map(f64::from) });
        if peak > 0.0 { self.0.lock().unwrap().push(Impact { a: pair.collider1, b: pair.collider2, impulse, peak, at, spot: if one == [None, None] || impulse <= 0.0 { at } else { sum.map(|s| s / impulse) } }) }
    }
    fn handle_soft_body_tear_event(&self, _: &SoftBodySet, _: &SoftBodyTearEvent) {}
}

pub const GRAVITY: f64 = 9.81;
/// N: a contact pushing less than this is not an event
const THRESHOLD: f32 = 30_000.0;

pub struct Physics {
    pub gravity: [f64; 3],
    pub bodies: RigidBodySet, pub colliders: ColliderSet, pub broad: BroadPhaseBvh, pub narrow: NarrowPhase,
    pub params: IntegrationParameters, islands: IslandManager, impulse_joints: ImpulseJointSet, multibody_joints: MultibodyJointSet, soft: SoftBodySet, ccd: CCDSolver, pipeline: PhysicsPipeline,
    hits: Hits,
    /// what hit what in the last step
    pub impacts: Vec<Impact>,
    /// and in all the steps since somebody listened: whoever makes it heard empties it
    pub unheard: Vec<Impact>,
}
impl Default for Physics { fn default() -> Self { Self::new(crate::clock::HZ) } }
impl Physics {
    pub fn new(hz: f64) -> Self {
        let params = IntegrationParameters { dt: (1.0 / hz) as f32, num_solver_iterations: 8, ..Default::default() };
        Physics {
            gravity: [0.0, -GRAVITY, 0.0], params, bodies: RigidBodySet::new(), colliders: ColliderSet::new(), broad: BroadPhaseBvh::new(), narrow: NarrowPhase::new(), islands: IslandManager::new(),
            impulse_joints: ImpulseJointSet::new(), multibody_joints: MultibodyJointSet::new(), soft: SoftBodySet::new(), ccd: CCDSolver::new(), pipeline: PhysicsPipeline::new(), hits: Hits::default(), impacts: vec![], unheard: vec![],
        }
    }
    /// m/s² everything falls with now
    pub fn falls(&self) -> f64 { -self.gravity[1] }
    pub fn step(&mut self) {
        let g = self.gravity;
        self.pipeline.step(Vector::new(g[0] as f32, g[1] as f32, g[2] as f32), &self.params, &mut self.islands, &mut self.broad, &mut self.narrow, &mut self.bodies, &mut self.colliders, &mut self.impulse_joints, &mut self.multibody_joints, &mut self.soft, &mut self.ccd, &(), &self.hits);
        self.impacts.clear();
        self.impacts.append(&mut self.hits.0.lock().unwrap());
        if self.unheard.len() < 200 { self.unheard.extend_from_slice(&self.impacts) }
    }
    /// a collider that belongs to a layer, and says when it is hit if `events`
    pub fn describe(b: ColliderBuilder, l: Layer, events: bool) -> ColliderBuilder {
        let b = b.collision_groups(groups(l)).solver_groups(groups(l));
        if events { b.active_events(ActiveEvents::CONTACT_FORCE_EVENTS).contact_force_event_threshold(THRESHOLD) } else { b }
    }
    pub fn remove(&mut self, body: RigidBodyHandle) { self.bodies.remove(body, &mut self.islands, &mut self.colliders, &mut self.impulse_joints, &mut self.multibody_joints, &mut self.soft, true); }
    pub fn fixed(&mut self, at: [f64; 3], collider: ColliderBuilder) -> RigidBodyHandle {
        // A mesh is not closed, and what Rapier takes for its weight may be a few grams. The wheels ask for that weight before they
        // brake, and on a stunt or a bridge neither the brake nor the rolling of the tyres did anything. Without one it is as firm as the ground.
        let collider = if collider.shape.as_trimesh().is_some() { collider.density(0.0) } else { collider };
        let b = self.bodies.insert(RigidBodyBuilder::fixed().translation(Vector::new(at[0] as f32, at[1] as f32, at[2] as f32)));
        let c = self.colliders.insert_with_parent(collider, b, &mut self.bodies);
        self.show(c);
        b
    }
    /// a surface is one that carries a car through a hollow from now on, or no longer
    pub fn carries(&mut self, body: RigidBodyHandle, on: bool) {
        for c in self.bodies.get(body).map_or(vec![], |b| b.colliders().to_vec()) { if let Some(c) = self.colliders.get_mut(c) { c.user_data = if on { c.user_data | CARRIES } else { c.user_data & !CARRIES } } }
    }
    /// a body that is moved by hand and pushes what is in its way
    pub fn carried(&mut self, at: Vector, turn: Rotation, collider: ColliderBuilder) -> (RigidBodyHandle, ColliderHandle) {
        let b = self.bodies.insert(RigidBodyBuilder::kinematic_position_based().pose(Pose::from_parts(at, turn)));
        let c = self.colliders.insert_with_parent(collider.active_collision_types(ActiveCollisionTypes::all()), b, &mut self.bodies);
        self.show(c);
        (b, c)
    }
    /// Whoever asks what is in the way sees it where it is now, and not only after the next step: where its body is, and
    /// its own place on that. (A post's body is in the middle of the map, and there it stood until the step after.)
    pub fn show(&mut self, c: ColliderHandle) {
        let Some(k) = self.colliders.get_mut(c) else { return };
        if let Some(b) = k.parent().and_then(|b| self.bodies.get(b)) { let p = *b.position() * k.position_wrt_parent().copied().unwrap_or(Pose::IDENTITY); k.set_position(p) }
        let a = k.compute_aabb();
        self.broad.set_aabb(&self.params, c, a);
    }
    /// How much of the way to a place can be seen along, 0 to 1, for a camera: walls and roofs are in its way, and a trunk or a post is not.
    pub fn sight(&self, from: [f64; 3], way: [f64; 3]) -> Option<f64> {
        let v = |a: [f64; 3]| Vector::new(a[0] as f32, a[1] as f32, a[2] as f32);
        let wide = |_: ColliderHandle, c: &Collider| c.user_data & THIN == 0;
        let q = self.broad.as_query_pipeline(self.narrow.query_dispatcher(), &self.bodies, &self.colliders, QueryFilter { groups: Some(only(Layer::Structure)), predicate: Some(&wide), ..Default::default() });
        q.cast_ray(&Ray::new(v(from), v(way)), 1.0, true).map(|h| f64::from(h.1))
    }
    /// how far down (or along any way) the first solid thing is; `skip` is whoever asks
    pub fn ray(&self, from: [f64; 3], dir: [f64; 3], far: f64, groups: InteractionGroups, skip: Option<RigidBodyHandle>) -> Option<(f64, [f64; 3], ColliderHandle)> {
        let v = |a: [f64; 3]| Vector::new(a[0] as f32, a[1] as f32, a[2] as f32);
        let q = self.broad.as_query_pipeline(self.narrow.query_dispatcher(), &self.bodies, &self.colliders, QueryFilter { groups: Some(groups), exclude_rigid_body: skip, ..Default::default() });
        q.cast_ray_and_get_normal(&Ray::new(v(from), v(dir)), far as f32, true).map(|(c, h)| (f64::from(h.time_of_impact), [h.normal.x, h.normal.y, h.normal.z].map(f64::from), c))
    }
}

/// what a collider says that a camera looks past
pub const THIN: u128 = 1;
/// What a collider says that carries a car at many times its weight, as a loop does: its springs end in rubber there (`Car::stops`).
/// The ways of stunts have it, and whoever makes a surface of its own can give it that: `.user_data(CARRIES)`, or `Physics::carries`.
pub const CARRIES: u128 = 4;

/* ---- the ground ---- */

const TILE: f64 = 64.0;
const CELLS: usize = 64;
const RADIUS: f64 = 180.0;
const COVER: f64 = 0.15;
/// `cut`: the tunnels' mouths it is cut open for
/// `whole`: it was all there when this was made
struct Patch { body: RigidBodyHandle, at: [f64; 2], cut: Vec<Mouth>, whole: bool }
/// The ground under the player as height fields, 64 m square with a height each metre: `terrain.ts`. It is sampled from
/// whatever `height` answers, so the drawn ground and the solid one are the same.
#[derive(Default)]
pub struct Terrain { tiles: BTreeMap<(i32, i32), Patch>, /** the one that is being made */ half: Option<Half>, /** those there is no ground for, as things stand */ none: BTreeSet<(i32, i32)>, mark: u64 }
/// a square that a tunnel's hole takes a part of is looked at in so many pieces a side
const FINE: usize = 4;
/// heights along a side
const N: usize = CELLS + 1;
/// a height field as far as it is made
/// `gone`: posts with nothing under them; `open`: some were not there yet
struct Half { key: (i32, i32), h: Vec<f32>, good: usize, sum: f64, at: usize, gone: Vec<usize>, open: bool }
impl Half {
    fn new(key: (i32, i32)) -> Half { Half { key, h: vec![f32::NAN; N * N], good: 0, sum: 0.0, at: 0, gone: vec![], open: false } }
    /// so many more rows; how many there were left to make
    fn rows(&mut self, most: usize, height: &dyn Fn(f64, f64) -> Option<f64>) -> usize {
        let (x0, z0) = (f64::from(self.key.0) * TILE, f64::from(self.key.1) * TILE);
        let to = (self.at + most.min(N)).min(N);
        // rapier's columns are x and its rows z
        for a in self.at..to { for b in 0..N {
            let Some(y) = height(x0 + (a as f64 / CELLS as f64) * TILE, z0 + (b as f64 / CELLS as f64) * TILE) else { self.open = true; continue };
            // (not a number: there is nothing there, and there will not be)
            if !y.is_finite() { self.gone.push(a * N + b); continue }
            self.h[a * N + b] = y as f32;
            self.good += 1;
            self.sum += y;
        } }
        to - std::mem::replace(&mut self.at, to)
    }
}
impl Terrain {
    pub fn len(&self) -> usize { self.tiles.len() }
    pub fn is_empty(&self) -> bool { self.tiles.is_empty() }
    /// all of it is made again: what is solid stays as it was made, also when finer ground has come since
    pub fn clear(&mut self, p: &mut Physics) { for t in std::mem::take(&mut self.tiles).into_values() { p.remove(t.body) } (self.half, self.none) = (None, BTreeSet::new()) }
    pub fn has(&self, x: f64, z: f64) -> bool { self.tiles.contains_key(&((x / TILE).floor() as i32, (z / TILE).floor() as i32)) }
    /// builds what is missing round a place, nearest first, `budget` at a time, and drops what is far behind
    pub fn update(&mut self, p: &mut Physics, x: f64, z: f64, budget: usize, height: &dyn Fn(f64, f64) -> Option<f64>, mouths: &[Mouth]) -> usize {
        let to = |v: f64| (v / TILE).floor() as i32;
        let away = |i: i32, j: i32| piedmont_core::jsmath::hypot((f64::from(i) + 0.5) * TILE - x, (f64::from(j) + 0.5) * TILE - z);
        let cuts = |i: i32, j: i32| -> Vec<Mouth> { let at = [(f64::from(i) + 0.5) * TILE, (f64::from(j) + 0.5) * TILE]; mouths.iter().filter(|m| m.near(at, TILE * 0.71 + 1.0)).copied().collect() };
        // (one that was made before the road into the hill was there is made again)
        self.tiles.retain(|k, t| { let keep = mouths.is_empty() || cuts(k.0, k.1).iter().all(|m| t.cut.contains(m)); if !keep { p.remove(t.body) } keep });
        let mut todo = vec![];
        for i in to(x - RADIUS)..=to(x + RADIUS) { for j in to(z - RADIUS)..=to(z + RADIUS) { if away(i, j) <= RADIUS + TILE && !self.tiles.contains_key(&(i, j)) { todo.push((away(i, j), i, j)) } } }
        todo.sort_by(|a, b| a.0.total_cmp(&b.0));
        let mut built = 0;
        for (_, i, j) in todo {
            if built >= budget { break }
            if self.build(p, i, j, height, &cuts(i, j)) { built += 1 }
        }
        self.tiles.retain(|_, t| { let keep = piedmont_core::jsmath::hypot(t.at[0] - x, t.at[1] - z) < RADIUS + TILE * 1.5; if !keep { p.remove(t.body) } keep });
        built
    }
    fn build(&mut self, p: &mut Physics, i: i32, j: i32, height: &dyn Fn(f64, f64) -> Option<f64>, mouths: &[Mouth]) -> bool {
        let mut h = Half::new((i, j));
        h.rows(N, height);
        self.finish(p, h, mouths)
    }
    /// The same a few rows at a time, for whoever has a picture to draw: how many were made, and whether all is there now.
    /// What somebody stands on or is about to is not waited for. `mark`: another one where the ground is another.
    #[allow(clippy::too_many_arguments)]
    pub fn step(&mut self, p: &mut Physics, x: f64, z: f64, rows: usize, height: &dyn Fn(f64, f64) -> Option<f64>, mouths: &[Mouth], mark: u64) -> (usize, bool) {
        let to = |v: f64| (v / TILE).floor() as i32;
        let away = |k: (i32, i32)| ((f64::from(k.0) + 0.5) * TILE - x).long((f64::from(k.1) + 0.5) * TILE - z);
        let cuts = |k: (i32, i32)| -> Vec<Mouth> { let at = [(f64::from(k.0) + 0.5) * TILE, (f64::from(k.1) + 0.5) * TILE]; mouths.iter().filter(|m| m.near(at, TILE * 0.71 + 1.0)).copied().collect() };
        if self.mark != mark {
            (self.mark, self.none, self.half) = (mark, Default::default(), None);
            // (one that was made before the road into the hill was there is made again, and so is one that some ground was missing of)
            if !mouths.is_empty() || self.tiles.values().any(|t| !t.whole) { self.tiles.retain(|k, t| { let keep = t.whole && cuts(*k).iter().all(|m| t.cut.contains(m)); if !keep { p.remove(t.body) } keep }) }
        }
        self.tiles.retain(|k, t| { let keep = away(*k) < RADIUS + TILE * 1.5; if !keep { p.remove(t.body) } keep });
        let mut made = 0;
        loop {
            let next = (to(x - RADIUS)..=to(x + RADIUS)).flat_map(|i| (to(z - RADIUS)..=to(z + RADIUS)).map(move |j| (i, j))).filter(|k| away(*k) <= RADIUS + TILE && !self.tiles.contains_key(k) && !self.none.contains(k)).min_by(|a, b| away(*a).total_cmp(&away(*b)));
            let Some(k) = next else { return (made, true) };
            let now = away(k) < TILE * 0.75;
            if made >= rows && !now { return (made, false) }
            // (one that is half made is finished first, if nothing is more urgent)
            let mut h = match self.half.take() { Some(h) if !now || h.key == k => h, _ => Half::new(k) };
            made += h.rows(if now { N } else { rows - made }, height);
            if h.at < N { self.half = Some(h); return (made, false) }
            let k = h.key;
            if self.tiles.contains_key(&k) { continue }
            if !self.finish(p, h, &cuts(k)) { self.none.insert(k); }
        }
    }
    fn finish(&mut self, p: &mut Physics, Half { key: (i, j), mut h, good, sum, gone: none, open: some, .. }: Half, mouths: &[Mouth]) -> bool {
        let (x0, z0) = (f64::from(i) * TILE, f64::from(j) * TILE);
        if (good as f64) < (N * N) as f64 * COVER { return false }
        let mean = (sum / good as f64) as f32;
        for v in &mut h { if v.is_nan() { *v = mean } }
        let at = [x0 + TILE / 2.0, z0 + TILE / 2.0];
        // A square that reaches into a tunnel's mouth is no ground. (Where the hill goes up steeply one square may go from the road to over the roof: none of
        // its corners is in the hole, and it would stand across it like a wall. So it is asked within as well.)
        let open = |a: usize, b: usize| {
            let c = |k: usize, l: usize| f64::from(h[(a + k) * N + b + l]);
            let (c, many) = ([c(0, 0), c(1, 0), c(0, 1), c(1, 1)], 4u8);
            let steep = c.iter().fold(f64::MIN, |a, b| a.max(*b)) - c.iter().fold(f64::MAX, |a, b| a.min(*b)) > 1.0;
            (0..=many).flat_map(|i| (0..=many).map(move |j| (i, j))).filter(|(i, j)| steep || i % many == 0 && j % many == 0).any(|(i, j)| {
                let (u, v) = (f64::from(i) / f64::from(many), f64::from(j) / f64::from(many));
                let y = (c[0] * (1.0 - u) + c[1] * u) * (1.0 - v) + (c[2] * (1.0 - u) + c[3] * u) * v;
                let q = [x0 + a as f64 + u, y, z0 + b as f64 + v];
                mouths.iter().any(|m| m.has(q))
            })
        };
        let gone: Vec<(usize, usize)> = if mouths.is_empty() { vec![] } else { (0..CELLS * CELLS).map(|i| (i / CELLS, i % CELLS)).filter(|c| open(c.0, c.1)).collect() };
        let none: BTreeSet<usize> = none.into_iter().collect();
        let gone: Vec<(usize, usize)> = if none.is_empty() { gone } else { (0..CELLS * CELLS).map(|i| (i / CELLS, i % CELLS)).filter(|(a, b)| gone.contains(&(*a, *b)) || [(0, 0), (0, 1), (1, 0), (1, 1)].iter().any(|(k, l)| none.contains(&((a + k) * N + b + l)))).collect() };
        // What of such a square lies outside the hole is still ground, as it is drawn: a street that passes over the way in may end on it.
        let (mut at_, mut left): (Vec<Vector>, Vec<[u32; 3]>) = (vec![], vec![]);
        if !mouths.is_empty() { for (a, b) in &gone {
            let c = |k: usize, l: usize| f64::from(h[(a + k) * N + b + l]);
            if none.contains(&(a * N + b)) || none.contains(&((a + 1) * N + b)) || none.contains(&(a * N + b + 1)) || none.contains(&((a + 1) * N + b + 1)) { continue }
            let q = |i: usize, j: usize| { let (u, v) = (i as f64 / FINE as f64, j as f64 / FINE as f64); [x0 + *a as f64 + u, (c(0, 0) * (1.0 - u) + c(1, 0) * u) * (1.0 - v) + (c(0, 1) * (1.0 - u) + c(1, 1) * u) * v, z0 + *b as f64 + v] };
            for i in 0..FINE { for j in 0..FINE {
                let four = [q(i, j), q(i, j + 1), q(i + 1, j + 1), q(i + 1, j)];
                if four.iter().any(|p| mouths.iter().any(|m| m.has(*p))) { continue }
                let k = at_.len() as u32;
                at_.extend(four.map(|p| Vector::new((p[0] - at[0]) as f32, p[1] as f32, (p[2] - at[1]) as f32)));
                left.extend([[k, k + 1, k + 2], [k, k + 2, k + 3]]);
            } }
        } }
        let mut field = HeightField::new(Array2::new(N, N, h), Vector::new(TILE as f32, 1.0, TILE as f32));
        for (a, b) in gone { field.set_cell_status(b, a, HeightFieldCellStatus::CELL_REMOVED) }
        let c = ColliderBuilder::new(SharedShape::new(field)).friction(1.0);
        let body = p.fixed([at[0], 0.0, at[1]], Physics::describe(c, Layer::Terrain, false));
        if let (false, Ok(c)) = (left.is_empty(), ColliderBuilder::trimesh(at_, left)) {
            let c = p.colliders.insert_with_parent(Physics::describe(c.friction(1.0).density(0.0), Layer::Terrain, false), body, &mut p.bodies);
            p.show(c);
        }
        self.tiles.insert((i, j), Patch { body, at, cut: mouths.to_vec(), whole: !some });
        true
    }
}
