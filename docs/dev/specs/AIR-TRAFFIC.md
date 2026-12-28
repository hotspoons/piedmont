# Air traffic: aircraft over every map, simulated or live

**Status, 2026-12-28:** built: a simulation from the real airports round a map, live positions through our own server,
78 aircraft shapes from one table, lamps, contrails. Not built: history of a past day, ships, sound.

Rich asked for the jets and planes a flight radar would show, over several hundred miles, flying in and out of the
airports, with the right types as far as possible. No map gets anything of its own: everything follows from a latitude,
a longitude and a time.

## Sources tried (few requests, 2026-12-28)

What is marked *not verified* was not on a page that answered; it is from memory.

**Live positions (ADS-B).** Radius limit is 250 nautical miles (463 km, 288 miles) at both that work.

| Source | Answered | Terms | Limits | Browser may ask it (CORS) |
|---|---|---|---|---|
| [adsb.lol](https://www.adsb.lol/) `/v2/point/{lat}/{lon}/{nm}` | yes, 428 aircraft, 218 KB | ODbL 1.0: name it | 500 questions a day for an address without a key, 1,000 with a free one, 7,200 for who feeds it | no |
| [adsb.fi](https://adsb.fi/) `/api/v3/lat/../lon/../dist/250` | yes, 421 aircraft | personal and non-commercial, name it with a link | one a second | no |
| [OpenSky](https://opensky-network.org/) `/api/states/all` | yes | research and non-commercial (not verified) | 400 credits a day | only its own pages; and it gives no aircraft type |
| airplanes.live | 403 | now wants a key | | yes |
| ADSB One | 403 | | | |

Taken: adsb.lol first, adsb.fi as the other setting. Both show what the big sites leave out: military and private
aircraft are in the answer, with flags (`dbFlags`: 1 military, 4 and 8 for owners who asked for privacy). The server
drops callsign and registration of those owners.

**A past day.** adsb.lol puts each whole day of the world on GitHub (`adsblol/globe_history_2026`, ODbL). One day is
about 3.5 GB, far too much for a page. A bake step could cut one day round one map out of it; it is not built.

**Ships (AIS).** No free source for US harbours without an account. aisstream.io closes on 31 December 2026 and gives no
new keys. AISHub wants a receiver in return. Finland's Digitraffic answers without a key, but only for the Baltic.
MarineCadastre has US history as large files (not verified). So ships wait.

**Airports and runways.** [OurAirports](https://ourairports.com/data/): two tables, public domain, both ends of each
runway with height and displaced threshold.

**Types.** Reports carry the ICAO type designator (`B738`). `flights/kinds.ts` maps those to our shapes by hand.

## The parts

| Part | Where |
|---|---|
| the airfields round a map | `bake/piedmont_bake/airports.py` writes `web/airports.json`; every bake and `refresh` do it |
| the question to the source | `services/worldeditor/flights.mjs`, `GET /api/flights?lat=&lon=` |
| kinds, tracks, the two providers | `apps/game/src/flights/` (no three.js but in `traffic.ts`) |
| shapes, shaders, drawing | `apps/game/src/visuals/aircraft.ts`, `flightshaders.ts`, `flights.ts` |
| the sheet of all types | `apps/game/aircraft.html?view=side`, also `front`, `top`, `three`; `&kinds=b738,a388`, `&night=1` |

**Live.** A browser may not ask the sources itself, so the server asks, once for everybody who looks at the same place
(places are rounded to a quarter of a degree), at least 30 seconds apart, and slower when the day's share runs low. The
page shows the traffic one question behind, so nearly always between two reports: a curve through both, with their speeds.
When reports stop it flies on from the last one, the turn dying out in seconds and the climb in under a minute. Altitudes
are pressure altitudes, corrected by the median altimeter setting of the aircraft that are low. The page backs off when
nothing answers, and the simulation flies meanwhile.

**Simulated.** A function of place and time alone, so the clock may jump. Airports send and receive by their size, whether
airlines use them, and the hour; into the wind; on the real runways, with a three-degree approach. Types follow the size
of the field. Overflights cross high up. It is plausible traffic, not a timetable.

**When.** Live is the traffic of this moment. It is shown while the wanted moment is within ten minutes of now. The
wanted moment follows the choice real weather has (`WEATHER_WHEN`): *current*, or the world's own date and time. At
any other date it is simulated.

**Shapes.** `kinds.ts` holds the measures: length, span, height, body, wing, engines, tail, gear. `aircraft.ts` builds any
row of it. A designator nobody mapped gets a stand-in by its ADS-B size class: light, business jet, A320, 757, 777,
fighter, helicopter, glider. An unknown type is labelled by its designator, not by its stand-in's name. Colours are plain;
no airline's logo is drawn. A new type is one row.

**Drawing.** Each kind is one instanced mesh. Under about a dozen pixels an aircraft is three soft strokes, then a point
with its lamps. Beyond 95 km depth is pulled in so nothing is cut by the far plane. Clouds in front hide it. Contrails
stand where the air at that height is colder than -41 degrees, long where there is cirrus already.

## Settings

`FLIGHTS` (0 none, 1 simulated, 2 live), `FLIGHTS_AMOUNT`, `FLIGHTS_CONTRAILS`, `FLIGHTS_MAP` in the *weather* section of
the tuning panel. The same choice is in the pause menu and in a world's Look (`look.flights`). The server's source is
`flights.source` in its settings: `adsb.lol`, `adsb.fi` or `off`.

## Left

- A published world has no `/api/flights`, so *Live* is the simulation there. It needs a small worker with a cache.
- One address has 500 questions a day at adsb.lol. One place watched all day at 30 seconds would need 2,880, so the server
  slows down. A free key, or feeding them, lifts it.
- One real day baked for a map; ships; sound (the bank has no jet).
- Taxiing and gates: aircraft appear at the runway and leave after it when simulated.
