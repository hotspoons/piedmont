# Writing a game program

A **program** is the game logic of a level, written in TypeScript. The world gives you roads,
traffic zones, races, stunts, points and placements; the program decides what they mean: what the
goal is, what scores, when you win or lose.

Programs live in the editor, not in your repository: the **Program** mode lists them, edits them
with type checking and completion against the real API, and saves them to the install's volume.
A level runs a program when its `program` field names it (see [Levels](editor.md#levels)).

## The shape of a program

```ts
import { defineGame } from '@apex/program'

export default defineGame({
  setup(api) {
    api.score.currency('$')
    api.goal('Reach the finish before the traffic does')

    const finish = api.points().find((p) => p.kind === 'finish')
    if (finish) api.waypoint(finish, 'Finish')

    api.after(120, () => api.lose('Out of time'))
    api.each(() => {
      const me = api.player()
      if (me && finish && Math.hypot(me.x - finish.x, me.y - finish.y) < 15) {
        api.score.add(500, 'Delivered')
        api.win('Made it')
      }
    })
  },
})
```

`setup` runs once when the level starts (and again on **Restart**). `update(dt, api)`, if you
provide it, runs every frame; `api.each(fn)` in `setup` does the same and usually reads better. A game's clock
counts a tenth of a second a frame at most, so a hitch or a while in another tab costs the player nothing.
Positions are metres in the world's own frame: `x` east, `y` north, `z` up.

**New file** in the Program pane creates a program from a working starter. The repository also has
a fuller starting point, [`apps/game/programs/skeleton.ts`](../../apps/game/programs/skeleton.ts):
it asks the world what it has (races, traffic zones, stunts, placements), does nothing when there
is nothing, and has a commented example of each kind of game (finish any race, a rally, rush hour,
a time limit, getting paid per hit, a race with a purse).

**The one rule worth keeping: never assume the world has anything.** A program is often dropped
onto several worlds. Ask (`api.races.ids()`, `api.traffic.ids()`, `api.points()`) and do
nothing gracefully when the answer is empty.

## In the Program pane

- **Check** type-checks against the API's real declarations.
- **Dry run** compiles the program, loads it and plays five seconds of it against a stub world,
  then reports what it did, including whether it would show a finish screen.
- **Save** (`⌘S` / `Ctrl+S`).
- **In this world** lists everything the selected world holds that a program can name (traffic
  zones, points, people, placements, stunts, races, the level's vehicles, sound slots, spawnable library
  items), each with a snippet that type-checks as inserted.
- Files can be organised in folders; a path like `lib/data.json` holds plain data.

## What the API covers

| Area | Calls | Comes from |
|---|---|---|
| messages and goals | `api.say(text)`, `api.goal(text)`, `api.waypoint(at, text)`, `api.mark(id, at)`, `api.objectives.set([...])` | |
| time and events | `api.each(fn)`, `api.after(s, fn)`, `api.every(s, fn)`, `api.when(cond, fn)`, `api.on('enters' \| 'leaves', zone, fn)` | |
| the player | `api.player()` (position, heading, speed), `api.facts()` (time, score, speed, distance), `api.ground(x, y)` | |
| points | `api.point(id)`, `api.points()` (each with its id, name, kind and position) | Place → Points |
| races | `api.races.ids()`, `.get(id)`, `.start(id)`, `.abandon()`, `.state()` | Place → Points → Courses |
| traffic | `api.traffic.ids()`, `.density(id)`, `.set(id, density, { over })`, `.at(x, y)`, `.cars()`, `.hit()`, `.onHit(fn)` | Place → Traffic |
| stunts | `api.stunts.ids()`, `.show(id, on)`, `.visible(id)`, `.where(id)` | Place → Stunts |
| placements | `api.placed(id)`, `api.placedWith(tag)`, `api.placements()` | Place → Place |
| models | `api.models.spawn(asset, pose)`, `.move()`, `.show()`, `.remove()` | Assets → Catalog |
| physics | `api.physics.explode()`, `.impulse()`, `.break()`, `.ray()`, `.profile()`, `.car()`, `.onImpact(fn)` | when physics is on |
| people | `api.npcs.add(spec)`, `.find(id)`, `.list({...})`, `.tell(who, { does })`, `.say(who, text)`, `.on('out', fn)`: [People and fighting](people.md) | Place → People |
| health and fighting | `api.health.get()`, `.hurt()`, `.heal()`, `.revive()`, `api.fight.rules({...})`, `api.me` | |
| magic | `api.magic.teach(spell)`, `.cast(id, at)`, `.breath()`, `.tune({...})`, `.on('cast', fn)`: [Magic, weapons and pick-ups](magic.md) | |
| weapons in the hand | `api.weapons.give(id, rounds)`, `.hold(id)`, `.fire(at)`, `.held()`, `.sidearm(id)` | Assets → Weapons |
| pick-ups | `api.pickups.add(spec)`, `.move(id, to)`, `.place(id)`, `.on('taken', fn)` | Place → Pick-ups |
| a road or a roof, once the map there is read | `await api.ask.place('road', { near, within })`, `api.ask.several('roof', 3)`: yes with `found`, or no or unknown with `text` | the map |
| places by rule | `api.places.find('roof', { near, min, max })`, `.several()`, `.along()`, `.at(x, y)`, `.seed()` | the map |
| ways of getting about | `api.modes.set(id, at)`, `.offer([...])`, `.keys(false)`, `.place(id, at)`, `.on('enter', fn)` | |
| weapons on an actor | `api.arm(entity, weapon)`, `api.fire(entity, dir)`, `api.hurt(entity, amount)` | Assets → Weapons |
| conditions | `api.time('18:30')` or by the sun, `api.time('sunset-45m')`, `api.weather(...)`, `api.upkeep('worn')` (how well the place is kept; a number from 0 to 1 or a table too), `api.preset(id)`, `api.hide(...)`, `api.transport(mode)` | |
| the menu | `globalThis.engine?.menu('garage')`, or an object as `look.menu` in [worlds.md](worlds.md) has it: how the menu looks while your game is played, over what the world says; `null` for the world's own. It answers with what was wrong with it | the Rust game only |
| sound | `api.audio.play(slot, { at, gain })`, `.loop(slot)`, `.override(slot, clips)`, `.slots()` | the sound bank |
| score and winnings | `api.score.currency('$')`, `.add(amount, label)`, `.set()`, `.get()`, `.lines()` | |
| the end | `api.win(text)`, `api.lose(text)`, `api.finish({...})`, `api.on('finish', fn)` | |
| the interface | `api.ui.mode('game')`, `api.ui.developer(false)`, `api.ui.teleport(false)`, `api.ui.transport(false)`, `api.ui.settings.hide(...)`, `api.ui.hud.hide(...)`, `api.ui.menu({...})`, `api.ui.on('up', fn)`: [below](#the-d-pad-and-a-menu-of-your-own) | |
| everything else | `api.world`, `api.actors` | the game's entity system |

The Program pane's completion and hover carry the full declarations, with a description of every
call. An AI agent gets the same declarations from the MCP `program_api` tool.

Besides `@apex/program`, a program can import types and helpers from `@apex/races`,
`@apex/racerun`, `@apex/zones`, `@apex/stunts`, `@apex/trafficsets`, `@apex/vehicles` and
`@apex/actors`.

## Winning, losing and the finish screen

The score is the winnings: one number, shown on the HUD and the finish screen.
`api.score.currency('$')` makes it money; `api.score.add(20, 'Hits')` pays into a labelled line of
the breakdown, and the same label again adds to that line and counts it.

```ts
api.finish({
  outcome: 'win',                 // or 'lose', 'abandoned'
  title: 'Beltway cleared',
  text: 'Five appointments kept.',
  stats: [{ label: 'Legs', value: '5/5' }],
  show: 'car',                    // 'character' or 'none'
})
```

Every field is optional; `api.win(text)` and `api.lose(text)` are shortcuts. The first ending
counts. The finish screen offers **Next stage** (when the level names one for that outcome),
**Restart** and **Exit to menu**. `api.finish({ screen: false })`, or
`defineGame({ finishScreen: false, ... })`, leaves the screen to you.

`title`, `about` and `anywhere` are for the games that come with the engine: see
[`apps/game/programs/README.md`](../../apps/game/programs/README.md).

## Taking things away from the player

Everything is allowed by default, and every restriction ends when the program stops:

```ts
api.ui.mode('game')                         // this run is in game view whatever the player chose
api.ui.developer(false)                     // no developer view from the menu
api.ui.teleport(false)                      // a long press on the map goes nowhere
api.ui.transport(false)                     // no getting out of the car
api.ui.settings.hide('display', 'controls.reset', 'game.tuning')
api.ui.hud.hide('gear')                     // speed, gear, heading, road, elevation, objectives, waypoint, health
```

Setting ids are a fixed list; a misspelt one is an error in the editor, not a control that quietly
stays.

## The D-pad and a menu of your own

The D-pad is the game's. What a game leaves alone goes to the engine: ◀ and ▶ page its list of objectives if it has
one, and else change vehicle, unless the game keeps the player in one (`api.ui.transport(false)`). ▼ opens the map.

```ts
api.ui.on('up', openShop, { key: 'KeyU' })     // D-pad up, or U on a keyboard

function openShop() {
  const rows = () => [
    { id: 'medkit', label: 'Medkit', detail: '$20', off: api.score.get() < 20 },
    { id: 'rounds', label: 'Pistol, 30 rounds', detail: '$35', off: api.score.get() < 35 },
  ]
  const shop = api.ui.menu({
    title: 'Shop',
    items: rows(),
    stay: true,                                 // open until the player leaves
    pick: (id) => {
      if (id === 'medkit') { api.score.add(-20, 'Shop'); api.health.heal(50) }
      if (id === 'rounds') { api.score.add(-35, 'Shop'); api.weapons.give('pistol', 30) }
      shop.items(rows())
    },
    closed: () => api.say('Mind how you go.'),
  })
}
```

- While a menu is open the D-pad, A and B (the arrow keys, Enter, Backspace and Escape) are the menu's
  and do nothing else. Everything else still drives, and the world goes on.
- A menu opened from `pick` lies over the first, and B comes back to it. Without `stay` a choice closes it.
- `api.ui.on` takes `up`, `down`, `left` or `right`, works while no menu is open, and returns what stops it. A
  key the player has bound to something keeps what it does.
- Left and right page the objective list, and down picks the next spell, in a game that binds nothing to them.
- `skeleton.ts` has a small one to start from.

## Sounds in a program

```ts
api.audio.play('explosion', { at: { x, y, z }, gain: 0.8 })   // omit `at` to play at the player
const squeal = api.audio.loop('tire.squeal.loop'); squeal.set(0.6); squeal.stop()
api.audio.override('crash.heavy', ['crash-heavy/slam-1'])     // this world's clips for a slot
api.audio.override('crash.heavy', null)                       // back to the bank
```

`api.audio.slots()` lists every slot with what it is for. Loops stop and overrides are undone when
the program stops.

## Rules without code

A level's JSON can also carry a `scenario` (a goal, events and scoring). The service checks one, and
**the game does not play it yet**, so a level's goal comes from a program.
