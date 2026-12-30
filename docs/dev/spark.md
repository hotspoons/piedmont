# Spark media in the engine: study and plan

For titles, level intros, wipes, HUD pieces and screens in the world. [Spark](https://github.com/hotspoons/spark)
is a small format for timed media: pictures, video, sound, text and a little 3D on one timeline.
This page says what the format is, what the Rust engine needs to play it, what the video formats
cost in licences, and in what order to build it. Nothing here has landed. A small proof is in
`rust/crates/spark`; no other crate depends on it, and its drawing is behind a feature that is off.

Read from Spark's source at commit `3658617` (14 December 2026, package 0.6.0, MIT). "Checked"
below means it was run; everything else was read, or is marked as an inference.

## In short

- The format suits a native player. It is one JSON file, its timeline is a pure function of time,
  and nothing in it is a program.
- No CSS engine is needed. Text styles are set once and do not change over time; everything that
  moves is plain numbers and colours. A small evaluator for a closed list of properties covers it.
- Video is the hard part: the engine has no video decoder. Use the system's and the browser's
  decoders, with AV1 as the format that also has a compiled-in decoder.
- First stage: titles, wipes and intros made of text, still pictures and sound. No video, no 3D.

## 1. The format

| Part | What it is | Where it is written down |
|---|---|---|
| Manifest | JSON, `"spark": 1`: `title`, `size` (960x540), `duration`, `loop`, `background`, `controls`, `assets`, `layers`, `timeline` | `skills/spark-media/reference/manifest.md` |
| Containers | `.spark.json`; a zip of `spark.json` and its media; base64 in an HTML attribute; `#spark=` and `#sparkz=` links | same page |
| Layers | `asset` (image, gif, video, audio), `text`, `scene`; the list's order is back to front | same page |
| Moving properties | `x y w h opacity scale rotate visible text volume fade alpha`; camera and nodes in a scene | same page |
| Events | `set tween show hide play stop cue`, seven eases | same page; `src/timeline.js` |
| Scene | boxes, planes, spheres and GLB models; one light; no PBR, skins or normal maps | page, and `src/scene.js` for the arithmetic |
| `space: "world"` | a flat layer pinned to a plane in the spark's own scene | page, and `src/world.js` |
| Scripts | none; `cue` events are how the host is told | |
| Licence | MIT; the editor also contains Lit (BSD-3), Mediabunny (MPL-2.0), widgets (Apache-2.0), Heroicons (MIT) and the Jost font (OFL) | |

The state at time T is a fold over the events up to T, so a seek is exact and nothing has to be
played to get there. Colours blend as plain sRGB numbers.

**Only in the player's code, not in the reference:** the default text look (centred, `800 56px`,
white, soft shadow), where lines break, how media is kept in time (moved when more than 0.3 s
out), the GIF clock, the light's formula, and that see-through scene nodes are not sorted.

**What does not agree with itself:** the reference is headed "runtime v0.5", the README's limits
"v0.1", the package 0.6.0. There is no JSON Schema; `scripts/lib/validate.mjs` is the nearest
thing, and does not look at `style`. `background` accepts any CSS background in the player and
only a colour in Spark's own video export. `.spark` is the *editor's project*, not the file to play.

## 2. What a native player needs

| Piece | The engine has | Missing |
|---|---|---|
| Timeline | | written in the proof |
| Text | `ab_glyph`, IBM Plex Sans in two weights, one glyph sheet (`view/src/letters.rs`) | text that scales and turns, letter spacing, wrapping: in the proof. Shaping, right-to-left and other fonts: not |
| Flat layers | `Rect`s with rounded corners (`render/src/shaders/rect.wgsl`) | rotation, pictures on a quad |
| Colour | the canvas is sRGB and blends in linear light | browsers blend in sRGB numbers, so a spark draws to a texture of its own (`Rgba8Unorm`), then that goes on the screen or on a prop |
| Pictures | png, jpeg, webp | gif (`gif` crate, MIT/Apache); svg and avif: turn into png or webp on import |
| Bundles | | a zip reader (`zip` crate, MIT), or unpacked files as now |
| 3D scene | GLB reader (`crates/model`), the renderer | a small pass with Spark's simple light |
| Sound | the mixer, clips held in memory, 48 kHz; Ogg Vorbis natively, the browser's decoders on the web | mp3 natively; a streaming source; the mixer's clock given back to the game, for video in step with sound |
| Loading | `Work`/`Files`/`breath()` (`engine/src/files.rs`): work in short steps, threads natively | spark loading and painting as such work |
| Scripts | `ask` with JSON (`crates/script`) | `api.spark` |
| Video | | everything, see 3 |

### Which CSS it really uses

`style` is an open object handed to a DOM element, so in principle all of CSS. In practice:

- The editor writes ten properties: `fontSize fontWeight fontFamily color justifyContent
  textAlign background borderRadius padding textShadow`.
- The samples add `font`, `letterSpacing`, `border`, `boxShadow`, `filter: blur()`,
  `imageRendering: pixelated`.
- Spark's own video export (`src/render.js`) already paints without a DOM, from about this list.
  So the closed list exists; it only has no name.

| Way | For | Against |
|---|---|---|
| **A small evaluator (recommended)** | about 210 lines in the proof, no new crates, same result on desktop and web, names each property it does not know | hand-written styles outside the list do not show |
| `parley` 0.14 (MIT/Apache) or `cosmic-text` 0.19 (MIT/Apache) | proper shaping, fallback fonts, bidirectional text; a good second step *under* the evaluator | size; web build not tried |
| `lightningcss`, `cssparser`, `stylo` (all MPL-2.0), `blitz-dom` 0.3 beta (MIT/Apache) | real CSS parsing, or a whole layout engine | large for sixteen properties that never cascade |
| A webview (`wry`) | everything a browser does, codecs too | desktop only, a window rather than a texture, so no use on a prop or on the web |

## 3. Video, sound and licences

This is a reading of public pages, not legal advice. No terms were accepted to write it.

What Spark accepts: mp4, webm, mov, ogv; mp3, wav, ogg, m4a, flac, opus. Its editor exports H.264,
HEVC, AV1 or VP9 with AAC or Opus.

| Format | Position | Plan |
|---|---|---|
| H.264 | [Via LA](https://www.via-la.com/licensing-programs/avc-h-264/): a shipped decoder product owes per unit; the first 100,000 a year are free, then $0.20, then $0.10 above 5 million. When the last US patent ends is disputed: [November 2027 or 2030](https://meta.wikimedia.org/wiki/Have_the_patents_for_H.264_MPEG-4_AVC_expired_yet%3F) | system and browser decoders |
| AAC | [Via LA](https://www.via-la.com/licensing-programs/aac/): from the first unit, $0.98 falling to $0.10; **no free tier found** | never compile in; system and browser only |
| HEVC | [Access Advance](https://accessadvance.com/licensing-programs/hevc-advance/) and others; software sold on its own owes its own royalty | not supported; convert on import |
| AV1, VP9 | offered free by their makers ([royalty-free from the alliance behind AV1](https://aomedia.org/license/patent-license/)), but [Sisvel](https://www.sisvel.com/insights/vp9-av1-q-and-a/) runs a pool for others' patents on devices. Whether a program with its own decoder counts: not settled by anything found | AV1 is the free route |
| MP3 | the licensing programme [ended in 2017](https://www.iis.fraunhofer.de/en/ff/amm/consumer-electronics/mp3.html) | free |
| Opus, Vorbis, FLAC, WAV | offered free by their makers | free |

**What public binaries would mean.** The licence duty falls on whoever ships the decoder, and
being open source does not remove it. Shipping a compiled-in H.264 decoder makes that party the
maker of a decoder product: probably no fee under 100,000 copies a year, but the free tier belongs
to a licence somebody has to sign. Cisco's OpenH264 is not a way round it when built from source;
its [binary](http://www.openh264.org/BINARY_LICENSE.txt) is covered only if each player's machine
downloads it from Cisco separately, with a notice and a switch to turn it off. Calling the
operating system's decoder should leave the duty with the system's maker. That is the usual
understanding and an inference: **no source was found that says so plainly.** Anyone selling the
game in numbers should ask a lawyer about that sentence first.

### Decoders

| Where | H.264 | AV1 |
|---|---|---|
| macOS | VideoToolbox (`objc2-video-toolbox`) | VideoToolbox where the chip has it (M3 on, by third-party accounts), else compiled in |
| Windows | Media Foundation (`windows`) | an add-on that may be absent, else compiled in |
| Web | WebCodecs, or a `<video>` element | the same; older Safari only on some chips |
| Linux | none planned | compiled in |

For the compiled-in one: `dav1d` (C, BSD-2) through its bindings, or `rav1d` 1.1 (Rust, BSD-2).
`rav1d-safe` is AGPL or paid, so out. No usable VP9 decoder in pure Rust was found, so VP9 only
where the system or browser has it. None of these was built or measured here.

### The switch

A cargo feature `patented-formats`, on by default as asked:

- **on**: the program may call the system's or browser's H.264 and AAC decoders;
- **off**: that code is not compiled; AV1, Opus, Vorbis, MP3, pictures and text remain.

Even when on, nothing patented is *inside* the binary, so the default is a modest risk. If a
compiled-in H.264 decoder is ever wanted, it should be a second feature, off by default. The web
build is the same engine, but there the browser decodes either way. A spark can name two sources
only if the format allows it (see 7); until then the back end makes an AV1 copy on import.

## 4. In the game

One player, one texture, four places to show it:

1. **Full screen**: intros, titles, cutscenes. Skippable; the game waits or runs, as the level says.
2. **Wipes**: a spark with a clear background over the game. The level loads behind it. Two cue
   names make it work with no format change: at `covered` the engine swaps the world, at `hold` it
   stops the spark's clock until the new world is ready.
3. **HUD**: a spark anchored to a corner, with its texts set by the game (`score`, `name`).
4. **In the world**: the texture on a prop's material (screen, sign, billboard). Later, a spark's
   `scene` as real objects in the world, lit by our renderer. It would not look the same as in the
   editor, because the engine's light is not Spark's.

From a level's data, or a program:

    "intro": { "spark": "harbor-intro", "skip": true }

    const s = api.spark.play('harbor-intro', { on: 'screen', texts: { place: 'Harbor' } })
    s.on('cue', (name) => { if (name === 'go') api.race.start() })
    s.stop()

These names are proposals. A level's `scenario` is not played by the Rust engine yet, so the
script call comes first.

**In the map**, a spark prop is a placement naming a spark, loaded and dropped with its tile like
other props. Not near, or not seen: no texture, no decoder, clock only (the state is a function of
time, so it is right again when it comes back). One decoder at a time for props, more by setting.

**Budget**: under 2 ms a frame, processor or card, at 1080p.

- Text and pictures are painted once and then drawn as quads; the draw is cheap (proof, below).
- Painting is *not* cheap: 25 ms for the demo's title. It has to happen ahead, in `Work` steps or
  on a thread. All texts are in the timeline, so all can be known ahead, except those a program sets.
- A 1080p stage texture is 8.3 MB. Props use 512 or 1024 dots.
- Video at 1080p is 3.1 MB a frame to upload if the decoder's picture cannot be shared with wgpu.
  This is the budget's main risk and is unmeasured. Props get 720p at most.
- No spark playing: no texture, no pipeline, no work.

## 5. The editor

Spark's editor is one HTML file of 1.4 MB (Lit; no server). Its work is in IndexedDB, through one
module, `editor/src/db.js`: `get put del keys` over four stores. The page exposes
`window.sparkEditor` (`store`, `actions`) and a `spark:rendered` event. It has no message API.
So it was built to be moved to a back end, but the seam is not open from outside yet.

- **Embedding**: the world editor serves the file itself and shows it in an iframe from the same
  origin, which its headers already allow (`frame-ancestors 'self'`). It stays private with the rest.
- **Storage**: a second version of `db.js` that talks to the world editor's API. Without a change
  in Spark, a script in the same page can copy projects through `window.sparkEditor`; that
  works but breaks when its insides change.
- **Saving**: `sparks/<id>/` beside `levels/` and `programs/` on the volume: `project.json` and
  its media (to edit again), and the compiled `spark.json` with its media (to play). New routes
  need rows in the service's route table, which is closed by default, and the published list must
  name the compiled part only.
- **On import** the back end converts what the engine does not play (svg, avif, HEVC, AAC) and
  makes the AV1 copy.
- **Preview** in the real engine: the web build beside the editor, given the manifest.

## 6. Stages

| Stage | What | Done when |
|---|---|---|
| **1. Titles and wipes** | text, still pictures, fades and slides, cues, sound through the mixer; full screen, over the game; `api.spark`; `covered` and `hold` | a level opens with a title and changes with a wipe, desktop and web, in the budget on a real card |
| 2. In the world | the texture on a prop, streamed with its tile; gif; Spark's `scene` | a sign and a screen in a map, nothing measurable when far off |
| 3. The editor | embedded, saving into the world's files, converting on import | a spark made in the world editor plays in the game |
| 4. Video | AV1 compiled in, then system and browser decoders behind `patented-formats`; the mixer's clock | the demo's video in step with its sound on macOS, Windows and web |
| 5. Later | scene nodes as real props, shaping and more fonts, live texts from programs | |

The editor comes before video because stage 1 and 2 sparks are only useful once people can make
them, and it does not depend on the decoders.

### Risks

- **Video** may miss the budget where the picture must be copied, and each system is separate work.
- **Fonts**: `system-ui` is a different font on every machine, so line breaks differ. Only fonts
  shipped with the game can match.
- **Style drift**: the editor may start writing properties the engine does not know. The evaluator
  reports them by name; the validator should too.
- **Two players of one format** drift apart. The comparison with Spark's own timeline and player
  (below) should become a repeatable check.
- **Licences**: the inference about system decoders, above.
- **Sound** held whole in memory is fine for a sting, not for a five-minute score.

## 7. Small format changes that would help

Questions for the format's author. Nothing has been changed.

1. A named, closed list of style properties and font names, checked by the validator.
2. Several sources for one asset (`"src": ["a.av1.mp4", "a.h264.mp4"]`), the player taking the
   first it can play.
3. A real wipe: a `clip` property that can be tweened. Today a wipe is a layer moving across.
4. A storage interface around `db.js` that the hosting page can supply.
5. A file ending for the bundle to play, distinct from `.spark`; and one version number.

## 8. The proof

`rust/crates/spark`: reads a manifest, works out the state at any time, paints text layers and
draws them moved, turned, scaled and faded into a texture of its own. Without the `draw` feature
it needs no graphics at all.

    cargo run --release -p piedmont-spark --features draw --bin spark-still -- demo/main.spark.json out 1080 0.5 1.4 2.8

The manifest comes from a clone of Spark; no sample is copied here.

**Checked, with the first build of the proof** (release, Linux on ARM, a software graphics driver):

| Check | Result |
|---|---|
| State against Spark's own `src/timeline.js`: 12 manifests, 241 times each | 267,731 values, none differs by more than 0.000001 |
| Text layers of Spark's main demo at 1920x1080, six times, against Spark's own player in headless Chromium with the same font | mean difference 0.12 to 1.06 of 255; 0.10 to 0.66 % of dots differ by more than 32; edges of the bright areas agree within one dot. By eye the same |
| Processor time a frame once painted, 720 frames | 0.046 ms in the middle, 0.067 ms at 95 %, 11 ms at worst, when a text changes and is painted again |
| First painting | title 24.5 ms, caption 8.7 ms |

**Not checked:** the crate as it stands now. After those runs `wgpu` was made optional, and since
then neither the build, nor the seven unit tests, nor clippy has been run: every place for heavy
builds was taken. Also open: time on a real graphics card, macOS, Windows, a web build, and use from the
game. Pictures, gif, sound, video and 3D are not in the proof; it lists the layers it leaves out.

The comparisons are in `rust/crates/spark/check`. `SPARK` is a clone of Spark; `NODE_FROM` is a
`package.json` beside which playwright is installed, if not this repository's.

    SPARK=../spark node rust/crates/spark/check/state.mjs <spark-still> ../spark/demo/*.spark.json
    SPARK=../spark node rust/crates/spark/check/page.mjs ../spark/demo/main.spark.json theirs 2 0.5 1.4 2.8
    node rust/crates/spark/check/diff.mjs out theirs 0.5 1.4 2.8
