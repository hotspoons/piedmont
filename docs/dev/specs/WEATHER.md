# Weather: one state, two sources, clouds with height

**Status, 2026-12-26:** milestone 1. Cumulus and stratus are marched on screen from hand-written states
(`TRIAL_SKIES`). The providers, the other cloud kinds, the effects on the ground and the controls are not
built. Each section says which.

Rich asked for a regional weather system like GTA 6's: many kinds of cloud with height that can be flown
through, storms seen coming, and real weather for the map, now, in the past or forecast. No map gets
anything of its own: everything here follows from a latitude, a longitude and a time.

## The state (`apps/game/src/weather/`, no three.js)

Built now: `state.ts` with `Air` (temperature, dew point, pressure, the wind that carries the cloud) and its
`CloudLayer`s (kind, cover, base, top, extinction). Planned, one interface for both providers:

```
interface WeatherProvider {
  prepare(place, time): Promise<void>      // may fetch; never awaited by a frame
  at(x, z, time): Air                      // always answers, from what it holds
  cells(time): RainCell[]                  // where it rains, how hard, how tall, how old
}
```

`Air` grows wind by height, rain rate and kind, visibility, CAPE and lightning rate. Hours are interpolated;
cloud cover and rain are advected by the wind between them and not cross-faded, so a shower crosses the map.

What a layer is follows from the air, by known relations, never from a table per map:

| From | Comes |
|---|---|
| temperature less dew point | cumulus base, 125 m a degree (Espy; built, `condensationHeight`) |
| CAPE and the freezing level | how far cumulus towers; anvil where it meets the tropopause |
| low cloud, humid, stable or a low boundary layer | stratus; broken by daytime heating to stratocumulus |
| cover at the middle and high levels | altocumulus, cirrus; their drift from the wind up there |
| rain rate, temperature at the ground and at 850 hPa | rain, sleet, snow or ice |
| visibility and humidity | haze and fog |

**Simulated** (not built): seeded. Monthly normals for the place give the mean and the spread of temperature,
humidity, wind and pressure; fronts cross on the steering wind; convective cells are born where there is
CAPE, grow, rain out and die within the hour on a region several times the map. The normals are to be a small
bake step in the manner of `nightsky.py` (NASA POWER, which that already reads), so it works offline.

**Real** (not built): model fields from Open-Meteo, rain placed by radar. Any failure, or no network, leaves
the simulation running, started from the last real air there was.

**The five old choices** (`clear`, `rain`, `sleet`, `snow`, `ice`) become named states behind the same
`WEATHER` knob, so levels, missions and `tuning.json` keep working. Today they work as before, and the cloud
does not follow them yet.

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

**Order.** Model fields: Open-Meteo, then the simulation. Rain: IEM in the United States, RainViewer elsewhere
and only for now, then cells placed by the model's rain rate. NWS observations nudge the first hour in the US.

**Open-Meteo is free for non-commercial use only.** A deployment that sells anything has to pay for it, host
it (AGPL), or go without. So the real provider has a switch, and the design holds with the simulation alone.

**Privacy.** Coordinates rounded to 0.05 degrees, and a time. But a page's `fetch` also sends its own address
in `Origin`, and a deployment's address may hold a person's name. The provider therefore fetches from a worker
made from a `data:` URL: its origin is opaque, the header reads `Origin: null`, and there is no referrer. Tried
in Chrome against Open-Meteo: 200. The sources still see the player's network address, as any site does, so
real weather is off until somebody chooses it.

## Drawing it (`apps/game/src/visuals/clouds.ts`; built for cumulus and stratus)

- **Shapes** (`weather/noise.ts`, made in a worker once a page): a 48 km map of where cloud stands, ranked so
  that its top 34 % is 34 % of it; a 128-cubed block of lumps that is taken away from that; a 32-cubed one for
  the edges with a swirl to pull them by. All tile, and one wind offset carries them. Because the noise eats
  into the body, the sky is somewhat less covered than the state says; to be calibrated with the providers.
- **Edges.** What the noise leaves is squared, so a rim comes in from nothing over a hundred metres or two and
  the sky shows through it.
- **Light.** Four octaves of scattering, each deeper and less directed; a forward and a backward lobe; the
  sky's light by height and depth; the ground's from below. The units are the sky dome's, linear, and the
  frame's tone curve is the only one. Far cloud goes into the dome's own colour in that direction.
- **Trace** at a quarter of the frame each way, **resolve** at half: each frame brings one texel of four, the
  rest are moved from the last picture to where the cloud has gone.
- **Laid over the dome inside the scene**, at the far plane, after what is solid. Roofs and leaves cut it with
  the frame's own edge and no low-resolution depth is involved. Glass and rain draw over it.
- **`CloudVeilPass`** draws the cloud between a flying eye and the ground. It runs only up there.
- The veil needs a depth it can read, so the logarithmic fallback has none. Painted styles keep their own sky.

**Cost.** The cloud passes alone, 40 at a time and waiting for the chip, 2226 x 1078 (2.4 million pixels),
WebGL, Rich's Mac, another page open on the same chip:

| Detail | steps, light steps, size | looking up into cumulus | level | stratus |
|---|---|---|---|---|
| ultra | 80, 6, 0.5 | 1.9 ms | | |
| high | 56, 5, 0.5 | 1.3 ms | 1.3 ms | 1.7 ms |
| medium | 44, 4, 0.4 | 0.9 ms | | |
| low | 32, 3, 0.3 | 0.6 ms | | |

The veil's cost aloft is not in these. WebGPU draws the same picture with an empty `gl.errors`; its timestamps
cannot split these passes, because the chip runs them over one another.

## What is left, in order

1. **Cloud light on the world**: a shadow map of the layers, read by the sun's own shadow lookup (`csm.ts`),
   and the sun and sky dimmed by the cover overhead. Until then the ground is sunny under a stratus deck. With it,
   a small panorama of the clouds for mirrors, probes and the environment map, which see none now.
2. **The state and the simulated provider**, and the five old choices as states.
3. **The other kinds**: congestus and cumulonimbus with anvil, stratocumulus, altocumulus, cirrus. The renderer
   takes one heap and one sheet today and needs a cell map from the provider for storms.
4. **The real provider**: Open-Meteo, then radar cells.
5. **Effects**: haze, rain and snow by the wind, wet and drying roads, sway, lightning and thunder, rain shafts.
6. **Controls** beside the clock and in the editor, saved; credits in `world/attribution.ts`.

Known faults: distant cloud shows its steps as faint bands to an eye among the clouds; the tops of small
clouds can look drawn upward.
