# Plan: the city look — what piedmont takes from slop-newyork

Status: written 2026-10-29, the night Rich asked for it. The first three items landed that night
(the travel cone, puddles with screen-space reflections, rooms behind the windows); the rest is
the order to do them in. Nothing here has been measured on a GPU yet — see "What is not verified".
Committed 2026-12-07 (`901f8f0`). **Superseded for planning by
[PLAN-CITY-SWARM.md](PLAN-CITY-SWARM.md)**, which re-reads slop-newyork at its November head and
splits the remaining work for a team; the "Next, in order" list below is folded into it.

## The ask

Rich, 2026-10-29: mrdoob's [slop-newyork](https://github.com/mrdoob/slop-newyork) "looks a lot
better than what we have, steal what you can! The reflections in particular are very good." Plus
the standing request the agents kept ignoring: at 300 mph and up only the base geometry keeps up,
and the LOD priority should be a velocity-constricted cone in the direction of travel.

## What slop-newyork actually does

Read from the source (MIT, three.js `dev` pinned to a commit, WebGPURenderer + TSL, one city:
Manhattan from NYC's open building footprints, 37 353 buildings, flat ground).

| Thing Rich saw | How it is done | Cost model |
|---|---|---|
| Reflective puddles, always | A procedural puddle field (3 octaves of value noise over world xz) in the road shader. Wetness is a per-preset uniform (0.08 midday … 0.62 midnight), never zero. Inside a pool: roughness 0.1, normal flattened, albedo darkened to 0.6; the water's Fresnel rides on **metalness**, so the PMREM sky reflects at grazing angles. | Shader ALU only |
| The reflections | **Half-resolution SSR** (`three/addons/tsl/display/SSRNode`) over an MRT G-buffer (colour, view normal, metal/rough). 42 m max ray, quality 0.25 with binary refine, intensity 0.5, faded past 180–360 m, masked to roughness < 0.75. The puddles' metalness is what the SSR reads. | Half-res march + MRT |
| Building interiors | **Interior mapping**: every window is the mouth of a parallax room box (2–3 bays wide, a storey tall, ~5 m deep) intersected per fragment from the view ray; floor, ceiling, back wall with door and picture, curtains, a per-room hash for lit/unlit and bulb warmth. Beyond a pixel or two the lit rooms merge into filtered clusters. | Shader ALU; no geometry |
| "Beautiful buildings" | No facade textures at all. Window bays, cornices, storefronts, AC units, band courses are all **procedural in the fragment shader** from world position plus a per-wall `box` attribute (width, height, exposed height, seed). One material per style, parameters as uniforms, so one pipeline per style. Cornices, water towers, HVAC, fire escapes, awnings are instanced geometry streamed from a quadtree around the player. | One draw per 1 km cell |
| A mile of draw distance | The whole island is **merged into 1 km cells with no LOD**: every building draws at any distance (the far plane is 60 km, reversed float depth). It is cheap because the ground is flat, there is no terrain to stream, and the facade shader fades its own detail by `fwidth`. | ~40 draws for all buildings |
| Shadows | `SunLight` with **two cascades** (3072 px tiles), far 300 m at street level, growing with altitude. Big static casters are replaced by position-only **shadow stand-ins** cut into 500 m cells that only the shadow cameras render; the originals stop casting. | 2 cascade passes |
| Environment reflections "without overhead" | The procedural `SkyMesh` (Preetham + clouds) is **PMREM-baked once per time-of-day preset** into `scene.environment`. Nothing is re-rendered per frame; every standard material's env reflection is a texture lookup. | One PMREM per preset change |
| Zippy | Instanced props chunked into 250–600 m cells and distance-culled by their pixel size; every shader precompiled behind the loading screen; a warm-up frame with culling off. | — |

Also there: aerial-perspective fog sampling the PMREM sky in the view direction, ACES tone
mapping with per-preset exposure, half-res bloom, clustered lighting (256 lights), procedural
trees with three LODs and a leaf atlas.

## What piedmont has, and where it differed

three.js 0.185 on **WebGLRenderer** (WebGL2), reversed float depth by default, GLSL through
`onBeforeCompile` chains, an `EffectComposer` only for post AA. Real terrain (lidar DEM, a
pyramid of tiles), real road grading, OSM footprints extruded and dressed, facade textures from an
atlas, one 2048 PCFSoft sun shadow ±95 m, a PMREM of its own procedural sky dome, a planar mirror
for water, cube probes for the car and lakes. No puddles, no SSR, no lit windows, no interiors,
no cascades.

**The renderer stays.** A move to WebGPURenderer and TSL would be a rewrite of some nine
thousand lines of GLSL injection across the game, and nothing in the table above needs it: every
technique is a shader idea or a scheduling idea, and each ported here in GLSL in one night.
Revisit only if WebGL2 itself becomes the limit.

## Landed 2026-10-29

### 1. The travel cone (`apps/game/src/lod/travelcone.ts`)

One footprint, shaped by speed, that the grading pump, the terrain pyramid's wants and loads, and
the near trees all rank by. At rest the circle; from `CONE_SPEED` (12 m/s) a cone of `CONE_DEG`
(70°) either side of the direction of travel; by `CONE_TIGHTEN_SPEED` (130 m/s, 290 mph) closed
to `CONE_DEG_VMAX` (35°). A thing outside the cone counts `(1 + CONE_PENALTY)` times as far; a
thing ahead is credited up to `STREAM_LEAD_S` of travel, with two per cent of its true distance
kept so the nearer still wins among the credited. The grass already had this shape (`GRASS_CONE_*`);
it keeps its own.

- The pump's `unitDist` (`world/scene.ts`) is now `coneDistance`. At 134 m/s a cell 800 m ahead
  ranks inside the 100 m build gate; a cell 800 m beside does not.
- The pyramid (`lod/pyramidstream.ts`): `outsideCone` uses the travel wedge while moving (a
  tile beside the car stays at the level it has; the fetch slots go ahead), and the loads are
  ordered by cone distance from the eye, which puts the tile under the car first by construction.
- `T.lodDistance` (trees, impostors, replant) narrows `TREE_CONE_DEG` to the travel cone while
  moving, around the velocity rather than the look.
- `updateNear` takes the car's own velocity from main.ts when driving. The old derived velocity
  zeroed itself above 150 m/s as "a teleport", which is exactly 335 mph: the one speed Rich tests
  at lost its lead entirely. The teleport test is now a jump of 300 m in a frame.
- Readout: `piedmont.site.graded().cone` is `{ speed, halfDeg, reach }`.

Tests: `apps/game/test/travelcone.test.ts` (12).

### 2. Puddles (`apps/game/src/visuals/puddles.ts`)

The slop field and masks, as GLSL hooked into every pavement material (`world/props.ts`
`loadSurfaceSets`, after the hex-tile rewrite). `PUDDLES` (0.3) is the dry-day standing water;
the weather's wetness raises it. Inside a pool: albedo 0.6, roughness 0.08, the normal flattened,
metalness = water Fresnel × reflectivity, and the albedo lifted toward white at grazing angles so
the environment map's sky reads as a mirror rather than a dark one. Shared uniforms; `setPuddles`
each frame from main.ts.

### 3. Screen-space reflections (`apps/game/src/visuals/ssr.ts`)

A `Pass` in the composer after the `RenderPass`: (1) a half-res **mask** of the pavement alone
(layer 5, `scene.overrideMaterial`, `puddleMaskMaterial`: reflectivity, roughness, view z); (2) a
**march** through the frame's depth texture in view space, the normal from the depth's own
derivatives, 24 jittered steps + 5 bisections, 40 m; (3) a **composite** that adds the hit colour
where the mask says so, blurred by roughness, and only where the mask's depth agrees with the
frame's (a car on the road is drawn over the road, not reflected through). The composer is now
built whenever `SSR` is on, with a multisampled target under MSAA (three resolves its depth).
Under the logarithmic depth fallback the pass stands down. Knobs `SSR`, `SSR_SCALE`, `SSR_STEPS`,
`SSR_DIST`, `SSR_THICK`, `SSR_GAIN`.

### 4. Rooms behind the windows (`apps/game/src/visuals/windows.ts`)

Each dressing window pane (`world/dressingdraw.ts` tags its four vertices with corner uv, a stable
id hashed from where it stands, and its metres; the worker carries the arrays) is the mouth of a
parallax room in the fragment shader: floor, ceiling, side walls, back wall with door and picture,
curtains, corner AO, depth fall-off, a per-room lit/unlit and bulb warmth. Lit rooms glow at night
(`uWindowNight` from `applySky`). Past ~150 m the pane goes flat, lit as a whole. The glazed facade
classes (`world/facadesrt.ts`, curtain walls from the atlas's glass mask) get a grid of lit cells
over the glass at night instead. Knobs `WINDOW_ROOMS`, `WINDOW_LIT_SHARE`, `WINDOW_LIGHTS`.

### Also

- `scripts/look-check.mjs`: boots headlessly, photographs the world at noon and at 22:00
  (`shots/<slug>-day.png`, `-night.png`), prints every console error. It caught a GLSL reserved
  word (`flat`) that `boot-check` cannot see, because a shader error is a console error on the
  first frame that draws it.
- `scripts/live.mjs` waited for `globalThis.apex`, which has not existed since the rename; it
  waits for `globalThis.piedmont` now.
- `sites.local.json`: `dc-downtown` (2 × 2 km) and `dc-core` (1.2 × 1.2 km), both baked with
  `--skip lidar` (the 48 M-point lidar fetch is killed at 7 GB of RAM on the agent box). Their
  first bakes had an all-nodata DEM — the newest vintage of the 1 m tile is a Maryland-only
  product with nothing over the District — which is fixed in `dem.fetch_dem` (older vintages are
  painted underneath when the newest leaves holes). `shots/dc-core-day.png` and `-night.png` are
  what SwiftShader drew: puddles on Pennsylvania Avenue by day, lit rooms in the office blocks by
  night.

## Landed 2026-10-29, the second round (Rich: "tackle #2, 3 and 4 and the rendering coherence")

### 5. Tone mapping, exposure, bloom (`main.ts`, knobs `TONEMAP`, `EXPOSURE`, `BLOOM*`)

The renderer never had a tone curve: three's default, so highlights clipped and every palette sat
flat. ACES filmic is the default now (`TONEMAP 1`; AgX and Neutral are there to try, 0 is the old
look), exposure before it, and a half-strength `UnrealBloomPass` in the composer with its
threshold above the retro paint so the crosswalks do not glow. The composer is built whenever
SSR or bloom is on, multisampled under MSAA.

### 6. Aerial perspective (`visuals/aerialfog.ts`, knobs `AERIAL_FOG`, `FOG_HEIGHT_M`, `AERIAL_SUN_GLOW`)

The four fog chunks are replaced in `THREE.ShaderChunk` once at start-up and their uniforms added
to every `ShaderLib` entry as typed arrays (which three clones by reference, so one write moves
every program). Every built-in material now fades toward the sky dome's own gradient in the view
direction — zenith, horizon, the horizon wash, the sun's halo — through an exponential haze layer
measured from the ground under the eye. A `ShaderMaterial` with the fog chunks has no such
uniforms and falls back to three's fog unchanged.

### 7. Procedural facades on the tall buildings (`visuals/facadeproc.ts`, `world/massing.ts`)

slop's pre-war material, on the massing: each wall carries `fwall` = (metres along it, its width,
the building's height, its base), and the massing shader fits whole 2.8 m bays between solid
corner piers, stacks 3.4 m storeys on a 4.2 m ground floor, cuts a window or a storefront out of
each cell, lays a cornice band every six floors and a coping at the top, a sill under each window,
mullions over the glass, and the same parallax room behind every opening as the dressing panes
(`ROOM_GLSL` is shared), lit at night. It runs over whatever the wall already is — the palette
colour, or the atlas brick when the asset library is reachable — for buildings at least
`FACADE_PROC_MIN_H` (11 m); houses keep the dressing kit, which no longer dresses the tall ones.

### 8. Puddles only after rain

`PUDDLES` defaults to 0 (Rich: "don't need puddles on a sunny day"). The standing water now has
its own level in main.ts: it fills at the wet film's rate and drains at `PUDDLE_DRY_RATE`
(0.0015/s, about eleven minutes), so the pools are what is left after a storm, long after the
film has dried.

### 9. Coherence: the stance, the build reach, and two bake bugs

- A stance in the URL is now the **start-up build's centre** (main.ts): Rich opened one on 10th
  Street and sat a minute on raw ground while the pump built the world's home first.
- `STREAM_BUILD_M` 100 → 350: at rest the pump builds the neighbourhood, not just the chunk the
  car is on (Rich remembered this as "limit untrunked segments to like 100 feet"; cross streets
  beyond it were unbuilt ground). The travel cone still extends it at speed.
- **`--skip lidar` on a first bake left every branch at z = 0** (`network.py`): the skipped-lidar
  block only kept profiles from a previous run, so 10th Street sat at sea level under a 10–27 m
  DEM — the verges graded down to it as walls (the "tunnels") and the car on it was "sunk below
  the street line". Branches with no previous profile now take theirs from the DEM, as the
  primary does. Both DC worlds rebaked: every branch profiled.
- **The newest 1 m DEM vintage is bounded by its project** (`dem.py`, above).

## What is not verified

The agent box has no GPU. Everything above compiles, boots (`boot-check`), draws under
SwiftShader (`look-check`) and passes the 1 045-test gate. **Nothing has a frame time.** Before
any of it is called an improvement:

1. Rig on the DC world at 134 m/s and more (`apex.rig.start({ speed: 134 })`), p50/p99 before
   and after, `graded().cone` in the readout, `unfinishedHere` at zero.
2. The SSR pass under the GPU profiler (`apex.perfHud.show(true)`); if it is over ~1.5 ms at
   half res, `SSR_SCALE 0.4` or `SSR_STEPS 16` before anything else.
3. The puddle look by eye at noon, golden hour and night; `PUDDLES` is a taste knob.
4. The dressing material's cost with the room shader: it is the densest geometry in the scene
   and every pane now runs ~120 ALU per fragment. If it shows, gate the room by distance in the
   vertex shader (discard the attribute past 150 m) rather than per fragment.
5. The massing shader's cost with the procedural facade (every wall fragment of a tall building
   runs the bay maths and, inside an opening, the room), the bloom pass, and the fog chunk's
   extra ALU in every material. All three are knobs (`FACADE_PROC`, `BLOOM`, `AERIAL_FOG`).
6. The look itself under ACES: every palette (season, sunset, night ambient, headlights) was
   tuned without a tone curve. `EXPOSURE` is the first dial; the night may want 1.2–1.4.
7. In downtown DC the branch streets carry a 14 m grass verge (`BRANCH_VERGE`) where a city
   street has a kerb and a sidewalk; the bake's `sidewalks` cover a few roads only.

## Next, in order

5. **Two-cascade shadows.** Slop's near cascade is what makes the street read. Audited
   2026-10-29, not started: three's `examples/jsm/csm/CSM.js` makes N directional lights and
   gates each by view depth in a replaced `lights_fragment_begin`, but `setupMaterial` ASSIGNS
   `material.onBeforeCompile` (it would clobber every `chainCompile` chain) and needs
   `USE_CSM` defines on every lit material — any material without them is lit by all N suns at
   once. The viable route is the global one used for the aerial fog: replace the chunk in
   `ShaderChunk`, put `CSM_cascades`/`cameraNear`/`shadowFar` into `ShaderLib` as typed arrays,
   set the defines through the existing `armShadows` traversal, and mirror the sun's colour and
   intensity into the cascade lights from `applySky`; the engine's `followShadow`, its linear
   caster depth material and the reversed-depth bias flips all assume the one sun and need the
   same care. Half a day with a GPU to look at. Plus slop's **shadow stand-ins**: position-only
   copies of the big static casters in 500 m cells on a shadow-only layer; the originals stop
   casting.
6. **Buildings at any distance.** Slop draws every building forever because its ground is flat.
   Piedmont hides a block when the tile under it is coarser than z14 (`PYR_HOUSE_Z`). A far
   "massing-only" building LOD from the coarse `vt-lod` cells, drawn as one merged mesh per cell
   with the flat palette, would give Rich's "a mile+" without the dressing's cost.
7. ~~Aerial-perspective fog~~ — landed (6 above).
8. ~~ACES + exposure, bloom~~ — landed (5 above); the palettes have not been re-tuned under it.
9. ~~Procedural facade detail~~ — landed for the tall buildings (7 above). Still to do: AC
   units, storefront fascia and awnings, and the masonry between a house's kit windows.
10. **Road wear** (cracks, utility-cut patches, tar snakes, manholes, oil drips) from slop's
    `roadWear` / `roadTarSnakes`, fading by pixel footprint. Pure shader, no data.
11. **Shader precompile at load** (slop `precompileShaders` + a warm-up frame with culling off),
    so the first turn toward a new material does not hitch.
