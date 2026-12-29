# Rendering

three.js on WebGL 2, set up by the shared engine and dressed by `apps/game/src/visuals/` and
`apps/game/src/world/`. This page covers the renderer and depth, the look pipeline, the main
materials, and the traps that cost the most time.

## The renderer and depth

`createRenderer` in `@apex/engine/render/depth.ts` builds the renderer and chooses the depth buffer
(`apps/game/src/main.ts` calls it).

- **Reversed float depth is the default.** three's logarithmic depth buffer writes `gl_FragDepth`
  in every fragment shader, which turns early-Z off renderer-wide: every overdrawn fragment (leaf
  behind leaf, ground under road, car behind car) is shaded in full and then thrown away. A
  reversed float depth buffer (`reversedDepthBuffer` plus `EXT_clip_control`) keeps precision over
  60 km without writing depth in the shader. Measured at Ultra on a desktop GPU: GPU p50 18.4 →
  7.6 ms.
- **Fallback:** where `EXT_clip_control` is missing (old drivers, some software GL) the engine
  keeps the logarithmic path rather than a forward 24-bit buffer that would z-fight across the
  world. `#<world>?depth=log` (or `reversed`, `standard`) forces one for an A/B.
- **Under reversed depth three reverses the whole render list**, `renderOrder` included, so the
  engine installs sort comparators that undo it (otherwise the sky dome draws last and paints over
  the world). Polygon offsets and shadow biases flip sign; a sky shader writing
  `gl_Position = p.xyww` must write the near plane instead under `USE_REVERSED_DEPTH_BUFFER`.
- **Anti-aliasing** (`visuals/render.ts`) is chosen before the context exists, because MSAA is a
  context attribute: `auto`, `msaa`, `fxaa`, `smaa` or `off`, stored per browser, `?aa=0|1` for one
  load.

## WebGPU

Display > Renderer chooses between WebGL (the default) and WebGPU; `#<world>?gpu` and `?gpu=off` say so
for one page. It is the same renderer either way: `src/gpu/gl.ts` answers the WebGL 2 calls three makes
with one WebGPU device, and `tools/glsl2wgsl` (naga, as wasm; `just gpu-wasm`) translates the finished
shaders. So a material or a pass is written once, in GLSL. The three rules that make it work (ROWS,
ORDER, PASSES) are at the top of `gl.ts`. `gpu/choice.ts` puts a tab back on WebGL when a start never
reached its first frame or the device was lost.

- **What it is worth** (M-series Mac, 1587 x 1245, detail high, 2026-12-26): the graphics chip takes the
  same time, 19 ms in a wood by a stream on both. The page's own share of a frame falls from about 7 ms
  to 4. The gain to come is what WebGL cannot do: compute, storage buffers, indirect draws, on
  `gl.device`, reading the same textures and buffers.
- **Measuring it.** Hold the game's own loop, or it draws between the frames being timed; never leave the
  chip idle between samples, or it slows its clock; pin Detail, which otherwise changes the resolution;
  and alternate the two. Measurements that did none of this were out by a factor of two, both ways.
- **A canvas is blank once shown.** Copy the frame with `gl.present()` in the same task, or
  `await gl.snapshot()`. `?gpu=blind` draws without a canvas, for a headless browser.
- `gl.errors` lists what the device refused; it should be empty.

## The look pipeline

One object, a `SeasonLook`, is what the trees, grass, strips, terrain, horizon, water and sky read:

```
look = style(weather(siteLook(season)))
```

- `visuals/season.ts`: four seasonal palettes (leaf tint and density, grass ramp and height, ground
  tint, sky and fog). Summer is the default and matches the leaf-on NAIP imagery.
- `visuals/weather.ts`: what is falling (instanced particles positioned entirely in the vertex
  shader, wrapped to a world lattice so you drive through rain rather than carrying it), the wet
  road (roughness and darkening on the materials), and what has settled.
- `visuals/style.ts`: `realistic` (the identity) or `fantasy`, applied last, plus colours a season
  never touches (walls, roofs, water, paint) and how much of the air photo survives.

The sky (`visuals/sky.ts`) is a camera-following dome drawn first without depth: gradient, haze,
sun disc, and a flat deck of cumulus for `CLOUDS 0` and the painted styles. At night `visuals/celestial.ts` turns the real star catalogue
(`pipelines/sky`) and the Milky Way for the observer's place and time.

**Clouds** (`visuals/clouds.ts`) are marched from the weather's state (`src/weather/`), at a quarter of the frame
and built up over frames, then laid over the dome inside the scene, after what is solid. Linear, in the dome's
units, with no tone mapping of their own. Among them, `CloudVeilPass` hides the ground. Their shade reaches every
lit surface through `csmSun`, for one texture unit each: the ground now uses 15 of the 16, so a new sampler there has
to replace one. Mirrors, probes and the environment map see a small panorama of them on the dome. The state, the
simulation, the data sources and what is left: [specs/WEATHER.md](specs/WEATHER.md).

**Air traffic** (`visuals/flights.ts`, state in `src/flights/`): one instanced mesh for each kind near the eye, soft strokes
for the far ones and for contrails, sprites for lamps. `visuals/aircraft.ts` builds every shape from the measures in
`flights/kinds.ts`; `aircraft.html` shows them all. Sources, terms and what is left: [specs/AIR-TRAFFIC.md](specs/AIR-TRAFFIC.md).

## Materials worth knowing

- **Terrain and roads:** the strip's one ground material blends mown turf, rough grass and the air
  photo by edge distance (`world/strip.ts`); pavement uses stochastic hex tiling over a texture
  array (`visuals/hextile.ts`) with real-scale UVs per surface class. `visuals/roadcover.ts` draws
  the rendered pavement into a top-down mask so ground-level materials (grass, coarse terrain,
  trunks) discard fragments under the asphalt; canopies are deliberately not clipped.
- **Daylight relief** (`visuals/shading.ts`): a high sun washes out normal maps, so the mapped
  normal's lighting difference is turned up; the car gets a clearcoat and a cube probe at the car
  (`visuals/carProbe.ts`) so it reflects the trees around it.
- **Retroreflection** (`visuals/retro.ts`): signs and paint light up in the headlight cone at night.
- **Water** (`world/water.ts`): ribbons along the lidar's low line, from bank to bank where the banks are mapped, and flat ponds; the normal is a
  summed Gerstner wave field over world position and time, as big as the wind can raise on a body that wide
  (`waveSize`: ripples on a pool, short waves on a lake), with foam over falls and rapids, one
  mesh per material. `visuals/waterReflect.ts` renders a planar mirror for large bodies. The sheet itself is flat and the
  waves are only its shading. `waveHeight` in `world/waterShader.ts` is the same sum in TypeScript, and `site.waveAt` asks
  it: a hull rides what is drawn. The bands stand in both languages and a test holds them together.
- **Buildings** (`world/buildings.ts`, `world/facades.ts`): OSM footprints extruded to the lidar
  height as merged massing; each building draws one wall and one roof material from its class's
  pool (house, apartments, commercial, tower...) by a hash of the building, so it is stable across
  loads and tiles. A class also says how its walls take the light (metalness, roughness) and
  whether a material's glass mask makes panes.
  A cell not finished yet shows the same walls and roofs, made by the same functions in a worker, out to 3.2 km
  (`world/farworld.ts`, `buildingsites.ts`); past `DRESS_REACH_M` a finished one shows only those too.
- **Rooms behind the windows** (`visuals/windows.ts`): every dressing window pane is tagged with
  its corner uv, a stable id and its metres (`world/dressingdraw.ts`), and the fragment shader
  shoots the view ray through it into a parallax room — floor, ceiling, back wall, curtains — with
  a per-room light that comes on at night (`WINDOW_LIT_SHARE`, `WINDOW_LIGHTS`; `WINDOW_ROOMS 0`
  keeps the panes flat). Glazed classes get a grid of lit cells over their glass mask instead.
  Taken from mrdoob's slop-newyork; see [specs/PLAN-CITY-LOOK.md](specs/PLAN-CITY-LOOK.md).
- **Procedural facades** (`visuals/facadeproc.ts`, `world/buildingstyle.ts`): every massing wall
  carries its metres (`fwall`) and its style (`fstyle`). `styleOf` picks one of eight kinds from the
  tags, height and footprint (masonry, classical, ribbon, curtain wall, grid, retail, shed, parking
  deck) and the shader draws bays, recessed openings with parallax and their own shadow, brick,
  stone or panels, office floors and shops. Houses get siding or brick, corner boards, a foundation
  and shingles. Nothing is a texture, so it holds up at a metre and costs no download.
  `world/massing.ts` builds courtyards, parapets, cornices and roof plant.
- **Joinery** (`joinery` in `visuals/windows.ts`): a house window with its frame, sashes, glazing
  bars and sill is ONE quad; so are front doors, garage doors, shutters and porch lamps. `pane.w`
  says which. `world/dressing.ts` lays houses out on bays shared by every floor, and each house takes
  its paint, porch and shutters from a hash of where it stands.
- **Unmeasured heights** (`world/househeight.ts`): a footprint with `height_src: 'default'` gets a
  height its size and use would have, once, on arrival, so walls, windows and colliders agree.
- **Signs on buildings** (`world/shopsigns.ts`, `SHOP_SIGNS`): names from the POIs and tags, awnings,
  blade signs, and the light a shop throws on the pavement. **Road signs** (`world/roadsigns.ts`,
  `visuals/signface.ts`): faces drawn from the map with real lettering.
- **Cars standing still** (`world/parkedcars.ts`, `PARKED_CARS`): the lofted bodies of `world/carloft.ts`
  at the kerb (`kerbSpots`: downtown mostly full, a subdivision nearly clear, a through road empty) and
  in the bays of a lot, filling from the door outwards. One instanced draw a kind, three levels by the
  group's distance, a dark patch under each. The middle level carries the name physics reads, so a parked
  car is solid. Moving traffic goes round them (`game/traffic/drivers.ts`), and one that is rammed, shot or blown up becomes a car (`game/traffic/loosecars.ts`).
- **The ground underfoot** (`nearGround` in `world/scene.ts`): within ~200 m the air photo only says
  what the ground is; the turf texture says what it looks like.
- **Puddles** (`visuals/puddles.ts`): a procedural field of standing water in every pavement
  material. `PUDDLES` is the dry-day amount, Display ▸ "Puddles all the time" raises it, and so does
  the weather. Mirror-smooth inside a pool, with the water's Fresnel on metalness.
- **Reflections** (`visuals/gloss.ts`, `visuals/ssr.ts`, `visuals/carProbe.ts`, `visuals/probeset.ts`;
  the idea is mrdoob's slop-newyork, MIT). Display ▸ Reflections: `full`, `simple` (the sky alone), or
  `auto`, which is full on Detail high and ultra.
  - *Which pixels.* A flat glossy material opts in with `markGloss(shader, mask)` and writes
    1 + its reflectance into the frame's alpha. No second drawing of the scene, no extra attachment.
    Windows, procedural and photographed facades and the pavement do; curved things do not, because
    the pass takes the normal from the depth.
  - *What they show.* A half-resolution march through the depth finds what is on screen. What is not
    comes from the live cube at the car, looked up from where the surface stands
    (`CAR_PROBE_LOOKUP`: it keeps its depth, and the lookup walks to where ray and street agree, so a new
    cube puts things where the last one did), out to `SSR_PROBE_REACH`. The pass writes the difference from the sky the
    material was lit with, so nothing is counted twice; that sky is taken without
    `environmentIntensity`, which is more light than the sky has.
  - *The cube.* Drawn a face every `CAR_PROBE_EVERY` frames into a spare, and shown when whole.
    `ProbeSet` leaves out what a reflection cannot show: the ground (a coarse sheet stands in), the
    horizon, the grass, the street kit, and parked cars past `CAR_PROBE_NEAR`. 3.8 million triangles a
    face became about one. Car paint samples the same cube with the same lookup.
  - Under the log-depth fallback the pass stands down.
- **Upkeep** (`world/upkeep.ts`, `visuals/upkeep.ts`): one scale, `UPKEEP` 0 (tidy) to 1, 0.35 (lived-in) by default, that
  the ground, the pavement, walls, roofs, glass, metal and cars all read. See [below](#upkeep).
- **Trees and grass:** see [flora.md](flora.md).
- **Splats** (`visuals/splats.ts`): a gaussworks capture placed where it was shot and streamed by
  locality, with a seam that hands over between splat and bake.

What was built close up is let go again by distance (`world/nearreach.ts`): a finished road gives way to its plain ribbon past `ROAD_REACH_M`, signs, lamps and other street furniture have a reach each (`SIGN_REACH_M`, `LAMP_REACH_M`, `FURNITURE_REACH_M`), and more than `BUILD_LOW_M` over the ground the pump builds less near detail the higher the eye is. Without it a flight left everything it passed in the picture and halved the frame rate.

## The camera and the air

- **Tone mapping** (`TONEMAP`, `EXPOSURE`): the film curve by default (`visuals/filmcurve.ts`: AgX
  with contrast and saturation put back: `CONTRAST`, `SATURATION`, `SKY_BLUE`). The end of the composer's
  chain applies it when the chain is on.
- **White balance** (`WHITE_BALANCE`, `setBalance`): the colour of the light on open ground (sun and sky from the
  air's own model) is mostly taken out, as a camera does, or every grey road is brown in winter. A low sun keeps
  three quarters of its gold; at night there is none.
- **Local tone** (`visuals/localtone.ts`, `LOCAL_LIGHT`, `LOCAL_DETAIL`): what a phone does to a photo. Bright
  and dark neighbourhoods are brought together, and what is inside each gets more contrast. A guided filter on a map
  256 texels wide finds the neighbourhoods, so roofs wear no halo; the last pass reads it before the curve. It
  needs the chain: without one (lowest detail) the curve alone is left. Judged against phone photos of the real
  junction of MD 450 and MD 3.
- **Bloom** (`BLOOM`, `BLOOM_RADIUS`, `BLOOM_THRESHOLD`) is an `UnrealBloomPass` in the chain.
- **The air** (`visuals/atmosphere.ts`): single and multiple scattering computed per sun elevation
  gives the sky table, the sun's colour and the sky's irradiance together, so they cannot disagree.
  `daylight()` in main.ts scales the sum to the renderer's units: sunlit white is a radiance of ~1.
- **From high up** (`visuals/altitude.ts`): the dome shows the same air's sky from the eye's own height, worked out at a
  few heights and mixed between. It goes to indigo and black, the day stays along a horizon that sinks (`dipAt`, row 0 of
  the table), and stars, Milky Way and moon show by day from about 50,000 ft (`starsByDay`). The light on the ground stays
  the ground's. Near its layer cirrus is marched as hanging threads (`iceAt` in `clouds.ts`), and altocumulus
  as lumps (`midAt`); from afar each is one sheet. A sheet looked up at one point must never be drawn from inside: every
  cloud of it becomes a pillar.
- **No bands** (`localtone.ts`): the last pass adds one step of noise before the picture is cut to 8 bits.
- **Aerial perspective** (`visuals/aerialfog.ts`, `AERIAL_FOG`, `FOG_HEIGHT_M`): three's fog
  chunks are replaced globally at start-up, with their uniforms added to every `ShaderLib` entry
  as typed arrays (cloned by reference). The far field fades into the sky dome's gradient in the
  view direction through a haze layer measured from the ground under the eye. A
  `ShaderMaterial` that includes the fog chunks keeps three's fog (its uniforms read as zero).
- **The post chain** (`buildPostAA` in main.ts): RenderPass → bounced light → SSR → bloom → post AA →
  OutputPass, built whenever any of them is on; multisampled when the context has MSAA.

## Light

Four pieces, each installed by editing `THREE.ShaderChunk` once, before the first program is built,
with uniforms shared by reference through every `ShaderLib` entry. Every lit material gets them
without knowing; there is nothing to add per material.

- **Sun shadows in four cascades** (`visuals/csm.ts`): one light, one atlas, centimetre texels at the
  kerb and shade on the far tree line. The outer cascades are cached and redrawn in turn. Everything
  catches the sun's shade; what casts it is the list in `armShadows` (main.ts), or a mesh's own
  `userData.casts`.
- **Bounced light and ambient occlusion** (`visuals/ssgi.ts`): a half-resolution screen-space trace
  with a visibility bitmask, read back by the materials one frame late, so occlusion takes only the
  sky's light and the bounce goes through the surface's own colour. A NaN in one pixel would spread
  through the history: the guards there are load-bearing.
- **The lamp grid** (`visuals/lightgrid.ts`): lamps live in a texture, binned on the ground; a pixel
  runs only the few that reach it. Up to 1,056 lamps, 12 to a 6 m cell. Add lamps with
  `lightGrid.setGroup(key, lamps)` (they stand still) or `begin/add/end` (they move). Do not add a
  `PointLight`: three charges every pixel for it and recompiles the world.
  A full cell keeps the lamps that light it most, not the ones nearest the eye, or lamps take turns as you move.
- **Lamps that hold still** (`visuals/steadylamp.ts`): a small bright shape thinner than a pixel comes and goes as the
  eye moves, and bloom makes a pulsing halo of it. `steadyLamp(geometry)` and `steady(shader)` (or `steadyBulb(material)`)
  keep it two pixels wide and dim it by what it gained. Use them for anything small that is brighter than white.
- **Shaders that light themselves** (grass, cards, paint, signs) include `SCENE_LIGHT_PARS`
  (`visuals/scenelight.ts`) and get the same sun, sky, shadows and lamps in the same units.

Vertex colours are linear reflectances. A palette picked on a screen goes through `reflectance()`
(`world/massing.ts`) first, or everything washes out.

## Detail and the tuning panel

**Display ▸ Detail** (`game/session/detail.ts`) is one setting, Low to Ultra, that writes a set of
knobs: model LODs for traffic, the car and props, sun shadows, the hero's lights, reflections, the
near-tree radius, grass and render resolution. It resets the panel's overrides of those knobs.

**Auto is the default** (`game/session/governor.ts`): the level starts from what the browser says of
the machine (a phone starts at Low, a tablet at Medium, a big GPU at Ultra), then the governor trades
render resolution for frame rate a step at a time and asks for a lower level only when resolution
has run out. `window.piedmont.detail` shows and sets it from the console.

Every live knob is an `export let` in `apps/game/src/tuning.ts`, grouped into the F6 panel's tabs.
Values persist per browser; **Copy JSON** in the panel gives the numbers back so the defaults in
`tuning.ts` can be edited. A world can override knobs in `sites/<slug>/tuning.json` (only
differences from the code defaults are stored); a level can apply a named preset.

## Traps

- **A custom `ShaderMaterial` must include three's log-depth chunks** (`common`,
  `logdepthbuf_pars_*`, `logdepthbuf_*`), or it silently fails every depth test on the fallback
  path. Fog on a `ShaderMaterial` is fixed at compile time: `scene.fog` must exist before the
  material is built.
- **A backtick inside a GLSL template literal's comment closes the template** and the dev server
  answers 500.
- **`flat`, `smooth`, `centroid`, `sample` are reserved in GLSL ES 3.0**: a `vec3 flat = …` in an
  injected chunk fails to compile, and only on the first frame that draws it — `boot-check` passes.
  `node scripts/look-check.mjs` draws the world by day and by night and prints the shader errors.
- **`onBeforeCompile` on an `InstancedMesh` must use `instanceMatrix`**, and a material's first use
  compiles a program; warm materials with `renderer.compileAsync` before they are needed, or pool
  them, or a burst of effects costs ~30 ms per new program mid-run.
- **Never ask GL a question on a frame.** `getParameter`, `readPixels` and a program's info log wait for
  the GPU to finish what it was sent. One `getParameter(COLOR_CLEAR_VALUE)` cost 60 ms five times a second.
- **`addUpdateRange` makes an upload partial.** Never clear ranges yourself, and never mix a full
  rewrite with a ranged write in the same frame.
- **Restore viewport and scissor** after rendering a sub-viewport, or the main view draws into a
  corner. `setViewport`/`setScissor` take CSS pixels and measure Y from the bottom.
- **Toggling a layer for measurement:** `updateNear` re-shows layers from `userData.layerOn` every
  frame; flip that flag, not `visible`.

## Further reading

- [performance.md](performance.md): the measurements behind the depth change and the Detail
  levels.
- [specs/STYLES-AND-GAMES.md](specs/STYLES-AND-GAMES.md),
  [specs/SPIKE-water-gerstner.md](specs/SPIKE-water-gerstner.md),
  [specs/PLAN-GRADE-SEPARATION-RENDER.md](specs/PLAN-GRADE-SEPARATION-RENDER.md),
  [specs/PLAN-SPLAT-ROUTES.md](specs/PLAN-SPLAT-ROUTES.md).

## Upkeep

How well a place is kept is three things, each in one spot.

- **The variant** is a table of amounts, one an effect, 0 to 1: `UPKEEP` in `world/upkeep.ts` has Idyllic (0),
  Lived-in (0.35), Worn (0.65) and Neglected (1). A number between two is a mix of them, and a world, a level or a
  program may bring a table of its own, `{ label, like: 'worn', amounts: { litter: 0 } }`.
- **The place** is 0 to 1 for each spot, 0.5 the average: `placeOf` (land use, the nearest road's class and how far
  off it is), the lot (`UpkeepField`: a number out of a hat for each building, leaned on by its age, use and size) and
  slow noise. It is the alpha of the `FloorMap` (3 m a texel, 768 m round the eye), so it costs no texture. Standard
  materials read it once a vertex (`vUpkeep`); the ground reads it with the rest of that map.
- **The effects** put the two together with `localAmount`, `upAmt` in GLSL. An amount of 0 is off everywhere, and
  every branch is skipped on a uniform, so Idyllic is the picture and nearly the cost it was.

A material joins with `upkeep(material, kind)`: `own` (its shader does the work: pavement, walks, walls, joinery),
`thing` (film, streaks, bleaching, rust), `stone` (the same without rust) or `car` (dust, and road film from the
sills up; `aRise` on the geometry says how far up a vertex is). It is laid on in three's own chunks before the
settled layer, so snow falls on the dirt and the wet darkens it. `installUpkeepChunks` therefore comes after
`installSettledChunks`.

| where | what |
| --- | --- |
| `flora/turf.ts`, `flora/undergrowth.ts` | thin and bare lawn, mowing, clover, crabgrass, dandelions (`bloomOn` the day), the dirt edge |
| `visuals/pavement.ts`, `visuals/flags.ts` | grit and leaves at the kerb, oil where cars stand, tyre marks, mildew, what grows in joints |
| `visuals/facadeproc.ts`, `visuals/windows.ts` | streaks, algae on the north side, splash, chalked and peeling paint, roof streaks and moss, dirty glass |
| `world/strays.ts` | weeds standing along walls, fences, guard rails, poles and lots: more plants for the undergrowth's own instancing |
| `world/litter.ts` | cups, cans, bottles, bags, paper, food boxes and cardboard within 56 m, and sacks and tyres where a place is badly kept: a draw call a kind, at most 420 of each. They gather in gutters, against walls and at the edges of car parks |

`UPKEEP_WEEDS` and `UPKEEP_LITTER` are the detail level's share of the last two. The knob is the live value, as
`WEATHER` is; `UpkeepAsk` holds a table somebody brought for as long as the knob stands where it put it.

## The low sun, and water in the street

After slop-newyork (mrdoob, MIT; see CREDITS.md). All of it hangs on the sun's height (`lowSun` in main.ts): nothing
is fixed to an hour, and there is none of it with the sun high, at night or under cloud.

- `visuals/filmcurve.ts`: the grade, cool shade against warm light (`LOW_SUN_GRADE`).
- `visuals/aerialfog.ts`: the air between here and the end of the street, lit toward the sun (`LOW_SUN_AIR`).
- A world opens at an hour of its own with `look.time` in its `tuning.json`, a level with `defaults.time`: `"17:40"`, or
  by the sun, `"sunset-45m"`, which is the same light in June and in December.
- `visuals/puddles.ts` and `visuals/ssr.ts`: standing water after rain, or always with Display > Puddles all the time
  (`PUDDLES_ALWAYS`). What a ray finds takes the place of the sky in the pool. The mask's depth is metres AHEAD, positive,
  and the scene's background must not be drawn into it: either mistake loses every reflection and nothing says so.

## Streams

A lake has its own mirror plane or capture; a stream runs downhill for miles and has neither, so it takes its
reflection from the screen-space pass (`visuals/ssr.ts`). The frame's alpha says so: glass and puddles write
`1 + reflectance` and get the *difference* from the sky they were lit with; a stream writes `1 - 64 x reflectance`, which a leaf's soft edge (0 to 1) cannot be mistaken for
(`visuals/streamMirror.ts`, a second draw of the same ribbons that touches alpha only), draws itself with no sky,
and gets the whole reflection. Drawn by any other camera, or with the pass off, it keeps its own sky.
`world/channels.ts` knows where all water is, and nothing is planted in it (flora.md).

The planar mirror (`visuals/waterReflect.ts`) has one plane a frame. It is that of the water under the eye, or the first
ahead of it in the way it looks (`waterAhead`); then the nearest pond in reach; then the sea. Water at another height
than the plane does not sample it (`uReflectLevel`): the picture would be of somewhere else. The levels `high` and
`ultra` draw it; at `medium` and `low` water shows the sky only.
