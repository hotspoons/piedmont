# The ray traced renderer

A second renderer for the Rust engine, off unless somebody asks for it. It follows light by a graphics card's own ray
tracing in place of shadow maps, ambient terms, screen-space reflections and baked shade. The usual renderer
(`rust/crates/render`) stays the default and does not change.

It lives in `rust/crates/rays`. Where the text below says *planned*, nothing of it is written yet.

## What is traced and what is not

*Traced*: rays meet it, and it lights, shades and is mirrored as it should. *Over*: the usual renderer's own picture of it is
drawn over the traced one, behind what stands before it. The last column is the setting that says what it costs.

| the usual renderer draws | here | what is missing | setting |
|---|---|---|---|
| ground, streets, paint, stream beds | traced | | `rays`, `scale`, `reach` |
| buildings, fronts, windows with a room behind the pane, names and logos on shops | traced | the room is a picture behind the pane, not a place light goes into; of a hollow building the panes are too | |
| rooms of a building one can walk into, their doors, furniture and lamps | traced, always and not only while a door is open | the day in their windows is a bright pane, as in the usual renderer: no sunbeam falls through it | `lights`, `bounces` |
| roads somebody built in the air | traced | | |
| gates of races, the wake of a boat | over | not mirrored, no shade | |
| trees, and shrubs, ferns and crops up to 260 m off | traced, near ones lean in the wind; of a crown there are the leaves that hang on that day | leaves do not flutter by themselves; woods far off are whole trees and not cards, with closed twigs from 300 m on | `wind`, `woods` |
| grass, clumps, fallen leaves | traced, lean in the wind patch by patch | blades do not bend | `grass`, `sway` |
| cars, people, animals, boats, aircraft, signs, masts, weapons | traced | | |
| power lines | over, so that thin ones do not break up; their shade and their picture in mirrors are traced, 3 cm thick | | |
| streams, ponds, foam, the sea | traced: they mirror what stands there, and one sees into them; light is bent on the way in, and the sun reaches the bed | water takes no light from the sun on its way to the bed | `reflections`, `bounces` |
| the sun, soft shadows, the clouds' shade | traced | | `rays` |
| the sky's light, light from wall to wall | traced | | `bounces` |
| what paint, glass, water and wet streets mirror | traced | | `reflections` |
| street lamps, headlights, tail lights, signals, fires, tunnels | traced, with shadows | sixteen for each square of 8 m | `lights` |
| their glass | over; in mirrors traced | | |
| lit windows | traced, as lights of their size (the usual renderer has them light nothing) | from 22 m on they light nothing | `windows` |
| fire, smoke, dust, flashes, streaks | over; mirrored, and smoke has a shade | over the picture no shade falls on smoke | `smoke` |
| rain and snow in the air | over | not mirrored: a drop is far thinner than a ray is wide there | |
| wet ground, puddles, snow that lies | traced | | `reflections` |
| clouds, stars, sun and moon | over; in mirrors the clouds round about | | |
| haze and fog | as in the usual renderer on what the eye sees; between what is mirrored and the mirror too; lamps have cones of light in it and what shades the sun leaves it dark | in the sky's part of the picture lamps' cones are only smoothed over time | `beams` |
| exposure, local tone, bloom, film, map, letters | the same code; where it is much darker than open ground, eyes get used to it (below) | | `eyes` |

## What wgpu 31.0.1 offers

Read in the source of `wgpu`, `wgpu-hal`, `wgpu-core`, `wgpu-types` and `naga` 31.0.1, not run on every one of these.

| | Vulkan | D3D12 | Metal | browser |
|---|---|---|---|---|
| ray queries (`EXPERIMENTAL_RAY_QUERY`) | with `VK_KHR_acceleration_structure`, `ray_query`, `buffer_device_address`, `deferred_host_operations` | ray tracing tier 1.1 and shader model 6.5, so DXC and not FXC | macOS 15 or iOS 18, and a GPU of family Apple 6 or later, or one that says it can | no |
| ray tracing pipelines (`EXPERIMENTAL_RAY_TRACING_PIPELINES`) | yes | `unimplemented!` | `unimplemented!` | no |
| corners of the triangle given back (`EXPERIMENTAL_RAY_HIT_VERTEX_RETURN`) | yes | no | `unimplemented!` | no |
| corners in 16 bits (`EXTENDED_ACCELERATION_STRUCTURE_VERTEX_FORMATS`) | yes | yes | no | no |
| array of storage buffers | yes | not found in the adapter | yes | no |

- All of it is marked experimental: the device has to be opened with `ExperimentalFeatures::enabled()`, which is `unsafe`,
  and a shader has to say `enable wgpu_ray_query;`.
- **Building:** triangles or boxes; corners as three 32-bit floats everywhere; indices of 16 or 32 bits; opaque or not for each part of a structure.
- **Order:** on Vulkan and D3D12 a whole waits for the pieces it is made of. On Metal nothing makes it wait
  ([gfx-rs/wgpu#9215](https://github.com/gfx-rs/wgpu/issues/9215), still so in 31.0.1), and a piece that is not finished is missing
  until the whole is next put together. So on Metal `works.rs` numbers the pieces and a whole takes only those the card has finished;
  until then the piece before it stands there, and where there was none the coarse ground (`World::under`, which also stands in, on
  every card, for a piece that has just made room). The menu and the log count what waits. A proposal for wgpu is
  [#10292](https://github.com/gfx-rs/wgpu/pull/10292); in December 2026 no sign was found that it is merged or released, and one
  project still saw the fault with an earlier form of it where pieces and whole are sent one after the other, as they are here. When
  it is released and holds for that, `Works::new(false)` takes our way out.
- **Refitting is not there.** `PreferUpdate` is taken, and `wgpu-core` builds anew every time. A body that bends costs a whole build for each picture.
- **Compaction** is there (`ALLOW_COMPACTION`, `prepare_compaction_async`). Not used yet.
- **Limits** asked for: 2^24 - 1 instances, 2^24 - 1 parts, 2^28 triangles. `custom_data` of an instance has 24 bits.
- **Cut-outs:** a part without the `OPAQUE` flag is handed to the shader triangle by triangle, which looks at the leaf's picture and takes it or lets the ray go on.
- A bind group with an array in it may hold no uniform buffer.

**What follows.** Ray queries in a compute shader are the one way that all three have, so that is what is written. Ray
tracing pipelines, and the reordering of rays that comes with them, are something for Vulkan alone and for later, if
measurements on a real card ask for them. A native hook past wgpu is not needed. There is no compute fallback for cards
without the hardware, nor for the browser: they get the usual renderer and a line that says why.

**On Windows** Vulkan is what the game uses unless asked, and needs nothing more. With `--backend dx12`, wgpu needs
`dxcompiler.dll` on the path, or its `static-dxc` feature; without either it falls back to FXC, which has no ray queries.

## The scene as rays meet it (`world.rs`, `arena.rs`)

Every corner and triangle lies in at most eight large storage buffers (`Arena`, 256 MB each where the card allows it). A
buffer for each piece would need an array of buffers, which D3D12 has not. A ray gives back an instance's number, a part
and a triangle; `rows[custom_data + part]` says what the corners of that part mean and where they begin.

| | structure | cut out | made again |
|---|---|---|---|
| ground, streets, buildings, water of a piece | one for a piece, a part for each | no | when the piece comes |
| ground far off | one for each quarter of a tile, because pieces near by take the place of a quarter; where finer ground covers only some of its squares, another for that quarter without those (`World::cut`) | no | when it comes, and when what covers it is another |
| trees | one for a kind, leaves and wood as parts | leaves | when the kind has grown |
| cars, people, animals, signs, masts | one for a shape | no | never: they move as a whole |
| grass, clumps, fallen leaves | one for a patch of 4 m or 16 m, planted on the card | no | when the eye comes near, and with each step of its density |
| wires | a part of their piece, three sides and 3 cm thick | no | when the piece comes |
| the sea past the map | one sheet that goes with the eye | where a road is lower than it | never |
| fire and smoke | a ball in a cube for each, met by as many rays as it covers | yes | whenever they move, which is always |

- **Two wholes.** `still` has all that stays: the map's pieces, trees, what stands about. It is chosen again when the eye has gone 64 m or the map has another piece, at most twice a second. `near` has what moves, the grass and the sea, and is built again when any of that is another. A ray asks `near` first and `still` only as far as what it met there. The first rows of the table are those of `near`, so a car that moves writes a few kilobytes and not the rows of 167 000 places.
- **How many.** Every tree is a place of its own, as far off as the map has pieces (`woods` can stop them sooner): some 570 000 round a street of crofton-world; `near` has about 1 250 there, 1 100 of them patches of grass. *Planned:* woods far off as clumps.
- **How far.** The eye sees as far as there is land, whatever `reach` says: that is only for light, shadows and mirrors. (It was not so at first, and from the air the land ended 1.5 km off.)
- **Grass** (`grass.rs`, `plant.wgsl`). The other renderer works out every blade in every picture; here it is done once for a patch, by the same rule for where, how many, how tall and how wide. A ray from above says how high the ground is and what grows there, so streets and roofs stay bare. It stands still: wind is *planned*. In one picture at most four megabytes are planted, the nearest first.
- **Streaming** is the scene's own. It hands each piece on as it comes and says which to keep; what a piece had in the arena is free again and joined with its neighbours.
- **Moving parts** (wheels, limbs) are shapes of their own in the engine already, so nothing needs a refit. The nearest trees (`wind` of them) stand with what moves and lean with the gusts, each as a whole; the rest stand still.
- **What is lost on the way** (`sees.rs`). Metal was seen to put a whole together without some of its pieces. So with every whole short rays go down at known places of the ground and at the bark of trees, 1 024 at most. If any meets nothing the whole is put together again, up to six times. The log says how many were met. `--shot` waits for all of it, and writes no picture and ends with an error if something is still missing.
- **Coplanar things.** The usual renderer draws one of two streets on the same place as if nearer to the eye. A ray cannot do that, so it is laid 2 cm higher, and 35 cm on the coarse ground far off.

**What there is room for.** A map may be larger than the card, so what is given its room is chosen by how far off it is:

- *Corners and structures.* `memory` is the share of the card's memory the whole game may take while rays are on. The app asks the driver how
  much there is (Vulkan's own heap; on a Mac all of its memory; where nobody tells, 4 GB are taken for true); what the usual renderer holds and 400 MB for grass, trees and
  the denoiser go off it, and the rest is the map's, but never less than 512 MB. Where that isn't free beside the game either (a fifth of the card is left
  to others), rays stay off and the menu says "too little memory" with the numbers. `PIEDMONT_CARD_MB=3000` pretends a card of that size. If the card refuses room all the same, the map gets a tenth less than it had. An eighth of the arena is kept free for the coarse
  ground, trees and grass. When a piece finds no room, whatever is farthest makes way: first its ground, streets, water and wires, and the
  coarse ground of the horizon, which is always there, is shown in their place (`Tracer::coarse`, `view/src/far.rs`); its houses
  stay until they are three times as far off as the ground that went. Trees and what stands about always stay. When there is
  room again, or the eye has come nearer, the piece is asked for once more (`Tracer::from`), a few at a time.
- *Photographs.* A program knows as many pictures as the card lets it, 4 096 at most, two to a piece. Whenever what stays is put
  together, the pieces that are largest in the picture get their own, and the rest look at their part of the photograph of the coarse
  ground over them (`share` in `world.rs`, `on_photo` in `hit.wgsl`).
- *Numbers.* A place has 24 bits for the number of its first row: the nearest are counted first, and the farthest trees are left out past that.
- What is left out is said in the menu's line and in the log ("0 parts left over" where nothing is).

Tables of a fixed size and what is past their end: lamps 1 024, the nearest, 16 to a square of 8 m; lit windows 2 048, the nearest, 16 to a
square of 4 m; dry roads below the sea 24; puffs 2 048; kinds of trees 64. `tests/card.rs` fills all of them over their edge but the last.

**Memory.** At present all geometry is on the card twice: in the usual renderer's buffers and in the arena, with the
structures on top (wgpu does not say how large those are; 64 bytes for a triangle are reckoned with). Turning rays on should in the end not upload the first, and
the structures of pieces should be compacted. Until then `--card` counts only the usual renderer's share.

## What a place is made of (`shaders/hit.wgsl`, `text.rs`)

There is one description of every material. `text.rs` takes the usual renderer's WGSL apart into functions and brings
along those that the tracer's files ask for: siding, brick, fronts, shingles, asphalt, paint, concrete, lawn, stream
beds, leaves. Only the short tops of the fragment programs are written a second time, because a ray has no neighbours to
take slopes from. In their place a ray is a cone, and its footprint on the triangle gives the slopes for textures and for
whatever the procedural materials fade out. A name that means two things fails a test, and so does a material that one of
the three back ends cannot write.

What is *not* taken along is everything that stood in for light: `from_sky`, the crown's shade, a kerb's borrowed light,
the darkness under cars.

## Following light (`shaders/path.wgsl`)

From the eye through a dot, jittered over a tent; at every surface

1. what glows is added;
2. a ray goes to a chance place on the sun's disc (the moon's by night), so shadows are soft by as much as they should be; the clouds' shade counts;
3. it goes on: mirrored (GGX by its visible normals), thrown about (by the cosine), or through a leaf, by chance in proportion to what each brings;
4. whoever meets nothing gets the sky, with its clouds.

The first 32 chance numbers of a path go in even steps from one picture to the next (the parts after the point of the
roots of the first primes, from another beginning in each dot), the rest are plain chance.

After the third surface paths that bring little are given up by chance and the rest count for them. What one path brings
after the first surface is capped at 12, about four times a white wall in the sun: a little light is lost for fewer white dots.

Light is in the engine's own unit, what a white wall sends back, so exposure, local tone, bloom, film, sky, clouds and
haze are the same code and the same numbers in both renderers.

**Shade is darker here, and that is meant.** The usual renderer raises the sky's light to some 2.6 times what its sky
sends, for all the light that goes round corners and that it does not follow. Here that light is followed, so the sky
gives what it gives. Walls in shade and the inside of a crown come out darker, and what is near a sunlit wall lighter.
A crown was looked into by itself: leaves do let light through, and of the leaves one sees from the side hardly any has a free way to the sun,
whether a ray starts at the leaf or a metre from it.

**In a wood** a few per cent of the open sky's light reach the ground (6.5 % under a closed crown of crofton-bowie-md in summer, by 264 paths to a dot; in real
closed woods it is some 1 to 5 %). What was measured there and changes that light by less than one part in twenty, and so is not done: paths that go on after the
last bounce (+1.5 % over one bounce), and rays that look at leaves one by one and not by how wide they are (-5 %).

**Eyes** (`eyes.rs`). The film is exposed for open ground under this sky. That is right for the usual renderer, whose woods are nearly as light as a field, and shows
a wood of a few per cent as black. So the picture is looked at after it is traced (64 by 64 places, each a mean of 16 dots, by stops), and where it is darker than
open ground by more than a street's shadows make it, eyes open: for 0.7 of the difference and twelve times at most, most of it within 1.1 s, and they close within 0.4 s. A
wood stays darker than a field, and in the open nothing changes. Only the traced picture is exposed by it. The log says how far they are open.

**Lamps.** Every lamp, headlight, tail light and signal lies in the usual renderer's grid round the eye, at most sixteen to a
square of 8 m. At each surface one of a square's lamps is drawn by how much it would bring unhindered (weighted reservoir),
and one ray asks whether anything stands before it; the eye's own surface asks `lights` times. What reaches a place is so
weighed exactly, and only what is in the way is left to chance. Neighbours' and the last picture's choice (ReSTIR) are for
later, if a street at night asks for it.

**Lit windows** (`panes.rs`, `glow.wgsl`). Every wall that can have windows is cut into stretches: a window of a house is
one, a front goes by its storeys and 6 m at a time. When the eye first comes within 96 m by night, a small program asks the
wall's own material at 48 places of a stretch how much light it gives, seen level and from below, and that is kept. So which rooms are lit, and in what
colour, is said in one place, by the building's kind and the room's number, for every map. Those that are lit lie in a grid of
their own, the sixteen that matter most to each square of 4 m. A place asks some of them (`windows`), at a place drawn anywhere on
the pane, so a shop's light falls on the pavement with soft shadows. `tests/card.rs` holds this against rays that find
the window by chance.

What was asked for its light must not give it a second time to a ray that happens to meet it: after a rough surface, lamps' glass and
windows near the eye count for nothing. What a mirror shows of them counts in full.

**Night and closed skies.** The picture is exposed for the usual renderer's sky, which gives more light than it shows. In the sun that
is not needed here; by night and under closed clouds, where there is no other light, the sky gives as much as it does there
(`sky_light`), or both would be nearly black.

**Insides.** Light does not go into the rooms behind the panes yet. Real rooms with doors come to the engine as walls and lamps
like any others, and are traced as soon as the scene hands them on.

## Noise

A dot gets a few paths for each picture (`play` in `path.wgsl`), all through the same place in the dot, and another place
in the next picture. What makes that a picture is `denoise.wgsl` (`even.rs`), all of it compute:

1. **`gather`: over time.** Every dot knows where its surface was in the picture before, by the eye's movement and by the thing's own (`was`). What was found there is taken along if distance and facing agree, up to 32 pictures (12 for blades), and brought to within what the neighbours have now, by as much as chance may have them off: where one ray in twenty finds any light, most pictures say black all round a dot, and are wrong. So how uneven the dot itself was over time counts too. If all of them together are lighter or darker than they were by more than chance would have it, a shadow came or went, and what is old counts for little. The next picture gets this and not what `smooth_` makes of it: smoothed again with every picture, light creeps into every shade. What is mirrored is looked for where the thing behind the mirror was.
2. **`smooth_`: among neighbours.** Five wider and wider looks about (à trous), by plane, facing and how uneven a dot has been (SVGF, Schied and others 2017). What a surface throws about and what it mirrors go apart, and its own colour is not in it, so paint stays sharp. Blades have no neighbours to speak of: they keep their colour and get only the nearest look. A crown's leaves face anywhere, but the light in it is much the same from one to the next, so there only how far off they are is compared. Fallen leaves are smoothed with the ground.
3. **`settle`: a larger picture.** Dots of pictures that each looked at another part of the dot are put together at the full size (Karis 2014), with brightness and colour held to the neighbours' each by itself, and with nothing kept of what stood before a place that has only just come into view, so `scale` 0.65 is not a blurred picture but one that takes a few pictures longer to be sharp.

The edge of a shadow is softened by this for the first pictures. If that is too much on a real card, whether the sun is seen is to be kept by itself.

For a picture that holds still there is `gather`: the sum goes on until something in the picture changes. That needs no filter and is the reference for all of the above.

## Settings (`knobs.rs`)

`KNOBS` is a table: key, name, a line of help, least, most, step, and whether it does anything yet. `PRESETS` are `low`,
`medium`, `high`, `ultra` and `still`. A panel needs nothing else.

- `--rays high`, `--rays off`, and `--ray bounces=5` for one setting, as often as wanted.
- `"rays": { "on": true, "bounces": 3 }` in the settings file. Runs without a window do not read it.
- The menu's row "Ray tracing" is off or one of the presets. It holds at once: if the card was opened without rays, the
  window stays and the card is opened again. The lines below say which card, how many dots, and what tracing and denoising
  cost, or why rays do not run.
- **Games** (which find `view.motion` there too: how much of its speed the player sees, 0 to 2) read and set them as `engine.settings()` and `engine.set('rays.bounces', 3)` (`script/native.ts`); `rays.on` turns
  rays on and off. What a game sets is not kept. The engine only passes names and numbers on (`engine/src/settings.rs`).

**Starting**: the programs are made beside the game (`ready.rs`), which goes on by the usual renderer; the menu says
"preparing" and for how long. On Vulkan what the driver made is kept in the cache folder under `programs/`; Metal and D3D12
have no such door in wgpu, and there it is left to the system.
Some drivers make a program only when it is first used, and whatever else is asked of the same device waits meanwhile: Mesa's
software driver takes over five minutes, in which the window hears no key. So the first use is on a second device, on the
thread that prepares (`used` in `ready.rs`): it draws a small lawn that nobody sees, and the game's device then finds what the driver kept.
The log says how many pictures the game drew meanwhile and how long the slowest took. After that the game's own device draws one picture
16 dots wide that is not judged by its speed. If the driver has kept nothing the game stands still for it, up to 20 s ("Longest start"
in the tuning panel); if the driver holds up the call itself that limit cannot cut in, and what remains is the file below.
The program that asks windows for their light is not used beforehand, so on such a driver it is made at the first dusk.

**A trial first** (`rays/src/trial.rs`, `pace.rs`): turning rays on, or up a level, is a trial. While the usual renderer goes on
drawing, rays draw eight small pictures (160 and then 320 dots wide, all else as set); from the quickest of each width it
follows what any picture costs and what each dot adds. If a whole one would come to fewer than 5 a second it is not begun, and
the menu, the news on the picture and the log say what was measured and which level might do. A level that ran before goes on.
After that every picture is timed from when it is begun until the driver says the card has done it: two or more in a row
that are slower than 5 a second for 1 s, or one that takes over 2 s, turn rays off at once. This goes on for as long as they
are on. After 10 s of pictures the trial is passed, and only then is the level written to the settings file. While the map is still being
built after it was changed the rate does not count, for 10 s at most, and one picture may take five times as long. What the card builds before the small pictures is waited for and not measured. The limits are in the
tuning panel ("Ray tracing: safety limits").

**The way out**: F9 turns rays off, before the menu and everything else hears of the key. `--rays off` starts without them whatever the settings
say. A file, `rays-on-trial` in the cache folder, is there from before the programs are made until the trial is over; if the game was killed or
fell down in between, the next start has rays off, in the settings too, and says why. A card that is lost is opened again with
rays off as well. (A page in a browser has no rays, so nothing is kept there.)

**No picture blocks the machine**: at most one traced picture waits while another is drawn, and none if one takes over 50 ms. One
that is likely to take longer than 40 ms goes to the card in bands of rows, each a submission of its own, and the next but one
is sent only when one is done; if the time is up in between, the rest is never sent.

**Slower than one would like**: if the card takes more than 100 ms a picture for four seconds, rays go down one step (ultra, high, medium,
low, then fewer dots), and the menu and the log say so.

**To see it as in play**: `--film 8,20 --look <from> --look <to> --shot x.png` goes from place to place in 8 s at 20 pictures a second (without `--look` it drives, by `--auto` or `--keys`), writes
every half second's picture, and says at the end how long a picture took and, by the card's clock, its tracing and denoising. `--shot` alone draws the clouds seventeen times and gathers many pictures, so its time says nothing of play.

**To measure light**: `PIEDMONT_RAYS_SHOW=` `light` shows in place of the picture what light falls on what one sees, as white walls would send it back; `around` the same without
the sun and lamps, which is what other renderers call ambient light and its occlusion; `floor` that of level ground alone, whose mean the log then says (with `--rays still`);
with `,open` nothing stands in the way of the light. `light,open` against `light` is the share of all there could be.

**To try all this**: `PIEDMONT_RAYS_SLOW=<ms>[@<s>][x<n>]` makes each whole traced picture really take so much longer, from so
many seconds after the first one on, and only so many of them: `600` is too slow at once, `400@15` later, `1500@15x1` one
hitch, which is borne. `PIEDMONT_RAYS_LIMITS=<least a second>,<s>,<longest s>[,<longest start, s>]` sets other limits (`0,1,60` for the software driver).
`PIEDMONT_RAYS_MAKES=<s>` is a driver that takes so much longer over the programs.

**A build without them**: `OFFERED` in `app/src/window.rs` set to `false`. The menu says so, and the settings keep what was chosen.

**Memory**: the menu and the log say about how much rays take on the card. Corners, pictures and rows are counted; the
structures over them are reckoned at 64 bytes a triangle and 128 a place, since wgpu does not tell.

A card that lacks something is named with what it lacks, and the usual renderer draws. It also draws if a card refuses
something later on. The log says either way, in lines that begin with `rays:`; while they are on it says every five
seconds how long the card takes for tracing and for denoising, by its own clock, and how far pictures are apart.

## How it is joined to the usual renderer

`Scene::tracer` holds nothing or something that is a `Tracer` (`render/src/scene/traced.rs`). If there is one, the scene
tells it of every piece that comes and goes, and `Scene::draw` lets it fill the picture with light; clouds before and
tone, bloom and film after are the scene's own. With none, the usual renderer does what it did, but for one look at an
empty field.

**One who looks, not several.** The scene can be looked at by several, each with a `View` of his own
(`render/src/scene/view.rs`), and `Tracer::trace` is handed a place in that view, `kept`, for whatever must stay from one
picture to the next. The tracer does not use it yet: its history and `before` are still its own, so two views would
smear into each other. That is the smaller part. Its world goes by one eye as well: which pieces are chosen and how
finely, what is still and what is near, where grass is sown, the chunks and the grid of panes, and the clock of what
moved since the last picture. Until each of these is another for every eye, or is right for all of them, rays stay off
where more than one looks, and `--panes` refuses them.

`cargo test -p piedmont-rays` checks the program and has naga write it for Vulkan, Metal and D3D12. That is not yet a
proof that Apple's or Microsoft's compiler takes it. `tests/card.rs` traces a triangle and a block on a lawn on whatever
card there is, and says so and passes where none can.

**Without a card.** Mesa's software driver has ray queries, but not every version of it works. On 64-bit Arm, 25.2.8 as
Ubuntu has it crashes while it builds any structure at all, `a_ray_meets_a_triangle` too; 24.0.5 has no ray queries;
25.0.7 from Debian's bookworm-backports is right, and is what the pictures so far were made with. None of them says
anything about speed.
