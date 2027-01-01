# Traffic, levels and the game layer

Everything that turns a drawn world into a game: the simulation (traffic, actors), levels and
their programs, races, game mode and its menus, the finish screen, and audio. All of it lives in
`apps/game/src/game/`.

## The simulation: one ECS world

`game/actors/actorworld.ts` is one **bitECS** world on a fixed 20 ms step, separate from the scene:
it is about what things are and do, and runs whether or not anything is drawn, so a probe can step
ten thousand vehicles headlessly. The renderer calls `tick(realSeconds)` and it runs as many steps
as that buys, capped. Programs reach it as `api.world` and `api.actors`.

## Traffic

| Module | Role |
|---|---|
| `game/world/zones.ts` | traffic zones: a polygon with a density (0 empty … 1 stationary, converted to vehicles per km per lane by `vehiclesPerKm`), an optional maximum to roll between, an obey rate and a speed factor. Separate from adjustment areas on purpose: a zone is a fact about a game, an adjustment about the world |
| `game/traffic/trafficplan.ts` | pure: road chains + zones in, car placements out. Even spacing (1000 / density metres), jittered, not a Poisson draw, which clumps at low density and never packs at high |
| `game/traffic/network.ts` | pure: the roads and the junctions the bake found, joined into one network. Where each stop line is, which ways on there are, the curve a car drives through the junction, and which curves cross |
| `game/traffic/drivers.ts` | pure: the driving. The **Intelligent Driver Model** (Treiber, Hennecke & Helbing) with a personality per driver; who may enter a junction (lights, stop signs, right of way, no stopping in the box); lane choice and lane changes (MOBIL); going round parked cars; turning round at a dead end. Adapted from [slop-newyork](https://github.com/mrdoob/slop-newyork) (MIT, licence beside it) |
| `world/signalclock.ts` | what a traffic light shows and when. The lit lenses and the drivers both ask it, so nobody runs a red you can see |
| `game/traffic/streetcar.ts` | the everyday car: the bodies parked at the kerb, finer near the eye, with turning wheels, running lights, brake lights and indicators |
| `game/traffic/loosecars.ts` | a parked car that is hit. Parked cars are slots in an instanced batch with a fixed box each; one that something is about to run into gets a 1.5 t body instead, a tenth of a second ahead, so the hit is between two cars. Moved, shot or blown up, it leaves the batch and is drawn as a traffic car, dents included; missed, it is a parked car again. Works without traffic. `PARKED_LOOSE_MAX` at once; past that the furthest goes back to its place |
| `game/traffic/traffic.ts`, `signals-ecs.ts` | the ECS components, the seeded random numbers and the older signal vocabulary programs use |
| `game/traffic/trafficsets.ts` | which vehicle builds a jam is made of, and in what shares |
| `game/traffic/trafficlayer.ts` | the glue: per car an ECS entity (Transform, Vehicle, OnRoad, Driver), a position along a chain, a cloned model fitted to its chassis, and a kinematic body moved each frame so the player can hit it |

The ECS frame is the site's (x east, y north, metres, yaw anticlockwise from east); three's is
x east, y up, z south, so every sync line has a `−y`. Hits are graded (`api.traffic.hit`,
`onHit`), and a blast wakes every car in reach first so it can throw them. Far cars draw a
simplified model and are detached from the scene graph; model programs compile in the background
as they load (`TrafficLayer.warm`).

A level runs traffic when its `simulations` contains `{ kind: "traffic", set?, density?, max?, seed?, blind? }`
(blind drivers brake for nobody: a pile-up).

**Every other world has everyday traffic.** `TRAFFIC_ROAM` is cars per kilometre of lane within
`TRAFFIC_ROAM_M` of the player, never more than `TRAFFIC_ROAM_MAX`; the same cars are put back out of
sight ahead when they are left behind, so the count, and the cost, does not grow with the map. It needs
nothing from a level: any world with roads and `manifest.intersections` has it. 0 turns it off.
`TRAFFIC_DENSITY` lays a fixed density over the whole world instead.

`test/drivers.test.ts` drives every kind of junction with several seeds and fails if two cars touch,
if one touches a parked car, or if anybody is stuck. Use more than one seed: a gridlock depends on who
meets whom.

## Levels

A level document is defined and validated by `services/worldeditor/levels.mjs` (`LEVEL_KEYS`, `validate`)
and loaded by `game/world/level.ts`. Its keys: `id`, `world`, `name`, `mode`, `start` (a point id),
`bounds` (`[west, south, east, north]` in site metres: the players stay in there; without it the world has no edge),
`player` (`{ vehicle, profile }`), `recoverRepairs`, `program`, `preset`, `defaults` (time,
weather, season), `order`, `home`, `launch`, `next`, `onFail`, `placements`, `splats`,
`simulations`, `scenario`. An unknown key is a warning, not an error.

A level **sets things on a world that is already loaded**; naming a different world is an error,
not a silent reload. The look resolves in three layers: the world's `tuning.json`, then the level's
preset, then its `defaults`. The validator's vocabulary for scenarios (facts a condition may read,
actions an event may take) is served by `GET /api/levels`, so the Stage panel shows exactly what the
validator accepts. `level_vocab` over MCP gives the same and more.

## Programs

A program is TypeScript under the editor's `programs/` (stored on the volume, not in this
repository), default-exporting `defineGame({ setup, update, teardown, finishScreen })`. The API is
`GameApi` in `game/session/program.ts`; the user-facing tour is
[docs/guide/programs.md](../guide/programs.md).

- **Compiling:** the Program pane compiles in a TypeScript worker; the world editor serves compiled
  JavaScript (`?js=1`), and a Cloudflare deploy ships it precompiled under `api/programs/`.
- **Loading** (`game/session/programload.ts`): every bare specifier the API allows
  (`@apex/program`, `@apex/races`, `@apex/zones`, `@apex/actors`, bitecs...) is rewritten to a blob
  module that re-exports the page's live module, so a program sees the same ECS the game runs, not
  a second copy.
- **Declarations** for the editor's type checking and the MCP `program_api` tool are generated:
  `node scripts/gen-program-types.mjs` writes `apps/game/src/generated/program-types.json`. Run it
  after changing the API, or the editor reports the new method as missing.
- **Dry run:** the same loader, against a stub host, for five seconds; every call is inert where
  there is no host (no audio, no screen), so a program can be checked headlessly.
- Every restriction a program makes (`api.ui.*`) ends when it stops (`policy.reset()`).

## Races and stunts

`game/race/races.ts` holds the model: gates as oriented lines crossed from right to left of
`a→b`, ordered into circuits (laps) and stages, with penalties and wrong-way detection;
`racerun.ts` tracks a run and `raceworld.ts` draws the rings and gates. A race starts when the player
drives into its ring. Stunt fixtures (`game/stunt/`) import the piece definitions from
`@apex/stunt-pieces` and add the one thing they lack: standing them anywhere, at any angle, on real
ground, linked back to the road by Bézier ramps, with the road under them hidden.

## Game mode

The page has two interfaces over one settings store, one input map and one policy
(`game/session/gamepolicy.ts`):

- **Which view:** `ui=game|dev` in the address, else the player's remembered choice, else a
  production build is a game and the dev server is a workbench (`resolveUiMode`).
- **The Escape menu** (`ui/gamemenu.ts`) is built on the engine's `MenuStack`; screens are data,
  and `main.ts` implements the host over the viewer's real state. The menu pauses the car, the
  traffic, the physics and the program's clock; the renderer and sky keep going.
- **Settings** (`game/session/gamesettings.ts`): audio levels, key and pad bindings by action
  (`ACTIONS`, `DEFAULT_KEYS`, `DEFAULT_PAD`), gamepad, rumble, units, the view, physics. Setting ids
  that a program may hide are a closed list (`SETTING_TABS`, `SETTING_CONTROLS`), so a typo is an
  error, not a control that quietly stays.
- **Input** (`game/move/gameinput.ts`): hotkeys arrive by DOM event through `input.actionOf(code)`,
  so rebinding changes what the switch does; pedals, sticks and menu edges are polled once a frame.
- **Ways of getting about** (`game/modes/`): one table, `registry.ts`; a row names a motion model
  (`motion.ts` legs and wheels, `air.ts` over the flight models in `game/move/transport.ts`), a figure
  (`figures.ts`), its size, camera and keys (`SCHEME_ACTIONS` in `gamesettings.ts`). `place.ts` puts a
  mode where there is room, `collide.ts` asks the physics world, `player.ts` runs it. The car keeps its
  own physics. A world turns modes off with `look.modes` in its `tuning.json`; the `MODE_*` knobs
  override it

**The finish screen** (`ui/finishscreen.ts`) holds the world still, draws the last frame once into
a small blurred texture, and then renders only that quad and a turntable of the car as it is (paint,
dents) or a stand-in figure. Its shader programs compile with `compileAsync` before the swap, so
opening it is not a hitch. `probes/finish.mjs` checks it end to end.

From a console or the bridge, `piedmont.chrome` (mode, policy, settings, input, menu, HUD, pause,
teleport) and `piedmont.finish` expose all of this.

## The map and the HUD

`game/map/` is one map at two sizes: in the corner it follows the player, opened it is theirs to move and
`openMap` in `main.ts` holds the game still. There is no imagery in it. It draws the bake's own vectors.

| File | What it does |
|---|---|
| `gamemap.ts` | the page's end: the camera, pointer, keys and pad, and the few elements over the picture. It sends the worker one small message when something moved |
| `mapview.ts` | the tilted camera, both ways: ground to picture and back, and the WebGL matrix. Pure |
| `mapcells.ts` | a square of the bake as triangles, names and places. A square is a `vt/0` tile, a coarse `vt/<z>` tile, or a square kilometre cut from a map that comes whole. Pure |
| `mapsea.ts` | the sea and tidal rivers, traced in the heights of the terrain pyramid (or of the one height picture of a map without) |
| `route.ts` | the way by road over the traffic's `Network`, with the junctions made whole (`joined`: one-way exits and slip roads the bake lists no arm for). Pure |
| `mapcore.ts`, `map.worker.ts` | the worker: which squares, fetching, the route, and a picture when something changed |
| `mapgl.ts`, `mapink.ts` | the drawing: WebGL2 for ground, roads, bridges and blocks; 2D for names, places, marks and the player |

- The colours and widths of roads are `LINES` and `FILLS` in `mapcells.ts`. Which places get which picture is
  `PLACES` there; the pictures are `ui/gameicons.ts`.
- `MAP_LEAN` and `MAP_ZOOM` (F6, *what the readout says*) set the small map for a world.
- A program marks the map with `api.mark(id, at, kind)`. `kind` may be the name of a map picture without its
  `p-` (`lantern`, `crown`, `crate`, `home`...).
- `piedmont.map.stats()` gives the page's own milliseconds a frame and what the worker last said: squares,
  triangles, draw calls, milliseconds a picture.
- The sea and every tidal river are in no list of the bake. The map traces them in the ground's heights
  (`mapsea.ts`) by the rule the game draws the sea by (`world/channels.ts`), so they follow `WATER_LEVEL_M`, on
  every map and from any distance. A tile whose ground stays above the sea is never fetched.
- Coarse tiles carry the main roads, the water lines and the open water that shows at their scale. A tiled world
  baked before the open water was in them has no ponds or inland lakes from far out until
  `python -m piedmont_bake vectors <slug>` writes its coarse tiles again.

The HUD (`ui/gamehud.ts`) stands about the map: `--map-x`, `--map-y`, `--map-w` and `--map-h` say where the map
is, and the job in hand, the bars and the speed are placed from them. `ui/gamepics.ts` finds the picture for a
mode, a spell, a weapon or a mark, by id and then by kind, so a new one has a picture without anybody drawing it.

## Audio

- **The engine sound** is `@apex/enginesim` (engine-sim as a Web Audio node) on its own bus:
  `ENGINE_MASTER` × the player's master × engine volume.
- **Effects** (`game/audio/sfx.ts`): one `AudioContext` made on the first user gesture, a bus
  for each family (surroundings, weather, vehicles, weapons) under one, placed one-shots with equal-power
  panners, at most 28 of them and 20 loops, who gives way decided by `audio/voices.ts`. The player's mute is combined with
  the tab-hidden mute, never replaced by it.
- **The bank** (`apps/game/public/sounds/`, made by `pipelines/sounds` from a sound-effect model's
  takes and the owner's tire recordings) is organised by **slot**, named for what the game wants to
  say (`tire.squeal.loop`, `crash.heavy`, `gun.fire`...); `SOUND_SLOTS` in
  `game/audio/soundbank.ts`, and a test checks the shipped bank has every one.
- **Which clip:** `SoundBank.resolve(slot, scopes)` walks the thing's own document (a vehicle's or
  actor's `sounds`), then the world's overrides (`api.audio.override`), then the bank; the first
  scope that mentions a slot wins, an empty list meaning silence. An entry is a bank clip, another
  `slot:`, an `asset:<id>/<file>` upload, or a URL.
- **The tyres** (`game/audio/tyres.ts`, played by `carsounds.ts`) are mixed from the kind of slip, how much
  of it, the surface, the wet, the load and the speed.
- Not wired yet: `gun.hit.glass` has clips and no trigger.

## Further reading

[specs/GAME-MODE.md](specs/GAME-MODE.md), [specs/SOUNDS.md](specs/SOUNDS.md),
[specs/PLAN-RACES-TRAFFIC.md](specs/PLAN-RACES-TRAFFIC.md),
[specs/PLAN-TRAFFIC-AND-RAGE.md](specs/PLAN-TRAFFIC-AND-RAGE.md),
[specs/PLAN-GAME-PIPELINE.md](specs/PLAN-GAME-PIPELINE.md),
[specs/PLAN-VEHICLES-ACTORS.md](specs/PLAN-VEHICLES-ACTORS.md).
