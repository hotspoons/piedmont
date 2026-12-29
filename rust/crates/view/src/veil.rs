//! What is drawn as triangles of the moment (`Veil`): a race's rings, arches, gates and lines. Each is a function from what it
//! is made of to triangles, so that a game that wants others makes its own.
use piedmont_engine::{race::{Course, Gate, Phase, Role, Session}, stunts::{strip, Stunts, HALF}, vehicles::colour, World};
use piedmont_render::Veil;
use std::{cell::RefCell, f64::consts::TAU};

type V = [f64; 3];
/// a colour and how much it covers; a little brighter than paint, for it is light
fn ink(s: &str, a: f64) -> [f32; 4] { let c = colour(s).unwrap_or([1.0; 3]); [c[0] * 1.3, c[1] * 1.3, c[2] * 1.3, a as f32] }
fn corner(at: V, ink: [f32; 4]) -> Veil { Veil { at: at.map(|v| v as f32), ink, more: [0.0; 4] } }
/// four corners round
fn quad(out: &mut Vec<Veil>, q: [V; 4], ink: [f32; 4]) { for i in [0, 1, 2, 0, 2, 3] { out.push(corner(q[i], ink)) } }
/// a flat ring about a place, `near` to `far` metres from it, lying on the ground
pub fn ring(out: &mut Vec<Veil>, [x, z]: [f64; 2], [near, far]: [f64; 2], ground: &dyn Fn(f64, f64) -> f64, ink: [f32; 4]) {
    const N: usize = 64;
    let at = |i: usize, r: f64| { let (s, c) = (i as f64 / N as f64 * TAU).sin_cos(); let (x, z) = (x + c * r, z + s * r); [x, ground(x, z) + 0.12, z] };
    for i in 0..N { quad(out, [at(i, near), at(i, far), at(i + 1, far), at(i + 1, near)], ink) }
}
/// a hoop that stands up, `r` metres to the middle of its tube; `to`: the way one goes through it, on the flat
pub fn hoop(out: &mut Vec<Veil>, mid: V, to: [f64; 2], r: f64, thick: f64, ink: [f32; 4]) {
    const N: usize = 48;
    const M: usize = 8;
    let at = |i: usize, j: usize| {
        let ((s, c), (sj, cj)) = ((i as f64 / N as f64 * TAU).sin_cos(), (j as f64 / M as f64 * TAU).sin_cos());
        let (far, on) = (r + thick * cj, thick * sj);
        [mid[0] - to[1] * c * far + to[0] * on, mid[1] + s * far, mid[2] + to[0] * c * far + to[1] * on]
    };
    for i in 0..N { for j in 0..M { quad(out, [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)], ink) } }
}
/// a gate's cloth between its posts, and the chequers on the road where a race begins or ends
pub fn gate(out: &mut Vec<Veil>, g: &Gate, high: f64, ground: &dyn Fn(f64, f64) -> f64, ink: [f32; 4]) {
    let ends = [g.a, g.b].map(|p| { let (x, z) = (p[0], -p[1]); [x, ground(x, z), z] });
    let at = |i: usize, up: f64| [ends[i][0], ends[i][1] + up, ends[i][2]];
    quad(out, [at(0, high * 0.72), at(1, high * 0.72), at(1, high), at(0, high)], ink);
    if !matches!(g.role, Role::Start | Role::Finish | Role::StartFinish) { return }
    // (as wide as it is, and 32 by 2 of them, as the web's picture of them is repeated)
    let w = g.way();
    let on = |k: f64, l: f64| { let (x, z) = (ends[0][0] + (ends[1][0] - ends[0][0]) * k + w[0] * l, ends[0][2] + (ends[1][2] - ends[0][2]) * k - w[1] * l); [x, ground(x, z) + 0.08, z] };
    for i in 0..32 { for j in 0..2 {
        let (a, b, l) = (f64::from(i) / 32.0, f64::from(i + 1) / 32.0, f64::from(j) * 1.1 - 1.1);
        let v = if (i + j) % 2 == 1 { 0.006 } else { 0.9 };
        quad(out, [on(a, l), on(b, l), on(b, l + 1.1), on(a, l + 1.1)], [v, v, v, 0.9])
    } }
}
/// how tall a gate is, m
pub const GATE: f64 = 6.0;
/// how far off what belongs to a race is still made, m
const FAR: f64 = 1500.0;
/// The rings one drives into, while one is in no race, and the gates: the next is green, those of the race one is in clearer than the others.
fn races(w: &World, out: &mut Vec<Veil>) {
    let Some(s) = w.races().filter(|_| !w.race_rests()) else { return };
    let eye = w.camera.eye;
    let near = |p: [f64; 2]| (p[0] - eye[0]).hypot(-p[1] - eye[2]) < FAR;
    let ground = |x: f64, z: f64| w.ground(x, z).unwrap_or(0.0);
    let wave = (s.t * 2.2).sin();
    for c in &s.courses {
        let Some(e) = c.entry.filter(|e| near(e.at)) else { continue };
        let at = [e.at[0], -e.at[1]];
        if s.phase == Phase::Idle { let r = e.r * (1.0 + wave * 0.06); ring(out, at, [r * 0.72, r], &ground, ink("#ffd54f", 0.6 + wave * 0.18)) }
        let to = c.start().map_or([0.0, -1.0], |g| { let m = g.mid(); let (x, z) = (m[0] - at[0], -m[1] - at[1]); let l = x.hypot(z); if l > 0.0 { [x / l, z / l] } else { [0.0, -1.0] } });
        let r = (e.r * 0.5).clamp(3.0, 7.0);
        hoop(out, [at[0], ground(at[0], at[1]) + r + 0.6, at[1]], to, r, 0.28, ink("#ffd54f", 0.85));
    }
    let (next, mine) = (s.next().filter(|_| s.phase != Phase::Idle), s.course().filter(|_| s.phase != Phase::Idle));
    for c in s.courses.iter().filter(|c| shown(s, c)) {
        let own = mine.is_some_and(|m| m.id == c.id);
        for g in c.gates.iter().filter(|g| near(g.mid())) {
            let ink = if own && next.is_some_and(|n| n.id == g.id) { ink("#2ee6c0", 0.6) } else { ink("#4fc3f7", if own { 0.45 } else { 0.22 }) };
            gate(out, g, GATE, &ground, ink)
        }
    }
}
/// Are its gates there? Of races by rule only those of the one that somebody is in: a map is not full of them.
fn shown(s: &Session, c: &Course) -> bool { !s.rule || s.phase != Phase::Idle && s.course().is_some_and(|m| m.id == c.id) }
/// the posts of the gates, each as where it stands
pub fn posts(w: &World) -> impl Iterator<Item = V> + '_ {
    let eye = w.camera.eye;
    w.races().filter(|_| !w.race_rests()).into_iter().flat_map(|s| s.courses.iter().filter(|c| shown(s, c))).flat_map(|c| &c.gates).flat_map(|g| [g.a, g.b]).filter(move |p| (p[0] - eye[0]).hypot(-p[1] - eye[2]) < FAR).map(|p| [p[0], w.ground(p[0], -p[1]).unwrap_or(0.0), -p[1]])
}
pub fn all(w: &World) -> Vec<Veil> {
    let mut out = vec![];
    races(w, &mut out);
    out
}

/// the tarmac of the loops and ramps that stand, and their kerbs, as the web's `stuntmesh.ts` has them
fn stunts(w: &World) -> Vec<Veil> {
    let mut out = vec![];
    let mut lay = |s: Vec<([f64; 3], [f64; 3], f64)>, ink: &dyn Fn(f64) -> [f32; 4]| out.extend(s.into_iter().map(|(p, n, run)| Veil { at: [p[0] as f32, p[2] as f32, -p[1] as f32], ink: ink(run), more: [n[0] as f32, n[2] as f32, -n[1] as f32, 0.0] }));
    let ink = |s: &str| { let c = colour(s).unwrap_or([0.1; 3]); [c[0], c[1], c[2], 1.0] };
    let (road, red, white, line) = (ink("#3b3d40"), ink("#c0342b"), ink("#e8e4dc"), ink("#d8d8d0"));
    for (lane, kerbs) in w.stunts().into_iter().flat_map(Stunts::lanes) {
        lay(strip(lane, -HALF, HALF, 0.0), &|_| road);
        // each block is 4 m long, a little over the road and beside it
        if kerbs { for (a, b) in [(-HALF - 0.8, -HALF), (HALF, HALF + 0.8)] { lay(strip(lane, a, b, 0.06), &|run| if (run / 4.0) as i64 % 2 == 0 { red } else { white }) } }
        else { for a in [-HALF + 0.25, HALF - 0.4] { lay(strip(lane, a, a + 0.15, 0.015), &|_| line) } }
    }
    out
}
/// `f` with what stays from one picture to the next, and its number
pub fn with_built<T>(w: &World, f: impl FnOnce((u64, &[Veil])) -> T) -> T {
    thread_local! { static MADE: RefCell<(u64, Vec<Veil>)> = RefCell::default() }
    let stamp = w.stunts().map_or(0, |s| s.stamp);
    MADE.with_borrow_mut(|m| { if m.0 != stamp { *m = (stamp, stunts(w)) } f((stamp, &m.1)) })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn a_race_is_drawn_where_it_is() {
        let mut w = World::default();
        assert!(all(&w).is_empty());
        w.paper("courses.json", &json!({ "courses": [{ "id": "a", "name": "A", "kind": "stage", "entry": { "x": 10, "y": 20, "r": 12 }, "gates": [{ "id": "s", "role": "start", "a": [40, 26], "b": [40, 14] }, { "id": "f", "role": "finish", "a": [90, 26], "b": [90, 14] }] }] }).to_string());
        assert!(w.said.is_empty(), "{:?}", w.said);
        let v = all(&w);
        // the ring, the hoop, and two gates with their chequers
        assert_eq!(v.len(), 6 * (64 + 48 * 8 + 2 * (1 + 64)));
        assert!(v[..6 * 64].iter().all(|c| (f64::from(c.at[0]) - 10.0).hypot(f64::from(c.at[2]) + 20.0) < 13.0 && c.at[1] == 0.12));
        // it stands across the way to the start, which is due east
        let hoop = &v[6 * 64..6 * (64 + 48 * 8)];
        assert!(hoop.iter().all(|c| (c.at[0] - 10.0).abs() < 0.3 && c.at[1] > 0.3 && c.at[1] < 13.0));
        assert_eq!(posts(&w).count(), 4);
        w.races_mut().unwrap().start("a");
        assert_eq!(all(&w).len(), v.len() - 6 * 64);
    }
}
