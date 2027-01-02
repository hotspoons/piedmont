# Everything is a prop: makers

A basic rule of the Rust engine, from its owner (2026-12-29): the built-in vehicles, houses and rooms are props. Whatever the engine makes, a plugin or a game definition can make instead, completely, from any of three places: native Rust, a WebAssembly module, TypeScript in the hosted runtime. Grass, clouds and other things that are shaders have hooks too; that they combine well matters less there.

State: a design. Nothing of it is built unless the table at the end says so.

## The rule

1. **The engine has no private way to make a thing.** What stands or moves in the world comes from a *maker*, looked up by name in one table. The built-in house is a row in that table like anybody else's.
2. **A maker is a function from plain data to plain data.** What it is given and what it answers can be written down as bytes. No GPU handles, no references into the world, no files, no clock, no chance: a seed is in what it is given. The same input gives the same output. A maker works in short steps: between two of them it hands over, and no step takes more than 2 ms. The browser page has one thread, and a longer step is a picture that comes late.
3. **The engine does the rest**: when it is asked for, on which thread, keeping, uploading, culling, taking away, budgets. A maker cannot hold up a picture.
4. **One schema.** Rust types are its source. The byte layout, the TypeScript types and the module bindings are written from them by the script that writes `def.ts` today, and a test fails when they differ.

## Two kinds of extension, and what each is for

| | Subsystems (`engine/registry.rs`, `core/hooks.rs`, there today) | Makers (new) |
|---|---|---|
| Question | what happens in a step | what a thing is |
| When | every step or picture | once a form, a tile or a level of detail |
| Data | a few columns of numbers | meshes, materials, solids, lamps, doors |
| Ways in | before, instead, after | before, instead, after |

A vehicle needs both: its maker says what it looks like and what is solid; `vehicle.step` says how it moves.

## Forms and layouts

Thousands of trees share a few shapes, and so do cars, signs and poles. So there are two kinds of maker, and each can be replaced alone: other trees in the same places, or the same trees elsewhere.

- A **form** maker says what a thing is. It is asked once for each key, and the answer is drawn wherever that key stands. The key is `kind, variant, seed, detail`: `tree.oak`, summer, 3 of 8, near. `variant` is what the thing is like where it stands (season, paint, the vehicle file's id). `seed` is one of a few numbers the layout chose, not one for each tree.
- A **layout** maker says what stands where. It is asked once a tile (`layout.trees`, `layout.signs`, `layout.parked`), with the plan of that tile, and answers rows: the key of a form, place, turn, size, colour, and the id that damage hangs on.

A house is a form that is used once: its facts and its id are part of its key. Its layout is the map itself.

What moves is placed by the simulation. For vehicles there is only a form, once a model, and its `parts` say what turns.

## What a maker is asked and what it answers

```
Ask   { maker, version, id, variant, seed, at, detail, facts, near }
Made  { meshes, solids, lamps, doors, seats, sounds, parts, breaks, children, notes }
```

| In `Ask` | |
|---|---|
| `id` | only where a form is used once: holds across loads and across maps: map name with the thing's id. Damage and saved changes hang on it |
| `at` | the same: place and turn. A maker works in the thing's own frame: metres, x right, y up, z towards who looks at it |
| `detail` | far, near, inside. A maker that knows only one answers with it for all |
| `facts` | what the map or the definition says: outline, height, levels, class, name, year, the `VehicleDef`; tags it does not know are handed on, not dropped |
| `near` | what a thing may know of its surroundings, already looked up: the ground under it as a grid, the street in front, the drive. A maker does not ask the world: it could not from another thread |

| In `Made` | |
|---|---|
| `meshes` | positions, normals, uv, indices, a named material each. Or `model`: the name of a `.glb` in the plugin |
| materials, built-in | brick, siding, glass, paint and so on, by number, with their own numbers. The default and the fast way: whatever uses only these goes into the one mesh of its tile and costs no draw of its own |
| materials, own | colour, roughness, metal and textures the plugin brings. Each is a draw of its own, shared by all that use it in a tile. They count against a budget of draws and of card memory, and the report names them with the plugin they come from |
| `solids` | boxes, hulls, triangles; the class that says what breaks it and at what energy |
| `parts` | what moves on its own: wheels, doors, rotors, turrets, with their axis and what drives them |
| `doors`, `seats`, `lamps`, `sounds` | where one gets in, sits, what shines, what is heard |
| `children` | other makers to be asked, with their `Ask`: a house asks for `room`, a room for `furniture.sofa`, a street for `sign.stop`. So one can change the sofa and keep the house |
| `notes` | free data for the plugin's own code later |

An answer is checked before use: finite numbers, indices in range, sizes within the budget of its kind. One that fails is reported by name, and the built-in thing is made instead. After three failures a maker is not asked again in that session, as with modules today.

## Names

By kind, finest last: `vehicle`, `vehicle.car`, `building.house`, `building.shop`, `room`, `room.kitchen`, `furniture.*`, `door`, `tree.<species>`, `sign.*`, `signal`, `pole`, `fence`, `road.surface`, `road.kerb`, `bridge`, `tunnel`, `lot`, `person`, `animal.*`, `ground.tile`, `water`.
The finest name that has a maker is asked; without one, the next coarser. `piedmont makers` lists them, who made each, and what they cost.

A claim can be narrowed by data: by map, by area, by class, or by one `id`. That is how "this one house is my castle" and "all houses are castles" are the same call.

Order, from the outside in: the game definition, then plugins by their order, then the built-in. The layer comes before the name: a plugin's `building` is asked before the engine's `building.house`. Inside a layer the finest name is asked first, and of the same name whoever came last. `instead` is handed the inner answer as a function: it can call it and change what comes back, or leave it out.

## The three places

| | Native Rust | WebAssembly | TypeScript |
|---|---|---|---|
| How | trait `Maker` in a crate, linked in | exports `pm_make(ptr, len)` beside today's `pm_hook` | `piedmont.makers.instead("building.house", ask => made)` |
| What crosses | the types themselves, nothing is copied to bytes | bytes of the schema; meshes as flat arrays | objects; meshes as typed arrays that are handed over, not copied number by number |
| Thread | the pool that makes tiles; in the page the one thread there is, a step at a time (the trait is async) | the pool, one instance a thread; in the page a step at a time, which its fuel sees to | the script's own; asked ahead of time, in small shares between pictures |
| Limits | none: it is part of the program | fuel and memory, nothing imported | time and memory; a share that is too long is reported |
| Where | app; in the page only when built in | app and page | app and page |

Rust plugins are linked in at build time. Rust has no stable binary interface for loading them later; whoever wants to load a plugin without building the engine uses WebAssembly.

While an answer is on its way the coarser detail stays. A TypeScript maker that has not answered never leaves a hole.

What was made is kept under maker, version and the hash of the `Ask`. A maker says its version, and that empties its share.

## Shaders

Named places in WGSL that a plugin can fill: `sky`, `clouds`, `grass.blade`, `grass.sway`, `water.surface`, `ground.look`, `road.look`, `car.look`, `cast.look`, `surface.look`, `post`. Each has a fixed signature and a block of the plugin's own numbers. The text is checked by naga and by building its pipeline before it is used; if that fails the built-in stays, and the message goes to the plugin. One plugin a place; the game definition wins. The ray traced renderer calls the same `*.look` places, so a look is written once. For that a `*.look` function takes the place, its normal and the footprint's slopes (how much its coordinates change from one dot to the next) as arguments, and gives back a surface: colour, normal, roughness, metal, own light, how open it is. No derivatives (`dpdx`, `fwidth`, `textureSample`), no fragment built-ins and no light in it: rays ask it from a compute program, for places no dot is on. `road_look` has this form. A plugin's look means that the tracer's one large program is made anew. A shader from a stranger can still hang a graphics card, so in worlds from others it needs the player's yes. `water.surface` is `water_surface(p, own, dx, dy, far) -> Water` in `rust/crates/render/src/shaders/waterlook.wgsl` (how it leans, what of that is too small to be seen, its colour, how fast light dies in it); both renderers call it, and nothing can be plugged in there yet.

## The editor

Aim, also from the owner: the Rust engine draws every view of the editor, and the editor is TypeScript that extends it. The editor gets no private door: what it needs, a game can have.

| The editor needs | It is |
|---|---|
| several views from one engine: world, track, vehicle, asset | a view: camera, what is in it, target. An asset view is a world with one `Ask` in it |
| what is under the pointer | `pick(view, x, y)`: id, maker, part, place, normal. There today: `World::under` and the page's `pick`, which give place, normal, how far, and what it is (ground, structure, prop, vehicle, person). The id of a maker is still to come |
| handles, outlines, lines, grids | drawn things of a view, without solids or shadows. There today: `World::lines`, drawn by `line.wgsl` |
| changes that can be undone | an edit is data: id, what, before, after. The world is the map with its edits on top, and the list is what is saved |
| to see a change at once | an edit empties the kept answers of the ids and tiles it touches |
| placing, drawing a track, areas, relief | TypeScript modules made of the four rows above |
| a maker's own numbers | a maker may give a schema of its options; the inspector is made from that, as is a tuning panel |

The editor stays on the web engine until its views have moved one at a time: asset viewer first (smallest), then vehicle, track, world. The Rust page already has a view of a baked map at `/editor.html`.

## How we know it holds

1. The built-ins are asked through the table and nothing else. A test looks for calls past it.
2. One example, a house of plain boxes, written three times: Rust, WebAssembly, TypeScript. The three answers are the same bytes, and each replaces every house on a map, near, far and inside.
3. The same for a vehicle, driven: other body, other solids, other wheels, `vehicle.step` replaced.
4. `Made` to bytes and back is the same, for every kind.
5. A maker that crashes, never ends, or answers nonsense: the built-in stands there, and the picture does not stop.
6. Through the table, the built-in makers cost no more than before, within what a repeated measurement varies by.

## In what order

| | State |
|---|---|
| 1. Types `Ask` and `Made`, the table, the built-in house and its rooms through it, native Rust only | there: see the next section. Not yet: materials and models of the plugin's own, `variant` and `seed`, `children`, `breaks`, keeping what was made |
| 2. Vehicles, then trees, signs, poles and the rest of the street, each as form and layout | to do. They are apart in the code already: `Grove::grow` and `trees::stand`, the shapes and `props::stood` |
| 3. Bytes, WebAssembly, the example house | to do |
| 4. TypeScript, written types, the example house and vehicle | to do |
| 5. Roads, bridges, ground, water | to do |
| 6. Shader places | to do |
| 7. Picking, views, edits; the asset viewer on the Rust engine | started: camera pose, pick, overlay lines; `/editor.html` on the Rust page draws a baked map |

From today on, whoever ports a generator writes it as a function from data to data in this sense, even before the table exists: no reach into `World`, `Site` or the GPU from inside it. That costs nothing now and much later.

## What is there after step 1

`rust/crates/make` has the types, the trait `Maker` and the `Table`, and depends on nothing. `src/boxes.rs` there is the example: a house of plain boxes with a room and a door. `rust/crates/view/src/makers.rs` puts the engine's own makers in the table.

```rust
use piedmont::make::*;
piedmont::main(|game| {
    game.world.makers.put(Layer::Plugin, "building", "boxes", Claim::default(), Arc::new(Boxes));
    Ok(())
})
```

- Names asked today: `building.house`, `building.shop`, `building.parking`, `building.block`, and `rooms` for all rooms of one building. Rooms by name (`room.kitchen`) and furniture come with `children`.
- What a building's maker answers for `inside` is its corners again, and either `inside` (rooms, doors, what is solid) or `shell` and `openings`: then `rooms` is asked and makes rooms to fit them. With neither, nobody can go in.
- What is used once is made where it stands: metres east, up and south on the map, not turned. Its own frame is for forms.
- `near.ground` is a function in Rust. `Patch` is the same ground as a grid of numbers, for makers that are not in the same memory.
- `near.lane`, `near.attached` and `near.density` are looked up only for what is wide and low (`wide`). They take a while, and only rows of shops ask for them.
- Names over shops are put up only where the engine made the building. On another's house nobody here knows where they go.
- The engine's makers write straight into the tile's mesh and are not checked. All others write on a sheet of their own, which is checked and then added.
- What fails is told by name in `World::said`, and the next maker in line makes the thing.
- The table is read when a map is opened. Who is put in later is asked on the next map.

Three tests hold it: a plugin that makes every house, far, near and inside, on a made-up town; one that looks through the source for buildings made past the table; and those of the table itself. On two maps every corner of every house and room is the same as before.
Time, in a build as it is shipped, over six runs each: fine tiles 858 ms before and after, coarse ones 1,403 before and 1,388 after.

## Not decided

- Whether the bytes are a layout of our own, as the hooks have, or a format such as FlatBuffers. To be settled by measuring one house and one vehicle in step 3.
- What the ground may be replaced by: a whole tile is clear, a part of one needs a rule for its edges.
