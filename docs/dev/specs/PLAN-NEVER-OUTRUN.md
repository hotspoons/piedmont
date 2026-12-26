# Never outrun the world

Status: milestone 1 built (2026-12-26). What is left is in [What comes next](#what-comes-next).

The rule to hold: at any speed there is road surface, ground, and at least a simple form of every building
and tree in view ahead. Detail comes on approach, with no line or strip where one level ends, and none of it
costs a long frame. Cars pass 90 m/s here and aircraft are coming, so the target is 150 m/s and any direction.

## How it is measured

`probes/lateness.mjs`: load a page fresh, then

```js
await lateness({ speed: 90 })                      // along the spine, 2 m over the road
await lateness({ speed: 150, line: true, up: 60 }) // straight across the map, as an aircraft
```

The probe moves the eye itself, so a run repeats. Four times a second it asks `site.presence(x, z)` along
the way ahead for the first place where a class is missing, up to 2 km. `presence` says 0 (nothing), 1 (the
simple form) or 2 (finished) for road, building, tree and furniture. It reports, per class and level, the metres
ahead that are complete (10th percentile and median) and the metres travelled with something missing in the next
200 m, with frame times, long tasks and the longest building slices. `?knobs=FAR_WORLD:0` in the address
runs the same build the old way, for a comparison in the same minutes on the same machine.

## Where the time went

| Class | Before | Why it was late |
|---|---|---|
| Trees | planted on the main thread, a lattice cell at a time, 3 ms a frame | about 28 µs a cell in the browser, so some 3,000 cells a second. The 1.4 km ring needs 8,500 a second at 90 m/s and 14,000 at 150 |
| Buildings | one 500 m cell at a time in the grading queue, behind the roads | the walls are made in a worker already, but the cell waits its turn, then for its doors, windows and signs. Nothing was asked for beyond `STREAM_BUILD_M` (350 m) and the travel cone |
| Roads | graded, meshed and painted on the main thread, first in the queue | keeps up along a road. Across country at 150 m/s it does not |
| Furniture | last in the queue | late from 90 m/s |
| Ground | tiles with parents that stay until the child is there | not late |

Fetching and decoding are not the limit: a tile's pack is 400 to 880 KB, of which height and canopy are 370, and
decodes in about 11 ms. The queue is: one thing at a time, on the thread that draws, with only the finished form to
show for it.

## The options

Measured with the game's own generators under Node on this machine, and in Chrome on an M4 Pro.

| Option | Speed | Bytes per km² | Code | Verdict |
|---|---|---|---|---|
| **The same TypeScript in one more worker**, from the tiles already shipped | a 240 m tile of single trees 3.9 ms (worst 10); a 500 m cell of plain buildings 23 ms (worst 52). At 150 m/s all of it is about 15 % of one worker | 0 new (canopy is about 41 KB, footprints about 50 KB, both shipped) | none: near and far call the same functions | **chosen** |
| Trees baked as records | nothing to compute; a fetch instead | 434 KB as drawn, about 109 KB packed to 8 bytes a tree | the planting rule in Python as well, or the TypeScript run under Node by the bake | no: 3 to 10 times the download to save 4 ms off the main thread, and every map would need a bake |
| Building meshes baked | no compute | about 2.8 MB for the plain form | massing, strip malls, facades and footings in Python as well | no: 50 times the footprints |
| Generators in Rust, as WASM | perhaps 2 to 4 times faster (an estimate, not measured) | 0 | a second copy of every generator, to be kept in step | no: the worker is idle 85 % of the time at 150 m/s, so it buys nothing now |
| GPU planting | no CPU | 0 | species, stand and street-tree rules in GLSL and WGSL as well | no: the buffers are not what is slow |

A Python port has the same fault as WASM: two generators that must agree to the centimetre, for a tree that moves when
the near one takes over is seen. If baking is wanted later (a phone that cannot spare a worker), run the TypeScript
under Node at bake time; it is pure and already runs there.

## What was built

One worker (`world/far.worker.ts`) reads the finest height and canopy tiles for itself, whatever level the terrain is
showing, and makes two things. The main thread wraps the buffers it sends back.

- **Woods to 6 km** in three levels (`world/farwoods.ts`): every tree as a card to 1.5 km, then one for four to 3 km,
  then one for sixteen, the tallest of them drawn wider. Each tree changes level at its own distance in the vertex
  shader, so there is no line. They wear the same photographs as the near cards.
- **Plain buildings to 3.2 km** (`world/buildingsites.ts`, `massing.ts`): the walls and roofs of the finished
  building, without its doors, windows and signs, until the finished cell stands.

Which tree stands where is one rule (`flora/lattice.ts`, `flora/choose.ts`), used by both planters. The careful planter
now works to `TREE_FINE_M` (650 m) and takes a tile over only when it has decided every cell of it, so nothing
moves when it does. If it forgets one because a road arrived, the far tile stands in until it is done. The worker is
told of roads, footprints, car parks and streams as they are laid (`world/keepout.ts`), so a wood seen from a mile off
does not have a tree in the carriageway.

No map needs baking again. Without workers, or with `FAR_WORLD` 0, everything is as it was.

## Before and after

Chrome on an M4 Pro, WebGL, detail high, 2571 x 1245, other tabs drawing on the same card (so frame times are for
comparing the two columns, not to be quoted). Each row is the same build twice, minutes apart: with `?knobs=FAR_WORLD:0`, and as it ships.
"Missed" is metres travelled with something of that class wholly absent in the next 200 m.

| Run | Metres | Buildings missed | Trees missed | Buildings ahead, p10 / median | Trees ahead, p10 / median | Frame p50 / p95 / p99, ms |
|---|---|---|---|---|---|---|
| crofton-world 30 m/s | 1350 | 235 → 17 | 331 → 17 | 0 / 650 → 2000 / 2000 | 75 / 1300 → 2000 / 2000 | 23 / 37 / 72 → 20 / 33 / 49 |
| crofton-world 60 m/s | 2700 | 545 → 46 | 1115 → 46 | 0 / 450 → 1183 / 2000 | 0 / 275 → 1098 / 2000 | 30 / 52 / 102 → 36 / 57 / 107 |
| crofton-world 90 m/s | 3000 | 2239 → 59 | 1940 → 82 | 0 / 0 → 881 / 2000 | 0 / 25 → 833 / 1960 | 31 / 47 / 88 → 33 / 58 / 114 |
| crofton-world 150 m/s | 3000 | 2802 → 91 | 2802 → 129 | 0 / 0 → 865 / 2000 | 0 / 0 → 782 / 1821 | 39 / 69 / 114 → 41 / 68 / 125 |
| crofton-world 150 m/s across country, 60 m up | 3000 | 2356 → 84 | 2888 → 122 | 0 / 0 → 1575 / 2000 | 0 / 0 → 1075 / 2000 | 32 / 49 / 109 → 44 / 119 / 195 |
| dc-core 30 m/s | 1056 | 113 → 0 | 24 → 0 | 0 / 525 → 291 / 632 | 259 / 637 → 291 / 632 | 46 / 122 / 254 → 35 / 57 / 115 |
| dc-core 60 m/s | 1056 | 531 → 64 | 94 → 64 | 0 / 0 → 241 / 555 | 50 / 494 → 241 / 555 | 53 / 119 / 298 → 82 / 299 / 555 |
| dc-core 90 m/s | 1056 | 846 → 63 | 131 → 63 | 0 / 0 → 230 / 553 | 50 / 500 → 207 / 529 | 61 / 257 / 336 → 45 / 144 / 227 |
| dc-core 150 m/s | 1056 | 877 → 94 | 89 → 87 | 0 / 0 → 0 / 486 | 50 / 437 → 125 / 486 | 51 / 262 / 368 → 62 / 326 / 613 |

"Ahead" stops at 2 km or at the end of the road, which in dc-core is never far. What is still missed is the first second or two of a
run: the probe sets off six seconds after the world opens, before the first tiles are in.

**Not better yet.** Finished buildings, roads and furniture are built as before. Roads along the spine are missed nowhere
in crofton-world; straight across country 700 to 900 of 3000 m have a gap in the next 200 m. Furniture is
missed for 900 to 1400 m of 3000 at 90 m/s.

**Repeats.** One run differed enough to be run again: finished buildings at 30 m/s in crofton-world came later in the
first pair (235 against 753 m) and the frame at 60 m/s in dc-core was worse. Two more pairs did not show either: finished
buildings 240 and 226 m without, 224 and 234 with; frame p95 142 and 114 ms without, 155 and 102 with. Buildings
and trees held in every repeat (missed 15 to 46 m, and 26 to 61). Across country a second pair gave 2314 → 154 m for
buildings and 2656 → 192 for trees, frame p95 152 → 159.

**Its cost.** The worker spent 7.5 s on 571 wood tiles and 1.0 s on 149 building cells over a whole load; wrapping what it
sent took the main thread 22 ms in all, 0.2 ms at worst. Drawing 434,000 cards and 149 cells from 60 m up added
4 to 9 ms to a frame of about 40 (three readings, a busy card).

The first baseline of the day, before any change, agrees for buildings, roads and furniture. Its tree figures were
too low: the probe then asked the canopy at the point rather than at its cell. The tables use the corrected one.

## What it does not do

- A site whose raster is split into flat tiles (no pyramid), and one with adjustment areas in use, get plain buildings
  but not the far woods: the worker does not know their canopy.
- The far cards cast no shadow. Nearer than `SHADOW_REACH` the careful planter's do, as before.
- A tree may stand in a stunt fixture until the careful planter gets there.

## What comes next

In this order, each held against the same runs:

1. **Roads across country.** Built, not yet measured: the worker lays a plain ribbon for every road of a cell
   (`world/farroads.ts`), and each stretch goes when its finished road is drawn. Seen in WebGL on crofton-world only.
   Still to do: the runs before and after, WebGPU, dc-core, and a map that streams vector tiles. The page also waits,
   up to five seconds, for the far world within 700 m before the first frame; what that costs a load is not measured.
2. **Long slices.** The finishing of a dense city block (up to 370 ms in one piece in DC): cut it up or move it.
   Part of that figure was waiting for a worker, which a slice counted as work until `Budget.waiting`; measure it again.
3. **The near planter** adopts the worker's trees and only checks them, giving back most of its 3 ms a frame.
4. **Furniture** at speed: poles and signals as a simple form, or skipped beyond the distance they can be seen from.
5. **Letting go.** Finished cells are never unloaded. With a plain form to fall back on they can be.
