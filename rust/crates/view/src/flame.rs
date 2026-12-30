//! The flame behind a jet's engines: where a vehicle's file says its nozzles are (`flames`), as long as its burner is hot
//! (`State::hot`). It is a volume (`flame` in shaders/puff.wgsl), so that it is right from the side and from right behind, where
//! whoever flies it is: blue to violet at the nozzle, orange outwards, with knots along it where the gas is pressed together. Without the
//! burner only the inside of the nozzle glows.
use crate::figures::pose;
use piedmont_engine::{car::{turn, V}, modes::{row::Row, State}, rides::Empty, World};
use piedmont_render::{Lamp, Puff};

piedmont_tune::knobs! {
    /// how the flame of every jet engine looks; how long and wide each is, its vehicle's file says
    pub struct Burner "burner", "Afterburner" in "burner" {
        length: "Length", "x", [0.2, 3.0, 0.05], 1.0, "How long the flame is at full burner, relative to what the aircraft's file says.";
        width: "Width", "x", [0.3, 3.0, 0.05], 1.0, "How wide the flame is where it leaves the nozzle.";
        bright: "Brightness", "x", [0.0, 4.0, 0.05], 1.0, "How brightly the flame burns.";
        cover: "Density", "x", [0.1, 4.0, 0.05], 1.0, "How much of what is behind the flame it hides.";
        knots: "Bright knots", "x", [0.0, 4.0, 0.05], 1.0, "How strongly the bright spots along the flame stand out.";
        blue: "Blue at the nozzle", "", [0.0, 1.0, 0.05], 0.8, "How blue the flame begins. 0 is orange all along.";
        flicker: "Flicker", "x", [0.0, 3.0, 0.05], 1.0, "How restless the flame is.";
        glow: "Glow in the nozzle", "x", [0.0, 6.0, 0.1], 1.0, "How brightly the inside of the nozzle glows, with or without the burner.";
        light: "Light on surroundings", "x", [0.0, 6.0, 0.1], 1.0, "How much the flame lights the aircraft and what is near it.";
    }
}

/// `State::hot` with the lever all the way up and the burner out, and with it lit
const DRY: f64 = 0.34;
const LIT: f64 = 1.7;

/// one engine: where it ends, which way it blows, how wide it is and how long its flame may get, how hot it is, and which one it is
struct Fire { at: V, back: V, wide: f64, long: f64, hot: f64, which: f64 }
impl Fire { /** how far the burner is on, 0 to 1 */ fn on(&self) -> f64 { ((self.hot - DRY) / (LIT - DRY)).clamp(0.0, 1.0) } }
/// of every aircraft its engines
fn all(w: &World) -> Vec<Vec<Fire>> {
    let of = |row: &Row, s: &State, hot: f64| -> Option<Vec<Fire>> {
        let (f, (p, q)) = (row.flames.as_ref()?, pose(row, s));
        let back = turn(q, [-1.0, 0.0, 0.0]);
        Some(f.at.iter().enumerate().map(|(i, n)| { let o = turn(q, *n); Fire { at: [0, 1, 2].map(|i| p[i] + o[i]), back, wide: f.wide, long: f.long, hot, which: i as f64 * 0.37 } }).collect())
    };
    let mut out: Vec<_> = w.rider.iter().filter_map(|r| { let s = r.seen(w.alpha); of(&r.row, &s, s.hot) }).collect();
    // (one that nobody is in glows and no more)
    for l in &w.left { if let Empty::Mode(m) = &l.what { out.extend(of(&m.0, &m.1, 0.12)) } }
    out
}
pub fn puffs(w: &World, k: &Burner) -> Vec<Puff> {
    let mut out = vec![];
    for f in all(w).iter().flatten() {
        // `Puff` as `flame` reads it: `axis` is the whole of it and its last number says what it is, `colour` is how strong its knots are, how blue it begins and how bright it is, `own` how restless
        let mut put = |long: f64, wide: f64, look: [f64; 3], cover: f64, restless: f64| out.push(Puff { at: f.at.map(|v| v as f32), size: wide as f32, axis: [f.back[0] * long, f.back[1] * long, f.back[2] * long, 1.0].map(|v| v as f32), colour: look.map(|v| v as f32), alpha: cover as f32, own: restless as f32, seed: ((w.time + f.which) % 64.0) as f32, more: [0.0; 2] });
        put(f.wide * 0.4, f.wide * 0.8, [0.0, 0.0, k.glow * 0.9 * f.hot.min(1.2)], 1.0, 0.0);
        let on = f.on();
        if on > 0.02 {
            let (t, much) = (w.time * 60.0 + f.which * 9.0, 0.03 * k.flicker);
            put(f.long * k.length * on * (1.0 + much * ((t * 0.83).sin() + (t * 0.31).sin())), f.wide * k.width * (0.6 + 0.4 * on), [k.knots, k.blue, k.bright * 5.0 * on.sqrt()], 0.55 * k.cover, k.flicker);
        }
    }
    out
}
/// what the burner throws on the ground and the houses round it at night, and on the aircraft itself: one light for each, for its engines are side by side
pub fn lamps(w: &World, k: &Burner) -> Vec<Lamp> {
    all(w).iter().filter(|f| f.first().is_some_and(|f| f.on() > 0.05)).map(|f| {
        let (n, one, on) = (f.len() as f64, &f[0], f[0].on());
        let at = [0, 1, 2].map(|i| (f.iter().map(|f| f.at[i]).sum::<f64>() / n + one.back[i] * one.long * 0.35 * on) as f32);
        Lamp { at, range: (12.0 + 26.0 * on) as f32, dir: [0.0, -1.0, 0.0], inner: -2.0, colour: [26.0, 12.0, 5.0].map(|c| (c * k.light * on) as f32), outer: -3.0, glass: [0.0; 3], wide: 0.0 }
    }).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use piedmont_engine::{modes::place::From, Game};
    /// how long the longest flame is, how bright the nozzle glows, and how much light is thrown
    fn seen(g: &Game) -> (f32, f32, f32) {
        let (all, k) = (puffs(&g.world, &Burner::default()), Burner::default());
        let long = |p: &Puff| p.axis[..3].iter().map(|v| v * v).sum::<f32>().sqrt();
        (all.iter().filter(|p| p.alpha < 1.0).map(long).fold(0.0, f32::max), all.iter().filter(|p| p.alpha == 1.0).map(|p| p.colour[2]).fold(0.0, f32::max), lamps(&g.world, &k).iter().map(|l| l.colour[0]).sum())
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
        g.world.input.press("ShiftLeft"); run(&mut g, 0.15);
        let begins = seen(&g);
        run(&mut g, 2.0);
        let lit = seen(&g);
        println!("{idle:?} {dry:?} {begins:?} {lit:?}");
        // without the burner a glow in the nozzle and no more, and more of it the more it pushes
        assert!(idle.0 == 0.0 && dry.0 == 0.0 && idle.1 > 0.0 && dry.1 > idle.1 * 1.5 && dry.2 == 0.0, "{idle:?} {dry:?}");
        assert!(begins.0 > 0.0 && begins.0 < lit.0 * 0.95 && lit.0 > 5.0 && lit.1 > dry.1 * 2.0 && lit.2 > 10.0, "{begins:?} {lit:?}");
        g.world.input.release("ShiftLeft"); run(&mut g, 3.0);
        assert!(seen(&g).0 == 0.0);
        let mut g = start("plane");
        g.world.input.press("KeyW"); g.world.input.press("ShiftLeft"); run(&mut g, 2.0);
        assert!(puffs(&g.world, &Burner::default()).is_empty() && lamps(&g.world, &Burner::default()).is_empty());
    }
}
