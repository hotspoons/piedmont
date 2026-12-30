//! What whoever sits in a vehicle has round them. It is made once for each vehicle, out of its measures alone (`make`), kept while they
//! are in it, and told every picture how what moves in it stands.
mod cab;
mod car;
mod dials;
mod fit;
pub mod kit;
use crate::figures::models::{about, matrix};
use kit::then;
use piedmont_engine::{car::{turn, Quat, V}, seat::Cockpit, vehicles::CarDef, World};
use piedmont_render::{Inside, Within};
use std::{cell::RefCell, sync::Arc};

/// an inside as it was made, and what moves in it
pub struct Made { pub inside: Arc<Inside>, rest: Vec<(V, Quat)>, car: car::Moving }
/// how many times further the wheel is turned than those on the road
const RATIO: f64 = 6.5;
/// 1/min: what a car's engine may turn, when its file does not say
const REDLINE: f64 = 6500.0;

/// The inside of a car, a van, a lorry or a bus. None: nobody sits in it, but on it
pub fn make(d: &CarDef, metric: bool, bare: bool, id: u64) -> Option<Made> {
    let told = car::Told { top: d.vmax, redline: d.def["movement"]["engine"]["redline_rpm"].as_f64().unwrap_or(REDLINE), metric, paint: d.paint.map(f64::from), bare };
    let (k, car) = car::car(d.room.as_ref()?, d.seat(), &told);
    let rest = k.rest.clone();
    Some(Made { inside: Arc::new(k.done(id)), rest, car })
}
/// what a picture says of it
struct Now { steer: f64, speed: f64, revs: f64, wipes: bool, seconds: f64 }
impl Made {
    fn parts(&self, n: &Now) -> Vec<[[f32; 4]; 3]> {
        let mut q: Vec<(V, Quat)> = self.rest.clone();
        let c = &self.car;
        if let Some(w) = c.wheel { q[w].1 = then(q[w].1, about(0, n.steer * RATIO)) }
        q[c.speed.part].1 = c.speed.turn(n.speed);
        q[c.revs.part].1 = c.revs.turn(n.revs);
        for (d, v) in &c.idle { q[d.part].1 = d.turn(*v) }
        // (as `wiped` of cabin.wgsl has it)
        let a = if n.wipes { car::SWEEP * (0.5 - 0.5 * (n.seconds.rem_euclid(3600.0) / 1.5 * std::f64::consts::TAU).cos()) } else { 0.0 };
        for w in &c.wipers { q[*w].1 = then(q[*w].1, about(2, a)) }
        q.into_iter().map(|(p, q)| matrix((q, p), [1.0; 3]).map(|r| r.map(|v| v as f32))).collect()
    }
}
thread_local! { static KEPT: RefCell<(String, u64, Option<Made>)> = const { RefCell::new((String::new(), 0, None)) }; }
/// how bright a dial's lamp is by night
const LAMP: f64 = 0.11;
/// The inside of what the player drives, if they see it from there; `gear`: as `Words::gear`.
pub fn with<R>(w: &World, gear: Option<(usize, f64)>, rain: f32, f: impl FnOnce(Option<Within>) -> R) -> R {
    let show = w.cockpit();
    let (Some(c), Some(d), true, None) = (&w.car, &w.car_def, w.first() && show != Cockpit::Off, &w.rider) else { return f(None) };
    KEPT.with_borrow_mut(|(key, n, made)| {
        let now = format!("{} {:?} {} {:?} {:?}", d.id, d.size, w.wishes.metric, show, d.paint);
        if *key != now { *n += 1; *made = make(d, w.wishes.metric, show == Cockpit::Instruments, *n); *key = now }
        let Some(m) = made else { return f(None) };
        let (_, q) = w.car_pose();
        let per = if w.wishes.metric { 3.6 } else { 2.236_94 };
        let redline = d.def["movement"]["engine"]["redline_rpm"].as_f64().unwrap_or(REDLINE);
        // (the revolutions are the sound's own, and where nobody listens those of the same gearbox: `panel.rs`)
        let gear = gear.or_else(|| w.panel.now.turns.map(|t| (t.gear.unwrap_or(0), t.share)));
        let parts = m.parts(&Now { steer: c.state.steer, speed: c.state.speed.abs() * per, revs: gear.map_or(0.0, |g| g.1 * redline), wipes: rain > 0.02, seconds: w.time });
        f(Some(Within { inside: &m.inside, eye: d.seat(), axes: [turn(q, [1.0, 0.0, 0.0]), turn(q, [0.0, 1.0, 0.0]), turn(q, [0.0, 0.0, 1.0])], parts: &parts, dials: (w.lit() * LAMP) as f32, rain, seconds: w.time, wipes: rain > 0.02 }))
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::figures::models::{Body, SPECS};
    use piedmont_engine::{seat::{Shell, CASTS}, vehicles::Library};
    fn cars() -> Vec<CarDef> { let l = Library::default(); let ids: Vec<String> = l.ids().map(String::from).collect(); ids.iter().filter_map(|i| l.car(i, None).ok()).filter(|d| d.room.is_some()).collect() }
    /// the engine knows a body by a few numbers, and they are the body's own
    #[test]
    fn a_room_is_that_of_its_body() {
        for (s, c) in SPECS.iter().zip(CASTS) { assert_eq!([s.long, s.wide, s.sill, s.belt[1], s.cabin[0], s.cabin[1], s.roof[0], s.roof[1], s.top, s.waist, s.crown, s.pillar], [c.long, c.wide, c.sill, c.cowl, c.cabin[0], c.cabin[1], c.roof[0], c.roof[1], c.top, c.waist, c.crown, c.pillar]) }
        for d in cars() { match (Body::of(&d), d.room.unwrap().shell) { (Body::Loft(a), Shell::Loft(b)) => assert_eq!(a, b, "{}", d.id), (Body::Built(_), Shell::Cab | Shell::Hall) | (Body::Blocks, Shell::Cab) => {} (_, s) => panic!("{} has a room as {s:?}", d.id) } }
    }
    /// Of what stands in the room nothing is before the eyes: through the middle of the windscreen one sees out, and the wheel and the dials are under that.
    #[test]
    fn who_drives_sees_the_road_and_the_dials() {
        for d in cars() {
            let (r, e) = (d.room.unwrap(), d.seat());
            let m = make(&d, false, false, 1).unwrap();
            let i = &m.inside;
            let n = i.idx.len() / 3;
            println!("{:<18} {n:>6} triangles, eyes {:.2} m up", d.id, e[1]);
            assert!(n > 5000 && n < 120_000, "{} {n}", d.id);
            assert!(i.corners.iter().all(|c| c.at.iter().all(|v| v.is_finite() && v.abs() < 9.0) && usize::from(c.n[3].unsigned_abs()) <= m.rest.len()), "{}", d.id);
            assert!(m.rest.len() < 40 && i.panes.len() <= piedmont_render::PANES && i.boxes.len() <= 8, "{} {} {} {}", d.id, m.rest.len(), i.panes.len(), i.boxes.len());
            let now = m.parts(&Now { steer: 0.0, speed: 30.0, revs: 2000.0, wipes: false, seconds: 0.0 });
            let at = |k: u32| { let c = &i.corners[k as usize]; let p = c.at.map(f64::from); if c.n[3] == 0 { p } else { let t = now[c.n[3] as usize - 1]; [0, 1, 2].map(|j| (0..3).map(|q| f64::from(t[j][q]) * p[q]).sum::<f64>() + f64::from(t[j][3])) } };
            // the first solid thing along a look from the eyes, ahead (1) and down (rad) and to the side
            let hit = |yaw: f64, down: f64| { let v = [yaw.cos() * down.cos(), -down.sin(), yaw.sin() * down.cos()]; let mut far = f64::MAX; for t in i.idx[..i.glass as usize].chunks_exact(3) { let (a, b, c) = (at(t[0]), at(t[1]), at(t[2])); let (u, w) = (kit::sub(b, a), kit::sub(c, a)); let h = kit::cross(v, w); let det = kit::dot(u, h); if det.abs() < 1e-12 { continue } let s = kit::sub(e, a); let x = kit::dot(s, h) / det; if !(0.0..=1.0).contains(&x) { continue } let q = kit::cross(s, u); let y = kit::dot(v, q) / det; if y < 0.0 || x + y > 1.0 { continue } let k = kit::dot(w, q) / det; if k > 0.01 { far = far.min(k) } } far };
            for (yaw, down) in [(0.0, 0.0), (0.0, 0.1), (0.35, 0.03), (-0.2, 0.0), (0.0, -0.08), (0.6, 0.05)] { let l = hit(yaw, down); assert!(l > 2.0 || l > (r.cowl[0] - e[0]) + 0.02, "{}: {l:.2} m before the eyes at {yaw} {down}", d.id) }
            // of the paint outside nothing stands in the room, wherever one looks
            let narrow = |x: f64| if matches!(r.shell, Shell::Loft(_)) { 1.0 - 0.2 * kit::smooth(r.cowl[0] - 0.24, r.cowl[0] + 0.02, x) } else { 1.0 };
            for t in i.idx[..i.glass as usize].chunks_exact(3).filter(|t| i.corners[t[0] as usize].finish[3] == 10) {
                let q = [at(t[0]), at(t[1]), at(t[2])];
                for a in 0..=6 { for b in 0..=6 - a {
                    let (u, v) = (f64::from(a) / 6.0, f64::from(b) / 6.0);
                    let p = [0, 1, 2].map(|k| q[0][k] * (1.0 - u - v) + q[1][k] * u + q[2][k] * v);
                    if p[0] > r.cowl[0] - 0.03 || p[0] < r.back + 0.2 || p[1] < r.floor || p[1] > r.cowl[1] - 0.03 || p[2].abs() > r.half[0] * narrow(p[0]) - 0.03 { continue }
                    let to = kit::sub(p, e); let far = kit::dot(to, to).sqrt();
                    assert!(hit(to[2].atan2(to[0]), -(to[1] / far).asin()) < far - 0.003, "{}: paint is seen in the room at {p:.2?}, of {q:.2?}", d.id);
                } }
            }
            // the face of the dials is the first thing down there, or the wheel that stands before it
            let c = &m.car.speed; let to = kit::sub(c.at, e); let far = kit::dot(to, to).sqrt();
            let l = hit(to[2].atan2(to[0]), -(to[1] / far).asin());
            assert!((l - far).abs() < 0.02, "{}: the speed is {far:.2} m off, and something is {l:.2} m off", d.id);
        }
    }
    #[test]
    fn needles_say_what_the_car_does() {
        let d = Library::default().car("drive", None).unwrap();
        for metric in [false, true] {
            let m = make(&d, metric, true, 1).unwrap();
            for v in [0.0, 25.0, 60.0] { let s = &m.car.speed; let p = m.parts(&Now { steer: 0.0, speed: v, revs: 3000.0, wipes: false, seconds: 0.0 })[s.part]; let tip = [0, 1, 2].map(|i| f64::from(p[i][1])); let want = turn(s.face, [s.angle(v).sin(), s.angle(v).cos(), 0.0]); assert!((0..3).all(|i| (tip[i] - want[i]).abs() < 1e-5), "{v} {tip:?} {want:?}") }
        }
    }
}
