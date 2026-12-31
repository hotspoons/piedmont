# Changing the engine from outside

There are three ways. All hang on the same **subsystems**: the parts of a step, each with a name. Code comes before one, after it, or instead of it.

| | WebAssembly module | Rust, compiled in | TypeScript game |
|---|---|---|---|
| For | other people's changes | your own game | rules, goals, vehicles as data |
| Loaded by | `--module file.wasm[:order]`, as many as you like | your own `main` | `--program file.ts` |
| Can reach | the numbers it is handed | everything | the web engine's `api` |
| If it fails | it has not happened, and the engine does the work; after three times it is not asked again | the game stops | the game's program stops, and driving goes on |

`crates/hover` replaces the car's springs, tyres and engine with a hovercraft's, the first two ways. The rules are one function, `Hover::step`. Both ways drive to the same millimetre.

## A module

```toml
[lib]
crate-type = ["cdylib"]
[dependencies]
piedmont-guest = { path = "../guest" }
```

```rust
use piedmont_guest::{export, Batch, Module, Phase};

/// lets go of the throttle over 15 m/s
#[derive(Default)]
struct Governor;
impl Module for Governor {
    fn wants(&self, subsystem: u32, phase: Phase) -> bool { subsystem == 2 && phase == Phase::Pre }
    fn hook(&mut self, _: u32, _: Phase, mut b: Batch) -> bool {
        if b.get(10, 0).hypot(b.get(12, 0)) < 15.0 { return false }   // 10 and 12: vx, vz
        b.set(14, 0, 0.0);                                            // 14: throttle
        true
    }
}
export!(Governor);
```

```sh
cargo build --release --target wasm32-unknown-unknown
piedmont <map> --module governor.wasm --module hover.wasm:1
```

`crates/guest/examples/governor.rs` is this one with a camera hook as well. `tools/build-wasm.sh` builds it and the hovercraft into `rust/dist`.

- **Phases.** `Pre` may change what goes in. `Replace` does the work itself. `Post` may change what came out. `false` means nothing was done.
- **Several at once.** The number after the colon is the order, 0 if there is none. `Pre` goes from low to high and `Post` from high to low, so the lowest is the outermost. One module alone replaces: the highest that wants to. If it fails, the next one does, and then the engine.
- **What comes back.** Only the columns marked for that phase below, and only if every number in them is finite.
- **What a module has.** Its own memory, up to 64 MB, and what it keeps there between calls. No clock, files, network or chance. A call may run about ten million instructions.
- **Versions.** The module says which version of the hooks it speaks, and any other is refused as it is loaded. The number goes up when a column changes its meaning. New columns go at the end and do not count, so look at `b.width()` before you read a late one.
- **Other languages.** A module exports `memory`, `pm_abi() -> i32`, `pm_wants(subsystem, phase) -> i32`, `pm_buffer(doubles) -> address` and `pm_hook(subsystem, phase) -> i32`. Phases are 0, 1 and 2. The buffer is eight doubles (version, subsystem, phase, count, columns, seconds of the step, seconds since the start, 0) and then the columns, one after the other.

## Rust, compiled in

A game with Rust of its own is a program of its own, which takes every option `piedmont` does. This is `crates/hover/examples/hover.rs` in short:

```rust
fn main() -> std::process::ExitCode {
    piedmont::main(|game| {
        game.registry.replace("vehicle.step", |world, dt| { /* move world.car */ })?;
        game.registry.instead("camera.place", "me", 0, |world, dt, inner| inner(world, dt))?;   // or call it twice, or not
        game.registry.after("physics.step", "me", 0, |world, dt| {})?;
        game.registry.add("my.weather", 250, piedmont::engine::registry::Rate::Step, |world, dt| {}).map(|_| ())
    })
}
```

A game keeps what is its own in the world: `world.put(MyThing)`, `world.get_mut::<MyThing>()`. Modules still work round a subsystem that was replaced this way.
The order, from the outside in: Rust `before`, modules' `Pre`, Rust `instead`, a module's `Replace` or else the subsystem, modules' `Post`, Rust `after`.
A wrong name answers with the names there are: `input.read`, `vehicle.step`, `traffic.step`, `physics.step`, `camera.place`, `site.stream` and `site.solid`. Each run without a window ends with a table of them, who hangs on each, and the time they took.

This interface has no version. It changes with the engine, and the compiler says where.

## A TypeScript game

The file is the one the web engine runs, with [the same API](../docs/guide/programs.md). `api.vehicles.define` with its `before` and `after` hooks is the way to change a car from a game. What the native engine lacks is in [the README](README.md#what-is-not-there).

## The subsystems a module can hook

Whoever walks, rides, flies or floats is moved by `rider.step`, and a WebAssembly module cannot see that yet. Rust compiled in can replace it or come between, as any subsystem.

Written by `cargo run -p piedmont-host --bin bindings -- --hooks`. The car, the physics and the camera have one row. Their axes are the scene's: x east, y up, z south.

Version 1 of the hooks.

**1 `traffic.decide`**

| Column | | What it is | May be changed |
|---|---|---|---|
| 0 | `id` | the car |  |
| 1 | `x` | metres east |  |
| 2 | `y` | metres north |  |
| 3 | `yaw` | radians from east, anticlockwise |  |
| 4 | `v` | m/s |  |
| 5 | `pace` | how fast it goes for what is allowed, 1 for the driver's own habit | PRE |
| 6 | `a` | the hardest it pulls away, m/s² |  |
| 7 | `limit` | what is allowed here, m/s |  |
| 8 | `gap` | metres to whoever is ahead, 1e9 for nobody (REPLACE: now; else as of the last step) |  |
| 9 | `lead` | how fast they go, m/s |  |
| 10 | `line` | metres to its stop line, 1e9 for none (REPLACE only) |  |
| 11 | `light` | the light there: 0 green, 1 amber, 2 red (REPLACE only) |  |
| 12 | `acc` | what it does about it all, m/s² | REPLACE, POST |

**2 `vehicle.step`**

| Column | | What it is | May be changed |
|---|---|---|---|
| 0 | `id` | the car |  |
| 1 | `x` | metres east |  |
| 2 | `y` | metres up |  |
| 3 | `z` | metres south |  |
| 4 | `fx` | the way its nose points |  |
| 5 | `fy` |  |  |
| 6 | `fz` |  |  |
| 7 | `ux` | the way its roof points |  |
| 8 | `uy` |  |  |
| 9 | `uz` |  |  |
| 10 | `vx` | how fast it goes, m/s |  |
| 11 | `vy` |  |  |
| 12 | `vz` |  |  |
| 13 | `grounded` | how many of its wheels stand on something |  |
| 14 | `throttle` | 0 to 1 | PRE |
| 15 | `brake` | 0 to 1, and back once it stands | PRE |
| 16 | `steer` | -1 left to 1 right | PRE |
| 17 | `hand` | the handbrake, 0 or 1 | PRE |
| 18 | `dvx` | what it is given on top of its speed, m/s (REPLACE: instead of what springs, tyres and engine do) | REPLACE, POST |
| 19 | `dvy` |  | REPLACE, POST |
| 20 | `dvz` |  | REPLACE, POST |
| 21 | `dwx` | and of its turning, rad/s | REPLACE, POST |
| 22 | `dwy` |  | REPLACE, POST |
| 23 | `dwz` |  | REPLACE, POST |
| 24 | `high` | metres from the ground to the car's middle, 1e9 where there is no ground |  |

**3 `physics.step`**

| Column | | What it is | May be changed |
|---|---|---|---|
| 0 | `gx` | gravity, m/s² | PRE |
| 1 | `gy` |  | PRE |
| 2 | `gz` |  | PRE |

**4 `camera.place`**

| Column | | What it is | May be changed |
|---|---|---|---|
| 0 | `x` | the car |  |
| 1 | `y` |  |  |
| 2 | `z` |  |  |
| 3 | `fx` | the way its nose points |  |
| 4 | `fy` |  |  |
| 5 | `fz` |  |  |
| 6 | `speed` | m/s |  |
| 7 | `ex` | where the camera is | REPLACE, POST |
| 8 | `ey` |  | REPLACE, POST |
| 9 | `ez` |  | REPLACE, POST |
| 10 | `ax` | what it looks at | REPLACE, POST |
| 11 | `ay` |  | REPLACE, POST |
| 12 | `az` |  | REPLACE, POST |
| 13 | `fov` | from the top of the picture to the bottom, degrees | REPLACE, POST |
