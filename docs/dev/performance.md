# Performance, and how to measure it

The target is a solid 60 fps on a large world with heavy traffic, at rally speed. Claims about
frame time come from a real browser on a real GPU, measured the same way before and after a change.

## Measuring

The agent box has no GPU. Frame times come from a real browser driven over the dev bridge
([DEVELOPING.md](../../DEVELOPING.md#probes-and-the-dev-bridge)):

```bash
APEX_BRIDGE=apex-dev just remote          # the app on :5186 against a deployed world editor
APEX_ORIGIN=http://localhost:5186 node scripts/bridge.mjs --timeout 80000 --file rigrun.js
```

**Before any extended run, turn the screen wake lock on.** The moment the display sleeps the tab is
hidden, `requestAnimationFrame` stops, and every number after that is a tab doing nothing:

```js
if (!piedmont.tune.get('SCREEN_WAKE_LOCK')) piedmont.tune.set('SCREEN_WAKE_LOCK', 1)
apex.wakeLock()   // { wanted, held, supported, error }: `held` must be true
```

**Use the test rig** so a worst case repeats exactly. It drives the world's spine by itself and
fires at the traffic: `apex.rig.start({ speed, fireEvery, lane })`, `apex.rig.stats()`,
`apex.rig.stop()` (defaults in the `RIG_*` knobs). The game must not be paused while it runs; while
it is on, the player's car is a ghost to traffic and props and excluded from blasts.

**What to read:**

| Surface | What it says |
|---|---|
| `apex.perfMeter.read()` | what the performance panel shows (F7, or `apex.perfHud.show(true)`): frame time percentiles, GPU time, draw calls, heap |
| `apex.framePerf` | the last frame's CPU by section: weapons, traffic, game, waypoint, physics, dents, sky, world, map, shading, render; `offFrame` is budgeted work that ran outside the frame callback |
| `piedmont.site.nearPerf` | the `world` section split by layer: trees (plant, near, far, shadow), grass, water, stream, pyramid, LOD, grading |
| `piedmont.physics.stats()` | step and build milliseconds, steps, bodies |
| `piedmont.site.grass.perf` | the processor's share of the grass, and triangles drawn |
| `apex.governor` | the frame governor's scale and the last frame's CPU |
| `apex.sfx.stats()` | the sound bank: what loaded, voices live |

The JS Self-Profiling API (`new Profiler(...)`) works on the dev server when the bridge is on, and
`EXT_disjoint_timer_query_webgl2` gives GPU time per render call. For a 20 ms hitch, the sampling
profiler is too coarse: wrap the frame's calls in a probe and print, for every frame over 14 ms, what
it was made of.

**Rules:**

- Report **percentiles** (p50, p95, p99, frames over budget), never the average.
- Measure at **rally speed** (70 m/s or more). Streaming problems do not show at a cruise. Rich's
  own test is 300 mph and up (134 m/s+): the travel cone is tuned for that and should be held there.
- Hold a change against **the same rig run** before and after.
- A/B while driving drifts with the scenery: alternate frames (odd with, even without) or stop the
  car. To hide a layer for a measurement, flip `userData.layerOn`, not `visible`, which
  `updateNear` restores every frame.
- A start-up change gets a headless boot check (`node scripts/boot-check.mjs <url>`) before it
  reaches a live tab.

## What has been done, and why

From the DC Beltway rig loop (a 60 km motorway ring with about 4,000 traffic cars, Detail = Low):
frame CPU went from p50 16.6 / p99 43 ms to p50 8.6 / p99 13 ms at 65 to 75 m/s.

1. **A frame governor** (`world/streamscale.ts`): budgeted builders (grass, tree planting, the
   grading pump, buildings) used to spend their whole budget every frame on top of a full frame.
   The frame now measures itself and scales their budgets toward `STREAM_TARGET_MS`.
2. **Work sliced, never whole:** physics heightfield tiles ahead of the car, grass tiles a cell at a
   time, tree index updates incrementally, the tree cache trim bounded per pump.
   The grading pump (`world/buildqueue.ts`) also takes the time a slow frame leaves idle, after the
   frame and not in it, and at least 12 ms while a road is missing. A road that is due does not wait
   for what is being built beside it: it gets in at the next yield. To check:
   `piedmont.rig.start({ path, speed })` drives any line, `site.roadReady(x, z)` says whether the asphalt is drawn.
   What the pump builds first goes by real distance ([What is built first](controls-port.md#what-is-built-first));
   the cone below says only what it wants at all. `probes/keepup.mjs` prints when each kind of thing comes after its ground.
3. **Direction of travel:** builders rank by a focus `STREAM_LEAD_S` seconds ahead; a unit covering
   the eye always first, one behind counted triple. Since 2026-10-29 that is **the travel cone**
   (`lod/travelcone.ts`, `CONE_*`): one footprint shaped by speed — the circle at rest, a 70° cone
   from 12 m/s, a 35° wedge by 130 m/s — that the grading pump, the terrain pyramid's wants and
   loads, and the near trees all rank by. At 300 mph a cell a kilometre to the side never
   qualifies for the build gate; the fetch slots go to the tiles about to be driven onto. The
   car's own velocity feeds it while driving (the derived one used to zero itself above 150 m/s
   as "a teleport", which is 335 mph). Readout: `piedmont.site.graded().cone`. **Not yet
   measured on a GPU** — see [specs/PLAN-CITY-LOOK.md](specs/PLAN-CITY-LOOK.md).
4. **Meshes and dents:** simplified meshes compacted (they kept every vertex); a blast dents the
   nearest four cars, not every car in range; dents recompute only the moved vertices' normals.
5. **No mid-run shader compiles:** effect materials pooled, traffic models compiled in the
   background as they load.
6. **Ultra:** full-detail cars only near the camera, and the **reversed depth buffer**, which
   restored early-Z (GPU p50 18.4 → 7.6 ms at Ultra). See [rendering.md](rendering.md).
7. **Bake-side precomputes:** the graded ground raster (a physics tile is a copy, not thousands of
   samples) and KTX2 imagery twins (no JPEG decode or mipmap pass on the frame a tile arrives). See
   [terrain.md](terrain.md).

8. **Driving hitches, 2026-12-25** (M4 Pro, 25 m/s along the spine). Standing still hid three stalls:
   physics read the whole world again whenever a street arrived (300 ms; `catalogue` now reads only what
   is new), the ground mask asked GL for its clear colour (60 ms, five times a second), and a car park
   was laid out in one go (seconds). `DRIVE=1 node probes/stays.mjs` is a drive that shows them: run
   it after anything that streams.

9. **The far world, 2026-12-26** (`world/farworld.ts`, `far.worker.ts`): trees and buildings were made near the eye,
   on the main thread, and a car over 40 m/s got there first. A worker now lays out the woods to 6 km and plain
   buildings to 3.2 km; what is near takes over in place. `probes/lateness.mjs` measures how far ahead
   each class stands at a given speed: run it after anything that builds. Numbers and options in
   [specs/PLAN-NEVER-OUTRUN.md](specs/PLAN-NEVER-OUTRUN.md). `?knobs=NAME:value,...` in the address sets tuning
   knobs for one page before the world is built, for a comparison of one that is read only then.

## What is left

Measured and not yet fixed, roughly by size: water merging a whole look-bucket when a cell arrives;
replanting a kilometre of woods dropping trees from the collision grid one at a time; render CPU from
hundreds of draw calls (traffic is a draw per part per car: instance it); the pyramid's update on a
tile landing; physics steps with thousands of bodies; `traffic.tick` visiting every car each frame.
Memory: nothing streamed is unloaded yet, and several files load whole
([specs/PLAN-MONOLITHS.md](specs/PLAN-MONOLITHS.md)).

The full log, with every measurement and the things that did not help, is
[specs/PERF-RIG.md](specs/PERF-RIG.md).

## What stops a frame (2026-12-26)

Found by timing every WebGL call of a drive through dc-core (a call that takes over 4 ms is waiting for something),
WebGL, M4 Pro, 22 s along the spine: 96 frames over 80 ms before, 7 after; p99 286 ms, now 84.

- **One big mesh changed a little.** A strip of road sinks the ground under it. Where a map has no pyramid that
  ground was one mesh, and each strip sent its whole 20 MB index again: 60 to 110 ms, 62 times.
  `world/sheettiles.ts` cuts it into tiles; `dropTriangles` edits an index in place.
- **Resizing the canvas**: 350 ms, each time `auto` detail took a step in resolution. The canvas now stays at the
  screen's size and the post chain's targets shrink (`visuals/scenesize.ts`: ask it, not the renderer, for the size of the scene).
- **Throwing a pass away** throws its shaders away: a detail level that toggled reflections compiled the
  whole chain again, a second in all. Passes are kept (`chainKept` in `main.ts`).
- **Asking the GPU a question** (`getExtension`, `getProgramParameter`) waits until it has caught up. Ask at start-up.

## What fills the page's memory (2026-12-28)

**Read the heap after a collection.** The reading in the tab climbs past 4 GB while garbage waits to be collected and
falls back by itself; a second tab with the game open adds its own. What the page really holds is what is left after a
collection: for DC Beltway at full detail about 1.7 to 2 GB, some 970 MB of it vertex and texel arrays.

**A copy of what the card already has.** three.js keeps every array it uploads, to send again if the WebGL context is
lost. Under WebGPU a lost device reloads the page, so nothing asks again: `visuals/release.ts` empties the arrays of far
houses, far woods and the ground's texture arrays as each reaches the card (a layer never yet in view keeps its copy
until it is). Only for what nothing reads later: the road and the terrain are asked by rays, `far-roads` rewrites its
index, a palette change rewrites the houses' `color`. The WebGPU layer itself keeps an upload only where it may have to
convert its layout. Tree heights are half floats (`lod/halffloats.ts`): quarter metres up to 63 fit exactly.

**Draw work that was done over and over.** Two finds from a sampling profile of the Beltway drive (`new Profiler(...)`,
which needs the header `document-policy: js-profiling`): ways that cross several tiles were built once for each tile
(`once()` in `world/scene.ts`), and groups that never move had their matrices worked out every frame
(`visuals/still.ts`). With those and nearer reach for wires, sidewalks and parking paint, the same drive at 30 m/s went
from 50 to 60 fps, and from 18.5 to 14.8 ms of processor time a frame.

## What is let go of again (2026-12-28)

Everything the pump built round the eye used to stay. After five jumps across the Beltway the scene and the card held
twice as much as on a fresh page at the same place, and the script's part of a frame took twice as long.

**One rule, for every kind** (`world/keeping.ts`). A builder does not know when its work goes. It says to the hold of
its unit what it hung where (`hang`) and what else it changed (`also`), and nothing more. A unit goes when it is
further than `KEEP_M` (700 m, from its edge) from the eye *and* from the player or his car, and has been for `KEEP_S`
(6 s), and the pump would not build it again at once, and no road work is under way. The longest unseen goes first, last
thing undone first, in steps, for no more than `KEEP_MS` (1 ms) a frame. Then the unit is as unbuilt as it was before,
and the pump builds it again when somebody comes back. All three are in F6 → perf; `KEEP_M` 0 keeps everything.

**To put a new kind under it**, give its unit's key to `KEPT` in `world/scene.ts`, fetch the hold with `keep.at(key)`,
and hang things with `hang(hold, parent, object)`. Whatever else the builder writes down (a list, a grid, a lamp, a
collider) needs its `also`. Shapes are thrown away, counted if several share one; materials and textures are shared and stay.

**What the game changed is not the unit's to remember.** A broken post is known by its kind and place
(`game/world/proplist.ts`), a car that was driven off by its place (`world/parkedcars.ts`), and is put on whatever
is built there next.

**What is not under it:** bridges, the far world and the ground's tiles let go by rules of their own. The road *network*
of a tile (curves, stations, who meets whom) stays once it has come, since every other road is numbered and levelled
against it. It costs script heap and no frame time.

`probes/stays.mjs` goes to five places and back and says what stayed, by kind, against a fresh page. `HEAP=1` says which
code holds what is new, `CALLS=1` what the draw calls are of, `DRIVE=1` what driving costs.
