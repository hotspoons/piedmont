# Credits and third-party licences

This project is released under the [Apache License 2.0](LICENSE), Copyright 2026
Rich Siomporas. What follows is everything in the repository that someone else
made, what it is licensed under, and where it came from. The short version: the
third-party code is MIT, Zlib and Apache-2.0; the art and models are CC0; the
fonts are OFL or Apache-2.0. Nothing here is copyleft and nothing conflicts with
the Apache-2.0 release.

Machine-readable copies of the licence texts ship alongside the files they cover
and are served by the deployed site:

- `apps/game/public/fonts/LICENSES.txt` — the full text of every font licence
- `apps/game/public/sounds/CREDITS.md` — the provenance of every sound clip

The shared engine packages (`@apex/engine`, `@apex/enginesim`, `@apex/stunt-pieces`) come from
[siomporas-arcade](https://github.com/hotspoons/siomporas-arcade) under the same Apache-2.0 licence
and carry their own credits there.

## Software dependencies

A short list of third-party code reaches the browser. Everything else is build
tooling that never leaves this machine.

| Shipped to the browser | Licence | |
|---|---|---|
| [three.js](https://threejs.org) | MIT | the renderer, and most of the engine's maths |
| [postprocessing](https://github.com/pmndrs/postprocessing) | Zlib | bloom, SMAA and the effect composer behind the modern style |
| [ez-tree](https://github.com/dgreenheck/ez-tree) | MIT | the method behind the game's plants: `apps/game/src/flora/treegen.ts` is a fork (licence text beside it in `LICENSE-ez-tree`) |
| [slop-newyork](https://github.com/mrdoob/slop-newyork) by mrdoob | MIT, © 2026 Mr.doob | the way traffic thinks (`apps/game/src/game/traffic/drivers.ts` and `network.ts`, adapted; licence text beside them in `LICENSE-slop-newyork`), and the ideas behind the building windows, puddles, reflections and aerial haze in `apps/game/src/visuals/` |
| [Heroicons](https://heroicons.com) | MIT | the game's interface icons. The package itself is dev-only; `scripts/heroicons.mjs` inlines the path data of the icons used into `apps/game/src/ui/icons.ts`, so what ships is that generated file, not the 1,300-icon package |
| [Game-icons.net](https://game-icons.net) by Lorc, Delapouite and contributors | CC BY 3.0 | the solid pictures of the game: menu sections, ways of getting about, spells, weapons and marks on the map. `scripts/gameicons.mjs` inlines the path data of the 88 used into `apps/game/src/ui/gameicons.ts`, unchanged; the game's own credits list names them |
| [Engine Simulator](https://github.com/ange-yaghi/engine-sim) — with [piranha](https://github.com/ange-yaghi/piranha) and [simple-2d-constraint-solver](https://github.com/ange-yaghi/simple-2d-constraint-solver) | MIT | the engine you hear in the game. Compiled to WebAssembly and shipped as `vendor/arcade/packages/enginesim/wasm/enginesim.wasm` — see below |

| Build-time only | Licence | Reached via |
|---|---|---|
| [Vite](https://vite.dev), [Vitest](https://vitest.dev), [TypeScript](https://www.typescriptlang.org), [Playwright](https://playwright.dev), [ws](https://github.com/websockets/ws) | MIT / Apache-2.0 | direct dev dependencies |
| [oxlint](https://oxc.rs) | MIT | direct dev dependency |
| [Emscripten](https://emscripten.org), [CMake](https://cmake.org), [Flex](https://github.com/westes/flex), [GNU Bison](https://www.gnu.org/software/bison/) | MIT / BSD-3-Clause / GPL-2.0-or-later | only to rebuild the arcade's `vendor/arcade/packages/enginesim/wasm`, which is committed there. Bison is GPL but its **output** carries the [Bison exception](https://www.gnu.org/software/bison/manual/html_node/Conditions.html), so the generated Piranha parser does not become GPL |
| [lightningcss](https://lightningcss.dev) | MPL-2.0 | Vite's CSS minifier |
| [sharp](https://sharp.pixelplumbing.com) and its libvips binaries | Apache-2.0 / LGPL-3.0-or-later | direct dev dependency (the asset pipelines' image arithmetic) |

Two of those carry weak copyleft and neither is a problem. **lightningcss**
(MPL-2.0) is file-level copyleft on its own source; we neither modify nor
redistribute it, and minified CSS is output, not a derivative work.
**libvips** (LGPL-3.0-or-later) arrives as a prebuilt native binary inside a
dev-only dependency used by the asset pipelines and the asset service — it is never linked
into the game, and never present in a deployed bundle.

The built game contains our own code, three.js, postprocessing, a fork of ez-tree's generator,
the inlined Heroicons and Game-icons.net path data, and the engine simulator's WebAssembly module.

### The engine simulator

The game's engine sound is a real combustion simulation rather than a sample
set: [Engine Simulator](https://github.com/ange-yaghi/engine-sim) by
**AngeTheGreat (Ange Yaghi), MIT, Copyright 2022**, compiled to WebAssembly and
driven from an audio worklet. `vendor/arcade/packages/enginesim/README.md` explains how and
why; what matters here is what is in the shipped binary.

`enginesim.wasm` is a single 1.28 MB artifact and everything inside it is MIT,
Copyright 2022 Ange Yaghi:

| Inside the wasm | What it is |
|---|---|
| `engine-sim` core | the simulation and the synthesiser |
| `simple-2d-constraint-solver` | the rigid-body solver underneath it |
| `piranha` | the scripting language the engine definitions are written in |
| `assets/engines/**.mr` | the twenty engine definitions in the picker |
| `assets/es/**` | the Piranha standard library and the impulse-response library (the `.wav` files the exhaust is convolved against) |

Two notes for anyone auditing this. First, we build against
[Open Engine Simulator](https://github.com/zabayone/open-engine-sim), the
community fork, because the original's browser support was never published as
source; the fork is MIT, preserves upstream's copyright notice, and is pinned by
commit in `vendor/arcade/packages/enginesim/scripts/build-wasm.mjs`. Second, `piranha` had no
`LICENSE` file at the commit the fork pins — it was added to that repository
later. The file now present on its default branch is MIT, Copyright 2022 Ange
Yaghi, and GitHub reports the repository as MIT; the same author released the
rest of the project under the same terms at the same time.

Our own code in `vendor/arcade/packages/enginesim` — the C API in `native/`, the worklet, the
gearbox, the bench — is Apache-2.0 like the rest of this repository. We do not
modify upstream's sources: the build fetches them and links against them.

### The shader translator

Under WebGPU the game's GLSL is turned into WGSL in the browser by `public/gpu/glsl2wgsl.wasm`
(`tools/glsl2wgsl`, our own code), which has compiled into it:

| Inside the wasm | Licence |
|---|---|
| [naga](https://github.com/gfx-rs/wgpu), the wgpu project's shader translator | MIT or Apache-2.0 |
| [pp-rs](https://github.com/Kangz/glslpp-rs), the GLSL preprocessor naga uses | BSD-3-Clause; its text ships beside the binary |

### Water

The game's water shader is our own code, but three of its ideas are ported from
[tuxalin/water-shader](https://github.com/tuxalin/water-shader), **MIT,
Copyright (c) 2017 tuxalin**:

- the summed **Gerstner wave** normal (from GPU Gems 1 ch. 1, the same source
  tuxalin cites), which replaces the earlier scrolling value noise with waves
  that travel along a wind — or, for a stream, along the channel itself;
- **wavelength-dependent colour extinction** through the water column, so depth
  darkens and blues the surface per channel instead of flattening it to one
  albedo;
- **shore foam** placed by water depth behind an animated noisy edge.

No file, texture or shader source from that repository is used verbatim. The
waves are evaluated analytically in `apps/game/src/world/waterShader.ts`,
driven by a per-vertex `(depth, flow direction)` attribute road-band bakes at
build time in `water.ts`, so a stream's ripples travel along its channel. The
MIT notice travels in that file's header and in [NOTICE](NOTICE).

## Models and textures

The game draws its terrain, roads and buildings from public data (credited in the viewer's
attribution panel, `apps/game/src/attribution.ts`: OpenStreetMap under ODbL, Macrostrat CC BY 4.0,
USGS 3DEP, USDA NAIP, LANDFIRE, the Yale Bright Star Catalogue and the Milky Way isophotes from
d3-celestial, BSD 3-clause). Its props, vehicles and materials are generated by the asset pipelines
in `pipelines/` and stored by the asset service, not committed.

## The ground past a map's edge

What is seen beyond a map, out to the horizon (`bake/piedmont_bake/outer.py`), is made from USGS 3DEP elevation and USDA NAIP
photographs, both in the public domain, and from:

- **ESA WorldCover 2021** and its Sentinel-2 composite, CC BY 4.0: © ESA WorldCover project 2021 / Contains modified Copernicus
  Sentinel data (2021) processed by ESA WorldCover consortium. The colours are changed to match the map's own.
- **Copernicus DEM GLO-90 and GLO-30**, only where 3DEP has nothing: © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH
  2014-2018, provided under COPERNICUS by the European Union and ESA; all rights reserved.

The game's map credits name those a map used.

## Which ground a stream runs on

Where a map does not know it, the game goes by the province (`rust/crates/engine/data/provinces.txt`, docs/dev/regions.md):
U.S. Geological Survey, Physiographic divisions of the conterminous U.S. (Fenneman and Johnson 1946), doi 10.5066/P9B1S3K8;
the record states no licence; access constraints: None; used as a US government work.

## The night sky over a map

How much city light and haze lie over a place (`bake/piedmont_bake/nightsky.py`) is measured from
NASA's Black Marble night radiance (VIIRS), through NASA's Global Imagery Browse Services (GIBS), part
of its Earth Science Data and Information System, and from the aerosol climatology of the NASA Langley
Research Center POWER Project. The fall-off with distance follows Duriscoe et al. 2018 (JQSRT 214, 133-145).

## Real weather

When a player or a world chooses real weather, the browser asks two services for it: the US National Weather Service
([api.weather.gov](https://www.weather.gov/disclaimer), public domain) for the forecast, and the
[Iowa Environmental Mesonet](https://mesonet.agron.iastate.edu/) of Iowa State University for airport reports and the NEXRAD
radar composite, past and present. Neither endorses this project.

## Brand logos

A map baked with a [Logo.dev](https://logo.dev) key shows known chains' own logos on their shops
(`bake/piedmont_bake/logos.py`). **Logos provided by Logo.dev**, through its REST API; which site is
a brand's comes from OpenStreetMap and [Wikidata](https://www.wikidata.org) (CC0). The logos are the
trademarks of their owners, who do not endorse this project, and Logo.dev grants no licence to them:
they are shown only to say whose shop it is. None is in this repository; they are baked into a map's
data. Logo.dev requires a visible link from a commercial project on its free plan; the game's credits
panel shows one on any map that has logos.

## Sounds

The game's effects — `apps/game/public/sounds/` — are of two kinds. Most were made
from written descriptions (`pipelines/sounds/slots.json`) with
[MOSS-SoundEffect](https://huggingface.co/OpenMOSS-Team/MOSS-SoundEffect) by OpenMOSS,
version 1. Its code and weights are under the Apache License 2.0, which covers the model and puts
no terms on what is made with it. They were chosen with the help of
[CLAP](https://huggingface.co/laion/clap-htsat-unfused) by LAION, Apache 2.0. Neither model is shipped.
The crashes, guns, explosions and missile launch are among the model's clips.

The tires on dry road are cut from Rich Siomporas's own recordings, which he is glad to share.
The per-file provenance is generated into `apps/game/public/sounds/CREDITS.md`. The clips under
`old/` there are the model's tires that these recordings replaced; the game does not play them.
The bank used to ship CC0 cuts of the crashes, guns, explosions and missile launch; those sources
are listed so the earlier bank can still be accounted for, and the game no longer plays them.

| source | author | licence |
| --- | --- | --- |
| [Impact Sounds](https://kenney.nl/assets/impact-sounds), [Sci-fi Sounds](https://kenney.nl/assets/sci-fi-sounds) | Kenney | CC0 1.0 |
| [tire squeal #0500](https://bigsoundbank.com/tire-squeal-s0500.html), screeching tires #2368–2371, explosions #1023/#1806–1808, shots #0397/#0437/#0438/#0532 | Joseph Sardin, BigSoundBank | CC0 1.0 (marked per file) |
| [Gunshot sounds](https://opengameart.org/content/gunshot-sounds) | Tabasco | CC0 1.0 |
| [Impacts and guns SFX](https://opengameart.org/content/impactsgunsfx) | Eldritch Grim | CC0 1.0 |

## Fonts

The game bundles latin `woff2` subsets pulled from Google Fonts (the arcade's
`scripts/fetch-fonts.mjs` fetched them). Nothing is hotlinked; no request leaves the browser
for a font, or for anything else.

| Font | Licence | By | In |
|---|---|---|---|
| [IBM Plex Sans](https://fonts.google.com/specimen/IBM+Plex+Sans) | OFL 1.1 | IBM / Mike Abbink, Bold Monday | the game's interface |
| [IBM Plex Mono](https://fonts.google.com/specimen/IBM+Plex+Mono) | OFL 1.1 | IBM / Mike Abbink, Bold Monday | the game's interface |
| [Phosphor Icons](https://github.com/phosphor-icons/core) | MIT | Phosphor Icons | the icons of the Rust game's menu |

The OFL's one real condition is that the licence text travel with the font, and
it does — `LICENSES.txt` sits in the same directory as the `woff2` files and is
served with them. No font is sold by itself or renamed.

## Made here

- **All game code**: the game, its editors, the bake, the services and the pipelines.
- **The engine sound** is synthesised (engine-sim, above); the effects are the model's clips and
  the owner's tire recordings — see **Sounds**.
- **Every road surface, sky and terrain texture the game draws** is procedural or derived from the
  public data above, written as shaders and bake steps.
