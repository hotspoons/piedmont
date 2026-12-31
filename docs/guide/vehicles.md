# Making a vehicle

A vehicle is one group of plain data: what it weighs, how it moves, what it looks like, where people sit. The game's
own cars, boats, aircraft and animals are written this way, and yours is loaded through the same door. Nothing is done
for them that is not done for yours.

- [Your first vehicle in five minutes](#your-first-vehicle-in-five-minutes)
- [Choosing how it moves](#choosing-how-it-moves)
- [What it looks like](#what-it-looks-like)
- [Where people find it](#where-people-find-it)
- [Doing what no number can say](#doing-what-no-number-can-say)
- [When something is wrong](#when-something-is-wrong)
- [Examples to copy](#examples-to-copy)
- [Every field](#every-field)

## Your first vehicle in five minutes

**In the editor.** Open a world, then **Assets**, **Vehicle types**. Click **ATV** and give your copy a name. On the
right is everything a vehicle has; what you change turns coloured, and the rest follows the ATV. Under *How it moves*
put 40 in **Top**. Press **Try it**: the game opens with you on it. Leave both windows open, and what you change in the
editor changes in the game a moment later. **Save in** your world keeps it there; **Save in the library** keeps it for
every world; **Export** gives you a file to hand to somebody else, who presses **Import**.

**As text.** The same vehicle, written down:

```json
{
  "vehicle": 1,
  "id": "dune-quad",
  "name": "Dune quad",
  "extends": "atv",
  "movement": { "top": 40, "soft": 1 }
}
```

`vehicle` is the version of the format, `id` is its name in files and code, `name` is what people read. `extends`
starts from another vehicle: everything you do not say is as it is there. `null` takes something away that the other
one has, as in `"lamps": null`.

It does not need another to start from. This drives too, with a plain body made to its size:

```json
{ "vehicle": 1, "id": "crate", "name": "Crate", "movement": { "model": "wheels" } }
```

**In a game program** (see [Writing a game program](programs.md)):

```ts
import { defineGame } from '@apex/program'

export default defineGame({
  setup(api) {
    api.vehicles.define({ vehicle: 1, id: 'dune-quad', name: 'Dune quad', extends: 'atv', movement: { top: 40, soft: 1 } })
    api.vehicles.ride('dune-quad')
  },
})
```

It is there while the program runs.

**In a file.** A world's vehicles are in `sites/<world>/vehicles.json`, as
`{ "kind": "piedmont-vehicles", "version": 1, "vehicles": [ ... ] }`. An exported file (`<id>.vehicle.json`) looks the same, and **Import** takes it. **From an AI
agent**, `vehicle_type_list`, `_get`, `_validate`, `_save` and `_delete` do it over [MCP](mcp.md).

Units are metres, kilograms, seconds and metres per second (1 m/s is 3.6 km/h or 2.24 mph). Places on a vehicle are
`[forward, up, right]` in metres, from the point on the ground under its middle; for a boat, from the waterline.
A name that begins with `//` is a comment.

## Choosing how it moves

`movement.model` is the way it moves, and the other numbers in `movement` belong to it. Each has a usual value, so
start with the model alone and change one number at a time.

| `model` | For | Start with |
|---|---|---|
| `car` | cars, vans, lorries, buses: springs, tyres, an engine with gears; it slides, rolls over and dents | `mass`, `size`, `movement.engine.power_kw`, `movement.drive` |
| `wheels` | bicycles, scooters, quads, carts: light things that go where they are pointed | `movement.top`, `accel`, `grip`, `lean`, `wheel` |
| `legs` | people and animals | `movement.walk`, `run`, `jump` |
| `boat` | anything that floats | `movement.top`, `draft`, `turn`, `plane` |
| `wing` | aeroplanes: they need speed to stay up | `movement.thrustN`, `lift`, `drag`, `stallMs` |
| `flap` | birds, and machines that beat their wings | the same, and `rise` |
| `rotor` | helicopters: they hang still and go where they are tilted | `movement.thrustN`, `bank`, `rise` |
| `hover` | things on many fans | `movement.thrustN`, `bank`, `rise` |
| `saucer` | things nobody can explain | `movement.yaw`, `rise` |

Changing the model of a vehicle you extend drops the other one's movement numbers, since they mean nothing here.

`car` is the one that slides: its tyres let go and it comes round. On `wheels` a low `grip` makes it run wide instead of
turning (the ATV has 8, a tricycle 4.5), and `soft` is how much of its grip and speed it keeps on grass and sand.

**Cruise and top.** On `wheels` and `boat`, `cruise` is as fast as the forward key goes and `top` is with the sprint key
held (left Shift; on a gamepad, the trigger all the way down). Leave `cruise` out and it follows `top`.

What flies has to be able to carry itself: a `rotor` needs a `thrustN` of about 12 for every kilogram, and a `hover`
about 15. If yours cannot get off the ground, the editor says so, with the number it would take.

## What it looks like

Give `model` one of four things. Without any, a plain body is made from `size`.

- `"figure": "atv"`: one of the engine's own moving models. It comes with a rider who sits right.
- `"loft": "sedan"`: one of the street's car bodies (`sedan`, `suv`, `coupe`, `pickup`, `van`), stretched to your `size`, for the `car` model.
- `"parts": [ ... ]`: simple shapes, written in the definition.
- `"gltf": "asset:<id>"`: a model from the asset library. A small one (up to 4 MB) can travel inside the definition:
  **Put a .glb file in** in the editor.

### Drawing one from shapes

```json
"paints": ["#d8542f"],
"model": {
  "parts": [
    { "shape": "block", "at": [0, 0.55, 0], "size": [1.8, 0.4, 0.8] },
    { "shape": "wheel", "at": [0.7, 0.3, -0.5], "radius": 0.3, "width": 0.2, "does": "steer-roll" },
    { "shape": "wheel", "at": [0.7, 0.3, 0.5], "radius": 0.3, "width": 0.2, "does": "steer-roll" },
    { "shape": "wheel", "at": [-0.7, 0.3, 0], "radius": 0.3, "width": 0.3, "does": "roll" }
  ]
},
"seats": [{ "at": [-0.2, 0.8, 0] }]
```

What has no `colour` takes the first of `paints`. `does` makes a part move: `roll`, `steer`, `steer-roll`, `rotor`
(spins about the upright) or `prop` (spins about the length). Parts that do the same about the same `at` turn as one.
The first of `seats` puts a rider with the hips there: the top of the cushion.

Some things that are easy to get wrong:

- Shapes stay where and as big as you write them; only a glTF model is fitted to `size`. Make the drawing about as long
  as `size.length`, and put the middle between the axles at 0.
- A part that moves turns about its own `at`. Steering turns it about the upright through that place. To hang something
  beside it, as a fork beside a wheel, use a `tube` with the `at` of the wheel: its `rings` are measured from there. A
  `limb` or a `tube` without `at` turns about the middle of the vehicle.
- A `tube`'s ovals stand across the line that goes through them, whichever way it runs, and its ends are closed. With
  four numbers the oval is round.
- There is no ring: make one of short `limb`s.
- A `block`'s `turn` is in degrees about the length, the upright and the cross axis, done in that order.
- `lamps` are the light that is cast, and are not seen themselves, so draw a small shape there too. One place does for both
  sides: the other is its mirror image.

### Make it a vehicle: a model that is rigged for you

In the editor's asset library, **Vehicle types > From a model** takes a `.glb` (also `.obj`, `.stl` or `.ply`), and a model that is
in the library already has **Make it a vehicle** on its page. After an import you are asked, when wheels were seen.

1. The model is shown with a ring round every wheel that was found: green is sure, yellow and red want a look. The list
   says how sure each one is and why. Names count first (`wheel_FL`, `Tyre.001`, `Rad_VL` and many more), then the shape: round, across the
   vehicle, on the ground, one like it on the other side. It does not matter whether the wheels are parts of their own,
   one part together, or one mesh with the whole body. A spare wheel and a steering wheel are left alone.
2. Put right what is wrong. Click a wheel to choose it, change its numbers or say **Not a wheel**; **Add a wheel**, then
   click it on the model. The white arrow points forward: **The other end is the front** turns it round. When the file
   has the wrong size, type the real **Length**.
3. **Kind** is read off the wheels: a car, a truck or bus with two axles or more, an ATV, a three-wheeler, a motorcycle or a bicycle.
4. **See it move** works the springs and the steering in the picture. **Make it** goes on in the ordinary form, with
   **Try it** and **Save**.

What comes out is an ordinary definition with a `rig`: where the wheels are, and the arms that hold them. Weight, engine,
springs and arms are guesses from the size and the kind, and all of them can be changed. An arm is two places, `in` on the
body and `out` at the wheel, each as metres from the middle and metres above the ground. A short upper and a long lower one make
the wheel lean in as the spring goes down.

| | Real in the physics | Only in the picture |
|---|---|---|
| Cars, trucks, ATVs (`car` model) | where every wheel stands, its size, spring travel and load; more than two axles; the inner wheel steering further; toe; body roll; a lean of the wheel costs grip | the arms themselves, which carry no force; the turning of calipers and discs |
| Motorcycles, bicycles, three-wheelers (`wheels` model) | speed, steering and leaning into bends | fork, swinging arm and all springs |

Arms and forks drawn in the file stay with the body; only the wheels, and what sits on them, move. A wheel
that is one skin with the body is cut out along a circle, which can leave a ragged edge or a hole behind it: look at it before you
trust it. `.fbx` is not read; export a `.glb`.

### A model of your own, by its names

Export one `.glb` with everything in it. Its nose points along +x; if not, set `turn` to 90, -90 or 180. It is scaled to
`size.length` and stood on its wheels. Name the nodes and nothing more is needed:

| Name has in it | It becomes |
|---|---|
| `wheel`, `tyre`, `tire` | a wheel that rolls; with `FL`, `FR` or `front` it steers too |
| `steering`, `handlebar` | turned with the steering |
| `rotor`, `prop` | spun by the engine |
| `seat` | where the driver sits |
| `glass`, `window` (node or material) | see-through |
| `paint`, `body colour` (material) | takes the first of `paints` |

Other names go in `model.nodes`: `"nodes": { "wheels": ["Cylinder.001", "Cylinder.002"], "steered": ["Cylinder.001"] }`.
What is missing stands still, and the editor says what it did not find. It drives all the same.

A model may have up to 40 MB, 400,000 triangles, 500 meshes and 40 pictures of 4096 pixels a side. It may not fetch
anything from elsewhere, and a web address is not taken: put the file in the library.

## Where people find it

- **Tab and the menu.** Every vehicle is in the menu. Tab goes through those with `tab` true, by their `order`.
- **Standing about.** With `enter` (`"Get in"`, `"Get on"`) somebody beside it can get into it. Put one somewhere in
  the editor's Points mode, with the kind *vehicle*. Set `enter` to `null` for something that is not got into.
- **In a level.** *What you drive* offers it, and a [traffic set](editor.md) can have it when it is on the `car` model.
- **By itself.** `places` puts it into the world without anybody placing it, by share:
  `"places": { "traffic": 5 }` is five of these to a hundred everyday cars; `fast` says how much of that is left on roads of 80 km/h and faster (`"fast": 0.3`), and `city` how many times that there is in the middle of a large city, in the native engine only (`"city": 8`); `parked` is the same among the parked cars;
  `moored` puts boats at the shores, where the game's own are 7 together. A copy does not take these over.

## Doing what no number can say

A program can give a vehicle **hooks**, beside the data. They are called while the player is in it:

```ts
api.vehicles.define(quad, {
  spawn: (v) => { v.own.fuel = 100 },                       // got in
  before: (v, dt) => { if (!v.own.fuel) v.keys.fwd = 0 },   // before it moves: change what the player asks for
  after: (v, dt) => { v.own.fuel = Math.max(0, (v.own.fuel as number) - Math.abs(v.state.speed) * dt * 0.05) },
  gauges: (v) => [{ label: 'Fuel', value: `${Math.round(v.own.fuel as number)}%` }],
  leave: (v) => {},                                         // got out
})
```

- `v.keys` is what the player asks for, from -1 to 1: `fwd`, `side`, `lift`, `boost`, `jump` and so on.
- `v.state` is where it is and how it moves: `at` and `vel` with x east, y up and z **south**, `yaw` with 0 north,
  `speed`, `grounded`; angles are radians, and yaw grows to the east. Change it and the vehicle is there. For the `car` model it is a copy to read; use `push`.
  `boost` is the sprint key and `jump` the hop key (Space); both are true or false.
- `v.push(x, y, z)` adds that many m/s to its speed, east, up and south. For a steady push multiply by `dt`; forward is
  `(Math.sin(v.state.yaw), 0, -Math.cos(v.state.yaw))`. It works for every model, in `before` and in `after`. Past `top` the
  extra speed fades by itself.
- `v.own` is yours to keep things in while somebody is in it. What should outlast that goes in a variable of the program.
- `gauges` are up to six short texts beside the speed, whatever `hud` says.
- `step` takes the place of the movement model for one step; return `false` to leave that step to the model. Not for `car`.

`api.vehicles.hook('atv', { ... })` gives hooks to a vehicle that is there already, one of the world's own too. A hook that throws stops the
program and says so, as anything else in a program does.

A whole **movement model** of your own has a name, the numbers it takes, and a step:

```ts
api.vehicles.movement('rail', { medium: 'ground', fields: { pace: { type: 'number', default: 8 } } }, (v, spec, dt) => {
  v.state.speed = (spec.pace as number) * v.keys.fwd
  v.state.at.x += Math.sin(v.state.yaw) * v.state.speed * dt
  v.state.at.z -= Math.cos(v.state.yaw) * v.state.speed * dt
})
api.vehicles.define({ vehicle: 1, id: 'tram', name: 'Tram', movement: { model: 'rail', pace: 12 } })
```

`medium` is `ground`, `water` or `air`. `v.around?.support(x, z, y)` is the height of the ground there, and its
neighbours `sweep`, `water` and `soft` say what is in the way and what is underfoot.

## When something is wrong

The editor shows what is wrong as you type, and `define` answers with the same words: `{ ok, errors, warnings }`,
the last two lists of sentences, which are in the console as well.
An error says which field, what is in it and what should be: *There is no field "tpo" in movement. Did you mean top?*

A vehicle that cannot be used, or that a level names and nobody has, never stops a world. A small cart with magenta and
black stripes stands in its place and drives. When you see one, look at its name in the menu, and in the console or the
editor for the reason.

Where two have the same `id`, the nearer one counts: a program's before the world's, the world's before the library's,
the library's before the game's. That is also how to change one of the game's own in your world: save a vehicle called
`atv` that says `"extends": "atv"` and what is different.

## Examples to copy

They are in [`apps/game/src/game/vehicles/library`](../../apps/game/src/game/vehicles/library), and in the editor under
*The game's own*. These have comments in them:

- [`sports-saloon.json`](../../apps/game/src/game/vehicles/library/sports-saloon.json): a plain car
- [`box-truck.json`](../../apps/game/src/game/vehicles/library/box-truck.json): a lorry, drawn from shapes
- [`motorboat.json`](../../apps/game/src/game/vehicles/library/motorboat.json): something that floats
- [`springer.ts`](../../apps/game/programs/springer.ts): a program with a vehicle and hooks

## Every field

<!-- fields: written by scripts/gen-vehicle-format.mjs -->

### What it is

| Field | What goes in | Without it | What it does |
|---|---|---|---|
| `vehicle` | whole number | needed | The version of this format. Always 1 for now. |
| `id` | name | needed | Its name in code and files: small letters, digits and dashes. No two vehicles of a world may share one. |
| `extends` | name |  | Another vehicle to start from. Everything you do not say yourself is taken from it, except its id, name, note, place in the order and where it is found. |
| `name` | text | needed | What people see. |
| `note` | text |  | One line about it, shown as you get in and in lists. |
| `class` | `car`, `truck`, `bike`, `board`, `boat`, `plane`, `helicopter`, `craft`, `person`, `animal` |  | What sort of thing it is, for sorting lists. Without it, the movement model's usual one. |
| `order` | number, -10000 to 10000 | `1000` | Its place in lists and in Tab's round: small numbers come first. |
| `tab` | true or false | `true` | Tab goes through it. When false it is still in the menu and can be put into the world. |
| `abstract` | true or false | `false` | Only there for others to extend; it cannot be driven itself. |
| `by` | text |  | Who made it. |
| `licence` | text |  | What others may do with it, for a vehicle you share. |

### Size and weight

| Field | What goes in | Without it | What it does |
|---|---|---|---|
| `mass` | number, kg, 0.05 to 500000 |  | What it weighs, with its driver. Heavy things push light ones away. |
| `size` | group |  | How big it is. The model is fitted to the length, and this box is what is solid when it stands empty. |
| `size.length` | number, m, 0.1 to 80 |  | Nose to tail. |
| `size.width` | number, m, 0.05 to 40 |  | Side to side. |
| `size.height` | number, m, 0.05 to 30 |  | Ground to roof. |
| `body` | group |  | The upright capsule that meets walls and kerbs while it is ridden (not for the car model, which has a real body). Left out, it is worked out from the size. |
| `body.radius` | number, m, 0.05 to 20 |  | Half its thickness. |
| `body.height` | number, m, 0.05 to 40 |  | Its height, at least twice the radius. |
| `body.step` | number, m, 0 to 3 |  | How high a kerb it climbs without stopping. |

### How it moves

| Field | What goes in | Without it | What it does |
|---|---|---|---|
| `movement` | group | needed | The movement model, by name, and its numbers. Every model has defaults for all of them. |
| `rig` | group |  | Where the wheels are and what holds them: for a model whose wheels move on springs. *Make it a vehicle* in the editor writes this. Places are metres forward, up and right from the middle on the ground, as it stands at rest. |
| `rig.layout` | `car`, `truck`, `atv`, `trike`, `motorcycle`, `bicycle` |  | What sort of vehicle it was taken for. |
| `rig.ackermann` | number, 0 to 1 |  | How much further the inner front wheel turns than the outer: 1 is what a slow bend needs, 0 turns both alike. Left out: 0.6. |
| `rig.bars` | list of texts |  | Nodes that turn with the steering and are no wheel: handlebars, a fork. |
| `rig.ahead` | number, m, -10 to 10 |  | How far the middle of the body is in front of the middle between the first and the last axle. The solid box stands there. Left out: 0. |
| `rig.axles` | list of groups | needed | The axles, from the front. |
| `rig.axles[].steer` | number, -1 to 1 | `0` | Its share of the steering: 1 turns as far as the steering goes, 0 not at all, less than 0 the other way. |
| `rig.axles[].hang` | `arms`, `beam`, `fork`, `swingarm`, `fixed` | `"arms"` | What holds the wheels: two arms each, one stiff axle, a fork, a swinging arm, or nothing that gives. |
| `rig.axles[].bump` | number, m, 0 to 1 | `0.08` | How far a wheel can go up from where it stands. How far it hangs down follows from the springs (suspensionStiffness). |
| `rig.axles[].camber_deg` | number, °, -20 to 20 | `0` | How the wheels lean at rest. Less than 0: the tops nearer together. |
| `rig.axles[].caster_deg` | number, °, -20 to 50 | `0` | How far the line it steers about leans back. On a fork this is its rake. |
| `rig.axles[].toe_deg` | number, °, -10 to 10 | `0` | How far the wheels point towards each other in front. |
| `rig.axles[].upper` | group |  | The upper arm, for `arms`. Without it, one that fits the wheel. Each end is two numbers: out from the middle, and up from the ground. |
| `rig.axles[].upper.in` | 2 numbers, m | needed | Where it is held on the body. |
| `rig.axles[].upper.out` | 2 numbers, m | needed | Where it holds the wheel. |
| `rig.axles[].lower` | group |  | The lower arm. Longer than the upper one makes the wheel lean in as it goes up. |
| `rig.axles[].lower.in` | 2 numbers, m | needed | Where it is held on the body. |
| `rig.axles[].lower.out` | 2 numbers, m | needed | Where it holds the wheel. |
| `rig.axles[].pivot` | 2 numbers, m |  | What a swinging arm turns about: forward and up. |
| `rig.axles[].wheels` | list of groups | needed | Its wheels. Tyres side by side count as one. |
| `rig.axles[].wheels[].at` | 3 numbers, m | needed | The middle of the wheel. |
| `rig.axles[].wheels[].radius` | number, m, 0.02 to 3 | needed | Half its height. |
| `rig.axles[].wheels[].width` | number, m, 0.005 to 3 | needed | Side to side. |
| `rig.axles[].wheels[].axis` | 3 numbers |  | Its axle in the file, where that is not straight across: a wheel drawn steered or leaning. It is put straight. |
| `rig.axles[].wheels[].nodes` | list of texts |  | The nodes of the model that turn with it: by name, or `#12` for the node of that number, or `#12:3` for its fourth copy. |
| `rig.axles[].wheels[].still` | list of texts |  | Nodes that go up and down and steer with it but do not turn: a brake caliper. |
| `rig.axles[].wheels[].cut` | `parts`, `faces` |  | Cut it out of a mesh that holds more than this wheel: by the loose parts that lie in its place, or by every triangle that does, for a model that is one skin. |

### What it looks like

| Field | What goes in | Without it | What it does |
|---|---|---|---|
| `model` | group |  | What is drawn. Give one of `figure`, `loft`, `parts` or `gltf`. With none, a plain body with wheels is made from the size. |
| `model.figure` | text |  | One of the engine's own moving models, by name: motorcycle, atv, bicycle, tricycle, scooter, skateboard, skates, jetski, motorboat, rowboat, kayak, helicopter, plane, jet, ornithopter, drone, ufo, horse, deer, fox, bird, winged, person. |
| `model.loft` | `coupe`, `sedan`, `suv`, `pickup`, `van`, `hero` |  | One of the street's car bodies, in your paint. For the car model. |
| `model.parts` | list of shapes |  | A model made of simple shapes, written here. See Drawing one from shapes. |
| `model.gltf` | text |  | A glTF model: `asset:<id>` for one in the asset library, or the .glb file itself as a `data:` address, which the editor writes when you drop a file in. Never a web address. |
| `model.turn` | number, °, -360 to 360 |  | Turns a glTF model about its upright axis, for one whose nose does not point along +x. |
| `model.up` | `y`, `z`, `-z`, `x`, `-x`, `-y` |  | Which way of the model's own is up, for one that lies on its side in the file. Left out: y, as glTF has it. |
| `model.scale` | number, 0.000001 to 1000000 |  | Metres to one unit of the model. Left out, the model is fitted to the length of the vehicle. |
| `model.middle` | 3 numbers, m |  | With `scale`: the place in the model, stood up, turned and scaled, that is the middle of the vehicle on the ground. Left out: the middle of its box, on its lowest point. |
| `model.leave_out` | list of texts |  | Nodes that are not drawn: a floor it was shown on, coarser copies. |
| `model.nodes` | group |  | Which nodes of a glTF model are what. Left out, they are found by their usual names. What is not there is told to you and stands still; the vehicle drives all the same. |
| `model.nodes.wheels` | list of texts |  | Every wheel. They roll. |
| `model.nodes.steered` | list of texts |  | The wheels, forks or rudders that turn with the steering. |
| `model.nodes.steering` | text |  | The steering wheel or the bars. |
| `model.nodes.rotors` | list of texts |  | What spins about its own upright axis with the engine. |
| `model.nodes.props` | list of texts |  | What spins about the length axis with the engine. |
| `model.nodes.glass` | list of texts |  | Windows, by node or by material. |
| `model.nodes.paint` | list of texts |  | What takes the paint, by node or by material. |
| `model.nodes.seat` | text |  | Where the driver sits: an empty node at the hips. |
| `model.nodes.lamps` | list of texts |  | Empty nodes at the headlamps. |
| `model.nodes.tails` | list of texts |  | Empty nodes at the tail lamps. |
| `model.mesh` | `finished`, `raw` |  | Which file of a library asset is drawn: the finished one, or the raw one with many more triangles. |
| `paints` | list of colours |  | The colours it comes in. The first is the one you get; those standing about the world take any of them. |
| `finish` | group |  | What the paint is made of. |
| `finish.roughness` | number, 0 to 1 |  | 0 is a mirror, 1 is flat. |
| `finish.metalness` | number, 0 to 1 |  | 0 is plastic, 1 is chrome. |
| `finish.reflect` | number, 0 to 10 |  | How strongly the surroundings show in it. |
| `finish.shine` | number, 0 to 10 |  | How strong the clear coat is. |
| `finish.chrome` | true or false |  | Polished metal all over. |
| `icon` | text |  | Its picture in the dashboard and in lists, one of the game's own: m-car, m-atv, m-motorcycle, m-bicycle, m-tricycle, m-scooter, m-skateboard, m-skates, m-motorboat, m-sail, m-canoe, m-helicopter, m-drone, m-plane, m-jet, m-ornithopter, m-ufo, m-horse, m-deer, m-fox, m-bird, m-winged, m-walk. Without it, the picture that suits how it moves. |
| `lamps` | group |  | Its lights. Places are metres forward, up, and out to each side from the middle on the ground. Without this it has none, but a car always has. |
| `lamps.head` | 3 numbers, m |  | The headlamps. |
| `lamps.tail` | 3 numbers, m |  | The tail lamps. |
| `lamps.power` | number, 0 to 4 |  | How bright, against a car's 1. |
| `lamps.noRed` | true or false |  | No red light behind: a boat has none. |
| `lamps.headCount` | whole number |  | How many across the front, for the car model. |
| `lamps.tailCount` | whole number |  | How many across the back, for the car model. |
| `flames` | group |  | The flame out of each of its jet engines while the burner is lit; without the burner the nozzles only glow. |
| `flames.at` | list of 3 numbers |  | The middle of each nozzle's end: forward, up, right. |
| `flames.wide` | number, m, 0.02 to 5 |  | Half as wide as a nozzle is. |
| `flames.long` | number, m, 0.1 to 60 |  | How long the flame is at full burner. |

### Getting in, the view and the controls

| Field | What goes in | Without it | What it does |
|---|---|---|---|
| `enter` | text |  | What the prompt says to somebody beside it: Get in, Get on, Mount. Without it nobody can get out of it or into it: it is the player's own body. |
| `person` | true or false | `false` | It is somebody on foot, who can get into the others. |
| `fits` | true or false | `false` | It goes into a car with whoever wears or rides it: they can get in without taking it off first, and take it out again beside the car. |
| `seats` | list of groups |  | Where people sit. The first is the driver's: with a model of your own, the engine draws the driver there. |
| `seats[].at` | 3 numbers, m | needed | The seat itself, under the hips: forward, up, right. |
| `seats[].pose` | `sit`, `astride`, `stand`, `hidden` | `"sit"` | How they are on it. Hidden draws nobody, for a closed cabin. |
| `camera` | group |  | The view. Left out, it is worked out from the size. |
| `camera.back` | number, m, 0.3 to 200 |  | How far behind. |
| `camera.up` | number, m, -10 to 80 |  | How far above what it looks at. |
| `camera.look` | number, m, -5 to 40 |  | The height it looks at. |
| `camera.eye` | 2 numbers, m |  | The eye for the view from inside: forward and up. |
| `camera.first` | true or false |  | Opens in the view from inside. |
| `camera.feel` | number, 0 to 3 |  | How strongly speed shows in the view, which widens and trembles from some 100 mph on: 1 as usual, 0 not at all. The player's own setting goes over it. |
| `camera.views` | list of `behind`, `locked`, `first` |  | What the camera key goes round, in this order: behind it and level, locked to it as in a flight simulator (aircraft only), from inside. Without it, aeroplanes and helicopters have locked and first, whatever else flies has all three, and the rest has behind and first. |
| `controls` | `car`, `ground`, `foot`, `boat`, `rotor`, `wing`, `flap` |  | Which set of keys drives it. Without it, the usual one for how it moves. |
| `hud` | list of `speed`, `gear`, `rpm`, `heading`, `road`, `elevation` |  | Which instruments the dashboard shows. Without it, all that it has. |

### Sounds

| Field | What goes in | Without it | What it does |
|---|---|---|---|
| `sounds` | group |  | What it sounds like. |
| `sounds.engine` | text |  | The engine, one of the simulator's own: the editor has the list. A recipe goes before it. |
| `sounds.recipe` | group |  | A piston engine by its data sheet. The game builds it and runs it: every stroke is simulated, so what is written here is what is heard. |
| `sounds.recipe.name` | text |  | What it is, for whoever reads the file. |
| `sounds.recipe.layout` | `inline`, `v`, `flat`, `radial` | needed | How the cylinders stand. |
| `sounds.recipe.cylinders` | whole number | needed | How many. A radial has an odd number; a two-stroke at most 8, the others 16. |
| `sounds.recipe.bank_deg` | number, degrees, 10 to 180 |  | The angle between the banks of a V. Without it, 90. |
| `sounds.recipe.banks` | list of whole numbers |  | Which bank each cylinder is in, 0 or 1. Without it the odd ones are in the first. |
| `sounds.recipe.bore_mm` | number, mm, 20 to 220 | needed | How wide a cylinder is. |
| `sounds.recipe.stroke_mm` | number, mm, 20 to 260 | needed | How far a piston goes. |
| `sounds.recipe.rod_mm` | number, mm, 30 to 600 |  | The rod, centre to centre. Without it, 1.7 strokes. |
| `sounds.recipe.compression` | number, 5 to 24 |  | How many times the mixture is squeezed. |
| `sounds.recipe.firing_order` | list of whole numbers |  | The cylinders in the order they fire. Without it, the usual one for the layout. |
| `sounds.recipe.firing_deg` | list of number, degrees, 0 to 720s |  | The turn of the crank at which each of them fires, in that order. Without it they fire evenly. A 45 degree V-twin on one pin is [0, 315]. |
| `sounds.recipe.strokes` | whole number |  | 2 or 4. Without it, 4. |
| `sounds.recipe.fuel` | `petrol`, `diesel` |  | Without it, petrol. |
| `sounds.recipe.idle_rpm` | number, rpm, 200 to 4000 | needed | How fast it turns with no foot on it. |
| `sounds.recipe.redline_rpm` | number, rpm, 1000 to 20000 | needed | As fast as it may turn. |
| `sounds.recipe.cam_deg` | number, degrees, 150 to 320 |  | How long a valve is open: 190 is mild, 280 a racing engine. |
| `sounds.recipe.exhaust` | `one`, `banks`, `each` |  | How many pipes come out: one, one for a bank or one for a cylinder. |
| `sounds.recipe.muffler` | `open`, `sharp`, `mild`, `quiet` |  | What the exhaust goes through. |
| `sounds.recipe.header_m` | number, m, 0.05 to 3 |  | From the valves to where the pipes meet. |
| `sounds.recipe.rough` | number, 0 to 1 |  | How uneven its burning is from one stroke to the next. |
| `sounds.revs` | list of number, rpm, 200 to 20000s |  | Idle and redline, for an engine of the simulator's own in what is not a car. A recipe has them. |
| `sounds.gain` | number, 0 to 4 |  | How loud the engine is. |
| `sounds.lowpass_hz` | number, Hz, 100 to 22000 |  | What is cut off above: lower is duller. |
| `sounds.cabin_mix` | number, 0 to 1 |  | How much of it is heard inside. |
| `sounds.hum` | number, Hz, 5 to 400 |  | The note of a boat's engine at idle, for a boat with no recipe. It is a plain made-up hum. |
| `sounds.roar` | group |  | A jet's noise. |
| `sounds.roar.body` | number, Hz, 20 to 8000 |  | The pitch of the roar. |
| `sounds.roar.burner` | number, Hz, 5 to 2000 |  | The pitch of the crackle on the burner. |
| `sounds.roar.falls` | number, 0.05 to 2 |  | How fast it grows quieter with the way: 1 as by the way alone, less and it is heard from further off. Beside the nozzles it changes nothing. |
| `sounds.slots` | lists of clips by name |  | Its own crashes, squeals and guns in place of the usual ones, by the name of the sound. |
| `sounds.horn` | text |  | The clip of its horn, in place of the usual one for its size. |

### Weapons and damage

| Field | What goes in | Without it | What it does |
|---|---|---|---|
| `mounts` | list of groups |  | Weapons bolted to a car, each at a named place. |
| `mounts[].weapon` | text | needed | A weapon of the library, by id. |
| `mounts[].at` | `nose`, `bonnet`, `roof`, `boot`, `tail`, `left`, `right`, `underbody` | needed | Where it is. |
| `mounts[].yaw_deg` | number, °, -180 to 180 |  | Which way it points, clockwise from straight ahead. |
| `turret` | group |  | How far a car's mounted weapons turn after the view. |
| `turret.gun_yaw_deg` | number, °, 0 to 180 |  | Guns, across. |
| `turret.gun_pitch_deg` | number, °, 0 to 180 |  | Guns, up and down. |
| `turret.missile_yaw_deg` | number, °, 0 to 180 |  | Missiles, across. |
| `turret.missile_pitch_deg` | number, °, 0 to 180 |  | Missiles, up and down. |
| `guns` | group |  | The guns of something that flies. |
| `guns.at` | list of 3 numbers, ms | needed | The muzzles: forward, up, right. |
| `guns.cone` | number, rad, 0 to 3.2 | `0.2` | How far off the nose they follow the view. |
| `guns.hung` | true or false |  | They hang outside and are drawn. |
| `rockets` | group |  | The rockets of something that flies: one a press, from each rail in turn. |
| `rockets.at` | list of 3 numbers, ms | needed | The rails: forward, up, right. |
| `rockets.cone` | number, rad, 0 to 3.2 | `0.2` | How far off the nose they follow the view. |
| `rockets.hung` | true or false |  | They hang outside and are drawn. |
| `damage` | group |  | What a crash does to it. |
| `damage.dents` | true or false | `true` | Its body dents. For the car model. |

### Where it is found

| Field | What goes in | Without it | What it does |
|---|---|---|---|
| `suits` | list of texts |  | The library's kinds of model it goes well with: hero-car, traffic, emergency, commercial-vehicle, motorcycle. The editor offers it first for those. |
| `places` | group |  | Where the world puts it by itself. Never inherited: a copy of a boat does not double the boats. |
| `places.traffic` | number, 0 to 1000 | `0` | Its share of the traffic, where the everyday cars together are 100. For the car model. |
| `places.fast` | number, 0 to 10 |  | How much of its share of the traffic there is on roads of 80 km/h and faster: 0 is none, 2 is twice as much. Left out: as much as on any other road. |
| `places.city` | number, 0 to 100 |  | How much of its share there is in the middle of a large city, where the streets are full of tall buildings (a small town has none): 8 is eight times as much. The native engine goes by it; the web game takes the usual share everywhere. Left out: as much as on any other road. |
| `places.parked` | number, 0 to 1000 | `0` | Its share of the cars parked at the kerb and in lots, where the everyday cars together are 100. For what goes on the ground. |
| `places.moored` | number, 0 to 1000 | `0` | Its share of the boats at the shores. The built-in boats together are 7. |

### The `car` model

Four wheels on springs with a real body in the physics world: it slides, jumps, rolls over and dents. For cars, vans, trucks and buses.

| Field | What goes in | Without it | What it does |
|---|---|---|---|
| `movement.drive` | `rwd`, `fwd`, `awd` | `"fwd"` | Which wheels the engine turns: rear, front or all. |
| `movement.wheelbase` | number, m, 0.3 to 12 |  | Front axle to rear axle. Left out: six tenths of the length. |
| `movement.track` | number, m, 0.1 to 4 |  | Left wheel to right wheel. Left out: 86 % of the width. |
| `movement.wheelRadius` | number, m, 0.05 to 1.5 | `0.33` | Half the height of a wheel with its tyre. |
| `movement.cgHeight` | number, m, 0.05 to 4 |  | How high the weight sits above the road. High and narrow falls over. Left out: 39 % of the height. |
| `movement.rideHeight` | number, m, 0 to 2 |  | The gap under the body. Left out: 0.16. |
| `movement.weightFront` | number, 0.2 to 0.8 |  | The share of the weight on the front wheels. Left out: a half. |
| `movement.tyreFront_mm` | number, mm, 40 to 800 |  | Width of the front tyres. Wider holds better. Left out: 225. |
| `movement.tyreRear_mm` | number, mm, 40 to 800 |  | Width of the rear tyres. |
| `movement.steer_deg` | number, °, 1 to 80 | `34` | How far the front wheels turn. |
| `movement.nose` | `auto`, `keep`, `flip` |  | Which end of a glTF model is the front, when the guess is wrong. |
| `movement.engine` | group |  | The engine and the gearbox, as a spec sheet gives them. |
| `movement.engine.power_kw` | number, kW, 0.1 to 20000 | `110` | Power. A horsepower is 0.75 kW. |
| `movement.engine.torque_nm` | number, N·m, 1 to 100000 |  | Torque. Left out, it is worked out from the power. |
| `movement.engine.redline_rpm` | number, rpm, 200 to 30000 | `6200` | The most it turns. |
| `movement.engine.idle_rpm` | number, rpm, 50 to 10000 | `750` | How it turns standing. |
| `movement.engine.gears` | list of number, 0.05 to 40s | `[3.55,1.95,1.3,0.95,0.74]` | The gears, first to top, each smaller than the one before. |
| `movement.engine.final_drive` | number, 1.5 to 12 | `4.05` | The gear at the axle. Bigger pulls harder and tops out sooner. |
| `movement.engine.brake_torque_nm` | number, N·m, 1 to 400000 | `1900` | How hard it brakes. |
| `movement.engine.brake_bias` | number, 0 to 1 | `0.65` | The share of the braking at the front. |
| `movement.handling` | group |  | How the game makes it feel. |
| `movement.handling.base` | `street`, `stunts`, `taxi`, `rush`, `sim` | `"street"` | The handling to start from. |
| `movement.handling.blendWith` | `street`, `stunts`, `taxi`, `rush`, `sim` |  | A second one to mix in. |
| `movement.handling.blend` | number, 0 to 1 |  | How much of the second. |
| `movement.handling.overrides` | numbers by name |  | Single numbers of the handling: grip, springs (suspensionStiffness, suspensionTravel, suspensionRest), roll bars, drag, downforce and the rest. |

### The `wheels` model

Anything light that rolls: motorcycles, bicycles, three-wheelers, boards. It leans, coasts and hops, and cannot fall over.

| Field | What goes in | Without it | What it does |
|---|---|---|---|
| `movement.top` | number, m/s, 0.1 to 150 | `27` | Top speed with the sprint key held. 10 m/s is 36 km/h or 22 mph. |
| `movement.cruise` | number, m/s, 0.1 to 150 |  | As fast as it goes without it. Left out: two thirds of the top. |
| `movement.accel` | number, m/s², 0.05 to 60 | `6` | How hard it pulls away. |
| `movement.brake` | number, m/s², 0.05 to 60 | `9` | How hard it brakes. |
| `movement.roll` | number, m/s², 0 to 10 | `0.3` | What rolling takes away. Low coasts for ever. |
| `movement.reverse` | number, m/s, 0 to 50 | `2` | How fast it goes backwards. |
| `movement.base` | number, m, 0.05 to 12 |  | Front axle to rear axle. Long turns wide. Left out: two thirds of the length. |
| `movement.steer` | number, rad, 0.01 to 1.4 | `0.6` | How far the front turns. 0.6 is 34°. |
| `movement.grip` | number, m/s², 0.1 to 60 | `8.5` | What the tyres hold in a bend. |
| `movement.soft` | number, 0 to 1 | `0.6` | What is left of it off the road. 1 does not care. |
| `movement.lean` | number, -1 to 1 | `1` | 1 leans into a bend like a motorcycle, 0 stays flat, less than 0 rolls out of it. |
| `movement.hop` | number, m/s, 0 to 30 | `0` | How hard it jumps. 0 cannot, and the key is a brake. |
| `movement.wheel` | number, m, 0.01 to 3 | `0.31` | The radius of a wheel. |

### The `legs` model

Walks, runs, jumps and swims, on two legs or four.

| Field | What goes in | Without it | What it does |
|---|---|---|---|
| `movement.walk` | number, m/s, 0.05 to 60 | `2.2` | An easy pace. |
| `movement.run` | number, m/s, 0.05 to 120 | `6.4` | Flat out. |
| `movement.accel` | number, m/s², 0.1 to 200 | `14` | Getting up to speed and stopping. |
| `movement.turn` | number, rad/s, 0.1 to 40 | `10` | How fast it comes round. |
| `movement.jump` | number, m/s, 0 to 60 | `3.6` | How hard it jumps. |
| `movement.stride` | 2 numbers, m | `[1.5,2.9]` | The ground one full stride covers, walking and running. |
| `movement.base` | number, m, 0.05 to 10 |  | Four legs: between the fore feet and the hind. Left out, two legs. |

### The `boat` model

Floats on the drawn water and rides its waves. Engine, paddle or oars.

| Field | What goes in | Without it | What it does |
|---|---|---|---|
| `movement.length` | number, m, 0.3 to 80 |  | Of the hull in the water. Left out: the size's. |
| `movement.beam` | number, m, 0.1 to 30 |  | Its width. Left out: the size's. |
| `movement.draft` | number, m, 0.02 to 5 | `0.25` | How deep it lies. It runs aground in less. |
| `movement.floor` | 3 numbers, m |  | An open boat's floor: how high over the waterline, how far it runs from the middle fore and aft, and to each side. It is held up so far that no water stands on it. Left out, it is closed. |
| `movement.top` | number, m/s, 0.1 to 100 | `18` | Top speed with the sprint key held. |
| `movement.cruise` | number, m/s, 0.1 to 100 |  | As fast as it goes without it. Left out: six tenths of the top. |
| `movement.reverse` | number, m/s, 0 to 30 | `3` | Backwards. |
| `movement.accel` | number, m/s², 0.05 to 60 | `4` | How hard it is pushed. |
| `movement.brake` | number, m/s², 0.05 to 60 | `3.5` | Against the way it goes. |
| `movement.drag` | number, 1/s, 0 to 5 | `0.18` | What the water takes with the throttle shut. |
| `movement.keel` | number, 1/s, 0 to 20 | `1.7` | How fast the keel stops it sliding sideways. Low slides. |
| `movement.turn` | number, rad/s, 0.01 to 10 | `1.1` | How fast it comes round. |
| `movement.grip` | number, m/s², 0.1 to 60 | `6` | How hard a turn it stands. |
| `movement.helm` | number, rad, 0.05 to 1.5 | `0.55` | How far the wheel or the bars go over. |
| `movement.lean` | number, 0 to 1 | `0.4` | 1 leans into a turn, 0 stays flat. |
| `movement.plane` | number, m/s, 0.5 to 60 | `7` | The speed it gets up on top of the water at. |
| `movement.lift` | number, m, 0 to 3 | `0.15` | How far that lifts it. 0 never does. |
| `movement.bow` | number, rad, 0 to 1 | `0.12` | How high the bow comes on the way. |
| `movement.strokes` | number, 1/s, 0.05 to 5 |  | Paddled: strokes a second. Left out, it has an engine. |
| `movement.oars` | true or false |  | Both oars pull together. |

### The `wing` model

An aeroplane: it needs speed to fly, stalls without it, and turns by banking.

| Field | What goes in | Without it | What it does |
|---|---|---|---|
| `movement.thrustN` | number, N, 0.1 to 5000000 | `6200` | The push of the engine. Six newtons a kilogram climbs well. |
| `movement.rate` | group |  | How fast the stick turns it. |
| `movement.rate.pitch` | number, rad/s, 0 to 20 | `1.1` | Nose up and down. |
| `movement.rate.roll` | number, rad/s, 0 to 20 | `2` | Leaning over. |
| `movement.rate.yaw` | number, rad/s, 0 to 20 | `0.7` | Turning. |
| `movement.drag` | number, 0 to 1000 | `1.6` | What the air holds back: newtons at 1 m/s. The top speed is √(thrust ÷ drag). |
| `movement.lift` | number, 0 to 100000 | `46` | What the wings carry. Twice as heavy wants twice as much. |
| `movement.stallMs` | number, m/s, 0 to 300 | `26` | Slower than this it falls. |
| `movement.damping` | number, 1/s, 0 to 50 | `1.1` | How fast it comes level when you let go. |
| `movement.clearance` | number, m, 0 to 10 | `1.2` | From the ground to the middle of the machine as it stands. |
| `movement.bank` | number, rad, 0 to 1.5 | `1` | How far it leans in a turn. |
| `movement.climb` | number, rad, 0 to 1.5 | `0.45` | How steeply it climbs. |
| `movement.height` | number, m, 0 to 3000 | `90` | How high it is put where there is no room to stand. |
| `movement.start` | number, m/s, 0 to 1000 |  | Its speed when you are given it in the air. Left out: half as much again as it stalls at. |
| `movement.spool` | number, 1/s, 0.01 to 20 |  | How fast the throttle goes from shut to open. Left out: 0.45. |
| `movement.turnG` | number, g, 1 to 30 |  | How hard it turns with the stick right over. |
| `movement.stunts` | group |  | It rolls right round and loops. Left out, it does not. |
| `movement.stunts.roll` | number, rad/s, 0.1 to 20 | needed | How fast it rolls. |
| `movement.stunts.pitch` | number, rad/s, 0.1 to 20 | needed | How fast the nose comes round. |
| `movement.stunts.pull` | number, 0.1 to 20 | needed | Times the lift it has while it does. |
| `movement.thins` | group |  | The air holds it back less the higher it is. |
| `movement.thins.scale` | number, m, 100 to 100000 | needed | The height at which about a third is left. |
| `movement.thins.least` | number, 0.01 to 1 | needed | The least there ever is. |
| `movement.rise` | number, m/s, 0 to 200 | `0` | Straight up and down. |

### The `flap` model

Flapping wings: lift comes in beats and it glides between them.

| Field | What goes in | Without it | What it does |
|---|---|---|---|
| `movement.thrustN` | number, N, 0.1 to 5000000 | `2600` | The push of a beat. Twenty-six newtons a kilogram is a strong bird. |
| `movement.rate` | group |  | How fast the stick turns it. |
| `movement.rate.pitch` | number, rad/s, 0 to 20 | `1.6` | Nose up and down. |
| `movement.rate.roll` | number, rad/s, 0 to 20 | `1.8` | Leaning over. |
| `movement.rate.yaw` | number, rad/s, 0 to 20 | `0.9` | Turning. |
| `movement.drag` | number, 0 to 1000 | `1.1` | What the air holds back: newtons at 1 m/s. |
| `movement.lift` | number, 0 to 100000 | `34` | What the wings carry. |
| `movement.stallMs` | number, m/s, 0 to 300 | `7` | Slower than this it falls. |
| `movement.damping` | number, 1/s, 0 to 50 | `2.2` | How fast it comes level when you let go. |
| `movement.clearance` | number, m, 0 to 10 | `0.5` | From the ground to the middle of the machine as it stands. |
| `movement.bank` | number, rad, 0 to 1.5 | `0.8` | How far it leans in a turn. |
| `movement.climb` | number, rad, 0 to 1.5 | `0.7` | How steeply it climbs. |
| `movement.rise` | number, m/s, 0 to 200 | `5` | Straight up and down. |
| `movement.height` | number, m, 0 to 3000 | `25` | How high it is put where there is no room to stand. |
| `movement.legs` | group |  | It has feet as well: the numbers of the `legs` model. It walks where it lands and jumps into the air. |

### The `rotor` model

A helicopter: it hovers, and goes where it is tilted.

| Field | What goes in | Without it | What it does |
|---|---|---|---|
| `movement.thrustN` | number, N, 0.1 to 5000000 | `9000` | The most the rotor lifts. It must be more than 9.81 times the mass; half as much again flies well. |
| `movement.rate` | group |  | How fast the stick turns it. |
| `movement.rate.pitch` | number, rad/s, 0 to 20 | `1.1` | Nose up and down. |
| `movement.rate.roll` | number, rad/s, 0 to 20 | `1.6` | Leaning over. |
| `movement.rate.yaw` | number, rad/s, 0 to 20 | `1.5` | Turning. |
| `movement.drag` | number, 0 to 1000 | `1.3` | What the air holds back: newtons at 1 m/s. |
| `movement.damping` | number, 1/s, 0 to 50 | `1.8` | How fast it comes level when you let go. |
| `movement.clearance` | number, m, 0 to 10 | `0.6` | From the ground to the middle of the machine as it stands. |
| `movement.bank` | number, rad, 0 to 1.5 | `0.45` | How far it tilts to go somewhere. |
| `movement.climb` | number, rad, 0 to 1.5 | `0.5` | How steeply it climbs. |
| `movement.rise` | number, m/s, 0 to 200 | `9` | Straight up and down. |
| `movement.height` | number, m, 0 to 3000 | `12` | How high it is put where there is no room to stand. |

### The `hover` model

Holds itself up and pushes any way it likes without tilting: a drone.

| Field | What goes in | Without it | What it does |
|---|---|---|---|
| `movement.thrustN` | number, N, 0.1 to 5000000 | `6000` | Its push. It must be well over 12.3 times the mass, or it cannot hold itself up. |
| `movement.rate` | group |  | How fast the stick turns it. |
| `movement.rate.pitch` | number, rad/s, 0 to 20 | `2.4` | Nose up and down. |
| `movement.rate.roll` | number, rad/s, 0 to 20 | `3` | Leaning over. |
| `movement.rate.yaw` | number, rad/s, 0 to 20 | `2.6` | Turning. |
| `movement.drag` | number, 0 to 1000 | `3` | What the air holds back: newtons at 1 m/s. |
| `movement.damping` | number, 1/s, 0 to 50 | `6` | How fast it comes level when you let go. |
| `movement.clearance` | number, m, 0 to 10 | `0.3` | From the ground to the middle of the machine as it stands. |
| `movement.bank` | number, rad, 0 to 1.5 | `0.35` | How far it tilts. |
| `movement.climb` | number, rad, 0 to 1.5 | `0.5` | How steeply it climbs. |
| `movement.rise` | number, m/s, 0 to 200 | `7` | Straight up and down. |
| `movement.height` | number, m, 0 to 3000 | `4` | How high it is put where there is no room to stand. |

### The `saucer` model

No weight and no wind: it simply is where you put it.

| Field | What goes in | Without it | What it does |
|---|---|---|---|
| `movement.yaw` | number, rad/s, 0 to 20 | `2` | How fast it turns on the spot. |
| `movement.damping` | number, 1/s, 0 to 50 | `20` | How fast it comes level when you let go. |
| `movement.clearance` | number, m, 0 to 10 | `0.5` | From the ground to the middle of the machine as it stands. |
| `movement.rise` | number, m/s, 0 to 200 | `27` | Straight up and down. |
| `movement.height` | number, m, 0 to 3000 | `15` | How high it is put where there is no room to stand. |

### Shapes for `model.parts`

Every part has a `shape` and a `colour`. Places are metres: forward, up, right, from the middle on the ground (a boat's from the waterline).

| Field | What goes in | Without it | What it does |
|---|---|---|---|
| `shape` | `block`, `ball`, `tube`, `limb`, `wing`, `wheel` | needed | What it is. |
| `colour` | colour or `paint` | `"paint"` | A colour like #c0392b, or `paint` for the vehicle's paint. |
| `glass` | true or false |  | It is a window. |
| `does` | `roll`, `steer`, `steer-roll`, `rotor`, `prop` |  | How it moves: roll with the ground, turn with the steering, both, or spin with the engine about the upright or the length axis. It turns about its `at`. |

**`block`**

| Field | What goes in | Without it | What it does |
|---|---|---|---|
| `at` | 3 numbers, m | needed | Its middle. |
| `size` | 3 numbers, m | needed | Length, height, width. |
| `turn` | 3 numbers, ° |  | Turned about the length, the upright and the cross axis. |

**`ball`**

| Field | What goes in | Without it | What it does |
|---|---|---|---|
| `at` | 3 numbers, m | needed | Its middle. |
| `size` | 3 numbers, m | needed | Length, height, width. |

**`tube`**

| Field | What goes in | Without it | What it does |
|---|---|---|---|
| `at` | 3 numbers, m |  | What `rings` are measured from, and what it turns about. Left out: the vehicle's own middle. |
| `rings` | list of 4 or 5 numbers, ms | needed | A skin over ovals along a line, each forward, up, right, half width and half height. |
| `sides` | whole number |  | How round it is. |

**`limb`**

| Field | What goes in | Without it | What it does |
|---|---|---|---|
| `from` | 3 numbers, m | needed | One end. |
| `to` | 3 numbers, m | needed | The other. |
| `radius` | number, m, 0.001 to 10 | needed | Half its thickness. |
| `taper` | number, m, 0.001 to 10 |  | Half its thickness at the other end. |

**`wing`**

| Field | What goes in | Without it | What it does |
|---|---|---|---|
| `at` | 3 numbers, m | needed | The root. |
| `span` | number, m, -60 to 60 | needed | How far it goes to the right; less than 0 goes left. |
| `chord` | 2 numbers, m | needed | Its depth at the root and at the tip. |
| `thick` | number, m, 0.005 to 5 | `0.06` | Half its thickness. |
| `sweep` | number, m, -60 to 60 | `0` | How far the tip lies back. |
| `rise` | number, m, -30 to 30 | `0` | How much higher the tip is. |

**`wheel`**

| Field | What goes in | Without it | What it does |
|---|---|---|---|
| `at` | 3 numbers, m | needed | The middle of the axle. |
| `radius` | number, m, 0.01 to 5 | needed | With its tyre. |
| `width` | number, m, 0.005 to 3 | needed | Of the tyre. |
| `spokes` | whole number |  | Left out: a plain disc. |

<!-- /fields -->
