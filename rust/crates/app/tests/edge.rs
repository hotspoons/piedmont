//! Past the edge of a real map: a jet flies thirty kilometres out over each side of it, up and then down lower than it was,
//! and back, and nothing holds it, puts it back or makes its camera jump; and a car drives on over the last of the ground.
use piedmont::engine::{car::Controls, clock::Times, modes::place::From, Game, Start};
use piedmont_os::Place;
use std::time::Instant;
const DT: f64 = 1.0 / 60.0;
const OUT: f64 = 30_000.0;
/// times as fast as in a game, where what comes from the disk comes as it does there
const SPEED: f64 = 4.0;

fn open() -> Game {
    let (site, _) = piedmont_os::map(&Place::find(&std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-bowie-md".into()), None).unwrap()).unwrap();
    let mut g = Game::new(Start::default(), Some(site)).unwrap();
    g.ready(true).unwrap();
    g
}
/// the middle of the map, and how far it goes on to each side of it: north, east, south and west
fn sides(g: &Game) -> ([f64; 2], [f64; 4]) { let [w, s, e, n] = g.world.site.as_ref().unwrap().bbox; ([(w + e) / 2.0, -(s + n) / 2.0], [(n - s) / 2.0, (e - w) / 2.0, (n - s) / 2.0, (e - w) / 2.0]) }

#[test]
#[ignore = "needs data/sites/crofton-bowie-md"]
fn a_jet_flies_on_past_every_side_and_back() {
    let mut g = open();
    let (mid, half) = sides(&g);
    let start = [mid[0], g.world.ground(mid[0], mid[1]).unwrap_or(30.0) + 500.0, mid[1]];
    g.world.set_mode("jet", Some(From { at: start, yaw: 0.0, vel: [0.0; 3], exact: true })).unwrap();
    let first = { g.world.patient = true; for _ in 0..3 { g.frame(DT); } g.world.ground(mid[0], mid[1]).unwrap() };
    for (i, far) in half.iter().enumerate() {
        // (on two sides all is there at once, and on two it comes when it comes)
        g.world.patient = i % 2 == 0;
        g.world.said.clear();
        let way = i as f64 * std::f64::consts::FRAC_PI_2;
        let (mut high, mut low, mut most, mut jump, mut over, mut t, mut slow) = (f64::MIN, f64::MAX, 0f64, 0f64, 0, Times::default(), vec![]);
        let mut last = (g.world.here(), g.world.camera.eye);
        for back in [false, true] {
            for n in 0.. {
                let r = g.world.rider.as_ref().unwrap();
                let p = r.state.at;
                let (dx, dz) = (p[0] - mid[0], p[2] - mid[1]);
                let gone = dx * way.sin() - dz * way.cos();
                if if back { gone < 0.0 } else { gone > far + OUT } { break }
                assert!(n < 60 * 400, "it does not get there: {p:?}");
                // up over the edge, and far out down to the trees and lower than it began
                let under = g.world.ground(p[0], p[2]);
                over += u32::from(gone > far + 500.0 && under.is_some());
                let want = if back || gone < far + OUT * 0.4 { 3000.0 } else { under.unwrap_or(-300.0) + 60.0 };
                let (yaw, slope) = (if back { way + std::f64::consts::PI } else { way }, ((want - p[1]) / 1500.0).clamp(-0.35, 0.35));
                let s = &mut g.world.rider.as_mut().unwrap().state;
                (s.yaw, s.pitch, s.roll, s.path) = (yaw, slope, 0.0, slope);
                s.vel = [yaw.sin() * slope.cos() * 400.0, slope.sin() * 400.0, -yaw.cos() * slope.cos() * 400.0];
                let from = Instant::now();
                g.frame(DT);
                let took = from.elapsed().as_secs_f64();
                if !g.world.patient { t.add(took); if took > 0.002 { slow.push((took * 1000.0, gone - far, back)) } while from.elapsed().as_secs_f64() < DT / SPEED { std::thread::sleep(std::time::Duration::from_micros(200)) } }
                let (at, eye) = (g.world.here(), g.world.camera.eye);
                let step = |a: [f64; 3], b: [f64; 3]| (0..3).map(|i| (a[i] - b[i]).powi(2)).sum::<f64>().sqrt();
                assert!(at.iter().chain(&eye).chain(&g.world.camera.at).all(|v| v.is_finite()));
                most = most.max(step(at, last.0));
                // (where it turns round, the camera goes round with it)
                if n > 120 { jump = jump.max(step(eye, last.1)) }
                last = (at, eye);
                (high, low) = (high.max(at[1]), low.min(at[1]));
            }
        }
        println!("{}: {low:.0} to {high:.0} m high, {most:.1} m in a picture at most and the camera {jump:.1} m, over ground for {:.0} s past the map; said {:?}", ["north", "east", "south", "west"][i], f64::from(over) * DT, g.world.said);
        if !g.world.patient { let [a, b, c, d] = t.say(); println!("   ms in a picture: {a:.2} in the middle, {b:.2} at 95 %, {c:.2} at 99 %, {d:.2} at most"); slow.sort_by(|a, b| b.0.total_cmp(&a.0)); println!("   over 2 ms: {}, the worst (ms, m past the edge, on the way back?) {:.1?}", slow.len(), &slow[..slow.len().min(8)]) }
        assert!(g.world.said.is_empty(), "{:?}", g.world.said);
        assert!(most < 9.0 && jump < 15.0, "something put it elsewhere");
        assert!(high > 2500.0 && low < start[1] - 100.0);
        // and the map is there again
        g.world.patient = true;
        for _ in 0..3 { g.frame(DT); }
        assert_eq!(g.world.ground(mid[0], mid[1]).unwrap(), first);
        assert!(g.world.finest(mid[0], mid[1]));
    }
}
#[test]
#[ignore = "needs data/sites/crofton-bowie-md"]
fn a_car_drives_on_over_the_last_of_the_ground() {
    let mut g = open();
    g.world.patient = true;
    let (mid, half) = sides(&g);
    for i in 0..4 {
        let way = i as f64 * std::f64::consts::FRAC_PI_2;
        let to = [way.sin(), -way.cos()];
        // how much the ground steps where one kind goes over into the other, all along that side
        let (mut steps, mut none, mut seams) = (vec![], 0, vec![]);
        for k in -20..=20 {
            let along = f64::from(k) / 21.0 * half[(i + 1) % 4];
            let p = |out: f64| [mid[0] + to[0] * (half[i] + out) - to[1] * along, mid[1] + to[1] * (half[i] + out) + to[0] * along];
            let q = p(0.0);
            g.world.site.as_mut().unwrap().settle(q[0], q[1]);
            let hs: Vec<Option<f64>> = (-20..700).map(|m| { let q = p(f64::from(m) * 2.0); g.world.ground(q[0], q[1]) }).collect();
            none += hs.iter().filter(|h| h.is_none()).count();
            // (where the own ground ends: there and only there is the outer one asked)
            let own = |p: [f64; 2]| g.world.site.as_ref().unwrap().tiles.values().any(|t| t.ground(p[0], p[1]).is_some());
            if let Some(m) = (-20..700).find(|m| !own(p(f64::from(*m) * 2.0))) { let m = (m + 20) as usize; if m > 0 { seams.push((hs[m].unwrap() - hs[m - 1].unwrap()).abs()) } }
            steps.push(hs.windows(2).filter_map(|w| Some((w[0]? - w[1]?).abs())).fold(0.0, f64::max));
        }
        steps.sort_by(f64::total_cmp);
        println!("{}: the steepest 2 m along 41 lines out over the edge: {:.2} m in the middle, {:.2} and {:.2} at most; {none} places without ground", ["north", "east", "south", "west"][i], steps[20], steps[39], steps[40]);
        seams.sort_by(f64::total_cmp);
        println!("   and right where they meet: {} lines, {:.2} m in the middle, {:.2} at most", seams.len(), seams[seams.len() / 2], seams[seams.len() - 1]);
        assert_eq!(none, 0);
        // a little before the last of its own ground, and out
        let a = [mid[0] + to[0] * (half[i] - 100.0), mid[1] + to[1] * (half[i] - 100.0)];
        g.world.site.as_mut().unwrap().settle(a[0], a[1]);
        g.world.place(a[0], a[1], to[1].atan2(to[0]));
        g.world.said.clear();
        g.world.hands = Some(Controls { throttle: 0.7, ..Default::default() });
        let (mut was, mut most, mut under) = (g.world.here(), 0f64, 0f64);
        for n in 0..60 * 40 {
            g.frame(DT);
            let p = g.world.here();
            if n > 60 { most = most.max((p[0] - was[0]).hypot(p[2] - was[2])); under = under.max(g.world.ground(p[0], p[2]).unwrap() - p[1]) }
            was = p;
        }
        println!("   the car went {:.0} m, {most:.2} m in a picture at most, and was {under:.2} m under the ground at most; said {:?}", (was[0] - a[0]).hypot(was[2] - a[1]), g.world.said);
        assert!(g.world.said.is_empty() && most < 3.0 && under < 0.5);
    }
}
