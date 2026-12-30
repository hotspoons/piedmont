# Regions: how nature looks where

Status, 30 December 2026: a design. Nothing here is built unless its line says so.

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
- **Rock on slopes is not in the engine.** `rock` and `cuts` of the bake are not read (`LEFT` in
  `engine/src/part.rs`). The TypeScript game puts boulders on every cut face, from 31 degrees, and on every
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

`rust/crates/engine/data/regions/<id>.json`. What a file leaves out comes from the level above.

```json
{
  "id": "coastal-plain", "kind": "ground", "name": "Atlantic coastal plain",
  "rock": ["sand"],
  "bed": {
    "rocky": 0.0,
    "mud":    { "dark": "#2e2620", "light": "#5a5048" },
    "sand":   { "dark": "#5a3420", "light": "#8f5a38" },
    "stones": 0.02
  }
}
```

- `kind`: region, climate or ground. `in`: the level above. `climate`: a region's climate.
- `where`: boxes of latitude and longitude, for a region.
- `rock`: which of the bake's rock types mean this ground.
- `bed`: colours of mud, sand, gravel and rock; `rocky`, how much of the measured roughness counts, 0 to 1;
  `stones`, how many lie in it against today's number.
- `shore`, `soil`: colours. The shore draws on the same colours of mud and sand as the beds (`shore_soil`).
- `rock`-on-slopes: `slope`, the least in degrees (45), and its colour.
- `plants`: species by share, for woods, streets and low growth.

The colours above show the form. The real ones are chosen from pictures.

## Which ground a stream runs on

1. Its own `rock`, where the bake wrote one: `sand` is coastal plain, any hard rock is piedmont.
2. Else the geology units of the map, which all 16 maps list without places: if nearly all are soft, or
   nearly all hard, that is the ground of the whole map.
3. Else none: the region decides, and the general file has no rocks in a bed of unknown ground.

A map near the fall line whose streams have no rock of their own ends at 3. To do better it needs the
borders of the physiographic provinces, a source that is not fetched yet.

The bake wrote `bed` and `rough` with its guess of 0.8 in them, so where a stream has no rock the game takes
that guess out again: roughness is scaled anew, and gravel or rocky becomes what the ground says.

## What the bake writes

Unchanged in form. From now on `water.py` says nothing of the rock where it does not know, and does not count
it as rocky. A service that does not answer, or an odd answer, is the same as not knowing: it never stops a bake,
and the report says for how many streams it was so.

## How a game changes it

- Files in the map's or the game's own folder, read as those of the engine and laid over them.
- A bad file or field is left out with a message that names it; the level above stands in.
- Painting in the editor is an area with a ground or with single fields. It is stored with the map's edits.

## Rock on slopes

- Only where the ground is steeper than 45 degrees.
- None at an interchange: not near a motorway, a trunk road or their ramps, however steep the fill.
- What OpenStreetMap marks as rock (`natural=bare_rock`, `cliff`, `scree`, `rock`, `stone`) stays, at any slope.
- Soft ground has a bank of earth there and no boulders.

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
