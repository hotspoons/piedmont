//! What a race and a way put on the picture itself: the arrow that points along the road, the mark at the edge for what is out of sight, the lamps of a start,
//! the time at a gate, the card of a race one can enter, and the sign over a car one has gone away from. What each looks like is `style`'s.
use super::floor;
use crate::{map::far_text, style::{self, Brush, Start}};
use piedmont_engine::{race::{Phase, Session}, rides::Empty, route::Ahead, World};

type S = [f64; 3];
type P = [f64; 2];
/// m: how far along its way the arrow points, and s of driving on top of that
const AHEAD: f64 = 22.0;
const LEAD: f64 = 1.1;
/// m: whoever is further from their way than that goes straight
const ASTRAY: f64 = 70.0;
/// s a time at a gate stays, and the green of a start
const STAYS: f64 = 3.2;
const GREEN: f64 = 1.4;
/// m: a race's card opens so near its ring, and a car has its sign from there on for whoever is on foot
const CARD: f64 = 60.0;
const AWAY: f64 = 18.0;
/// what the next picture has to know of this one: how the arrow stood, and when; is there one, and how high the picture is taken by now
#[derive(Default)]
pub struct Signs { turn: f64, tilt: f64, at: f64, pub arrow: bool }

/// where a place is on the picture, 0 to 1 each way, and is it before the eye; what is behind is as far out as it would be
fn seen(w: &World, p: S, [wide, high]: [f32; 2]) -> ([f64; 2], bool) {
    let c = &w.camera;
    let less = |a: S, b: S| [0, 1, 2].map(|i| a[i] - b[i]);
    let dot = |a: S, b: S| a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    let cross = |a: S, b: S| [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    let unit = |a: S| { let l = dot(a, a).sqrt().max(1e-9); a.map(|v| v / l) };
    let f = unit(less(c.at, c.eye));
    let r = unit(cross(f, c.up));
    let (u, d) = (cross(r, f), less(p, c.eye));
    let (z, half) = (dot(d, f), (c.fov.to_radians() / 2.0).tan());
    let k = 0.5 / (half * z.abs().max(0.1));
    ([0.5 + dot(d, r) * k * f64::from(high / wide), 0.5 - dot(d, u) * k], z > 0.1)
}
/// Where one is to go: what a race wants next, or else what somebody asked for or a game does. m east, up and south; none in the ring's own time, when a race is only on offer.
fn target(w: &World) -> Option<S> {
    let up = |p: P, y: f64| Some([p[0], floor(w, p[0], p[1]).unwrap_or(0.0) + y, p[1]]);
    let racing = w.races().filter(|s| matches!(s.phase, Phase::Armed | Phase::Countdown | Phase::Running));
    if let Some(g) = racing.and_then(Session::next) { let m = g.mid(); return up([m[0], -m[1]], g.air.map_or(6.0, |a| a.height)) }
    let own = w.get::<Ahead>().and_then(|a| a.to).map(|p| [p[0], -p[1]]);
    let of = w.board.waypoint.as_ref().map(|g| g.0);
    let ring = if of.is_none() { w.race_goal().map(|g| g.0) } else { None };
    up(own.filter(|p| ring.is_none_or(|r| (r[0] - p[0]).hypot(r[1] - p[1]) > 1.0)).or(of)?, 2.0)
}
/// the place the arrow points at: some way along the road that leads there, if one does
fn along(w: &World, to: S) -> S {
    let me = w.here();
    let Some(a) = w.get::<Ahead>().filter(|a| a.line.len() > 1 && a.to.is_some_and(|p| (p[0] - to[0]).hypot(-p[1] - to[2]) < 30.0)) else { return to };
    let d = a.along + AHEAD + w.heading().1 * LEAD;
    // (the last of it is straight to the place)
    if a.s.last().is_none_or(|end| d >= *end) || a.at(a.along).is_none_or(|p| (p[0] - me[0]).hypot(-p[1] - me[2]) > ASTRAY) { return to }
    a.at(d).map_or(to, |p| [p[0], p[2], -p[1]])
}
/// the shortest way round from one bearing to another
fn round(from: f64, to: f64) -> f64 { let t = std::f64::consts::TAU; (to - from + t / 2.0).rem_euclid(t) - t / 2.0 }
/// the car that somebody has left, or flies away from
fn car(w: &World) -> Option<S> {
    if w.fly.is_some() && w.rider.is_none() && w.car.is_some() { return Some(w.car_pose().0) }
    if !w.rider.as_ref().is_some_and(|r| r.row.on_foot()) { return None }
    let me = w.fly.as_ref().map_or_else(|| w.here(), |f| f.eye);
    let off = |p: &S| (p[0] - me[0]).hypot(p[2] - me[2]);
    w.left.iter().filter(|l| !l.kept).filter_map(|l| if let Empty::Car(c) = &l.what { Some(c.0.pose(&w.physics).0) } else { None }).min_by(|a, b| off(a).total_cmp(&off(b))).filter(|p| w.fly.is_some() || off(p) > AWAY)
}
/// s as a clock has them
pub fn clock(s: f64) -> String { if s < 60.0 { format!("{s:.1} s") } else { let t = (s * 10.0).round(); format!("{}:{:04.1}", (t / 600.0) as u32, (t % 600.0) / 10.0) } }

pub fn draw(b: &mut Brush, w: &World, me: &mut Signs) {
    let (room, metric) = (b.room(), w.wishes.metric);
    let races = w.races().filter(|_| !w.race_rests());
    let count = races.filter(|s| s.phase == Phase::Countdown);
    let go = races.filter(|s| s.phase == Phase::Running && s.time() < GREEN);
    let to = target(w).filter(|_| !w.hides("way"));
    me.arrow = to.is_some() && !w.hides("arrow") && count.is_none();
    if let Some(to) = to.filter(|_| me.arrow) {
        let (c, at, here) = (&w.camera, along(w, to), w.here());
        let (d, f) = ([at[0] - here[0], at[1] - here[1], at[2] - here[2]], [c.at[0] - c.eye[0], c.at[2] - c.eye[2]]);
        // the camera's way and not the car's: it is read on the screen
        let turn = (f[0] * d[2] - f[1] * d[0]).atan2(f[0] * d[0] + f[1] * d[2]);
        let flies = races.and_then(Session::next).is_some_and(|g| g.air.is_some());
        let tilt = if flies { d[1].atan2(d[0].hypot(d[2])) } else { 0.0 };
        // it comes round, and does not jump
        let dt = w.time - me.at;
        let k = if (0.0..0.5).contains(&dt) { 1.0 - (-9.0 * dt).exp() } else { 1.0 };
        (me.turn, me.tilt, me.at) = (me.turn + round(me.turn, turn) * k, me.tilt + (tilt - me.tilt) * k, w.time);
        style::way(b, me.turn as f32, me.tilt as f32, &far_text((to[0] - here[0]).hypot(to[2] - here[2]), metric));
        let ([x, y], front) = seen(w, to, room);
        if !front || !(0.02..=0.98).contains(&x) || !(0.02..=0.98).contains(&y) { style::aside(b, edge([x, y], front, room)) }
    }
    if let Some(s) = count { style::start(b, Start::Count(((s.hold - s.left).floor() + 1.0).clamp(1.0, 3.0) as usize, s.left.ceil().max(1.0) as u32)) }
    else if go.is_some() { style::start(b, Start::Go) }
    if !w.hides("race-card") {
        if let Some(s) = races.filter(|_| go.is_none()) { if let Some(p) = s.split.as_ref().filter(|p| (0.0..STAYS).contains(&(s.t - p.at))) { style::split(b, &p.name, &clock(p.time), p.diff.map(|d| (d <= 0.0, format!("{:.2} s", d.abs()))), (s.t - p.at) as f32) } }
        if let Some(s) = races.filter(|s| matches!(s.phase, Phase::Idle | Phase::Armed) && w.board.menu.is_none()) { card(b, w, s) }
    }
    if let Some(at) = car(w).filter(|_| !w.hides("beacon")) {
        // it hangs over the car and moves a little, as large from anywhere
        let ([x, y], front) = seen(w, [at[0], at[1] + 2.4, at[2]], room);
        let far = far_text((at[0] - w.seen_from()[0]).hypot(at[2] - w.seen_from()[2]), metric);
        if front && (0.02..=0.98).contains(&x) && (0.08..=0.98).contains(&y) { style::beacon(b, [x as f32 * room[0], y as f32 * room[1] - 4.0 * (w.time * 2.6).sin() as f32], &far) } else { style::beside(b, edge([x, y], front, room), &far) }
    }
}
/// The place at the edge of the picture on the way to one that is not on it, in points, and that way: 0 up, and more to the right.
fn edge([x, y]: P, front: bool, [w, h]: [f32; 2]) -> [f32; 3] {
    const IN: f64 = 44.0;
    let (w, h) = (f64::from(w), f64::from(h));
    let (mut dx, mut dy) = ((x - 0.5) * w, (y - 0.5) * h);
    // (what is behind is turned round, and pulled to the lower edge: one has to turn)
    if !front { (dx, dy) = (dx, dy.abs().max(h * 0.3)) }
    if dx.hypot(dy) < 1.0 { dy = 1.0 }
    let k = ((w / 2.0 - IN) / dx.abs().max(1e-6)).min((h / 2.0 - IN) / dy.abs().max(1e-6));
    [(w / 2.0 + dx * k) as f32, (h / 2.0 + dy * k) as f32, dx.atan2(-dy) as f32]
}
fn card(b: &mut Brush, w: &World, s: &Session) {
    let me = w.here();
    let c = if s.phase == Phase::Armed { s.course() } else { s.courses.iter().filter_map(|c| c.entry.as_ref().map(|e| ((e.at[0] - me[0]).hypot(-e.at[1] - me[2]) - e.r, c))).filter(|c| c.0 < CARD).min_by(|a, b| a.0.total_cmp(&b.0)).map(|c| c.1) };
    let Some(c) = c else { return };
    let gates = c.gates.iter().filter(|g| !g.optional).count();
    let kind = if c.circuit { format!("Circuit, {:.0} lap{}", c.laps, if c.laps > 1.0 { "s" } else { "" }) } else { "Stage".into() };
    let long = if c.length.is_some() { far_text(c.long(), w.wishes.metric) } else { format!("over {}", far_text(c.long(), w.wishes.metric)) };
    style::race(b, &c.name, &kind, &[("Length", long), ("Gates", gates.to_string()), ("Best time", s.best(c).map_or("none yet".into(), clock))], if s.phase == Phase::Armed { "Cross the start line" } else { "Drive into the light to enter" })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn world() -> World { let mut w = World::default(); (w.camera.eye, w.camera.at, w.camera.up, w.camera.fov) = ([0.0, 3.0, 0.0], [0.0, 3.0, -10.0], [0.0, 1.0, 0.0], 60.0); w }
    #[test]
    fn a_place_is_where_it_is_on_the_picture() {
        let w = world();
        let ([x, y], f) = seen(&w, [0.0, 3.0, -50.0], [1280.0, 720.0]);
        assert!(f && (x - 0.5).abs() < 1e-9 && (y - 0.5).abs() < 1e-9);
        // half the height of the picture is 30 degrees
        let ([x, y], _) = seen(&w, [10.0, 3.0 + 10.0 * 30f64.to_radians().tan(), -10.0], [1000.0, 500.0]);
        assert!(y.abs() < 1e-9 && x > 0.9 && x < 0.94, "{x} {y}");
        assert!(!seen(&w, [0.0, 3.0, 50.0], [1280.0, 720.0]).1);
    }
    #[test]
    fn what_is_out_of_sight_has_its_mark_on_that_side() {
        let (w, room) = (world(), [1280.0, 720.0]);
        for (p, right, turn) in [([90.0, 3.0, -10.0], true, 1.57), ([-90.0, 3.0, -10.0], false, -1.57)] { let (at, f) = seen(&w, p, room); let [x, _, a] = edge(at, f, room); assert!((x > 640.0) == right && (a - turn).abs() < 0.3, "{x} {a}") }
        // behind and to the right: below, to the right
        let (at, f) = seen(&w, [20.0, 3.0, 30.0], room);
        let [x, y, _] = edge(at, f, room);
        assert!(x > 640.0 && y > 400.0 && x <= 1236.1 && y <= 676.1, "{x} {y}");
    }
    #[test]
    fn the_arrow_follows_the_road_and_then_points_at_the_place() {
        let mut w = world();
        // the way goes east first and then north; the place is north east. (north is minus z)
        let line = vec![[0.0, 0.0, 0.0], [100.0, 0.0, 0.0], [100.0, 100.0, 0.0]];
        w.put(Ahead { to: Some([100.0, 100.0]), line, s: vec![0.0, 100.0, 200.0], ..Ahead::default() });
        let to = [100.0, 2.0, -100.0];
        let p = along(&w, to);
        assert!(p[2].abs() < 1e-9 && p[0] > 20.0 && p[0] < 40.0, "{p:?}");
        w.get_mut::<Ahead>().unwrap().along = 190.0;
        assert_eq!(along(&w, to), to);
        // another place than the way leads to: straight
        w.get_mut::<Ahead>().unwrap().along = 0.0;
        assert_eq!(along(&w, [500.0, 0.0, 0.0]), [500.0, 0.0, 0.0]);
    }
    #[test]
    fn times() { assert_eq!([4.26, 59.9, 60.0, 83.44, 119.97].map(clock), ["4.3 s", "59.9 s", "1:00.0", "1:23.4", "2:00.0"]) }
}
