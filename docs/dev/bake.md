# The bake

`bake/` is the Python package `piedmont_bake`. It pulls everything the public record knows about a
place and writes one directory, `$PIEDMONT_DATA/sites/<slug>/`, with a `web/` subtree the game
reads. Nothing is generated in the browser that could have been computed here, and nothing here
knows what a three.js mesh is.

Its own README, [bake/README.md](../../bake/README.md), lists every file a site directory holds
and the traps in each source. This page is the map.

## Running it

```bash
cd bake
.venv/bin/python -m piedmont_bake fetch <slug>          # bake one site (or `all`); --skip lidar for a quick pass
.venv/bin/python -m piedmont_bake world <slug>         # a large one: plan, every block, finalize, in one command; repeated, it goes on where it stopped
.venv/bin/python -m piedmont_bake export <slug>         # rewrite web/ without fetching again
.venv/bin/python -m piedmont_bake rebake <slug>         # a finished map with today's rules, staged and looked over (below)
.venv/bin/python -m piedmont_bake waterways <slug>      # river banks and lakes from OSM again, and the water measured anew, in place
.venv/bin/python -m piedmont_bake waterways <slug> --stage DIR     # measure the streams of a finished map into DIR, touching nothing
.venv/bin/python -m piedmont_bake waterways <slug> --install DIR   # put them into the map; the old water is kept in DIR (--restore DIR)
.venv/bin/python -m piedmont_bake footprints <slug>     # rebuild buildings (with multipolygon ones and courtyards); then export
.venv/bin/python -m piedmont_bake plan|shard|finalize   # a sharded bake, step by step (finalize --prune drops intermediates)
.venv/bin/python -m piedmont_bake prune <slug|all>     # reclaim a shipped world's intermediates (--all, --dry-run)
.venv/bin/python -m piedmont_bake publish <slug>        # mirror to an S3-compatible bucket
.venv/bin/python -m piedmont_bake.verify                # is every site safe to publish?
.venv/bin/python -m unittest discover -s tests          # the unit tests
```

Other subcommands: `sites` (photos → `sites.json`), `report`, `context`, `vectors`, `promote` /
`rollback` (swap a staged export live), `flora`, `areas` (propose adjustment polygons). The `just
bake-*` recipes wrap the common ones.

It reads its site list from `sites.json` (`$PIEDMONT_SITES`) and writes `$PIEDMONT_DATA`. The
world editor does not call these by hand: it materialises its worlds into `sites.json` on the
volume and runs `fetch` (or the three sharded phases) as a local process, a Kubernetes Job or a
Docker container, always with `PIEDMONT_PYRAMID=1`. Every world drawn in the editor is a **network**
site (`kind: "network"`: every road chained, the primary as the spine, the rest as branches with
junctions) baked into a pyramid.

A site in `sites.json` can have a `name`, the title people read ("DC Beltway"). The bake writes it
into `sites/index.json` as `name`. A map without one has no `name` there.

## Roads closed for works

OpenStreetMap maps a closed road as `highway=construction`. At the start of an export `closedroads.py` draws such a way as
the open road it is, when its class is tertiary or larger or a link of those, its chain joins drawn roads at both ends, and
a road can be seen there:

- in the survey: the bare earth is even to 3.2 cm over 6 x 4 m, and not steeper than 14 %. On a bridge there is an even
  deck at least 1.5 m over the earth.
- in the photograph: the line is neither green nor the red of bare soil. Where trees hide the line, the way is left out.

The limits are measured on known roads and on lines beside them (the numbers are in the file). What was opened, and what was
refused and why, is in the map's `closed_roads.json`. A road that was opened has `closed: true` in the manifest and the
tiles, and flag 64 in `roadgraph.bin`.

`closed_roads` in the map's entry in `sites.json` is the setting: `open` (also when it is not there) or `as_mapped`, which
draws none of them. The world editor shows it under Roads. It takes effect at the next export; OpenStreetMap is not asked again.
A map whose survey was cleared away (`prune`) keeps too little to look at the ground, and opens none.

## Making a finished map anew

When the rules of the bake have changed, a finished map gets them with one command. It asks for nothing that is
cached, and it does not touch the live map:

```bash
.venv/bin/python -m piedmont_bake rebake <slug>             # stage it and look it over
.venv/bin/python -m piedmont_bake rebake <slug> --check --promote   # look again, and put it live if it passes
.venv/bin/python -m piedmont_bake rollback <slug>           # undo: the map before comes back
```

It does these steps, each of which is also a command of its own:

1. `export <slug> --staged --keep-water` writes the new map to `web.staging`. The water stays as it was measured
   (`water.json`); `--measure-water` measures it again.
2. `wires <slug> --web <staging>` hangs power lines on their own towers, if any hang on another line's.
3. `compare <slug>` names what the live map holds and the new one has not.
4. `levels` counts what is wrong with the heights of the roads, live and staged, side by side.

A map is held back, and the exit status is 1, when something is lost, or when there are more crossings without room,
in the wrong order or undecided, more steps at joints, or more buried roads than before. `--anyway` lets it pass.
`rebake all` goes on with the next map when one fails.

`promote` swaps `web` and `web.staging`. So the backup of the live map **is** `web.staging`, and the next export into it
takes that backup away. Copy it first if you want to keep it longer.

**A new map needs none of this.** `fetch` ends in the same export, so it has the same rules from the start: the levels,
the bridges, the wires, the ground past the edge, and a pyramid, however small the map is. `compare` has
nothing to compare it with; look at `levels <slug>`.

**Streets.** A site with a `roads` list has only those roads. For a town give it `"all_streets": true` and a `boundary`
(longitude and latitude, corner by corner): the box round the town's limits and some 600 m more. Keep `lat` and `lon`
when a map is fetched anew. They are its origin, and every coordinate in programs and edits counts from there.

## The stages of `fetch`

| Stage | Module | What it produces |
|---|---|---|
| frame | `geo.py` | the site's UTM projection for fetching, its geodetic anchor, and `Frame.to_enu3`, which every coordinate the bake writes goes through ([frames.md](frames.md)) |
| roads | `osm.py`, `network.py` | the spine and branches as chains with tags by along-track metre, crossings, junctions, dead ends, driveways and stubs; every tagged feature in the area as `osm.geojson` |
| elevation | `dem.py`, `horizon.py` | USGS 3DEP bare earth (1 m, else 1/9 or 1/3 arc-second), Copernicus GLO-30 outside the US; a 30 m horizon out to 30 km. The 1 m tiles are named by their 10 km cell (`x` the west edge, `y` the north edge), and the bake reads which project holds each cell from the `prd-tnm` bucket, so a bake does not wait on the USGS catalogue. A lattice with no heights is fetched again, and a bake stops if every vintage still leaves it empty. One product per 10 km tile is fetched (the newest vintage); a product is bounded by its project, not its tile, so if the warp leaves holes the older vintages are fetched and painted underneath |
| imagery | `naip.py`, `naip_pc.py` | NAIP from the Planetary Computer (one year chosen for the whole world, older flights fill holes), USGS ImageServer as a fallback, Sentinel-2 outside the US |
| point cloud | `lidar.py`, `lidar_sources.py` | USGS and NOAA Entwine (EPT) octrees walked directly (no PDAL), TNM delivery tiles as the last resort; ground, surface, canopy, bridge-deck and building rasters at 1 m, the along-track profile, detected structures. The cloud is read in batches and written to disk; a profile, the pavement measure and the rock measure each read only the points they need |
| canopy fallback | `canopy.py` | the Meta/WRI global canopy model wherever lidar did not cover |
| flora | `flora.py` | LANDFIRE classes, species mix, ground cover, Daymet climate ([flora.md](flora.md)) |
| geology, cuts, rock, water | `geology.py`, `cuts.py`, `rock.py`, `water.py`, `streambed.py` | Macrostrat units; cut faces from DTM transects with rock type; exposed rock; waterways laid along the lidar's low line, as wide as the banks OSM maps or the survey shows, with their banks and bed, falls and rapids |
| junctions, sidewalks, buildings | `intersections.py`, `walkways.py`, `buildings.py` | junction control and signal phases ([roads.md](roads.md)); sidewalk zones; footprints with measured heights and points of interest. A roof, a bridge, and anything under the ground are not stood on the street |
| surface | `surface.py` | pavement class every 20 m from lidar intensity, imagery brightness and OSM |
| levels | `tiers.py`, `levelfit.py` | who is above whom at every crossing, and the heights of all roads together, before the ground is graded; `web/levels.json` ([roads.md](roads.md#levels)) |
| bridges | `bridgedoc.py` | what every bridge stands over, as `web/bridges.json` ([roads.md](roads.md#bridges)); `python -m piedmont_bake bridges <slug\|all>` adds it to finished maps. The OSM file is read one feature at a time, so a map the size of the Beltway can finish this after the manifest is written |
| routes | `roadgraph.py` | every road as one graph to find a way over, as `web/roadgraph.bin` ([roadgraph.md](roadgraph.md)); `python -m piedmont_bake routes <slug\|all>` adds it to finished maps. The OSM file is read one feature at a time |
| places | `places.py` | the cities and towns of the map, with the state of each, as `web/places.json`; `python -m piedmont_bake places <slug\|all>` adds it to finished maps |
| brand logos | `logos.py` | the known brands’ own logos for their signs, as `web/logos.*` ([below](#brand-logos)) |
| the ground past the edge | `outer.py`, `outerplan.py` | 3DEP heights (Copernicus GLO-90/30 where it has none), NAIP for 12 km round the map and the ESA WorldCover Sentinel-2 composite beyond, water from ESA WorldCover; no OSM. Part of every bake; `python -m piedmont_bake outer <slug or all>` makes it for a map already baked, going on where it stopped. `--reach KM` or `PIEDMONT_OUTER_KM` (400; 0: none), `--out DIR` writes elsewhere and `--install DIR` puts that in place with a backup, `--remove` takes it out ([terrain.md](terrain.md)) |
| export | `export.py`, `network_tiles.py`, `pyramid.py`, `grade.py`, `ktx2.py` | the `web/` tree: manifest, vector tiles, the LOD pyramid with graded ground and KTX2 twins ([terrain.md](terrain.md)), `sites/index.json` |

`manifest.json` beside the site records what was fetched, from where, when and how long.
**Everything downloaded is cached** under `$PIEDMONT_DATA/cache/` (Overpass responses by query
hash, DEM and NAIP pieces, lidar), so a re-bake is mostly offline.

## Sharded bakes

A world too big for one job goes **plan → shard → finalize** (`shards.py`):

1. **plan** (one small job): resolves the frame, runs the road query once over the whole region,
   decides dead ends once (they are a property of the whole graph), and assigns each chain whole to
   one shard and each 1 km tile to one shard. Road identity is fixed here and cannot change per
   shard.
2. **shard** (N jobs in parallel): each fetches and profiles its own block plus a padding margin,
   and writes `shards/<i>/` in the site layout.
3. **finalize** (one job): mosaics the per-shard rasters, unions tiles and branches, stitches the
   primary road's profile by cumulative `s`, de-duplicates features by OSM id, fetches the global
   canopy where lidar left gaps, and runs the same `export_site` a single bake runs. Once `web/` is
   written it prunes the intermediates it no longer needs (`--prune`, which the world editor passes by
   default): `shards/`, the merged `lidar/`, `canopy_global.tif` and the mosaic `.ovr`s. A finished
   world is `web/` — the manifest references nothing else — so leaving them is what filled the 500 Gi
   bake volume. `piedmont_bake prune <slug|all>` does the same to an already-shipped world; keep the
   intermediates for a re-export with `PIEDMONT_KEEP_INTERMEDIATES=1`, or drop the merged rasters too
   with `--all`.

The world editor shards automatically above a 5 km half-width, in blocks of at most 10 km, up to
36 of them (`PIEDMONT_EDITOR_SHARD_ABOVE_M`, `_SHARD_SIDE_M`, `_MAX_SHARDS`); a bake request's
`"sharded": false|true` overrides. Sharding needs a Job runner (Kubernetes or Docker), and shards
spread across nodes with topology spread constraints. A large block peaked near 139 GiB of memory
on the reference cluster, which is what the default bake resources are sized for.

### DC and Crofton from the repository

`bake/sites.json` has the large maps: `dc-beltway` (everything inside the Capital Beltway), `crofton-bowie-md` (the map of
the public page), and `park-city-ut` (Park City and the ridges above it). Nothing else is needed:

```bash
just bake-world dc-beltway --plan-only   # a minute: asks for the roads, says how many blocks
just bake-world dc-beltway               # the whole map, into $PIEDMONT_DATA/sites/dc-beltway/web
```

A block took 15 to 51 GB of memory on the Beltway. `--max-side 5000 --max-shards 60` makes smaller ones, `--at-once 2` bakes
two side by side. Their boundaries were drawn again from the finished maps of December 2026, so the edges differ a little.

### How long: the Capital Beltway

Everything inside I-495 (34.6 × 26.8 km, 21,391 roads, 455,940 buildings, 975 km² of lidar), measured on
2026-12-26 on one 72-core machine with 474 GB of memory, two or three blocks at a time:

| Step | Time | |
|---|---|---|
| plan | 1 min | |
| 20 shards | 2 h 29 min | 5 to 40 min each, 15 to 51 GB of memory at most |
| finalize | 2 h 17 min | in one process but for tiles, photographs and pyramid |

Crofton, Odenton, Gambrills and Bowie as one map (16.6 × 28.0 km, 5,766 roads, 77,191 buildings) took 42 minutes for its
12 blocks, two at a time and with part of the point cloud already in the cache, and 30 minutes for finalize (2026-12-28).

The finished `web/` of the Beltway is 3.1 GB. Three steps of that finalize looked at the whole world for each thing in it, and have
been changed since. The same steps on the same data, run by themselves:

| Step | Then | Now | |
|---|---|---|---|
| `parking` (car parks seen, not mapped) | 28 min 44 s | 2 min 42 s | read in blocks, side by side (`lots.py`) |
| `signals` | 12 min 28 s | 25 s | each road segment projected once, not once a school |
| `stubs` | 10 min 15 s | 29 s | a road is measured against the pieces it comes near |

What is left in one process: `grade` 16 min, `pads` 10 min, `buildings` 7 min 30 s.

## Brand logos

A chain's shop wears the chain's logo; everyone else keeps their name in type. `export` does it at
its end, and it cannot fail a bake. For maps already baked (`run_logos` over MCP, "Update shop logos" in the
world editor's Bake tab):

```bash
python -m piedmont_bake logos all --dry-run      # brands without a logo, and what logo.dev would cost; asks nobody
python -m piedmont_bake logos all --max 0        # the free sources only; writes web/logos.{json,webp,ktx2} and nothing else
python -m piedmont_bake logos all                # and then logo.dev, when it has a key
```

- **Which domain.** `brand:website`, the official website Wikidata gives for `brand:wikidata`, or a
  website named after the shop. A bare name is never looked up, and a page on a parent's site
  (Courtyard on marriott.com) is refused: text is better than the wrong logo.
- **Who is asked.** `PIEDMONT_LOGO_SOURCES` (`--sources`), in order; the default is `commons,website,logo.dev`
  and `none` is lettering only. A brand with a logo on file from any of them is not asked for again.
- **The brand's website** (`sitelogos.py`). The front page is read, not run. A header picture that links home,
  schema.org `logo`, the phone icons, an `og:image` that is called a logo and the favicon are scored in that order, and the best few
  are fetched and looked at. Photographs, specks, payment marks and sister brands are refused, and so is
  one picture found on two brands' sites. A site that turns programs away or draws itself by script is a miss.
- **Wikimedia Commons.** The file Wikidata calls the brand's logo (P154), with its licence and author.
  One whose own name says it is a photograph, a street sign or a mark of long ago is passed over.
  Wikimedia allows a client without a contact address very few requests, so a run waits when told to and
  goes on another time.
- **Manners and safety** (`webfetch.py`, `svgraster.py`). robots.txt, one request at a time to a host, short timeouts, size limits. Only
  http(s) to public addresses, checked at every redirect and again on the address connected to; behind a
  proxy the proxy resolves names, so keeping it off private addresses is the proxy's part. An SVG is cut down to plain shapes
  and drawn by `resvg-py` in a process with limits; without that package SVGs are passed over.
- **The background** (`logos.cut_out`). Even white, pale grey or black goes, from the border and out of the
  holes of letters, with a soft edge. A coloured tile and the white inside a badge stay: they are the mark.
  A cut-out stands on the light or the dark board, whichever more of its width reads on.
- **By hand.** `$PIEDMONT_DATA/logos/choices.json` switches a brand off or names a picture of your own beside
  it, for every map. The editor writes it (`services/worldeditor/logos.mjs`).
- **The cache**, `$PIEDMONT_DATA/cache/logos/`, is shared by every map: a hit is kept for good, a miss for 180 days, a
  host that did not answer for 14. At most `PIEDMONT_LOGO_SITES_MAX` brands a run (600; `--sites-max`).
- **What logo.dev costs.** A brandmark is 3 credits, a square logo 2 (asked for only when there is no
  brandmark), at 1 cent a credit, with `$LOGO_DEV_SECRET_KEY` (an `sk_` key). One request at a time, at most
  `PIEDMONT_LOGO_MAX_REQUESTS` a run (default 100; `--max`), and any refusal ends the run's asking.
- **Who counts.** Chains whose sign the game would draw. `PIEDMONT_LOGO_SCOPE=all` (`--scope all`)
  adds shops known only by their own website; in a city that is several times as many.
- **Terms.** logo.dev's files must come from its REST API, never copied from its image CDN. Every mark
  stays its owner's trademark, used to say whose shop it is. `logos.json` keeps where each came from (`from`, `page`, `licence`,
  `author`), and the credits in the game say so.

In the game, `apps/game/src/world/logosigns.ts` draws them. Without the files every sign is lettered.

## Climate and sky

Three small files come from orbit and weather models, not from the terrain: `web/nightsky.json` (city light, haze),
`web/greenness.json` (the year of the grass and of the trees) and `web/climate.json` (twelve monthly means, for the
simulated weather; NASA POWER). A fourth, `web/airports.json`, is the airfields and runways round the map, for the air
traffic (OurAirports). `measured.py` lists them; every bake ends with that
list, and a map baked before a layer existed gets it without a bake:

```
python -m piedmont_bake refresh <slug|all>
```

The same is "Update climate and sky" in the world editor's Bake tab, `POST /api/runs/refresh`, and `run_refresh` over
MCP. A new layer of this kind is a module with `bake(web, cache)` and its name in `LAYERS`.

Greenness is MODIS NDVI (MOD13Q1: 250 m, 16 days, the whole world), unmixed by what ESA WorldCover says stands in each
pixel, over an 18 km window and five years. Microsoft's Planetary Computer cuts the window out, without an account.
It takes under a minute a place and is kept in `$PIEDMONT_DATA/cache/greenness/`.

## Data sources and their traps

These cost real time. Each is written up at the code that handles it and in
[bake/README.md](../../bake/README.md):

- **Services say "not here" with a success.** Overpass, NAIP and Macrostrat all answer an
  out-of-coverage request with HTTP 200 and nothing in it. A regional Overpass instance asked about
  a box outside its extract returns zero ways, indistinguishable from the sea. Assert content
  against a control, never the status. The bake refuses an Overpass query its instance does not
  hold (`BakeFault`), and the world editor routes each world by the extracts' real outlines.
- **NAIP no-data is exact zero, and survives JPEG as 1 or 2.** Every NAIP read fills it; "no
  imagery" is a threshold (`NAIP_BLANK_MAX`), and a sharded bake's empty shard shows as a black
  square until its stage is re-run and the merged overviews rebuilt.
- **The DEM deletes bridges.** That is why the point cloud comes too: class 17 (bridge deck) is
  labelled, not inferred.
- **Python writes `NaN` into JSON**, and `JSON.parse` refuses the whole file. Fill or guard
  anything sampled from a raster that can be nodata.
- **A pre-2010 lidar delivery may carry no CRS** (and feet). Prefer a newer project before guessing
  one; the guess is self-validating (the right CRS lands the points in the road band).
- **Bounding a smoothed line's vertices does not bound the line**: pull each point toward the raw
  line at its own station, not the nearest point.

## Outside the United States

Roads and geology work worldwide. Elevation falls back to Copernicus GLO-30 (30 m, a surface model:
fine above the treeline, the ground rides on the canopy in woodland), imagery to Sentinel-2 at
10 m, canopy to the global model; there is no lidar, so structures and cut slopes are not measured.
Road identity can break at a language border. The measurements behind each decision are in
[specs/DATA-OUTSIDE-US.md](specs/DATA-OUTSIDE-US.md).

## Our own Overpass

Bakes and the editor's map query our own Overpass instances first (one US state, North America,
Europe), and the public mirrors only where none holds the area. How the instances are imported,
kept current and extended is in [services.md](services.md#overpass) and
[services/overpass/README.md](../../services/overpass/README.md); the continent-scale import is
written up in [specs/OVERPASS-PLANET.md](specs/OVERPASS-PLANET.md).

## Further reading

- [specs/PIPELINE.md](specs/PIPELINE.md): the whole chain from a photo to a drivable road, stage by
  stage, as first written (some details have since moved).
- [specs/PLAN-SHARDED-BAKE.md](specs/PLAN-SHARDED-BAKE.md),
  [specs/PLAN-OPEN-WORLD.md](specs/PLAN-OPEN-WORLD.md),
  [specs/DESIGN.md](specs/DESIGN.md) (detection rules with their thresholds).
- [project/SITES.md](project/SITES.md): what each early bake held (generated by
  `python -m piedmont_bake.sitesdoc`).

## Looking for seams

`python -m piedmont_bake.seams <slug>` reads a finished site's height and photograph and lists every stretch of the
lines where two pieces meet (blocks of a sharded bake, 10 km survey squares, kilometre tiles) that jumps more than the
ground beside it. It writes `seams.json` in the site's folder. A map baked in one piece trips it in some 0.1 % of
stretches of height and 0.3 % of photograph; run it after `finalize` and hold a sharded map to the same.
