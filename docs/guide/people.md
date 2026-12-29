# People and fighting

A world can have people in it: passers-by, a friend who follows you, a gang on a corner. You can put
them there in the editor, add them from a program, or both. They are one figure in any colours.

## Playing: hand to hand

On foot, whenever there is anybody about, these keys fight. The mouse works after the first click,
which takes hold of the view.

| | Keyboard | Mouse | Gamepad |
|---|---|---|---|
| Strike; three in a row, and the third hits harder | J | left | X |
| Heavy blow: slow, sweeps, knocks people down | K | middle | Y |
| Guard (hold) | I | right | LB |
| Dodge, the way you are moving, or backwards | X | | B |

- A blow has a wind-up you can see. Raise your guard just before it lands and it is turned aside, and
  whoever threw it is open for a second.
- Holding the guard stops most of a blow, but enough of them break it.
- Nothing touches you in the middle of a dodge.
- At most two people go for you at once. The rest circle.
- Nobody dies. At no health you are knocked out, and get up again after a few seconds unless the
  level says otherwise.

The traffic stops for people, or goes round them. People jump out of the way of your car if they see it
in time. A car, an explosion or the car's gun
knocks them down.

## Placing people

**Place → People** (key `8`). Pick a kind and click the ground, or drag it in. Then, in the list:

| Setting | What it does |
|---|---|
| kind | how strong, fast and big they are |
| side | `player` is yours, `neutral` is nobody's; any other word is a side of its own, and a foe of every other |
| does | what they do (below) |
| when hit | *timid* runs away, *steady* hits back, *fierce* also goes for foes on sight |
| radius, sees foes within | how far they stray or guard, and how far they notice |
| skill | 0 to 1: how often they guard, dodge and pick their moment |
| how many | a group, stood round the spot |
| health, damage, top speed | blank is what the kind has |
| in the hand | a weapon: it changes their blows, or they shoot with it |
| spells | what they cast in a fight ([the list](magic.md#spells-from-a-program)) |
| says | one line each, said in turn to whoever comes close, when they *talk* |
| shirt, trousers, skin, hair | a colour, or *any* |
| only in level, waits for the program | when they are there |

| does | |
|---|---|
| stand | stays, and looks at whoever comes close |
| wander | strolls about, off the road where it can |
| follow | keeps up with the player and fights whoever fights them |
| guard | holds a place against foes, and goes back to it |
| chase | runs after the player |
| fight | goes for the nearest foe it can see |
| flee | runs from the nearest foe |
| talk | says its lines |

Drag the ball over their head to move them, `Z` and `X` turn them, Delete removes them. They are saved
in `people.json`. An AI agent uses `person_add`.

## From a program

```ts
const wick = api.npcs.add({ x, y, name: 'Wick', team: 'player', does: 'talk', says: ['Evening.'] })
api.npcs.add({ x: x + 20, y, kind: 'thug', team: 'grey', does: 'fight' })

api.npcs.tell('who-01', { does: 'follow' })        // somebody the People tab placed, by id
api.npcs.say('who-01', 'After you.')
api.npcs.place('gang')                             // a row marked "waits for the program"

api.npcs.on('out', (e) => { if (e.id !== 'player') api.score.add(100, 'Knock-outs') })
```

| Calls | |
|---|---|
| `api.npcs.add(spec)`, `.remove(who)`, `.clear()` | the spec has the same fields as the People tab |
| `.find(id)`, `.get(who)`, `.list({ team, does, within, near, standing })` | who is there and how they are |
| `.tell(who, { does, who, to, radius })` | something else to do; `go` walks to a place and then says `arrived` |
| `.join(who, team)`, `.stance(a, b, 'friend' \| 'neutral' \| 'foe')` | sides |
| `.on(event, fn)` | `hurt`, `down`, `out`, `up`, `caught`, `arrived`, `talk`, `spotted` |
| `api.health.get()`, `.set(hp, max)`, `.hurt(n)`, `.heal(n)`, `.revive()`, `.out()` | the player's; name somebody as the last argument for theirs |
| `api.arm(api.me, 'crowbar')` | something in the hand |
| `api.fight.rules({ heavy: { damage: 3 }, chain: 4 })` | any number of the fight; `null` puts them back |
| `api.fight.rise(null)` | a knocked-out player stays down until `api.health.revive()` |
| `api.fight.allow(false)`, `.attackers(n)` | no fighting; how many may go for one person at once |

`who` is an entity or an id. A place inside a wall or a pond becomes the nearest one that is not.
`api.physics.explode` hurts people too: its `damage` of 1 is 100 health at the middle.
Everything is put back when the program stops. A dry run has the same people on a flat field, so a
fight can be tested without a world.

[`apps/game/programs/scuffle.ts`](../../apps/game/programs/scuffle.ts) is a whole small game: somebody to
talk to and three waves of trouble, on any map.

Spells, things to shoot with and things to pick up: [Magic, weapons and pick-ups](magic.md).
