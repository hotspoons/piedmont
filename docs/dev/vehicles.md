# Vehicles: the format and the registry

How to write a vehicle is in [the guide](../guide/vehicles.md). This is what happens to it.

A vehicle is **data** (`VehicleDef`, JSON) and, only where a program brings them, **hooks** (TypeScript). The data has
no functions and no three.js in it, so that a core in another language can load the same files; the hooks are what
TypeScript keeps doing beside such a core.

| File (`apps/game/src/game/vehicles/`) | What it holds |
|---|---|
| `schema.json` | the format: every field with its type, limits, default and sentence. The checker, the editor's form, the TypeScript types and the guide's tables all come from it |
| `check.mjs` | plain JavaScript, no imports but the schema: `checkVehicle` (words for people), `resolveVehicle` (a whole definition with everything inherited and worked out), files in and out. The page, the services and the tests run the same copy |
| `library/*.json` | the game's own, in the public format |
| `registry.ts` | `VEHICLES`: the one place anything asks. Layers: game, library, world, program; the last counts |
| `compile.ts` | from a whole definition to what the engine works with: a `ModeRow`, and for a car a `VehicleDoc` |
| `figure.ts`, `glb.ts`, `cars.ts` | the body: a figure, shapes, a glTF file held to limits, a street loft |
| `rig/` | from a model to a vehicle: finds the wheels, chooses the layout, places the arms. No three.js, no page, no physics |
| `rigdraw.ts` | the wheels of a rigged file on joints that follow the arms |
| `hooks.ts`, `api.ts` | hooks, movement models a program brings, `api.vehicles` |
| `store.ts`, `tryout.ts` | reading and writing a world's and the library's; the editor's **Try it** |
| `def.ts` | GENERATED |

After a change to `schema.json` or to the names in `library/`: `node scripts/gen-vehicle-format.mjs`, then
`node scripts/gen-program-types.mjs`.

## From a definition to a vehicle on the road

`VEHICLES.use(id)` gives `{ raw, def, row, doc, problems, warnings }`. `raw` is as written, `def` whole. `row` is what
nearly everything asks for (`modeRow(id)` is the same thing): the keys, the camera, the board, the movement numbers,
`medium`. `row.motion === null` means the `car` model, which lives in the physics; its numbers are in `doc`.
Definitions are worked out when first asked for, and one that did not change stays the same object, which is how
`ModePlayer.refresh` and `freshVehicles` (`main.ts`) know what to build again.

`use` never fails. A broken or unknown one is a striped cart with `problems`; `get` gives null for an unknown one.

**Ask what a vehicle is, not what it is called.** `row.medium`, `row.motion`, `row.board`, `def.places`: a test against an
id or a movement model's name leaves out everybody else's. The one id with a meaning is `drive`, the car a level gives
the player, whose body and handling come from the level, the library or the wedge the engine draws.

## From a model to a vehicle: `rig/`

    readGlb (glbtree.ts) or treeOf (rigdraw.ts)  ->  RigModel: nodes, triangles, world places
    findWheels (findwheels.ts)                   ->  Found: wheels with `sure` and `why`, layout, fit, doubts, passed
    turned, resized, withWheels (change.ts)      ->  Found, after a person's or an agent's corrections
    rigFrom (rigfrom.ts)                         ->  VehicleDef, an ordinary one, with `rig`

`vehicle_type_from_model` (`services/worldeditor/vehicletypes.mjs`) and the editor's window (`editor/library/makevehicle.ts`)
call the same functions; Node runs the TypeScript as it is, so these files import each other with `.ts` and use nothing
that needs compiling. Everything in `Found` and in `rig` is in the vehicle's space: metres, x forward, y up, z right, 0 on the ground
midway between the first and the last axle. `model.up`, `turn`, `scale` and `middle` take the file there.

Names are read first (`words.ts`), then shapes: connected parts (`split.ts`), how round they are and about which axis
(`round.ts`), and for one closed skin the outline seen from the side (`fused.ts`), never more than 0.55 sure. A wheel that
is part of a mesh is a `cut`: the triangles within a cylinder, found again each time the file is drawn.
Copies drawn by the file's own instancing are taken apart into nodes.

**In the physics.** `game/vehicle/rigphysics.ts` works on Rapier's ray-cast vehicle, whose step lies in a pinned package that is not
ours to change; it is attached to one vehicle at a time, and only when its `doc.rig` is there. It places the wheels and
their radii, adds axles, sets spring, travel and load per wheel, steers each wheel by Ackermann and toe. A ray-cast wheel knows no camber,
so `arms.ts` works out the lean from the arms and the roll, and the wheel's grip is scaled by it, 1 - 3.4 (lean - best)^2, never under
three quarters: a rule of ours and not a tyre model. Rapier applies side force at a tenth of its height; the missing roll is given
back as a torque, held to half of what would tip the vehicle. The arms carry no force.

**In the picture.** `Rigged` (`arms.ts`) solves the two arms for a travel and a steering angle: place, axle direction, camber. `rigdraw.ts`
puts the joints there. The `wheels` model has no springs, so `figure.ts` makes some up from the speed, to look at only.

The tests make their models in code (`test/rigmodels.ts`): `autorig.test.ts` finds, `autorig-drive.test.ts` drives,
`autorig-draw.test.ts` draws.

## A Rust core

What it would load is the output of `resolveVehicle`: whole, checked, plain. `schema.json` can be turned into structs by
the same kind of script that writes `def.ts`. Of a step, `movement`, `mass`, `size` and `body` are the core's; the hooks'
`before` and `after` go round the call to it, and `step` and a program's movement model replace it.

## How it was

For whoever finds the old names in the history. There were 25 ways of getting about in a table in `modes/registry.ts`,
their flight numbers in a second one in `move/transport.ts`, 14 car presets in `vehicle/vehiclepresets.ts` and 6
templates in `vehicle/vehicles.ts`, with copies of the templates and of two lists of names in the services. A new
one had to be put into four files in the right order, and `main.ts` tested for `'drive'` and for the `boat` model by name.
The numbers did not change in the move: `vehicle-same.test.ts` holds every row, and some seconds of driving, flying and
floating, against what the old tables gave (`test/data/vehicles-before.json`; `VEHICLES_WRITE=1` writes it anew when a
number is meant to change). The presets `motorcycle`, `van` and `bus` became `road-bike`, `panel-van` and `city-bus`,
since `motorcycle` was a way of getting about already.

## Known limits

- The street's everyday cars, moving and parked, are drawn in one go from lofts and are not definitions. A definition
  joins them by its share.
- In the traffic the wheels of a car made of shapes or from a file without a `rig` do not turn, and a vehicle a program brings joins
  only traffic that is loaded after it.
- A parked one takes its place when the player is 130 m away, one every half second and at most 24.
- `step` hooks and movement models of a program's own are not for the car model.
- Hooks run for the player's vehicle, not for those standing about or in the traffic.
- There are no trailers.
- In the pinned engine the roll bar (`antiRollPerKg`) has no effect while `rollResist` is above 0: the turning speed it sets is
  overwritten in the same step.
- A rigged file's modelled arms, springs and steering wheel stand still.
- Beyond 150 m the wheels of rigged cars in the traffic do not turn.
- `sounds.horn` is one clip that takes the place of the usual horn, whichever its size gives it. The key is F.
- A figure of the engine's own (`model.figure`) keeps its size and paint, whatever `size` and `paints` say.
