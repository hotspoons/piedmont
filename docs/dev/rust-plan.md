# From two versions to one: the plan

The Rust engine becomes the only version: as an app on macOS and Windows, later Linux, and as a page in the browser (WebAssembly and WebGPU, from the same source). The web game in `apps/game` is the model until then.

- **What is there and what is missing**, feature by feature, with sizes and files: [rust-parity.md](rust-parity.md). That table is the tracker. This file says in what order, by whom, and what must land twice.
- **Ideas for afterwards**: [wishlist.md](wishlist.md).

## Rules

1. The TypeScript game is frozen (the owner, 31 December 2026): nothing goes into it any more, fixes neither. Its editor stays in use until that runs on the Rust engine; then both are deleted.
2. Nothing has to land in both. The table "Must land in both" below is history.
3. A row in rust-parity.md changes in the same commit as the fact.
4. A feature is ported when the same place, hour and weather look and behave the same in both, side by side, or better in Rust; when it holds on every map by rule; and when its cost in time and memory is known.
5. Games in TypeScript run in both without a change. What a game can touch in the web version it can touch in Rust.
6. 60 pictures a second on the reference Mac, and no step of loading that holds up a picture. The test `a_tile_is_no_more_work_than_it_was` (`view/src/dress.rs`) counts what is looked at to make one tile, by who makes it, and fails when that grows or when one step goes on too long; new makers call `files::looked` where a map can make them slow.
7. Everything is a prop: vehicles, houses, rooms, trees, signs, roads come from makers that a plugin or a game can replace, in Rust, WebAssembly or TypeScript ([makers.md](makers.md)). A generator is a function from data to data and reaches into nothing.

## Must land in both (history: over since 31 December 2026)

| What | Web | Rust |
|---|---|---|
| Rain as thin, faint threads | live | in |
| Nobody jumps clear of a car unless a game asks | live | in |
| Engines that start forwards, new traffic engine sounds | live | in |
| Small ring that fills on every long press | live | in |
| Route over the whole road graph, over bridges, found again on the way | live | in |
| Map without walls; tap marks, hold teleports | live | in |
| Held after a jump until the finest ground is solid; safety net for whoever is under the ground (`game/world/firmground.ts`) | live | in (`engine/net.rs`) |
| No edge of the world: what flies is never put back, one drives on over the ground round the map, and only a game that sets `bounds` has an edge | live | in (`engine/net.rs`, `engine/outer.rs`; `app/tests/edge.rs` flies 30 km out over each side) |
| Map names from `sites/index.json` | live | in |
| Hold "next vehicle" for a new one | live | in, with the web's distances; what is free is judged by the vehicles' own boxes |
| Left trigger opens no map | live | in |
| No separate first person mode; the view key does it | live | to do, with first person in the car |
| Animals bite, graze and leave heaps (controls-port.md, "Animals") | live | to do, for whoever is free first |
| The headlight switch goes with the vehicle it was pressed in; another or a new one follows the night | live | in |
| Tires on dry road from recordings; their pitch by slip, speed and load | live | in |
| Signals, car parks and all else keep up with the ground as it loads | queued | to check, then as in the web |
| No edge of the world; only a level's `bounds` | live | in |
| Built nearest first after a jump, squares of 250 m | ready, waits for a look on a real card | to check |
| Turns barred over several edges, in routes | later | to do |
| What is fired never meets the body it comes from | live | in: `engine/arms.rs`; `engine/tests/arms.rs` fires every rail of every armed craft, standing, fast and turning |
| A jump to a pin on a bridge ends on the bridge | later | later |
| Trees, poles, barriers and railings that break by one rule | in | `engine/wreck.rs`; what cannot move sends a vehicle over end over end |

## Order

Each wave ends with a Mac and a Windows build from one commit, measured on a real card.

**1. What the player meets in the first minute.** Letters of the HUD; ends of streets and junctions; the map; steps, doors, rooms and stairs; macOS menus and full screen; HUD; parked cars and car parks; signals and lots that keep up; first person in the car; choosing a game in the menu.

**2. The place looks lived in.** Rows of shops, their names, photographed walls, upkeep; undergrowth, shrubs, crops, litter; trails and railways; rocks, retaining walls, guard rails, masts, road signs; surveyed trees and measured species; stars, Milky Way; puddles and settled snow; lightning.

**3. Things to do.** Weapons in the hand and on vehicles, explosions, dents; things that break; people who fight and call for help; spells; pick-ups; levels and goals; races; stunts; boats at the shores, wake; the finish screen; rumble; the remaining sounds and volumes by family.

**4. What makes it whole.** Vehicles from `.glb` files; assets placed and corrections drawn in the editor; tuning panel; detail levels and the governor of the frame rate; rebinding; search; bounced light and reflections of the street; real weather; air traffic, off unless chosen; styles; captured places.

**5. The switch.** The browser page of the Rust engine takes the web game's address when no row in rust-parity.md of waves 1 to 4 says "Missing", every "Partly" was accepted by the owner, and every built-in game was played through in both. The old page stays reachable for a while. The editor stays on the web engine until its views have moved to the Rust engine one at a time ([makers.md](makers.md), "The editor").

Beside the waves, never in their way: the ray traced renderer (opt in), worlds from Piedmont servers, sign-in.

## Who has what

| Part | Branch |
|---|---|
| Letters, ends of streets and junctions, steps, doors and rooms, macOS menus, HUD; makers; merging; builds | look/rust |
| Map and routes; then things that break; then weapons and explosions | look/rust-people |
| Places: wave 1's parked cars and car parks, then wave 2 | look/rust-places |
| Ray traced renderer | look/rust-rays |
| Tuning panel: dead values out, live ones in Rust | look/rust-tune |
| Stars, Milky Way, lightning, puddles, settled snow, wet film | look/rust-sky |
| Levels, choosing a game, races, stunts | look/rust-games |
| Close up, driving and on foot: kerbs, pavements, asphalt, concrete, cars; worn where life wears it, polished where it shines | look/rust-close |
| Water: sea, rivers, streams; boats on the drawn waves | look/rust-water |
| Fixes in the web game | look/animals |
| Maps and their data | look/bridges |

Not given away yet: `.glb` vehicles and placed assets; real weather and air traffic; dents, wake, rumble, sounds; rebinding, search, detail levels.
