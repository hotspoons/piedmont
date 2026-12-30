# The world's files, to the byte

Status: **format `piedmont-world-1`, draft 2.** [world-format.md](world-format.md) says why things are so. This page says how they are written. Example files that both the bake and the engine are tested against are in `rust/crates/world/example`.

All numbers are little endian. "Refused" means that the reader does not use the file at all and says why. The tile then counts as one that has no such file, and play goes on: without `land` nothing lies on it, without `ground` the coarser tile stands in. "Left out" means one thing is skipped and the rest is used.

**What may still change.** Each heading has one of three marks:

| mark | meaning | sections |
|---|---|---|
| **[firm]** | reader and writer in Rust are there and tested against each other. Changed only for a fault | 1 to 5 |
| **[open]** | build on it, but expect changes: no baked site has been written with it yet | 6 (`edge.bin`), 7, 8, 9, 10 |
| **[reserved]** | not written down; do not write it | kinds 7 `over` and 8 `names` |

**While it is a draft,** `needs` in `world.json` holds the word `draft-2`. Any change by which an old file would be read wrongly makes it `draft-3`, and a reader takes only the draft it knows. A new key in the facts or a new table does not. When the first real site has been baked, played and compared, the word is dropped. The version in the head of a table file stays 1 throughout.

## 1. Files and their kinds [firm]

A file is `by/<first 2 digits>/<24 digits>.<ending>`: the first 24 hex digits, lower case, of the SHA-256 of the file **as it is served**.

| kind | name | ending | hangs on tiles of level | at most, as served | at most, unpacked |
|---|---|---|---|---|---|
| 1 | `ground` | `pack` | 0 to 14 | 4 MB | - |
| 2 | `photo` | `jpg` | 0 to 14 | 4 MB | - |
| 3 | `photo_card` | `ktx2` | 0 to 14 | 8 MB | - |
| 4 | `land` | `land` | 14 | 16 MB | 64 MB |
| 5 | `map` | `map` | 0 to 12 | 1 MB | 8 MB |
| 6 | `graph` | `graph` | 12 | 4 MB | 16 MB |
| 7 | `over` | `over` | 4, 7, 10 | 4 MB | 16 MB |
| 8 | `names` | `names` | 4, 9 | 4 MB | 16 MB |
| 9 | `index` | `index` | 4, 9 | 1 MB | 1 MB |

MB is 2^20 bytes. A kind the reader does not know is skipped. `over` and `names` are reserved: their tables are not written down yet. 1 to 3 are the files of today, unchanged. 4 to 9 are table files.

## 2. A table file [firm]

The same as [roadgraph.md](roadgraph.md), with other letters.

| bytes | what |
|---|---|
| 0 to 3 | `PMWT` |
| 4 to 7 | u32 version, 1 |
| 8 to 11 | u32 number of tables, at most 64 |
| 12 to 15 | u32 length of the whole file |
| 16 on | the directory, 28 bytes a table: name (16 bytes ASCII, filled up with zeros), u32 type, u32 offset from the start, u32 count of values |

Types: 1 = u8, 2 = i8, 3 = u32, 4 = i32, 5 = f32.

**Written:** tables in the order of this page, each at the next multiple of 4, gaps filled with zeros, nothing after the last one but its gap. So the same content is the same file and the same hash.

**Refused:** other letters or version; a length that is not the file's; a table outside the file, not at a multiple of 4, or of an unknown type; a name twice. A table with an unknown name is skipped. One of this page that is missing or of another type refuses the file, unless it says "may be missing".

**Packed:** any table file may be served as `PMWZ`, u32 length unpacked, then one zlib stream (RFC 1950) of the file above. The reader looks at the length before it sets memory aside, unpacks no more than that, and refuses the file if it is not exactly that. Another zlib gives another hash for the same content, which costs a download and nothing else.

## 3. Places on the lattice [firm]

Tile (z, x, y): x from 180 W to the east, y from 90 N to the south, 2^(z+1) columns, 2^z rows. A side is 2^20 steps, whatever the level.

```
lon = west  + u / 2^20 * (360 / 2^(z+1))
lat = north - v / 2^20 * (180 / 2^z)
```

- `u`, `v` are i32, from the north-west corner of the file's own tile, and may lie outside it by at most 16 tiles (2^24 steps).
- A point on an edge is written exactly on it: 0 or 2^20.
- `h` is i32, centimetres over the sea level of `heights` in `world.json`. -2147483648 means that no height is known.
- **A line that lies on a road, a deck or the ground is given with the height of what it lies on**, as it was measured, without the small lift the ground gets.
- Between two points a line is straight in lon and lat.

## 4. `world.json` [firm]

JSON, UTF-8, at most 1 MB.

```json
{ "format": "piedmont-world-1", "needs": ["draft-2"], "heights": "NAVD88", "made": "2027-01-01T00:00:00Z",
  "road_lift_mm": 100,
  "tiles": { "4/4_4": { "low": -3000, "step": 10000, "flags": 0, "files": { "ground": ["0123456789abcdef01234567", 48211], "index": ["89abcdef0123456789abcdef", 902] } } },
  "starts": [ { "name": "Crofton", "lon": -76.683, "lat": 39.004, "yaw": 90 } ],
  "layers": [], "credits": [ { "of": "roads", "line": "© OpenStreetMap contributors", "licence": "ODbL 1.0", "href": "https://www.openstreetmap.org/copyright" } ] }
```

(One tile is shown. Those over it, `3/2_2` to `0/0_0`, have to be there too.)

- `tiles` has every tile of levels 0 to 4 there is, at most 682, by `z/x_y`. `low`, `step` and `flags` mean the same as in a block, and so do the rules of section 5.
- Files are by name of kind: hash and bytes as served. This replaces `blocks` of the first design: an index block is a file like any other, which hangs on the tile it describes.
- **Refused,** and the kept one stays in use: another `format`; a word in `needs` the reader does not know; a hash that is not 24 of `0-9a-f`; a tile key that is none; a length over the kind's limit.

## 5. `index`: a block [firm]

It hangs on a z4 or a z9 tile and describes the five levels under it, at most 1,364 tiles.

| table | type | values | what |
|---|---|---|---|
| `block` | u32 | 3 | z, x, y of the tile it hangs on |
| `tile_z` | u8 | n | level |
| `tile_x` `tile_y` | u32 | n | column and row |
| `tile_flags` | u8 | n | 1: far ground from a coarse source, its open water is painted. Other bits are skipped |
| `tile_low` | i32 | n | the lowest height of its `dem.png`, mm |
| `tile_step` | u32 | n | mm of height for each step in `dem.png`, times 1000. **0: no ground here** |
| `tile_bare_low` `tile_bare_step` | i32, u32 | n | the same for `bare.png`; step 0: it has none |
| `file_at` | u32 | n + 1 | tile i has the files `file_at[i]` up to but without `file_at[i + 1]` |
| `file_kind` | u8 | m | section 1 |
| `file_bytes` | u32 | m | as served |
| `file_hash` | u8 | 12 m | the first 12 bytes of its SHA-256 |

A height in metres is `low / 1000 + value * step / 1000000`.

- Tiles are in rising order of (z, x, y), each once. Files of a tile are in rising order of kind, each kind once, at most 16.
- **A tile's parent is always there**, in this block or as the tile it hangs on. Where a world begins at level 6, or at one z11 block, the tiles over it are **signposts**: `tile_step` 0 and no `ground`. The engine takes a signpost's own ground for *there is none*, and looks under it all the same.
- A z9 tile without an `index` file has nothing under it. So has a z4 tile in the root.
- A tile with `tile_step` over 0 has a `ground` file, and the other way round.

**Refused:** any of these rules broken; a tile that is not under `block`; more than 1,364 tiles; a kind on a level where it does not belong (section 1); 0 bytes or more than the kind may have; `tile_step` over 1,000,000; `tile_low` below -12,000,000 or over 9,000,000; a `block` that is not the tile the file was asked for.

## 6. `ground`: the `.pack` of today [firm; `edge.bin` is open until two neighbouring blocks have been compared]

A u32 length of a JSON header, the header `{"rev":1,"files":{"dem.png":[offset,length],...}}`, then the files. Offsets count from the end of the header. `dem.png`: the ground as it is stood on, red times 256 plus green. `bare.png`: without what was graded over it. `chm.png`: how high trees stand, quarters of a metre.

- A picture is at most 1,024 dots on a side, and `dem.png` is square. The header is at most 64 kB and names at most 16 files. The outermost dots stand **on** the tile's edge, all others in the middle of theirs.

**`edge.bin`: the edge, which both neighbours have.** Every `ground` of a world has it. Steps of `dem.png` differ from tile to tile, so the edge is written a second time in numbers that do not depend on them. The engine puts them in the place of the outermost dots.

- i32, millimetres over the sea. n is the number of dots on a side of `dem.png`. For each side in the order north, south, west, east: n heights `on` the edge, then n heights `past` it. That is 32 n bytes. North and south go from west to east, west and east from north to south.
- **`on`** is the outermost dot, which stands on the edge: the mean of the two cells of the finished ground on either side of it, and at a corner of the four. This is what `cut_heights` does today. The finished ground is the survey with the roads graded in at their pinned heights. Cells past the block's own edge come from the data round it.
- **`past`** is the height one row further out than the first cell beyond, in the second row of the neighbour: with cells counted from 0 at the edge inwards, cell -2. With it the slope at the edge, and so the light on it, comes out the same on both sides.
- Rounded down to whole millimetres, after the mean. The dots at the edge of `dem.png` are the same heights as near as its step allows.
- **Tiles of one block:** both sides have the same bytes. **Tiles of two blocks:** at most 10 mm apart at any dot; the bake measured under 1 cm. More than that is a fault that the writer reports, and the neighbour is baked again. What is left is hidden by the wall that hangs from each tile's edge.
- A coarser tile makes its own from its own cells, by the same rule. Between two levels the edges do not agree; the wall hides that, as today.

**Refused:** a header or a file that lies outside; a picture that is no PNG or too large; an `edge.bin` of another length, or whose sides do not have the same height where they meet at a corner.

## 7. `land`: what lies on a z14 tile [open]

The tables are read and written in Rust and tested. Open are the limits, which are guesses until real tiles have been measured, and the facts in `about`.

Positions are in tables, and all else about a thing is a short JSON object, its **facts**. The points are nearly all of the bytes. The facts are many, small and nested, and new ones come often: a table for each would have to be changed on both sides every time.

| table | type | values | what |
|---|---|---|---|
| `land` | u32 | 3 | z, x, y of its own tile |
| `text` | u8 | | all strings, UTF-8, end to end |
| `text_at` | u32 | strings + 1 | string i is `text[text_at[i]]` up to but without `text[text_at[i + 1]]`. String 0 is empty. Equal strings are written once |
| `about` | u32 | 1 | string: facts of the tile (below) |
| `thing_kind` | u8 | t | section 8 |
| `thing_flags` | u8 | t | 1: this tile builds it |
| `thing_id` | u32 | t | string |
| `thing_facts` | u32 | t | string: a JSON object |
| `thing_part` | u32 | t + 1 | thing i has the parts `thing_part[i]` up to but without `thing_part[i + 1]` |
| `part_role` | u8 | p | 0 a line, 1 a ring, 2 a hole in the ring before it, 3 single places |
| `part_point` | u32 | p + 1 | part i has the points `part_point[i]` up to but without `part_point[i + 1]` |
| `point_u` `point_v` | i32 | q | section 3 |
| `point_h` | i32 | q | section 3 |
| `point_cut` | u8 | q | 1: the side from this point to the next one was made by the cut at the tile's edge, and is no shore, fence or wood's edge. May be missing |

- Things are in rising order of (kind, id, `s[0]` or 0, `u` and `v` of the first point). A ring does not repeat its first point.
- **No number in the facts is a position in metres.** Where a fact needs a place, it gives the number of a point: `at` counts the thing's own points from 0, over all its parts.
- Angles in facts are degrees at the thing's own place: `yaw` anticlockwise from east, `bearing` clockwise from north. True north, not that of some origin.
- `s` is metres from the start of the OSM way (world-format.md, section 6).
- **Which tile builds it.** Of a line that is cut, each tile builds its own piece: flag 1 always. All else, also the lines that are not cut (section 8), is built by the tile in which the middle of the box round its points lies, whole steps, rounded down. On an edge that is the tile to the east or south.
- **What is guessed is guessed by the bake.** The engine draws lots for a house without a height by its metres from the map's middle today. That would be another height from every origin. The bake writes the height and `height_src` stays for information.

**Facts of the tile,** `about`: `{"sources":{"osm":"2026-12-01","survey":"2020"},"green":{...},"night":{...}}`. `green` and `night` are what `greenness.json` and `nightsky.json` say today, for this place. `geology`: `[{"name", "strat_name", "lith", "b_age", "t_age"}, …]`, the units under this tile, from the manifest's `geology.units`. `flora`: the manifest's `flora` (`evt`, `canopy`, `ground`, `climate`) for this tile. The date of `osm` is not known to the bake yet; leave it out rather than guess.

**Refused:** a rule of the tables broken: ranges that fall or end past their table, a kind of point table shorter than another, `text` that is not UTF-8, a string number that is none, `u` or `v` outside of 2^24, more than 200,000 things, 2,000,000 points or 16 MB of text; **any thing of a known kind that breaks a rule of section 8**: facts that are no JSON object or longer than 256 kB, a fact that has to be there and is not, one of another type or outside its bounds, the wrong parts for its kind. The error names the thing and the fact: `road r1/1/2: kerb is missing`.
**Left out:** a thing of a kind the reader does not know.

## 8. The kinds of things [open]

The numbers of the kinds, their ids and their parts are meant to stay. **The reader checks every fact named here,** and `rust/crates/world/src/facts.rs` has the same list with the bounds of each number.

- **Bold: has to be there.** All others may be missing or null.
- **† needs the whole thing,** however long it is. For these a bake may read the thing past its margin, and they must come out the same in every block it touches.
- A key that is not named here is skipped. Which kind of file a `logo` would name is not settled: leave it out.
- Types: *text*; *yes* is true or false; *m* and other numbers are JSON numbers; *whole* has no fraction; *point* is the number of one of the thing's own points; *tags* are names with text, numbers or yes; *s* is `[from, to]` in metres.

| kind | what | id | parts | facts |
|---|---|---|---|---|
| 1 | road | stretch: `r<way>/<first node>/<last node>`, with `/<n>` from the second time on | one line, cut | below |
| 2 | drive | `d<way>` | one line, cut | **`s`** **`width_m`** `service` `surface` |
| 3 | stub | `r…` | one line, cut | **`s`** `width_m` `service` `highway` `name` `lanes` `oneway` |
| 4 | walk | `w<way>`; one the bake adds: `w<way>/<side>/<stretch>` | one line, cut | **`kind`** **`width_m`** `s` `road` `side` `marked` `source`. **Either `s`, or `road` and `side`**: a pavement the bake adds has no way of its own |
| 5, 6 | trail, rail | `t<way>` | one line, cut | **`kind`** **`s`** `width_m` `marked` `surface` `trailblazed` |
| 7 | building | `b<way>` or `b<relation>r` | rings, holes; whole | **`area_m2`** **`height_m`** **`tags`** `height_src` `roof` (`flat`, `pitched`, `front`) `rect`: {**`w`** **`d`** **`yaw`**} |
| 8 | land use | `u<way>` | rings, holes; cut | **`class`** **`area_m2`**† `name`† `crop`: list of text |
| 9 | car park | `p<way>` | rings, holes; whole | **`kind`** **`area_m2`** `surface` `access` `name` `inferred` |
| 10 | stream | `s<way>` | one line, cut | below |
| 11 | pond, river as an area | `s<way>` | rings, holes; cut | **`kind`** **`area_m2`**† **`level`**† m over the sea, `name`† |
| 12 | power line | `e<way>` | one line, **cut at its supports** | **`kind`** **`on`**: for each point {**`kind`** **`height_m`** **`yaw`**}, `s` `voltage` `circuits`, both text |
| 13 | what holds it | `n<node>` | 1 place | **`kind`** **`height_m`** `yaw` |
| 14 | place with a name | `n<node>` `w<way>` | 1 place | **`kind`** `name` |
| 15 | street furniture | `n<node>` | 1 place | **`kind`** `tags` |
| 16 | fence, wall, hedge, median barrier | `f<way>` | one line, cut | **`kind`** **`height_m`** `material` `s` |
| 17 | signal mast | `m<junction>/<n>` | 1 place | **`yaw`** **`arm_m`** **`lanes`** `travel` `phase` `arm` `junction` `road` `road_name` `road_ref` `far_side` |
| 18 | sign | `g<n>` of its junction or node | 1 place | **`kind`** **`yaw`** `travel` `junction` `arm` `label` |
| 19 | junction | `x<least node>` | places: 0 is the middle | below |
| 20 | bridge | `<least way>` of those that are all bridge | the line of its middle, whole † | **`on`** **`ways`**: [{**`way`** **`s`**}, …] **`class`** **`length`**† **`high`**† `width` `tags` `lift`†: list of [m along, m up], `walk`: {`left` `right`}, `under`: [{**`on`** **`s`** `h` `class`}, …] |
| 21 | node where a road runs on | `n<node>` | 1 place | **`on`**: `[[stretch, stretch], …]`, which of them are one road |
| 22 | bank or cutting | `c<way>/<side>/<n>` | two lines, toe and top, as many points each; whole | **`side`** **`height_m`** **`s`** `slope` `class` `rock_type` `formation` |
| 23 | retaining wall (`walls`) | made up | two lines, foot and top, as many points each; whole | **`yaw`**: the way its open side looks |
| 24 | radio mast (`masts` of the manifest) | `n<node>` | 1 place | **`height_m`** `made` `phone` |
| 25 | bare rock (`rock.polygons`) | made up | rings; whole | **`area_m2`** `rock_type` `formation` `slope_deg` `relief_m` `in_cut` |

**A road (1):**

| key | what |
|---|---|
| **`highway`** | text |
| **`s`** | of this piece |
| **`of`** | of the whole stretch |
| **`way_m`** † | metres of the whole way |
| **`next_m`** | `[before, after]`: from this piece's ends to the next junction either way on this way; null: there is none |
| **`kerb`** | yes: a street of a town, with kerbs and no shoulders. Judged over **the stretch**, not the way |
| `name` `ref` `ident` `surface` | text |
| `oneway` | text as OSM has it: `yes`, `no`, `-1`, `reversible` |
| `lanes` | whole, 1 to 32 |
| `circle` | yes |
| `end_lanes` `fork_lanes` | `[at the start, at the end]` of the way, whole or null |
| `elev_s` `under_s` | list of *s*: in the air, and under the ground |
| `joints` | [{**`node`** **`s`** **`with`**: list of stretches}, …]: where other roads meet it |
| `ends` | [{**`s`** **`kind`** `radius_m`}, …] |
| `structures` | [{**`kind`**: `gantry`, `overpass` **`s`** **`deck_h`**: [lowest, highest or null] m over the sea, `clearance_m`}, …]: what stands or passes over this piece. Its own bridges are kind 20 |

`end_lanes`, `fork_lanes`, `ends`, `joints`, `elev_s`, `under_s` and `structures`, `through` and `superior` of an approach, and `s` of a cutting are worked out along a **joined** road today. They are per **way** here, and `s` counts from the start of the way.

**A stream (10):** **`kind`** **`s`** **`widths_m`** (one for each point) `name` `culvert` `intermittent` `bed` `rock`; `banks`: whole, 0 to 600 decimetres, eight for each point; `rough`: text, one digit for each point; `falls`: [{**`i0`** **`i1`**: points, **`kind`**}, …]; `under`: list of two points; `fall_m`. Points count from 0 in **this piece**, so they are counted anew where the line is cut. `fall_m`, `falls` and `rough` are open: whether they come out alike in two blocks is not known yet.

**A junction (19):** **`nodes`** **`control`** `superior` (text: a stretch) `circle` `cycle_s`; **`approaches`**: [{**`road`** **`s`** **`sgn`** **`bearing`** **`at`** (point: where one stops) **`stop`** `lanes` `width_m` `through` `superior` `phase`}, …]; `phases`: [{**`arms`** **`green_s`** **`amber_s`** **`all_red_s`** `superior`}, …]; `blades`: [{**`text`** `full` **`yaw`**}, …]; `corners`: [{**`at`**}, …]. **The stop bars of today** (`signals.bars`) are here: a bar lies at `at` of each approach, across `bearing`, `width_m` wide.

**Where the rest of today's maps is:** gantries and overpasses in `structures` of the road; geology and flora in `about` of the tile; `siblings` and `sidewalk_zones` are the bake's own notes and are not written.

**A power line is cut at its supports, not at the edge.** The engine puts a support at every point, so a cut in the air would be a pylon that is not there. A tile has every span that touches it, whole, and so its line ends up to a span beyond the edge. The tile in which the middle of a span lies draws it.

**Ids for what the bake makes up** (car parks, supports, fences, median barriers, walls, rock that have no number in OSM):

- `i<kind>/<U>_<V>`: the middle of the box round its points, rounded down, on the lattice of the whole world: U = x · 2^20 + u and V = y · 2^20 + v of its z14 tile.
- **Two of one kind at one spot:** they are ordered by their points, first to last, by u, v and h as whole numbers of the world's lattice. The first has no addition, the next ones `/2`, `/3`.
- **A made-up area, place, wall or rock is written into one tile only,** the one in which that middle lies; on an edge that is the tile to the east or south, as in section 7. So one block alone decides about it, and it cannot get two ids. Who builds beside it finds it in the neighbour.
- **A made-up line that is cut** has an id for each piece, from the piece's own middle. The reader joins two pieces of one kind whose ends on an edge are at most 8 steps (1 cm) apart.
- **Such an id changes when the thing moves,** even by a millimetre. Damage and what a maker has tied to it then fall away: a hole is kept and not shown, a maker's thing looks for the nearest of its kind (world-format.md, section 11).

The heights of a road's line are as they are after the bake has bent the roads that meet to each other. The engine does not bend them again.

**`map`** [open: sizes not measured] has the same tables, with its own tile in `land` and fewer kinds of thing: 1, 6, 8, 10, 11, 14. Lines and rings are simplified to about two steps of a 512-dot picture of the tile. A road is there from z8 on if it is a main road, and from z10 on if it is secondary.

## 9. `graph`: the roads of a z12 tile [open]

**There is no reader or writer for this in Rust yet,** and no example. It is the part most likely to change.

As in [roadgraph.md](roadgraph.md) wherever a table has the same name. What differs:

| table | type | what |
|---|---|---|
| `graph` | u32, 3 | z, x, y of its tile |
| `node_id_lo` `node_id_hi` | u32 | the OSM number, low and high half |
| `node_u` `node_v` `node_h` | i32 | instead of `node_x` `node_y` `node_z`: section 3 |
| `node_own` | u8 | 1: it lies in this tile. 0: it is the far end of an edge, and its other edges are in the tile it lies in, if that is baked |
| `node_main` | u8 | as today, worked out over a z10 tile and those round it |
| `edge_way_lo` `edge_way_hi` | u32 | the OSM number of its way |
| `edge_again` | u8 | the count in a stretch's id, or 0 |
| `edge_s0` `edge_s1` | f32 | metres along the way |
| `point_u` `point_v` `point_h` | i32 | instead of `point_x` `point_y` `point_z` |
| `turn_at` | u32 | one more value than there are barred turns |
| `turn_edge` | u32 | turn i may not be driven over the edges `turn_edge[turn_at[i]]` up to but without `turn_edge[turn_at[i + 1]]`, one after the other: two of them, or more where it goes over a way |

`node_piece` and `edge_road` are gone. The tables `node_main`, `edge_from`, `edge_to`, `edge_len`, `edge_oneway`, `edge_class`, `edge_lanes`, `edge_kmh`, `edge_flags`, `edge_layer`, `edge_name`, `edge_ref`, `edge_pts`, `text`, `text_at` and `class_name` stay.

- Nodes are in rising order of number, edges of (way, `edge_s0`). An edge is in every tile it touches.
- A turn is in every tile that has all of its edges.
- **Refused:** as in section 7; an edge or turn that names a node or edge that is none; more than 200,000 nodes or 400,000 edges.

## 10. What the writer checks before it publishes [open]

`check.rs` does this for `index`, `land` and `ground`. It does not open `photo`, `map` or `graph` beyond their length and hash, does not decode the pictures in a `ground` (so it does not hold `dem.png` against `edge.bin`, nor `past` against the neighbour), and does not check pieces with a made-up id.

1. Every hash in the root and the blocks is a file that is there, as long as it says.
2. Every file reads without being refused, and nothing in it is left out.
3. For each pair of neighbours, new or old: every line that ends on their common edge goes on in the other from the same `u`, `v` and `h`, under the same id. For each two grounds side by side: `on` of `edge.bin` is at most 10 mm apart. What does not fit is listed, and the neighbour is asked for (world-format.md, section 10).
