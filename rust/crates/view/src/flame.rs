//! The flame behind a jet's engines (`jet` in game/modes/figures.ts): a cone out of each, longer and wider the hotter it is
//! (`State::hot`), and a white-blue one inside it while the burner is lit. The figures' file has only what is solid. Each
//! cone is a row of soft dots: whoever flies it looks along it, where a ribbon would be a line.
use crate::figures::pose;
use piedmont_engine::{car::{turn, V}, modes::{row::Row, State}, rides::Empty, World};
use piedmont_render::{Lamp, Puff};

/// where a figure's engines end, in its own frame, x ahead
fn nozzles(figure: &str) -> &'static [V] { match figure { "jet" => &[[-7.2, 2.05, -0.6], [-7.2, 2.05, 0.6]], _ => &[] } }
/// m at a heat of 1: how long a cone is, and how wide where it begins
const OUTER: [f64; 2] = [3.2, 0.3];
const CORE: [f64; 2] = [2.1, 0.2];
/// the core is there from this heat on, which only the burner reaches
const BURNS: f64 = 0.6;
/// `0xffa24a` and `0xbcd6ff` as light
const ORANGE: V = [1.0, 0.361, 0.069];
const WHITE: V = [0.503, 0.672, 1.0];

/// one engine: where it ends, which way it blows, and how hot it is
struct Fire { at: V, back: V, hot: f64 }
fn of(row: &Row, s: &State, hot: f64) -> impl Iterator<Item = Fire> {
    let (p, q) = pose(row, s);
    let back = turn(q, [-1.0, 0.0, 0.0]);
    nozzles(row.figure.as_deref().unwrap_or("")).iter().map(move |n| { let o = turn(q, *n); Fire { at: [0, 1, 2].map(|i| p[i] + o[i]), back, hot } })
}
fn all(w: &World) -> Vec<Fire> {
    let mut out: Vec<Fire> = w.rider.iter().flat_map(|r| { let s = r.seen(w.alpha); of(&r.row, &s, s.hot) }).collect();
    // (one that nobody is in glows and no more)
    for l in &w.left { if let Empty::Mode(m) = &l.what { out.extend(of(&m.0, &m.1, 0.12)) } }
    out
}
fn cone(out: &mut Vec<Puff>, f: &Fire, [long, wide]: [f64; 2], colour: V, much: f64, alpha: f64, time: f64) {
    let (long, wide) = (long * f.hot * (0.9 + 0.1 * (time * 60.0).sin()), wide * (0.5 + 0.5 * f.hot.min(1.0)));
    // (near enough to each other to be one)
    let n = (long / (wide * 0.45)).ceil().clamp(3.0, 24.0);
    for i in 0..n as u32 {
        let k = (f64::from(i) + 0.5) / n;
        out.push(Puff { at: [0, 1, 2].map(|i| (f.at[i] + f.back[i] * long * k) as f32), size: (wide * (1.0 - k) * 1.35 + 0.05) as f32, colour: colour.map(|c| (c * much * (1.0 - 0.55 * k)) as f32), alpha: (alpha * (1.0 - 0.5 * k)) as f32, axis: [0.0; 4], own: 1.0, seed: (f64::from(i) * 0.37 + time * 1.7).fract() as f32, more: [0.0; 2] })
    }
}
pub fn puffs(w: &World) -> Vec<Puff> {
    let mut out = vec![];
    for f in all(w) {
        cone(&mut out, &f, OUTER, ORANGE, 26.0, 0.7, w.time);
        if f.hot > BURNS { cone(&mut out, &f, CORE, WHITE, 60.0, 0.9, w.time) }
    }
    out
}
/// what the burner throws on the ground and the houses round it at night: one light for each aircraft, for its engines are side by side
pub fn lamps(w: &World) -> Vec<Lamp> {
    let fires = all(w);
    fires.chunks(2).filter(|f| f[0].hot > 0.2).map(|f| {
        let (n, k) = (f.len() as f64, 0.16 * f[0].hot * f[0].hot);
        let at = [0, 1, 2].map(|i| (f.iter().map(|f| f.at[i]).sum::<f64>() / n + f[0].back[i] * 1.6 * f[0].hot) as f32);
        Lamp { at, range: (12.0 + 18.0 * f[0].hot) as f32, dir: [0.0, -1.0, 0.0], inner: -2.0, colour: [1500.0, 640.0, 160.0].map(|c| (c * k) as f32), outer: -3.0, glass: [0.0; 3], wide: 0.0 }
    }).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use piedmont_engine::{modes::place::From, Game};
    /// how far behind the engines it reaches, how many dots of the core there are, and how much light it throws
    fn seen(g: &Game) -> (f64, usize, f32) {
        let (w, f) = (&g.world, all(&g.world));
        let long = puffs(w).iter().map(|p| (0..3).map(|i| (f64::from(p.at[i]) - f[0].at[i]) * f[0].back[i]).sum::<f64>()).fold(0.0, f64::max);
        (long, puffs(w).iter().filter(|p| p.colour[2] > p.colour[0]).count(), lamps(w).iter().map(|l| l.colour[0]).sum())
    }
    #[test]
    fn a_jet_burns_as_hard_as_it_pushes_and_a_plane_does_not() {
        let start = |id: &str| { let mut g = Game::bare(); g.world.set_mode(id, Some(From { at: [0.0, 900.0, 0.0], yaw: 0.0, vel: [120.0, 0.0, 0.0], exact: true })).unwrap(); g };
        let run = |g: &mut Game, s: f64| for _ in 0..(s * 60.0) as u32 { g.frame(1.0 / 60.0); };
        let mut g = start("jet");
        g.world.input.press("KeyS"); run(&mut g, 3.0);
        let idle = seen(&g);
        g.world.input.release("KeyS"); g.world.input.press("KeyW"); run(&mut g, 3.0);
        let dry = seen(&g);
        g.world.input.press("ShiftLeft"); run(&mut g, 2.0);
        let lit = seen(&g);
        println!("{idle:?} {dry:?} {lit:?}");
        assert!(idle.0 > 0.1 && dry.0 > idle.0 * 1.8 && lit.0 > dry.0 * 3.0 && lit.0 > 4.0, "{idle:?} {dry:?} {lit:?}");
        assert!(idle.1 == 0 && dry.1 == 0 && lit.1 > 5 && lit.2 > dry.2 * 5.0, "{idle:?} {dry:?} {lit:?}");
        g.world.input.release("ShiftLeft"); run(&mut g, 3.0);
        assert!(seen(&g).1 == 0 && seen(&g).0 < dry.0 * 1.3);
        let mut g = start("plane");
        g.world.input.press("KeyW"); g.world.input.press("ShiftLeft"); run(&mut g, 2.0);
        assert!(puffs(&g.world).is_empty() && lamps(&g.world).is_empty());
    }
}
