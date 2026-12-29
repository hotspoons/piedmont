# Magic, weapons and pick-ups

Spells, things to shoot with and things to pick up work in any world. You place them in the editor, or
a program hands them out. They follow the same rules for the player and for everybody else: see
[People and fighting](people.md).

## Playing

The keys work once a level has given you something to use. They show in the lower left: your breath, your
spells, what is in your hand.

| | Keyboard | Gamepad |
|---|---|---|
| Cast the picked spell | T | right stick click |
| Next spell | Z | D-pad down on foot, unless the game uses it for something else |
| Next weapon, then bare hands | Y | RB, on foot |
| Use what is in your hand | J, or the left mouse button | X |

- Spells and shots go where the ring in the middle of the view points. A spell that bends goes to the foe
  nearest to it.
- A spell takes **breath**, which comes back when you stop casting.
- You can cast from a car, a horse or the air.
- In a car with no weapons of its own, or on a motorcycle, what is in your hand goes out of the window: see
  [Playing a world](playing.md#controls).
- Somebody who is about to cast or shoot glows, or takes aim, for half a second first. Move.

## Placing pick-ups

**Place → Pick-ups** (key `9`). Pick what it gives, then click the ground, or drag it in.

| Gives | |
|---|---|
| health, breath | *how much*; blank is 50 and 60 |
| weapon | which one, and the rounds that come with it |
| spell | which one. Any of its numbers can be changed for this pick-up |
| token | nothing by itself: a program hears that it was taken |

Other settings: seconds until it is **back again** (blank: taken once), how near counts, **on foot only**,
a **beam** of light that shows from far away, a colour, which level it is in, and *waits for the program*.
They are saved in `pickups.json`. An AI agent uses `pickup_add`.

People placed in the People tab have a **spells** field and may hold a weapon that shoots. They use them by
themselves.

## Spells from a program

```ts
api.magic.teach('spark')
api.magic.teach({ id: 'thunder', name: 'Thunder', base: 'nova', radius: 14, cost: 70, colour: '#9fd8ff' })
api.magic.teach('flare', 'who-01')                   // somebody else: they cast it when they fight
```

A spell is a row of numbers. Start from one of these, or from a `does`:

| Preset | does | |
|---|---|---|
| `spark` | `bolt` | a quick bolt that bends towards its target |
| `flare` | `bolt` | lobbed, bursts where it lands |
| `nova` | `burst` | throws everybody round you |
| `gust` | `push` | a shove of wind; loose things go too |
| `tether` | `pull` | hauls them in |
| `ward` | `shield` | takes the next blows for a while |
| `haste` | `haste` | quick feet |
| `mend` | `mend` | health, for friends near you as well |
| | `call` | takes its breath and tells the program, which does the rest |

`call` is how a game adds a spell of its own:

```ts
api.magic.teach({ id: 'wings', name: 'Wings', does: 'call', cost: 35, cool: 3 })
api.magic.on('cast', (e) => { if (e.id === 'player' && e.what === 'wings') api.modes.set('winged') })
```

| Calls | |
|---|---|
| `api.magic.spells()`, `.known(who)` | the presets; what somebody knows, and whether it is ready |
| `.teach(spell, who)`, `.forget(id, who)`, `.pick(id, who)` | |
| `.cast(id, at, who)` | at a place, at somebody, or straight ahead. Answers `'ok'`, or why not |
| `.breath(who)`, `.tune({ now, max, regen }, who)`, `.spend(n, who)` | `spend` is false when there is not enough |
| `.on(event, fn)` | `cast`, `charge`, `burst`, `ended`, `refused`, `learnt` |

`who` is the player when it is left out.

## Weapons from a program

```ts
api.weapons.give('pistol', 45)      // a full magazine and 45 more
api.weapons.on('fired', (e) => { if (e.id === 'player') shots++ })
```

`give`, `drop`, `hold`, `held`, `carried`, `fire`, `reload`, `list`. The ids are the ones in
Assets → Weapons, your own builds included. A `beam`, a gun, a thrown grenade and a crowbar all go in the
hand; `api.fight.allow(false)` stops fists and weapons together.

**The driver's gun.** Somebody at the wheel with no gun has nothing to hold out of the window. A game may lend
them one, which is theirs only while they are in the vehicle and does not run out:

```ts
api.weapons.sidearm('pistol')    // null: nothing, whatever the world says
api.weapons.aircraft(false)      // no guns or rockets on the helicopter, the plane and the jet
```

A world says the same for itself: **Getting about → A driver's gun** in the world editor, or `look.arms` in its
`tuning.json` (`{ "hand": "pistol" }`; `{ "aircraft": false }`). A world that says nothing lends nothing. The
`DRIVER_GUN` knob in the tuning panel is for trying it.

## Pick-ups from a program

```ts
api.pickups.add({ gives: 'health', x, y, again: 30 })
api.pickups.add({ id: 'key', gives: 'token', x: roof.x, y: roof.y, z: roof.z, beam: true, afoot: true })
api.pickups.on('taken', (e) => { if (e.id === 'key') api.win('Got it') })
api.pickups.move('key', { x, y })   // one that runs away
api.pickups.place('chest')          // a placed row marked "waits for the program"
```

With no `z` it lies on whatever is there.

## Finding places on any map

A game with coordinates in it plays on one map. `api.places` finds them by rule:

```ts
const start = api.places.find('roadside', { urban: true })
const roof = api.places.find('roof', { near: start, min: 100, max: 400, up: 6 })
const camps = api.places.several('open', 4, { near: start, apart: 90 })
if (start) api.modes.set('walk-third', start)
```

| Kind | |
|---|---|
| `road` | the middle of a lane, facing the way it runs |
| `roadside` | dry ground just off a road, facing the road |
| `open` | dry open ground, clear of roads and buildings, with a way out to a road; `room` metres clear all round (3) |
| `rough` | open ground a long way from any road |
| `roof` | a flat roof big enough to stand on |
| `air` | above the ground, `up` metres |
| `water` | open water a boat can lie and turn in, near a bank, facing away from it |

- Every answer can be `null`: a map may have no flat roofs. Have something else ready.
- `find` looks as far as three times `max` before it gives up. If that is too far, check the distance.
- `along(place, metres)` goes on down the same road; `at(x, y)` says what is there.
- The buildings within 700 m of the player are known before `setup` runs, loaded or not, so an `open` place is
  never inside one.
- The same seed deals the same places. `api.places.seed(7)` sets it; `api.places.random()` draws from it.

## A whole game

[`lamplighters.ts`](../../apps/game/programs/lamplighters.ts) uses all of this, with
[`api.modes`](../dev/modes.md#the-public-surface) for the vehicles and animals. See
[how to play it](playing.md#lamplighters). It is built into the engine: choose
**Lamplighters, a ready-made game** as the program of a level. To change it, make a new file in the **Program** pane and
paste it in.
