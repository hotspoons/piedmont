//! What moves: cars, people, animals, boats and whatever flies.
pub mod given;
mod loft;
mod lorry;
pub mod models;
use models::{about, car, figure, matrix, says, struck, times, Body, Figure, Look};
pub use models::{models, root};
pub use models::shapes;
use piedmont_engine::{car::{turn, Quat, V}, clock::HZ, modes::{air::axes, row::{Medium, Row}, State}, people::SPARK, rides::Empty, vehicles::CarDef, World};
use piedmont_render::{Block, Lamp, Thing};

/// `at` in the frame of `pose`, `half` its half sizes
pub fn block(pose: (V, Quat), at: V, half: V, tint: [f32; 3]) -> Block {
    let col = |i: usize| { let mut v = [0.0; 3]; v[i] = half[i]; let c = turn(pose.1, v); [c[0] as f32, c[1] as f32, c[2] as f32, 0.0] };
    let o = turn(pose.1, at);
    let mut m = [0.0; 16];
    for i in 0..3 { m[i * 4..i * 4 + 4].copy_from_slice(&col(i)) }
    m[12..].copy_from_slice(&[(pose.0[0] + o[0]) as f32, (pose.0[1] + o[1]) as f32, (pose.0[2] + o[2]) as f32, 1.0]);
    Block { m, tint: [tint[0], tint[1], tint[2], 1.0] }
}
pub fn yaw_pose(at: V, yaw: f64, pitch: f64) -> (V, Quat) {
    let (sy, cy, sp, cp) = ((-yaw / 2.0).sin(), (-yaw / 2.0).cos(), (pitch / 2.0).sin(), (pitch / 2.0).cos());
    (at, [sy * sp, sy * cp, cy * sp, cy * cp])
}
fn cross(a: V, b: V) -> V { [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] }
fn unit(a: V) -> V { let l = a.iter().map(|v| v * v).sum::<f64>().sqrt().max(1e-9); a.map(|v| v / l) }
/// the turn whose x is `f`, whose y is `u` and whose z is `r`
fn basis(f: V, u: V, r: V) -> Quat {
    let t = f[0] + u[1] + r[2];
    let q = if t > 0.0 { let s = (t + 1.0).sqrt() * 2.0; [(u[2] - r[1]) / s, (r[0] - f[2]) / s, (f[1] - u[0]) / s, s / 4.0] }
        else if f[0] > u[1] && f[0] > r[2] { let s = (1.0 + f[0] - u[1] - r[2]).sqrt() * 2.0; [s / 4.0, (u[0] + f[1]) / s, (r[0] + f[2]) / s, (u[2] - r[1]) / s] }
        else if u[1] > r[2] { let s = (1.0 + u[1] - f[0] - r[2]).sqrt() * 2.0; [(u[0] + f[1]) / s, s / 4.0, (r[1] + u[2]) / s, (r[0] - f[2]) / s] }
        else { let s = (1.0 + r[2] - f[0] - u[1]).sqrt() * 2.0; [(r[0] + f[2]) / s, (r[1] + u[2]) / s, s / 4.0, (f[1] - u[0]) / s] };
    q
}
/// m: from further off a parked car is not seen
const PARKED: f64 = 700.0;
/// everything that moves and has a shape of its own
pub fn things(w: &World) -> Vec<Thing> {
    let (m, mut out) = (models(), vec![]);
    let off = |p: V| (0..3).map(|i| (p[i] - w.camera.eye[i]).powi(2)).sum::<f64>().sqrt();
    let half = |d: &CarDef| [d.size[0] / 2.0, d.size[2] / 2.0, d.size[1] / 2.0];
    let paint = |c: [f32; 3]| root(c.map(f64::from));
    if let (Some(c), Some(d)) = (&w.car, &w.car_def) { if !w.first() { let p = w.car_pose(); car(&mut out, m, Body::of(d), p, half(d), Look { paint: driven(paint(d.paint), 0.5), radius: c.spec.wheel_radius, steer: c.state.steer, spin: c.state.wheel_spin, speed: c.state.speed, aboard: true, says: says(braked(w), 0, c.state.speed < -0.3), dents: w.dents(c.body), up: c.travel() }, off(p.0)); } }
    if let Some(r) = &w.rider { if !w.first() { stand(&mut out, &r.row, &State { grip: w.grip(), ..r.seen(w.alpha) }, w.time, true) } }
    for l in &w.left { match &l.what {
        Empty::Car(c) => { let (p, q) = c.0.pose(&w.physics); let d = turn(q, [0.0, -c.0.contact_drop(), 0.0]); let at = [p[0] + d[0], p[1] + d[1], p[2] + d[2]]; car(&mut out, m, Body::of(&c.1), (at, q), half(&c.1), Look { radius: c.0.spec.wheel_radius, up: c.0.travel(), dents: w.dents(c.0.body), ..still(driven(paint(c.1.paint), 0.5)) }, off(at)); }
        // (one that runs from a bite is between two steps, like the player)
        Empty::Mode(m) if l.runs() => { let late = (1.0 - w.alpha) / HZ; stand(&mut out, &m.0, &State { at: [0, 1, 2].map(|i| m.1.at[i] - m.1.vel[i] * late), ..m.1 }, w.time, false) }
        Empty::Mode(m) => stand(&mut out, &m.0, &m.1, w.time, false),
    } }
    // Those that are parked: from further off they are plainer than what drives, for there are hundreds.
    const PLAIN: f64 = 1.35;
    let ahead = unit([0, 1, 2].map(|i| w.camera.at[i] - w.camera.eye[i]));
    for g in w.site.iter().flat_map(|s| s.drawn.values()).filter_map(|t| t.cars.get()).flatten() {
        let v = [g.mid[0] - w.camera.eye[0], g.mid[1] - w.camera.eye[2]];
        let far = (v[0] * v[0] + v[1] * v[1]).sqrt() - g.r;
        // (behind whoever looks nothing is wanted but what throws a shadow)
        if far > PARKED || far > 250.0 && v[0] * ahead[0] + v[1] * ahead[2] < -g.r { continue }
        for c in &g.cars { if !w.standing.left(&c.key()) { let far = off(c.at); if far < PARKED { car(&mut out, m, Body::Loft(c.kind.into()), (c.at, c.turn), c.half(), still(driven(hex(c.paint), at_random(c.at))), far * PLAIN) } } }
    }
    for l in w.standing.loose.values() { let far = off(l.at); if far < PARKED { car(&mut out, m, Body::Loft(l.car.kind.into()), ([l.at[0], l.at[1] + 0.02, l.at[2]], l.turn), l.car.half(), Look { dents: w.dents_lying(l), ..still(driven(hex(l.car.paint), at_random(l.car.at))) }, far * PLAIN) } }
    if let Some(t) = w.traffic.as_ref().filter(|_| !w.hides("traffic")) {
        for s in w.seats() {
            let far = off(s.at);
            if far > 1500.0 { continue }
            let Some(d) = t.cars.get(s.model) else { continue };
            // (so far along the way it points: that turns the wheels as it goes)
            let gone = s.at[0] * s.yaw.cos() + s.at[2] * s.yaw.sin();
            let r = d.spec.wheel_radius;
            car(&mut out, m, Body::of(d), yaw_pose(s.at, s.yaw, s.pitch), half(d), Look { paint: driven(paint(t.paint(s.who, s.model)), who(s.who)), radius: r, steer: 0.0, spin: gone / r, speed: t.t.d.cars[s.who].v, aboard: true, says: said(&t.t.d.cars[s.who], w.time, s.who), dents: w.dents_driven(s.who), up: [0.0; 8] }, far);
        }
    }
    // what was thrown lies about as it fell
    for f in &w.arms.flung {
        let Some(b) = w.physics.bodies.get(f.body) else { continue };
        let (p, r) = (b.translation(), b.rotation());
        let q = [r.x, r.y, r.z, r.w].map(f64::from);
        let (d, dark) = (turn(q, [0.0, -f.half[1], 0.0]), 1.0 - 0.6 * f.harm);
        let at = [f64::from(p.x) + d[0], f64::from(p.y) + d[1], f64::from(p.z) + d[2]];
        let Some((t, d)) = w.traffic.as_ref().and_then(|t| Some((t, t.cars.get(f.model)?))) else { continue };
        car(&mut out, m, Body::of(d), (at, q), f.half, Look { radius: d.spec.wheel_radius, dents: w.dents(f.body), ..still(driven(paint(t.paint(f.i, f.model)).map(|v| (f64::from(v) * dark) as u8), who(f.i))) }, off(at));
    }
    if let Some(f) = m.figures.get("person") { for p in &w.people.all {
        let Some(y) = w.footing(p.at) else { continue };
        if let Some(pose) = p.body.pose() {
            // along the ground they fell on, up the slope or down it, and a body's own thickness over it
            let mut over = p.body.over();
            let flat = over.sin().abs();
            if flat > 0.01 && p.body.up <= 0.0 { let l = 1.3 * p.body.fell; if let Some(h) = w.footing([p.at[0] - p.yaw.cos() * l, p.at[1] - p.yaw.sin() * l]) { if (h - y).abs() < 0.6 { over -= p.body.fell * (h - y).atan2(1.3) * flat } } }
            let at = [p.at[0], y + p.body.up + 0.15 * flat, p.at[1]];
            struck(&mut out, f, pose, &matrix((yaw_pose(at, p.yaw, over).1, at), [0.92 + 0.11 * f64::from(p.who % 97) / 96.0; 3]), worn(p.who));
            continue
        }
        let s = State { speed: p.speed, phase: p.phase, grounded: true, effort: 0.35, ..State::new([p.at[0], y, p.at[1]], p.yaw) };
        figure(&mut out, f, &s, &matrix((yaw_pose(s.at, s.yaw, 0.0).1, s.at), [0.92 + 0.11 * f64::from(p.who % 97) / 96.0; 3]), w.time, true, Some(worn(p.who)));
    } }
    out
}
/// one that stands
/// a car is as clean as whoever drives it keeps it, wherever it goes: `u`, 0 washed to 1, goes in its paint's fourth number
fn driven([r, g, b, _]: [u8; 4], u: f64) -> [u8; 4] { [r, g, b, (u * 254.0).round() as u8] }
/// a number out of a hat, the same for the same place, and for the same driver
fn at_random(p: V) -> f64 { let v = ((p[0] * 2.0).floor() * 12.9898 + (p[2] * 2.0).floor() * 78.233).sin() * 43758.5453; v - v.floor() }
fn who(i: usize) -> f64 { let v = i as f64 * 0.618_033_988_7 + 0.31; v - v.floor() }
fn still(paint: [u8; 4]) -> Look { Look { paint, radius: 0.33, steer: 0.0, spin: 0.0, speed: 0.0, aboard: false, says: 0, dents: [0; 8], up: [0.0; 8] } }
/// is the player's car being held back by its brake? (backwards that pedal drives it)
fn braked(w: &World) -> bool { w.controls.brake > 0.05 && w.car.as_ref().is_some_and(|c| c.state.speed > 0.3) && w.rider.is_none() }
/// 1 while the indicators of a car of the traffic are bright, else 0: each has a beat of its own
pub fn blinks(time: f64, who: usize) -> f64 { f64::from(u8::from((time * 1.45 + who as f64 * 0.618_034).fract() < 0.5)) }
fn said(c: &piedmont_core::drivers::Car, time: f64, who: usize) -> u8 { says(c.braking, if blinks(time, who) > 0.0 { c.signal } else { 0 }, false) }
/// The lamps of a car (`Retro` of visuals/retro.ts): two beams before it and two that are there to be seen behind.
/// `own`: the one somebody drives, whose beams reach further; `brakes`: the red ones are brighter.
fn beams(out: &mut Vec<Lamp>, pose: (V, Quat), [l, h, w]: V, own: bool, brakes: bool) {
    let red = if brakes { 2.0 } else { 1.0 };
    let ahead = turn(pose.1, [1.0, 0.0, 0.0]);
    let flat = (ahead[0] * ahead[0] + ahead[2] * ahead[2]).sqrt().max(1e-6);
    // (a dipped beam: a little down from level, whatever the road does; and up a hill it goes with the car)
    let along = |by: f64| { let y = ahead[1] * 0.8 * by.signum() - 0.035; let k = (1.0 - y * y).sqrt() / flat * by.signum(); [(ahead[0] * k) as f32, y as f32, (ahead[2] * k) as f32] };
    let spot = |x: f64, z: f64| { let o = turn(pose.1, [x * l, (h * 0.95).min(0.95), z * w]); [0, 1, 2].map(|i| (pose.0[i] + o[i]) as f32) };
    let mut lamp = |x: f64, z: f64, colour: [f32; 3], range: f32, angle: f32, glass: [f32; 3]| out.push(Lamp { at: spot(x, z), range, dir: along(x), inner: (angle * 0.35).cos(), colour, outer: angle.cos(), glass, wide: -0.16 });
    // (the bright middle of the two of them, down the road)
    if own { lamp(1.0, 0.0, [2000.0, 1920.0, 1740.0], 140.0, 0.11, [0.0; 3]); }
    for z in [-0.6, 0.6] {
        if own { lamp(1.0, z, [300.0, 288.0, 261.0], 175.0, 0.644, [9.0, 8.6, 7.8]) } else { lamp(1.0, z, [700.0, 651.0, 504.0], 70.0, 0.55, [9.0, 8.4, 6.6]) }
        lamp(-1.0, z * 1.08, [7.0, 0.42, 0.21].map(|c| c * red), if brakes { 3.2 } else { 2.5 }, 1.4, [2.6, 0.12, 0.08].map(|c| c * red));
    }
}
/// The lights of all that drives, the most wanted first, and how many of them are the player's, which have a switch.
/// How lit they are is the renderer's business.
pub fn lights(w: &World) -> (Vec<Lamp>, usize) {
    let mut out = vec![];
    if let (Some(_), Some(d)) = (&w.car, &w.car_def) { beams(&mut out, w.car_pose(), [d.size[0] / 2.0, d.size[2] / 2.0, d.size[1] / 2.0], true, braked(w)) }
    if let Some((r, l)) = w.rider.as_ref().and_then(|r| Some((r, r.row.lamps?))) {
        let (p, q) = pose(&r.row, &r.seen(w.alpha));
        let (mut two, k) = (vec![], l.power as f32);
        beams(&mut two, (p, q), [1.0; 3], true, false);
        let put = |a: V, side: f64| { let o = turn(q, [a[0], a[1], a[2] * side]); [0, 1, 2].map(|i| (p[i] + o[i]) as f32) };
        let by = |c: [f32; 3], k: f32| c.map(|c| c * k);
        out.push(Lamp { at: put([l.head[0], l.head[1], 0.0], 0.0), colour: by(two[0].colour, k), ..two[0] });
        // (two lamps so near each other are one)
        let sides = |z: f64| if z > 0.12 { vec![-1.0, 1.0] } else { vec![0.0] };
        for s in sides(l.head[2]) { let k = k * if l.head[2] > 0.12 { 1.0 } else { 2.0 }; out.push(Lamp { at: put(l.head, s), colour: by(two[1].colour, k), glass: by(two[1].glass, k.min(1.0)), ..two[1] }) }
        if l.red { for s in sides(l.tail[2]) { out.push(Lamp { at: put(l.tail, s), ..two[2] }) } }
    }
    let own = out.len();
    if let Some(t) = w.traffic.as_ref().filter(|_| !w.hides("traffic")) {
        let mut near: Vec<_> = w.seats().into_iter().map(|s| ((0..3).map(|i| (s.at[i] - w.camera.eye[i]).powi(2)).sum::<f64>().sqrt(), s)).filter(|s| s.0 < 1500.0).collect();
        near.sort_by(|a, b| a.0.total_cmp(&b.0));
        for (far, s) in near {
            let n = out.len();
            beams(&mut out, yaw_pose(s.at, s.yaw, s.pitch), t.models.get(s.model).copied().unwrap_or([2.2, 0.72, 0.9]), false, t.t.d.cars[s.who].braking);
            // (from further off they are only seen)
            if far > 300.0 { for l in &mut out[n..] { l.range = 0.0 } }
        }
    }
    (out, own)
}
/// what somebody wears, their skin and their hair: npc/npcspecs.ts
fn worn(who: u32) -> [[u8; 4]; 4] {
    const TOPS: [u32; 10] = [0x3d6b8f, 0x8a3b32, 0x4f7a4a, 0xc79a3b, 0x6a4f8a, 0xb5b0a6, 0x2f5f63, 0x9a5b34, 0x5a6472, 0xa34a6a];
    const LEGS: [u32; 5] = [0x2b3444, 0x3b332b, 0x4a4f57, 0x1f2329, 0x5b5344];
    const SKINS: [u32; 6] = [0xe0ac86, 0xc68c64, 0xa9714b, 0x8a5636, 0x5e3a26, 0xefc3a1];
    const HAIRS: [u32; 6] = [0x2a1d15, 0x15110e, 0x5a3a20, 0x8a6a3c, 0x77736d, 0x3a2218];
    let of = |l: &[u32], by: u32| hex(l[(who / by) as usize % l.len()]);
    [of(&TOPS, 1), of(&LEGS, 10), of(&SKINS, 50), of(&HAIRS, 300)]
}
fn hex(c: u32) -> [u8; 4] { root([16, 8, 0].map(|s| { let v = f64::from(c >> s & 255) / 255.0; if v <= 0.04045 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) } })) }
fn pose(row: &Row, s: &State) -> (V, Quat) {
    let [f, r, u] = axes(s.yaw, s.pitch, s.roll);
    // what flies turns about its middle; what rolls leans about its tyres
    let mid = if row.medium == Medium::Air { row.body.height * 0.5 } else { 0.0 };
    ([s.at[0] - u[0] * mid, s.at[1] + mid - u[1] * mid, s.at[2] - u[2] * mid], basis(f, u, r))
}
fn model(row: &Row) -> Option<&'static Figure> { models().figures.get(row.figure.as_deref()?) }
/// whoever is not in a car, and what stands about; `aboard`: somebody is on it
fn stand(out: &mut Vec<Thing>, row: &Row, s: &State, time: f64, aboard: bool) {
    let (p, q) = pose(row, s);
    if let Some(f) = model(row) { figure(out, f, s, &matrix((q, p), [1.0; 3]), time, aboard, None) }
}
/// What has no shape, as blocks: what a game marks, a vehicle that is drawn as none of ours, and a truck of which nothing says what it looks like.
pub fn blocks(w: &World) -> Vec<Block> {
    let mut out: Vec<Block> = w.board.marks.iter().map(|m| block(yaw_pose(m.at, m.yaw, 0.0), [0.0; 3], m.half, m.tint)).collect();
    for at in crate::veil::posts(w) { out.push(block(yaw_pose(at, 0.0, 0.0), [0.0, crate::veil::GATE / 2.0, 0.0], [0.14, crate::veil::GATE / 2.0, 0.14], [0.85; 3])) }
    // a post in a ring with a ball on it (`markers.ts`)
    for (p, tint) in &w.board.pins {
        let y = w.ground(p[0], p[1]).unwrap_or(0.0);
        let at = [p[0], y, p[1]];
        let glow = tint.map(|c| c * 1.6);
        out.push(block(yaw_pose(at, 0.0, 0.0), [0.0, 1.5, 0.0], [0.1, 1.5, 0.1], *tint));
        for turned in [0.0, std::f64::consts::FRAC_PI_4] { out.push(block(yaw_pose(at, turned + w.time, 0.0), [0.0, 3.2, 0.0], [0.42, 0.42, 0.42], glow)) }
        const N: i32 = 20;
        for i in 0..N { let a = f64::from(i) * std::f64::consts::TAU / f64::from(N); out.push(block(yaw_pose(at, a, 0.0), [2.5, 0.15, 0.0], [0.3, 0.03, 0.41], glow)) }
    }
    // the mark of a blow: a star that opens and is gone in a sixth of a second (`flashes` in crowdmesh.ts)
    for (at, t, turned) in &w.people.sparks {
        let (k, c) = (t / SPARK, &w.camera);
        let f = unit([0, 1, 2].map(|i| c.at[i] - c.eye[i]));
        let r = unit(cross(f, c.up));
        let u = cross(r, f);
        for j in 0..3 {
            let (s, c) = (turned + f64::from(j) * std::f64::consts::FRAC_PI_3).sin_cos();
            let (x, y) = ([0, 1, 2].map(|i| r[i] * c + u[i] * s), [0, 1, 2].map(|i| u[i] * c - r[i] * s));
            out.push(block((*at, basis(x, y, cross(x, y))), [0.0; 3], [0.275 * (0.5 + k * 1.1), 0.055 * (1.0 - k) + 0.001, 0.004], [3.0, 2.3, 1.1]));
        }
    }
    let mut plain = |row: &Row, s: &State| if model(row).is_none() && !row.person {
        let ([l, w, h], p) = (row.size.map(|v| v / 2.0), pose(row, s));
        out.push(block(p, [0.0, h * 1.15, 0.0], [l, h * 0.85, w], row.paint));
        for (x, z) in [(-0.6, -1.0), (-0.6, 1.0), (0.6, -1.0), (0.6, 1.0)] { out.push(block(p, [l * x, h * 0.3, w * z * 0.9], [h * 0.3, h * 0.3, w * 0.1], [0.015; 3])) }
    };
    if let Some(r) = &w.rider { if !w.first() { plain(&r.row, &r.seen(w.alpha)) } }
    for l in &w.left { if let Empty::Mode(m) = &l.what { plain(&m.0, &m.1) } }
    let mut long = |p: (V, Quat), d: &CarDef, paint: [f32; 3]| if matches!(Body::of(d), Body::Blocks) { let [l, w, h] = d.size.map(|v| v / 2.0); truck(&mut out, p, [l, h, w], paint, d.spec.wheel_radius) };
    if let (Some(_), Some(d), false) = (&w.car, &w.car_def, w.first()) { long(w.car_pose(), d, d.paint) }
    for l in &w.left { if let Empty::Car(c) = &l.what { let (p, q) = c.0.pose(&w.physics); let d = turn(q, [0.0, -c.0.contact_drop(), 0.0]); long(([p[0] + d[0], p[1] + d[1], p[2] + d[2]], q), &c.1, c.1.paint) } }
    if let Some(t) = w.traffic.as_ref().filter(|_| !w.hides("traffic")) { for s in w.seats() { if let Some(d) = t.cars.get(s.model) { long(yaw_pose(s.at, s.yaw, s.pitch), d, t.paint(s.who, s.model)) } } }
    if let (Some(c), Some(d), true, None) = (&w.car, &w.car_def, w.first(), &w.rider) { cabin(&mut out, w.car_pose(), d, c.state.steer) }
    out
}
/// What a driver sees of their own car (`car.ts`): the dash, the scuttle under the windscreen, the pillars, the edge of the roof and the wheel, round
/// where their eyes are. `steer`: how far the wheels are turned, + right.
fn cabin(out: &mut Vec<Block>, (at, q): (V, Quat), d: &CarDef, steer: f64) {
    const DARK: [f32; 3] = [0.040, 0.043, 0.050];
    let ([x, y, z], half) = (d.head(), d.size[1] / 2.0);
    let mut put = |p: V, lean: f64, h: V, tint: [f32; 3]| { let o = turn(q, p); let mut b = block(([at[0] + o[0], at[1] + o[1], at[2] + o[2]], times(q, about(2, lean))), [0.0; 3], h, tint); b.tint[3] = 0.0; out.push(b) };
    let reach = (d.size[0] / 2.0 - x - 0.3).clamp(1.1, 1.6);
    put([x + reach - 0.6, y - 0.77, 0.0], 0.0, [0.39, 0.6, half * 1.02], DARK);
    put([x + reach, y - 0.2, 0.0], -0.09, [0.3, 0.03, half * 1.02], DARK);
    put([x + 0.6, y + 0.36, 0.0], 0.0, [0.09, 0.03, half * 0.95], DARK);
    for s in [-1.0, 1.0] { put([x + 0.72, y + 0.04, s * half * 0.95], 0.3, [0.035, 0.36, 0.045], DARK) }
    // the wheel: a ring that leans away from the driver, with three spokes that show how far it is turned
    let (hub, r) = (turn(q, [x + 0.62, y - 0.28, z]), 0.19);
    let hub = [at[0] + hub[0], at[1] + hub[1], at[2] + hub[2]];
    let flat = times(q, about(2, -0.42));
    let mut ring = |a: f64, o: V, h: V| { let mut b = block((hub, times(flat, about(0, steer * 2.6 + a))), o, h, [0.085, 0.087, 0.092]); b.tint[3] = 0.0; out.push(b) };
    const N: u32 = 24;
    for i in 0..N { ring(f64::from(i) / f64::from(N) * std::f64::consts::TAU, [0.0, r, 0.0], [0.014, 0.014, r * 0.14]) }
    for a in [0.5, 1.0, 1.5] { ring(a * std::f64::consts::PI, [0.012, r / 2.0, 0.0], [0.007, r / 2.0, 0.016]) }
    ring(0.0, [0.02, 0.0, 0.0], [0.022, 0.045, 0.055]);
}
/// a truck or a bus: a cab with a windscreen, a box behind it, lamps and wheels
fn truck(out: &mut Vec<Block>, p: (V, Quat), [l, h, w]: V, paint: [f32; 3], wheel: f64) {
    let (glass, dark) = ([0.03, 0.04, 0.05], [0.015; 3]);
    out.push(block(p, [0.0, h + 0.25, 0.0], [l, h - 0.25, w], paint));
    out.push(block(p, [l, h * 1.35, 0.0], [0.02, h * 0.35, w * 0.88], glass));
    out.push(block(p, [l * 0.8, h * 1.35, 0.0], [l * 0.14, h * 0.28, w + 0.01], glass));
    for s in [-1.0, 1.0] {
        out.push(block(p, [l, h * 0.55, s * w * 0.78], [0.03, 0.09, w * 0.14], [0.95, 0.93, 0.8]));
        out.push(block(p, [-l, h * 0.55, s * w * 0.8], [0.03, 0.09, w * 0.12], [0.55, 0.01, 0.01]));
        for x in [0.68, -0.55] { out.push(block(p, [l * x, wheel, s * w * 0.88], [wheel * 0.9, wheel, 0.14], dark)) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_body_is_turned_as_its_axes_say() {
        for (yaw, pitch, roll) in [(0.3, 0.2, -0.4), (2.9, -1.2, 3.0), (-2.0, 0.1, 1.6), (0.0, 0.0, 3.1)] {
            let [f, r, u] = axes(yaw, pitch, roll);
            let q = basis(f, u, r);
            for (a, b) in [([1.0, 0.0, 0.0], f), ([0.0, 1.0, 0.0], u), ([0.0, 0.0, 1.0], r)] { let t = turn(q, a); for i in 0..3 { assert!((t[i] - b[i]).abs() < 1e-9, "{t:?} {b:?}") } }
        }
    }
    #[test]
    fn an_indicator_goes_on_and_off_and_a_brake_stays() {
        let all: Vec<u8> = (0..200).map(|i| says(true, if blinks(f64::from(i) / 60.0, 3) > 0.0 { 1 } else { 0 }, false)).collect();
        assert!(all.iter().all(|v| *v & 1 == 1 && *v & 2 == 0));
        let turns = all.windows(2).filter(|w| w[0] != w[1]).count();
        assert!((8..=11).contains(&turns), "{turns}");
        assert_eq!((says(false, -1, false), says(false, 1, true)), (2, 12));
    }
    #[test]
    fn a_nose_points_where_the_yaw_says() {
        let (_, q) = yaw_pose([0.0; 3], 0.5, 0.1);
        let f = turn(q, [1.0, 0.0, 0.0]);
        assert!((f[2].atan2(f[0]) - 0.5).abs() < 1e-9 && (f[1] - 0.1f64.sin()).abs() < 1e-9, "{f:?}");
    }
}
