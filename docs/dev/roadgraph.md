# The road graph of a map

`web/roadgraph.bin` holds every road of a map as one graph, so that a way can be found across the whole map without
loading its tiles. The web game and the Rust engine read the same file. The bake writes it at the end of an export.
For a finished map:

```
python -m piedmont_bake routes <slug|all> [--out DIR]
```

With `--out` it writes to `DIR/<slug>/web/roadgraph.bin` and leaves the map alone. The code is `bake/piedmont_bake/roadgraph.py`.

## The file

All numbers are little endian. The file starts with a header and a directory of tables. Each table is one plain array.

| bytes | what |
|---|---|
| 0 to 3 | the letters `PMRG` |
| 4 to 7 | u32 version, now 1 |
| 8 to 11 | u32 number of tables |
| 12 to 15 | u32 length of the whole file in bytes |
| 16 on | the directory, 28 bytes a table |

A directory entry is the table's name (16 bytes ASCII, filled up with zeros), then u32 type, u32 offset from the start of
the file, u32 count of values.

Types: 1 = u8, 2 = i8, 3 = u32, 4 = i32, 5 = f32. Every table starts at a multiple of 4 bytes, so a typed array can be laid
straight over it.

Look tables up by name. Skip names you do not know. New tables and new flag bits do not change the version. A change in
what an existing table means does.

## Positions

Positions are metres east, north and up in the site frame, as in the manifest, stored as i32 decimetres. Divide by 10.

## Nodes

A node is a place where roads meet, or the end of a road.

| table | type | what |
|---|---|---|
| `node_x` `node_y` `node_z` | i32 | the place, decimetres |
| `node_piece` | u32 | which separate piece of the graph it is in, one-way rules left aside. 0 is the largest |
| `node_main` | u8 | bit 1: it can be reached from the main part. Bit 2: the main part can be reached from it |

The main part is the largest set of nodes that can all reach each other by the one-way rules. A node with `node_main` 3 is in
it. Start only at a node with bit 2, and aim only for a node with bit 1, unless both ends are in the same small piece.

Roads that only cross at different heights share no node.

A node has the height of the drawn roads that meet there. Where none does, only ways nobody draws, it has the height of the
bare earth.

## Edges

An edge is a stretch of one road between two nodes. It runs the way the road's line is drawn, so `edge_s0` is less than `edge_s1`.

| table | type | what |
|---|---|---|
| `edge_from` `edge_to` | u32 | nodes |
| `edge_len` | f32 | metres |
| `edge_oneway` | u8 | 0 both ways, 1 only from `from` to `to`, 2 only from `to` to `from` |
| `edge_class` | u8 | index into `class_name` |
| `edge_lanes` | u8 | lanes, both ways together. 0 = not known |
| `edge_kmh` | u8 | speed in km/h: the limit where it is mapped, else the usual speed of the class |
| `edge_flags` | u8 | 1 bridge, 2 tunnel, 4 traffic circle, 8 the speed is a mapped limit, 16 private or closed to cars, 32 not a drawn road (see below), 64 closed for works in the real world and drawn open |
| `edge_layer` | i8 | the mapped layer, 0 = ground |
| `edge_name` `edge_ref` | u32 | strings: the street's name, its number (`US 50`) |
| `edge_road` | u32 | string: the road's id in the manifest and the tiles (`r28756153`) |
| `edge_s0` `edge_s1` | f32 | where on that road's drawn line the edge starts and ends, metres |
| `edge_pts` | u32 | one more value than there are edges: edge `i` has the points `edge_pts[i]` up to but without `edge_pts[i + 1]` |

A few very short links are not drawn as roads. They are in the graph so that it holds together: flag 32, `edge_road` 0,
`edge_s0` 0, `edge_s1` the length.

## The coarse line

| table | type | what |
|---|---|---|
| `point_x` `point_y` `point_z` | i32 | decimetres |

The points of an edge lie between its two nodes. The nodes themselves are not repeated. The line of an edge is therefore its
`from` node, its points, its `to` node. It is within 1.5 m of the road as drawn, and at a junction mostly within 3 m, because
the roads that meet there are each drawn with their own smooth line. The exact line comes from the tiles, by `edge_road`,
`edge_s0` and `edge_s1`.

An edge has the bridge or tunnel flag when any part of it is one.

## Strings

| table | type | what |
|---|---|---|
| `text` | u8 | all strings, UTF-8, end to end |
| `text_at` | u32 | one more value than there are strings: string `i` is `text[text_at[i]]` up to but without `text[text_at[i + 1]]` |
| `class_name` | u32 | strings: the `highway` value of each class |

String 0 is empty and means there is none.

## Turns

| table | type | what |
|---|---|---|
| `turn_known` | u8 | one value: 1 = the bake asked for the turn restrictions, 0 = it did not or got no answer. The table is missing in older files, which means 0 |
| `turn_from` `turn_to` | u32 | edges: from the first straight into the second is not allowed |
| `turn_node` | u32 | the node where that turn is. It matters only where the same two edges meet at both their ends |
| `turn_run` | u32 | edges, run after run: whoever drove all edges of a run but the last, one after the other, may not go on into the last |
| `turn_run_at` | u32 | one more value than there are runs: run `i` is `turn_run[turn_run_at[i]]` up to but without `turn_run[turn_run_at[i + 1]]` |

The runs have three edges or more. Most of them are U-turns over the short way between the two halves of a divided road.
A reader that knows only `turn_from` and `turn_to` still finds its way, but it may offer such a U-turn. An older file has
empty turn tables, or none.

A reader should not turn back on the edge it came by, except at a dead end. No barred turn repeats that rule. For every edge
that leads somewhere, at least one way on is left, so far as pairs go. If a reader finds no way at all, it should look
again without the turn tables.

`node_main` and `node_piece` do not look at the turns.

To follow the runs, a search keeps with each state how far it is into a run: the longest end of its way that a run begins
with. `way()` in `roadgraph.py` does it.

The restrictions come from OpenStreetMap's `type=restriction` relations (`turns.py`). The bake keeps them in the map's
`turns.json`, beside `osm.geojson`. Restrictions that hold only at some hours or only for some vehicles are left out, and so are those
that except cars.

## Checks

The command prints how many separate pieces there are, what is in the small ones, and which road bridges are not joined to the
main part on both banks. Roads cut off by the edge of the map are counted apart from those inside it.
