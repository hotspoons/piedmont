# Handoff: the city swarm (live)

**The live status of [PLAN-CITY-SWARM.md](PLAN-CITY-SWARM.md).** Whoever is working on the
city look keeps this current: the log at the top, one row per workstream in the table. Read
this, then the plan, then [AGENTS.md](../../../AGENTS.md). The older project-wide handoff is
[../project/HANDOFF.md](../project/HANDOFF.md).

## Log (newest first)

- **2026-12-07, end of the serial session — the white blocks are LIGHTING** (Fable,
  `aaf84a0`). Chased to the end with look-check's new in-frame probes: the vertex colours are
  the family palette (samples 0.76/0.70/0.58 limestone, 0.56/0.56/0.54 concrete…),
  `vertexColors` on, facade-proc chained, no texture pool (the dev server answers index.html
  for `/assetsvc/*`, so the pool's images reject and the palette stands — and the worker no
  longer writes white for a textured face). Then four frames at the same stance: `EXPOSURE 0.6`
  — blocks still white; `AERIAL_FOG 0` — still white; `AMBIENT_GAIN 0.05` (sun only) — the
  SUNLIT faces still white, the SHADE faces deep blue-grey. So: the sun term alone clips a
  0.76 albedo on a wall facing a 28° noon sun (a vertical face catches ~2× the ground's
  irradiance — physically right), and the sky ambient + env clip the shade faces too. A
  camera would expose for it; we expose at 1 with ACES and no per-preset look. **This is W5's
  look-preset work and wants a GPU and taste** — `EXPOSURE`, `SKY_LIGHT`, `AMBIENT_GAIN` and
  the preset sun intensity are the dials; slop's per-time-of-day exposure/contrast/saturation
  is the model. Not a palette bug; stop looking there. **For Rich, first thing on a GPU:** open
  dc-core at Pennsylvania Avenue (`LOOK_AT=0.5`'s stance), F6 → `EXPOSURE` ≈ 0.55 and
  `SKY_LIGHT` ≈ 0.5 by day, then judge the palette, the leaf glow (`LEAF_TRANS`), the paved
  verge, the lamps, and drive into traffic at 15 mph for the shunt. Then the swarm.

- **2026-12-07, W4a slice 1 + the white-block finding** (Fable, `d068792`). `massing.ts
  wallFor/roofFor`: a wall colour per building within its kind (tower / block / low-rise /
  house from height and footprint), ±6 % jitter. It did not show, and the hunt found two
  things worth knowing: (1) `setStyle()` runs on every load and repainted every vertex with
  the style's seven sidings (`REAL_WALLS`) by entry index — now a style's palettes may be
  `null` and the realistic one is, so buildings keep their as-built colour; (2) even so the DC
  blocks read white-blue, and the probes (`scripts/page-eval.mjs`; look-check's new
  `biggest`/`buildingStats`/`hits` line and `LOOK_HIDE`) proved the blocks are
  `buildings:massing` with `facades: null` (no asset library in `just dev`): the whiteness is
  the LIGHTING — a 0.76 limestone under noon sun + sky hemisphere at `EXPOSURE 1` through ACES
  clips to white. The per-preset look (exposure, contrast, saturation — W5/W13) is the lever,
  not the palette. Also learned: under SwiftShader the building worker often has not delivered
  within a 20–25 s settle (`buildingStats.count` 0 in three probes, 73 in the fourth) — read
  the `buildings` count in look-check's `day:` line before judging a frame.

- **2026-12-07, W2 slice 1: the street kit** (Fable). `world/streetkit.ts` stands the
  `street` array up: one merged vertex-coloured geometry per kind (a Washington-style post
  lamp with a glowing globe, a park bench, a bin, a hydrant, a bollard, an inverted-U bike
  rack, a USPS box, a bus-stop pole and sign, a **Metro entrance** — stairwell walls and the
  brown pylon with a glowing cap — a flagpole with its flag, a statue on a plinth, a fountain,
  a cabinet, a meter), instanced per cell at the OSM position on the ground, yaw from the
  `direction` tag else hashed from the id, pole heights from `h_m`. The globes and pylon caps
  glow with the windows' `uWindowNight`. Hooked into `addStreet` beside the furniture;
  `[street] kit:` logs the counts once; trees/shrubs (W3a) and kerbs (W1) are skipped by
  design. 4 tests. The kinds are plain primitives on purpose: a proper model replaces a kind's
  geometry in `shapes()` without touching the placing.

- **2026-12-07, W12 slice 1: the shunt** (Fable). Why car-on-car felt like 1994, from the code:
  a traffic car was a kinematic box (infinite mass) until a hit over `TRAFFIC_WAKE_NS` 8 000 N·s
  (~12 mph into 1.5 t), then a wreck for good with a 0.55 lift. No middle. Now
  `game/traffic/contact.ts` grades a physics contact by the Δv it gives THIS car (impulse /
  mass): under `TRAFFIC_SHUNT_MS` (1 m/s) a nudge (dent, on rails); from there a **shunt** — the
  car wakes as a body with its own mass **and its lane velocity** (`TrafficBody.setVelocity`,
  a `gentle` wake: restitution 0.15, braking drag, no tumble), the solver shoves it by the mass
  ratio, it stops with `hazards` on for `TRAFFIC_SHUNT_HOLD_S` ± a third (seeded), then goes
  back on rails at the nearest station of its road within 1.5 lanes and drives off (or is
  recycled out of sight if it is off the road / stuck); from `TRAFFIC_WRECK_MS` (9 m/s) a wreck
  as before. `stats.shunts` / `stats.recovered` on the layer. 8 tests on the pure part; the
  Rapier half is verified by boot only — **Rich: drive into traffic at ~15 mph on a GPU and
  watch the car get shoved, stop, blink, drive off.** Not done: hazard lamps on the mesh (W7's
  light set), both-cars dent is already there, the player's swept contact at speed.

- **2026-12-07, W3b slice 1: leaf translucency** (Fable). `visuals/leaves.ts` adds the
  Barré-Brisebois & Bouchard term to every near-leaf material (ez-tree's Lambert cards: near,
  sparse and far canopies share it) inside three's directional-light loop, after the shadow
  has dimmed `directLight.color`, so a crown shades its own glow. Knobs `LEAF_TRANS`,
  `LEAF_TRANS_POWER`, `LEAF_TRANS_DISTORT` (live, shared uniforms). `look-check.mjs` takes
  `LOOK_TIMES='dusk=16:00'` for a low-sun frame; `shots/dc-core-dusk.png` compiles and shows
  the backlit crowns lifting. **Not yet:** the impostor cards (own ShaderMaterial, need the sun
  direction as a uniform), a leaf atlas with a thickness channel, crown normals / open-crown
  geometry, understory. Judge on a GPU before tuning further. Next: W12 crashes.

- **2026-12-07, W1 landed in two slices** (Fable). **Correction to the plan's premise:** the
  October "no sidewalks/signals in DC" was read off the wrong file (`data/sites/<slug>/
  manifest.json` is the bake's metadata; the viewer's is `web/manifest.json`). dc-core's web
  manifest has 1 614 sidewalk runs (993 walks + 621 crossings, 83.6 km, from OSM footways) and
  `buildSidewalks` already lays kerbed concrete for them; the bake reports 70 signalised
  junctions. What made the street a country road was three rules: DC's avenues are
  `primary`/`secondary`, which `props.KERBED` does not list, so they drew with highway shoulders
  and edge lines; the strip grows rough grass past 9.5 m; the blades go weedy by the same
  mow line. **W1a** (`148aadf`): `world/streetsection.ts` — a road fronted by BLOCKS (≥ 400 m²
  or ≥ 12 m; houses do not count, so a subdivision keeps its lawns) on both sides within 30 m at
  ≥ 50 % of its 25 m stations is urban; urban ⇒ kerbed whatever its class. **W1b**: the ground
  past an urban kerb is PAVED — `zoning.GREEN` landuse polygons (grass, park, garden…) are the
  exception and stay lawn; the strip takes a `pavedAt` callback (attribute `aPaved`, a 150 mm
  kerb lip, concrete flags with tooled joints in the shader, `fwidth`-faded), the grass zone
  `'paved'` plants no blades, and the verdict is a property of the ground (`urbanAt`) so a
  cross street that is not urban cannot re-weed a paved plaza. Knob `URBAN_STREETS`. Shots:
  `shots/dc-core-before-day.png` vs `shots/dc-core-day.png` at `LOOK_AT=0.5` (Pennsylvania
  Avenue): edge line and shoulder gone, gutter in, Freedom Plaza paved. **Not verified: a
  suburban world.** `sites.local.json` has only the DC worlds; bake a Crofton-class site and
  hold its shot before W1 is called done. Next: W3b (the trees' look).

- **2026-12-07, later** (Fable). Rich's answers: dc-core + dc-downtown are the acceptance
  worlds with one suburban shot held as a regression; **serial for now**, fork when the credits
  reset. Four more considerations folded into the plan: unused OSM data (subway entrances were
  never queried), the trees' look (W3b), crashes with mass (W12), the render loop after slop's
  (W13). **Step 1 of the serial order landed — "data in":** `osm.py` asks for the street's
  nodes (shrubs, bus stops, subway entrances/stations, hydrants, historic, manholes…);
  `export.py` `_street` turns every node `street_kind` names into one tiled `street` array
  (`{kind, id, x, y, z, h_m?, crown_m?, tags}`; 10 tests in `tests/test_street.py`); the viewer
  types it (`site.ts`), buckets it per 1 km cell and slices it into the home disc (`scene.ts`).
  dc-core re-baked (`--skip lidar`, 60 s): **4 256 street objects** — 1 963 trees (27 with a
  genus, none with a height), 1 129 kerb nodes, 272 benches, 190 lamps, 155 bus stops, 89 bike
  racks, 87 bins, 85 bollards, 59 shrubs, 57 artworks, 36 flagpoles, 34 hydrants, **25 subway
  entrances** (Washington Metro, lettered), 23 fountains, 17 memorials, 10 stations. The same
  bake reports 70 signalised junctions / 261 masts, so "no signals in DC" was a stale manifest.
  **Nothing draws them yet** — that is W2 (furniture) and W3a (trees); the data is in the cell
  manifests the builders already receive. Gate: tsc clean, bake 394, vitest 1 045.

- **2026-12-07** (Fable, with Rich). Picked the repo up after five weeks idle. Committed and
  pushed the whole October city-look round that had been sitting uncommitted (`901f8f0`: travel
  cone, puddles + SSR, window rooms, ACES/bloom, aerial fog, procedural facades, two bake fixes,
  `look-check.mjs`, `sites.local.json`) after the gate: `tsc` clean, vitest 1 045/1 045, Node
  24.22. Re-read slop-newyork at its current head (`a5fa3e2`, 2026-11-30 — storefronts, lofted
  cars, pedestrians, fire escapes, road wear and 2-cascade shadows have all landed there since
  the October analysis). Counted what OSM gives us over dc-core (1 963 street trees, 191 lamps,
  272 benches, 168 shops, 2 361 footways — none drawn). Wrote the plan: eleven workstreams in
  three waves, file ownership per stream. **Nothing new in the game code today.** Next: Rich
  spawns wave 1 (W1, W4a, W5, W6, W7, W8, W11) and runs W0 on a GPU.

## Where things are

| Thing | State |
|---|---|
| Branch | `main` at `901f8f0` + this doc. Swarm branches: `swarm/w<N>-<slug>` (none yet). |
| Gate | `npx tsc -b` clean · `npx vitest run` 1 045 tests, 81 files · bake tests not re-run today (last 375) |
| Local worlds | `data/sites/dc-core` (1.2 km, lidar skipped), `dc-downtown` (2 km, lidar skipped); `sites.local.json`. `just dev` serves them on :5185. Both: OSM heights only, no canopy, no signals, no sidewalks in the manifest. |
| Shots | `shots/dc-core-day.png`, `-night.png` from 2026-10-29 (SwiftShader) are the baseline. Re-take with `node scripts/look-check.mjs http://localhost:5185/#dc-core` after any change. |
| GPU numbers | **None.** No frame time exists for anything landed in October. W0 first. |
| slop-newyork | cloned at `a5fa3e2` for reference; its module map is in the plan §1. Its `PORTING.md` names what is Manhattan-specific. |

## Workstreams

One row each; keep it to one line of status so merges stay trivial. `state`: planned ·
in progress (branch) · landed (commit, knob) · measured (numbers).

| W | Name | Owner | State | Notes |
|---|---|---|---|---|
| W0 | Measure on a GPU | Rich | planned | rig at 134 m/s on dc-core, each October knob toggled, p50/p99 |
| W1 | City street: kerb, sidewalk, verge | Fable | landed (`148aadf` + W1b), `URBAN_STREETS` | urban = block frontage; kerbed; paved past the kerb unless GREEN landuse. Suburban regression shot still owed; the kerb-line API (`kerbAt`) for W2/W3 not yet written |
| W2 | Street furniture from OSM | Fable | slice 1 landed | `streetkit.ts` stands 15 kinds as plain instanced primitives at their OSM positions; glow at night. Next: real models per kind, fill rules where OSM is silent, light pools on the pavement, pixel-size culling |
| W3a | Street trees from the data | Fable | data landed | 1 963 `kind: tree` points in dc-core's `street`; planting is next; then why the global canopy did not fill DC |
| W3b | The trees' look | Fable | slice 1 landed, `LEAF_TRANS` | translucency on the near canopies; impostor cards, leaf atlas, crown geometry, understory still to do |
| W4a | Building style classifier + palettes | Fable | slice 1 landed (`d068792`, `aaf84a0`) | a colour per building within its kind; the style no longer repaints; invisible until W5 calibrates the light. Tag-driven styles (era, material, retail) still to do |
| W4b | Storefronts | — | planned | wave 2 |
| W4c | Rooftop and wall kit | — | planned | wave 3 |
| W5 | Cascades, AO, look presets | — | planned — **now the top item** | the look presets first: sun + sky clip every mid-high albedo at EXPOSURE 1 (see the 2026-12-07 log); then cascades, then AO. Needs a GPU |
| W6 | Road wear, paint, flags | — | planned | wave 1 |
| W7 | Lofted cars on our paint | — | planned | wave 1 |
| W8 | Traffic that behaves | — | planned | wave 1 (DC signals, junction paths), wave 2 (reactions) |
| W9 | Pedestrians | — | planned | wave 3 |
| W10 | Far city + precompile | — | planned | wave 2 |
| W11 | Streaming lidar for laptop bakes | — | planned | wave 1 |
| W12 | Crashes with mass | Fable | slice 1 landed, `TRAFFIC_SHUNT_MS` / `TRAFFIC_WRECK_MS` / `TRAFFIC_SHUNT_HOLD_S` | the shunt: mass + lane velocity, hold, re-rail. Needs a GPU drive to judge; hazard lamps wait on W7 |
| W13 | Render loop after slop's | — | planned | serial step 5, with W5 cascades |

## How to work here (the short version)

```sh
npm run setup                    # once, on a fresh clone
just dev                         # serves data/sites on :5185
npx tsc -b && npx vitest run     # the gate
node scripts/look-check.mjs http://localhost:5185/#dc-core   # shots/ + shader errors
cd bake && python -m unittest discover -s tests               # when bake/ changed
cd bake && PIEDMONT_SITES=../sites.local.json PIEDMONT_DATA=../data .venv/bin/python -u -m piedmont_bake fetch dc-core --skip lidar
```

- Commit named paths, never `git add -A` (AGENTS.md). Push to `swarm/w<N>-<slug>`.
- A shader change without `look-check` is not done; a perf claim without the rig is not a claim.
- Keep `main.ts` / `scene.ts` / `tuning.ts` edits to one hook block headed by your W-id.

## Open questions for Rich

1. Which worlds are the acceptance worlds for the swarm — dc-core (fast) and dc-downtown
   (2 km), or does Rich want a Crofton shot held as the suburban regression too? (The plan
   assumes both DC worlds plus one suburban shot that must not change.)
2. Does Rich's machine have time for W0 before wave 1 merges, or do we merge on look-check
   alone and measure once?
