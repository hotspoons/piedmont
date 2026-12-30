# Damage: craters and broken buildings

Status: **a design, approved on 30 December 2026, to be built in the order of section 8.** Built so far: trees that remember what hit them (`wreck.rs`, `Scar`), and of step 0 the limit for what is down (20,000, `Solid::down`) and `World::mend`, which has no button yet. Numbers marked *est.* are worked out, not measured; step 1 measures them.

What it is for: a missile leaves a hole in the ground or the asphalt that wheels and feet feel, and a building shows where it was hit: scorched and with its windows out first, then with a hole, then with parts coming down. By rule, on every road and every building of every map.

## 1. One layer, by place

Damage is never written into tiles, meshes or the map. It is a short list of hits beside them, and what is drawn and what is solid is worked out from map and list together. So it survives streaming out and back, and taking a hit off the list repairs the place.

| Kind | What is kept | Bytes | Most in the world |
|---|---|---|---|
| crater | place, radius, depth, what it was made in | 32 | 2,000 |
| hit on a building | its id, which wall, metres along and up, radius, how much, and the place | 48 | 4,000 |
| tree that still stands | there today: how much it took, from where | about 160, to be 32 | 1,000 |
| felled tree, pole, railing | its `foot`: there today, **without a limit** | 8 | 20,000, new |

Together below 1 MB, however large the world is and however long one plays.

- **Sorted by z14 tile**, as [world-format.md](world-format.md) says under "Layers": each hit lies in the tile of its place. When a tile is loaded its hits are put on; elsewhere they cost nothing. Damage lies over all other layers and is part of the saved game. (That file is on the branch of the world format until it lands.)
- **Place:** in today's maps metres of the map, as `foot` has them. In the new world steps on the tile's lattice and centimetres over the sea. One pair of functions turns one into the other, and nothing else knows which it is.
- **A building's id** is today the bits of its middle, in the new world its own id. A hit also keeps the place, so that after a new bake a hole is never moved to a neighbour's house: if the building is gone it is kept and not shown. A crater stays where it is.
- **Tidying up:** when a list is full, the oldest hit goes that is more than 300 m from every player. If all are nearer, the smallest goes. So nothing mends itself before somebody's eyes, unless they made 2,000 holes in one place.
- **Two craters** whose middles are closer than half a radius become one, wider and a little deeper: at most 6 m in radius and 2 m deep. Otherwise fifty missiles into one spot would be fifty rows and a shaft.

## 2. Craters

**One function says how deep it is at a place:** `Damage::sunk(x, z)`, 0 nearly everywhere. A bowl with a raised rim; where several overlap, the deepest counts. It is taken off in `Site::ground`, after the streams. Everybody asks there already: wheels, walkers, animals, boats, what is thrown, the camera. So all feel the same hole, and it is the one that is drawn.

`Site::ground` is asked very often, so `sunk` must cost next to nothing where there is no crater: one test for the tile, and only then the few craters of its square. Step 1 measures it with traffic and people on dc-beltway.

| Made in | Radius, one missile | Depth | Looks |
|---|---|---|---|
| earth, grass | 2.8 m | 0.9 m | dark soil, clods round it, no grass in it |
| asphalt, concrete | 2.2 m | 0.5 m | broken edge, gravel, then soil; slabs that stand up at the rim |
| a bridge's deck, a roof | none | none | scorched only: under it is air, and a hole there is a hole in a building (section 3) |
| water | none | none | none |

- **Over a tunnel** a crater ends 1 m above the tunnel's roof, and in its mouth there is none. It never opens the roof.
- **Under a bridge** it belongs to the ground and leaves the deck as it is; one on the deck leaves the ground.
- **At a shore** it does not go below the water's surface. A crater stays dry.

**Solid.** The ground near the player is squares of 64 m with a height each metre. Such a square keeps its 65 x 65 heights (17 kB), and a crater changes only those it covers and builds the shape again. The height is not asked for anew at 4,225 places. A metre is coarse for a hole 4.4 m wide: a wheel feels a hollow, not its broken edge. If driving through it shows that this is too soft, a square with craters gets half a metre.

**Drawn.** One rule for the ground and for all that is laid on it (roads, walks, car parks, paint):

1. The triangles that a crater touches are taken out of their piece.
2. They come back in a small mesh of their own, cut finer until no side is longer than half a metre, each corner let down by `sunk`. What the corners say (lane, metres along, photograph) is worked out in between, so stripes run on to the edge.
3. In the same mesh each corner says how broken it is, and the shaders of ground and road turn that into soil, gravel and edge. Slabs and clods are shapes that stand about, as poles are.

The edges fit, because `sunk` is 0 there and the cuts lie on the old lines. This way the road needs no copy of its rules, and neither does whatever a plugin makes a road of.

- **Taking triangles out:** roads have their own list of corners per piece, and the entries are overwritten. The ground's list is shared by most tiles, so a tile with a crater first gets one of its own.
- **Grass, litter and low plants** are left out where `sunk` is not 0. Trees with their foot in the bowl fall.
- **From far off** (over 400 m) the hole is only a dark spot. Tiles that are not fine get no mesh.

**The traffic** drives along lanes and not over the ground. A crater deeper than 20 cm in a lane counts as something that stands there: drivers slow down, go round it if there is room, and otherwise stop. Who has stood there for a while turns round, or is taken away once nobody sees it, so that no crater blocks a town. People on foot go round it. This is a step of its own.

## 3. Buildings

**A building that was hit is made again, from its corners and its hits.** `hurt(corners, hits) -> corners`: data in, data out, off the clock. The way there exists: a building one can walk into is taken out of its piece today and another mesh stands there (`Scene::open`, `Tracer::open`), and it is put back when it is shut. Buildings that were hit go the same way, so the piece, both renderers and the return are settled.

| Stage | When | What is seen | What is solid |
|---|---|---|---|
| 1 scorched | any blast within its reach | soot on the wall, plaster off, windows in reach out: a dark frame with splinters | as before |
| 2 hole | a direct hit that brings more than the wall holds | a ragged hole of 1 to 2 m, behind it the room, if one can go in there, or else a burnt recess 1.5 m deep with floor and ceiling at the storey's height | the hole is open: one can walk in, and a small car gets stuck |
| 3 falling | too little is left under a part | the bay above it comes down in up to 12 pieces, with dust; a heap stays | the pieces, once they lie; the heap |

- **What a wall holds** goes by what it is made of, which its corners say: siding, brick, concrete, glass. By the same rule as trees: a wall remembers, and the next hit finds the rest.
- **Stage 3, the rule:** each building is cut into bays about 5 m wide, storey by storey. A bay that has lost more than half of its wall carries nothing. What stands on two such neighbours comes down. A house of up to three storeys that has lost half its ground floor comes down whole, to a heap a fifth as high. A larger one only loses bays: a tower never falls as a whole.
- **Nobody is shut in.** Whoever stands in or beside what comes down is pushed out by the pieces and the heap, never enclosed. The heap becomes solid only where nobody is, as a felled trunk does today.
- **Inside:** the rooms that exist are shown with the same hits on their outer walls. Furniture stays as it is.
- **Loose pieces** are of the 60 that `wreck.rs` allows at a time.

## 4. Turned off, and repaired

- **Settings:** "Craters", "Buildings break", "Trees stay down", each on or off. Off means: nothing new is kept and nothing of it is shown; weapons still push, throw and burn. On again, the list is there as before.
- **Repair:** `World::mend(place, radius)`, or everything. It empties the lists, and whatever they touched is asked for again by the usual way, nearest first. A row in the pause menu, "Repair the world", calls it for everything. A new game, "start again" and a level's start call it (`open_level`, `play_level`); one that cannot begin, and going back to no game, leave everything as it lies.
- R, which puts a car on its wheels, repairs the car and not the world.

## 5. What games can replace

By [makers.md](makers.md): plain data in, plain data out, the same answer for the same question.

- **Before, instead or after a hit:** the step `damage.hit` with where, how strong, what was hit, and its id. A game can forbid it, make it stronger, count it, or make some buildings unbreakable.
- **Makers** `damage.ground`, `damage.wall`, `damage.tree`: asked with the hit and what it met, they answer radius, depth, rim, how broken, and what lies about. Another planet gets other craters.
- **`building.hurt`** is `hurt` itself. Whoever makes their own castles can also say how they break. Without that, the engine's rule works on the castle's corners, since it knows nothing but corners.
- **A script** can place and mend damage: a level can begin in a town that has been fought over.

## 6. Both renderers, the browser, several players

- **Ray tracing:** a crater's mesh and a building that was hit are each a small structure of their own, as hollow buildings are. What was taken out is made of no size and the piece's structure is built again, on the other thread where there is one. Until that is ready the old one stays, whole. So a crater may show a few pictures late, and never as a hole into nothing.
- **Browser:** the same code. There is one thread, so cutting goes in steps of at most 2 ms. No new kind of buffer and no new shader feature is needed.
- **Split screen:** the list belongs to the world, not to a player. Which meshes are made goes by the nearest player. Each group of players has its own physics, and each takes the holes from the same list.
- **The same on every machine:** what a hit does goes by its numbers and its place, with no chance and no clock. So it can be sent to other players later: one row a hit.

## 7. What it costs

| | One | At most at a time | Limit |
|---|---|---|---|
| crater, near | 600 to 1,000 triangles, 40 to 70 kB (*est.*) | 64 meshes, the nearest | 64,000 triangles, 4.5 MB |
| the same with rays | 64 bytes a triangle more | 64 | 4 MB |
| ground list of its own | the tile's triangles, 12 bytes each | only tiles with craters | counted in step 1 |
| building, stage 1 or 2 | its own corners again, 64 bytes each, and up to 400 triangles a hit (*est.*) | 24 buildings, the nearest | 16 MB |
| pieces, slabs, clods | shapes that are there already | 60 loose, 400 lying | 1 draw for each shape |

- Draws: one for ground and one for roads for each mesh in view, so at most 128 more. If that shows, meshes of one tile are put together.
- Beyond the nearest 64 craters and 24 buildings, a dark spot is drawn and nothing is cut.
- **No picture that comes late.** One picture does at most one of: a crater's mesh, a building, a square of solid ground. The hit itself, with fire and smoke, is seen at once, and the hole is there a few pictures later, under the smoke. What each job does is counted, as in `solid.rs`, so that it is the same on every computer.
- **The one picture of 20 ms** that was seen on dc-beltway with many missiles has not been explained yet. It is looked for before step 1, or craters would be blamed for it.

## 8. In small pieces

| | What | How we know it holds |
|---|---|---|
| 0 | the slow picture found; felled things get a limit; `mend` for what exists | 80 missiles into a town: the slowest picture, before and after; everything stands again |
| 1 | the layer; craters in the ground, solid and drawn, both renderers | drawn and solid ground differ by less than 5 cm at 1,000 places on a road, a slope and a tile's edge; what `ground` costs before and after, with traffic and people; over a tunnel, under a bridge, at a shore; gone and back; 3,000 hits stay within the limit |
| 2 | craters in roads: look, slabs, stripes to the edge | pictures from the same spot; a car at 50 km/h jolts, at 100 it may lose the road |
| 3 | traffic and people go round them | nobody stands in a crater after ten minutes, and no street is blocked for good |
| 4 | buildings, stage 1 | pictures of siding, brick, shop, tower; mended is byte for byte as before |
| 5 | holes | one walks in through one, on foot |
| 6 | falling parts | a house comes down; a tower does not; whoever is inside gets out; no more than 60 loose |
| 7 | settings, makers, scripts, saved games | a plugin makes other craters; off is as if it had never been |

Each piece can be landed alone, with its setting, and is of use without the next.

## 9. Working rules

Taken for now, and numbers or settings, so that they stay easy to change:

1. A house of up to three storeys comes down whole after about four to six missiles. A tower never does.
2. Damage is kept in a saved game, and not in free driving.
3. One crater jolts and slows a car, but never traps it.
