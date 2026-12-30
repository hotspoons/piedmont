//! The car: the shared engine's `physics/vehicle.ts` (`Vehicle`) and the game's `vehicle/rapiercar.ts`, on the same
//! Rapier the page has, compiled for the machine. Why each number is what it is stands in those files; this follows
//! them line by line, in doubles where they are doubles and in the solver's floats where they are floats, and
//! `tests/car.rs` holds whole drives of it to the TypeScript's.
use crate::{physics::{CARRIES, ground_query, Layer, Physics}, vehicles::{sag, Drive, Profile, Spec}};
use piedmont_core::jsmath::{asin, atan2, cos, exp, hypot, sin};
use rapier3d::{control::{DynamicRayCastVehicleController, WheelTuning}, prelude::*};

fn clamp(v: f64, lo: f64, hi: f64) -> f64 { hi.min(lo.max(v)) }
pub type V = [f64; 3];
pub(crate) fn dot(a: V, b: V) -> f64 { a[0] * b[0] + a[1] * b[1] + a[2] * b[2] }
fn to(v: V) -> Vector { Vector::new(v[0] as f32, v[1] as f32, v[2] as f32) }
fn of(v: Vector) -> V { [v.x, v.y, v.z].map(f64::from) }
/// x, y, z, w
pub type Quat = [f64; 4];
pub fn turn(q: Quat, v: V) -> V {
    let [x, y, z, w] = q;
    let (tx, ty, tz) = (2.0 * (y * v[2] - z * v[1]), 2.0 * (z * v[0] - x * v[2]), 2.0 * (x * v[1] - y * v[0]));
    [v[0] + w * tx + y * tz - z * ty, v[1] + w * ty + z * tx - x * tz, v[2] + w * tz + x * ty - y * tx]
}
/// the same thing worked out in the other order, as the fan's two points are
fn turn2(q: Quat, x: f64, y: f64, z: f64) -> V {
    let [qx, qy, qz, qw] = q;
    let (ix, iy, iz, iw) = (qw * x + qy * z - qz * y, qw * y + qz * x - qx * z, qw * z + qx * y - qy * x, -qx * x - qy * y - qz * z);
    [ix * qw + iw * -qx + iy * -qz - iz * -qy, iy * qw + iw * -qy + iz * -qx - ix * -qz, iz * qw + iw * -qz + ix * -qy - iy * -qx]
}
/// V8's `Math.hypot` of three
pub fn hypot3(a: f64, b: f64, c: f64) -> f64 {
    let v = [a.abs(), b.abs(), c.abs()];
    let m = v[0].max(v[1]).max(v[2]);
    if m == 0.0 { return 0.0 }
    let (mut sum, mut fix) = (0.0, 0.0);
    for x in v { let n = x / m; let q = n * n - fix; let p = sum + q; fix = (p - sum) - q; sum = p }
    f64::sqrt(sum) * m
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub enum Event { #[default] None, Launch, Land, Crash, Bump }
/// what the driver asks for; steer + is right
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Controls { pub throttle: f64, pub brake: f64, pub steer: f64, pub handbrake: bool, pub pitch: Option<f64> }
/// what a car on a slope or at a kerb is given while nobody touches it
const HELD: Controls = Controls { throttle: 0.0, brake: 0.0, steer: 0.0, handbrake: true, pitch: None };

#[derive(Clone, Copy, Debug, Default)]
pub struct State {
    /// along the nose and across it, + right, m/s
    pub speed: f64, pub slide: f64,
    pub slip: f64, pub wheelslip: f64, pub grounded: u32, pub airborne: bool, pub air_time: f64, pub steer: f64, pub wheel_spin: f64, pub damage: f64, pub event: Event,
}

/// grip under a wheel at a place: 1 road, 0 grass
pub type Surface<'a> = &'a dyn Fn(f64, f64, f64) -> f64;

pub struct Car {
    pub body: RigidBodyHandle, pub collider: ColliderHandle, pub spec: Spec, pub profile: Profile, pub state: State,
    /// what the weather leaves of the tyres' grip, on any surface: 1 is dry
    pub weather: f64,
    /// Which way the surface of a stunt looks that it is on: level is what that is, and not what the horizon is.
    pub stands_on: Option<V>,
    reach: [Option<Reach>; 4],
    /// put somewhere and not driven yet: its brake holds even when another car runs into it on a hill
    untouched: bool,
    input: Controls, controller: DynamicRayCastVehicleController,
}
/// What a wheel stood on a step ago: how long its spring was, m, which way the road looked, how much of the rubber was at work, 0 to 1, and
/// whether a fall has crushed that; and how long the spring is where the rubber
/// begins, and how fast that rises, m/s.
#[derive(Clone, Copy)]
struct Reach { long: f64, road: V, on: f64, crushed: bool, least: f64, rise: f64 }
/// How hard the rubber at the end of the springs is, 1/s: the square of it is m/s² for each m. It gives nothing back.
pub const STOP: f64 = 60.0;
/// m between the floor and the road under a wheel where the rubber begins: a hollow comes nearer to the floor between the wheels.
const CLEAR: f64 = 0.11;
/// m/s into the road, a fall of seven metres: who comes down harder has the floor on the road, and that is a blow
const CRUSHED: f64 = 12.0;
/// s in which the rubber comes and goes when a wheel rolls from one kind of surface to the other
const FADE: f64 = 0.1;
/// m/s²: a spring that is pressed further than to the rubber when it comes on to such a surface is held there, and let up as gently as this
const RISE: f64 = 1.5;
/// m: and no further than so much below where the rubber usually begins, or the floor of a low one would be on the road before it is let up
const DEEP: f64 = 0.06;
/// front left, front right, rear left, rear right
const DRIVEN: [&[usize]; 3] = [&[2, 3], &[0, 1], &[0, 1, 2, 3]];

impl Car {
    pub fn new(p: &mut Physics, spec: Spec, profile: Profile) -> Result<Self, String> {
        let s = &spec;
        let body = p.bodies.insert(RigidBodyBuilder::dynamic().ccd_enabled(true).linear_damping(0.0).angular_damping(0.15));
        let (l, h, w, k) = (s.half_length * 2.0, s.half_height * 2.0, s.half_width * 2.0, s.mass / 12.0);
        let mass = MassProperties::with_principal_inertia_frame(to([s.com_x, s.com_y, 0.0]), s.mass as f32, to([k * (h * h + w * w), k * (l * l + w * w), k * (l * l + h * h)]), Rotation::IDENTITY);
        let c = chassis(s).ok_or("a car's length, height and width must all be more than 36 cm")?.mass_properties(mass).friction(profile.chassis_friction.unwrap_or(0.4) as f32).friction_combine_rule(CoefficientCombineRule::Min).restitution(0.1);
        let collider = p.colliders.insert_with_parent(Physics::describe(c, Layer::Vehicle, true), body, &mut p.bodies);
        let mut controller = DynamicRayCastVehicleController::new(body);
        controller.index_up_axis = 1;
        controller.index_forward_axis = 0;
        let (wb, tr) = (s.wheelbase / 2.0, s.track / 2.0);
        for (x, z) in [(wb, -tr), (wb, tr), (-wb, -tr), (-wb, tr)] {
            controller.add_wheel(to([x, s.axle_y, z]), to([0.0, -1.0, 0.0]), to([0.0, 0.0, 1.0]), profile.suspension_rest as f32, s.wheel_radius as f32, &WheelTuning::default());
        }
        let mut car = Car { body, collider, spec, profile, state: State { grounded: 4, ..Default::default() }, weather: 1.0, stands_on: None, reach: [None; 4], untouched: true, input: Controls::default(), controller };
        car.apply_profile(p, car.profile.clone());
        Ok(car)
    }
    pub fn apply_profile(&mut self, p: &mut Physics, f: Profile) {
        if let Some(c) = p.colliders.get_mut(self.collider) { c.set_friction(f.chassis_friction.unwrap_or(0.4) as f32) }
        for (i, w) in self.controller.wheels_mut().iter_mut().enumerate() {
            w.suspension_rest_length = f.suspension_rest as f32;
            w.max_suspension_travel = f.suspension_travel as f32;
            w.suspension_stiffness = f.suspension_stiffness as f32;
            w.damping_compression = f.compression as f32;
            w.damping_relaxation = f.relaxation as f32;
            w.max_suspension_force = f.most(self.spec.mass) as f32;
            w.friction_slip = (if i < 2 { f.grip_front } else { f.grip_rear } * self.weather) as f32;
            w.side_friction_stiffness = f.side_stiffness as f32;
            w.radius = self.spec.wheel_radius as f32;
        }
        self.profile = f;
    }
    /// stopped and level at a place; `yaw` 0 is east, growing to the right
    pub fn place(&mut self, p: &mut Physics, at: V, yaw: f64) {
        let half = yaw * 0.5;
        let b = &mut p.bodies[self.body];
        b.set_translation(to(at), true);
        b.set_rotation(Rotation::from_xyzw(0.0, sin(-half) as f32, 0.0, cos(-half) as f32), true);
        b.set_linvel(Vector::ZERO, true);
        b.set_angvel(Vector::ZERO, true);
        let s = &mut self.state;
        (s.speed, s.slide, s.slip, s.air_time, s.airborne, s.event) = (0.0, 0.0, 0.0, 0.0, false, Event::None);
        self.untouched = true;
        self.reach = [None; 4];
        p.show(self.collider);
    }
    /// how far the body's origin is above the road when it stands
    pub fn contact_drop(&self) -> f64 { -(self.spec.axle_y - (self.profile.suspension_rest - sag(&self.profile)) - self.spec.wheel_radius) }
    /// what the driver does now. Nothing at all in a car that stands is the handbrake.
    pub fn control(&mut self, i: Controls) {
        if i.throttle != 0.0 || i.brake != 0.0 || i.handbrake { self.untouched = false }
        self.input = if self.untouched || i.throttle == 0.0 && i.brake == 0.0 && self.state.speed.abs() < 0.7 { Controls { steer: i.steer, ..HELD } } else { i }
    }
    pub fn controls(&self) -> Controls { self.input }
    /// the place and turn of the body
    pub fn pose(&self, p: &Physics) -> (V, Quat) { let b = &p.bodies[self.body]; let r = b.rotation(); (of(b.translation()), [r.x, r.y, r.z, r.w].map(f64::from)) }
    pub fn velocity(&self, p: &Physics) -> V { of(p.bodies[self.body].linvel()) }
    pub fn shove(&self, p: &mut Physics, dv: V, dw: V) {
        let b = &mut p.bodies[self.body];
        let (v, w) = (of(b.linvel()), of(b.angvel()));
        b.set_linvel(to([v[0] + dv[0], v[1] + dv[1], v[2] + dv[2]]), true);
        if dw != [0.0; 3] { b.set_angvel(to([w[0] + dw[0], w[1] + dw[1], w[2] + dw[2]]), true) }
    }
    /// for whoever moves the car in place of `tick`: its speed as it is now
    pub fn look(&mut self, p: &Physics) {
        let (q, v) = (self.pose(p).1, self.velocity(p));
        (self.state.speed, self.state.slide) = (dot(v, turn(q, [1.0, 0.0, 0.0])), dot(v, turn(q, [0.0, 0.0, 1.0])));
        // nobody has asked the wheels
        self.state.grounded = 0;
    }
    /// out of anybody's hands: solid, and going nowhere
    pub fn park(&self, p: &mut Physics, on: bool) {
        p.bodies[self.body].set_body_type(if on { RigidBodyType::Fixed } else { RigidBodyType::Dynamic }, !on);
        p.show(self.collider);
    }
    pub fn free(self, p: &mut Physics) { p.remove(self.body) }
    /// where a wheel is in the car's own frame, and whether it stands on something
    pub fn wheel(&self, i: usize) -> (V, bool) {
        let w = &self.controller.wheels()[i];
        let mut c = of(w.chassis_connection_point_cs.into());
        c[1] -= f64::from(w.raycast_info().suspension_length);
        (c, w.raycast_info().is_in_contact)
    }

    /// What the springs do otherwise on a surface that `CARRIES`, as the ways of stunts do; anywhere else nothing at all happens here.
    ///
    /// The springs give no more at the end of their way than just before it. In the foot of a loop and of a ramp a car weighs many
    /// times its own weight, and the floor would lie on the road, which is a brake and a blow at every step. Rubber takes over there.
    ///
    /// And Rapier damps a spring by the speed of the car against the road under the wheel at one moment. In a hollow that points into
    /// the road at every step though the spring does not move, and all of a loop is a brake. What is damped here is how fast the
    /// spring really gets shorter or longer, and never more than that speed is, or a damper could push.
    ///
    /// Not for every road: the same rubber throws a car up at a curb (docs/dev/physics.md).
    /// `lin`, `ang`: how the car went before its springs pushed. Says whether a wheel is on such a surface.
    fn stops(&mut self, b: &mut RigidBody, all: &ColliderSet, lin: Vector, ang: Vector, dt: f64) -> bool {
        let hard = self.profile.bump_stop.unwrap_or(STOP);
        let (s, p) = (&self.spec, &self.profile);
        // how far a wheel's hub is under where it hangs when the floor is as near to the road as it may be, or the spring at its end
        let least = (s.half_height + s.axle_y + CLEAR - s.wheel_radius).min(p.suspension_rest - sag(p)).max(p.suspension_rest - p.suspension_travel);
        let mut any = false;
        for (w, was) in self.controller.wheels().iter().zip(&mut self.reach) {
            let r = w.raycast_info();
            if !r.is_in_contact { *was = None; continue }
            let carries = r.ground_object.and_then(|c| all.get(c)).is_some_and(|c| c.user_data & CARRIES != 0);
            any |= carries;
            let n = of(r.contact_normal_ws.into());
            let down = of(r.contact_point_ws - r.hard_point_ws);
            let long = hypot3(down[0], down[1], down[2]) - s.wheel_radius;
            let go = of(lin + ang.cross(r.contact_point_ws - b.center_of_mass()));
            let falls = -dot(go, n);
            let old = was.unwrap_or(Reach { long: long + falls * dt, road: n, on: if carries && falls < CRUSHED { 1.0 } else { 0.0 }, crushed: falls >= CRUSHED, least, rise: 0.0 });
            // (until the fall is over and the floor off the road again)
            let crushed = old.crushed && (long < least || long < old.long);
            let aim = if carries && !crushed { 1.0 } else { 0.0 };
            let on = old.on + clamp(aim - old.on, -dt / FADE, dt / FADE);
            // (or it would throw the car up by that much, all at once)
            let rise = if old.on <= 0.0 || old.least >= least { 0.0 } else { (old.rise + RISE * dt).min((2.0 * RISE * (least - old.least)).sqrt()) };
            let from = if old.on <= 0.0 { least.min(long.max(least - DEEP)) } else { least.min(old.least + rise * dt) };
            *was = Some(Reach { long, road: n, on, crushed, least: from, rise });
            if on <= 0.0 || !p.stops() { continue }
            // (against the road as it lay on the way from there to here, which in a hollow is neither how it lies here nor there)
            let (into, shorter) = ((falls - dot(go, old.road)) / 2.0, (old.long - long) / dt);
            let sinks = if into * shorter <= 0.0 { 0.0 } else if shorter.abs() < into.abs() { shorter } else { into };
            // what Rapier has pushed with, and what the spring alone would (a bus of 12 t lies on its floor by what one spring may push at most)
            let given = f64::from(w.wheel_suspension_force.min(w.max_suspension_force));
            let steep = (-dot(n, down) / hypot3(down[0], down[1], down[2]).max(1e-6)).max(0.1);
            let spring = clamp(p.suspension_stiffness * (p.suspension_rest - f64::from(r.suspension_length)) / steep * s.mass, 0.0, p.most(s.mass).max(s.mass * 9.81 * 1.5));
            // (a spring does not pull at the road)
            let mut push = spring + (if sinks > 0.0 { p.compression } else { p.relaxation } * s.mass * sinks).max(-spring);
            // (as much against the speed as takes all of it, and no more than one step can take)
            push = (push - given) * on;
            // (the rubber holds from the first moment, for it begins where the spring is; and lets go little by little)
            if long < from { push += (hard * hard * (from - long) + (2.0 * hard).min(1.0 / dt) * sinks).max(0.0) * s.mass / 4.0 * if aim > 0.0 { 1.0 } else { on } }
            b.apply_impulse_at_point(to(n.map(|v| v * push * dt)), r.contact_point_ws, true);
        }
        any
    }
    /// one step of the car, before the world's own
    pub fn tick(&mut self, phys: &mut Physics, dt: f64, surface: Option<Surface>) {
        let (p, s, st, input) = (&self.profile, &self.spec, &mut self.state, self.input);
        st.event = Event::None;
        let r = phys.bodies[self.body].rotation();
        let q = [r.x, r.y, r.z, r.w].map(f64::from);
        let (fwd, up, rgt) = (turn(q, [1.0, 0.0, 0.0]), turn(q, [0.0, 1.0, 0.0]), turn(q, [0.0, 0.0, 1.0]));
        let mut lin = of(phys.bodies[self.body].linvel());
        let (vf, vs, speed) = (dot(lin, fwd), dot(lin, rgt), hypot3(lin[0], lin[1], lin[2]));
        st.speed = vf;
        st.slide = vs;

        // steering: a rack with a rate and an authority that falls with speed
        let fast = clamp((vf.abs() - p.steer_full_speed) / 1f64.max(p.top_speed - p.steer_full_speed), 0.0, 1.0);
        let authority = 1.0 - (1.0 - p.steer_at_speed) * fast;
        let mut want = input.steer * p.steer_max * authority;
        if p.counter_steer > 0.0 && vf.abs() > 3.0 { want += clamp(atan2(vs, vf.abs()), -p.steer_max, p.steer_max) * p.counter_steer }
        want = clamp(want, -p.steer_max, p.steer_max);
        let most = p.steer_rate * dt;
        st.steer += clamp(want - st.steer, -most, most);
        let wheels = self.controller.wheels_mut();
        wheels[0].steering = -st.steer as f32;
        wheels[1].steering = -st.steer as f32;

        // what each wheel stands on
        let mass = s.mass;
        if let Some(surface) = surface {
            for (i, w) in wheels.iter_mut().enumerate() {
                let c = w.raycast_info();
                let g = if c.is_in_contact { let at = of(c.contact_point_ws.into()); clamp(surface(at[0], at[1], at[2]), 0.0, 1.0) } else { 1.0 };
                let base = if i < 2 { p.grip_front } else { p.grip_rear };
                w.friction_slip = (base * (p.offroad_grip + (1.0 - p.offroad_grip) * g) * self.weather) as f32;
            }
        }

        // the engine, and what the tyres let through of it
        let ratio = clamp(vf.abs() / p.top_speed, 0.0, 1.0);
        let reversing = input.brake > 0.0 && vf < 0.5;
        let drive = if reversing { -input.brake * p.power_per_kg * p.reverse * mass } else { input.throttle * p.power_per_kg * mass * 0.15f64.max(1.0 - ratio * ratio) };
        let driven = DRIVEN[match p.drive { Drive::Rwd => 0, Drive::Fwd => 1, Drive::Awd => 2 }];
        let still = (mass * 9.81) / 4.0;
        let (mut demanded, mut delivered) = (0.0, 0.0);
        for w in wheels.iter_mut() { w.engine_force = 0.0 }
        for &i in driven {
            let w = &mut wheels[i];
            let want = drive / driven.len() as f64;
            let raw = f64::from(w.wheel_suspension_force);
            let load = (if raw == 0.0 { still } else { raw }).max(still * p.traction_floor.unwrap_or(0.25));
            let budget = f64::from(w.friction_slip) * load;
            let side = f64::from(w.side_impulse).abs() / dt;
            let circle = 0f64.max(budget * budget - side * side).sqrt();
            let room = circle.max(budget * p.drive_share.unwrap_or(0.33));
            let got = clamp(want, -room, room);
            demanded += want.abs();
            delivered += got.abs();
            w.engine_force = got as f32;
        }
        st.wheelslip = if demanded > 1.0 { clamp(1.0 - delivered / demanded, 0.0, 1.0) } else { 0.0 };

        // brakes, and rolling resistance on the same channel
        let braking = if reversing { 0.0 } else { input.brake * p.brake_per_kg * mass };
        let rolling = if input.throttle > 0.02 { 0.0 } else { p.rolling_per_kg * mass };
        let each = ((braking + rolling) * dt) / 4.0;
        let hand = if input.handbrake { (p.handbrake_per_kg * mass * dt) / 2.0 } else { 0.0 };
        for (i, w) in wheels.iter_mut().enumerate() { w.brake = (if i < 2 { each } else { each + hand }) as f32 }
        let side = if input.handbrake { p.side_stiffness * (1.0 - p.drift_hold) } else { p.side_stiffness };
        for w in &mut wheels[2..] { w.side_friction_stiffness = side as f32 }

        let filter = QueryFilter { groups: Some(ground_query()), exclude_rigid_body: Some(self.body), ..Default::default() };
        let Physics { broad, narrow, bodies, colliders, .. } = phys;
        let before = (bodies[self.body].linvel(), bodies[self.body].angvel());
        self.controller.update_vehicle(dt as f32, broad.as_query_pipeline_mut(narrow.query_dispatcher(), bodies, colliders, filter));
        let carried = self.stops(&mut bodies[self.body], colliders, before.0, before.1, dt);
        let (p, s, st) = (&self.profile, &self.spec, &mut self.state);

        let grounded = self.controller.wheels().iter().filter(|w| w.raycast_info().is_in_contact).count() as u32;
        let was = st.airborne;
        st.grounded = grounded;
        st.airborne = grounded == 0;
        st.air_time = if st.airborne { st.air_time + dt } else { 0.0 };
        if st.airborne && !was && vf.abs() > 6.0 { st.event = Event::Launch }
        if !st.airborne && was {
            st.event = Event::Land;
            // (on a stunt it is how fast into what it lands on: down a slope or the far side of a loop is no fall)
            let into = if carried { self.controller.wheels().iter().filter(|w| w.raycast_info().is_in_contact).map(|w| -dot(lin, of(w.raycast_info().contact_normal_ws.into()))).fold(0.0, f64::max) } else { -lin[1] };
            if into > p.landing_tolerance { st.event = Event::Crash; st.damage = 1f64.min(st.damage + 0.35) }
        }

        let b = &mut bodies[self.body];
        lin = of(b.linvel());
        let mut ang = of(b.angvel());
        // imposed yaw: what makes a profile a game
        if !st.airborne && p.yaw_assist > 0.0 && vf.abs() > 0.5 {
            let ramp = clamp(vf.abs() / p.steer_full_speed, 0.0, 1.0);
            let way = if vf < 0.0 { -1.0 } else { 1.0 };
            let mut demand = input.steer * p.steer_rate * authority * ramp * way;
            if input.handbrake && vf.abs() > 3.0 { demand += input.steer * p.drift_yaw }
            let mu = (p.grip_front + p.grip_rear) * 0.5;
            let limit = (mu * 9.81) / 1f64.max(vf.abs());
            let held = if p.yaw_grip_limited > 0.0 { clamp(demand, -limit, limit) } else { demand };
            st.slip = clamp((demand.abs() - limit) / (limit + 1e-6), 0.0, 1.0);
            let add = (-held - dot(ang, up)) * p.yaw_assist;
            for k in 0..3 { ang[k] += up[k] * add }
            b.set_angvel(to(ang), true);
        } else if !st.airborne { st.slip = 0.0 }
        // a slide bleeds off
        if !st.airborne && p.slide_decay > 0.0 {
            let hold = if input.handbrake { p.drift_hold } else { 0.0 };
            let k = 1.0 - exp(-p.slide_decay * (1.0 - hold) * dt);
            for i in 0..3 { lin[i] -= rgt[i] * vs * k }
            b.set_linvel(to(lin), true);
        }
        if st.airborne {
            let pitch = input.pitch.unwrap_or(input.throttle - input.brake);
            let damp = exp(-p.air_damping * dt);
            for i in 0..3 {
                ang[i] += rgt[i] * pitch * p.air_pitch * dt + fwd[i] * -input.steer * p.air_roll * dt + up[i] * input.steer * p.air_yaw * dt;
                ang[i] *= damp;
            }
            b.set_angvel(to(ang), true);
        } else {
            let level = self.stands_on;
            let roll = || asin(clamp(level.map_or(rgt[1], |n| dot(rgt, n)), -1.0, 1.0));
            let right = |b: &mut RigidBody, t: f64| b.apply_torque_impulse(to(fwd.map(|f| f * t)), true);
            if p.anti_roll_per_kg > 0.0 { right(b, -p.anti_roll_per_kg * mass * roll() * dt) }
            const FLOOR: f64 = 13.0;
            if grounded >= 3 && p.anti_roll_per_kg < FLOOR { let roll = roll(); if roll.abs() < 0.4 { right(b, -(FLOOR - p.anti_roll_per_kg) * mass * roll * dt) } }
            // (nothing keeps it from coming down on its wheels again: it would go on on two of them for a long way)
            let back = level.is_some() && grounded < 3 && dot(ang, fwd) * roll() > 0.0;
            if p.roll_resist > 0.0 && !back {
                let cut = dot(ang, fwd) * p.roll_resist;
                for i in 0..3 { ang[i] -= fwd[i] * cut }
                b.set_angvel(to(ang), true);
            }
        }
        // drag always, downforce and the fan while there are wheels to press down
        if speed > 0.5 {
            let d = -p.drag_per_kg * mass * speed * dt;
            b.apply_impulse(to(lin.map(|v| v * d)), true);
            if p.downforce_per_kg > 0.0 && !st.airborne {
                let f = -p.downforce_per_kg * mass * speed * speed * dt;
                b.apply_impulse(to(up.map(|v| v * f)), true);
            }
        }
        if p.fan_per_kg > 0.0 && !st.airborne {
            let spool = clamp(input.brake.max(input.throttle).max(1f64.min(hypot(lin[0], lin[2]) / 15.0)), 0.0, 1.0);
            if spool > 0.0 {
                let fan = p.fan_per_kg * mass * spool * dt;
                let rear = fan * clamp(p.fan_rear_bias, 0.0, 1.0);
                let (t, r) = (of(b.translation()), b.rotation());
                let (q, half) = ([r.x, r.y, r.z, r.w].map(f64::from), s.wheelbase / 2.0);
                for (push, x) in [(fan - rear, half), (rear, -half)] {
                    if push <= 0.0 { continue }
                    let at = turn2(q, x, 0.0, 0.0);
                    b.apply_impulse_at_point(to(up.map(|u| -u * push)), to([t[0] + at[0], t[1] + at[1], t[2] + at[2]]), true);
                }
            }
        }
        st.wheel_spin += (vf / s.wheel_radius) * dt;
    }
    /// after the world's step: what it hit
    pub fn hit(&mut self, p: &Physics) {
        for i in &p.impacts {
            if i.a != self.collider && i.b != self.collider { continue }
            let d = i.impulse / (self.spec.mass * 40.0);
            if d < 0.005 { continue }
            self.state.damage = 1f64.min(self.state.damage + d);
            if self.state.event == Event::None { self.state.event = if d > 0.08 { Event::Crash } else { Event::Bump } }
        }
    }
}
/// a hull like a sled: the floor tucked in at the sides and raked at both ends, with round edges
fn chassis(s: &Spec) -> Option<ColliderBuilder> {
    let r = s.skid_radius;
    let (hl, hh, hw) = (s.half_length - r, s.half_height - r, s.half_width - r);
    let (rake, tuck) = ((hl * 0.35).min(s.half_height * 1.2), (hw * 0.3).min(s.half_height * 0.4));
    let mut pts = vec![];
    for sx in [-1.0, 1.0] { for sz in [-1.0, 1.0] {
        pts.extend([[sx * hl, hh, sz * hw], [sx * (hl - rake), -hh, sz * (hw - tuck)], [sx * hl, -hh * 0.2, sz * hw]].map(to));
    } }
    ColliderBuilder::round_convex_hull(&pts, r as f32)
}
