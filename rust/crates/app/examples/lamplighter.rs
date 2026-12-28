//! Somebody to play `lamplighters.ts`, to show that it can be won in the native game. It reads what a player sees (the
//! waypoint, the score line, the blocks in the world, where it is itself) and has nothing but the keys and the mouse:
//! it never moves, hurts or gives anything by another way.
//!
//!   cargo run --profile play -p piedmont --example lamplighter -- <map> --program apps/game/programs/lamplighters.ts --headless --seconds 600
use piedmont::engine::{modes::wrap, registry::Rate, rides::Near, Kind, World};
use std::process::ExitCode;

type V = [f64; 3];
#[derive(Default)]
struct Player { t: f64, held: Vec<&'static str>, tap_at: f64, was: Option<(V, f64)>, chased: V, stuck: f64, stuck_at: V, side_until: f64, side: bool, landed: bool, ward_at: f64, camp: Option<V>, looked: bool, way: Vec<[f64; 2]>, way_to: V, way_at: f64, said: String }

fn flat(a: V, b: V) -> f64 { (a[0] - b[0]).hypot(a[2] - b[2]) }
/// a way on foot past the houses, as places 2 m apart; none: straight there
fn route(w: &World, from: V, to: V) -> Vec<[f64; 2]> {
    use std::collections::{BTreeMap, BinaryHeap};
    const STEP: f64 = 2.0;
    let Some(site) = &w.site else { return vec![] };
    let (goal, place) = ((((to[0] - from[0]) / STEP).round() as i32, ((to[2] - from[2]) / STEP).round() as i32), |c: (i32, i32)| [from[0] + f64::from(c.0) * STEP, from[2] + f64::from(c.1) * STEP]);
    let left = |c: (i32, i32)| (f64::from(c.0 - goal.0).hypot(f64::from(c.1 - goal.1)) * 1000.0) as i64;
    let (mut open, mut came) = (BinaryHeap::from([(-left((0, 0)), 0i64, (0, 0))]), BTreeMap::from([((0, 0), ((0, 0), 0i64))]));
    while let Some((_, g, c)) = open.pop() {
        if (c.0 - goal.0).abs() <= 1 && (c.1 - goal.1).abs() <= 1 {
            let (mut out, mut c) = (vec![], c);
            while c != (0, 0) { out.push(place(c)); c = came[&c].0 }
            out.reverse();
            return out
        }
        if came.len() > 20_000 { break }
        if came[&c].1 < g { continue }
        for (x, z) in [(1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (1, -1), (-1, 1), (-1, -1)] {
            let (n, cost) = ((c.0 + x, c.1 + z), g + if x * z == 0 { 1000 } else { 1414 });
            if came.get(&n).is_some_and(|o| o.1 <= cost) { continue }
            let p = place(n);
            if site.inside(p[0], p[1], 1.0) { continue }
            came.insert(n, (c, cost));
            open.push((-(cost + left(n)), cost, n));
        }
    }
    vec![]
}
impl Player {
    fn hold(&mut self, k: &'static str) { if !self.held.contains(&k) { self.held.push(k) } }
    /// a press, not oftener than every so many seconds
    fn tap(&mut self, w: &mut World, k: &'static str, every: f64) { if self.t > self.tap_at + every { self.tap_at = self.t; w.input.press(k); w.input.release(k) } }
    fn say(&mut self, w: &mut World, s: &str) { if self.said != s { self.said = s.into(); w.said.push(format!("(player: {s})")) } }

    fn play(&mut self, w: &mut World, dt: f64) {
        self.t += dt;
        let was = std::mem::take(&mut self.held);
        if w.board.end.is_none() { self.think(w) }
        for k in was { if !self.held.contains(&k) { w.input.release(k) } }
        for k in self.held.clone() { w.input.press(k) }
    }
    fn think(&mut self, w: &mut World) {
        let me = w.here();
        let read = |name: &str| w.board.score.split(" | ").find_map(|s| s.strip_prefix(name)?.trim().parse::<f64>().ok());
        let (health, breath) = (read("Health").unwrap_or(140.0), read("Breath").unwrap_or(0.0));
        if health <= 0.0 { return }
        let foe = w.board.marks.iter().filter(|m| m.kind == Kind::Foe).map(|m| m.at).filter(|a| (a[1] - me[1]).abs() < 4.0).min_by(|a, b| flat(*a, me).total_cmp(&flat(*b, me)));
        let Some((mut to, mut what)) = w.board.waypoint.clone() else { return };
        // The light with people standing round it is best had first, while they are few: each one that is lit brings more.
        let lights = || w.board.marks.iter().filter(|m| m.kind == Kind::Prize).map(|m| m.at);
        if !self.looked && self.t > 0.5 { self.looked = true; self.camp = lights().find(|p| w.board.marks.iter().filter(|m| m.kind == Kind::Foe && flat(m.at, *p) < 12.0).count() > 2) }
        if self.camp.is_some_and(|c| !lights().any(|p| flat(p, c) < 1.0)) { self.camp = None }
        if let Some(c) = self.camp { (to, what) = ([c[0], c[2]], "The one they hold".into()) }
        // the light at the waypoint, which says how high it is as well
        let aim = [to[0], me[1], to[1]];
        let prize = w.board.marks.iter().filter(|m| m.kind == Kind::Prize).map(|m| [m.at[0], m.at[1] - 0.9, m.at[2]]).min_by(|a, b| flat(*a, aim).total_cmp(&flat(*b, aim))).filter(|p| flat(*p, aim) < 9.0).unwrap_or(aim);
        let afoot = w.rider.as_ref().is_some_and(|r| r.row.on_foot());
        let by_hand = what.starts_with("The one they hold") || what.starts_with("The Warden");
        if !afoot {
            if by_hand {
                // whoever is there is dealt with from up here first, where only a spell reaches
                let there = w.board.marks.iter().filter(|m| m.kind == Kind::Foe).map(|m| m.at).filter(|a| flat(*a, aim) < 45.0 || flat(*a, me) < 60.0).min_by(|a, b| flat(*a, me).total_cmp(&flat(*b, me)));
                if let Some(f) = there { self.say(w, "a fight from the air"); self.landed = false; self.over(w, f, health, breath) }
                else if what.starts_with("The Warden") { self.fly(w, [aim[0], f64::NAN, aim[2]], 25.0) }
                else if !self.landed && flat(me, aim) > 9.0 { self.say(w, "down here, and out"); self.fly(w, [aim[0], f64::NAN, aim[2]], 6.0) }
                else { self.landed = true; self.land(w) }
                return
            }
            self.landed = false;
            self.say(w, &what.split(',').next().unwrap_or("").to_string());
            self.fly(w, prize, 0.0);
            return
        }
        // near enough to have to; otherwise the helicopter is the better place to be
        let ride = w.left.iter().any(|l| l.id() == "helicopter" && flat(l.stood.at, me) < 60.0);
        if let Some(f) = foe.filter(|f| flat(*f, me) < if ride { 7.0 } else { 14.0 }) { self.say(w, "a fight"); self.fight(w, f, health, breath); return }
        if by_hand && what.starts_with("The one") && self.landed { self.say(w, "on foot to it"); self.walk(w, prize, true); return }
        // the nearest helicopter
        let Some(h) = w.left.iter().filter(|l| l.id() == "helicopter").map(|l| l.stood.at).min_by(|a, b| flat(*a, me).total_cmp(&flat(*b, me))) else { self.say(w, "there is no helicopter"); return };
        self.say(w, "to the helicopter");
        if matches!(w.reach(), Some((Near::Left(i), _)) if w.left[i].id() == "helicopter") { self.tap(w, "KeyG", 0.5) } else { self.walk(w, h, true) }
    }
    /// the mouse: so far to turn the view to a point
    fn look(&self, w: &mut World, at: V) -> f64 {
        let (e, a) = (w.camera.eye, w.camera.at);
        let (d, now) = ([at[0] - e[0], at[1] - e[1], at[2] - e[2]], [a[0] - e[0], a[1] - e[1], a[2] - e[2]]);
        let yaw = |v: V| v[0].atan2(-v[2]);
        let pitch = |v: V| v[1].atan2(v[0].hypot(v[2]));
        let (y, p) = (wrap(yaw(d) - yaw(now)), pitch(d) - pitch(now));
        w.input.drag[0] += y.clamp(-0.2, 0.2) / 0.0032;
        w.input.drag[1] -= p.clamp(-0.1, 0.1) / 0.0032;
        y.hypot(p)
    }
    fn walk(&mut self, w: &mut World, to: V, run: bool) {
        let me = w.here();
        let end = to;
        // round the houses, which anybody can see
        if self.t > self.way_at + 4.0 || flat(self.way_to, to) > 4.0 { (self.way, self.way_to, self.way_at) = (route(w, me, to), to, self.t) }
        while self.way.first().is_some_and(|p| (p[0] - me[0]).hypot(p[1] - me[2]) < 1.6) { self.way.remove(0); }
        let to = self.way.first().map_or(to, |p| [p[0], to[1], p[1]]);
        self.look(w, [to[0], me[1] + 1.2, to[2]]);
        self.hold("KeyW");
        if run && flat(me, end) > 3.0 { self.hold("ShiftLeft") }
        // something is in the way: round it, one side and then the other
        if self.t > self.stuck + 0.6 { if flat(me, self.stuck_at) < 0.8 && self.t > self.side_until { self.side = !self.side; self.side_until = self.t + 1.4 } (self.stuck, self.stuck_at) = (self.t, me) }
        if self.t < self.side_until { self.hold(if self.side { "KeyD" } else { "KeyA" }) }
    }
    fn fight(&mut self, w: &mut World, foe: V, health: f64, breath: f64) {
        let me = w.here();
        let d = flat(foe, me);
        let off = self.look(w, [foe[0], foe[1] + 0.25, foe[2]]);
        if !w.board.score.ends_with("Spark") { self.tap(w, "KeyZ", 0.1) }
        else if breath >= 12.0 && off < 0.09 && d < 45.0 { self.tap(w, "KeyT", 0.36) }
        else if d < 1.9 { if health < 60.0 && (self.t * 0.7).fract() < 0.5 { self.hold("KeyI") } else { self.tap(w, "KeyJ", 0.25) } }
        // out of breath: away from them, backwards, until there is some again
        else if d < 9.0 { self.hold("KeyS") }
    }
    /// Hanging in the air just further off than they see and nearer than a spark goes, throwing at them; with a ward up
    /// while there is little health left.
    fn over(&mut self, w: &mut World, foe: V, health: f64, breath: f64) {
        let me = w.here();
        (self.chased, self.was) = ([0.0; 3], None);
        let d = flat(me, foe);
        // back from whoever comes nearer
        let l = d.max(1.0);
        let post = [foe[0] + (me[0] - foe[0]) / l * 49.0, foe[1] + 16.0, foe[2] + (me[2] - foe[2]) / l * 49.0];
        self.fly(w, post, 0.0);
        let off = self.look(w, [foe[0], foe[1] + 0.25, foe[2]]);
        let hand = w.board.score.rsplit(" | ").next().unwrap_or("").to_string();
        if health < 70.0 && self.t > self.ward_at && breath >= 42.0 {
            if hand == "Ward" { let at = self.tap_at; self.tap(w, "KeyT", 0.15); if self.tap_at != at { self.ward_at = self.t + 9.5 } } else { self.tap(w, "KeyZ", 0.1) }
        } else if hand != "Spark" { self.tap(w, "KeyZ", 0.1) }
        else if off < 0.05 && breath >= 12.0 && d < 57.0 { self.tap(w, "KeyT", 0.36) }
    }
    /// the helicopter to a point, over the houses until it is near; `keep` metres off. No height: some way over the ground
    fn fly(&mut self, w: &mut World, to: V, keep: f64) {
        let Some(r) = &w.rider else { return };
        let (at, v, yaw) = (r.state.at, r.state.vel, r.state.yaw);
        // how the thing itself moves
        if let Some((p, t)) = self.was { if self.t - t > 0.24 { let k = self.t - t; let now = [(to[0] - p[0]) / k, 0.0, (to[2] - p[2]) / k]; self.chased = if now[0].hypot(now[2]) < 20.0 { now } else { [0.0; 3] }; self.was = Some((to, self.t)) } } else { self.was = Some((to, self.t)) }
        let lead = if to[1].is_nan() { [0.0; 3] } else { self.chased };
        let d = [to[0] - at[0], 0.0, to[2] - at[2]];
        let far = (flat(to, at) - keep).max(0.0);
        let under = w.ground(at[0], at[2]).unwrap_or(at[1]);
        // over the houses on the way, and down at the end
        let near = far < 14.0;
        let height = if to[1].is_nan() || !near { (under + 42.0).max(if to[1].is_nan() { 0.0 } else { to[1] + 1.5 }) } else { to[1] + 1.5 };
        let climb = ((height - at[1]) * 0.8).clamp(-8.0, 9.0);
        if v[1] < climb - 0.6 { self.hold("KeyR") } else if v[1] > climb + 0.6 { self.hold("KeyF") }
        // not into the side of anything while it is still low
        let clear = near || at[1] > under + 25.0 || at[1] > height - 6.0;
        let (sy, cy) = yaw.sin_cos();
        let speed = if clear { (far * 0.7).min(38.0) } else { 0.0 };
        let l = d[0].hypot(d[2]).max(1e-6);
        let want = [lead[0] + d[0] / l * speed - v[0], lead[2] + d[2] / l * speed - v[2]];
        let (ahead, right) = (want[0] * sy - want[1] * cy, want[0] * cy + want[1] * sy);
        if ahead > 0.7 { self.hold("KeyW") } else if ahead < -0.7 { self.hold("KeyS") }
        if right > 0.7 { self.hold("ArrowRight") } else if right < -0.7 { self.hold("ArrowLeft") }
        if far > 30.0 { let by = wrap(d[0].atan2(-d[2]) - yaw); if by > 0.12 { self.hold("KeyE") } else if by < -0.12 { self.hold("KeyQ") } }
    }
    fn land(&mut self, w: &mut World) {
        let Some(r) = &w.rider else { return };
        let (s, y) = (r.state, r.state.yaw);
        if s.grounded && s.speed.abs() < 2.0 { self.tap(w, "KeyG", 0.8); return }
        let (ahead, right) = (s.vel[0] * y.sin() - s.vel[2] * y.cos(), s.vel[0] * y.cos() + s.vel[2] * y.sin());
        if ahead > 0.7 { self.hold("KeyS") } else if ahead < -0.7 { self.hold("KeyW") }
        if right > 0.7 { self.hold("ArrowLeft") } else if right < -0.7 { self.hold("ArrowRight") }
        let up = s.at[1] - w.ground(s.at[0], s.at[2]).unwrap_or(s.at[1]);
        if s.vel[1] > -(up * 0.6).clamp(1.5, 8.0) { self.hold("KeyF") }
    }
}
fn main() -> ExitCode {
    piedmont::main(|game| {
        let mut p = Player::default();
        // a picture ahead of everything that reads the keys
        game.registry.add("player.hands", 50, Rate::Poll, move |w, dt| p.play(w, dt)).map(|_| ())
    })
}
