# Spells, weapons in the hand, pick-ups and places

What people cast, shoot and find, in `apps/game/src/game/powers/`, and the map by rule in
`game/session/places.ts`. How to use it: [the guide page](../guide/magic.md).

| Module | Role |
|---|---|
| `powers/spells.ts` | pure: a spell as a row, the presets, `resolveSpell`, `validateSpell` |
| `powers/powers.ts` | pure: who holds what, casting, shooting, everything in the air, the events |
| `powers/pickups.ts` | pure: the document (`pickups.json`), and the rule for taking one |
| `powers/powersmesh.ts` | the drawing: nine instanced batches, whatever is going on |
| `powers/armout.ts` | a gun held out of a vehicle: the arm, its muzzle, and `sidearm`, who is lent one |
| `powers/powerslayer.ts` | the viewer's end: aim, keys, sounds, the HUD's row, opening and placing a level's pick-ups |
| `session/powersapi.ts` | `api.magic`, `api.weapons`, `api.pickups` |
| `session/places.ts`, `siteplaces.ts` | `api.places`, and the open world's answers to it |

The editor's side is `editor/author/pickupmode.ts`; `pickup_add` in the service writes the same document.
The words both share are in `services/worldeditor/vocab.mjs`, and a test checks that they agree.

## How it hangs together

`Powers` stands on the crowd ([people.md](people.md)): `new Powers(crowd, field)` sets `crowd.powers`. The
player is one more holder, under the same rules as everybody else. People are hurt through
`crowd.hurt`, so guards, teams, wards and knock-outs work as they do for a fist.

Everything that is not a person is behind `Field`: `block` (how far a flight is clear), `knock` (a small hit),
`bang` (a burst) and `shove`. `main.ts` answers it from Rapier, the parked cars and the props. `NO_FIELD` is the
flat field of a dry run.

A spell does one of eight things, `SPELL_DOES`. The eighth, `call`, does nothing in the engine: it takes its
cost and emits `cast`. A game's own spell is a `call` and a listener. Add a ninth only when several games
would want it.

Two hooks outside the folder:

- `Fighter.ward` takes harm before health does, in `fight.ts`.
- `Fighter.quick` is a factor on pace. For the player it goes through `Intent.quick` in `modes/motion.ts`.

## People who cast or shoot

`brain.battle` asks `Powers.ranged()` before it closes in. A caster gathers for 0.55 s (`charge`, with a glow),
at most `aimers` do so at one target, and each rests between. What they throw passes through their own side.
A person with a spell and no foe in reach walks up like anybody else.

## A frame

`PowersLayer.hands` takes the keys, `PeopleLayer.step` moves the crowd, `PowersLayer.step` moves what flies and
sees what is taken, then the program ticks and hears it. In the car or the air the player still casts, from the
middle of the view.

Batches are built when the first spell, weapon or pick-up arrives, and their shaders compiled then in the
background. `piedmont.powers.powers.stats` has the milliseconds and the number of shots.

## Out of the window

A vehicle with no weapons of its own has its driver's. `gunSeat` in `main.ts` says what the gun is held out of: a
car's window (a car off the street, which `armCar` never saw) or a rider's own left arm (`Figure.aboard`).
`tickArm` runs before the look is read, since the look is the aim while it is out; `placeArm` after the camera
is placed, since the arm points where the view does. The round leaves from the drawn muzzle (`Powers.fire`'s `hand`).
In a car, `ArmOut` draws the arm: over the sill for what is ahead, behind or to the left, over the roof for the right.

What is in the hand fires, under its own rules. With nothing there `Powers.lend` gives a gun that does not run out and
`putBack` takes it away with the seat. Which one: the program's `api.weapons.sidearm`, else the `DRIVER_GUN`
knob, else the world's `look.arms.hand`, else none. `look.arms` is checked in `services/worldeditor/worlds.mjs` and
copied by `Store.applyLook`, like `look.modes`.

Shots by the player, from here or from any mounted gun, go through `gunfire` in `main.ts`: passers-by within 38 m run
(`Passersby.alarm`) and drivers within 45 m hurry off (`TrafficLayer.startle`).

## Places

`Places` picks by rule from what a `PlacesHost` tells it: the roads, the flat roofs, the ground, the nearest road's
edge, and whether a building or water is in the way. A seeded generator makes the same picks for the same seed. The first
question about roads walks them all once and keeps a stop every few metres. With no host there is `TOWN`, a
made-up town, so a dry run of a program that uses places still has somewhere to be.

A roof counts when it is flat and over 90 m², and its height is the building's `height_m` over the ground at its
middle: on a slope it can be off by the slope.

`water` asks the host for the surface and its depth, with room to turn and a bank in reach; bridges over it do not count.

## In a test

`test/powers.test.ts` covers the rules. `test/lamplighters.test.ts` plays the whole game dry: to a win, to
nightfall, and to three knock-outs.

## Known limits

- What somebody holds is not drawn in the hand.
- A pick-up on a roof needs its `z`, or a building that is loaded when somebody comes near.
