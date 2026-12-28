# Terrain, tiles and streaming

How a baked world gets from the volume into the frame: what the bake writes, how the viewer
streams it, and the one rule that keeps the ground, the road, the grass and the physics agreeing.

## Three sizes of bake, three layouts

| Kind | What the bake writes | How the viewer loads it |
|---|---|---|
| **road band** (the original: one road, a few km) | one image per layer: `dem`, `chm`, `naip`, the horizon | whole, at boot |
| **network**, a few km across | the same, plus 1 km tiles on the projection grid (`web/tiles/0/<x>_<y>`, one `pack-1` blob per tile) | heights decoded up front, imagery streamed (`lod/tiles.ts`) |
| **world** (tiled network, any size; sharded above 10 km) | an LOD **pyramid** on the geographic quadtree (`web/pyr/<z>/<x>_<y>.pack` + `.jpg` + `.ktx2`), per-cell **vector tiles** (`web/vt/0/<x>_<y>.json`) | streamed against the camera (`lod/pyramidstream.ts`) |

The manifest (`web/manifest.json`, types in `apps/game/src/world/site.ts`) says which: `layers.dem`
etc. for single images, `layers.tiles` for flat tiles, `layers.pyramid` for a pyramid, `vt` for
vector tiles. Everything new targets the pyramid; the flat paths stay for older bakes.

## The pyramid

`bake/piedmont_bake/pyramid.py` writes it; `apps/game/src/lod/pyramidstream.ts` streams it.

- **Scheme:** the geographic quadtree shared with trailworks and the engine (`tileBounds` /
  `tileOf` in `@apex/engine/geo/wgs84.ts`): level z has 2^(z+1) columns and 2^z rows. At 39° N, z14
  is about 1.2 × 0.95 km and is the leaf; the root is the coarsest level that covers the world.
- **Quad closure:** a tile subdivides only when all four children exist, so the bake emits every
  sibling of a wanted tile (an empty marker where there is no data). Without that, a region
  boundary freezes at a coarse level.
- **A tile** is a `pack-1` blob (uint32 LE header length, a JSON header
  `{rev, files: {name: [offset, length]}}`, then the payloads): the height (`dem.png`, RGB-encoded:
  R high byte, G low byte, `zmin + v × zscale`), canopy, and on graded levels the bare earth
  (`bare.png`). The imagery is a `.jpg` with a `.ktx2` twin (ETC1S with mips, stored bottom-up so it
  matches three's `flipY` upload); `layers.pyramid.texture_ktx2` is set only when every tile has a
  twin.
- **Decode** happens in a worker (`lod/tiledecode.worker.ts`), which also builds the terrain grid
  and normals, so the main thread only wraps arrays.
- **Selection** is screen-space: a tile subdivides when it covers more than a set number of metres
  per pixel. **Loading is nearest the eye first**, so the ground under the camera is never the tile
  left waiting while the budget fills with the far ring. A tile is **dropped** only when something
  else already covers its ground (a parent waits for its children to arrive), or when it left the
  view. Fetches in flight are re-checked for wantedness on arrival.
- **Budgets:** decoded bytes resident and fetches in flight are capped; the farthest tiles are
  evicted first.

## The ground past the map's edge

`bake/piedmont_bake/outer.py` (what: `outerplan.py`) carries the same quadtree on past the edge, coarser with distance, out to
the horizon an airliner sees: z13 for 12 km, z12 to 40, z11 to 70, z10 to 120, z9 to 200, z8 to 300, z7 and the z6 roots to 400 km.
Elevation and pictures only: no OSM, so no roads, buildings, trees or physics come from it, and none are asked for.

- **Files:** `web/outer/<z>/<x>_<y>.pack` and `.ktx2`, and `web/outer/index.json`, which has the shape of `layers.pyramid`. The
  manifest carries only `layers.outer`: `{file, zmin, zmax, reach_m, tiles, bytes, sources}`. `web/pyr/` is not touched, so taking
  the outer world out is dropping that one entry (`piedmont_bake outer <slug> --remove`).
- **A tile** is a `pack-1` as above, with `dem.png` of 112 x 112 (the drawn grid has 14,000 corners at most) and a 512 x 512 picture.
  The outermost samples are the height **on** the tile's edge, so two tiles of a level have the same numbers there.
- **`edge` tiles** are the map's own tiles whose data ran out part of the way: the map's part as it was, the rest completed. They
  stand in for the map's tile of that name; canopy and bare earth come along.
- **Open water** is painted one blue, sRGB (20, 42, 56), and the ground shader knows it by that hue (`SEA_PARS` in
  `world/outerground.ts`): no season, no snow, and it shines a little. Nothing else says a pixel is sea. Its height is 3 m under
  sea level (0 at the map's edge), for the game's own sheet of water lies over it out to some 25 km and fades into it.
- **In the game** `joinIndex` puts both indexes together for one `PyramidStream`; the roots are always held. Tiles coarser than the
  map's coarsest leave its rectangle out, where the overview is better, and `heightAt` does the same. Turf and a wood's floor, which the shader draws near the eye, end 150 m past the
  map, where nothing grows on them. A map that is a single raster
  gets a stream of the outer tiles alone. Where there is an outer world the horizon sheet is not loaded.
- **Colour:** the satellite composite is brought to NAIP's middle and spread over the map and the ring round it, what is left
  between them fades out over 9 km, and the pyramid's own grading goes on top, about one grey for all tiles.

## The graded ground

The road is not draped on the DEM; the DEM is graded to the road. On a graded bake
(`layers.pyramid.graded`), the fine pyramid levels (z13 and z14 at mid latitudes, pixels under 6 m)
carry the ground **with every road's grade already folded in**, computed at bake time by
`bake/piedmont_bake/grade.py`, a line-for-line port of the viewer's `gradedHeight` in
`world/scene.ts` (the station field, `edgeDistance`, centripetal Catmull-Rom splines checked
against three.js to 1e-9 m, junction meets, cul-de-sac bulbs, driveways). The physics heightfield
and the terrain strips then read the raster instead of grading every sample. Exceptions keep the
formula: a cell that spans a step between two carriageways (`RASTER_CLIFF_M`), decks (the raster
there is the earth below), and worlds whose `ground_offset_m` adjustments are active. `?grade=runtime`
forces the old path for an A/B; an older bake grades at run time exactly as before.

The bake refuses to ship a grade that sits off the earth (`GradeFault`, median beyond 0.5 m) or
junctions in another frame.

## One surface, one height function

Every bug shaped like "green stuff on the road", "ribbons on the embankment" or "the car shakes"
has been two meshes modelling the same ground at different samplings. The rule:

1. **The carriageway spline is the road height.** It drives the asphalt, the paint, the strip
   under the pavement, the car and the camera.
2. **The strip (`world/strip.ts`) is the only ground near a road**: 1 m across by 2 m along, at the
   road height under the pavement, blending to the DEM over 7 m. The coarse terrain is sunk beneath
   it. On a bridge the verge stops at the parapet.
3. **The horizon exists only outside the near terrain's footprint.**
4. **Authored grade changes happen before the spline** (`structures.json` `flatten`).
5. **Physics stands on the same function** (`new Terrain(phys, site.groundAt)` in
   `game/world/physics.ts`): the wheels and the picture cannot disagree.
6. **A stream's channel is part of that function** ([below](#streams)).

Where two carriageways cross at different heights, the ground follows the earth and the elevated
one is a **deck** with its own trimesh collider (`world/overpass.ts`); the bake records which
stations are decks (`spine.elev_s`, `branches[].elev_s`) so the viewer and the raster agree.

## Streams

A finest tile is drawn with 12 m cells, wider than most streams. So the hillside covered the water, and someone standing
beside it stood inside the drawn hill. The bake measures each stream's channel (`bake/piedmont_bake/streambed.py`: the
course, the width, the banks 1, 2.5, 5 and 8 m out on each side, and what it runs over). Three files use it:

- `world/streambed.ts` changes a height: a bed under the water, a clean waterline, the measured banks, and back to the
  terrain 8 m out. `heightAt` in `scene.ts` goes through it, so everything that asks for the ground gets the same answer.
  Where the bake graded the ground for a road, the road stays. Whether a road is a bridge is still decided by the earth
  without the stream (`bareAt`).
- `world/streammesh.ts` draws that ground finely near the eye. It takes the tile's own cells out and puts a finer grid in
  their place. The edges of the grid lie on the cells next to it, so there is no crack and nothing to sink.
  Where the next block is still coarse, a wall closes the step between the two; it goes once that block is fine too.
- `world/streamrocks.ts` places the rocks, by the type of bed and by how rough the survey is. The nearest ones that
  stand knee high and more are solid (`refreshRocks` in `game/world/physics.ts`, `PHYS_ROCK_RADIUS_M`, `PHYS_ROCK_BUDGET`).

`visuals/streamground.ts` and `visuals/streamrocks.ts` put these on the screen. They are the only parts that use
three.js. The work is cut into small steps, and a frame stops at the first step past 2 ms
(`window.__streams.ground.stats` has the longest frame and the longest step). The settings are `STREAM_FINE_M`, `STREAM_FAR_M`, `STREAM_ROCKS` and `STREAM_ROCKS_MAX`.

A map baked before this has no channels, and its streams look as they did. `waterways` adds them
([bake.md](bake.md#running-it)). An area in the editor can change the bed and the width of its streams.

`node probes/getout.mjs` leaves a car and a boat beside streams in the running game and compares the feet with the drawn
ground and the water.

## Streaming everything else

The road network, buildings, furniture, grass and trees are built near the eye and in budgeted
slices, never in one call stack:

- `world/budget.ts`: a `Budget` hands out main-thread time; `await b.tick()` yields to the next
  frame when this one is spent. It must not wait on a frame that is not coming: a hidden tab gets
  no `requestAnimationFrame`, so it falls back to a macrotask.
- `world/streamscale.ts`: the **frame governor**. The frame loop measures its own CPU and scales
  every builder's budget (grass, tree planting, the grading pump, building fill) toward
  `STREAM_TARGET_MS`, with a floor so the world keeps arriving.
- **Direction of travel:** the builders rank work by a focus point `STREAM_LEAD_S` seconds of travel
  ahead of the eye; a unit covering the eye always comes first, and one behind counts triple.
- `world/branchchunks.ts`: long roads are cut into chunks on a shared 6 m station grid, so a 60 km
  motorway never lands as one unit, and neighbouring chunks abut exactly.
- **Vector tiles** (`vt`): buildings, branches, furniture and other arrays live per 1 km cell in
  site metres and are fetched only near the eye (`loadVectorTile` in `world/site.ts`, fetched with
  `cache: 'no-cache'` so a re-export is seen).

## What is still loaded whole

Some files and runtime structures are still loaded or kept for the whole session: the 8 m overview
DEM and canopy, `context.json`, the full manifest, the NAIP overview, and nothing streamed is ever
unloaded yet. [specs/PLAN-MONOLITHS.md](specs/PLAN-MONOLITHS.md) measures each and lays out the
order to break them up; [specs/PLAN-WORLD-SCALE.md](specs/PLAN-WORLD-SCALE.md) is the map of what
stands between the current bake and a world of any size.

## Further reading

- [frames.md](frames.md): why the metres are ENU about a geodetic anchor, and how a raster is
  placed on the ellipsoid.
- [specs/PLAN-STREAMING-WORLD.md](specs/PLAN-STREAMING-WORLD.md),
  [specs/PLAN-OPEN-WORLD.md](specs/PLAN-OPEN-WORLD.md): the plans behind the pyramid and world bakes.
- [bake/README.md](../../bake/README.md): the graded raster and the KTX2 twins, with their
  measurements.
- [performance.md](performance.md): what the governor and the budgets were tuned against.
