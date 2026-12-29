# Joining maps that touch, while running

Nothing here is built. These are notes on what the baked files make easy and what they make hard, for whoever lets a player
drive from one map into the next without a new bake. The numbers were measured on 2026-12-28 between crofton-world,
odenton-md, gambrills-md, bowie-md and crofton-bowie-md, which overlap.

## What already fits

- **Heights agree.** The same junction in two maps has the same height within 0.1 m in 98 of 100 cases, once the curve of the
  earth is taken out (see below). Every map takes its ground from the same survey.
- **Positions agree** within 0.1 m for half of the junctions and within about 1 m for 99 of 100.
- **The pyramid tiles have one grid for the whole world.** `web/pyr/<z>/<x>_<y>` is cut by longitude and latitude, so a tile
  of the same name covers the same ground in every map. This is the layer to join the ground on.
- **Junctions have a name that is the same everywhere:** `junctions[].node` of a road is the number of the mapped node.
  Two roads of two maps that share this number meet there.

## What makes it hard

- **Every map has its own origin and its own flat plane.** Metres in the files are east, north and up of the plane that touches
  the earth at the map's origin (`frame.anchor` in the manifest). Moving one map beside another needs more than a shift:
  - The axes turn a little. North differs by 0.06° between crofton-world and bowie-md: 10 m at 10 km.
  - The earth curves away under the plane: 2 m at 5 km, 8 m at 10 km, 31 m at 20 km. The same place has another `z` in each
    map (4 m apart, for example, in the overlap of crofton-world and bowie-md).
  - Turn and shift the whole map as a rigid body, from one anchor through the earth's centre to the other. Do not add a height
    difference to each point. Up is then tilted by 0.09° at 10 km, which nobody notices.
- **Roads are kept whole.** A road that crosses the border is in both maps, and it goes on past the border of each, up to 4 km.
  Out there it has no ground of its own, and its height is a guess: up to 21 m off. Cut every road at the border, or prefer the
  map that has the ground there.
- **A road does not always have the same id in both maps.** The id is made from the smallest way number in the road. If the
  road is longer in one map, the id can differ, and so can the metres along it. Join by `junctions[].node`, not by road id and
  metres.
- **The main road is kept apart.** It is `spine` in the manifest and not in `branches`. In the neighbour the same road is an
  ordinary branch.
- **The 1 km tiles and the vector tiles have a grid of their own in each map.** They cannot be matched by name.
- **Things are cut off by where they stand**, so whatever lies on the border can be in both maps or in neither: buildings,
  walks, car parks, water, trees. In an overlap everything is there twice.
- **The far ground covers the neighbour.** `web/outer` starts at the map's edge and is coarse. It has to go wherever another map
  is loaded.
- **Decisions at the border know only one side:** which road has the right of way, signals, dead ends, sidewalks. A road
  cut at the border can count as a dead end in one map and run on in the other.
- **Photographs** can be of different years.

## What the bake could do to help

None of this is done.

- Write the mapped node numbers into `roadgraph.bin`, so that two graphs can be joined by them.
- Mark in each road where it leaves the map.
- Bake neighbours with a shared strip, 200 to 300 m wide, and say in the manifest where the map itself ends.
- Give maps that are meant to touch one origin. They must then lie within about 20 km of it, because of the curve.

As long as maps are small, one larger map is simpler: crofton-bowie-md took 73 minutes to bake and opens as fast as a small one.
