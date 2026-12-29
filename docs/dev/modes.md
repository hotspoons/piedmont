# Ways of getting about

The car, on foot, a bicycle, a horse, a helicopter: each is a **mode**, and a mode is a row
made from a vehicle definition. How a player uses them is in [the guide](../guide/playing.md#ways-of-getting-about).

| File (`apps/game/src/game/modes/`) | What it holds |
|---|---|
| `registry.ts` | the rows, `offeredModes`, `nextMode` |
| `motion.ts`, `air.ts`, `boat.ts` | the four motion models: legs, wheels, air, boat. Pure functions of state, keys and world |
| `collide.ts` | the world a mode meets: sweeps against Rapier, the floor, water, soft ground |
| `place.ts` | where a mode is put when you change to it |
| `figures.ts`, `person.ts`, `rollers.ts`, `animals.ts`, `boats.ts` | the procedural models and their animation |
| `player.ts` | the one controller: keys to intent, steps the model, moves the figure and the camera |
| `rides.ts` | getting in, on and out; vehicles left standing |
| `wake.ts`, `boatsound.ts` | a boat's foam and spray, and its noise |
| `moorings.ts` | the boats lying at a world's shores |
| `api.ts` | the public surface |

A car (`drive`, and every vehicle on the `car` model) is a row with `motion: null`: its physics stay in `game/vehicle`.

## Adding a mode

A mode is a vehicle definition: a file in `game/vehicles/library/`, or anybody's in a world, the library or a program
([vehicles](vehicles.md), and [the guide](../guide/vehicles.md) for what is in one). `modeRow(id)` is the row made from it.
The menu, the tuning knob (`MODE_<NAME>`), the on-screen name, collisions, placement and the programs' API follow.

A new moving model of the engine's own is a builder in `FIGURES` (`figures.ts`). Model frame: +x forward, y up, +z right,
the origin on the ground (a boat's on the waterline).

## The motion models

- **legs**: goes where it is asked at the pace it is asked, turning to follow. `base` makes it four
  legs that lie along the slope. Swims, and hauls itself out on to anything up to 1.15 m over the water.
- **wheels**: a bicycle model with a grip limit; the hill pulls. Water deeper than 0.45 m stops it,
  and it can only back out.
- **air**: a stick-and-lever pilot over `game/move/transport.ts`. Wings, flapping wings, rotors and
  the two crafts that need neither.
- **boat**: afloat on `site.waterAt`, riding `site.waveAt`. See below.

**Water.** Drawn water has no modelled bed: the ground lies a few centimetres under the surface and the
depth is a guess from the outline (`world/waterindex.ts`). An outline can also run on over a bank that
stands above it. `waterOver` in `motion.ts` is the one place that turns this into a depth: the guess,
only where the water covers the ground. Use it rather than `waterAt(...).depth`.

## Boats

`boat.ts` is pure like the rest. The hull is three places along its middle (bow, amidships, stern): they are what
meets a pier, and what finds the bottom.

- **Height** is a spring on the water with gravity as the most that pulls it down, so a jet ski leaves a crest by
  itself. The drawn sheet is flat and only shaded as waves, so the heave is held to a third of the draft: more would
  stand a hull on the water. On the plane it may be 0.8. The tilt is the waves' own slope over the hull's length and
  beam, held so that the bottom's edge stays under.
- **Draught.** `draft` is how deep the keel hangs under the origin, as deep as a loaded hull does: rowing boat 0.25 m
  (its flat bottom 0.17), kayak 0.15, jet ski 0.31, motor boat 0.45. `SINK` in `boats.ts` lets each figure down so far. A test measures the figures against it.
- **`floor`** is an open boat's floor: how high over the waterline, how long and how wide. `dry` holds a tilted hull up
  as far as keeps the sheet from showing over it.
- **Steering** turns the bow, and the keel (`keel`) takes away the way it still has sideways: that is the slide.
  `plane` is the speed it gets up at, `lift` how far, `bow` how high the bow comes first.
- **`strokes`** makes it a paddle: thrust comes with `phase`, which also moves the oars and the arms. One cycle is one
  pull of both oars (`oars`), or a stroke on each side.
- **Aground** (`aground`) counts the water missing under the three places. A move that makes it worse is not made;
  along the shore and off it always may be. With the keel on the bottom, any key shoves it toward deeper water at under
  a metre a second, over dry land too, so nobody is stuck.
- **Under a bridge** `groundAt` is the deck, so `waterAt` says `under: true` and the hull believes the water.
- `overSide` is `besideRoom` for a boat: a pier or a bank within 1.3 m of the water's height, else the water.
- `waterRoom` finds the nearest water it can lie and turn in. `changeMode` says so when there is none within 300 m.

`Moorings` puts boats at shores **by rule**: the baked maps do not say where piers and slipways are. A square of the
map (110 m) has berths where water meets dry ground within 75 m of a road and there is 60 m of open water off it, so not in a park's
pond (a bridge is no shore, and none lies under one); what lies there comes from the square's
own number, so it is the same every time. `MOORED_BOATS` (world scope) says how many. They stand in `LeftVehicles` as
`moored`, which its limit of twelve leaves alone.

## Vehicles an author puts down

A point of the kind `vehicle` in `points.json` names a mode with a `board` in its `vehicle` field: the Points tab and
the MCP tool `point_add` both write it. `tickPlaced` in `main.ts` puts it out when the player comes within 400 m, and
tries again until the ground or the water there is loaded.

## Which modes a world offers

A world's `tuning.json` may turn modes off; what it does not mention is offered.
The world editor's **Getting about** group writes this: the definition's `look.modes` is checked in
`services/worldeditor/worlds.mjs` and copied into the site by `Store.applyLook` on every save, so a
hand-written `modes` is replaced the next time that world is saved.

```json
{ "version": 1, "values": {}, "look": { "modes": { "jet": false, "ufo": false } } }
```

`values` must be there, even empty, or the file is not read. The tuning panel's knob for a mode has the
last word in that browser (1 always, -1 never, 0 the world's choice). A running program's
`api.modes.offer([...])` replaces both until it stops.

## Getting in and out

A **ride source** answers "what have you got within reach of here", and the nearest answer wins. The
sources are in `rideSources` in `main.ts`: the player's own cars, parked cars, and vehicles left
standing (`LeftVehicles`). A new kind is a new source.

- A parked car is claimed for good (`LooseCars.claim`): it leaves the parked set and its place stays
  empty until the world is rebuilt. It becomes an `OwnCar` with its own model and paint.
- A car in the **traffic** can be taken while it goes no faster than 2 m/s (`TrafficLayer.within`), and
  drivers stop for somebody on foot in their way. `TrafficLayer.claim` hands over the car itself with its
  dents, and keeps its place among the drivers for another that comes on to the road out of sight. Whoever
  drove it gets out on the driver's side and runs (`turnedOut` in `main.ts`): an ordinary person of the
  crowd, gone when far away. The `enter` event says `traffic: 'driven'`, or `'empty'` for a wreck.
- `besideRoom` finds where a person stands on getting out: beside, behind or in front, with a clear
  sweep from the seat, at the same level, never in deep water or indoors. With no room it says so and
  the player stays in. Above 3 m/s, or in the air, it refuses.

## Lamps

`game/vehicle/lamprig.ts` is the car's lights, usable by any body. One rig is lit at a time, and
switching vehicles does not add real lights, so no shader is rebuilt.

## The public surface

`api.modes` in a program and `window.piedmont.modes` in the page are the same `ModesApi`
(`modes/api.ts`). This is what other code may hold on to; the rest of the folder may change. Places are in
the site's frame: x east, y north, `yaw_deg` counter-clockwise from east.

| Call | Does |
|---|---|
| `current()` | the mode now; null in the free camera |
| `offered()` | what Tab goes through |
| `set(id, at?)` | change to a mode, here or at a place; null is the free camera. Works for modes that are not offered |
| `offer(ids)` | offer only these; null gives the world's list back |
| `keys(on)` | false: Tab, V, B and the menu do not change the mode; G still gets in and out |
| `lock(on)` | the player may not change mode, nor get in or out |
| `enter()`, `exit()` | what the G key does; false when it could not |
| `place(id, at)` | leave a vehicle standing there; returns its number, 0 when it cannot |
| `remove(n)` | take that one away again, if nobody is in it |
| `on(kind, fn)` | `enter`, `exit` or `change`; returns the function that stops listening |

What a program offers, locks, places and listens for is undone when it stops.

## Controls

`SCHEME_ACTIONS` in `game/session/gamesettings.ts` says which actions each `scheme` owns. Where a scheme's
own action shares a key or a pad button with a common one, the scheme's wins (`GameInput.ownPad`). A new
scheme is a row there, a branch of `GameInput.intent`, and a group in `ui/bindinggroups.ts` for the controls page.

- **Y** is `enter` and `recover` on one button: `DoorButton` in `game/move/doorbutton.ts` answers a press
  on release and a hold after 0.7 s. `doorOrBlow` decides on foot, once, as it goes down.
  Bound to two buttons each acts at once.
- **`GameInput.claim(who, codes)`** gives buttons to one thing: no action hears them until it is over, and
  a button still down then stays nobody's until it is let go. A program's menu and the door use it.
- **A changed default** reaches a saved pad only where the player had the old default (`movePad`,
  `PAD_VERSION`).

**Speed**: an air row's `start` (m/s when handed over in the air), `spool` (the lever's rate) and `turnG` (how hard it turns at full
stick, as far as its wings carry it), and a craft's `thins` (drag that falls with height). `move/speedfeel.ts` is what speed does to the view,
for a car or a craft alike, from 45 m/s. `roar` on a row gives it a jet's noise (`audio/roar.ts`); `state.lit` is the burner.
`ui/modehints.ts` is the line shown when the player gets in.

**The stick**: with `motion.stunts` on an air row the stick is the ailerons and the elevator themselves (`direct()` in
`modes/air.ts`): over is a rate of roll for as long as it is held, let go the bank stays, back is g along the wing's own
up. No button asks for a roll or a loop, and nothing levels it. Without `stunts` (what flaps) the player asks for a bank
and a slope and it levels by itself. `state.heading` is what the view from behind follows through a loop. The throttle in the air is `Intent.fwd` alone and the pad's shoulders are `Intent.turn` alone:
`padlayout.test.ts` goes through every flying mode for it.

**Guns and rockets**: `guns` on a row gives an aircraft its muzzles and `rockets` its rails, and `cone` how far they follow the view. A vehicle
without any has the driver's own gun (`game/powers/armout.ts`, [powers](powers.md)). The seats it can be
held out of are in `gunSeat` in `main.ts`.

**The view from behind** goes through `chaseLook` and `upLimit` in `game/move/chaselook.ts`.

## Known limits

- On a horse a gun is fired from the hand with X, and no arm is shown.
- A reload puts you back in the world's default car.
- Only the car and the boats have engine sounds.
- Waves do not move the drawn water up and down, so a boat in a swell tilts more than it rises.
- A boat left standing is solid where it was left, and does not drift.

## What goes into a car

`modes/gear.ts`. A vehicle whose definition says `fits` goes into a car with whoever wears or rides it: `tickRide` offers them
the cars, `boarded` stows it (`CarGear`, a list for each car, kept while the car exists), `getOut` never puts anything on, and
`openGear` lists it beside the car. The list is a `ProgramMenus` of the engine's own (`ownMenu`), so it has the same rows, keys
and buttons as a game's. To give the list more to do, add rows in `gearRows` and what they do in `openGear`.

## What stands about is knocked over

`game/modes/knock.ts` has the arithmetic: who is about to be reached, what a blast gives, and an attitude out of a body and back.
`LeftVehicles` (`rides.ts`) uses it for whatever was got off, `StoodCars` (`game/vehicle/stoodcars.ts`) for the player's cars.

- Standing, each is a body nothing can move, and costs nothing. A mover that will reach it within a tenth of a second, a blast or a
  round gives it a weight of its own first (`mass` in the vehicle's definition). Once it lies still it is fixed again, as it lies.
- A mover the solver does not move (`Mover.carried`: every mode but the car) hands over its share by the two weights.
- `blastThings` in `main.ts` runs the physics' own blast first and these after it, so that nobody is thrown twice.
- Legs get up after a few seconds. A boat has the water for a floor. Nothing moves further than 150 m from the player, where the
  ground may not be there.
