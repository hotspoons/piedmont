# Roads, lanes and signals

The roads are OpenStreetMap, measured against the lidar and drawn as splines with real widths. The
junction rules (who stops, where the signal stands, which phase runs) are **derived** from the
drawn network rather than transcribed, because suburban OSM records almost none of them.

## From OSM to a road network (bake)

`bake/piedmont_bake/osm.py` and `network.py`:

- **Identity:** a road is chained through shared end nodes by its `ref` (`I 70`, `MD 200`), else
  its `name`. Divided highways come out as two one-way chains. Ids are intrinsic,
  `r<smallest OSM way id in the chain>`, so adding or removing other chains never renumbers a road
  (a positional id once shifted 21 of 39 branch profiles onto the wrong roads).
- **The spine** is the world's primary road; every other chain is a **branch** with its junctions.
  `profile.json` and each branch's profile hold the road height every few metres from the lidar,
  the ground beside it (cut or fill) and the canopy.
- **Structures** are measured, not inferred: bridge-deck points (lidar class 17) within a few
  metres of the centreline whose deck continues the road's grade are a bridge you are on; planar
  undersides 4.5 to 40 m above the road are an overpass (or a gantry when short). OSM crossing tags
  are the cross-check.
- **Dead ends** are cul-de-sacs by default (a turning bulb sized by road class) unless OSM says
  `turning_circle`, or an author marks a true dead end (`dead_ends.json`). Driveways do not make a
  junction.
- **One way of travel, one class** (`travel.py`): a chain is cut where its ways change between one-way and two-way, where
  the class changes (over 30 m or more) and, except on the spine, where the number of lanes does (over 200 m or more), but never
  in a corner of more than 45 degrees: there the cut lies at the next point after it. A closed line whose ways do not all
  go round the same way is no circle and is cut too. A
  one-way piece always runs with its traffic, so `oneway` is `yes` or `no`, never `-1`. Up to 2026-12-29 a road took all
  of this from its first way, and 12 km of MD 197 were one-way. Two pieces of one street that meet end to end, with nothing else there, are
  still smoothed as one line. Where a divided road closes up they fork (`fork_lanes`). A cut is no dead end and no crossing.
- **Lanes:** OSM `lanes` per way; a road has the number that most of its length has. The spine has per-station lane counts
  and tapers.
- **The audit:** every export ends by holding each road against its ways and against `roadgraph.bin`, and stops with an
  error if one goes another way or has another class. `piedmont_bake travel <slug|all>` does the same for a baked map and changes nothing.
- **The heights:** the same place then holds every road against the lidar (`heights.py`): a deck against the measured surface,
  the ground against the bare earth; a tunnel cannot be measured and is only listed. Where a road moved by more than 0.5 m
  from the map before, the lidar says which is right. More than five places that got worse, by 1 m or by 0.5 m over 12 m of road, are a fault:
  the export says so, and `rebake` does not put the map live.
  `piedmont_bake heights <slug> [--old DIR]` lists them. A bridge is worked out whole, also where the road is cut in the
  middle of it (`bridges.across`), and a sample within a metre of a bridge's end is the bridge's.

## Junction control (`bake/piedmont_bake/intersections.py`)

| Rule | Value | Why |
|---|---|---|
| one crossing per node cluster | 20 m | merges the node pair an offset crossroads is drawn as, never two real junctions |
| a junction at all | 3 or more approaches | two arms is one road OSM happened to split |
| a signal governs a crossing | within 40 m | signals stand on each arm's stop line |
| opposing arms share a phase | 180 ± 40° | tolerant of a skewed crossing |
| stop-line setback | max(6 m, half the widest cross street + 1.5 m) | keeps the bar off the cross street |

**Who stops: class first, continuity second.** When classes tie, the road that runs *through*
outranks the one that ends at it (a T: the stem stops). Only two equal roads that both run through
are a true crossroads. Arms are grouped by **route** (name, then ref), so the two carriageways of a
divided road are one road. A motorway carriageway never stops, and a junction where every arm is a
motorway or a motorway link is a merge or split, not a stop-controlled crossing. A junction left
with no stopper is `uncontrolled`.

**Signals:** exactly one phase is superior (the phase holding the superior road). Default timings
are 120 s for the major road, 20 s for the minor, plus 4 s amber and 2 s all-red; more than two
phase groups round-robin. Every approach gets a mast, not every OSM signal node.

**Street-name blades** go on one corner, chosen from four candidates in preference order, because
only the viewer knows where the asphalt ends. Truncation keeps the suffix ("Thistle Brooke Ct").

**Sidewalks** that nobody mapped are guessed street by street (`walkguess.py`, `walkways.py`). Each side of a street
between two crossings has its own answer where one is mapped or tagged. A side without one takes the answer of the
streets of its kind that connect to it within 1,500 m, the nearer counting more, and not across a main road. Where no
such street has an answer, a street with a quarter of the ground beside it under roofs has one, and any other has none. `bake/piedmont_bake/sidewalk_zones.json` names areas the map does not
know about, with or without sidewalks; it adds to the rest, and never overrules what is mapped. `walks <slug>` does this
step alone on an exported map. `silent_walks` of a map (in `sites.json` or its `site.json`; not set: off) gives a sidewalk to
every street nobody mapped where at least that share of the ground beside it is under roofs, whatever its neighbours say:
0.15 for towns, 0 for every such street. More than half of what it adds at 0.15 is likely not there in the world.

## Drawing it (viewer)

| Module | What |
|---|---|
| `world/scene.ts` | the road splines (centripetal Catmull-Rom through the smoothed centreline), widths by lanes and class, the graded ground, branch building in chunks |
| `world/props.ts` | the road mesh split by surface class with real-scale UVs |
| `world/intersections.ts` | signals that cycle, stop bars, blades, lane arrows. The phase is a pure function of wall-clock time, so every client sees the same light |
| `world/furniture.ts` | masts, signs, kerbs, sidewalks, barriers. A pole is walked sideways from the node until it clears the asphalt |
| `world/structures.ts` | authored `flatten`, `suppress` and `bridge_over` intervals, applied before the spline is built |
| `world/overpass.ts` | grade separation: which carriageway the ground follows, and the deck colliders for the others |
| `game/traffic/signals-ecs.ts` | the signal controllers as entities the traffic reads: a fixed cycle by default; actuated and coordinated timing is the opt-in vocabulary |

**Bridges.** `bake/piedmont_bake/bridges.py` puts up every road the map tags `bridge`: the tag says where, the
lidar's surface how high. A reading counts only if a road could have got there from both ends; where nothing
was measured the deck runs evenly across. It runs at export, so an existing bake needs `export` and no lidar. Each is recorded in the
road's `structures`. What stands there is built by the viewer: see [Bridges](#bridges).

The road-band frame (along-track metre `s`, signed lateral offset, positive to the left of travel)
is how anything attached to a road is stored, so a re-bake that moves the centreline sideways keeps a
bridge over the road. `apps/game/src/editor/author/roadband.ts` holds the conversions.

## Sign conventions that bite

- three `rotation.y = θ` sends local +Z to `(sin θ, 0, cos θ)`; with `θ = atan2(dir.x, dir.z)` local
  Z runs along the road and local X is the road's left normal.
- **Left of travel** for a world direction `dir` is `(dir.z, 0, −dir.x)`.
- A **compass bearing** is 0 at north (−Z) and 90 at east (+X). A placement's `yaw_deg` is a
  bearing, rendered as `rotation.y = −yaw·π/180`.
- `buildings[].rect.yaw_deg` is a **maths angle from east** describing an axis; aligning a box to a
  footprint is `yaw = −rect.yaw_deg`. Get it wrong and a town mirrors, plausibly.
- `profile.ground_rel`: positive means the ground is above the pavement (a cut).

## Known gaps

- Branches have no per-station lane counts yet (only the spine does), and nothing turns
  `turn:lanes` into turn-pocket geometry.
- A junction just outside a world's road query is missing from the graph; signals there fall back
  to a single mast.

The audit behind these, and the plans for furniture, are
[specs/LANES-AND-SIGNALS.md](specs/LANES-AND-SIGNALS.md),
[specs/PLAN-STREET-FURNITURE.md](specs/PLAN-STREET-FURNITURE.md) and
[specs/DESIGN.md](specs/DESIGN.md) (section 5, every detection rule with its threshold).

## Guard rail

`world/guardrail.ts` stands a rail where a road is due one: a fast road (secondary and up; a slower one only
over a deep drop) with ground falling away beside it by more than one in three for two metres. Gaps are
bridged, ends lead in before the danger, and a run opens for every drive and side road. Near a mapped rail
nothing is added. It is built with the road, a chunk at a time, by the mapped barriers' own builder
(`buildBarriers`), so it is solid to the car.

## The barrier in a motorway's median

Few of these concrete barriers are mapped. `bake/piedmont_bake/medians.py` puts one where the two halves of a motorway
run side by side, level within 1.2 m, with 1 to 8 m between their lanes. It gives way to a mapped barrier, wall or
hedge, to mapped grass, to a median that is green in the photograph, and to a bridge or a tunnel. It goes into
`barriers` as a `jersey_barrier` with `inferred: true`, so both engines draw it like a mapped one. The export does this
after the heights of the roads are set.

## Levels

`world/levels.ts` answers which level a thing is on. It is pure, and nothing else decides it.

- Every station of a road carries one flag: up in the air, or on the ground. It is up where the bake found a deck
  (`elev_s`) and along the whole of a mapped bridge three metres high or more (`bridges.json`). The strips, the kerbs, the
  rails, the driving surface of a deck and the ground all read this flag.
- `site.groundAt(x, z, from)` is the surface under something at height `from`: the highest deck that is not above
  it, else the ground. Pass `from` wherever you know it. Without it you get whatever is on top, and under a bridge
  that is the wrong road.
- A driver has a road, so a traffic car takes that road's height (`Drivers.heightOf`, `onRoad`).
- The ground grades to roads on the ground only. No deck pulls it up.
- The graded raster can hold a bank of earth under the end of a bridge, because the bake measures where a deck starts.
  There (`UpField.doubted`) the viewer works the ground out from the road below.

A road and its bridge are put into the world in the same frame, after every road the bridge crosses has arrived. When a
junction bends a road that is already drawn, only the pieces it bends are built again.

**The bake decides who is above whom, and how high.** The survey looks from above, so the road under a bridge often gets
the height of the deck over it. `bake/piedmont_bake/tiers.py` puts that right for a whole map at once:

- **Order.** Every crossing gets an answer from the first of these that has one: a person, heights a whole crossing apart,
  the map's layer, bridge and tunnel tags, something the survey saw overhead, clearly different heights on a bridge, a road
  that jumps up to the other's height. If none has one, the two roads meet there. Stacks can have any number of tiers. If
  the answers at one stack form a ring, the weakest is turned round.
- **Heights.** All roads are solved together. Each point is pulled to its measured height, hardest where the road is on
  the ground. The conditions are room under a deck (4.9 m over a road, 6.2 m over a railway), the steepest grade of the
  road's class, one height where roads share a node, and a tunnel under its ground. The same map always gives the same answer.

`levelfit.py` collects the roads, railways, junctions and water of a map, and writes the heights back. The export runs it
after the junctions are placed and before the ground is graded, so everything after it reads one set of heights. It writes
`web/levels.json`: who is above whom at each crossing, what said so, and the room there. To say otherwise, pick the bridge
in the editor (Structures, Kinds) and turn the crossing round. That is an item of the kind `level_order` in
`structures.json`, and the next bake follows it.

**Tunnels.** The bake writes `under_s` on a road: the stretches that lie under the earth. `grade.py` leaves the ground over
them alone and lets it stand up straight behind the portal. `world/tunnels.ts` builds walls, a roof, lamps and a headwall at
each open end. Two roads in one tunnel have no wall between them. A tunnel is a bridge turned round:

- The ground a wheel stands on (`site.physGroundAt`) goes down to the tunnel's road. The earth over it is a surface of
  its own, handed out by `site.decksNear`, as a deck is.
- `site.groundAt(x, z, from)` answers the tunnel's road to whoever is down there, and the hill to everybody else.
- The materials of the ground leave out what stands in a mouth (`mouthCut`), for the eight nearest mouths.
- The sea is one flat sheet. `world/dryroads.ts` leaves it out along roads that lie lower than it, or a tunnel under
  a harbour would be full of water.

`probes/tunnel.mjs` drives through one tunnel and says where something stands in the lane.

**Wires.** `powerdoc.clear` runs after the levels: it makes poles and pylons taller where a wire would hang less than 6.5 m
(9 m for a high line) over a road or its deck.

To check a map, run `python -m piedmont_bake levels <slug|all>`. It reads the finished map and changes nothing. It lists
crossings with too little room, bridges below what they cross, decks that cross at one height, steep grades, steps where roads
meet, parapets between touching decks, buried roads, and roads under the earth without a tunnel. A dash means the map
did not keep the ground that check needs. With `--solve DIR` it puts the levels right first, on a copy in `DIR/<slug>/`, and
checks that. `probes/levels.mjs` asks every reader for the height at one crossing, and
`probes/arrival.mjs` watches one place while it loads.

## Bridges

The bake says what a bridge stands over. The viewer decides what kind of bridge that makes, and builds it. No map
has a list of its own.

| File | What it does |
|---|---|
| `bake/piedmont_bake/bridgedoc.py` | writes `web/bridges.json`: every bridge of a road, a path, a drive or a railway, with its length, its height, what is under it, its walks and its map tags |
| `world/bridges/bridgetype.ts` | the kind, by rule. Pure |
| `world/bridges/bridgeplan.ts` | where its piers stand, and how deep it is. Pure |
| `world/bridges/bridgemesh.ts`, `shape.ts` | its triangles, and the simpler ones a car can hit. Pure |
| `world/bridges/bridges.ts` | finds the decks of a road, builds them, and shows and hides them with distance |
| `world/bridges/bridgeview.ts` | makes meshes of the finished arrays. The only file here that knows three.js |

**The kinds.** The first rule that fits wins. A person's word comes first, then the map's tags, then this table.
A map's tag counts only when at least 45 % of the bridge has it.

| Kind | When | What it looks like |
|---|---|---|
| `culvert` | a road, 12 m or less and low | a thin slab with a rail |
| `slab` | 20 m or less; a path under 9 m | one flat slab |
| `beam` | nothing else is asked of it | concrete beams on capped columns |
| `steel` | 45 m or more to clear at once, or more than 22 m up; long paths; railways | painted plate girders |
| `box` | a bend tighter than 260 m, or a ramp longer than 110 m | a smooth hollow box on single columns |
| `haunched` | a big road over 150 m of water or more; long drawbridges | a box that is deep over its piers |
| `truss` | a small road over 28 m of water or more; a path of up to 48 m; a railway with 45 m to clear | steel frames on both sides |
| `arch` | tagged so | stone arches, closed at the sides |
| `cable` | a big road, 500 m of water, more than 32 m up | two towers and straight cables |
| `suspension` | a big road, 900 m of water, more than 35 m up | two towers, hanging cables |
| `timber` | tagged so; a low path | posts, beams and boards |

**What is under it counts.** `longestGap` tries a pier every two metres. The longest stretch where none can stand is
what the bridge has to clear at once. A pier never stands in a road, a railway or a path below, on any level. It is
moved along the bridge first, then turned to stand along the road below, then made one column under a wide cap, then
two columns outside everything with a beam across. If none of these fits, it is left out. The deck is made thin enough
to leave 4.5 m over a road below.

**Where streets join.** Nobody builds a junction in the air. A stretch that is only high, with no bridge in the map and no
road under it, is a bank when a street, a drive or a path joins it, or joins within 12 m of its end: the ground comes up to
it, and it has no parapet. A street that joins a real bridge is a deck itself for as long as the two touch, so the parapet
opens for it. A bridge that doubles back at one point is cut into two roads there (`travel.py`), for the same reason. A retaining wall that stands on a road's paving is taken out. `grade.py` decides this when the map is baked.
`python -m piedmont_bake openings <slug|all>` lays the parapets and walls out as the game does, follows every lane for 25 m from
every junction, and lists what stands across one. It ends with status 1 if a street is shut, and `rebake` holds such a map back.
Drives and paths that end on a real bridge are listed too, but do not hold a map back.

**Where decks meet.** A side has no parapet where another road's paving goes on at the same height. A ramp that lies on
a bigger road's deck is not built there: that road holds it up. A ramp is made as the bigger deck it runs into (`joins`),
or their undersides would not meet. The end of a road that is up in the air has a pier and not an abutment. An abutment
that would stand in a road below is moved outward, up to 20 m.

**The asphalt.** A deck is cut where its asphalt is (every 6 m, or 2 m on a short road), so the two never cross. A cut
that a straight line says as well is dropped.

**What is under a deck stays there.** Buildings, car parks and paths ask `beneath` in `scene.ts` for the ground. It
answers with the level below a deck. A building there is made no higher than the bridge, or is left out if there is no
room. A path is on a bridge only where it runs along it.

**Solid.** `solidsNear` goes to the physics with the decks (`site.decksNear`): parapets, piers, walks and abutments.
A parapet's solid stands upright on the road's side. One that leans is a ramp: cars went over it at 40 m/s.
`bridges-drive.test.ts` drives a car into every kind of rail, and down an open lane.

**Distance.** A road's bridge of 150 m or more is raised from as far off as it is big (`far-bridge:` units, 5 times its
length, 2.5 km at most), before its road is laid. Each bridge has two meshes. The fine one (posts, joints, bearings) is seen up to 240 m. The other is
seen as far as the bridge is big. One a quarter further off than that gives back its triangles and its
solid, and is built again, one a frame, when it is in sight again. `piedmont.site.bridges.list()` and `.stats()` say what is built.

**What they cost.** The whole frame, before and after, and the bridges' own meshes and triangles (2026-12-28, software
GL, 960 x 540, median of three). The rest of the world moves a little between two runs, so a few per cent is noise.

| View | Draw calls | Triangles | Bridge meshes | Bridge triangles |
|---|---|---|---|---|
| dc-beltway, US 1 interchange | 1794, now 1796 | 5.83 M, now 5.60 M | 267, now 48 | 225 k, now 223 k |
| dc-beltway, Springfield | 2636, now 2468 | 8.46 M, now 8.16 M | 287, now 82 | 380 k, now 252 k |
| annapolis-md, Severn bridge, from the road | 364, now 379 | 3.36 M, now 3.29 M | 2, now 6 | 27 k, now 19 k |
| annapolis-md, West Street overpass | 653, now 772 | 4.17 M, now 4.34 M | 4, now 16 | 36 k, now 31 k |

**By hand.** An area with `bridge`, `bridge_rail`, `bridge_pier`, `bridge_colour` or `bridge_span_m` sets all the bridges
whose middle is in it. An item of the kind `bridge_type` in `structures.json` sets one. `sayOf` puts the two together.

**A map without `bridges.json`** still gets its bridges, from `structures` and from each raised stretch with a road under
it. It has none of railways or paths, and no walks. To add the file to a finished map:

```sh
python -m piedmont_bake bridges <slug|all>              # writes web/bridges.json and nothing else
python -m piedmont_bake bridges all --out /tmp/look     # or into a directory of your own
```

**To look at one** without a graphics card: `node probes/bridges.mjs`, which takes pictures from a list of places and
counts what the bridges cost.
