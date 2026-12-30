# Handoff: upscaling, cockpits, split screen, race markers

Base: `look/rust` @ `b382c4df`. Paths are under `rust/crates/` unless noted.
Everything here is planned, not built. Check the code before relying on a line.

## Rules for all of it

- Follow `docs/dev/rust-plan.md` and `docs/dev/makers.md`. Update `rust-parity.md`
  in the same commit as the fact.
- With one player and upscaling off, picture and simulation stay as they are. The
  existing bit-for-bit tests must still pass.
- No vendor binaries or SDKs in the repo. NVIDIA code only in builds made with
  `--features dlss`. The default build needs no vendor SDK or Microsoft tools.
- Everything new can be turned off.
- Report CPU ms, GPU ms and card memory before and after each phase, on the M4 Pro
  and the RTX 3070.

## Order

| Phase | What | Depends on |
|---|---|---|
| 0 | Per-view renderer state | nothing |
| 1 | Race markers | nothing; can run beside 0 |
| 2 | Cockpits and instruments | nothing; can run beside 0 |
| 3 | Temporal inputs and our own upscaler | 0 |
| 4 | Split screen | 0 |
| 5 | FSR, MetalFX, DLSS | 3 |

Phase 0 matters most: upscaler history and split screen both need it.

---

## Phase 0: per-view renderer state

`render/src/scene.rs` mixes shared world data with state for one camera. Split it
into `Scene` (shared) and `View` (one per camera).

**Shared:** pieces, far lands, tree and shape meshes, pipelines, photographs.

**Per view:**
- `post::Target`
- cloud history: `Clouding.last`, `kept`, `spare`, `frame`
- shadow boxes: `Shade.boxes`, `now` and the map (32 MB per view)
- `Round` (what water mirrors), and `Bands` where it follows the eye
- `Meadow.fields`; visible lists in `Things`, `Grove`, `Lights`, `Puffs`
- exposure and other adaptation in `view/src/light` that depends on the eye
- the ray tracer's history and `before`

`Scene::draw` submits once per call, so views can be drawn one after another with the
shared `Kit.frame` buffer. Keep one submit per view.

`draw` assumes it owns the whole surface: `post::whole` clears it. Add
`Pane { origin, size }`. Render each view at its own size, then lay it down with
viewport and scissor, clearing once. Check every shader that uses
`@builtin(position)` with `frame.size`; an offset pane breaks that.

**Done when:** one view matches the old `--shot` images, and two views of different
places show no ghosting or shared shadows.

---

## Phase 1: race markers

### Now
- `view/src/veil.rs` makes flat translucent triangles: ground ring, hoop, a plain
  banner per gate, chequers at start and finish.
- Gate posts are grey boxes; `board.pins` is a post with spinning cubes. Both are in
  `blocks`, `view/src/figures/mod.rs`.
- The HUD arrow is one of eight font glyphs (`arrow` in `hud.rs`).
- A gate does not show which way to drive through it. Only the next one differs.
- The beacon over your car was never ported.

### Build
1. **Gate kit.** Truss posts with weighted feet, fabric banner with a slight sway,
   larger start/finish arch with a light board. Draw as `Thing` instances, lit and
   shadowed like the world, with emissive trim.
2. **Clear states.** Next: bright, with chevrons moving in the driving direction. One
   after: dim. Passed: fades out. Missed: brief red cross. Use shape as well as colour.
3. **Road guidance.** Chevron decals before a gate, and chevron boards on sharp bends,
   placed by rule from road curvature. Keep them off junctions, drives and pavements.
4. **Race entry.** Replace ring and hoop with a soft light column, a ground emblem,
   and a card with name, type, length and best time.
5. **Direction arrow.** A smooth 3D arrow that follows the road route when there is one
   (`Guide`, `engine/src/route.rs`), else points straight. Add an edge-of-screen marker
   for a target out of view.
6. **Feedback.** Pulse and sound at each gate, split time, countdown lights.
7. **Pins and beacon.** Redo `board.pins` in the same style; add the beacon.

`race::Gate` is a 2D line. Add optional height, radius and pitch for air races.
Existing `courses.json` files must read as before.

Make each marker a form maker, so games can replace it. Cache geometry and ground
heights; do not rebuild them every picture. Original designs, no real brands.

**Done when:** the next gate and its direction read at 200 m by day, night, rain and
snow, and `app/tests/races.rs` covers each state.

---

## Phase 2: cockpits and instruments

### Now
- Cars have a simple interior of blocks: `cabin`, `view/src/figures/mod.rs`.
- Aircraft first person hides the aircraft and draws nothing in its place.
- Eye points are in `apps/game/src/game/vehicles/library/{helicopter,jet,plane}.json`.
- C already cycles behind, locked, first person (`engine/src/rides.rs`).

### Setting
`Cockpit: Full | Instruments only | Off`. `Off` is today's view. Allow an override per
vehicle type.

### Vehicle format
Add an optional `cockpit` group to `schema.json`: interior model, eye, combiner glass
outline, and instruments (`kind`, `at`, `size`, `range`). Regenerate `def.ts`. Without
the group a vehicle behaves as now.

### One source of flight data
New `engine/src/panel.rs`, computed once per step for each player:
- from `modes::State`: `speed`, `vel`, `at`, `yaw`, `pitch`, `roll`, `path`, `slide`,
  `lever`, `stalled`
- height above ground from `Site::level`
- g-load from change in velocity, smoothed; angle of attack from pitch and `path`
- rpm from the same source as the engine sound

Do not present a reading the simulation lacks as real. Fuel and oil dials are
decoration, and the vehicle file says so.

### Interiors
- **Jet:** canopy bow, coaming, stick, throttle, side consoles, two dark screens, glass
  HUD.
- **Helicopter:** wide glazing, centre pedestal, cyclic, collective, pedals, glass HUD.
- **Prop plane:** painted metal panel, wooden trim, yoke, throttle knob, round dials.

Controls move with the player's input. Reuse the car's rule that the interior casts no
shadow outside (`tint[3] == 0`).

### Glass HUD (jet, helicopter)
- Focused at infinity: one degree of pitch ladder is one degree of view, wherever the
  eye is.
- Jet: horizon and ladder, flight path marker, heading tape, speed and height tapes, g,
  angle of attack, throttle, stall warning, gun cross, waypoint.
- Helicopter: horizon, heading, speed, height above ground, climb rate, power, hover
  drift vector, waypoint.
- Draw it after upscaling and film, clipped to the projected glass and hidden by the
  cockpit frame. Brightness stays constant whatever the exposure.
- Hide duplicate numbers in the normal HUD while it is on.

### Vintage dials (prop plane)
Airspeed, artificial horizon, two-hand altimeter, turn and slip, heading, climb rate,
rpm. Needles are geometry with damping. Faces are drawn in code: aged ivory markings,
glass glare, warm night lighting. Derive the stall mark from `stallMs`.

### Trap: shaking
World positions reach the shader as f32 map metres, and `clip` puts a large f32
translation in the matrix. Far from the origin, a cockpit and thin needles will jitter.
Subtract the eye on the CPU in f64 and draw the interior with a camera-relative matrix.

**Done when:** needles match `panel.rs` in tests, the HUD horizon lies on the real
horizon at any roll, and nothing shakes 30 km from the origin.

---

## Phase 3: temporal inputs and our own upscaler

`Upscaler` is a trait in `crates/render`, held as `Option<Box<dyn Upscaler>>` the way
`Scene::tracer` holds a `Tracer`. One instance per `View`. In: colour, depth, motion,
reactive mask, exposure, jitter, reset. Out: the picture at full size.

### Now
- 4x MSAA is a compile-time constant (`SAMPLES`), also baked into the depth bindings of
  `contact.wgsl` and `around.wgsl`.
- Depth is `Depth32Float`, reversed, infinite far, near 0.2 m. Tell each backend.
- The usual renderer has no motion vectors.

### Build
1. **1-sample variant** of all affected pipelines. Keep 4x MSAA for upscaling off.
2. **Jitter** in `clip`, per view. Culling and the HUD use the unjittered matrix.
3. **Motion vectors.** Static world: from depth and the last camera, computed
   camera-relative. Moving things: `Thing` has no identity or previous matrix, so add
   both. Cover wheels, rotors, limbs, needles and cockpits.
4. **Reactive mask** for rain, smoke, water, veils, wires, leaves and grass.
5. **Order:** scene, water, contact shade, upscale, tone measure, bloom, film. Map, HUD
   and words are drawn at full size afterwards.
6. **Detail:** choose tree and grass detail by output height, not render height. Add
   negative mip bias.
7. **Reset** history on jump, camera change, vehicle change, map change and resize.
8. **Built-in temporal upscaler** in WGSL. It runs everywhere, including the browser,
   and is the fallback for every vendor option.

Menu: `Upscaling: Off | Built-in | DLSS | FSR | MetalFX`, listing what can run and
saying why the rest cannot. `Quality: Native AA | Quality | Balanced | Performance`.

**Ray tracing** has its own jitter, history, `scale` and upscale. Disable the upscaler
while rays are on; integrate them later as a separate step. Never accumulate twice.

Out of scope: frame generation, DLSS Ray Reconstruction.

**Done when:** no ghosts behind cars, needles or rotors; wires and leaves are steady;
GPU time is reported at each quality level.

---

## Phase 4: split screen, 2 to 4 players

One process, one world, one simulation.

### Now
`World` holds one player directly: `input`, `controls`, `hands`, `car`, `car_def`,
`was`, `now`, `rider`, `fly`, `flying`, `seated`, `lamps`, `lamps_of`, `views`,
`last_foot`, `before_walk`, `camera`, `net`, plus parts of `board`, `rules`, `told` and
`said`.

### Steps
1. **Extract `Player`** with one player only and no change in behaviour. Land this
   alone; it touches many files.
2. **`players: Vec<Player>`** with an active player, so existing systems and TypeScript
   games keep working. Old API calls mean player 1. Add `api.players` for games that
   opt in.
3. **Sort the systems in `engine/src/lib.rs`:**
   - per player: input, vehicle, rider, camera, `net.catch`, triggers, races
   - once: `physics.step`, traffic, weather, people, world streaming
4. **Remove single-centre assumptions:**
   - `Site::stream`, `settle`, `Terrain::update`, `solid`, doors: distance is to the
     nearest player
   - `Roads::gather`, `step`, `solid`: take all players; share the traffic count
   - parked cars and people: spawn and remove by nearest player
   - done: weather (`Weather::tick_for`, `see`; `World::others` says where the others look
     from) and the map's search (`Squares::name`)
5. **Pads.** `app/src/pad.rs` reads only the first pad it finds. Return all, with stable
   ids. Give each player an `Input`.
6. **Join and leave.** Start on a free pad joins. Keyboard and mouse can be a player. An
   unplugged pad pauses the game and asks for it back.
7. **Layout.** Two: side by side on wide screens, else top and bottom. Three: columns on
   ultrawide, else 2x2 with a shared map. Four: 2x2.
8. **HUD.** Text scales with its pane. `hud::Mind`, news, prompts, map state and route
   belong to a player. The pause menu covers all and pauses all.
9. **Drawing.** First person hides only your own body. `World::first()` is global today;
   it must depend on who is looking.
10. **Races.** Shared course and countdown, one `Run` each, positions and results.
    Marker state is drawn per viewer.
11. **Sound.** One output: world sounds use the nearest player. The mixer simulates one
    engine, so other players' engines use clips at first.

### Budgets
Players may roam apart freely. One memory budget covers all: near ground for everyone
comes first, then far detail shrinks. With several panes, reduce shadow updates, grass,
tree and cloud detail by pane size. Rays are off in split screen at first.

Online play is separate. Do not design for it here beyond keeping `Player` clean.

**Done when:** two players can drive, fly and get out independently, crash into each
other and race; four can be 10 km apart without a hole in the ground; one-player results
are unchanged. Test with real pads.

---

## Phase 5: FSR, MetalFX, DLSS

Do not use Streamline or a downloader. Build in this order: FSR, MetalFX, DLSS.

| | Default build | `--features dlss` |
|---|---|---|
| Upscalers | built-in, FSR, MetalFX | the same and DLSS |
| Vendor SDK needed | none | DLSS SDK, Vulkan SDK, clang |
| Windows target | `x86_64-pc-windows-gnullvm`, as now | `x86_64-pc-windows-msvc` |
| Licence of the download | Apache-2.0, with AMD's notice on Windows | our binary terms, NVIDIA's and AMD's notices |
| Use | Mac, browser, development, forks, a clean Windows build | **the Windows release** |

### FSR: new `crates/fsr`, Windows only
- Hand-written `#[repr(C)]` bindings for the upscaling parts of `ffx_api.h`,
  `ffx_api_vk.h` and `ffx_upscale.h` (FSR SDK v2.4.0). No bindgen, no `.lib`. Test
  struct sizes and offsets against the headers.
- Load `amd_fidelityfx_loader_vk.dll` at runtime, with `amd_fidelityfx_upscaler_vk.dll`
  beside it. Functions: `ffxCreateContext`, `ffxDestroyContext`, `ffxConfigure`,
  `ffxQuery`, `ffxDispatch`.
- Vulkan first. DX12 only if somebody needs it.
- Its API picks FSR 4.1.2 where supported and 3.1.6 elsewhere.
- Reach raw handles through wgpu's `as_hal`. Check the Vulkan features it needs and
  request them in `Gpu::open_with`.
- Record into a command encoder of its own. Declare texture states with
  `transition_resources`, and leave them as wgpu expects.
- **Spike:** one picture upscaled on the 3070, with Vulkan validation on.

### MetalFX
- Part of macOS: nothing to download or ship. Use the temporal scaler through
  `objc2-metal-fx`. It needs `objc2` 0.6.1 or later; `crates/app` has 0.5.2.

### DLSS: new `crates/dlss`
- Implements `Upscaler` with `dlss_wgpu` 7, which is for wgpu 31. `crates/app` depends
  on it only through the Cargo feature `dlss`, off by default.
- Keep it out of the workspace's `default-members`, so ordinary builds and tests never
  compile it.
- Use `register_instance_extensions` and `register_device_extensions`, so window setup
  and ray tracing features stay ours.
- One `DlssSuperResolution` per view. Submit its command buffer straight after the
  encoder it was recorded with, in the same submit. The crate requires this.
- Vulkan only. Linux x86_64 can use the same feature later.
- Why MSVC: `dlss_wgpu` links `nvsdk_ngx_*.lib`, a library for Microsoft's compiler.
- **Spike:** the MSVC build starts, and DLSS upscales one picture on the 3070. If MSVC
  turns out to be trouble, ship the default build with FSR.

### Packaging
- Add `--with-dlss` to `rust/tools/windows/app.py`. It is Linux and MinGW based today:
  let it package a program built elsewhere, or run it on a Windows runner.
- With it, put `nvngx_dlss.dll` (the `rel` one, 59 MB, tag `v310.9.16`) beside the
  program, with NVIDIA's licence and the notices from section 9.5 of the DLSS Programming
  Guide.
- Put AMD's two DLLs and AMD's notice in both Windows packages.
- CI fetches every vendor file at a pinned version and hash.
- Never use the `debug_overlay` feature in a release.

### Licence
- Source stays Apache-2.0.
- Add `LICENSE-BINARY-WINDOWS.txt` for the DLSS build: our terms, at least as protective
  of NVIDIA's SDK as its own licence requires, and a statement that the Apache-2.0 source
  builds without DLSS. The installer shows it.
- `CREDITS.md`, `NOTICE` and the credits screen name both SDKs, with NVIDIA's marks as
  its supplement asks.
- **Owner before release:** have the terms checked, and notify NVIDIA if the release is
  commercial.

### Tests
- The default build passes on a machine with no vendor SDK. Its packaging fails if it
  contains `nvngx*` or an NGX symbol.
- The DLSS package fails without its DLL, licence or notices.
- The DLSS release starts and plays on AMD and Intel cards, and with `--backend dx12`.
- A missing vendor DLL falls back to built-in without a crash.
- MSVC and gnullvm builds pass the same simulation tests, bit for bit. If they differ,
  report where before changing a test.
- Compare Off, Built-in, FSR and DLSS on the same drive: GPU ms, memory, pictures.

---

## Stop and ask the owner if

- one-player results change
- MSVC and gnullvm simulate differently
- a vendor library needs a fork of wgpu
- a phase costs more than 2 ms of CPU or GPU with its feature off

## Sources
- dlss_wgpu: https://github.com/bevyengine/dlss_wgpu
- DLSS licence: https://github.com/NVIDIA/DLSS/blob/v310.9.16/LICENSE.txt
- FSR SDK: https://gpuopen.com/amd-fsr-sdk/
- FSR licence: https://github.com/GPUOpen-LibrariesAndSDKs/FidelityFX-SDK/blob/v2.4.0/docs/license.md
- MetalFX: https://developer.apple.com/documentation/metalfx
