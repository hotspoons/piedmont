//! The inside of a lorry's cab and of a bus: walls with windows in them round the room, a wheel that lies flat, and in a bus the
//! hall behind.
use super::{car::{cluster, dash, wipers, Moving, Plan, Told}, fit::{knob, mirror, pedals, seat, vent, wheel}, kit::*};
use piedmont_engine::{car::{turn, V}, seat::{Room, Shell}};

const WALL: Stuff = Stuff { tint: [0.115, 0.118, 0.122], rough: 0.8, metal: 0.0, glow: 0.0, kind: 0 };
const PALE: Stuff = Stuff { tint: [0.36, 0.37, 0.38], rough: 0.7, metal: 0.0, glow: 0.0, kind: 0 };
/// m: how thick a wall is about a window
const DEEP: f64 = 0.055;

/// A wall along the vehicle at `z`, with holes in it, from `x0` to where `far` says; and round every hole its reveal and a rubber
fn wall(k: &mut Kit, s: &Stuff, z: f64, (x0, far): (f64, &dyn Fn(f64) -> f64), [y0, y1]: [f64; 2], holes: &[[[f64; 2]; 2]]) {
    let mut h = holes.to_vec();
    h.sort_by(|a, b| a[0][0].total_cmp(&b[0][0]));
    let mut put = |a: [f64; 2], b: [f64; 2], c: [f64; 2], d: [f64; 2]| k.plate(s, &[a, b, c, d].map(|p| [p[0], p[1], z]));
    let mut x = x0;
    for [w, v] in &h {
        put([x, y0], [w[0], y0], [w[0], y1], [x, y1]);
        put([w[0], y0], [w[1], y0], [w[1], v[0]], [w[0], v[0]]);
        put([w[0], v[1]], [w[1], v[1]], [w[1], y1], [w[0], y1]);
        x = w[1];
    }
    let n = 8;
    for i in 0..n { let (a, b) = (lerp(y0, y1, i as f64 / n as f64), lerp(y0, y1, (i + 1) as f64 / n as f64)); put([x, a], [far(a).max(x), a], [far(b).max(x), b], [x, b]) }
    let out = z.signum() * DEEP;
    for [w, v] in &h {
        // (its corners are round)
        let e = |a: f64, r: f64| { let (s, c) = a.sin_cos(); let q = |v: f64| v.signum() * v.abs().powf(0.22); [(w[0] + w[1]) / 2.0 + (w[1] - w[0]) / 2.0 * r * q(c), (v[0] + v[1]) / 2.0 + (v[1] - v[0]) / 2.0 * r * q(s)] };
        let ring = |r: f64, d: f64| (0..=40).map(|i| { let p = e(i as f64 / 40.0 * std::f64::consts::TAU, r); [p[0], p[1], z + d] }).collect::<Vec<V>>();
        let square = (0..=40).map(|i| { let p = e(i as f64 / 40.0 * std::f64::consts::TAU, 1.0); let m = [(w[0] + w[1]) / 2.0, (v[0] + v[1]) / 2.0]; [m[0] + (p[0] - m[0]) * 1.03, m[1] + (p[1] - m[1]) * 1.03, z - out * 0.02] }).collect::<Vec<V>>();
        k.sheet(&HARD, &[square, ring(0.985, 0.0), ring(0.975, out)], None);
        k.pane([0.45, 0.55, 0.58], 0.05, 2, &[vec![[w[0], v[0], z + out], [w[1], v[0], z + out]], vec![[w[0], v[1], z + out], [w[1], v[1], z + out]]]);
        let q = [[w[0], v[0], z + out], [w[1], v[0], z + out], [w[1], v[1], z + out], [w[0], v[1], z + out]];
        if k.panes.len() < piedmont_render::PANES { k.panes.push((q, 0.8)) }
    }
}
/// windows of a hall beyond the one beside who drives, so that a row of them can be in one pane for the light: from its file, both sides
fn windows(r: &Room) -> Vec<[f64; 2]> {
    let [a, b] = r.side[0];
    let (wide, step) = (b - a, (b - a) + 0.15);
    (0..20).map(|i| [a - step * f64::from(i), b - step * f64::from(i)]).take_while(|w| w[0] > r.back + 0.1).filter(|w| wide > 0.0 && w[1] > w[0]).collect()
}
pub fn cab(mut kit: Kit, r: &Room, p: &Plan, t: &Told) -> (Kit, Moving) {
    let k = &mut kit;
    let hall = r.shell == Shell::Hall;
    let (eye, half, [c, h]) = (p.eye, r.half[0], [r.cowl, r.header]);
    let front = |y: f64| r.glass(y) - 0.05;
    // the windscreen first, for its light counts the most
    let w = r.screen;
    let pane = [[c[0], c[1], -w[0]], [c[0], c[1], w[0]], [h[0], h[1], w[1]], [h[0], h[1], -w[1]]];
    k.panes.push((pane, 0.85));
    k.pane([0.5, 0.62, 0.66], 0.02, 0, &[vec![pane[0], pane[1]], vec![pane[3], pane[2]]]);
    let y = [r.floor, r.roof];
    let beside = [r.side[0], r.side[1]];
    if hall {
        // the hall's windows; on the side of the kerb the doors come instead of a wall before the first of them
        let all: Vec<[[f64; 2]; 2]> = windows(r).into_iter().map(|w| [w, r.side[1]]).collect();
        let doors = [[r.side[0][1] + 0.1, front(r.floor) - 0.12], [r.floor - 0.18, r.side[1][1] + 0.05]];
        let at = k.panes.len();
        let own = [[r.side[0][1] + 0.1, front(c[1]) - 0.1], [c[1] + 0.04, r.side[1][1]]];
        let mut left = all.clone();
        if own[0][1] > own[0][0] + 0.3 { left.push(own) }
        wall(k, &PALE, -half, (r.back, &front), y, &left);
        wall(k, &PALE, half, (r.back, &front), y, &[&all[..], &[doors]].concat());
        // (all windows of a side are one to the light, which knows few)
        k.panes.truncate(at);
        let last = all.iter().map(|w| w[0][0]).fold(f64::MAX, f64::min);
        for z in [-half, half] { k.panes.push(([[last, r.side[1][0], z], [r.side[0][1], r.side[1][0], z], [r.side[0][1], r.side[1][1], z], [last, r.side[1][1], z]], 0.72)) }
        k.panes.push(([[doors[0][0], doors[1][0], half], [doors[0][1], doors[1][0], half], [doors[0][1], doors[1][1], half], [doors[0][0], doors[1][1], half]], 0.8));
        let m = (doors[0][0] + doors[0][1]) / 2.0;
        k.pad(&HARD, [m, lerp(doors[1][0], doors[1][1], 0.5), half + 0.02], [0.022, (doors[1][1] - doors[1][0]) / 2.0, 0.02], 0.01, STILL);
        for s in [-1.0, 1.0] { k.rod(&SATIN, [m + s * 0.07, r.floor + 0.35, half - 0.05], [m + s * 0.07, r.floor + 1.2, half - 0.05], 0.014) }
    } else {
        for z in [-half, half] { wall(k, &WALL, z, (r.back, &front), y, &[beside]) }
    }
    // from the side walls round to the glass, over it and under it
    for s in [-1.0, 1.0] {
        let rows: Vec<Vec<V>> = (0..=6).map(|i| { let y = lerp(c[1], h[1], f64::from(i) / 6.0); let x = r.glass(y); let g = lerp(w[0], w[1], f64::from(i) / 6.0); [[x, g], [x - 0.012, g + 0.012], [x - 0.04, half - 0.045], [x - 0.052, half - 0.012], [x - 0.09, half]].iter().map(|q| [q[0], y, s * q[1]]).collect() }).collect();
        k.sheet(if hall { &PALE } else { &WALL }, &rows, None);
        k.tube(&RUBBER, &[[c[0] - 0.004, c[1], s * w[0]], [h[0] - 0.004, h[1], s * w[1]]], &|_| 0.011, 6, false);
        k.plate(&WALL, &[[front(r.floor), r.floor, s * half], [c[0] - 0.04, r.floor, s * (half - 0.04)], [c[0] - 0.04, c[1] + 0.03, s * (half - 0.038)], [front(c[1]), c[1] + 0.03, s * (half - 0.001)]]);
    }
    for (a, b) in [(c, w[0]), (h, w[1])] { k.tube(&RUBBER, &[[a[0] - 0.004, a[1], -b], [a[0] - 0.004, a[1], b]], &|_| 0.011, 6, false) }
    k.plate(&WALL, &[[c[0] - 0.02, r.floor, -half], [c[0] - 0.02, r.floor, half], [c[0] - 0.02, c[1], half], [c[0] - 0.02, c[1], -half]]);
    k.sheet(if hall { &PALE } else { &WALL }, &[[h[0], h[1]], [h[0] - 0.02, h[1] + 0.02], [h[0] - 0.09, lerp(h[1], r.roof, 0.75)], [h[0] - 0.22, r.roof]].iter().map(|q| vec![[q[0], q[1], -half], [q[0], q[1], half]]).collect::<Vec<_>>(), None);
    let lining = if hall { PALE } else { LINING };
    let bent: Vec<Vec<V>> = (0..=12).map(|i| { let u = f64::from(i) / 6.0 - 1.0; let y = r.roof - 0.05 * u.powi(6); vec![[r.back, y, u * half], [h[0] - 0.2, y, u * half]] }).collect();
    k.sheet(&lining, &bent, None);
    let floor = if hall { HARD.of([0.055, 0.058, 0.064]) } else { CARPET };
    k.sheet(&floor, &[vec![[r.back, r.floor, -half], [r.back, r.floor, half]], vec![[c[0] - 0.02, r.floor, -half], [c[0] - 0.02, r.floor, half]]], None);
    k.plate(if hall { &PALE } else { &WALL }, &[[r.back, r.floor, -half], [r.back, r.floor, half], [r.back, r.roof, half], [r.back, r.roof, -half]]);

    dash(k, r, p, &HARD.of([0.06, 0.062, 0.066]), half - 0.02);
    let (speed, revs, idle) = cluster(k, p, t);
    // to the right of the dials what a hand has to reach: switches in rows, knobs, a vent
    let f = Flat::back([p.lip + 0.02, p.top - 0.075, eye[2] + 0.34], 0.25);
    let g = Flat { at: f.at, u: unit([-0.45, 0.0, 0.9]), v: f.v, n: unit([-0.9, 0.2, -0.45]) };
    k.pad(&HARD.of([0.04, 0.041, 0.044]), add(g.at, by(g.n, -0.03)), [0.13, 0.075, 0.03], 0.012, piedmont_engine::arms::basis(g.u, cross(g.n, g.u), g.n));
    let g = Flat { v: cross(g.n, g.u), ..g };
    for j in 0..2 { for i in 0..6 { k.pad(&SHINY, g.moved([-0.085 + 0.034 * f64::from(i), 0.034 - 0.032 * f64::from(j)]).over(0.003).at, [0.0125, 0.0115, 0.004], 0.003, g.turn()); k.stroke(&MARK.glow(0.6), &g.over(0.0075).moved([-0.085 + 0.034 * f64::from(i), 0.036 - 0.032 * f64::from(j)]), [-0.003, 0.0], [0.003, 0.0], 0.0014) } }
    for i in 0..3 { knob(k, &g.moved([-0.06 + 0.06 * f64::from(i), -0.042]).over(0.002), 0.015, &SHINY) }
    for z in [half - 0.16, half - 0.42] { if z > eye[2] + 0.75 { vent(k, &Flat::back([p.lip + 0.075, r.cowl[1].min(p.top) - 0.10, z], 0.12), 0.055, 0.022) } }
    let q = tilt(-p.lean);
    let on = |x: f64, y: f64, z: f64| add(p.hub, turn(q, [x, y, z]));
    k.tube(&HARD, &[on(0.05, 0.0, 0.0), on(0.22, 0.0, 0.0), [p.lip + 0.10, r.floor + 0.08, eye[2]]], &|t| 0.042 + 0.02 * t, 12, false);
    for s in [-1.0, 1.0] { k.tube(&HARD, &[on(0.075, 0.0, s * 0.03), on(0.06, 0.0, s * 0.18)], &|_| 0.0065, 8, false) }
    let turns = k.moves(p.hub, q, |k| wheel(k, p.r, true));
    pedals(k, [p.lip + 0.16, r.floor, eye[2]], if hall { 2 } else { 3 });
    let hip = [eye[0] - 0.08, eye[1] - 0.72, eye[2]];
    seat(k, hip, 0.26, 0.24, &CLOTH, false);
    k.pad(&HARD, [hip[0] + 0.1, (hip[1] - 0.24 + r.floor) / 2.0, hip[2]], [0.18, ((hip[1] - 0.24 - r.floor) / 2.0).max(0.03), 0.17], 0.02, STILL);
    k.boxes.push([[hip[0] - 0.2, r.floor, hip[2] - 0.24], [hip[0] + 0.4, hip[1] - 0.05, hip[2] + 0.24]]);
    if hall { of_a_hall(k, r, p) } else {
        // a bench for two beside, and the hump of the engine between
        seat(k, [hip[0], hip[1], half - 0.46], 0.36, 0.2, &CLOTH, true);
        k.pad(&HARD, [hip[0] + 0.12, r.floor + 0.16, 0.0], [0.42, 0.18, 0.17], 0.05, STILL);
        k.pad(&WALL, [r.back + 0.06, r.roof - 0.22, 0.0], [0.07, 0.10, half - 0.1], 0.02, STILL);
        for z in [-1.0, 1.0] { k.pad(&LINING.of([0.25, 0.25, 0.24]), [h[0] - 0.16, h[1] + 0.06, z * w[1] * 0.5], [0.10, 0.008, w[1] * 0.4], 0.007, tilt(-0.16)) }
        // a handle to climb in by, at both posts, and armrests in the doors
        for z in [-1.0, 1.0] {
            k.tube(&RUBBER, &[[r.glass(c[1] + 0.12) - 0.10, c[1] + 0.12, z * (half - 0.012)], [r.glass(c[1] + 0.15) - 0.13, c[1] + 0.17, z * (half - 0.05)], [r.glass(h[1] - 0.2) - 0.13, h[1] - 0.22, z * (half - 0.05)], [r.glass(h[1] - 0.15) - 0.10, h[1] - 0.15, z * (half - 0.012)]], &|_| 0.012, 8, false);
            k.pad(&SOFT, [(beside[0][0] + beside[0][1]) / 2.0, beside[1][0] - 0.13, z * (half - 0.04)], [0.24, 0.028, 0.045], 0.02, STILL);
            k.pad(&CHROME, [beside[0][1] - 0.18, beside[1][0] - 0.06, z * (half - 0.012)], [0.05, 0.010, 0.008], 0.006, STILL);
        }
    }
    // the large mirrors outside, on the arms the body has there
    let wide = half + 0.06 + 0.13;
    let x = c[0] - if hall { 0.05 } else { 0.24 };
    for z in [-1.0, 1.0] {
        let at = [x, lerp(c[1], h[1], if hall { 0.62 } else { 0.55 }), z * wide];
        let away = sub(at, eye);
        mirror(k, at, [0.21, 0.095], [(away[2] / away[0].abs().max(0.2)).atan() * 0.5, 0.02], &Stuff { kind: 11, ..HARD });
        for y in [-0.12, 0.12] { k.rod(&Stuff { kind: 11, ..HARD }, add(at, [0.02, y, 0.0]), [at[0] + 0.02, at[1] + y, z * (half + 0.05)], 0.011) }
    }
    let wipers = wipers(k, r);
    (kit, Moving { wheel: Some(turns), speed, revs, idle, wipers })
}
/// seats in rows, poles to hold on to, a wall behind who drives and a post where one pays
fn of_a_hall(k: &mut Kit, r: &Room, p: &Plan) {
    let half = r.half[0];
    let pole = Stuff { tint: [0.75, 0.47, 0.02], rough: 0.35, metal: 0.0, glow: 0.0, kind: 3 };
    let cloth = CLOTH.of([0.022, 0.045, 0.11]);
    let mut x = p.eye[0] - 1.75;
    while x > r.back + 0.5 { for z in [-1.0, 1.0] { seat(k, [x, r.floor + 0.44, z * (half - 0.46)], 0.58, 0.18, &cloth, true); k.rod(&pole, [x - 0.24, r.floor + 0.98, z * (half - 0.88)], [x - 0.24, r.roof - 0.05, z * (half - 0.88)], 0.016) } x -= 0.85 }
    for z in [-1.0, 1.0] { k.rod(&pole, [r.back + 0.4, r.roof - 0.16, z * (half - 0.88)], [p.eye[0] - 1.0, r.roof - 0.16, z * (half - 0.88)], 0.016) }
    let x = p.eye[0] - 0.62;
    k.pad(&PALE, [x, r.floor + 0.62, p.eye[2]], [0.02, 0.62, 0.40], 0.015, STILL);
    k.rod(&pole, [x, r.floor, p.eye[2] + 0.42], [x, r.roof - 0.03, p.eye[2] + 0.42], 0.016);
    let post = [p.lip - 0.02, r.floor, p.eye[2] + 0.72];
    k.pad(&HARD.of([0.05, 0.052, 0.056]), add(post, [0.0, 0.52, 0.0]), [0.10, 0.52, 0.09], 0.02, STILL);
    k.pad(&SHINY, add(post, [-0.07, 1.06, 0.0]), [0.04, 0.06, 0.085], 0.01, tilt(-0.7));
}
