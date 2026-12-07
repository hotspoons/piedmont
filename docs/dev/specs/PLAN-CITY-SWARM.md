# Plan: the city, by a swarm — what piedmont still takes from slop-newyork, and how to split it

Written 2026-12-07 for Rich, after the October city-look round
([PLAN-CITY-LOOK.md](PLAN-CITY-LOOK.md)) was committed (`901f8f0`). This is the analysis and the
work breakdown; the live status is [HANDOFF-CITY-SWARM.md](HANDOFF-CITY-SWARM.md). The goal in
Rich's words: *"somewhere in the realm of the gorgeous vibe coded NYC game but more general
purpose"* — the street-level look of slop-newyork on any place the bake can fetch, with real
terrain, real roads and real physics underneath.

## 1. Where it stands

### What landed in October (committed 2026-12-07, never measured on a GPU)

Travel-cone LOD, puddles + half-res SSR, parallax rooms behind windows, procedural facades on
buildings over 11 m, ACES + exposure + bloom, aerial-perspective fog, two bake fixes (DEM vintage
holes, `--skip lidar` branch profiles). All behind knobs, all drawn under SwiftShader, 1 045 tests
green. `shots/dc-core-day.png` / `-night.png` are what it looks like.

### What the shots say (dc-core, 10th St NW, noon and 22:00)

In order of how much each one breaks "this is a city":

1. **The street is a country road.** Grass and weeds to the asphalt on both sides, no kerb, no
   sidewalk, no street trees, no lamps, no parked cars. `BRANCH_VERGE` (14 m, `tuning.ts`) is a
   subdivision's verge; the bake's `walkways.py` derives sidewalk zones by buffering the
   *residential* network, so downtown DC gets none (`manifest.sidewalks` is null on both DC
   worlds). This one thing is most of the distance to the screenshot Rich sent.
2. **Every building is the same pale box.** One wall palette, no ground-floor retail, no per-
   building colour, the procedural bays read as a grid of noise at this exposure. Slop has a style
   per building by era (pre-war masonry with cornice bands and AC units, curtain wall, storefront
   ground floors with awnings and blade signs, fire escapes, water towers, HVAC) and a different
   wall colour per building within a style.
3. **The light is flat.** One 2048 PCFSoft sun ±95 m (`main.ts:199-211`), no cascades, no AO, no
   contact shadows; night headlights blow out (palettes never retuned under ACES).
4. **The car is a stunt buggy.** Slop lofts sedans/SUVs/taxis/cruisers/minivans procedurally
   with clearcoat, chrome, alloys, plates, lit cabins. Piedmont already has the clearcoat + cube
   probe shader (`visuals/shading.ts`, `carProbe.ts`); it has nothing good to put it on.
5. **Nothing moves.** No traffic in the DC worlds (no signals in the manifest, so the IDM has
   nothing to stop at), no pedestrians.

### What the data says (dc-core `osm.geojson`, 1.2 × 1.2 km)

| OSM feature | count | read by the viewer today |
|---|---|---|
| `natural=tree` (street trees) | 1 963 | queried by `osm.py:454`, **not planted** |
| `highway=street_lamp` | 191 | no |
| `amenity=bench` / `waste_basket` / `bicycle_parking` | 272 / 82 / 78 | no |
| `shop=*` / `amenity=restaurant|cafe|fast_food|bank` | 168 / 186+75+96+65 | no |
| footways (`highway=footway`) | 2 361 | no |
| `building=*` | 1 027 (780 of 5 028 in dc-downtown have a height) | massing only |

And the rest of the extract (audited 2026-12-07 against `osm.py`'s `FEATURE_FILTERS`):

| OSM feature | count in dc-core | fetched by the bake | drawn |
|---|---|---|---|
| `railway=subway` lines / station points (`subway=yes`, `public_transport=platform`) | 26 / 8 / 13 | lines yes; **`node[railway=subway_entrance]` is not in the query at all** | no |
| `leisure=garden` / `landuse=grass` / `leisure=park` polygons | 265 / 265 / 28 | yes | no (the strip paints grass by distance from the pavement, not by these) |
| `barrier=hedge` / `fence` / `wall` / `retaining_wall` lines | 66 / 43 / 24 / 129 | yes | barriers partly (`buildBarriers`) |
| `barrier=bollard` points and lines, `barrier=kerb` points | 76+52, 1 127 | yes | no |
| `tourism=artwork` (statues, sculptures), `historic=memorial`, `man_made=flagpole` | ~90, 12, 36 | yes | no |
| `highway=crossing` points, `highway=steps`, `highway=cycleway` | 963, 138, 128 | yes | crossings via the bake's `crossings.json` only |
| `power=generator` | 56 | yes | no |

Rich, 2026-12-07: *"is there data we aren't using, like subway and plant markers? If so we need
to prioritise getting this in."* That is **W2** (furniture: lamps, bins, hydrants, bollards,
flagpoles, statues as a generic plinth + seeded figure, **subway entrances** with the stair, the
railing and the lit globe — slop's `subway-entrances.js`, styled by a world parameter not by NYC)
and **W3** (trees, plus `leisure=garden` / `landuse=grass` / `leisure=park` as planted beds and
lawns and `barrier=hedge` as hedge geometry). The bake side of both is one change: add the
missing node filters to `osm.py` and carry the tagged points into the furniture tiles.

**This is the general-purpose answer.** Slop needed NYC's own tree-point and footprint datasets
and a hand-written Manhattan grid (`city-grid.js`, 3 400 lines, Manhattan through and through —
its own PORTING.md says so). Piedmont's bake already fetches OSM for any place on earth, and OSM
in a city centre carries the street furniture, the trees, the shops and the footways. The rule for
every workstream below: **read the tag first, fall back to a seeded rule, never hard-code a
city.**

### What slop does that we do not (read from its source at `a5fa3e2`, 2026-11-30)

| Area | slop (`js/`) | piedmont | gap |
|---|---|---|---|
| Street section | kerb, 5-ft concrete flags with joints/gum/cracks (`tsl-materials.js` `createSidewalkMaterial`, `createCurbMaterial`), tree pits and grates | grass verge; `furniture.ts buildSidewalks` only where the bake has zones | **W1** |
| Street furniture | signals, blades, acorn + cobra lamps, hydrants, mailboxes, bins, carts, subway stairs, scaffolds — instanced, chunked, pixel-size culled (`street-details.js`, `scene-culling.js`) | masts, stop signs, blades (`furniture.ts`) | **W2** |
| Trees | seeded street + park trees, 3 LODs, leaf atlas with coverage mips, translucency, wind (`trees.js`) | ez-tree near models + impostors, species from LANDFIRE; **none in a city without lidar canopy** | **W3** |
| Facades | style per building by decade; storefront ground floor; awnings, blade signs, roll-down gates; cornices, water towers, HVAC, fire escapes streamed around the player (`buildings.js`, `building-details.js`, `storefront-details.js`, `fire-escapes.js`) | one palette + proc bays over 11 m; dressing kit on houses | **W4** |
| Light | 2 cascades (2048 tiles, far 300 m street level), shadow stand-ins, hemisphere fill, PMREM sky, per-preset exposure/contrast/saturation/bloom, vignette, contact shadows (`lighting.js`, `post-processing.js`) | 1 sun ±95 m, ACES, bloom | **W5** |
| Road | worn stretches, utility cuts, potholes, cracks, tar snakes, manholes, puddles, wet film, fwidth-faded (`createRoadSurfaceMaterial`), paint as decals with wear (`road-paint.js`) | atlas asphalt + puddles | **W6** |
| Cars | lofted bodies per kind, shared wheels, clearcoat/chrome/alloy, plates, badges, cabin through glass, full light set (`cars.js`, `vehicle-lights.js`) | asset-library GLBs; clearcoat + probe shader | **W7** |
| Traffic | lane paths with turn curves, intersection-box holding, yielding, dodging the player, crash reactions with hazards, replenish/retire, buses, highway traffic (`traffic.js`, `road-network.js`) | IDM + signal ECS (`game/traffic/`), no junction paths | **W8** |
| People | crowds, curb queues, crossings on walk signals, ragdoll on hit (`pedestrians.js`, `pedestrian-system.js`) | actor presets + engine ragdoll, no crowd | **W9** |
| Far city | every building forever, merged per 1 km cell, flat ground | hidden past z14 tiles | **W10** |
| Physics | planar contacts (`vehicle-physics.js`) | Rapier raycast vehicle, heightfield terrain, dents | none — ours is more |
| Renderer | WebGPU + TSL | WebGL2 + GLSL injection | **stays** (see PLAN-CITY-LOOK §"The renderer stays") |

## 2. The workstreams

Each is one agent's job, owns its files, hides behind a knob, and is verified the same way:
`npx tsc -b`, `npx vitest run`, `node scripts/look-check.mjs <url>` on `dc-core` with the two
shots attached to the commit message or the handoff row. **An agent that needs a number from a
GPU writes the probe and asks Rich to run it; it does not guess.**

### W0 · Measure (Rich's machine, first)

Not a swarm task; the gate everything else is judged by. On a real card, dc-core:
`apex.rig.start({ speed: 134 })`, `apex.perfHud.show(true)`, p50/p99 with each of `SSR`,
`WINDOW_ROOMS`, `FACADE_PROC`, `BLOOM`, `AERIAL_FOG` toggled; `graded().cone` and
`unfinishedHere` at speed. Write the numbers into the handoff; demote any knob over its budget
(SSR ~1.5 ms at half res; the rest ≤0.5 ms each). Until this runs, every default is a guess.

### W1 · The city street: kerb, sidewalk, verge

The highest-leverage change in the repo. **Owns** `world/strip.ts`, `world/furniture.ts`
(`buildSidewalks`), `bake/piedmont_bake/walkways.py`; one hook in `world/scene.ts` where
`T.BRANCH_VERGE` is read (`scene.ts:2419`, `:2716-2756`).

- **Urban or not, per branch.** A branch is *urban* when OSM says so (`sidewalk=*`, a footway
  within 8 m along ≥60 % of its length) or the frontage does (buildings within 20 m of the
  carriageway edge on both sides for ≥60 % of the length). Bake side (`walkways.py`): emit
  sidewalk zones for urban branches, not only residential buffers; the game falls back to the
  frontage rule when the manifest has none.
- **The section.** Urban: kerb 150 mm, gutter, sidewalk 2.4–4.5 m by road class (OSM
  `sidewalk:width` when tagged), tree-pit lane 1.2 m on the kerb side where W3 plants, verge 0.
  Suburban: today's verge. `BRANCH_VERGE` becomes the *rural* default; the per-branch width lives
  on the branch record so W2/W3 can read the kerb line.
- **The kerb line API.** `kerbAt(branch, s) → { x, z, side }` and `sidewalkAt(branch, s, side) →
  { inner, outer }` exported from one place (`world/streetsection.ts`, new, pure, tested), so
  lamps, trees, hydrants, parked cars and pedestrians all stand on the same line.
- **Flags.** The sidewalk material gets slop's recipe (5-ft flags, 6 mm tooled joints, one in
  seven paler, gum, hairline cracks, filter-width anti-aliased) — coordinate with W6, who owns the
  pavement shaders; W1 lays the geometry with real-scale UVs and a `flag` attribute.
- **Done when** dc-core's 10th St shot shows a kerbed sidewalk on every branch and the verge
  rule still gives Crofton its grass (a suburban world's shot unchanged).

### W2 · Street furniture from OSM

**Owns** `world/streetkit.ts` (new), the furniture tiles in `bake/piedmont_bake/export.py`,
the Overpass query in `osm.py`. Depends on W1's kerb line (stub it with the asphalt edge +
0.5 m until W1 lands).

- Bake: add `highway=street_lamp|bus_stop`, `amenity=bench|waste_basket|bicycle_parking|
  post_box|telephone|vending_machine`, `emergency=fire_hydrant`, `man_made=manhole|utility_pole`
  to the point query; write them into the furniture tiles with their tags.
- Game: one instanced mesh per kind per cell, snapped to the kerb line (a lamp 0.6 m inside the
  kerb, a hydrant 0.5 m, a bench 1.5 m facing the street); **fill rules** where OSM is silent
  (a lamp every 30 m staggered by side, a hydrant every 90 m, a bin at each corner), seeded by
  the branch id so a re-bake does not shuffle them.
- Culling as slop's `scene-culling.js`: an instance of typical size `s` is dropped past the
  distance where it is ~2 px (`s / d · 1100` px on a 1 300 px viewport); chunks of 250–600 m.
- Night: an emissive globe/cobra head, and a **light pool decal** on the pavement under each
  lamp (a projected disc in the pavement shader, warm, 8 m — slop's "street furniture light
  pools"), not a point light. Bloom picks the heads up.
- Done when the night shot has a lit avenue and the day shot has lamps, bins and hydrants on
  the kerb, and the furniture count in the `[boot]` line names them.

### W3 · Trees: where they stand, and what they look like

Rich, 2026-12-07: the plant generator is fine for performance but *"the trees look kind of
lame — the big thing is translucency, and maybe geometric improvements at high detail up close,
and scaling that for low detail"*, with a GTA6 marsh scene as the bar: sunlit leaves glowing
from behind, open crowns with visible branch structure, layered understory, no "lollipop". Fork
ez-tree into the repo if it must change at the generator; otherwise extend in our own code —
either way it stays in this repo.

**W3a · Planting (data).** **Owns** `world/trees.ts` planting, `world/species.ts` (tag →
genus), `bake/piedmont_bake/canopy.py`'s fallback path. Depends on W1's tree-pit lane.

- Plant OSM `natural=tree` points as street trees: `genus`/`species`/`leaf_type` tags when
  present, else the flora mix; height from `height` or `est_height`, else 8–12 m seeded; a
  tree pit with a grate (slop `createTreeGrateMaterial`) cut into the sidewalk by W1's API.
- `leisure=garden`, `landuse=grass`, `leisure=park` polygons as lawns and planted beds (the
  ground-cover classes already exist in `groundcover.ts`); `barrier=hedge` lines as clipped
  hedge geometry; `natural=tree_row` as a row.
- Fill rule where OSM has no trees but the street is urban and wide enough: one every 9–12 m
  between lamps and hydrants (slop `tree-placements.js` fits them to the kerb between props).
- **Why DC has no trees at all:** `--skip lidar` leaves no canopy model and the Meta/WRI global
  canopy fallback evidently did not fill. Find out why (first task); the bake must produce a
  canopy for a world baked without lidar.

**W3b · The look (the near model).** **Owns** `world/trees.ts` build + materials, a new
`visuals/leaves.ts`, and `vendor/ez-tree/` if forked (today `@dgreenheck/ez-tree ^1.1.0`, a
`MeshLambertMaterial` with an alpha-tested leaf texture, `trees.ts:137`).

- **Translucency first**: the Barré-Brisebois & Bouchard fast approximation (slop
  `createTreeMaterial`): looking against the light a leaf glows with what it lets through, in
  the direct light's colour, dimmed by the shadow map so the crown's own shade dims it. Needs a
  leaf *thickness* channel in the atlas and a `MeshStandard`-class material with the hook; the
  far cards and impostors get the same term so the hand-over does not flash.
- **The leaf atlas**: slop's `createLeafAtlas` — sprays of leaves drawn in metres per species
  (plane, locust, elm, oak…), coverage-preserving mips so a distant crown keeps its density;
  per-leaf hue jitter and a twig mask in the channels. Ours is one texture per ez-tree preset.
- **Geometry up close**: fewer, larger leaf cards placed on the twig ends with crown-normal
  shading (baked per-vertex crown normal + occlusion + sway weight, slop `makeCrown` /
  `placeCards`), so a crown has an inside and an outside; the branch structure visible
  through it (open crowns for the species that have them); a second LOD at ~40 m with the
  whole-crown clump cards; the impostor past that. Wind: height² lean + bob + flutter in the
  vertex shader.
- **Understory**: shrubs and saplings under the canopy and along hedges from the ground-cover
  class (the GTA6 frame is three layers deep). Cheap: cards from the same atlas.
- Done when a noon shot into the sun through a street tree shows lit leaves, the 40 m hand-
  over is invisible in a drive-by, and the near-tree frame cost is within the tree budget's
  adapt range (`TREE_ADAPT_*`).

### W4 · Building styles, storefronts, the rooftop kit

Three agents, in order; the first is pure TypeScript with tests.

**W4a · The style classifier and palettes** — **owns** `world/zoning.ts`, `world/facades.json`,
a new `world/buildingstyle.ts`. For each footprint: era from `start_date`/`building:levels`/
height/footprint area/`building=*`, seeded when untagged (slop's decade rule); material from
`building:material`/`building:colour`, else the style's palette (DC: Federal rowhouse brick,
Beaux-Arts limestone, mid-century concrete, curtain wall; parameterised, not hard-coded to DC);
a **wall colour per building** within the style's range (hash of the id); retail ground floor
when a `shop`/`amenity` point is inside or within 6 m of a street-facing wall. Output is a
`BuildingStyle` record the massing worker carries; `facadeproc.ts` reads its uniforms. Tests on
tagged and untagged footprints.

**W4b · Storefronts** — **owns** `visuals/storefront.ts` (new), the ground-floor cut in
`facadeproc.ts`. Fascia band, shop glazing with the room behind it lit by day, door, awning
(instanced geometry, slop `storefront-details.js`: canvas, valance, closed ends, colour from the
style), blade sign with the OSM `name` rendered to a small atlas, roll-down gates after hours
(the `opening_hours` tag when present, else a seeded share), awning spotlights at night.

**W4c · The rooftop and wall kit** — **owns** `world/rooftopkit.ts` (new), streamed by
proximity like slop's `buildings.js` details: parapets and cornice ledges hung under the roof
line, mechanical penthouses and HVAC, water towers (only where the style says — NYC pre-war; a
DC roof gets penthouses), fire escapes on pre-war walls that face a street (slop
`fire-escapes.js`: real steps near, silhouettes far), AC units in ~12 % of upper windows. One
pool per kind, nearest blocks first, rewritten as the player moves.

### W5 · Light: cascades, AO, the night

**Owns** `visuals/csm.ts` (new), `visuals/ao.ts` (new), `visuals/sun.ts`, the shadow block of
`main.ts` (`:199-211`, `followShadow` `:3504`), the look presets.

- **Two cascades** by the audited global route (PLAN-CITY-LOOK item 5): replace
  `lights_fragment_begin`/`shadowmap_pars_fragment` in `ShaderChunk`, cascade uniforms into
  `ShaderLib` as typed arrays (as `aerialfog.ts` does), defines through the `armShadows`
  traversal, the sun's colour mirrored into the cascade lights from `applySky`. Near cascade
  ~60 m at 2048, far 300 m, growing with altitude; `followShadow` keeps the box. Shadow stand-ins
  for the big static casters (position-only, 500 m cells, a shadow-only layer).
- **AO**: half-res, 8–12 tap SSAO on the same depth the SSR reads (`ssr.ts` already has the
  view-space reconstruction); a knob; the canyons and the kerb line need it more than slop did
  because our light is flatter. Contact shadow under the car (slop
  `createContactShadowMaterial`).
- **The look per preset**: exposure, contrast, saturation, bloom strength and threshold per
  time of day (slop `post-processing.js`), eased when the time changes; retune the palettes
  under ACES (night 1.2–1.4 exposure; the headlights and lane paint must not clip white).
- Done when day shadows reach the far side of the avenue, the night shot's headlights have a
  shoulder, and W0's rig says ≤1.5 ms for the pair.

### W6 · The road surface, the paint, the flags

**Owns** `visuals/roadwear.ts` (new), `visuals/puddles.ts`, the pavement shaders in
`world/props.ts` (`loadSurfaceSets`), the sidewalk flag shader W1 lays geometry for.

- Slop's `createRoadSurfaceMaterial`, in GLSL: worn stretches (a quarter of the roadway in
  block-sized patches), utility-cut patches (fresh black or old grey), potholes, crack families,
  tar snakes, manholes with cast-iron specular, the wet film and the puddles over all of it,
  every octave faded by `fwidth` so nothing shimmers. Pure shader, no data.
- The paint: wear by the same field, so a crosswalk is scuffed where the tyres cross it.
- The flags (W1's geometry): joints, replacement flags, gum, cracks, damp patches.
- Done when the noon shot at 10 m and the chase-cam shot at 2 m both read as asphalt and
  concrete, and `look-check` shows no new shader errors.

### W7 · Cars: lofted bodies on our paint

**Owns** `world/carloft.ts` (new: slop `cars.js` `bodyProfile`, `carLayout`, `buildBodyLoft`,
`buildCarCabin`, `buildWheelParts`, `buildMirrors`, plates/badges textures), `game/traffic/
trafficsets.ts` (the fleet), `visuals/shading.ts` only to add the chrome/alloy/trim branch.

- Kinds: sedan, SUV, taxi, cruiser, minivan, pickup, box truck; one shared wheel geometry
  scaled per kind; paint from a seeded palette with metallic vs solid clearcoat, chrome vs
  blackout trim, alloy styles — piedmont's clearcoat + cube probe is already there
  (`shading.ts:232-290`), so the reflections Rich liked come from putting a real body under it.
- Cabin through the glass (slop `throughGlass`/`cabinInterior`: seats, dash, a driver), and the
  light set (`vehicle-lights.js`): head, tail, brake, indicators, hazards, reverse — driven by
  the ECS `Driver` state so W8's hazards show.
- The player's default car in a city world is a sedan or taxi (level `player.vehicle`), not the
  stunt buggy.
- Done when the chase-cam shot shows a lofted sedan mirroring the street, and the traffic set
  `city` draws five kinds.

### W8 · Traffic that behaves

**Owns** `game/traffic/` and `bake/piedmont_bake/intersections.py` for the DC worlds. Headless-
testable: the ECS steps without a renderer.

- **First:** why the DC manifests carry no signals. `intersections.py` must run on an
  `all_streets` city world; until it does, nothing stops.
- Lane-level junction paths (slop `road-network.js` `makeCurve`): a turn is a curve between
  lane ends, not a jump; intersection-box holding (do not enter a box you cannot leave);
  yielding to crossing traffic at uncontrolled junctions by the bake's who-stops rule.
- Reactions (slop `traffic.js` "Dodging the player" / "Crashes"): look-ahead on the player's
  course, swerve clearance, emergency braking; after a hit over a Δv threshold, stop with
  hazards 4–7 s, then drive on.
- Replenish around the player, retire the far, protect visible roads from pop-in.
- Parked cars along urban kerbs (W1's line), a seeded share per block.
- Done when the probe (`probes/`) runs 500 cars through dc-core for ten minutes with no
  interpenetration at junctions and the hazards test passes.

### W9 · Pedestrians (wave 3)

**Owns** `game/actors/crowd/` (new). Needs W1 (sidewalks), W8 (crossing permissions). Slop's
`pedestrian-system.js`: a local population on the sidewalks, curb queues at crossings, walk
signals from the signal ECS, keeping out of each other's way and the player's, ragdoll on a hit
(the engine's `ragdoll.ts`), up and back to the walk. Density from `shop`/`amenity` density per
block, not a city-specific map.

### W10 · The far city

**Owns** `lod/farcity.ts` (new), `world/buildings.ts` hide rule (`PYR_HOUSE_Z`). A massing-
only merged mesh per coarse `vt-lod` cell with the flat palette and W4a's colours, drawn to the
horizon with the facade shader's `fwidth` fade; shadow stand-ins from the same cells; shader
precompile behind the loading screen + a warm-up frame with culling off (slop
`precompileShaders`).

### W12 · Crashes: car-to-car contact with mass

Rich, 2026-12-07: *"the driving physics are nice and configurable; smashing cars feels very
1994."* **Owns** `game/traffic/trafficlayer.ts` (`wake`, `recycle`, `hitCar`, the kinematic
body), the `TRAFFIC_KNOCK_MS` / `TRAFFIC_WAKE_NS` knobs, and a new `game/traffic/contact.ts`.

Why it feels like 1994, read from the code: a traffic car is a **kinematic** box (infinite
mass) until a hit over `TRAFFIC_KNOCK_MS` = 24 m/s — **54 mph** — so every ordinary shunt is
the player bouncing off a wall while the other car plays a scripted `swerveCar`. Over the
threshold the car is **wrecked for good**: its `Driver` is removed, the body goes dynamic and
is `kick`ed with a 0.55 lift, so it leaves the ground. There is no middle, and the middle is
every crash a player actually has.

- **Contact with mass.** On any contact the hit car becomes dynamic *with its own velocity*
  (its lane speed seeded into the body, not zero), mass from its spec, restitution ~0.15,
  friction from the tyres; the impulse resolves through Rapier between two finite masses, so a
  2 t SUV shoves a 1.2 t sedan and not the other way round. No lift unless a blast.
- **A driver who was hit, not a wreck.** The `Driver` stays. Δv under a threshold (~2 m/s): a
  nudge, drive on. Δv over it (slop's "crashes" block): stop, hazards on for 4–7 s, then a
  `recover` state that steers the dynamic body back onto its lane heading and, once speed and
  heading are within tolerance, hands it back to kinematic following. Only a rollover or a
  blast makes a wreck.
- **Both cars dent** from the same impact (the player's `dents.ts` already takes an `Impact`),
  crash sound by Δv, hazards and brake lights through W7's light set.
- **Swept contact** for the player at speed against a traffic body (slop
  `sweptVehicleContact`), so a 134 m/s pass does not tunnel through a car.
- Headless test: two ECS cars, one driven into the other at 5, 15 and 40 m/s; assert the
  shove distance scales with mass ratio, the hazards state, the return to kinematic within
  15 s, and no vertical launch below the blast threshold.
- Done when a 15 mph rear-end on 10th St shoves the car ahead a metre, it brakes, hazards
  blink, and it drives off; and the stunts profile's blasts still throw cars as before.

### W13 · The rendering loop, after slop's

Rich, 2026-12-07: *"slop does wonderful things with reflection shaders and runs at a solid
clip — take some lessons from its rendering loop and lift some shaders."* Cross-cutting; owned
by whoever holds W5, applied as a checklist to the others:

- **One environment, baked once per preset** (slop `lighting.js`): the sky PMREM is re-baked
  only when the time of day changes (15 Hz during a transition), never per frame; every
  material's env reflection is a texture read. Audit `sky.ts`/`sun.ts` for per-frame PMREM.
- **Shared uniforms uploaded once per render**, not per material (`cityUniforms`): ours are
  the typed-array trick in `aerialfog.ts` — extend it to the puddle, window and facade
  uniforms so one write moves every program.
- **Reflections beyond the puddles.** The SSR pass marches depth; today only the pavement mask
  reads it. Slop reads it for everything with roughness < 0.75 through an MRT G-buffer
  (normal, metal/rough): the glass towers, the car paint, the wet kerb. Extend `ssr.ts`'s mask
  pass to a thin G-buffer (view normal + roughness, half res) so the facades' glazing (W4) and
  the cars (W7) reflect the street; fade past 180–360 m; the cube probe stays for what SSR
  cannot see (behind the camera).
- **Precompile and warm** (slop `precompileShaders`): every material compiled behind the
  loading screen, a warm-up frame with culling off, so no hitch on the first turn.
- **Cull by pixel size, chunk by cell** (slop `scene-culling.js`): applies to W2's furniture,
  W4c's kit, the near trees; and shadow stand-ins so the cascades draw position-only copies.
- **Filter-width fading in every procedural shader** (`fwidth`): the road, the flags, the
  facades, the leaf atlas mips — nothing shimmers at distance, and the detail costs nothing
  where it is sub-pixel.
- **Per-preset exposure/contrast/saturation/bloom, eased** (slop `post-processing.js`).

### W11 · Heights for a city baked on a laptop

**Owns** `bake/piedmont_bake/lidar.py`. The EPT read holds every point of the bbox (48 M for
dc-downtown, killed at 7 GB). A per-node streaming reduction (read a node, bin to the 1 m DSM/
DTM/canopy rasters, drop it) lets a laptop bake a city with real heights and a canopy. Until
then DC has OSM heights for 15 % of its buildings and the 6 m default elsewhere — the massing
is wrong before any shader runs.

## 3. Waves, and the rules for not colliding

**Serial first (Rich, 2026-12-07: one agent until the credits reset, then fork).** The order
one agent takes them, by Rich's priorities — data in, the street, the trees, the crashes, the
reflections — each committed and photographed before the next:

1. **Data in** (the bake half of W2/W3): the missing node filters in `osm.py` (subway
   entrances, hedges as nodes, etc.), the tagged points into the furniture tiles, dc-core
   re-baked (`--skip lidar`, a minute).
2. **W1** the city street.
3. **W3b** translucency and the leaf atlas (the look), then **W3a** planting from the data.
4. **W12** crashes with mass.
5. **W13** the render loop + SSR on glass and paint, with **W5** cascades.
6. **W2** furniture + subway entrances, **W6** road wear, **W7** cars, **W4a/b** styles and
   storefronts — then the rest.

**When the swarm forks**, the waves (parallel, no shared files):

**Wave 1:** W1 street · W4a styles · W5 cascades · W6 road shader · W7 car loft · W8 signals +
junction paths · W11 lidar streaming · W12 crashes. Plus W0 on Rich's machine.

**Wave 2:** W2 furniture · W3 trees · W4b storefronts · W5 AO + look presets · W8 reactions ·
W10 far city · W13 render-loop audit.

**Wave 3:** W4c rooftop kit · W9 pedestrians · the palette retune across everything.

Rules every agent in the swarm follows:

1. **Own your files.** The ownership lines above are the lock. `main.ts`, `scene.ts` and
   `tuning.ts` are shared: one hook each, in a block headed by your workstream id, and a tuning
   block of your own knobs (`// W6 ----`), so two agents' diffs merge.
2. **A knob per feature, off until look-check says on.** Defaults flip in a separate commit.
3. **Read the tag, then the rule, never the city.** Anything that would only be true of
   Washington or Manhattan is a parameter of the style or the world's `tuning.json`.
4. **Small commits, named paths, rebase often** (AGENTS.md). Push to a branch `swarm/w<N>-
   <slug>`; the integrator (or Rich) merges in wave order.
5. **Every commit has the gate and the shots**: `tsc`, `vitest`, `look-check` on dc-core,
   and the bake tests when `bake/` changed. A shader change without `look-check` is not done.
6. **Update your row** in [HANDOFF-CITY-SWARM.md](HANDOFF-CITY-SWARM.md) — one line per
   workstream, so the table merges — with the commit, what is on, what is unmeasured.
7. **No frame-time claims without the rig.** Write the probe, name the knob, ask Rich.

## 4. What this plan does not do

- No renderer move. WebGPU/TSL would be a rewrite of ~9 000 lines of GLSL injection for nothing
  in §1 that needs it.
- No Manhattan grid. Slop's `city-grid.js` is its city; ours is the bake.
- No new asset-pipeline runs (flux/TRELLIS) for cars or props: everything above is procedural
  geometry or shader, which is what made slop cheap to iterate.
