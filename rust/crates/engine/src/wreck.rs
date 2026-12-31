//! One rule for all that a vehicle can run into: a thing breaks when what the vehicle brings against it, half its mass
//! times the square of how fast it comes straight at it, is more than it takes to break the thing. The vehicle goes on
//! with what is left of that. What a blast did not break has taken so much of it, and the next one finds the rest (`Scar`).
//! What does not break stops whoever comes, and whoever comes fast at something that stops them goes over
//! it end over end. How much a thing takes stands in its `Post`: trees by how thick they are, a pole or a barrier by what
//! it is made of. Whoever else breaks things, such as an explosion, asks `World::knock`.
use crate::{arms::MISSILE, car::{dot, Event, V}, modes::row::Medium, physics::{groups, only, Impact, Layer, Physics, THIN}, solid::foot, stand::{Made, Post}, World};
use rapier3d::{parry::query::ShapeCastOptions, prelude::*};
use std::collections::HashMap;

/// How much of a vehicle's energy gets into what it hits; the rest goes into its own metal. The numbers here are of the
/// vehicle's energy, so whatever was measured on the thing itself is divided by it.
const SHARE: f64 = 0.35;
/// J of a vehicle that fell a tree with a trunk of radius `r`: 38.7 times its thickness in cm to the power of 2.31, as
/// rocks that roll into woods have it (Dorren and Berger); `hard`: against a fir
pub fn tree(r: f64, hard: f64) -> f64 { 38.7 * (r * 200.0).powf(2.31) * hard / SHARE }

piedmont_tune::knobs! {
    /// what a crash does
    pub struct Crash "crash", "Crashes" in "arms" {
        strong: "Pole and tree strength", "x", [0.1, 10.0, 0.1], 1.0, "Force needed to break them, relative to what they are made of.";
        over: "Flip speed", "m/s", [5.0, 60.0, 1.0], 13.0, "Hitting something solid head-on faster than this flips the vehicle.";
        twice: "Trunk for two missiles", "cm", [10.0, 300.0, 5.0], 25.0, "A trunk this wide needs two missiles to fall, one three times as wide needs three. Thinner ones fall to one.";
        deep: "Dent depth", "x", [0.0, 4.0, 0.05], 1.0, "How far bodywork is pushed in where it is hit. Never more than 35 cm.";
    }
}
/// loose pieces at a time, and m from the player that they are let go: as far as they are seen from the air
const MANY: usize = 60;
const FAR: f64 = 1000.0;
/// what is loose: neither a wheel nor a car meets it
const LOOSE: u32 = 7;
/// m: a trunk so thick stays in the way when it has come down, so much of its length and of its thickness: the rest is twigs
const LOG: f64 = 0.12;
const BARE: f64 = 0.6;
const THICK: f64 = 0.8;
/// kg: a piece so heavy is in the way as well, once it has come to rest
const HEAVY: f64 = 300.0;

/// Something that broke off. `from`: the middle of it and its turn when it did; a tree has no body and leans over instead,
/// so many radians towards `way`.
pub struct Fallen { pub n: u32, pub post: Post, pub from: Pose, pub body: Option<RigidBodyHandle>, pub lean: f64, pub way: [f64; 2], spin: f64, end: f64, /** the trunk as something to run into, once it lies */ log: Option<RigidBodyHandle>, /** nothing more becomes of it */ done: bool }
impl Fallen { /** nothing solid is left of it */ pub(crate) fn leave(&self, p: &mut Physics) { for b in self.body.into_iter().chain(self.log) { p.remove(b) } } }
/// Something to be heard: what it is made of and how much it took to break. `lands`: it is a tree, and this is when it comes down.
#[derive(Clone, Copy, Debug)]
pub struct Broke { pub made: Made, pub at: V, pub hold: f64, pub lands: bool }
/// What was hit by a blast and still stands: how much of what it holds that took, 0 to 1; and where it was hit, the way
/// there from its middle and m over its foot. `n`: which hit that was, counted from the first.
#[derive(Clone, Copy, Debug)]
pub struct Scar { pub post: Post, pub took: f64, pub way: [f64; 2], pub high: f64, n: u32 }
/// so many of them are known, wherever they stand: then the one that was hit longest ago is whole again
pub const SCARS: usize = 1000;
/// less than this share of what a thing holds does nothing to it
const LEAST: f64 = 0.04;
/// so many wait to be heard at most
const TOLD: usize = 32;
#[derive(Default)]
pub struct Wreck { pub numbers: Crash, /** by `foot` */ pub scars: HashMap<[i32; 2], Scar>, hits: u32, pub all: Vec<Fallen>, /** what broke since somebody listened last */ pub unheard: Vec<Broke>, count: u32, /** s until one can go over again */ calm: f64, /** how whoever goes over turns, until it touches something */ over: Option<V> }

fn vec(v: V) -> Vector { Vector::new(v[0] as f32, v[1] as f32, v[2] as f32) }
fn of(v: Vector) -> V { [v.x, v.y, v.z].map(f64::from) }
fn plus(a: V, b: V, k: f64) -> V { [0, 1, 2].map(|i| a[i] + b[i] * k) }
/// what a shape that goes on like this meets in the next step: the thing, and the way it looks at whoever comes
fn meets(p: &Physics, shape: &dyn Shape, at: &Pose, v: V, dt: f64, breaks: bool, me: Option<RigidBodyHandle>) -> Option<(ColliderHandle, V)> {
    let mine = |_: ColliderHandle, c: &Collider| (c.user_data & BREAKS != 0) == breaks;
    let q = p.broad.as_query_pipeline(p.narrow.query_dispatcher(), &p.bodies, &p.colliders, QueryFilter { groups: Some(only(Layer::Structure)), predicate: Some(&mine), exclude_rigid_body: me, ..Default::default() });
    let how = ShapeCastOptions { max_time_of_impact: (dt * 1.5) as f32, target_distance: 0.03, stop_at_penetration: false, compute_impact_geometry_on_penetration: true };
    q.cast_shape(at, vec(v), shape, how).map(|(c, h)| (c, of(h.normal1)))
}
/// is nobody and nothing there that this would be put into?
fn clear(p: &Physics, shape: &dyn Shape, at: Pose) -> bool {
    [Layer::Vehicle, Layer::Character].into_iter().all(|l| p.broad.as_query_pipeline(p.narrow.query_dispatcher(), &p.bodies, &p.colliders, QueryFilter { groups: Some(only(l)), ..Default::default() }).intersect_shape(at, shape).next().is_none())
}
/// what a collider says that can be broken, besides being `THIN`
pub const BREAKS: u128 = 2;
pub(crate) fn marks(p: &Post) -> u128 { if p.hold.is_finite() { THIN | BREAKS } else { THIN } }

/// How much of a whole missile a trunk stands that is to need two of them, and three: also those that land a few steps from
/// it add up to that, and one that hits it dead on does not.
const TWO: f64 = 1.25;
const THREE: f64 = 2.1;

impl World {
    /// J of a blast that it takes to break this when nothing has hit it yet. A vehicle meets a trunk for what it is. A missile
    /// would fell anything below a metre at once, so for blasts a trunk counts by its width (`Crash::twice`).
    pub fn stands(&self, p: &Post) -> f64 {
        let n = &self.solid.wreck.numbers;
        let wide = p.r * 200.0;
        let least = if p.tree <= 0.0 || wide < n.twice { 0.0 } else if wide < n.twice * 3.0 { TWO } else { THREE };
        (p.hold.max(least * MISSILE.energy)) * n.strong
    }
    /// J of a vehicle that it takes to break this now
    pub fn holds(&self, p: &Post) -> f64 { let w = &self.solid.wreck; p.hold * w.numbers.strong * (1.0 - w.scars.get(&foot(p.at)).map_or(0.0, |s| s.took)) }
    /// a blast at `at` that was not enough for this: it remembers
    pub(crate) fn scar(&mut self, post: &Post, energy: f64, at: V) {
        let w = &mut self.solid.wreck;
        let share = energy / (post.hold * w.numbers.strong);
        if !(share >= LEAST) { return }
        w.hits += 1;
        let (x, z) = (at[0] - post.at[0], at[2] - post.at[1]);
        let l = x.hypot(z);
        let s = w.scars.entry(foot(post.at)).or_insert(Scar { post: *post, took: 0.0, way: [1.0, 0.0], high: 0.0, n: 0 });
        *s = Scar { post: *post, took: (s.took + share).min(1.0), way: if l > 0.01 { [x / l, z / l] } else { s.way }, high: (at[1] - post.y).clamp(0.4, post.high.min(3.0).max(0.4)), n: w.hits };
        if w.scars.len() > SCARS { if let Some(k) = w.scars.iter().min_by_key(|s| s.1.n).map(|s| *s.0) { w.scars.remove(&k); } }
    }
    /// Breaks what stands there, if `energy` is enough: it goes off at `push`, m/s. Says what it was.
    pub fn knock(&mut self, who: ColliderHandle, energy: f64, push: V) -> Option<Post> {
        let (post, body) = *self.solid.who.get(&who).filter(|w| energy >= self.holds(&w.0))?;
        self.solid.wreck.scars.remove(&foot(post.at));
        self.solid.who.remove(&who);
        self.solid.down(&post, body);
        self.physics.remove(body);
        let fast = push[0].hypot(push[2]).max(0.1);
        let (d, v) = ([push[0] / fast, push[2] / fast], fast.min(22.0));
        let half = post.high / 2.0;
        let turn = if post.run == [0.0; 2] { Rotation::IDENTITY } else { Rotation::from_rotation_y((-post.run[1]).atan2(post.run[0]) as f32) };
        let from = Pose::from_parts(vec([post.at[0], post.y + half, post.at[1]]), turn);
        let wreck = &mut self.solid.wreck;
        wreck.count += 1;
        if wreck.unheard.len() < TOLD { wreck.unheard.push(Broke { made: post.made, at: of(from.translation), hold: post.hold, lands: false }) }
        let mut f = Fallen { n: wreck.count, post, from, body: None, lean: 0.0, way: d, spin: 0.0, end: 0.0, log: None, done: false };
        if post.tree > 0.0 {
            // over the ground it comes down on, a little up on its own crown
            let l = post.tree;
            let tip = self.site.as_ref().and_then(|s| s.beyond(post.at[0] + d[0] * l * 0.8, post.at[1] + d[1] * l * 0.8, post.y + l)).unwrap_or(post.y);
            f.end = (std::f64::consts::FRAC_PI_2 - (tip - post.y).atan2(l * 0.8) - 0.07).clamp(0.6, 2.1);
            f.spin = (0.12 + v * 0.8 / l).min(1.2);
        } else {
            // hit low, it goes with whoever hit it and its top comes back over them
            let spin = (0.35 * v / half.max(0.3)).min(6.0);
            let b = self.physics.bodies.insert(RigidBodyBuilder::dynamic().pose(from).linvel(vec([d[0] * v * 0.45, 0.6 + v * 0.07 + push[1].max(0.0), d[1] * v * 0.45])).angvel(vec([-d[1] * spin, 0.0, d[0] * spin])).angular_damping(0.4));
            let to = InteractionGroups::new(Group::from_bits_truncate(1 << LOOSE), Group::from_bits_truncate(1 << Layer::Terrain as u32 | 1 << Layer::Structure as u32), InteractionTestMode::And);
            let r = post.r.max(0.04) as f32;
            let c = if post.run == [0.0; 2] { ColliderBuilder::cylinder(half as f32, r) } else { ColliderBuilder::cuboid((post.run[0].hypot(post.run[1]) * 0.94) as f32, half as f32, r) };
            let c = self.physics.colliders.insert_with_parent(c.mass(post.mass as f32).friction(0.7).restitution(0.15).collision_groups(to).solver_groups(to), b, &mut self.physics.bodies);
            self.physics.show(c);
            // (an arm lies on the ground too, and not in it)
            if post.arm != [0.0; 3] {
                let at = vec([post.arm[0], post.arm[1] - half, post.arm[2]]);
                let c = self.physics.colliders.insert_with_parent(ColliderBuilder::ball(0.15).translation(at).mass(post.mass as f32 * 0.1).friction(0.7).collision_groups(to).solver_groups(to), b, &mut self.physics.bodies);
                self.physics.show(c);
            }
            f.body = Some(b);
        }
        self.solid.wreck.all.push(f);
        Some(post)
    }
    /// Before a vehicle moves on: what it meets in this step breaks or stops it.
    pub(crate) fn ram(&mut self, dt: f64) {
        self.solid.wreck.calm -= dt;
        let me = if let Some(c) = &self.car { Some((c.body, c.collider, c.spec.mass, c.velocity(&self.physics))) }
            // (somebody on foot, on two or on four, breaks nothing)
            else { self.rider.as_ref().filter(|r| !r.row.on_foot() && r.row.medium != Medium::Water).and_then(|r| Some((r.body()?, r.solid()?, r.row.mass, r.state.vel))) };
        let Some((body, collider, mass, was)) = me else { self.solid.wreck.over = None; return };
        // (a car's hold on itself in the air is for jumps: this is none)
        if let Some(o) = self.solid.wreck.over {
            let b = &mut self.physics.bodies[body];
            let off = plus(of(b.angvel()), o, -1.0);
            if self.solid.wreck.calm > -1.5 && dot(off, off) < dot(o, o) * 0.04 { b.set_angvel(vec(o), true) } else { self.solid.wreck.over = None }
        }
        if !(dot(was, was) > 1.0 && dot(was, was).is_finite()) { return }
        let Some((shape, at)) = self.physics.colliders.get(collider).map(|c| (c.shared_shape().clone(), *self.physics.bodies[body].position() * c.position_wrt_parent().copied().unwrap_or(Pose::IDENTITY))) else { return };
        let (mut v, mut stopped) = (was, None);
        for _ in 0..8 {
            let Some((c, n)) = meets(&self.physics, &*shape, &at, v, dt, true, Some(body)) else { break };
            let Some((post, _)) = self.solid.who.get(&c).copied() else { break };
            let n = face(&post, n, v);
            let into = -dot(v, n);
            if into <= 0.3 { break }
            // (its own weight is in the way too)
            let left = (into * into - 2.0 * self.holds(&post) / mass).max(0.0).sqrt() * mass / (mass + post.mass * 0.25);
            if self.knock(c, 0.5 * mass * into * into, plus([0.0; 3], n, -into)).is_none() { stopped = Some((c, n, into, post.y + post.high)); break }
            v = plus(v, n, into - left);
            let mid = of(at.translation);
            self.felt(mass, into - left, collider, c, [mid, crate::arms::beside(&post, mid)]);
        }
        if self.rider.is_some() {
            // (what does not break is in its way by itself)
            if v != was { let k = (dot(v, v) / dot(was, was)).sqrt(); let s = &mut self.rider.as_mut().unwrap().state; (s.vel, s.speed, s.slide) = (v, s.speed * k, s.slide * k) }
            return
        }
        // against what cannot break, or did not
        if stopped.is_none() && dot(v, v) > self.solid.wreck.numbers.over.powi(2) {
            stopped = meets(&self.physics, &*shape, &at, v, dt, false, Some(body)).filter(|h| h.1[1].abs() < 0.5)
                // (the front of a loop is as steep as a wall, and is driven up)
                .filter(|h| !self.stunts().is_some_and(|s| self.physics.colliders.get(h.0).and_then(|c| c.parent()).is_some_and(|b| s.has(b)))).map(|(c, n)| {
                let l = n[0].hypot(n[2]).max(1e-6);
                let n = [n[0] / l, 0.0, n[2] / l];
                (c, n, -dot(v, n), self.solid.who.get(&c).map_or(f64::INFINITY, |w| w.0.y + w.0.high))
            });
        }
        let mut turn = [0.0; 3];
        if let Some((c, n, into, top)) = stopped.filter(|s| s.2 > self.solid.wreck.numbers.over && self.solid.wreck.calm <= 0.0) {
            self.solid.wreck.calm = 1.0;
            // Its front stops and its back goes on: up, and over its nose. Over what is low it goes on, off what is high it comes back.
            let on = if top < f64::from(at.translation.y) + 0.6 { 0.4 } else { -0.15 };
            v = plus(v, n, into * (1.0 - on));
            // (it has to be up as fast as its nose goes down, or that digs in and there it stays)
            let lift = (into * 0.32).clamp(4.5, 10.0);
            v[1] = v[1].max(0.0) + lift;
            let spin = (lift / f64::from(shape.compute_local_aabb().half_extents().x).max(0.8) * 1.15).min(7.0);
            turn = [-n[2] * spin, 0.0, n[0] * spin];
            self.solid.wreck.over = Some(turn);
            let mid = of(at.translation);
            // (where it met that nobody says: on the side of it that went there)
            let spot = self.solid.who.get(&c).map_or(plus(mid, n, -3.0), |w| crate::arms::beside(&w.0, mid));
            self.felt(mass, into * (1.0 - on.max(0.0)), collider, c, [mid, spot]);
        }
        if v != was { if let Some(c) = &self.car {
            c.shove(&mut self.physics, plus(v, was, -1.0), [0.0; 3]);
            if turn != [0.0; 3] { self.physics.bodies[body].set_angvel(vec(turn), true) }
        } }
    }
    /// the vehicle lost so much of its speed on something: heard, and counted as `Car::hit` counts it
    fn felt(&mut self, mass: f64, lost: f64, a: ColliderHandle, b: ColliderHandle, [at, spot]: [V; 2]) {
        let j = mass * lost;
        let World { physics, arms, .. } = self;
        arms.dents.hit(physics, [a, b], j, spot);
        self.physics.unheard.push(Impact { a, b, impulse: j, peak: j.max(1300.0), at, spot });
        let Some(s) = self.car.as_mut().map(|c| &mut c.state) else { return };
        let d = lost / 40.0;
        s.damage = (s.damage + d).min(1.0);
        s.event = if d > 0.08 { Event::Crash } else { Event::Bump }
    }
    /// what is on its way down goes on, and what is far off or too much is forgotten
    pub(crate) fn fall(&mut self, dt: f64) {
        self.tidy();
        let at = self.here();
        let World { solid, physics, .. } = self;
        let Wreck { all: w, unheard, .. } = &mut solid.wreck;
        for f in w.iter_mut().filter(|f| f.post.tree > 0.0 && (f.spin != 0.0 || f.lean < f.end)) {
            f.spin += 1.5 * physics.falls() / f.post.tree * f.lean.max(0.02).sin() * dt;
            f.lean += f.spin * dt;
            if f.lean >= f.end {
                if f.spin > 0.3 && unheard.len() < TOLD { let l = f.post.tree * 0.5; unheard.push(Broke { made: Made::Wood, at: [f.post.at[0] + f.way[0] * l, f.post.y, f.post.at[1] + f.way[1] * l], hold: f.post.hold, lands: true }) }
                f.lean = f.end; f.spin = if f.spin > 0.25 { f.spin * -0.12 } else { 0.0 }
            }
        }
        // what is large is in the way from then on, unless somebody is just there
        for f in w.iter_mut().filter(|f| !f.done) {
            if f.post.tree > 0.0 {
                if f.post.r < LOG { f.done = true; continue }
                if f.spin != 0.0 || f.lean < f.end { continue }
                let (half, r, (up, flat)) = (f.post.tree * BARE / 2.0, f.post.r * THICK, (f.lean.cos(), f.lean.sin()));
                let along = [f.way[0] * flat, up, f.way[1] * flat];
                let at = Pose::from_parts(vec(plus([f.post.at[0], f.post.y, f.post.at[1]], along, half)), Rotation::from_rotation_arc(Vector::Y, vec(along)));
                let c = ColliderBuilder::cylinder(half as f32, r as f32);
                if !clear(physics, &*c.shape, at) { continue }
                f.log = Some(physics.fixed([0.0; 3], Physics::describe(c.position(at).friction(0.8).user_data(THIN), Layer::Prop, true)));
                f.done = true;
            } else if let Some(b) = f.body.and_then(|b| physics.bodies.get(b)) {
                if f.post.mass < HEAVY { f.done = true; continue }
                if !b.is_sleeping() { continue }
                let (all, at) = (b.colliders().to_vec(), *b.position());
                let free = all.iter().filter_map(|c| physics.colliders.get(*c)).all(|c| clear(physics, c.shape(), at * c.position_wrt_parent().copied().unwrap_or(Pose::IDENTITY)));
                if !free { continue }
                for c in all { if let Some(c) = physics.colliders.get_mut(c) { c.set_collision_groups(groups(Layer::Prop)); c.set_solver_groups(groups(Layer::Prop)) } }
                f.done = true;
            }
        }
        let over = w.len().saturating_sub(MANY);
        let mut i = 0;
        w.retain(|f| {
            i += 1;
            let p = f.body.and_then(|b| physics.bodies.get(b)).map_or([f.post.at[0], f.post.y, f.post.at[1]], |b| of(b.translation()));
            let keep = i > over && (p[0] - at[0]).hypot(p[2] - at[2]) < FAR && p[1] > f.post.y - 80.0;
            if !keep { f.leave(physics) }
            keep
        });
    }
    /// where a piece is now
    pub fn lies(&self, f: &Fallen) -> Pose { f.body.and_then(|b| self.physics.bodies.get(b)).map_or(f.from, |b| *b.position()) }
}
/// The way a thing looks at whoever comes at `v`, on the flat. A piece of a wall looks out of its side also where it ends,
/// or one would be stopped by every joint on the way along it.
fn face(p: &Post, n: V, v: V) -> V {
    if p.run != [0.0; 2] {
        let l = p.run[0].hypot(p.run[1]);
        let n = [-p.run[1] / l, 0.0, p.run[0] / l];
        return if dot(n, v) > 0.0 { n.map(|c| -c) } else { n }
    }
    let l = n[0].hypot(n[2]);
    if l > 0.3 { return [n[0] / l, 0.0, n[2] / l] }
    let l = v[0].hypot(v[2]).max(1e-6);
    [-v[0] / l, 0.0, -v[2] / l]
}
