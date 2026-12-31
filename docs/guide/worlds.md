# Creating worlds

A **world** is a piece of the real world baked into something the game can draw and drive: terrain,
roads with their lanes and junctions, bridges, trees, buildings, water and imagery. You create one
on the world editor's **World** screen, which has three steps along its top: **Explore**,
**Define** and **Bake**. A tick on a step means it is done for the selected world; you can move
between the steps freely.

Open the world editor at `/world.html` on your install ([Running piedmont](running.md)).

## 1. Explore: find a place

The map shows more detail as you zoom in: country outlines and major cities at the start, towns from
zoom 6, motorways from zoom 7, and every drivable street (the roads a bake will use) from zoom 11.
The side panel says what is loaded, and why the map is empty when it is.

- **Find a place** (the box on the map, or press `/`): a place name, or a position as `lat, lon`.
  A result is framed at its own size: a country fills the screen, a street is close up.
- **New world here** (or press `N`) starts a new world and goes to Define.
- **Details** has what is on screen, where the last roads came from, and three buttons. **Reload the
  map** asks for this view again. **Check the servers** says which map (Overpass) server is answering
  and whether a public one is standing in for yours. **Map data…** (also under Settings → Services)
  shows each server's coverage, which one each world reads from, and adds data to one: a named
  region, or a shape you **draw and build** (see
  [Where the OpenStreetMap data comes from](#where-the-openstreetmap-data-comes-from)).

If the map servers do not answer, the panel says so, with **Try again** and what each one said.

Press the world's name in the bar to see every world on this install, baked or not, and to choose
one. **Drive** beside it opens the chosen world in the game.

## 2. Define: draw it and choose its roads

**Area.** Choose what to build:

- **An area** is everything inside a shape. With **Box**, drag on the map, then drag a side or a
  corner to change it. With **Free shape**, click points around the area and click the first one
  again to close it (or press Enter); drag a point to move it, click an edge to add one, Backspace
  removes the selected point. **Use what the map shows** takes the whole view, and a **Size** slider
  then sets one side of the square (300 m to 24 km).
- **Along a road** follows one or more long roads across a region instead. Click a road to choose
  it; hold **Ctrl/Cmd** and click to add or remove others, so you can take as many as you like
  (I‑70 *and* US‑15, say). Each has a green **start** marker and an orange **end** marker on the map:
  press **Set start** or **Set end** on its row under **Roads**, then click the road there, and the
  bake keeps only the stretch between them. With no box or shape drawn, it is limited to what the map
  shows when you save, so draw one first if you want more.

Under it are the size, the ground covered and how much road is inside. There is no size ceiling: a
world too big for one bake is split up automatically (see **Bake** below).

**Name.** Type a name. The line under it shows the short form used in files and links, which is fixed
once the world is saved. A description is optional.

**Roads.**

- **Every street**: every drivable road in the area.
- **Only some**: click roads on the map to add them, and hold Shift to take one off again. Only those
  are baked.
- **Main road**: the one the game measures most carefully, and where a drive starts unless you set a
  start point. If the map servers could not list the roads, you can type its name.

**How it opens.** What a player sees first: **Style** (Realistic or Fantasy), **Season**, **Hill
height** (1 is as measured) and, optionally, a fixed **Water height**. A player can still change
season and style, and a link can override them with `?season=` and `?style=`.

**Menu** is how the game's menu looks while this world is open: *Standard*, *Atlas* (the world's own map, on dark paper),
*Garage* (your vehicle in a room of its own paint) or *Wide shot* (the world itself, and very large words). Another world
has another menu. A player who would rather have one menu everywhere picks it under **Screen > Menu style**. An agent or a
hand-written definition can give `look.menu` colours and fonts of its own, over any of the four. All of it is optional:

```json
{
  "name": "Harbour at night", "like": "atlas",
  "colors": { "page": "#10202c", "ink": "#e8f0f4", "accent": "#0f6f9c", "mark": "#7cc7ee" },
  "map": { "water": "#1b4a66", "highway": "#d08a30" },
  "fonts": { "titles": "league gothic", "text": "barlow" },
  "still": false
}
```

`colors`: `page` (what all is written on), `ink`, `soft` (smaller print), `line`, `accent` (what is in hand), `on_accent`
(what is written on that), `mark` (letters that stand out) and `warn`. `map`, for Atlas: `land`, `water`, `green`, `built`,
`road`, `highway`, `route`. Fonts: `plex`, `fraunces`, `archivo`, `league gothic`, `barlow`. `still: true` leaves out all
movement. A color that could not be read on what it is written on is made lighter or darker until it can, and the game says so. In
*Garage* the walls are as dark as the room needs, so `page` gives them their hue only. The same words in a file `menu.json` beside a
map's `web` folder do the same without the editor (the Rust game only: the older web game has one menu).

**Upkeep** is how well the place is kept: *Idyllic* (every lawn mown, every wall clean), *Lived-in*, *Worn* or
*Neglected*. You set the level; the map does the rest. Yards differ from lot to lot, industry and shops are rougher
than homes, and the edge of a busy road is rougher than a side street. A player can choose another, and
`?upkeep=worn` in a link does too. An agent or a hand-written definition can give `look.upkeep` a number from 0 to 1,
or amounts of its own: `{ "label": "Dry town", "like": "worn", "amounts": { "litter": 0, "rust": 0.8 } }`. The
effects are `lawn`, `mowing`, `weeds`, `joints`, `grit`, `litter`, `stains`, `walls`, `paint`, `roofs`, `rust`,
`things`, `glass`, `cars` and `spread` (how far one lot differs from the next).

**Flights** is the air traffic over the place: off, simulated from the real airports round it, or live, the aircraft that
are there now. Not set means simulated. A player can choose another.

**Getting about** (collapsed) lists every way of moving through a world, from the car to the UFO, with
a switch for each. What you turn off is left out when a player presses Tab. Everything is on to begin
with, and the car is always left if you turn everything off.

**Ground and road textures** lets you pick a texture from the library for a road or ground role. Leave
them alone unless this world needs something else.

Press **Create world** (or **Save changes**). What is missing is marked on the form. **Start over**
and **Undo changes** ask first. A saved world, baked or not, can be removed under **Delete this
world**; that takes its bake and everything placed in it as well, and cannot be undone.

**Bring in a baked world** (on a new world) takes a `.zip` downloaded from another install and adds
it without baking.

## 3. Bake

Choose the world and open **Bake**. The card at the top says whether it is baked and when, and has the
next thing to do.

Press **Bake this world** (or **Bake again**). The log opens and follows it live. You can close it, or
the whole page, and come back: the bake runs on the server, and the card shows that it is running with
**Watch the log** and **Stop**. If the last one failed, the card says so and **See why** opens its log.
**Recent runs** at the bottom of the panel lists past ones. When a bake is done, **Drive it** opens the
game and **Edit what is in it** opens the Place screen. **Update climate and sky** measures the seasons
and the night sky again without a bake. **Update far ground** makes the terrain and satellite pictures past
the edge again, also without a bake.

**Far ground**, under **Details**, is how far coarse terrain goes on past the edge of the area: what you see
from an aircraft. It has no roads or buildings. *To the horizon* takes about 110 MB; choose less, or *None*, to
save space.

**How long:** from a few minutes for a world a kilometre or two across, to hours for a metropolitan
area. Everything downloaded is cached on the volume, so a second bake is much faster.

**Large worlds are split up.** A world more than 10 km across  is baked in
pieces: a plan step, then blocks of up to 10 km a side baked in parallel (up to 36 of them), then a
finalize step that joins them. This happens automatically when bakes run as containers or
Kubernetes Jobs. **Details** shows what the chosen world will become and **Split into** lets you cap it:
**One piece** bakes it whole, or pick a number for fewer, larger blocks (more memory each) or
more, smaller ones (wider spread). With the `local` runner, keep worlds small. The thresholds come
from the environment (`PIEDMONT_EDITOR_SHARD_ABOVE_M`, `PIEDMONT_EDITOR_SHARD_SIDE_M`,
`PIEDMONT_EDITOR_MAX_SHARDS`).

**Download** saves the baked world as a `.zip` (*Only what the game needs* leaves out the
source terrain and imagery and is much smaller) to import on another install.

**Upload to storage** copies a baked world to an S3-compatible bucket, when one is set up
(`PIEDMONT_EDITOR_S3_*`). It asks first and names the bucket; **List what would go** uploads nothing.
This is separate from publishing a playable game to Cloudflare, which is the Deploy screen
([guide](cloudflare.md)).

## What a bake downloads

| Layer | In the United States | Elsewhere |
|---|---|---|
| roads, buildings, land use, waterways | OpenStreetMap via Overpass | the same |
| elevation | USGS 3DEP bare-earth DEM (1 m where available) | Copernicus GLO-30 (30 m, a surface model) |
| point cloud: bridges, overpasses, canopy, cut slopes, building heights | USGS 3DEP and NOAA Digital Coast lidar | none; tree heights come from the Meta/WRI global 1 m canopy-height model |
| aerial imagery | NAIP (0.3 to 0.6 m), from Microsoft's Planetary Computer, with USGS as a fallback | Sentinel-2 (10 m) |
| vegetation and species | LANDFIRE vegetation types, USFS forest inventory species, Daymet climate | the game picks ground cover and trees from OSM land use instead |
| geology (rock in cut faces) | Macrostrat | Macrostrat |
| far horizon | 30 m elevation out to 30 km | the same sources |

Where lidar exists, the bake measures bridges you drive on, overpasses above you and rock cuts
beside the road from the classified points rather than guessing. Where it does not, the world still
bakes, with less detail in those places.

Outside the United States the roads, geology and canopy are as good as at home; the 30 m elevation
and 10 m imagery are coarser. The elevation model is a surface model, so in woodland the ground can
sit on the tree tops.

Licences: USGS, NAIP and LANDFIRE data are public domain; OpenStreetMap is ODbL and Macrostrat and
the Meta/WRI canopy model are CC-BY, so attribution is required. A small card in the
bottom right corner of the game names what the licences ask to have named; **Hide** folds it to one line, and
**All sources** lists everything a world was built from, with the licences.

## Where the OpenStreetMap data comes from

Bakes ask your own Overpass instances first, routed by which regions each one holds, and fall back
to the public Overpass mirrors for anywhere none of them covers. **World → Explore → Details → Map data…** (also
under Settings → Services) shows each instance's coverage on a map, which instance each world reads
from, and adds data to an instance. There are two ways to add data; both run as a job like a bake,
with a log, and are listed together while they run:

- **Add a Geofabrik region**: the named extract (a state, a country), downloaded whole.
- **Build a drawn area**: pick an instance, draw a shape on the coverage map, and build it. The job
  downloads the smallest Geofabrik extract(s) that cover the shape, clips them to it, and applies
  only what is inside — the way to take a subset of a big area instead of importing all of it. A
  drawn area is a **snapshot**: it is not kept current by diffs (the extract it is cut from also
  covers ground outside the shape), so re-draw and rebuild it to refresh.

If a world was baked from stale or wrong OSM data, a bake request with `"refreshOsm": true` asks
Overpass again instead of using the cache.

## Over the API

Everything above is also an HTTP API on the world editor (and MCP tools, see [mcp.md](mcp.md)). A script signs in
with the MCP token:

```bash
AUTH="Authorization: Bearer $TOKEN"     # from Settings, Agent

# define a world from a bundle
curl -X POST -H "$AUTH" -H 'content-type: application/json' localhost:8780/api/worlds/import \
  -d '{"kind":"piedmont-worlds","worlds":[{"slug":"my-world","lat":39.02,"lon":-76.68,"radius_m":900}]}'

# bake it; the reply carries the run id
curl -X POST -H "$AUTH" -H 'content-type: application/json' localhost:8780/api/runs/bake -d '{"slug":"my-world"}'

# follow it
curl -H "$AUTH" localhost:8780/api/runs/<run-id>
curl -H "$AUTH" 'localhost:8780/api/runs/<run-id>/log?offset=0'
```

The bake request also takes `"sharded": true|false` to force or skip sharding, and
`"refreshOsm": true`. `"outerKm"` is how far the ground goes on past the edge (0 to 400, normally 400), and
`"only": "outer"` makes just that far ground for a world that is already baked.

Next: [play it](playing.md), or [dress it and make a level](editor.md).

## Logos on shop signs

A chain's shops wear the chain's own logo when the map says whose they are. A bake looks for it on Wikimedia
Commons, then on the brand's own website, then at logo.dev if you have given it a key; without a logo the sign is lettered.
**Shop signs** in the Bake tab lists the logos of a baked world and where each came from. There you can switch one off or
put your own picture in its place, for every world, and **Update shop logos** redraws the signs without a bake.
The logos stay their owners' trademarks; the game's credits say where they came from.
