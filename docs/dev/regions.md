# Regions: how nature looks where

Status, 30 December 2026: the files, the lookup and the stream beds are written (`engine/src/regions.rs`), and the bake's side of them.
So is rock on slopes (`engine/src/outcrops.rs`). Shore and soil, plants, files of a game and painting are a design so far.

Nature looks by rules that hold for a region, never by hand for one map. The rules are data files that the
game reads, so a change of colour needs no new bake. The bake writes what was measured or mapped and says
"unknown" where it does not know.

## How it is now

Read in the code and counted on the 16 baked maps of 29 December 2026.

- **Unknown rock counts as rocky.** `_rock_at` (`bake/piedmont_bake/water.py`) gives 0.8 of full rockiness
  when there is no answer about the geology, against 0.25 on sand. Four maps have measured streams and no
  rock for any of them, some 501 km: 310 km came out as gravel, 22 km rocky, 170 km muddy and none sandy. On
  a coastal plain map that has its geology, all 100 km are sandy or muddy.
- **The Potomac Group is not taken for rock.** `rock_type` calls every Potomac unit in the largest map `sand`.
  What is lost is the difference between its clay and its sand: both are `sand`.
- `rock_type` counts words. A few metasiltstones come out as `sand`, because "silt" is in their name.
- Ten maps have no measured channels. The engine draws no bed for those streams, and no rule here changes
  that; they need `water.py` run again.
- **The engine** paints a bed by one of four kinds (mud, sand, gravel, rock) in fixed colours
  (`render/src/shaders/bed.wgsl`) and lays stones by the same kind (`view/src/props.rs`, `rocks`).
- **Rock on slopes** was not in the engine; `cuts` of the bake is still not read. The TypeScript game puts boulders on every cut face, from 31 degrees, and on every
  outcrop, from 40. Of 860 outcrops, 446 have a mean slope under 45 degrees or none written.
- Trees are chosen by seven regions in code (`view/src/trees/species.rs`), told apart by latitude and longitude.

## The levels

Three things decide, each a tree of its own, from the general to the exact:

| Tree | Levels | Sets |
|---|---|---|
| region | general, US, mid-Atlantic | anything; the general file sets everything |
| climate | humid subtropical, ... | plants by share, litter, how green |
| ground | coastal plain, piedmont, ... | beds, shore, soil, rock |

A region names its climate, so several regions share one climate file. The ground is found for each stream
or place, because one map can have both sides of the fall line.

A value is looked up field by field. The first that has it wins:

1. what somebody painted in the editor
2. what the game sets
3. what a plugin sets
4. the ground
5. the climate
6. the region, then the one above it, up to the general one

Within 2 and 3 the more exact file wins too. The general file has every field, so a lookup always ends.

## One file each

`rust/crates/engine/data/regions/<id>.json`, and its name in `FILES` of `regions.rs`. What a file leaves out comes from the level above.

```json
{
  "id": "coastal-plain", "kind": "ground", "in": "us", "name": "Coastal plain",
  "rock": ["sand"], "province": ["COASTAL PLAIN"],
  "bed": {
    "rocky": 0.25, "stones": 0.1,
    "sand": { "dark": "#43362a", "light": "#6d5c49", "stain": "#654838", "stained": 0.6, "grayed": 0.5, "grain": 0.7 }
  }
}
```

- `kind`: region, climate or ground. `in`: the level above. `climate`: a region's climate.
- `where`: boxes of latitude and longitude, for a region.
- `rock`, `province`: which of the bake's rock types, and which provinces, mean this ground.
- `bed`: for `mud`, `sand`, `gravel` and `rock` a `dark` and a `light` colour that it varies between, and a `stain` that
  lies on its dry bank in patches, `stained` 0 to 1 of the way, in one stretch of 5 to 20 m more and in the next less.
  `grayed`: how gray it goes under water, just above it, and in the stretches with little stain. `grain`: how much of a grain it
  has close up. `rocky`: how much of the measured roughness counts, 0 to 1.
  `stones`: how many lie in it against the usual number.
- `shore`, `soil`: colours. The shore draws on the same colours of mud and sand as the beds (`shore_soil`).
- `slope`: `from`, the least in degrees at which a steep place is rock (45), and `many`, how many stones it has against the usual.
  Their colour is that of the ground's rock bed.
- `plants`: species by share, for woods, streets and low growth.


## Which ground a stream runs on

1. Its own `rock`, where the bake wrote one: `sand` is coastal plain, any hard rock is piedmont. A rock that no
   ground names keeps what the bake made of it.
2. Else the geology units of the map, which are listed without places: where nine in ten of them, and at least three,
   mean one ground, that is the ground of the whole map.
3. Else the physiographic province (below).
4. Else none: the region decides, and the general file lets no more roughness count than sand does.

The bake wrote `bed` and `rough` with its guess of 0.8 in them, so where a stream has no rock the game takes
that guess out again (`Wet::settle`): roughness is scaled anew, and gravel or rocky becomes what the ground says. What
nobody knows never makes a bed rockier than the bake had it.

A map shows eight sorts of ground at most; the shaders read their colours from `beds` in `frame.wgsl`.

### The provinces

`engine/data/provinces.txt`, made by `bake/scripts/provinces.py` from the whole national file, so that any new map has it.

> U.S. Geological Survey, Physiographic divisions of the conterminous U.S. (Fenneman and Johnson 1946), doi 10.5066/P9B1S3K8; the record states no licence; access
> constraints: None; used as a US government work.

- It is drawn at 1:7,000,000, and its makers say it is for broad overviews. A border can be off by kilometres. So it only stands
  in for what is not known better, and it is kept as squares of about 4 km.
- There is no line at which the look switches. Over some 6 km to each side of a border one ground goes over into the other in
  quarters: colours, roughness and stones. One stream has one look along all of its length.
- It has the lower 48 states only. Alaska, Hawaii and everywhere else go on with the region. So does a game without the file.

## What the bake writes

`water.py` counts ground that nobody knows as it counts sand, 0.25, and writes how much it counted as `rocky` beside
`rough`. A map without `rocky` is an older one, and there the game takes 0.8 for unknown. A service that does not answer, or an odd answer, is the same as not knowing: it never stops a bake,
and `unknown_rock` in the summary of `water.json` says for how many streams it was so.

## How a game changes it

- `regions` in a map's manifest: a list of files as those of the engine, laid over them as a plugin's are. This works.
- A game's own files go before those (`By::Game`). The lookup knows them, but nothing hands them over yet.
- A bad file or field is left out with a message that names it; the level above stands in.
- Painting in the editor is an area with a ground or with single fields. It is stored with the map's edits.

## Rock on slopes

- Only where it is steeper than 45 degrees. The game looks at the ground it draws, post by post (`Slopes`), so woods and gorges have it too
  and no map needs another bake; a slope is at least 4 m high there, or every brook's bank would count. The places the bake lists
  (`rock.polygons`: open ground and road cuts, none of it in the woods) count by their mean slope, and one without a slope has none.
- None on what people made (`Plan::made`): within 15 m of a road, a drive or a railway, 20 m of a house, 25 m of a car park, or on land
  where one digs, builds or dumps. So the walls of terraces and car parks have none, and neither have road cuts, even real ones:
  mark those in OpenStreetMap.
- None past what was surveyed, where the ground has a step at the border.
- None at an interchange (`Plan::interchange`): not within 60 m of a ramp or a bridge, nor 25 m of a motorway or a trunk road, however
  steep the fill. The stones of a stream keep to that too.
- What OpenStreetMap marks as rock (`natural=bare_rock`, `cliff`, `scree`, `rock`, `stone`) stays, at any slope and in any place but on
  a pavement or in a house. The bake writes it as `marked`; no map baked before 30 December 2026 has any.
- Soft ground has a bank of earth there and no boulders.

## Maps that need their streams measured

These ten have no measured channels. In a data folder with the whole bake of the map (`site.json`, `osm.geojson` and the
height rasters, not only `web`), from `bake/`:

```sh
for m in annapolis-md chesterfield-rd columbia-md crofton-md crofton-rd450 \
         crownsville-md dc-core dc-core-rd ellicott-city-md patapsco-river-md; do
  .venv/bin/python -m piedmont_bake waterways $m --stage /tmp/water &&
  .venv/bin/python -m piedmont_bake waterways $m --install /tmp/water
done
```

`--stage` measures and touches nothing; `--install` puts it in and keeps the old water in `/tmp/water/<map>/was-<time>`, which
`--restore /tmp/water` puts back. Not tried on these maps: their rasters were not at hand when this was written.

## Tests

- Lookup: each level wins over the next, a missing field and a missing file fall through, a bad file is left out.
- Beds: made-up streams on known, unknown and mixed ground, and the streams of a real map.
- Rock: made-up slopes on both sides of 45 degrees, an interchange with steep fills, a marked rock on flat ground,
  and a real interchange.

## Order

1. The files, the lookup and the stream beds.
2. The bake's `_rock_at`.
3. Rock on slopes.
4. Shore and soil, then plants: the seven regions of `species.rs` become files.
5. Painting in the editor.
