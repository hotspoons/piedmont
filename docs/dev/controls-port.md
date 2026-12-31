# Map, switch and animals: the exact rules

What the web game does, with its numbers, for the Rust engine to do the same. Lengths are metres, times seconds,
angles radians. Pad buttons by the standard mapping: A `b0`, B `b1`, X `b2`, Y `b3`, LB `b4`, RB `b5`, LT `b6`, RT `b7`,
View `b8`, D-pad up/down/left/right `b12`–`b15`.

## Bindings

- D-pad down opens the whole map in every mode, and nothing else on the pad does. Left trigger never does.
- No two actions of one mode share a pad button unless `SHARED` in `apps/game/test/padlayout.test.ts` says why.
- D-pad left/right, Shift+Tab/Tab: the vehicle before, the next. A game's own binding of the D-pad comes first.
- In the Rust engine those two stay in the group of the vehicle the player is in: on land, in the air, on the water, by one's
  own strength. D-pad up, or H (Shift+H back), goes to the next group and to what was last used in it, else to its first; a
  group of which nothing can be had here, as boats without water, is passed over. Where a game offers one of a group only, left and right go on to
  the next group. The group comes from the file (`Library::group`, `engine/vehicles.rs`): the movement's medium is air or
  water; own strength is `person`, class `board`, legs that nobody mounts, or wheels without an engine's sound and no faster
  than 16 m/s; all else is on land. In a group those on foot come first, and then by `order`.
- In the Rust engine the camera has one direction everywhere, in a car, on foot, riding, flying and set free: mouse or right stick down looks
  down. "Mouse's camera" and "Pad's camera" in the menu turn that over, each for itself. The stick that flies is no part of it.
- Walking in first person is no mode. `walk` is an old name for `walk-third` seen in first person: a saved game, a level or
  a program that names it gets that. The view key (C, View) changes between the two.

## Holding a button

One ring for all of them (`HoldSign`, `ui/modename.ts`). It shows from 0.18 s and is full when the hold counts. A hold counts
once; letting go earlier is a tap.

| What | Hold | A tap |
|---|---|---|
| Y: reset, or set free on foot | 0.7 | in or out |
| the switch between vehicles: a new one | 0.5 | the switch alone |
| D-pad up at a car with things in it (web; in Rust it is the next group) | 0.35 | nothing |
| the map: go there | 0.7 | sets or removes the mark |

## A new vehicle

Code: `game/move/newcar.ts`, `freshOne` in `main.ts`.

1. The switch acts as the button goes down, as it always did.
2. If it landed on a vehicle and the button stays down 0.5 s, there is a new one. Not on foot, not as an animal, and not
   while flying.
3. It stands on the nearest road within 400, 1.8 in from the edge, facing as near as the road allows to where the old one
   faced. Tried along the road from there at 0, ±8, ±12, ±16, ±22, ±30, ±40, ±55, the first that is free.
4. Free: at least max(6, the vehicle's length + 2) from every vehicle the player has left and the old one, 4.5 from a parked
   car, 5 from traffic, 2 from a tree, and not in a building. With no road: 5 to a side, then 9 and 18 ahead or behind.
   A boat: the nearest water with room beside the old one, within 60.
5. No damage, standing still, the player in it. The old one is parked where it was. The last 6 left this way stay; the
   oldest goes when there is a seventh, unless the player is in it.
6. Its headlights follow the night.

## The headlight switch

Code: `game/vehicle/lightswitch.ts`; test `apps/game/test/lightswitch.test.ts`.

L (X on a pad) sets the lamps of the vehicle the player is in, against what the night asks for. That holds until night turns
to day or day to night, or until the player is in another vehicle, a new one of the same kind too. Then the lamps follow the
night again. On foot the vehicle is still the player's car, so its lamps stay as they were set.

## Animals

Every mode of class `animal` (horse, deer, fox, hawk). Code: `game/modes/mouth.ts`, `tickBeast` in `main.ts`, the pose in
`game/modes/animals.ts`.

| | Key | Pad |
|---|---|---|
| bite, or graze | J, left click | X |
| a heap | X | B |
| dodge, only in a fight | left Ctrl | RB |

The dodge was on B and the X key. For an animal those two buttons are never the lights, rockets or anything else.
With a weapon in hand that shoots, the strike button is its trigger.

**Reach.** Muzzle `f` = 1.1 × the distance between fore and hind legs (or 1.1 × twice the body's radius) ahead of the middle.
A bite reaches `f` + 0.8 to the surface of what is bitten, 1.05 to either side, 1.5 up or down for a person.
People by their distance less their girth, not those out cold and no friends. Vehicles and animals by rays at the angles
0, ±0.3, ±0.6, ±0.95 and the heights 0.55 and 0.55 × the body's height (between 0.3 and 0.9). The nearest is bitten.

**Bite.** The teeth close 0.16 after the press; what is nearest then is bitten. The head is back at 0.42 and only then
can it bite again. Meanwhile it walks at a quarter. A hawk bites in the air as well.

- A person loses round(4 + 0.6·√kg) of 100 and is shoved with min(2.5, 0.4 + kg/250) m/s: horse 18 and 2.5, deer 10 and
  0.76, fox 6 and 0.43, hawk 5 and 0.4. They then flee or fight as after any blow.
- A vehicle gets a dent as from one round, and a light crash is heard. A car in traffic swerves.
- An animal standing about runs straight away from the biter for 3.5, slowing over the last 0.8, and stands again.

**Grazing.** With nothing in reach, on the ground, not in water and slower than 1.5 m/s: the head goes down in 0.55 and stays
until the player moves, jumps, leaves the ground or is knocked down; up again in 0.35. It chews every 1.15 with a quiet
sound and swings 0.25 to either side. Something to bite can be bitten from there.

**The head.** One rule for all with four legs. `y` is the height wanted for the muzzle: 0 for grass; for a person their middle, for
a vehicle the ray's height. `low` = 1 − y / (0.8 × height at the withers), between 0 and 1. The head's pitch to the ground is from
−0.1 to −1.3 by `low`. The neck takes the angle that brings the muzzle to `y`, up to ±1.3. What is missing then is
made up by the trunk pitching down at the shoulders, at most 0.42, the hind legs staying upright and the forelegs spread so
that their feet stay on the ground. To a side, the neck turns 0.7 of the angle and the head 0.3. All of it is blended in by
a smoothstep of how far it is on its way. A hawk tips over its feet until the beak is there.

**A heap.** Half its width is 0.022 × ∛kg: horse 0.18, deer 0.10, fox 0.04, hawk 0.02. Dropped 0.75 `f` behind the middle from
0.4 of the body's height, falls with gravity to the ground under it and lies there. Not in water. At most one every 0.8.
Gone after 240, shrinking over the last 6; at most 60, the oldest going first. Brown, a hawk's whitish. One instanced draw.

## The map

Code: `ui/mapeye.ts`, `ui/gamemap.ts`, `game/map/`.

- It pans to 25 000 past the map's box and past the player. Closest 6 px per metre; furthest 0.35 × the scale that fits it all.
- Pad and keys: pan 0.95 × the smaller side of the screen per second, zoom by e^1.9 per second about the middle, turn 1.7 per
  second, lean 1.1 per second up to 1.08. The wheel zooms about the pointer.
- A, X, Enter, Space, mouse or finger: a tap marks, or unmarks within 18 px of the mark; held 0.7 it goes there.
  Moving 5 px or a second finger makes it a drag. Off by the setting `mapTeleport` or a game's `policy.teleport`.
- Going there: the nearest road within 120, one on a bridge counting 25 further; 1.7 right of the middle on a road with two
  ways. In the air you stay in the air, as high over the ground there and at least 30. A boat goes to the spot itself.
- The mark goes when the player is within 28 of it.

## The way to the mark

Code: `game/map/roadgraph.ts`, `game/map/guide.ts`; the file is in [roadgraph.md](roadgraph.md).

- Start and goal reach a road within 600. Turning round at the start costs 30 s moving (over 3 m/s), 8 s standing. A turn
  costs 1 s straight on, 4 right, 7 left, 20 sharp. Private roads count four times.
- Off the way: 30 from it for 2 s, or over 3 m/s against it (cosine under −0.5) for 2 s. A new way is asked for then, and
  again after 2 s, doubling to 16. There: within 25.
- A turn is said where it is over 0.6 and there is another way to go. Searching takes slices of 4 ms.

## After a jump the ground may not be there yet

Code: `world/firmground.ts`. A jump is a move in one frame of more than 40 + 3 × speed × dt.

- The player is held still, without gravity, until there is solid ground and the fine ground has come, both for 0.3; at
  most 8, a frame counting for no more than 0.1 of that. Let go, they stand on the top of the ground.
- 3 below the lowest ground for 0.4: back on the nearest road within 400, else at the last good place. Where there is no
  ground at all: 3 below the last good height, with no floor under them, for 3.
- A place that is not a number is refused wherever one comes in.

## The world has no edge

- What flies is never put back, however far out, high or low; only a place that is not a number counts. The free camera
  is never held.
- A level may set `bounds`: `[west, south, east, north]` in site metres. Who has been inside and leaves is put back at the
  last place inside: on the ground on the nearest road to it, in the air as high and as fast as before, facing the middle.
- Test: `apps/game/test/firmground.test.ts`, out over each side 30 km, up, down and back. In the game: `probes/edge.mjs`.

## Nothing fired meets what fired it

Code: `game/world/physics.ts` (`sweepBall`), the missile layer; test `test/tubes.test.ts`.

- A missile, a mounted gun's shot and a shot from the hand leave out the collider of the body they come from, for their
  whole flight: the car driven, the aircraft flown or the player on foot. The muzzle may lie inside that body.
- Everything else is met from the first metre on.

## Sound

After every load the engine sound is run through once before it is heard: free of load, starter on, 100 blocks of 128 at
48 kHz, starter off, and from there it follows the engine's speed.
