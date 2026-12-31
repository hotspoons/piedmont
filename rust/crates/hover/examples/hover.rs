//! The game with the hovercraft compiled in: `cargo run --profile play -p piedmont-hover --example hover -- <map>`. It
//! takes everything `piedmont` does.
use piedmont_hover::{Craft, Hover};

fn main() -> std::process::ExitCode {
    piedmont::main(|game| {
        let mut hover = Hover::default();
        // what `vehicle.step` was is gone; `instead` would have been handed it, to call when it likes
        game.registry.replace("vehicle.step", move |w, dt| {
            let i = w.controls;
            let Some(c) = &w.car else { return };
            let ((at, q), velocity) = (c.pose(&w.physics), c.velocity(&w.physics));
            let turn = |v| piedmont::engine::car::turn(q, v);
            let high = w.ground(at[0], at[2]).map_or(1e9, |g| at[1] - g);
            let (dv, dw) = hover.step(&Craft { forward: turn([1.0, 0.0, 0.0]), up: turn([0.0, 1.0, 0.0]), velocity, high, throttle: i.throttle, brake: i.brake, steer: i.steer, hand: i.handbrake }, dt);
            let piedmont::engine::World { car: Some(c), physics, .. } = w else { return };
            c.shove(physics, dv, dw);
            c.look(physics);
        })
    })
}
