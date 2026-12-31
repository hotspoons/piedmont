# The engine in Rust: what it would take, and how far a proof got

**Status:** study and proof of concept, 2026-12-27; a first native game, 2026-12-28 (§5, "What was built"). Nothing here is on by default and the web build does not need Rust.
It is in [`rust/`](../../../rust/README.md); the game uses it with `?rust` in the address.
**Audience:** Rich, to decide; then whoever does the first stage.
**Related:** [the portable engine](PLAN-PORTABLE-ENGINE.md), whose direction this tests; [physics](PLAN-PHYSICS.md);
[never outrun the world](PLAN-NEVER-OUTRUN.md); [rendering](../rendering.md); [the shared engine](../arcade.md).

Rich, 2026-12-27:

> research what it would take to port almost the whole game's engine to Rust so we can make native builds of the engine
> against Vulcan and run with full multithreading and simd (also doable via wasm 128 simd) and all that. Then export a wasm
> for the engine core, and link the rendering pipeline to the browser's three.js WebGL and WebGPU pipelines, and link the web
> workers for IO to the wasm. [...] I'd love to be able to run this natively with force feedback and high resolution haptics
> in VR one day.

> make sure that the Rust version supports WebAssembly module host like we have now, and that every major subsystem of the
> game has a pre-call, a post-call, and a replace call that can be hooked by a WASM [...] The game definitions itself should
> still go through TypeScript. So we need a TypeScript host in Rust

> make sure that core game types like vehicles and physics and other things like that that we port to Rust can still be
> touched by TypeScript and extended and modified from TypeScript when we do the port.

## 1. The answer

**It can be done, and the native build does not have to wait for the port.** The simulation goes to Rust well: three pieces of it
now give the same bits as the TypeScript, and run in the page and natively from one source. The renderer should not be ported
first, because it need not be: our own three.js, GLSL and clouds already draw natively on Vulkan with no browser (§4).

What does not hold up is speed as a reason to port everything. The hot loops gain a lot from SIMD and threads; ordinary game
code gains little (§9), and much of what is slow today is slow because it is on the drawing thread, not because it is TypeScript.

| Question | Answer |
|---|---|
| Can the core be Rust, as wasm in the page and native outside? | Yes, shown |
| Can three.js draw from the core's memory without a copy? | Yes on a cross-origin isolated page, else one copy |
| Must there be a second renderer for native? | No. It can come later, a pass at a time, where it pays |
| Can games stay TypeScript, and touch and extend the core's types? | Yes, shown with the same file in both hosts |
| Can a WebAssembly module come before, after or instead of a subsystem? | Yes, shown for one subsystem |
| Force feedback and fine haptics? | Only natively. Parts of it depend on the wheel and pad (§8) |
| VR on the M4 Pro? | Not through anything Apple or Valve supports. A Windows or Linux PC is the safe way (§8) |

## 2. What there is

Lines in `apps/game/src` (135,500 in all), sorted by what each file mentions. It is a search and not a parser. A file may be
in two of the last three columns, and "pure" means it has no three.js, page, worker, fetch or audio in it.

| Part | Lines | With three.js | With the page | Pure | In Rust? |
|---|---|---|---|---|---|
| `editor` | 33,543 | 11,682 | 29,412 | 784 | No. It is a web app and stays one |
| `world` | 30,784 | 22,083 | 8,749 | 7,333 | The generators and height queries; not the scene |
| `game` | 30,776 | 10,822 | 7,268 | 13,061 | **Yes, first.** Movement, traffic, people, races, combat |
| `visuals` | 11,485 | 9,489 | 995 | 1,874 | Last, if at all. Mostly GLSL and its wiring |
| `main.ts`, `tuning.ts` and others | 10,156 | | | | `main.ts` (6,541) has to be taken apart whatever is decided |
| `ui` | 6,100 | 526 | 5,893 | 130 | No. But native needs an answer for the HUD (§7) |
| `flora` | 4,709 | 3,723 | 777 | 903 | Where things stand: yes. Drawing: no |
| `lod` | 2,222 | 1,706 | 128 | 388 | Decode and mesh: done here |
| `agent` | 1,850 | 0 | 719 | 1,131 | No |
| `weather` | 1,513 | 0 | 0 | 1,483 | Yes; the noise is done here |
| `gpu` | 1,436 | 0 | 0 | 312 | It stays, and is what makes native cheap |
| `assets` | 922 | 91 | 0 | 202 | No |

Beside that: the shared engine, about 11,600 lines with tests (its physics is a layer over Rapier); services, 29,100; tests, 19,700;
the bake in Python, 33,500, which nobody proposes to move.

So **"almost the whole engine" is about 27,000 pure lines plus whatever is pulled out of files that mix rules with drawing**. The rest
is an editor, a user interface and a renderer, 60,000 lines of it touching three.js. 23 files hook into three's shaders.

**WebAssembly today, "the host like we have now".** There is no host yet: each module has glue of its own.

| Module | Made from | How it is held |
|---|---|---|
| Rapier 0.21 | Rust | `rapier3d-compat`: its wasm in base64 in the JavaScript, 4.3 MB, fetched when physics is wanted |
| engine-sim | C++ | 1.28 MB, inside an audio worklet. Does without shared memory on purpose |
| `glsl2wgsl` | Rust | `gpu/translate.ts`: allocate, call, read, free. No imports |
| Draco, Basis | C++ | three's own loaders |

In a Rust core Rapier is an ordinary crate, so its 4.3 MB of glue goes and calls into it cost nothing. The other two stay modules.

## 3. The ways to do it

| | A. Rust core, two renderers | B. One Rust renderer everywhere | C. TypeScript in a shell | **D. Our renderer in a native host, Rust under it** |
|---|---|---|---|---|
| Browser | three.js as now | wgpu as wasm | as now | as now, core as wasm |
| Native | a new renderer on wgpu | the same | Electron or a web view | V8 and wgpu run three.js through `gpu/gl.ts` |
| Written again | every shader's wiring, scene, shadows, post, flora, water | the same, and the web game stands still or is kept twice | nothing | nothing to begin with |
| Kept in step for ever | **two of everything that is drawn** | one, once finished | one | one |
| Web game keeps working | yes | at risk until parity | yes | yes |
| Force feedback, haptics | yes | yes | through a native add-on | yes |
| VR through OpenXR | yes | yes | no way found | yes |
| Speed of drawing | best | best | as Chrome | JavaScript issues the draws, as now |
| Risk | the look drifts | years without a visible gain | little, and little gained | the host is ours to keep |

**What two renderers mean (A).** GLSL itself carries: naga reads what three hands the driver, and writes SPIR-V and Metal. The
23 files that patch three's shaders do not, because what they patch would not be there. Nor do three's lights, shadow cascades,
tone mapping, instancing and sort order. Every change of look would then be made twice and compared by eye, on every platform.
The look changes daily; that is the wrong thing to have two of.

**B** has the same work and nothing to show until the end. wgpu in a browser is also another WebGPU client: nothing gets faster there
for having been rewritten.

**C** is the cheapest way to an icon on the desktop. It gives neither VR nor a thread more than the browser has.

**D is what is recommended**, and was not on the list when this study began. `gpu/gl.ts` answers the seventy-odd WebGL calls three makes
with a WebGPU device. V8 with wgpu has such a device. So the renderer runs as it is, and the parts of it that turn out too
slow are replaced one pass at a time, on the same device and textures, from the same GLSL. Somebody else has gone this way:
[webxr-to-native](https://github.com/Srile/webxr-to-native/) runs WebXR games unmodified on V8, OpenGL ES and OpenXR.

## 4. Our renderer without a browser

![three.js, the game's sky, clouds and shadows on a real map, drawn natively](../../img/rust-native-three.jpg)

Three r185, `gpu/gl.ts`, `visuals/sky.ts` and `visuals/clouds.ts`, not a line of them changed, over a baked map: 117 tiles meshed by
the Rust core, the photographs, shadows from the sun, cars from the Rust traffic, volumetric clouds from Rust noise. It ran
in [Deno](https://deno.com), which is V8 and wgpu, standing in for a host of our own. The driver was SwiftShader, Vulkan in software, so this
says it is right and says nothing about how fast it is: 744 ms a frame at 1280 x 720, all on the processor.

What it took, and what it did not try:

- **One fault, in our translator.** An array of 24-byte structs in a uniform block (three's `DirectionalLightShadow`)
  goes out with that stride, where std140 and our own table of offsets have 32. wgpu refuses it. Chrome takes it, and **by
  this reading a second light with a shadow in one array would then be read from the wrong place** (not tried in Chrome). The proof corrects the text;
  the correction belongs in `tools/glsl2wgsl`.
- GL's constants, which a page has and a host has not: one table.
- JPEGs were unpacked beforehand. A host does that in Rust.
- Not tried: the post chain, buildings, flora, water, the whole site, a window, a real graphics card.

`rust/crates/native` is the other way, for comparison: the same map and cars by a small Rust renderer on wgpu, [no
JavaScript](../../img/rust-native-wgpu.jpg). It is 243 lines and a small shader, and looks like it. That gap is what A has to fill.

## 5. Stages

Each one ships by itself. The web game works throughout and never needs Rust to be built. Sizes are guesses from the
line counts above: **S** is like one of the larger features here, **M** several of those, **L** many.

| Stage | What is done | What anybody sees | Size | Stop here if |
|---|---|---|---|---|
| **1. A game without a page** | `main.ts` taken apart into session, drawing and HUD. The translator's fault mended. A headless run draws a whole site in V8 with no page, and is a test | Pictures as tests, without a browser. Cleaner code | M, TypeScript only | a whole site does not come out right |
| **2. A native game** | A host in Rust: window, V8, wgpu, sound, files, pads and wheels by SDL3 | An app for macOS, Windows and Linux with force feedback and pad haptics | M to L | frame times on the M4 Pro are worse than Chrome's and stay so |
| **3. The core** | Rapier as a crate, then vehicles, traffic, people, combat. Hooks (§6) and bindings with each. The page gets the same as wasm | More traffic, wrecks and people; the same behaviour everywhere | L, a subsystem at a time | a subsystem moved is not measurably better: leave the rest |
| **4. VR** | OpenXR on the host's device, two eyes, VR controllers | The game in a headset on a PC | M | 90 frames a second is out of reach with stage 5 as well |
| **5. Passes in Rust** | Terrain, traffic, flora, shadows: whichever measuring says, from the same GLSL | Frame time | M each | the profile is flat |

**Why this order.** Stage 1 is worth having if Rust is never touched, and settles the greatest unknown for little. Stage 2 is what Rich asked
for, and needs no port. Stage 3 comes after because only then is there a machine on which threads are free. The page's gain from it is smaller,
as [never outrun](PLAN-NEVER-OUTRUN.md) found for the generators: the far worker is idle 85 % of the time.

**The clear stop** is after stage 2: a native game with force feedback, all of it still TypeScript, and nothing kept twice.

**The rule for a port,** which worked here: the TypeScript is the oracle, the test asks for the same bits, and the TypeScript goes
when the wasm is the default. Two live versions of a rule is the state to be in for the shortest time.

**What was built, 2026-12-28.** Rich asked for the core loop, the Vulkan side and both hosts in Rust, so the first native game does not follow the order above: it has a small renderer of its own and not three.js.
It is a slice through stages 2 and 3: the loop, Rapier and the car, the same bits as the TypeScript's; a real map's ground, roads, houses and traffic; a window; modules on four subsystems; and `GameRun`, unchanged, on top.
[What it lacks](../../../rust/README.md#what-is-not-there), and [how to extend it](../../../rust/MODULES.md). 
**The second stage, the same day.** Everything the web game moves in or on, getting in and out, its keys and pad, and the unchanged `lamplighters.ts` won by keys and mouse. A real map was compared with the web game's own page.

**Decided, 2026-12-28.** One renderer, ours, in Rust, for the native game and the page; three.js goes. Way D is closed with that. What was tried for it: the native scene as it stands was built for wasm32 with wgpu's WebGPU alone, not a line changed, and drew a car in
headless Chromium. It was 327 KB of wasm, 87 KB compressed. The engine passes `cargo check` for wasm32, but reads files, starts threads and asks the clock in ways a page has not got.

**Begun, 2026-12-28.** `crates/render` draws the same map natively and in a page, in one wasm with the engine (`crates/web`, `rust/web`). The engine opens no files, starts no threads and reads no clock: it says which bytes it wants
(`engine/src/files.rs`), and `crates/os` or the page's `fetch` answers. The device has WebGPU's default limits everywhere. 
**The first looks, the same day.** Sky and sunlight with the film curve, ground, streets, the sun's shadows and buildings, from the web game's own GLSL and measured against its pictures. The shaders are WGSL files with `#include` and `#if` (`crates/render/src/shaders`),
put together by a small preprocessor (`wgsl.rs`), and `cargo test` has naga check every variant that is drawn with.

**A Mac app, the same day**, built, bundled and signed on Linux ([how](../../../rust/README.md#a-mac-app-made-on-linux)). It has not been started on a Mac yet. The native game reads maps from an address too, with a copy on the disk (`crates/os/src/place.rs`), so it needs no more of a host than the page does.

This changes [the portable engine](PLAN-PORTABLE-ENGINE.md) in one point. There the guest is the simulation as wasm in every host.
Here the core is a crate: wasm in a page, plain machine code natively. A wasm core inside a native host would lose threads and some speed and
gain nothing, as the core is our own code. Wasm is for other people's.

### Where it must run, and what it may cost

Rich, 2026-12-28. Both bind every later stage, and a change that breaks one is a fault like any other.

**1. It must run from Cloudflare Workers, with the worlds in R2.** The engine will be open source, so whoever hosts it has static files and nothing of ours.

| Rule | Today |
|---|---|
| The page is static files: HTML, one script, one wasm | Holds. The files find each other from the page's own address |
| A world is files read whole or by HTTP range. No query, no session, nothing a server works out | Holds. The page asks for `manifest.json`, then a `.pack` and a `.ktx2` for each tile, by plain `GET` |
| No server-side state the game depends on | Holds. The page has no other address to call |
| Data never changes under its name, so it can be kept for ever | Holds for a map that went through `rust/tools/name-files.py`: each file is called by a hash of its bytes. The bake does not do it by itself yet |
| The one name that does change is small and says which files to take | Holds then: `index.json`, 200 kB for crofton-md. `manifest.json` still holds the whole map, 10 MB, and is one of the files that never change |
| Nothing assumes our Node server | Holds for the page. `?data=` names another origin, which then has to allow it (CORS; and `Cross-Origin-Resource-Policy` once the page is isolated, §7) |
| Small services, such as live flights, are optional: no answer, a slow one or a wrong one changes nothing else and is not an error on the screen | Nothing of the kind is in it yet. Each is asked with a time limit and has a state called "not there" |

*How it is done:* `rust/tools/name-files.py <map> <folder>` copies what the engine reads to `by/<hash>` and writes the index, `{format: "piedmont-files-1", map, files: {<name>: <hash>}}`. The index is read afresh, everything
else is kept for a year. The engine still asks by the old names, and the host, page or native, looks up what they are called; a map without an index plays as before. Two bakes can lie side by side, a player in the middle of a drive keeps the old one, and going back is one file.
Small tiles can share a file and be read by range, which makes fewer objects; that would be a choice of the index (`name, from, length`) and not of the engine; it is not done. Cloudflare's limits on file sizes and its prices for reads were not looked up for this and have to be, before the format is fixed.

**2. A fixed budget, and 60 pictures a second.** The web game takes about 2.5 GB of JavaScript heap and 30 ms of processor a picture on dc-beltway. That is not acceptable.

| | Budget (a proposal, for Rich to set) | Who keeps it |
|---|---|---|
| The engine's own memory (wasm) | 384 MB | the streamer |
| Memory on the card: ground, streets, houses, photographs, shadows, the picture itself | 768 MB | the streamer |
| The page's JavaScript heap | 64 MB | nobody has to: it holds bytes on their way and nothing else |
| The page's thread, a picture | 4 ms in the middle, 8 ms at most | pieces are made a little in every picture, 3 ms at a time; a worker if that is not enough |
| The card, a picture | 12 ms | quality steps, later |

- **The budget is a number given at the start**, by the host, and the same code keeps it natively. It is not a wish: before a tile is asked for, there has to be room for it.
- **Everything that streams says what it weighs**, in the engine and on the card, and the streamer adds it up.
- **Over budget, the farthest goes first**, then the reach of the ground is drawn in, so that what was let go is not asked for again at once. It goes out again when there is room with some to spare. What is under and just ahead of the player is never let go.
- **wasm memory grows and never shrinks.** So its budget is a budget on the peak, and what is made of a tile must not be held twice.
- **Nothing is whole-map any more but the index.** Today the plan of a map (every road and house) and its traffic network are read at once from the manifest. For a map the size of dc-beltway they must come and go with the tiles.
- **It is on the screen from the start**: the page's readout and `piedmont.measure()` give the engine's memory, the card's, the page's heap, and the time on the page's thread and on the card.

**What is kept to, and what it costs, 2026-12-28.** `Budget` in `engine/src/site.rs` keeps the ground and all that stands on it within two numbers: `?memory=` and `?card=` in a page, `--memory` and `--card` natively. The page counts everything the engine holds, and the ground gets what the rest leaves.
In headless Chromium, on a processor in place of a card, standing still with all the ground there:

| | crofton-md | dc-beltway (ground and one road only) | dc-beltway with 200 and 250 MB allowed |
|---|---|---|---|
| The engine holds, MB | 135 | 133 | 106 |
| wasm memory taken, MB | 256 | 165 | 123 |
| On the card, MB, by our own count | 444 (13 pieces still to come) | 291 (7 still to come) | 224 |
| JavaScript heap, MB | 12 | 10 | 10 |
| Ground reaches, km | 5.2 | 5.2 | 3.8 |

The page's thread, driving 1.2 km through crofton-md: 3.6 ms a picture in the middle, 5.4 at 95 %, 9.4 at 99 %, 15.3 at most. Before the work was cut up, one dense tile held a picture up for 0.8 s. **The card's time is not known**: these pictures were drawn by a processor.
What is not counted: the pictures the browser keeps for the screen, what a driver adds, and the bytes `fetch` holds.

*What is missing to measure dc-beltway:* the `vt` files. Until the engine reads them there are no houses, no side roads and no traffic there, and they are most of what the web game's 2.5 GB is spent on. A dense tile of crofton-md takes about 30 MB on the card, so a city needs lighter streets and houses at a distance before it fits.

*dc-beltway, as it is baked:* 3.1 GB. Ground 1,377 tiles on seven levels, 855 MB. Its roads, houses and land are not in the manifest as crofton-md's are, but in 1,060 vector files, 714 MB, the largest of 2.1 MB of JSON. The Rust engine does not
read those files yet, so there the page has the ground and one road, and no number taken from it is to be set beside the web game's.

## 6. Modules, scripts and types

### Hooks: one mechanism

`rust/crates/core/src/hooks.rs`. A subsystem is a row in a table: a number, a name and columns. Once a step the core lays its work out
as a **batch**, a head of eight doubles and then one column of doubles for each quantity. A module gets the batch before
(**pre**, may change what goes in), instead (**replace**, fills in what comes out) or after (**post**, may change it).

```
head:     version, subsystem, phase, count, columns, dt, time, 0
columns:  id | x | y | yaw | v | pace | a | limit | gap | lead | line | light | acc      (traffic.decide)
module:   pm_abi() -> 1    pm_wants(subsystem, phase) -> 0|1    pm_buffer(doubles) -> address    pm_hook(subsystem, phase) -> 0|1
```

| Question | What was decided, and why |
|---|---|
| Calls | One a phase a step, not one a car. 2,000 cars cost what one does in crossings |
| What comes back | Only columns marked for that phase, and only if every number is finite. Writing elsewhere changes the module's own copy |
| Several modules | An order number. Pre in order, post in reverse, so the first is the outermost. Replace: the last in order; if it fails, the next, then the core |
| Failure | Trap, nonsense or out of fuel: it has not happened, and the core does the work. After three it is not asked again |
| Slow ones | Natively, fuel: the same limit on every machine. **In a page nothing can stop a module that never ends** short of ending the worker it is in |
| Repeatable | No imports: no clock, no chance, no network. NaNs are made the same. Same inputs, same outputs |
| Rights | None, by the same means. Giving one something is an import with a name, asked of the player as it is loaded |
| Memory | Each has its own (64 MB at most natively). Two copies of the batch are the price; shared memory would let a module write anywhere |
| Versions | The number goes up when a column's meaning changes. New columns go at the end and do not count |

**Why not the component model.** WIT describes such an interface better than a comment does and makes bindings for many languages. But no browser
runs components; a tool turns them into core modules with JavaScript round them ([the road to 1.0](https://bytecodealliance.org/articles/the-road-to-component-model-1-0)).
Its lists are copied item by item through generated code. For one flat block of doubles there is little to describe. It would be worth another look for
interfaces that are not numbers.

**In a page** a module is an instance beside the core. The call goes core, JavaScript, module and back. A shared table would save the
step through JavaScript and would need shared memory, so a module could write all over the core. It cost nothing that shows beside the copies (§9).

**Which host natively.** wasmtime (Apache-2.0 with the LLVM exception): a compiler, fuel, limits. wasmi, an interpreter, for where
compiling is forbidden (consoles, iOS). wasmer does what wasmtime does and was not tried.

**Hook points for the rest**, from the inventory. `traffic.decide`, `vehicle.step`, `physics.step` and `camera.place` exist natively, with [these columns](../../../rust/MODULES.md#the-subsystems-a-module-can-hook); a page has the first.

| Subsystem | In | Out |
|---|---|---|
| Vehicle step | controls, state, ground under each wheel | forces, or the new state |
| Physics step | forces and impulses | positions, contacts |
| Traffic: decide (built), route | the row above; junctions | acceleration; the next road |
| People and animals | place, goal, what they see | the way they go |
| Combat | shots, targets | hits and harm |
| Weather | place, time | air, clouds, rain |
| World generation (a tile) | heights, canopy, roads | trees, buildings, props |
| Terrain height | places | heights, grip |
| Sound | engine, speed, load | parameters; the samples stay with the worklet |
| Camera, input, haptics | the pad; the car | what the game sees; what the hands feel |

### TypeScript without a browser

| Engine | Size it adds here | A game callback for each of 2,000 cars | Notes |
|---|---|---|---|
| **V8** (`v8` 158.1, MIT) | 51 MB | 17 ns, or 32 reading two fields | What Chrome has, so also what runs our renderer. No compiler allowed on iOS and consoles |
| QuickJS (`rquickjs` 0.15, MIT) | 4 MB | 84 ns, or 280 | An interpreter. Runs the same games. For where V8 may not go |
| Boa 0.22 (Rust) | not tried | not tried | Slower than V8 by its nature, an interpreter too |
| `deno_core` 0.415 (MIT) | not tried | not tried | V8 with modules and events ready made. Deno's makers [joined Cloudflare](https://deno.com/blog/cloudflare) in October and its future is unclear; `rusty_v8` keeps its support |

**V8**, by way of the plain `v8` crate. Types are taken off by [oxc](https://oxc.rs) (MIT) as a game loads: 0.4 ms for `lamplighters.ts`. Checking stays the editor's work.

`programs/lamplighters.ts`, unchanged, was played to the end by the game's own `GameRun` in both engines, with traffic from the Rust core:
won, 5 of 5 sparks, 19 seconds. It wanted one thing that is not JavaScript but the page's: `structuredClone`. That list will grow (`setTimeout`,
`fetch`, `URL`), and is short for games, which only have the `api` they are given.

A script engine is not a cage for a hostile game by itself: it needs limits on time and memory, and a process of its own if games from strangers are to run natively. V8's
inspector gives breakpoints in Chrome's tools; it was not wired up.

### The core's types, in TypeScript

`rust/script/core.ts` is what a game imports as `@apex/core`, in a page and natively:

```ts
traffic.define('careful', { t: 2.4, s0: 4, pace: 0.8 })          // a kind is data
traffic.define('learner', { extends: 'careful', a: 1,            // built on another
  decide: (car, core) => car.v < 1 ? Math.min(core, 0.3) : core }) // and one step of it is this game's own
for (const car of traffic) if (car.i % 10 === 0) traffic.assign(car, 'learner'); else car.keen = 1.1
```

- **A `Car` is a window on the core's memory, not a copy.** `car.v` is a typed array read. Its class, comments and typings are written out from one list of fields
  in Rust (`bind.rs`; `cargo run -p piedmont-host --bin bindings`, `--check` for a test), as `gen-program-types.mjs` does for programs.
  ts-rs, specta and tsify write typings for copies sent as JSON; wasm-bindgen makes a call for each field and only for a page. None gives a window that is the same in both hosts.
- **The core owns everything.** A script holds a number and no address. A window on a car that is gone shows another car, never freed memory; for things that come and go, a generation beside the number (not built).
- **Memory that grows** leaves every view of it empty, unless it is shared (§7). So nobody keeps a view: `look` renews them after each call.
- **Extending is not inheriting.** There are thousands, in Rust, and no JavaScript object for each. A kind is numbers, a parent, and functions for the steps it does otherwise. A function that throws is dropped, and the core drives those.
- **It is the shape the vehicles have now.** On `look/vehicles` a vehicle is JSON with `"vehicle": 1`, `extends`, a movement model by name and its numbers. That is what the core should load: the file as it is, models as Rust, and a game's own model as TypeScript or a hook. Its schema should then
  write the Rust struct too, beside `def.ts`. The native game loads the files, for the `car` model; the struct is written by hand.

**A script or a module?** A script's function is asked for each car and a module once for all of them. For a few hundred things, write the script.

## 7. In the page: threads, SIMD, isolation

**SIMD** (simd128) is in every current browser and needs nothing. The proof has a build without it to compare with.

**Threads** need shared memory, and that needs two headers on the page: `Cross-Origin-Opener-Policy: same-origin` and
`Cross-Origin-Embedder-Policy: require-corp`. Nothing sends them today and nothing uses shared memory.

| What they touch | Here |
|---|---|
| Our own files, workers, fonts, wasm | Same origin: fine. One map was loaded with both headers, from a test server, and ran as before |
| `fetch` to weather, Wikimedia, NASA and so on | Fine: those are CORS requests already |
| Pictures from another origin | The loaders set `crossOrigin`. One served without CORS would be lost, so a bucket needs CORS |
| Being framed by another site | Already refused (`frame-ancestors 'self'`) |
| Pop-ups | Opened with `noopener` already |
| Anything in front of the server that rewrites headers | To be checked on the real address |
| Safari | Has `require-corp`, not the gentler `credentialless` ([states](https://centralcsp.com/en/docs/web-security/policies/cross-origin-embedder-policy)). So `require-corp` |

**Without them the same code still runs**: one thread, results copied out once and handed over. That has to stay, for people who host the game somewhere that cannot send headers.

**Copies.** With shared memory, tiles are fetched by a worker straight into the core's memory, decoded there, and only an address goes to the page. three.js uploads from there. Whoever takes a tile gives it back with
`free`. The game does not yet, so there the garbage collector says when nobody holds its arrays: safe, but late. Under load it was too late and the gigabyte ran out, so past 600 MB the TypeScript takes over. **The streamer has to say when.**

**Memory that is not shared and grows** empties every view of it. That bit three times in this proof, once as `new Uint8Array(memory.buffer, make())`, where `make` grew it after `buffer` was read. Shared memory does not do this.

**Not solved: the HUD.** 5,900 lines of `ui` are DOM. Natively there is none. Three ways: a web view laid over the window (cheapest, and awkward in VR); a layout engine in
Rust such as [Blitz](https://github.com/DioxusLabs/blitz); or the HUD drawn in the scene, which VR needs in any case. Stage 1 should choose, by trying.

## 8. Native: graphics, VR, wheels, hands

**Graphics.** wgpu picks Metal on a Mac, D3D12 or Vulkan on Windows, Vulkan on Linux. Vulkan on the M4 Pro is possible, by a layer: MoltenVK, or KosmicKrisp, which passed Vulkan 1.4
conformance in September and [is what Khronos now points to](https://www.khronos.org/blog/from-portability-to-conformance-a-new-chapter-for-layered-vulkan-on-apple) (macOS 26, Apple silicon). Both end in Metal, so **on a Mac asking for Vulkan
gains nothing over asking for Metal**. Vulkan by name matters for OpenXR on Windows and Linux.

**VR.** OpenXR is the interface, and wgpu can draw into its images through its lower layer ([a Vulkan example](https://github.com/philpax/wgpu-openxr-example), old; [a recent one](https://github.com/j0braun/overbright/pull/550)).
Two eyes in one pass is there on Vulkan, Metal and D3D12, but `gl.ts` does not use it, so each eye would be drawn in turn.

| To play in VR | State |
|---|---|
| Windows PC with an NVIDIA or AMD card, a headset by SteamVR or Meta Link | The safe way |
| Linux PC, SteamVR or Monado | Works in principle; more to go wrong |
| The M4 Pro | No OpenXR runtime from Apple or Valve was found. Young projects stream from Apple silicon to a headset: [OXRSys](https://github.com/demonixis/OXRSys), [MetalVR](https://github.com/NikNakk/MetalVR), [frame-stream](https://github.com/arealjim/frame-stream), which claims 46 ms. A thing to try and not to count on |
| A headset by itself, in its browser | WebXR. With WebGPU only in some ([list](https://threejsresources.com/webxr/browsers)). No force feedback |

VR asks for two pictures 90 times a second, 11 ms for both. Whether this world can do that on any card has not been measured.

**Wheels.** Browsers have no force feedback at all. SDL3 has, and has a Rust crate.

| Wheel | Windows, Linux | Mac |
|---|---|---|
| Logitech G29 and its kin | Yes | Yes, by SDL 3.4's own driver ([origin](https://github.com/libsdl-org/SDL/pull/11598)) |
| Fanatec | Yes, with its driver | Not by plain SDL. [One patch](https://github.com/Echarnus/Cellar/pull/91), not tried on a real wheel |
| Moza | Yes; Linux 6.15 and later | Not found in SDL. A [paid tool](https://torqer.app/) says it does it |
| Simucube | Through DirectInput; not looked into further | Not found |

Rapier already gives what is needed for a good signal: the load and slip at the front tyres, at the physics rate.

**Hands.**

| Device | What can be reached | From Rust |
|---|---|---|
| DualSense by cable | A sound card with four channels at 48 kHz; the last two are the actuators. Triggers by HID report ([worked example](https://github.com/xcl-dev/xcl/pull/715)) | `cpal` and `hidapi` |
| DualSense by Bluetooth | Triggers and plain rumble. Fine haptics are undocumented | `hidapi` |
| VR controllers | Plain pulses everywhere. Sampled haptics (`XR_FB_haptic_pcm`) with [Meta's runtime](https://developers.meta.com/vr/documentation/unity/unity-haptics-sdk-get-started/) | `openxr` |
| Bass shakers | A second sound output, low-passed. Everywhere | `cpal` |

The first and the last are the same thing, a sound we make, so one road-and-engine signal feeds both. **On the M4 Pro all of this but VR is in reach**, with a DualSense by cable and a Logitech wheel.
None of it was tried: this machine has no such hardware.

**Rapier.** Native `rapier3d` 0.36 has SIMD and threads. Its determinism across platforms and its SIMD exclude each other by its own documentation, so multiplayer or replays would have to choose.

## 9. Measured

One machine: Linux, 72 Arm cores (Neoverse V2), other work on it all the while (load 13 to 25), headless Chromium 160. The middle of 5 to 9 goes, with the fastest and slowest. A Mac's
core is faster and has its own ratios. `rust/README.md` says how to run it again.

### In the page

| Work | TypeScript | wasm | wasm + SIMD | with threads |
|---|---|---|---|---|
| Cloud noise, 128 cubed, line by line | 2,030 ms (1,995 to 2,040) | 833 (829 to 834) | | |
| the same by rows, the same bytes | **553 (552 to 555)** | 281 (281 to 282) | 213 (212 to 213) | 4: 67. 8: 41. 16: 32 (30 to 32) |
| by rows in floats, a level off at most | | 278 | 139 (139 to 139) | 4: 48. 8: 32. 16: 26 (26 to 41) |
| Cloud detail and field | 448 (429 to 464) | 156 (156 to 156) | 170 (170 to 170) | |
| One map tile, pack to heights and mesh | 11.5 (11.3 to 12.3), 1.5 of it the mesh | 6.3 (6.3 to 6.3) | 6.0 (6.0 to 6.0) | |
| 117 tiles, fetched and made off the page's thread | 820 (768 to 862), one worker | | 942 (939 to 970), one worker, copied | shared memory. 1: 901. 4: **234 (232 to 235)**. 8: 153 (149 to 160) |
| Traffic, 2,000 cars, a step | 1.67 (1.64 to 1.90) | **0.61 (0.59 to 0.64)** | 0.60 (0.58 to 0.63) | |
| Matrices of 2,000 cars, for three.js | | | 0.05 | |
| Copying one tile out | | | 0.35 (0.32 to 0.71) | |

| Coming between, in the page: 2,000 cars, ms a step | A step | A call |
|---|---|---|
| Nobody | 0.589 (0.576 to 0.648) | |
| Before | 0.710 (0.682 to 0.726) | 16 µs |
| After | 0.669 (0.648 to 0.680) | 16 µs |
| Before and after | 0.737 (0.711 to 0.756) | 15 µs |
| Instead | 0.458 (0.448 to 0.522) | 28 µs |
| A script asked for each car | 0.675 against 0.599 without | 38 ns a car |
| and reading fields of it | 0.693 | 47 ns a car |

**In the game itself**, with `?rust`, on an isolated page: 37 tiles, 250 ms of Rust in all on 4 threads, and all 37 meshes three.js draws are in the wasm's memory. The ground is the same at 81 places as with
the TypeScript, and the page logs the same errors as without (23 files this map does not have). On a page that is not isolated it works with copies.

### Natively

| Work | One thread | 4 | 8 | 16 |
|---|---|---|---|---|
| Cloud noise, 128 cubed, line by line as the TypeScript | 727 ms (726 to 727) | | | |
| the same by rows, no SIMD asked for | 213 (213 to 214) | | | |
| SIMD, 2 doubles: the same bytes | 146 (145 to 146) | 41 | 24 | 15.4 |
| SIMD, 4 floats: at most 1 level of 255 off | 97 (97 to 97) | 29 | 18 | 12.9 |
| 117 map tiles to heights and meshes, line by line | 290 (290 to 291) | | | |
| in lanes, without SIMD and with | 251 and 251 | 64 | 32 | 16.7 (16.4 to 17.6) |
| Traffic, 2,000 cars, a step | 0.50 (0.48 to 0.53) | | | |

"Without SIMD" cannot be had strictly on Arm: the compiler uses it where it sees a chance.

### Coming between, natively

2,000 cars, ms a step. Without any: 0.492 (0.482 to 0.507).

| | A step | In the module, a call |
|---|---|---|
| Before | 0.582 (0.570 to 0.598) | 17 µs |
| After | 0.518 (0.506 to 0.551) | 12 µs |
| Before and after | 0.587 (0.575 to 0.613) | 14 µs |
| Instead | 0.460 (0.457 to 0.468): the sample's driver is simpler than ours | 105 µs |
| A script asked for each car, V8 | 0.534 against 0.500 without | 17 ns a car |
| and reading fields of it | 0.564 | 32 ns a car |
| The same in QuickJS | 0.663 and 1.055 against 0.495 | 84 and 280 ns a car |

Counting fuel cost nothing that shows (0.587 and 0.590). Times differ by a few hundredths of a millisecond between runs of the same thing.

### What the numbers say

- **Look at the loop first.** The cloud noise written a row at a time is 3.7 times faster *in TypeScript*, with the same bytes (`rust/bench/rows.ts`). That could ship today without any Rust. Wasm then doubles it, SIMD gives 1.3 to 2 times more.
- **Rust alone gives 2 to 3 times** on number work, the drivers' rules included: the traffic went from 1.67 to 0.61 ms, and 0.50 natively.
- **SIMD helps where there is a loop of numbers** and nowhere else. Not the drivers. Not the tiles, whose time goes into unpacking PNGs. The cloud detail even got 9 % slower.
- **One Rust worker is no faster than the game's own** at loading tiles, 942 against 820 ms. Most likely the browser unpacks PNGs on threads of its own; that was not taken apart. Four are 3.5 times faster. Several TypeScript workers were not tried and would gain too. A pack made for wasm (heights not in PNG) would
  change this picture more than any threads.
- **Natively a tile takes 2.1 ms on one thread** against 6 in wasm, and 117 take 17 ms on 16 threads.
- **A hook costs about 0.1 ms a step** with 2,000 cars, 0.03 to 0.1 natively and 0.08 to 0.15 in the page. The module's own call is 12 to 17 µs of it; the rest should be laying the batch out and copying it (not measured apart). Ten hooked subsystems of that size would be 1 to 1.5 ms.
- **A script for each car is as cheap as a hook** at this number. Chrome takes 38 and 47 ns a car, V8 in our host 17 and 32; QuickJS is 5 to 9 times dearer than V8.

## 10. Is it the same?

| Ported | Lines, TypeScript to Rust | Against the TypeScript |
|---|---|---|
| Cloud noise | 186 to 318, five ways of doing it | the same bytes; in floats at most one level off, in under 0.1 % of them |
| Heights and mesh of a tile | 112 and shared geodesy to 266, and 71 for the lanes | 117 of 117 real tiles the same bits. In lanes: positions the same to 1 µm, normals to 2 in 10 million |
| Traffic: network and drivers | 882 to 948 | the same bits: 2,000 cars, 3,000 steps, 621 real roads |

Changing any of five constants in the drivers by a little makes the test fail, as it should. One change did not (a threshold for nearly straight curves), so the fixture does not cover that.

**V8's own `Math` is not repeatable.** `Math.sin` and `cos` differ from the `libm` crate in the last bit for 1.4 % of arguments, `Math.pow` for 9 %, and the C library's differ again. JavaScript allows this, so the
TypeScript game is not the same from browser to browser. The Rust core with `libm` is, page and native. For the comparison above the TypeScript was given the same functions; with V8's own the first bit differs at
step 14 of 2,000 cars, and after 100 seconds nobody was a metre from where they would have been.

**Threads do not come free.** The drivers decide in order, each seeing those before it, and share one source of chance. To give each a thread the rule has to change, and the traffic with it.

## 11. Libraries

Versions as on crates.io, 2026-12-27. "Page" is wasm.

| | Version | Licence | Page | OpenXR | For us |
|---|---|---|---|---|---|
| **wgpu** | 31.0.1, December | MIT or Apache | yes | through its lower layer | **Yes.** Already ours by way of naga |
| **Rapier** | 0.36.1 | Apache | yes | | **Yes**, as a crate |
| **SDL3** (`sdl3`) | 0.24.0 | MIT; SDL is zlib | | | **Yes**, for wheels and pads |
| **openxr** | 0.23.0, December | MIT or Apache | | is it | **Yes**, stage 4 |
| Bevy | 0.20.1, October | MIT or Apache | yes, [WebGL 2 or WebGPU, not both in one build](https://github.com/bevyengine/bevy/pull/26734) | [`bevy_mod_openxr`](https://lib.rs/crates/bevy_mod_openxr), a version behind | No as the engine. Its parts can be used |
| Fyrox | 1.0.1, March | MIT | yes | none found | No |
| Godot with gdext | 4.8; `godot` 0.5.6 | MIT; MPL-2.0 | [experimental](https://github.com/godot-rust/gdext/issues/438) | [very good](https://godotengine.org/releases/4.6/) | No |
| ash | 0.38, April 2024 | MIT or Apache | no | by hand | Only if wgpu gets in the way |
| rend3 | 0.3, 2022 | | | | Dead |
| blade | 0.9.0 | MIT | | | Not looked into |

**No engine makes the port easier.** What they bring is a renderer, a scene, assets and an editor: the four things we have and like. What we have that is ours (terrain cut to roads, clouds, the far world, flora, streaming) would be written again
inside their renderer, against its bind groups and its order of passes. Bevy is the best of them and breaks something every few months, by its own account. Godot is the shortest way to VR for a new game, and this is not a new game.

Licences: 346 crates in the lock file, all MIT, Apache, BSD, ISC, Zlib, Unicode or a choice that includes one of those. `self_cell` offers Apache or GPL: Apache is taken. Nothing binds the engine. The driver rules came from slop-newyork, whose licence is beside them as in the TypeScript.

## 12. Risks

| Risk | How bad | What would tell |
|---|---|---|
| The whole site does not draw in a native host as the test scene did | Stops D. A is then the way, at its price | Stage 1 |
| JavaScript is too slow to issue draws for two eyes at 90 Hz | Stage 5 becomes needed for VR | A frame profile in stage 2 |
| `main.ts` does not come apart | Everything waits | Stage 1 |
| The HUD | A web view may do, except in VR | A trial in stage 1 |
| Two versions of a rule while it moves | Bugs in one only | The port rule in §5; the bit test |
| Isolation breaks something behind the real address | No threads in the page; all else works | One day with the headers on a preview |
| A module that never ends freezes a page | Someone else's bug is ours | Run them in a worker from the start |
| V8 is large and new every four weeks | Upkeep | It is pinned; QuickJS is the way out for games, not for drawing |
| macOS signing, V8's compiler needs an entitlement | Known steps | Stage 2 |
| The builds for a Mac and Windows | `native` type-checks for both here; `host` could not be checked, as its C parts want those systems' compilers | A Mac |

## 13. For Rich to decide

1. **Way D and stage 1?** It is TypeScript work, useful without Rust.
2. **Is a native game with force feedback worth having before the port?** The order above says yes.
3. **Send the two headers** on a preview address, to see what breaks? Threads in the page depend on it.
4. **May there be native only features?** Fine haptics and force feedback can be nowhere else.
5. **Which wheel, pad and headset?** Tests need one of each, and VR needs a PC.
6. **Modules from strangers, or only ours?** Decides whether they must run in a worker or process of their own.

## 14. Not known, and not looked at

Speed on any real graphics card. Anything on a Mac or Windows. Firefox and Safari. Rapier native against Rapier in the page. The cost of a hook with several modules. Memory over a long drive. Phones.
What was read on the web was mostly read in search results and not page by page, above all the notes on Mac wheels and Mac VR, which come from the projects themselves.

Other sources: [Bevy's news](https://bevy.org/news/), [wgpu's changes](https://github.com/gfx-rs/wgpu/blob/trunk/CHANGELOG.md), [LunarG's SDK](https://www.lunarg.com/lunarg-releases-vulkan-sdk-1-4-363-0/), [Fyrox](https://www.urhoba.net/en/post/what-is-fyrox-engine),
[wasm fuel](https://www.systemshardening.com/articles/wasm/wasm-fuel-metering/), [isolation](https://www.websec0.com/guides/cross-origin-isolation/), [WebXR on WebGPU in three](https://github.com/mrdoob/three.js/issues/32858), [openxr crate](https://github.com/Ralith/openxrs), [wheels on Apple silicon](https://torqer.app/sim-racing-on-apple-silicon-mac-the-complete-guide-2026/).
