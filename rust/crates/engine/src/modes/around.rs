//! The world as a mode feels it, asked of the solver's colliders: `modes/collide.ts`.
use super::{row::Body, Around, Hit, Water};
use crate::{car::V, physics::Physics};
use rapier3d::{parry::query::ShapeCastOptions, prelude::*};

/// the land itself, where it is no collider: the map, or a test's hill
pub trait Land {
    fn height(&self, x: f64, z: f64) -> Option<f64>;
    /// metres past the edge of the road, less than 0 on it
    fn edge(&self, x: f64, z: f64) -> f64;
    fn water(&self, _x: f64, _z: f64) -> Option<Water> { None }
    fn wave(&self, _x: f64, _z: f64) -> Option<f64> { None }
    /// ground that whoever walks sinks into
    fn mire(&self, _x: f64, _z: f64) -> bool { false }
    /// the way the water carries what floats, m/s east and south
    fn drift(&self, _x: f64, _z: f64) -> [f64; 2] { [0.0; 2] }
}
/// what can be stood on: not a signpost, not a car
const FLOOR: u32 = 1 | 1 << 1 | 1 << 11;
/// what stops something on its feet or its wheels
const WALLS: u32 = 1 << 1 | 1 << 2 | 1 << 3;
/// what stops something in the air
const ALL: u32 = 1 | WALLS;

/// `skip`: whoever asks, and the car they are just getting out of
pub struct PhysicsAround<'a> { pub physics: &'a Physics, pub land: &'a dyn Land, pub skip: [Option<ColliderHandle>; 2] }
fn v(a: V) -> Vector { Vector::new(a[0] as f32, a[1] as f32, a[2] as f32) }
impl PhysicsAround<'_> {
    fn asked<T>(&self, groups: u32, flags: QueryFilterFlags, f: impl FnOnce(QueryPipeline) -> T) -> T {
        let p = self.physics;
        let mine = |h: ColliderHandle, _: &Collider| !self.skip.contains(&Some(h));
        let groups = InteractionGroups::new(Group::from_bits_truncate(0xffff), Group::from_bits_truncate(groups), InteractionTestMode::And);
        f(p.broad.as_query_pipeline(p.narrow.query_dispatcher(), &p.bodies, &p.colliders, QueryFilter { flags, groups: Some(groups), predicate: Some(&mine), ..Default::default() }))
    }
}
impl Around for PhysicsAround<'_> {
    fn gravity(&self) -> f64 { self.physics.falls() }
    fn support(&self, x: f64, z: f64, y: f64) -> Option<f64> {
        let land = self.land.height(x, z);
        // not solid: a ray that starts inside a building looks for the floor and not for the building
        let Some(t) = self.asked(FLOOR, QueryFilterFlags::empty(), |q| q.cast_ray(&Ray::new(v([x, y, z]), v([0.0, -1.0, 0.0])), 400.0, false)) else { return land };
        let at = y - f64::from(t.1);
        // a building is sunk to its lowest corner: its floor is never under the ground
        Some(match land { Some(l) if at < l && l <= y => l, _ => at })
    }
    fn sweep(&self, at: V, d: V, body: &Body, lift: f64) -> Option<Hit> {
        let tall = (body.height - lift).max(body.radius * 2.0);
        let half = tall / 2.0 - body.radius;
        let shape = if half > 0.02 { SharedShape::capsule_y(half as f32, body.radius as f32) } else { SharedShape::ball(body.radius as f32) };
        let options = ShapeCastOptions { target_distance: 0.0, max_time_of_impact: 1.0, stop_at_penetration: false, compute_impact_geometry_on_penetration: true };
        let groups = if lift > 0.24 && d[1] == 0.0 { WALLS } else { ALL };
        let (_, h) = self.asked(groups, QueryFilterFlags::EXCLUDE_SENSORS, |q| q.cast_shape(&Pose::from_translation(v([at[0], at[1] + lift + tall / 2.0, at[2]])), v(d), &*shape, options))?;
        let n = [h.normal1.x, h.normal1.y, h.normal1.z].map(f64::from);
        // out of what was hit, whichever way round the two were reported
        let n = if n[0] * d[0] + n[1] * d[1] + n[2] * d[2] > 0.0 { n.map(|v| -v) } else { n };
        Some(Hit { t: f64::from(h.time_of_impact), n })
    }
    fn soft(&self, x: f64, z: f64) -> f64 { let d = self.land.edge(x, z); if d.is_finite() { 0f64.max(1f64.min(d - 0.4)) } else { 1.0 } }
    fn water(&self, x: f64, z: f64) -> Option<Water> { self.land.water(x, z) }
    fn wave(&self, x: f64, z: f64) -> Option<f64> { self.land.wave(x, z) }
    fn mire(&self, x: f64, z: f64) -> bool { self.land.mire(x, z) }
    fn drift(&self, x: f64, z: f64) -> [f64; 2] { self.land.drift(x, z) }
}
