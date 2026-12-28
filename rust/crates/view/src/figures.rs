//! What moves, as blocks: cars, people, boats and whatever flies. Stand-ins until the web game's own shapes are here.
use piedmont_engine::{car::{turn, Quat, V}, modes::{air::axes, row::{Flight, Medium, Motion, Row}, State}, rides::{Empty, View}, World};
use piedmont_render::Block;

/// `at` in the frame of `pose`, `half` its half sizes
pub fn block(pose: (V, Quat), at: V, half: V, tint: [f32; 3]) -> Block {
    let col = |i: usize| { let mut v = [0.0; 3]; v[i] = half[i]; let c = turn(pose.1, v); [c[0] as f32, c[1] as f32, c[2] as f32, 0.0] };
    let o = turn(pose.1, at);
    let mut m = [0.0; 16];
    for i in 0..3 { m[i * 4..i * 4 + 4].copy_from_slice(&col(i)) }
    m[12..].copy_from_slice(&[(pose.0[0] + o[0]) as f32, (pose.0[1] + o[1]) as f32, (pose.0[2] + o[2]) as f32, 1.0]);
    Block { m, tint: [tint[0], tint[1], tint[2], 1.0] }
}
/// a car as a body, a cabin, four wheels and its lamps; `half` is half its length, height and width
pub fn car(out: &mut Vec<Block>, pose: (V, Quat), half: V, paint: [f32; 3], wheel: f64, steer: f64) {
    let [l, h, w] = half;
    let (glass, rubber) = ([0.03, 0.04, 0.05], [0.015, 0.015, 0.015]);
    let belt = h * 1.16;
    out.push(block(pose, [0.0, (0.2 + belt) / 2.0, 0.0], [l, (belt - 0.2) / 2.0, w], paint));
    out.push(block(pose, [-l * 0.12, (belt + h * 2.0) / 2.0, 0.0], [l * 0.5, h - belt / 2.0, w * 0.84], glass));
    out.push(block(pose, [-l * 0.12, h * 2.0, 0.0], [l * 0.42, 0.03, w * 0.8], paint));
    for s in [-1.0, 1.0] {
        out.push(block(pose, [l, belt * 0.72, s * w * 0.72], [0.02, 0.08, w * 0.18], [0.95, 0.93, 0.8]));
        out.push(block(pose, [-l, belt * 0.8, s * w * 0.72], [0.02, 0.07, w * 0.18], [0.55, 0.01, 0.01]));
        for (x, by) in [(l * 0.62, steer), (-l * 0.6, 0.0)] {
            let (hs, hc) = ((-by * 0.5).sin(), (-by * 0.5).cos());
            let at = turn(pose.1, [x, wheel, s * w * 0.9]);
            let [qx, qy, qz, qw] = pose.1;
            let q = [qx * hc - qz * hs, qw * hs + qy * hc, qx * hs + qz * hc, qw * hc - qy * hs];
            out.push(block(([pose.0[0] + at[0], pose.0[1] + at[1], pose.0[2] + at[2]], q), [0.0; 3], [wheel, wheel, 0.11], rubber));
        }
    }
}
pub fn yaw_pose(at: V, yaw: f64, pitch: f64) -> (V, Quat) {
    let (sy, cy, sp, cp) = ((-yaw / 2.0).sin(), (-yaw / 2.0).cos(), (pitch / 2.0).sin(), (pitch / 2.0).cos());
    (at, [sy * sp, sy * cp, cy * sp, cy * cp])
}
/// Whoever is not in a car, and what stands about, as blocks: a stand-in like the rest. `aboard`: somebody is on it.
pub fn figure(out: &mut Vec<Block>, row: &Row, s: &State, aboard: bool) {
    let [f, r, u] = axes(s.yaw, s.pitch, s.roll);
    // what flies turns about its middle; what rolls leans about its tyres
    let mid = if row.medium == Medium::Air { row.body.height * 0.5 } else { 0.0 };
    let pose = ([s.at[0] - u[0] * mid, s.at[1] + mid - u[1] * mid, s.at[2] - u[2] * mid], basis(f, u, r));
    let [l, w, h] = [row.size[0] / 2.0, row.size[1] / 2.0, row.size[2]];
    let (skin, cloth, dark, glass) = ([0.6, 0.36, 0.25], [0.1, 0.16, 0.3], [0.03, 0.03, 0.035], [0.05, 0.07, 0.09]);
    let mut spun = vec![];
    let mut put = |at: V, half: V, tint: [f32; 3]| out.push(block(pose, at, half, tint));
    let stride = (s.phase * std::f64::consts::TAU).sin() * s.effort.min(1.0);
    let person = |at: V, seated: bool| {
        let mut all: Vec<(V, V, [f32; 3])> = vec![];
        let mut put = |at: V, half: V, tint: [f32; 3]| all.push((at, half, tint));
        let leg = if seated { 0.0 } else { stride * 0.25 };
        if seated { for z in [-0.12, 0.12] { put([at[0] + 0.2, at[1] + 0.02, z], [0.24, 0.08, 0.08], dark) } }
        else { for z in [-0.1f64, 0.1] { put([at[0] + leg * z.signum(), at[1] + 0.42, z], [0.08, 0.42, 0.08], dark) } }
        let base = at[1] + if seated { 0.0 } else { 0.82 };
        put([at[0], base + 0.3, 0.0], [0.13, 0.32, 0.21], cloth);
        put([at[0] + 0.02, base + 0.78, 0.0], [0.11, 0.13, 0.1], skin);
        all
    };
    match &row.motion {
        Motion::Legs(m) if m.base == 0.0 || row.person => for (a, h, t) in person([0.0; 3], false) { put(a, h, t) },
        Motion::Legs(_) => {
            if aboard { for (a, h, t) in person([0.0, h * 0.72, 0.0], true) { put(a, h, t) } }
            put([0.0, h * 0.55, 0.0], [l * 0.6, h * 0.17, w * 0.8], row.paint);
            put([l * 0.75, h * 0.85, 0.0], [l * 0.2, h * 0.13, w * 0.4], row.paint);
            for (x, k) in [(0.45, 1.0), (-0.45, -1.0)] { for z in [-0.5f64, 0.5] { put([l * (x + stride * 0.2 * k * z.signum()), h * 0.2, w * z], [0.06, h * 0.2, 0.06], row.paint) } }
        }
        Motion::Wheels(m) => {
            let rad = (m.base * 0.24).clamp(0.08, 0.34);
            if aboard { if h < 0.4 { for (a, h, t) in person([0.0, h, 0.0], false) { put(a, h, t) } } else { for (a, h, t) in person([-l * 0.1, h * 0.72, 0.0], true) { put(a, h, t) } } }
            put([0.0, rad * 1.5, 0.0], [m.base * 0.42, rad * 0.55, (w * 0.4).max(0.05)], row.paint);
            if h > 0.6 { put([l * 0.45, h * 0.85, 0.0], [0.04, 0.04, w * 0.9], dark) }
            for x in [-0.5, 0.5] { for z in if m.lean > 0.0 && row.size[1] < 1.0 { [0.0, 0.0] } else { [-0.85, 0.85] } { put([m.base * x, rad, w * z], [rad, rad, 0.05], dark) } }
        }
        Motion::Boat(_) => {
            put([0.0, h * 0.15, 0.0], [l, h * 0.25, w], row.paint);
            if aboard { for (a, h, t) in person([-l * 0.2, h * 0.45, 0.0], true) { put(a, h, t) } }
        }
        Motion::Air(m) => {
            let beat = (s.phase * std::f64::consts::TAU).sin();
            if row.person { for (a, h, t) in person([0.0; 3], false) { put(a, h, t) } } else {
                put([0.0, h * 0.45, 0.0], [l * 0.85, h * 0.2, (w * 0.12).max(0.12)], row.paint);
                put([l * 0.45, h * 0.6, 0.0], [l * 0.22, h * 0.12, (w * 0.1).max(0.1)], glass);
                put([-l * 0.85, h * 0.75, 0.0], [l * 0.08, h * 0.2, 0.05], row.paint);
            }
            match m.craft.flight {
                Flight::Rotor | Flight::Omni => for a in [0.0, std::f64::consts::FRAC_PI_2] {
                    let q = s.phase * 9.0 + a;
                    spun.push(block((pose.0, times(pose.1, [0.0, (q / 2.0).sin(), 0.0, (q / 2.0).cos()])), [0.0, h, 0.0], [l.max(w) * 0.8, 0.03, 0.12], dark));
                },
                Flight::Ufo => put([0.0, h * 0.4, 0.0], [l, h * 0.12, w], row.paint),
                Flight::Wing => put([0.0, h * 0.5, 0.0], [l * 0.16, 0.05, w], row.paint),
                Flight::Flap => for z in [-1.0, 1.0] { put([0.0, h * 0.7 + beat * w * 0.25, z * w * 0.55], [l.min(0.6) * 0.5, 0.03, w * 0.45], row.paint) },
            }
        }
        _ => {}
    }
    out.extend(spun);
}
fn times(a: Quat, b: Quat) -> Quat { let ([x, y, z, w], [i, j, k, r]) = (a, b); [w * i + x * r + y * k - z * j, w * j - x * k + y * r + z * i, w * k + x * j - y * i + z * r, w * r - x * i - y * j - z * k] }
/// the turn whose x is `f`, whose y is `u` and whose z is `r`
fn basis(f: V, u: V, r: V) -> Quat {
    let t = f[0] + u[1] + r[2];
    let q = if t > 0.0 { let s = (t + 1.0).sqrt() * 2.0; [(u[2] - r[1]) / s, (r[0] - f[2]) / s, (f[1] - u[0]) / s, s / 4.0] }
        else if f[0] > u[1] && f[0] > r[2] { let s = (1.0 + f[0] - u[1] - r[2]).sqrt() * 2.0; [s / 4.0, (u[0] + f[1]) / s, (r[0] + f[2]) / s, (u[2] - r[1]) / s] }
        else if u[1] > r[2] { let s = (1.0 + u[1] - f[0] - r[2]).sqrt() * 2.0; [(u[0] + f[1]) / s, s / 4.0, (r[1] + u[2]) / s, (r[0] - f[2]) / s] }
        else { let s = (1.0 + r[2] - f[0] - u[1]).sqrt() * 2.0; [(r[0] + f[2]) / s, (r[1] + u[2]) / s, s / 4.0, (f[1] - u[0]) / s] };
    q
}
/// everything that moves
pub fn blocks(w: &World) -> Vec<Block> {
    let mut out = vec![];
    if let (Some(c), Some(d)) = (&w.car, &w.car_def) { car(&mut out, w.car_pose(), [d.size[0] / 2.0, d.size[2] / 2.0, d.size[1] / 2.0], d.paint, c.spec.wheel_radius, c.state.steer) }
    if let Some(r) = &w.rider { if r.view != View::First { figure(&mut out, &r.row, &r.seen(w.alpha), true) } }
    for l in &w.left { match &l.what {
        Empty::Car(c) => { let (p, q) = c.0.pose(&w.physics); let d = turn(q, [0.0, -c.0.contact_drop(), 0.0]); car(&mut out, ([p[0] + d[0], p[1] + d[1], p[2] + d[2]], q), [c.1.size[0] / 2.0, c.1.size[2] / 2.0, c.1.size[1] / 2.0], c.1.paint, c.0.spec.wheel_radius, 0.0) }
        Empty::Mode(m) => figure(&mut out, &m.0, &m.1, false),
    } }
    const PAINTS: [[f32; 3]; 7] = [[0.6, 0.6, 0.62], [0.04, 0.05, 0.06], [0.75, 0.75, 0.72], [0.2, 0.02, 0.02], [0.03, 0.08, 0.2], [0.25, 0.26, 0.27], [0.05, 0.12, 0.08]];
    if let Some(t) = &w.traffic {
        for (i, s) in w.seats().into_iter().enumerate() {
            if (s.at[0] - w.camera.eye[0]).hypot(s.at[2] - w.camera.eye[2]) > 1500.0 { continue }
            let half = t.models.get(s.model).copied().unwrap_or([2.2, 0.72, 0.9]);
            car(&mut out, yaw_pose(s.at, s.yaw, s.pitch), half, PAINTS[(i * 5 + s.model) % PAINTS.len()], 0.32, 0.0);
        }
    }
    out.extend(w.board.marks.iter().map(|m| block(yaw_pose(m.at, m.yaw, 0.0), [0.0; 3], m.half, m.tint)));
    out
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
    fn a_nose_points_where_the_yaw_says() {
        let (_, q) = yaw_pose([0.0; 3], 0.5, 0.1);
        let f = turn(q, [1.0, 0.0, 0.0]);
        assert!((f[2].atan2(f[0]) - 0.5).abs() < 1e-9 && (f[1] - 0.1f64.sin()).abs() < 1e-9, "{f:?}");
    }
}
