# Sounds

The effects that are clips: tyres, crashes, guns, missiles. The engine is a different thing — it is
synthesised by `@apex/enginesim` and has its own bus (GAME-MODE.md, Audio) — and the menu blips
are a third (`ui/uisound.ts`). This is everything that is played from a file.

Rich, 2026-10-09: *"find us a free sound bank we can use … different levels of tire squeal based on
turning force, crash and collision noises (a random set of noises that is picked from), explosion
noises for missile, missile launching noises, gun firing noises, gun hitting noises. And make sure
this sound bank is featured in the level editor with the ability to provide custom sounds for any
vehicle, actor, etc. and feature it in the code editor."*

## The bank

`apps/game/public/sounds/` — `bank.json` and a folder per slot. Most of it is made by a sound-effect model from
descriptions and chosen by measurement; the crashes, guns and explosions are cut from CC0 recordings. How, with what and
how to do it again is in `pipelines/sounds/README.md`; whose the clips are, in `CREDITS.md` beside them. The clips are
mono `.ogg` with an `.mp3` twin for browsers that cannot decode Vorbis (Safari); the game picks by `canPlayType`, and
fetches a clip when it is first wanted.

**`/sounds/listen.html`** plays every slot with every take that was kept, loops going round, and beside the tyres the
recordings they replaced. A *bad* mark stays in the browser, and a button copies the list of them.

### The slots

A slot is named for what the game wants to say, never for where the file came from. The list is
`pipelines/sounds/slots.json`, with the family each is in and what it is for; `bank.py` writes it to
`src/game/audio/slots.ts` for the game, and `test/soundbank.test.ts` checks that the bank has them all.

A loop slot's clips are variations: one is picked when it is first heard, and another after it has been silent for a
while. An `ordered` slot has levels as well, each with takes of its own (`level` in the manifest), and the game crossfades
from the lightest to the heaviest. In a document's own list for such a slot every entry is a level, in order.

### Choosing clips without ears

Neither who wrote this nor the machine it ran on can hear. `measure.py` says what can be said in numbers: clipping, DC,
onset, attack and decay, how far a tail has come down, where the energy sits, how much of a tone it is and of what
pitch; for a loop how steady it is, how much it changes anywhere, and whether its join can be told from the rest. CLAP
says how near it is to the words, and whether it is nearer to speech or music. What fails a rule is out. The rest are
put in order, the best few kept, and their spectrograms looked at. `report.json` has the figures and the refusals. None of this says
that a clip is good. The page does, with somebody listening.

### The tyres

The bank first had a parking squeak ("a mouse"), then Rich's own recordings, which on 2026-12-28 he said "kind of suck".
They are in `old/` and on the page, and the game does not play them. Now `src/game/audio/tyres.ts` mixes the tyres from
what the physics says, and `carsounds.ts` plays it:

| what lets go | slot |
| --- | --- |
| sideways | `tire.squeal.loop`, three levels; `tire.howl.loop` as the slide goes on, far and fast |
| wheels stopped | `tire.lock.loop`: the handbrake, or the pedal on the floor (the physics has no wheel that stops) |
| wheels spinning | `tire.spin.loop`, at a standstill too |
| any of them on a wet road | `tire.wet.loop`, the dry ones fading as the road gets wet |
| on gravel, grass, dirt | `tire.gravel.loop`, `tire.grass.loop`, `tire.dirt.loop`, by speed as well as by slip |
| over 3 t, all by 9 t | `tire.truck.loop` in place of the squeal and the skid |
| for a moment | `tire.chirp`, on a motorcycle `tire.chirp.moto`: a landing, a jab at a pedal |
| at once and a long way | `tire.skid` over the loops, at most every two seconds |

Kinds that come together share by equal power, so two are no louder than one. What is under the wheels is
`audio/ground.ts`: road, paving, a country road's shoulder, grass.

### The surroundings

What a place sounds like comes out of what the map, the clock, the season and the weather already say, so every map has it
and none has work done for it. `src/game/audio/surroundings.ts` decides and `worldsounds.ts` plays it, ten times a second.

A *survey* looks about the ear, eight points at a time out to 170 m: how wooded, how built up and how tall, the nearest
water of each kind, a roof near by. Water that runs is a brook, a river (deeper than 0.75 m) or, falling a metre in
thirty, rapids; water that stands is a shore, or surf where its waves are as big as the open sea's.

| what | when |
| --- | --- |
| `wind.trees.loop`, `wind.bare.loop`, `wind.open.loop` | by the wind: in leaves, in bare twigs as the leaves fall, over open ground and higher up |
| `rain.ground.loop`, `rain.leaves.loop`, `rain.roof.loop` | by mm an hour: about you, under trees with leaves, and over your head in a car |
| `thunder.near`, `thunder.far` | a bolt within 1400 m, or further, when its sound arrives. Without the bank the old made one plays |
| `birds.day.loop`, `birds.dawn.loop` | by day, by the season, warmth and trees, less in rain and wind; the chorus at a sunrise in spring and summer |
| `bird.call`, `bird.crow`, `bird.gull`, `bird.owl` | now and then: by day, the gull near the sea, the owl in a wood at night |
| `day.cicadas.loop`, `night.crickets.loop`, `night.frogs.loop` | over 23 °C in trees; warm nights; within 220 m of still water in spring and summer |
| `stream.loop`, `rapids.loop`, `river.loop`, `shore.loop`, `surf.loop` | from the nearest of each |
| `city.hum.loop`, `highway.far.loop`, `people.murmur.loop` | by how built up it is and the hour; a motorway, trunk or primary road 50 m to 1500 m off; more than four people within 40 m |
| `hvac.loop`, `flag.loop`, `signal.walk` | from the nearest roof over 5 m, flagpole, and signal post in a town |
| `dog.far`, `construction`, `train.horn` | now and then: where there are houses; in tall towns in working hours; on a map with railways |
| `plane.over.loop`, `prop.over.loop`, `heli.over.loop` | the nearest of the air traffic of each kind, its pitch by how fast it nears |

In a car with its windows up, seen from inside, everything outside goes through a low-pass (`sfx.muffle`), and less so in a
house. The rain on the roof does not. `rail.bell.loop` is for overrides and programs: no train comes to a crossing yet.

### Feet

`src/game/audio/feet.ts`. A foot is heard when the round of the legs says it comes down, on two legs or four, at a walk or
a gallop. What it comes down on is the first of these that holds: boards (a house, a dock), snow, wet or dry pavement,
sand by the sea, fallen leaves in autumn, gravel, bare earth under a wood, grass. An animal over 30 kg on four legs has
hooves, a lighter one paws. `foot.land`, `step.wade`, `swim.stroke` and `splash` go by the speed of the fall and the
depth of the water. The nearest four people within 16 m are heard too. `step.metal` and the animals' calls are for
overrides and programs: the map does not say what is metal.

### What was there before

| slot | when |
| --- | --- |
| `crash.light` / `crash.medium` / `crash.heavy` | a contact, graded off its peak impulse by `crashSlot` with `CRASH_LIGHT_NS` / `CRASH_HEAVY_NS`; `crash.glass` is laid over a heavy one past 1.5× |
| `crash.soft` | hitting something that is not metal: people's blows |
| `explosion`, `explosion.far` | every `boom()` — a missile landing, a program's `api.physics.explode` — two layers with different reach |
| `missile.launch` | `fireMissile` |
| `gun.fire` | each round, from `GunLayer.onFire`, at `SFX_GUN_GAIN`, unplaced (it is where you are) |
| `gun.hit`, `gun.hit.ground`, `gun.hit.glass` | where a round lands: a car or a structure, the road within a hand of the ground, a window (glass not wired yet) |
| `gun.fire.shotgun` | nothing plays it by itself — it exists to be aliased (`slot:gun.fire.shotgun` on a car's `gun.fire`) |

The traffic's own crashes are placed where they happen, in the car's own voice, and rationed to
`SFX_TRAFFIC_CRASH_PER_S` — a pile-up is one roar, not sixty taps. The player's contacts are
played by `watchPlayerImpacts`, at most one tap a sixth of a second (a scrape along a wall reports
a contact every step), a wreck always.

### Levels

Clips are set by loudness, not peak, with the peak held under −1.5 dBFS: `lufs` in `slots.json` (a loop's over all of it,
a shot's its loudest 0.4 s), an RMS target in build.py's `LEVELS`. `SFX_MASTER` defaults to 0.25 and the gun's report to
0.35 after the first listen was "way too loud". That was said of the recorded clips, which stand near full scale. The
measured ones (those with a `lufs` in `bank.json`) are made 8 dB louder as they are decoded (`MEASURED` in `sfx.ts`): heard
in a browser at the sliders as they come, the engine idles at −25 LUFS inside the car, and before that a wood was at −45
and rain on the roof at −41.

`probes/sound.mjs` records what comes out of the speakers at ten kinds of place, and `pipelines/sounds/mixcheck.py`
measures the recordings: clipping, silence, jumps, clicks and the joins of loops.

## The sound board — `src/editor/library/soundboard.ts`

Because the cuts are made by spectrogram on this side and by ear on Rich's. Any clip — a bank
clip, an `asset:` entry, a URL, a file from the machine — on a waveform: drag a selection (or the
Start/End sliders), gain, pitch, fades, a high-pass and a low-pass (600–800 Hz takes a boxer out
from under a tyre), normalise, and a loop-close crossfade that folds the tail over the head so a
squeal can run. **Play** / **Loop** render the shape through an `OfflineAudioContext` from the
untouched decoded buffer; nothing is destructive. **Trim to selection** makes the selection the
new source so the handles have room again. **Save** writes a 16-bit wav to a catalog asset
(`asset:<id>/<name>`) that any slot can then name; **Download .wav** keeps it. It sits at the top
of the library's Sounds tab, and every slot's Edit box has a **Board** button that opens it in a
dialog with that clip and adds what is saved to the slot.

## Playing it — `src/game/audio/sfx.ts`

One `AudioContext`, made from the first `pointerdown` / `keydown` (the same hook as the engine's)
and never at load; one bus at `SFX_MASTER × master × sfx`; the player's mute combined with the
tab-hidden mute, never replaced by it; the bus ramped before the context is suspended. Clips
decode on first use and are cached by URL; `warm()` decodes a car's slots when drive mode starts.
Placed one-shots get an equal-power `PannerNode` (inverse distance, `SFX_REF_M` / `SFX_MAX_M`);
the listener is the camera, set once a frame in three's frame — no conversion, the impacts are
already in it.

**Who is heard** is `voices.ts`. Twenty-eight one-shots and twenty loops at once. A new one-shot past that takes the place
of the least important (`PRIORITY`), then of the quietest at the ear, which is faded and not cut, or is not played. What is
too far to hear is not started. Panners and gains are made once and used again, a loop's gain is only written when it has
changed, and nothing else is made per frame. Decoded clips are held up to `SFX_MEMORY_MB`, the longest unused going first; a
loop that has been silent a few seconds gives its sources back.

**Volumes.** Settings → Audio has a slider for all effects and one each for the surroundings, the weather, tyres and
vehicles, weapons and the menus. A slot's family says which it is under.

`apex.sfx.stats()` over the bridge says whether the bank loaded, what decoded, what failed, how
many voices are live and whether it is muted. `apex.sfx.play('crash.heavy')` plays one.

## Which clip — `src/game/audio/soundbank.ts`

`SoundBank.resolve(slot, scopes)` walks the scopes nearest first — the thing's own document, then
the world's (`sfx.worldScope`, which `api.audio.override` writes), then the bank. The first scope
that *mentions* the slot wins, an empty list included: that is how a document asks for silence.
`pick` never returns the same clip twice running for a slot.

An entry in an override is one of:

| form | means |
| --- | --- |
| `crash-heavy/slam-3` | a bank clip (the `.ogg` is implied; `.mp3` is swapped in where needed) |
| `slot:gun.fire.shotgun` | another slot's clips, resolved under the same scopes |
| `asset:<id>/<file>` | a file uploaded to catalog asset `<id>`, stored as `sounds/<file>` (`PUT /assetsvc/catalog/<id>/sound/<file>`) |
| `https://…`, `/…` | a URL as it is |

## Per vehicle, per actor — the editor

`VehicleDoc.sounds` and `ActorDoc.sounds` are `SoundOverrides`: slot → entries. The validator
(`validateSoundOverrides`) refuses an unknown slot and a non-string entry, nothing more — whether
a file exists is the editor's business, and a clip that will not load plays as silence.

In the library, a vehicle's **Sounds** tab and an actor's **Sounds** group
(`editor/library/soundpicker.ts`) list every slot with what it is for and what it resolves to —
*bank · 18 clips*, *own · 2 clips*, *silent* — each with **Listen**. **Edit** opens the slot's own
list: add a bank clip from the menu, alias another slot, paste a URL, or upload a file (stored under
the build's asset, so a build with no model yet cannot upload — the note says so). **Make it
silent** writes `[]`; **Back to the bank** removes the slot. A weapon's *Fire sound* / *Reload
sound* are the same picker for one clip (`clipField`); they are stored on `WeaponDoc.audio` and
are not yet played by anything.

The **Sounds** tab in the library (`editor/library/sounds.ts`) is the bank itself — every slot,
every clip, a Listen on each, and the credits.

The preview player is a second `Sfx` on its own context, unlocked by the Listen click. It never
touches the game's bus.

## In a program — `api.audio`

```ts
api.audio.play('explosion', { at: { x, y, z }, gain: 0.8 })   // site metres; omit `at` to play at the player
const l = api.audio.loop('tire.squeal.loop'); l.set(0.6); l.stop()
api.audio.override('crash.heavy', ['crash-heavy/slam-1'])     // the world's clips, under every car's own
api.audio.override('crash.heavy', null)                       // back to the bank
api.audio.slots()                                             // [{ slot, desc, clips, loop }]
```

Loops are stopped and overrides put back when the program stops. With no audio host (a dry run,
a test) every call is inert and nothing throws. The host converts site metres to three's frame;
`program.ts` holds no audio code. The MCP `level_vocab` answer carries `sounds.slots` — every slot,
what it is for, and the bank's clip names — so an agent can write a `sounds` block without
guessing.

## Deploying

`deploy.mjs` copies, for every used build, the files its `sounds` entries name on catalog assets
(`asset:<id>/<file>` → `assetsvc/catalog/<id>/file/sounds/<file>`), with audio content types. The
bank itself is under `public/`, so it ships with the app.

## Not done

- `crash.soft` and `gun.hit.glass` have clips and no trigger yet: a soft thud when a car meets an
  actor, glass when a round meets a window (the hit test does not say what it hit).
- A mounted weapon build's `audio.fire` is laid ahead of
  the vehicle's `gun.fire` (`playerWeaponSounds`); `audio.reload` still plays nothing.
- A missile launch recording. The bank's is Kenney's thruster under a thump — there is no CC0
  missile launch worth the name; Freesound has CC0 candidates (e.g. 211617, 854476) but downloading
  needs an account, which is Rich's to log into.
- Doppler on a missile's flight, a whoosh past the camera; wind at speed.
- Safari has not been heard. The `.mp3` twin is the whole provision for it.
