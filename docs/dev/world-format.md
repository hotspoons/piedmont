# The world's files: one world, read in pieces

Status: **being built.** The interface of section 9 is there, with today's maps behind it; reader and writer of the blocks are in `rust/crates/world`, not yet joined to the engine. The files to the byte: [world-tables.md](world-tables.md). Format name `piedmont-world-1`. Today's maps are `manifest.json` maps; section 9 says how both are read.

**The rule everything here follows:** no file, and nothing in memory, may grow with the size of the world. What a player loads depends on what is near them. A test holds the engine to it (`rust/crates/engine/tests/no_whole_world.rs`).

## 1. One grid

- The world is cut by the lon/lat tree the ground already has ([frames.md](frames.md)): level z has 2^(z+1) columns and 2^z rows. The finest level is **z14**, about 0.95 x 1.22 km at latitude 39.
- Roads, buildings, bridges and all else use the same tiles. The 1 km grid that each map had of its own goes.
- There are no maps any more, only tiles that have been baked and tiles that have not. "Crofton" is a name for a place to start at.

## 2. Positions, heights and frames

**In the files, a position is a whole number on one lattice for the world.** A tile's side is 2^20 steps, about 1.2 mm. A file gives `u` (east) and `v` (south) from its own tile's north-west corner. They may be below 0 or above 2^20 where a thing reaches past the edge.

- So a point on an edge is the same number for both neighbours, to the last bit. In metres about two different middles it would not be.
- **Heights are metres over sea level, as the survey gives them**, in whole centimetres. They belong to no frame, so neighbours agree on them too.

**In memory, each tile is metres in its own frame:** east, up and south about the tile's middle, with its own "up". `TileFrame::to_enu(u, v, h)` with an anchor at the tile's middle does this already. All 32-bit numbers in it stay small.

**The engine has one origin near the player,** also an anchor. It places a tile by one matrix from the tile's frame to the origin's, worked out in 64 bits. **That matrix is a shift and a turn:** two frames lean against each other by 0.009 degrees per km, and leaving the turn out is wrong by 141 m over 60 km (measured, frames.md). The origin moves when the player is 4 km from it, and everything with a position moves in the same step.

## 3. The index: root, middle, leaf

A block describes one tile's five levels below it.

| block | for each | describes | in the contiguous USA (estimated) |
|---|---|---|---|
| root, `world.json` | the world | z0 to z4 | 1 |
| middle | z4 tile | z5 to z9 | some tens |
| leaf | z9 tile, about 30 x 39 km | z10 to z14, at most 1,364 tiles | about 8,000 |

- **A block says for each tile:** which files it has (kind, hash, bytes), its lowest height and height step, and flags. That is about 80 bytes a tile, so at most about 110 kB for a full block. To drive, a player needs the root, 1 to 4 middle blocks and 1 to 4 leaves: **at most nine files and 1 MB**, usually far less.
- **Far ground wants more leaves:** z10 is drawn out to about 50 km, which touches up to about 20 of them, some 2 MB in all. They are asked for after the nine and nobody waits for them. The number does not grow with the world.
- **Form:** `world.json` is JSON. Blocks are named tables like `roadgraph.bin` ([roadgraph.md](roadgraph.md)); a reader skips tables it does not know.
- **Three answers, never two.** Asked for a tile, the index says *there is one*, *there is none* or *not known yet*. The third, while a block is on its way, must never be taken for the second: otherwise the player would fall through ground that is only unread. Under a tile that is known not to be there, the answer is *there is none* at once.
- **Until the answer is there, the next coarser tile stands in,** drawn and stood on. The coarse levels come first, so there always is one.
- **Fast flight needs no rule of its own.** The leaves for far ground are asked for 50 km ahead. At 300 m/s that is nearly three minutes before a z14 tile in them is wanted. When a slow line falls behind, what is drawn gets coarser, and nothing stops.

## 4. Files named by what is in them

- Every file but the root is `by/<2>/<24>.<ext>`: the first 24 hex digits of its SHA-256, in folders by the first two. This is the naming that `piedmont-files-1` maps have now, without the list of all files: **the blocks are the list.**
- **The reader checks the hash of what arrives,** before it is used or kept.
- **Only `world.json` is asked for afresh** (by its ETag). All else never changes and is kept for good.
- **A re-baked tile changes** its own files, one leaf, one middle block and the root. Everything else in every cache stays good.
- **The cache is one `by/` folder for all addresses.** It keeps the last root with its tag, for play without a network. Blocks count as used whenever a tile under them is, so they are not tidied away before their tiles.
- **Publishing:** first the files, then leaves, middle blocks, and the root last. Who has the old root goes on seeing the whole old world. Only one publisher may replace the root at a time (compare the ETag). Files that no root of the last 30 days names may be swept.
- **Servers:** plain files. A static server and R2 both do. Headers: `by/` immutable, `world.json` no-cache. No ranges are needed. If the number of files becomes a burden, a file's row can name a place in an archive instead; that is a new `needs` (section 8).

**The root is the only file without a hash.** What protects it:

- It is fetched over HTTPS only, except from the player's own machine.
- It may be 1 MB at most. It can name only blocks and tiles by 24 hex digits, never a path or an address. Anything else in those places makes the whole root invalid.
- A file is refused when it is longer than its row in the index says, or when its hash is wrong. Counts, levels and positions are checked before memory is set aside for them.
- A new root that fails a check is not used. The kept one stays, and the player is told.
- This does not help against somebody who controls the server itself. A signature can be added to the root later without a new format.

## 5. What a tile has

| kind | level | what |
|---|---|---|
| `ground` | z0 to z14 | heights, cover, graded roads: the `.pack` of today |
| `photo` | z0 to z14 | the photograph |
| `land` | z14 | roads, paths, walks, junctions with their paint, buildings, bridges, water, signs, places, shop logos by hash |
| `map` | z0 to z12 | the big map's coarse drawing, at most 200 kB a tile: the coarser, the fewer kinds of thing |
| `graph` | z12 | roads to find a way over (section 7) |
| `over` | z10, z7, z4 | ready times between a cell's edge points, for long ways |
| `names` | z9, z4 | place search: streets and shops of a region, towns of a large one |

**Lines** (roads, walks, water, rail) are **cut exactly at the tile's edge.** Both neighbours have the edge point. There is no margin: whoever builds a tile already waits for what lies within 200 m, and joins the pieces by id. A power line is cut at its supports instead.

**Areas** (woods, ponds, lots) are cut as well. A side made by the cut is marked, so that no shore or fence is drawn there.

**Things** (a building, a sign, a junction) are written whole into each tile they touch, with an id. The tile their middle is in builds them. On the line, east and south win.

**Bridges** are written whole, facts and all, into each tile they touch: piers, girders and lifts are worked out from the full length. Their road's line is cut like any other. The id is the smallest OSM way id among the ways that touch and are all bridge.

## 6. Roads

**The unit is a stretch: a part of one OSM way between two nodes of the graph.** Not the joined chain of today: a chain has no greatest length, and its id changes when a bake sees one more way.

- **Id:** (way, first node, last node), in OSM numbers. If a way passes both nodes twice in that order, a count is added.
- **A piece in a tile has:** the stretch's id, `s` at its start, the stretch's `s` at both ends, and the facts of its way (name, number, class, lanes, one-way, speed).
- **`s` is metres from the start of the OSM way.** Everything measured along a road uses it: profile, junctions, dead ends, bridges, what passes over and under. Dashes run on over nodes and tile edges. They may break where one OSM way ends and the next begins.
- **What is judged over a road's whole length is baked, not worked out by the reader.** Today the engine finds out for itself whether nine tenths of a road have a pavement, which gives it kerbs (baked per stretch), and which roads bend to meet (`meet.rs`). With a piece in hand it would answer differently in each tile. A piece also says how far its end is from the next junction, for arrows.
- **"Runs on into"** is written at each node, by a rule that looks only at the ways at that node (name, number, class, angle). The reader joins what it has loaded.
- **The drawn curve** at a way's end is smoothed with the next way, so a block reads that one too.

## 7. The road graph

- **A `graph` tile is z12,** about 4 x 5 km. From today's files (550 bytes per km of road) that is about 50 kB in a suburb and 100 kB in a city.
- **A node** has its OSM number, position and height, and lies in one tile. Every node has a number, including dead ends and ends of short links: the fetch has to keep each way's node list, which it now drops.
- **An edge is a stretch,** written whole into each graph tile it touches, with the tile of its far node.
- **There are no made-up nodes.** At the edge of the baked world an edge's far node is in no tile. That means "the road goes on, and is not baked". When the neighbour is baked, the node is there.
- **Barred turns** are (from stretch, node, to stretch), or over a way between: (from stretch, stretches, to stretch). They are in every graph tile they touch. Stretches and not ways, for a way that goes on past the node would not say from which side. The edge numbers of `turn_from`, `turn_to` and `turn_run` in today's `roadgraph.bin` hold within that one file only and are not carried over.
- **`main` and `piece`,** which say whether a street can be reached, are worked out per z10 cell with its neighbours round it, no longer for a whole map.
- **Races by rule** read the tiles within their 9 km.
- **Long ways:** `over` files have the times between the points where main roads leave a cell. A search opens `graph` tiles only near its two ends, and the line between is filled in as one drives. The three levels are reserved now and built later. Until then a goal has to be within 30 km.

## 8. Versions

- `world.json` has `"format": "piedmont-world-1"` and `"needs": [...]`, a list of words. **A reader that does not know a word in `needs` says that the game is too old, and does not guess.** What may be ignored is not put there.
- An unknown table, key or kind of file is skipped.
- `1` becomes `2` only when tiles or positions mean something else. A new root beside the old one, `world-2.json`, then serves both games from one `by/`.

```json
{ "format": "piedmont-world-1", "needs": ["draft-2"],
  "heights": "NAVD88", "made": "2027-01-01T00:00:00Z",
  "tiles": { "0/0_0": { "low": -3000, "step": 10000, "flags": 0, "files": { "ground": ["77c1…", 48211], "map": ["a9d0…", 90112] } } },
  "starts": [ { "name": "Crofton", "lon": -76.683, "lat": 39.004 } ], "layers": [], "credits": [] }
```

## 9. Today's maps during the change

- **A folder with `world.json` is read as this document says. One with only `manifest.json` is read as today.** Both answer through one interface in the engine, `Index` in `rust/crates/engine/src/index.rs`: *what is at this tile*, with the three answers of section 3. The old reader (`Whole`) is behind it already and never says "not known yet".
- An old map keeps its one origin and its own grid. Nothing old is joined with anything new.
- **Old maps are baked again, not converted:** they have no OSM node numbers.
- The old reader gets no new features. It is removed when the last old map is baked again.

## 10. How neighbours join

Two tiles baked on different days by different machines fit because each of these is decided without asking the neighbour:

| at the edge | why both have the same |
|---|---|
| position | whole numbers on one lattice |
| ids | OSM numbers, whole ways read past the edge; what the bake makes up is written by one tile only |
| ground | both write the edge a second time, in millimetres and by one rule (`edge.bin`, world-tables.md, section 6); grading round a road uses the pinned heights below |
| road heights | **pinned** at agreed places near the edge |
| what stands on the edge | written into both, built by the tile of its middle |

**Pinning.** The bake solves all road heights of a block together. Places where a road lies on measured ground, clear of bridges, tunnels and crossings, are held at the survey's height. That depends only on the lidar near by, so the neighbour pins the same number. Where there is none near the edge, as on a long viaduct, both blocks are solved together.

**A bake block is one z11 tile,** about 7.6 x 9.8 km. It reads its own square and **2 km round it**, takes in every bridge and tunnel that reaches into it whole, and writes only its own tiles, finished. What needs a thing whole (the area of a forest, the length of a way) may read that one thing further out; those facts are marked in world-tables.md, section 8. **No step sees the whole world.** A small last job makes the coarser tiles and the blocks over what changed.

**When the source has changed between two bakes** (a road moved in OSM, a newer survey), the edge may not fit. Each tile says the date of its sources. The publisher compares the edges of what it replaces, and asks for the neighbour to be baked again if they differ.

## 11. Layers: what people put on the world

Points, zones, courses, stunts and signs placed by hand are **never written into the baked tiles**. They are a layer over them, so a new bake cannot overwrite them.

- **A layer is made like the world:** a root of its own, `layers/<name>.json`, asked for afresh, with blocks and files by hash. The world's root lists the layers that belong to it. A game or a level brings its own, by address or in its own folder. A maker can so publish without touching the world.
- **A thing has a lasting id and a place on the world's lattice.** It is written once, in the z14 tile of its place.
- **What is larger than a tile** (a course, a zone, a chain of stunts) is a document of its own, by hash. Every tile it touches names it: id, kind, area and hash, and for a course its entry. So the smallest zone at a place can be told without reading any, and a course's gates are read when it is begun.
- **A level's document** is read whole at the start: its start, its finish, its goals with id, name and place. No table from ids to tiles is needed, because whoever names a thing gives its place too. A level that starts far away waits while the start's tile is "not known yet".
- **Heights are over the ground.** Where a maker gave an absolute one, the ground's height at that time is kept beside it.

**A thing may refer to the baked world:** a stretch and metres along it, a building, a bridge, by its id. It keeps the place and the way it faced as well. After a new bake:

1. The id is still there: it is used.
2. It is gone: the nearest thing of the same kind that fits, within 30 m of the kept place, takes over.
3. None fits: the thing stays at its kept place, is marked as loose, and the maker is told. **Nothing is ever deleted silently.** An absolute height is also marked when the ground has moved by more than 0.5 m.

**Several layers at once** add up, in the order world, plugins, game, level. For the same id the last one counts. A layer may also change or hide a baked thing by its id, and hiding wins over changing. Taking a layer off brings back what was under it. A level may say that it replaces all points or all zones while it is played.

**Damage by weapons is a layer as well:** craters, broken walls, felled trees. It is written while the game runs, not by a maker, and is part of the saved game. Each piece lies in the z14 tile of its place and names what it changed (a building and the wall of it, a tree) by id and place, so it is put on when that tile is loaded and costs nothing elsewhere. It lies over all other layers. After a new bake, rule 2 does not hold for it: a hole is never moved to a neighbour's house. If its building is gone, the hole is kept and not shown; a crater stays at its place.

## 12. Several players on one machine

Split screen for 2 to 4 players, miles apart, is planned. So nothing may assume one centre:

- **Loading takes a list of centres.** A tile is as urgent as it is to the nearest of them, and is loaded once. The memory budget is one for all. When it is short, everybody's reach shrinks alike.
- **An origin belongs to a group:** the players within 4 km of each other. Each group has its own origin and **its own physics world**; one frame could not serve two that lean against each other and need 32-bit numbers. A picture is drawn from the origin of its player's group.
- **Two groups become one** when players of both are within 3 km, and part again at 5 km, so that nobody goes back and forth. Bodies move over with their place, turn and speed, turned as in section 2.
- **Between groups,** and in all that is saved or sent, positions are longitude, latitude and height, or steps on the lattice. Never metres from some origin.

One player is a list of one and a single group. The interfaces are made for the list from the start; more than one is built when split screen is.

## 13. Still to be measured

1. **The margin: decided, 2 km of data round a block for everything, plus pins.** What is known:
   - **Heights:** on four block edges of dc-beltway with 0.5, 1, 2 and 4 km, neighbours agree within 1 cm at every margin, with crossings in the same order. At 0.5 km a block takes 1 to 5 s and under 1 GB; at 2 km that was not reported.
   - **Heights, crossings and joints** per block equal those of the whole map on crofton-bowie-md with 1 km. dc-beltway is still being measured.
   - **Sidewalks** need 1.5 km.
   - Inside a block of dc-beltway 0.03 to 0.2 % of the points differ from the whole-map solve by more than 1 cm, at most by 0.36 m, whatever the margin. The cause is not known.
2. **Sidewalks** are guessed along streets for up to 1,500 m. That is what sets the margin at 2 km. The limit has to stay below it.
3. **Sizes** of blocks and `graph` tiles are worked out from today's maps, not measured on written files.
4. **Whole-site checks** of the bake (road levels, lidar and travel audits, medians, logos) have to be made per block.

## 14. Why: what whole-map files cost

Measured 2026-12-29 with the engine's own code in a native build, on a busy machine. Country figures are estimates for 8 million km2, by the density of suburb and city, so upper bounds.

| | crofton-bowie-md, 505 km2 | dc-beltway, 969 km2 | contiguous USA |
|---|---|---|---|
| manifest.json | 1.05 MB | 4.80 MB | 17 to 40 GB |
| the same while it is parsed | 16 MB | 77 MB | 250 to 640 GB |
| roadgraph.bin | 1.25 MB | 4.96 MB | about 3.7 GB, by road length |
| bridges.json | 75 kB | 1.32 MB | 0.2 to 1.0 GB, by road length |
| roads in the 1 km squares | 52 MB; written once, 15 MB | 212 MB; written once, 56 MB | one interstate could be 22 MB in every square it crosses |

A list of tiles alone does not do either: a made-up index of one million tiles took 5.5 s and 4.6 GB to open.
