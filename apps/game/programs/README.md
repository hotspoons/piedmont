# programs/

What turns a world into a game. One file per game, default-exporting `defineGame({ setup, update })`.

These are edited in the **Program** tab of the editor, which type-checks them in the browser against
the declarations in `src/generated/program-types.json` — regenerate that with
`node scripts/gen-program-types.mjs` after changing the API in `src/program.ts`, or the editor will
tell you a method you just added does not exist.

## Start here

`skeleton.ts` is the starting point Rich asked for (2026-09-29): *"a more comprehensive skeleton
project with things that depend on map specific assets either auto-discovered or example sections
commented out or both. Prefer both."*

It is both. Every section asks the world what it has — `api.races.ids()`, `api.traffic.ids()`,
`api.stunts.ids()`, `api.placements()` — and does nothing when the answer is nothing, so **a world
with no traffic zones has its traffic left alone**. Under each is a commented example with a real id
in it, for when you know what you want rather than what happens to be there.

Copy it, rename it, cut what you do not need.

## Games that come with the engine

A program here with `anywhere: true`, a `title` and an `about` is built into the page
(`src/game/session/builtin.ts`) and offered under **Games** in the Escape menu on every world, with no editor behind
it. `#<world>?game=<id>` opens one, and a level names one as `builtin/<id>.ts`.

## The rule worth keeping

**Nothing may assume the map has anything.** A program is written once and dropped onto a dozen
worlds; the one that assumes a stage exists is the one that breaks on eleven of them. Ask, and do
nothing gracefully.

## What the API reaches

| what | how | where it comes from |
| --- | --- | --- |
| races | `api.races.ids()`, `.get(id)`, `.start(id)`, `.abandon()`, `.state()` | the Races mode — `courses.json` |
| traffic | `api.traffic.ids()`, `.density(id)`, `.set(id, d, { over })`, `.at(x, y)` | the Traffic mode — `zones.json` |
| stunts | `api.stunts.ids()`, `.show(id, on)`, `.visible(id)`, `.where(id)` | the Stunts mode — `stunts.json` |
| placements | `api.placed(id)`, `api.placedWith(tag)`, `api.placements()` | the Place mode — `placements.json` |
| people | `api.npcs.add/find/list/tell/say/place/on`, `api.health`, `api.fight` | the People mode — `people.json`; `scuffle.ts` is the example |
| magic, weapons, pick-ups | `api.magic`, `api.weapons`, `api.pickups` | the Pick-ups mode — `pickups.json`; `lamplighters.ts` is the example |
| places by rule | `api.places.find/several/along/at` | the map: a game with no coordinates in it |
| vehicles of your own | `api.vehicles.define(def, hooks)`, `.hook`, `.movement`, `.ride`, `.list` | docs/guide/vehicles.md; `springer.ts` is the example |
| ways of getting about | `api.modes` | docs/dev/modes.md |
| the D-pad, and menus | `api.ui.on('up', fn, { key })`, `api.ui.menu({ title, items, pick })` | the game's own: the engine binds nothing there; `skeleton.ts` has one |
| physics | `api.physics.explode/impulse/break/ray/profile` | the Rapier world, when one is running |
| sound | `api.audio.play(slot, { at, gain })`, `.loop(slot)`, `.override(slot, clips)`, `.slots()` | the sound bank — `public/sounds`, docs/dev/specs/SOUNDS.md |
| winnings | `api.score.currency('$')`, `.add(amount, label)`, `.set(amount, label?)`, `.get()`, `.lines()` | the run's score, which the HUD and the finish screen show |
| the end | `api.finish({ outcome, title, text, winnings, stats, show, model, screen })`, `api.win/lose(text)`, `api.on('finish', r => …)` | the finish screen — docs/dev/specs/GAME-MODE.md, "Finishing" |
| the world | `api.world`, `api.actors` | the ECS itself, for anything the above cannot say |

A race starts on its own when the player drives into its ring; `api.races.start(id)` is for starting
one without that.

## What you can import

The editor resolves these, so the types of everything the API hands back are completable:

```ts
import { defineGame, type GameApi } from '@apex/program'
import { clock, type Course, type Gate } from '@apex/races'     // what `api.races.get` returns
import { type RaceState } from '@apex/racerun'                   // what `api.races.state` returns
import { levelOf, vehiclesPerKm, type Zone } from '@apex/zones'  // traffic zones
import { type StuntFixture } from '@apex/stunts'                 // loops and corkscrews
import { shares, type TrafficSetDoc } from '@apex/trafficsets'   // which vehicles the traffic is
import { type VehicleDoc } from '@apex/vehicles'
import { query, Transform, Vehicle } from '@apex/actors'         // the ECS, for everything else
```
