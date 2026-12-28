# Trees, flora and canopy

Every tree in a world stands where the canopy model says a tree is, at the height it measured, and
is of a species the public record says grows there. This page covers the data (bake side) and the
drawing (viewer side).

## Where the trees come from

**Canopy height** is the backbone. Where lidar exists, the bake builds a canopy height model from
the classified point cloud: vegetation returns (or unassigned returns) minus the ground, 0 to 80 m,
zeroed over carriageways and under building footprints (`bake/piedmont_bake/lidar.py`,
`export.py`). Where lidar does not reach (outside the US, past a survey's edge), the Meta/WRI
global 1 m canopy-height model fills in (`canopy.py`, read straight from its public bucket).

**Species and ground cover** come from `bake/piedmont_bake/flora.py`:

```
LANDFIRE EVT class of every 30 m pixel               the spine: ~1000 named vegetation systems
  └─ species mix per class = f · (USFS FHP basal area over that class's pixels)
                           + (1 − f) · (the class name parsed against FIA's species list)
       f = the share of the class's pixels that carry any basal area
  └─ ground-cover class per class, by rule over LANDFIRE's lifeform, subclass and physiognomy
  └─ leaf cycle (evergreen, deciduous, annual) straight from the subclass
Daymet monthly climate at the site                   when it is green, never what it is
```

It is a blend rather than a threshold because both sources are data: LANDFIRE names a community
after its dominant tree, and FHP's basal area is dense in the East and sparse in the West. The
share `f` is reported per site as `canopy.coverage`.

The bake writes `flora.json`, a `flora` block in the manifest, and `flora_30m.png`, the class index
per 30 m pixel on its own lattice, so a tree on a canyon floor and one on the ridge above it can be
different species. Each species also gets `canopy_h_m`, the mean of this site's own lidar canopy
over the pixels where it carries basal area: that is what lets a 40 m stem in a redwood mix be a
redwood and an 8 m one a tanoak.

Bakes without a flora block fall back to an OSM land-use rule in the viewer.

## How the viewer draws them

| Module | What it does |
|---|---|
| `world/flora.ts` | reads the flora block: the class grid, `mixAt(x, y)`, `leafCycleAt`, seasonal curing |
| `world/species.ts` | which catalogue plant stands for a recorded species |
| `flora/catalog.ts` | the species: form (height, crown, forks, limbs), twig, bark, colours for summer, autumn and spring. Colours are by eye; `palette.ts` brings the leaves down to what a leaf reflects |
| `flora/treegen.ts` | grows a plant from its form: our fork of ez-tree (`LICENSE-ez-tree`). Leaves and branches are laid out in rank order, so any prefix of the index is a thinner tree |
| `flora/leafatlas.ts`, `leafshapes.ts`, `bark.ts` | the twig and bark sheets, drawn in code at load. They hold shade, normals and thinness, never colour |
| `flora/palette.ts` | one small table texture, a row a plant. Mesh, card and undergrowth all read their colour from it, so a season is a rewrite of the table |
| `flora/phenology.ts` | the year of each species, see below |
| `flora/plantmaterial.ts` | the leaf and wood shader: wind, crown and stand shade, thinning, the hand-over |
| `flora/lodmath.ts` | every rule of detail, in pixels per metre: how much of a crown is drawn, when a tree changes hands, the fade clock |
| `flora/impostor.ts` | far trees: each species photographed at load from eight sides and several heights as shade, normal, depth and openness, then lit in the shader by the same sun, shadows and palette as the mesh |
| `flora/undergrowth.ts`, `understorey.ts` | shrubs, ferns, saplings, tall grass, flowers and fallen leaves, by ground class, in tiles laid out ahead of the eye |
| `world/trees.ts` | which trees are meshes now, and the draws for them |
| `flora/lattice.ts`, `choose.ts` | where a tree stands and which it is, from the canopy: one rule for both planters |
| `world/farwoods.ts`, `farworld.ts`, `keepout.ts` | the woods beyond the near planter, to 6 km, laid out in a worker: one card a tree to 1.5 km, then one for four, then one for sixteen |
| `world/streettrees.ts` | street trees from the city survey and rows guessed where there is none, kept off the kerb |
| `world/treebudget.ts` | adapts the near-tree radius live: the cost of a wood is canopy fill, so it bounds the number of modelled trees near the eye (`TREE_ADAPT_*`) |
| `world/groundcover.ts` | eighteen ground classes (annual grassland, chaparral, conifer duff...), each a set of multipliers on the season palette, a blade style and a floor texture |
| `flora/groundmap.ts` | the ground as the graphics card draws it, from straight above, into two square textures round the eye (256 m at 0.25 m, 768 m at 0.75 m): height, how much is grass, how tall, how much litter. Pavement, walks, lots, water and buildings are drawn over it and say "nothing here" |
| `flora/turf.ts` | grass as paint: the same blades, in the same colours, on the ground under the standing ones and beyond them |
| `flora/sward.ts` | single blades of grass and single fallen leaves, planted from that map in the vertex shader. The processor only lists which 4 m patches are in view |
| `flora/tufts.ts` | clumps of rough grass as cards, planted the same way, out to `GRASS_SPRITE_RADIUS` |
| `flora/litter.ts` | the fallen leaf's material: lit, curled, both sides |
| `world/grass.ts` | puts the four together: how blades are lit (light through them, their own shade), season and class, what is hidden while the eye is far above |
| `world/beds.ts` | shrubs along the foot of houses, by rule, from the house's own walls and doors |
| `world/footing.ts` | where a building's floor stands: above the highest ground it touches, on a foundation down to the lowest |
| `sward.html` | a test page for one patch of ground: `sv.season`, `sv.sun`, `sv.eye` |

**Nothing grows in water.** `world/channels.ts` holds the streams, ponds and rivers of every tile as it arrives, and
`seaOver` tells the sea by the height of the ground under it, as `site.waterAt` does. The near trees, the undergrowth,
the picture of what grass may grow (`growthAt`) and the far worker's `KeepOut` all ask there when they plant, never per
frame. The last 0.8 m to a bank (`BANK_M`) counts as land, so rough grass stands with its feet in the shallows. Water
that streams in after its ground was planted has that ground planted again. No bake is involved.

**The hand-over** from card to mesh is a matter of time, not distance. When a tree is large enough on
the screen (`SWAP` in `lodmath.ts`, with a margin so it does not go back and forth) it is stamped,
and for half a second the two are drawn in complementary dots of one blue-noise pattern. A tree at
rest is always wholly one or the other.

A tree keeps every leaf to about 60 m, thins to three in ten by 160 and becomes a card at about 180 (at 17,
6.5 and 6 pixels a metre; a zoom or a larger window moves all three out). Its twigs go sooner, where one is thinner
than a pixel, and they are half the corners (`WOOD`, `TIERS`). The crown that casts has a band of its own
(`SHADE`), for a shadow map is coarse. The frame budget may move all this by 0.85 to 1.5, no further.
In every shadow box a tree casts from its mesh or from its card, never from neither: a low sun brings the shadow
of a tree whose mesh stopped casting (some 50 m off) into the nearest box, 32 m wide.

**The year** follows the game's date (`setDay` in `world/scene.ts`), unless a season is pinned by the
URL or by hand. Each species has a day it starts to turn, a height of colour, a day it is bare, the
leaves it holds through winter and a day it leafs out. The days are for the Maryland piedmont and are
general knowledge, not a measurement. A site is moved by its own measured year (next paragraph), by its
October warmth (Daymet) where that is missing, and by latitude where both are. The catalogue's autumn colours are what a
species wears on 18 October there. Colour changes every day; leaf fall moves in steps of 4 %, because
each step photographs that species' cards again.

Trees are bare by the end of November, bud in late April and are full about ten days later. What a few
kinds hold through the cold comes down in late winter. With `WINTER_TREES` off a map keeps the look of 22
October from November to late April instead (`plantDay`).

**Elsewhere has its own year**, and no table says which: the bake measures it (`web/greenness.json`,
`bake/piedmont_bake/greenness.py`; [bake.md](bake.md#climate-and-sky)). `flora/greenness.ts` holds the same
measurement for Crofton (`HOME`), where the palettes and dates were drawn, and hands out only the difference:
days for the trees (when half of their leaf is out, and off), and for the grass a number from -1 (as green as
grass gets) to +1 (cured) that `moveLook` (`visuals/season.ts`) applies to the season's look. So Crofton is
unmoved, a Californian hill is green in February and gold in July, and south of the equator the year turns by half.
A species that drops its leaves in summer drought is not known to it: trees move as one.

**A bare crown keeps its twigs.** A card is a twig with leaves on it; when they fall the card stays and draws
the bare wood of it (the sheet's aux alpha, `LEAFED_GLSL`), in mesh and photograph alike. Bare stems shade one
another from a low sun (`standAt`), or a wood in January is lit like a fence.

**Winter grass is two grasses**: `uSwFade` is the share of the sward that has gone dormant, in patches from a
hand to a few metres across, pale tan beside dark green.

**Leaves let light through** by one rule for mesh and card (`visuals/leaves.ts`, `LEAF_TRANS*`).

**What it costs**: in a Crofton wood on an M4 Pro at 1200x1223 (other tabs blank, median frame timed to
the GPU's finish) 14.1 ms, of which 7.8 is the scene without vegetation; frame interval p50 16.5 ms.
With crowns whole to 60 m and grass everywhere (2026-12-25, 1681x1223, detail ultra, one street view): 20 ms, where
it was 16.6. Of that the grass is some 2.8, the near trees 2.3, all shadow drawing 4.3.

`flora/viewer.ts` shows single plants, for work on their shape.

Trees are planted from canopy cells (a cell of 3 m or more on a lattice, never within a few metres
of a pavement edge). Two planters do it by the same rule: the careful one (`world/props.ts`), which knows the
roads and houses as they are drawn, to `TREE_FINE_M`, and the far one in a worker, which is told of them. A tile of the far
one goes out of the picture when the careful one has decided all of its cells. Trunks collide (`PHYS_TREES`), queued nearest first so a replant does not
build hundreds of colliders in one frame.

**Where grass grows** is one rule in the ground's own shader (`swardSpot` in `flora/undergrowth.ts`): it
gives a spot's cover, height and litter from the canopy, the ground class, the slope and the distance to a
pavement. The ground is painted by it, and the ground map is drawn by it, so blades never stand where the
ground shows none and no bare ground is left where it shows grass. There is no queue and nothing to wait
for: a map is one draw of the ground, a few times a second at any speed, and the window reaches past what is
planted from it. Measured at one metre a frame: 0.2 ms of processor time at the median, 1.2 ms at p95.
Roads keep the first metres mown, and a highway its whole verge and median (14 m). The last hand's breadth
at a pavement is bare: dirt, crumbs and blown leaves in a ragged strip (`roadsideBare`, `roadsideDirt`).
The season's tint is on the air photo only (`uPhotoTint`), one uniform for every sheet of ground: tinted by
material, the strips beside the roads parted from the terrain tiles in every month but summer.
A new kind of ground takes part by carrying `userData.sward` and calling `swardSpot`; a new hard surface by
hanging under one of the `hard` roots (`grass.roots` in `world/scene.ts`).

Blades and paint must agree in brightness, for one fades into the other. `swardGain` is a fit to
measurements in `sward.html`: standing blades are 1.5 times the paint under a sun at 50 degrees, 1.8 at 25,
2.2 to 2.6 at 12. From some 25 m a blade also gives up what is its own (turn, tone) for the sward's mean, or a
lawn from above is full of sparks. `lod/vegmask.ts` still streams an excess-green mask, for diagnostics only.

Adjustment areas (Place → Areas) correct all of this per polygon: canopy scale and offset (baked
into the height model at load, so they change the tree list too), tree density (thinning only),
species, grass height and density, crop rows.

## Open work

- Chaparral and coastal scrub have no woody geometry yet; they draw as dense ground cover.
- Floor textures are painted per class with a recipe; the real sets belong to the texture pipeline
  (`pipelines/surfaces`).
- Alaska and Hawaii are wired for LANDFIRE but untested.

The full study, with every source evaluated, the readouts per site and the traps in each service,
is [specs/FLORA.md](specs/FLORA.md).
