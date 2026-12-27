# Weather: one state, two sources, clouds with height

**Status, 2026-12-26:** built: the state, the simulation, eight named weathers, clouds of every kind on the list,
their shadows and their part in the light, and real weather in the United States (2026-12-27). Not built: the effects still
to follow the state. Each section says which.

Rich asked for a regional weather system like GTA 6's: many kinds of cloud with height that can be flown
through, storms seen coming, and real weather for the map, now, in the past or forecast. No map gets
anything of its own: everything here follows from a latitude, a longitude and a time.

## The state (`apps/game/src/weather/`, no three.js)

`state.ts`: `Air` (temperature, dew point, pressure, wind by height, rain and its kind, visibility, CAPE) with four
decks that are always there, so one hour can turn into the next: `heaps` (cumulus), `low` (stratus, stratocumulus),
`mid` (altocumulus, altostratus), `high` (cirrus, cirrostratus). A deck has cover, base, top, extinction and `broken`,
0 an even sheet to 1 separate pieces. `Cell` is one shower or storm. One interface for every provider, answered at
once from what it holds:

```
interface WeatherProvider {
  at(x, z, ms): Air          // over a point of the scene, without the cells
  cells(x, z, ms): Cell[]    // every cell within 80 km of it
}
```

`system.ts` asks the chosen provider twice a second at the eye, puts the rain of a cell overhead into the air, and
turns one choice into the next over seven seconds.

What a layer is follows from the air, by known relations, never from a table per map:

| From | Comes |
|---|---|
| temperature less dew point | cumulus base, 125 m a degree (Espy; built, `condensationHeight`) |
| CAPE and the freezing level | how far cumulus towers; anvil where it meets the tropopause |
| low cloud, humid, stable or a low boundary layer | stratus; broken by daytime heating to stratocumulus |
| cover at the middle and high levels | altocumulus, cirrus; their drift from the wind up there |
| rain rate, temperature at the ground and at 850 hPa | rain, sleet, snow or ice |
| visibility and humidity | haze and fog |

**Simulated** (`simulated.ts`): seeded by the place, and a function of place and time alone, so the clock may jump.
Fronts cross about every four days (weaker in summer, none in the tropics) with their pressure, wind shift, cloud and
rain in the usual order; a day warms, cools and sends up cumulus; cells are born on a lattice where lifted air has
energy, mostly along fronts and in the afternoon, then grow, rain, spread an anvil and go within two hours, moving
with the wind at 4.5 km. The climate is `web/climate.json`, a layer of the bake (`climate.py`, NASA POWER, twelve
means over 25 years; `refresh` adds it to a finished map). A map without one gets a guess from its latitude.
Against Maryland's own numbers: temperature within 3 degrees, rain within a factor of two, storms in July and none in
January, snow in January (`test/weather.test.ts` holds all of it). It is plausible weather, not a forecast.

**Real** (`real.ts`, chosen as `real`): the weather at the world clock's own date and time, whatever that is.

- *Until now*: reports of the nearest airport stations (`reports.ts` reads METAR as the Iowa Environmental Mesonet's archive
  writes it), a day at a time, eight stations in one question; the nearest that kept watching the sky is used. Many of
  them are machines that see no higher than 3,700 m: what is above 2,000 m then comes from the nearest station within
  70 km where somebody looks up (`skyFrom`), or a day shut by high cloud reads as a fair one. Two reports
  are blended over the time between them. Cloud decks, visibility, wind, what falls and thunder are the station's; the
  winds aloft, thin cloud above 3,700 m (which the machines do not see) and CAPE are the simulation's.
- *Storms*: `radar.ts` reads the NEXRAD composite's colours back into echo strength and stands a tower on each strong core, moved
  along with the wind until the next picture. Without a picture, thunder at a station is one storm crossing.
- *The week ahead*: the National Weather Service's grid. A chance of rain is not rain; its amount is spread over its hours.
- Nothing waits. Before the first answer, abroad, without a network and beyond the forecast it is the simulation, and an
  answer is turned to over seven seconds. The archive turns away quick callers: one question at a time, five seconds
  apart, only the latest wish kept, and a refusal is not repeated for half a minute, then two, then eight.
- `WeatherSystem.source` says where it comes from; the clock's own line shows it.
- Everything asked goes through `quiet.ts` (see Privacy). `test/realweather.test.ts` holds the reading and the asking.

Open-Meteo is **not used**: free for non-commercial use only. It would add the rest of the world, pressure levels and CAPE.

**The choices** are one list, `WEATHERS`, counted by the `WEATHER` knob: `clear`, `rain`, `sleet`, `snow`, `ice` keep
their old numbers, then `cloudy`, `overcast`, `storm`, `simulated` and `real`. All but the last two are states written by hand
(`presets.ts`). So levels, missions, `tuning.json`, the weather select and the tuning panel all carry the simulation
without knowing about it. A world's own weather is `look.weather` in its
definition (Look, in the world editor), written into its `tuning.json` as the knob; the tuning panel wins over it.
`lookOf` (`visuals/weather.ts`) turns a state into what falls, how it settles, the grip and the haze.

## Sources, asked on 2026-12-26

Real requests, with 39.0, -76.7 for a place. "Browser" is a `fetch` from a page in Chrome with an opaque
origin; every one marked yes sent `Access-Control-Allow-Origin: *`. None needs a key.

| Source | Gives | Browser | Terms and limits |
|---|---|---|---|
| Open-Meteo forecast | hourly: low, middle, high cloud, CAPE, lifted index, boundary layer, freezing level, pressure, humidity and wind at pressure levels, visibility | yes, 0.15 s | [non-commercial use only](https://open-meteo.com/en/terms); 600 a minute, 5,000 an hour, 10,000 a day; data CC BY 4.0, credit required |
| Open-Meteo historical forecast | the same fields, past dates (asked: 2024-07-10) | yes, 0.5 s | same |
| Open-Meteo archive | past dates (asked: 2012-06-29): cloud by level, boundary layer, wind, rain. **CAPE, visibility and pressure levels came back empty** | yes, 0.5 s | same |
| NWS api.weather.gov | stations, observations, US only | yes, 0.4 s | [public domain](https://www.weather.gov/disclaimer); no published rate |
| Iowa Environmental Mesonet radar | NEXRAD composite tiles: live, and any five minutes of the past. US only | yes, 0.2 s | public domain, credit asked for; no published rate. **2015, 2021 and 2024 answered, 2012 gave 503 each time**; the first answer for a new time took up to 12 s |
| RainViewer | radar round the world, the last two hours | list yes; tiles by `curl` only | [personal and educational](https://www.rainviewer.com/api.html), zoom 7 at most, 100 a minute, credit required |
| NASA GIBS | GOES infrared every ten minutes, VIIRS daily | yes, 0.5 s | public domain; for checking the sky by eye |
| NOAA GFS and MRMS buckets | GRIB2, whole countries, 1.7 MB and up a field | yes | public domain. Too heavy and GRIB2: for a bake, not a page |
| NOAA HRRR bucket | as above | by `curl` only | as above |
| aviationweather.gov | METAR | **no**: no CORS header | through the editor service if it is ever wanted; NWS has the same stations |

**Privacy.** Coordinates rounded to 0.05 degrees, and a time. But a page's `fetch` also sends its own address
in `Origin`, and a deployment's address may hold a person's name. The provider therefore fetches from a worker
made from a `data:` URL: its origin is opaque, the header reads `Origin: null`, and there is no referrer. Tried
in Chrome against Open-Meteo: 200. The sources still see the player's network address, as any site does, so
real weather is off until somebody chooses it.

## Drawing it (`apps/game/src/visuals/clouds.ts`)

- **Shapes** (`weather/noise.ts`, made in a worker once a page): a 48 km map of where cloud stands, a 128-cubed block
  and a 32-cubed one for the edges. All tile, and one wind offset carries them. For cumulus the map holds metres: how
  far inside a heap a place is, and how tall it stands there. A heap is a family of 3 to 34 domes on one patch of
  rising air, 200 m to 1.6 km across the half, a few large and many small, crowded here and absent there. `levels`
  gives the rim for a cover. The sheets and the cells of a broken deck are ranked, so the top 34 % is 34 %.
- **One floor.** Damp in rising air turns to drops at one height, so every heap is cut off flat there, with a few tens
  of metres of rags. The noise takes metres off the body: round lumps on three scales and small ones on them above,
  a noise with nothing round in it below and at the rim. With lumps underneath, clouds hung in balloons. The bite is
  never bigger than what it bites, or thin cloud goes and leaves the thick standing as posts. Because of the bite the
  sky is somewhat less covered than the state says; not calibrated.
- **Storms** come from the provider's cells, drawn twice a second on a map of their own (160 km, 256 texels): how much
  tower, its top, how much anvil. The outline is pushed about by smooth 3D noise, differently at each height; the
  middle is black underneath because of the kilometres above it, and the flanks are lit from the side.
- **Altocumulus and cirrus** are too thin to march: each is worked out once a ray, where it crosses, and laid in when
  the march has come that far. The length inside is measured from the eye, so flying through one has no edge.
- **Shade**: a 320-square map of how much sun comes through, on the ground round the eye, fine near it and reaching the
  horizon. `csmSun` (`csm.ts`) reads it, so everything that knows a tree's shadow knows a cloud's. It costs each lit
  material a texture unit: **the ground now uses 15 of 16**. While it is there the sun lamp is the sun above the
  cloud; the sky's own light goes grey by `overcast` (`relations.ts`).
- **Mirrors, probes and the environment map** see a panorama of 256 x 96, an eighth of it renewed a frame, laid over
  the dome (`sky.ts` `uAround`).
- **Rain under a storm** (`shafts` in `clouds.ts`) is seen from outside as grey columns from the cloud's floor to the
  ground, in bundles a kilometre or so across that trail downwind. How much falls is the fourth channel of the storm
  map. 16 steps from 1.5 km out, and none at all while no storm rains; nearer than that the drops and the haze show it.
- **A storm's floor** hangs in shelves up to 420 m deep, the hollows between them darker.
- **Edges** come in over 45 m on top and 130 m underneath, and never faster than the march steps.
- **Light.** Four octaves of scattering, each deeper and less directed; a forward and a backward lobe; the sky's light
  and the sun's by how much cloud is above, as one over its depth, so thick cloud is grey underneath and rims are
  bright; the ground's from below. The units are the sky dome's, linear, and the frame's tone curve is the only one.
  Far cloud goes into the dome's own colour in that direction. With the sun low the sky's light has the colour of the
  whole sky, not of its red rim (`dome` in `daylight`), or a winter evening's deck comes out brown.
- **Trace** at a quarter of the frame each way, **resolve** at half: each frame brings one texel of four, the
  rest are moved from the last picture to where the cloud has gone, held to the mean of what is about them now and 1.6
  times how far that strays, weighed smoothly round the point itself. Held to the least and greatest round a traced
  texel, the sky over the horizon broke into squares while the weather turned.
- **Laid over the dome inside the scene**, at the far plane, after what is solid. Roofs and leaves cut it with
  the frame's own edge and no low-resolution depth is involved. Glass and rain draw over it.
- **`CloudVeilPass`** draws the cloud between a flying eye and the ground. It runs only up there.
- The veil needs a depth it can read, so the logarithmic fallback has none. Painted styles keep their own sky.

**Rain and snow** lean along the wind there is (`visuals/weather.ts`): how far they have come is added up each frame, so a
wind that turns does not throw them aside.

**Trees, grass and crops** move with the same wind (`visuals/breeze.ts`): as their knobs set them on a clear day, 2.4 times that
at most, turning over most of a minute. Water still has a wind of its own (`WATER_WIND_DEG`).

**Lightning** (`weather/lightning.ts` when and where, `visuals/lightning.ts` what is seen and heard) comes from the cells' own
flash rate. Three in ten go to the ground with a bolt. The cloud lights up round the stroke in the march itself, the
ground through the ambient lamp, and thunder is made up sample by sample: it comes at 340 m a second, a crack close
by, a long dull roll from afar, nothing past 18 km. Never two flashes within 0.7 s, whatever the storm (`REST`: more than
three a second can bring on a seizure), none at all where the system asks for reduced motion, and never within 250 m of
the player. `LIGHTNING` is its knob.

**Cost.** The cloud passes alone, 40 at a time and waiting for the chip, 2226 x 1078 (2.4 million pixels),
WebGL, Rich's Mac, another page open on the same chip:

| Detail | steps, light steps, size | looking up into cumulus | level | stratus |
|---|---|---|---|---|
| ultra | 80, 6, 0.5 | 1.9 ms | | |
| high | 56, 5, 0.5 | 1.3 ms | 1.3 ms | 1.7 ms |
| medium | 44, 4, 0.4 | 0.9 ms | | |
| low | 32, 3, 0.3 | 0.6 ms | | |

That was with cumulus and stratus alone. Measured again with everything in, at 1269 x 613 on High with other pages busy
on the same chip (which runs slower for a small picture, so these do not compare with the table): clear 1.5 ms,
overcast 0.7, under a storm 1.6, a storm 24 km off 1.5.

**Not measured on a graphics chip since the shapes were remade**, nor ever at 2000 x 1200, nor the veil's cost aloft.
Texture reads counted instead, for one traced texel (a sixteenth of the frame's pixels), mean and most:

| | before | now |
|---|---|---|
| clear, looking up | 120, 657 | 104, 529 |
| cloudy | 226, 847 | 235, 973 |
| overcast | 327, 727 | 405, 994 |
| storm | 329, 1383 | 268, 991 |
| clear, level | 67, 608 | 59, 561 |

The resolve reads what it did, 20 or so a texel, now all filtered. The shade map reads 25 a texel when
clear (18 before), 103 under a storm (97); the panorama 247 under an overcast (180), and otherwise what it did or less.
WebGPU drew the same pictures with an empty `gl.errors` before that; not looked at since.

## What is left, in order

1. **Real weather outside the United States**: airport reports exist worldwide in the same archive, but nothing here finds the
   nearest one abroad; a forecast there needs Open-Meteo, paid or hosted.
2. **Effects**: hail.

**Against photographs** (Wikimedia Commons, looked at only), beside ours in the software renderer with the sun at the
photograph's height, worked out from its place and time:

- *Thunderhead, Jena, July, sun 2.0 degrees.* Ours has the tower, the flat anvil blown far out to one side and the warm
  light on the sunward face. The photograph's anvil has a crisp upper rim, fibres fanning out underneath and a shaded
  underside; ours is an even sheet. Its sky is slate blue, ours pink all round.
- *Overcast, New Jersey, January, sun 2.4 degrees.* Both a shut, nearly even deck with faint streaks. The photograph is
  blue-grey, ours a neutral grey, a little mauve low down (some of that is the camera's white balance), and darker.
- *Broken stratocumulus, London, March, sun 42 degrees.* Ours has the banks, the gaps and the bright rims. The
  photograph's undersides are far darker and mottled, its edges torn finer, its gaps a deeper blue.
- *Fair-weather cumulus, Brest, April, hour unknown.* Ours has the flat grey floors, bright rims and mixed sizes. The
  photograph has more small scraps, crisper lumps, and less cirrus.

**Wet ground.** What drinks water darkens and has little or no film to shine (`userData.soaks`: 1 for soil and turf, 0.7 for
concrete flags); asphalt takes all of it. A pool gives back the sky there is and no more (`WET_REFLECT` 1). The cube the puddles and
cars mirror (`visuals/carProbe.ts`) is taken again when the sky changes, also where it is held.

Known faults: falling rain shows in front of the cloud when flying inside a raining storm, and stops at the horizon
line; distant cloud shows faint bands to an eye among the clouds; the first frames of a page show no cloud until its
noise is made; the simulation's cloud cover has been held to the climate's rain and temperature, not to its cloud.
