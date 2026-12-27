# People and fighting

People on foot, and hand-to-hand fighting, in `apps/game/src/game/npc/`. How to use it:
[the guide page](../guide/people.md).

| Module | Role |
|---|---|
| `fight.ts` | pure: one body's side of a fight, and the rules as numbers (`RULES`). The player and everybody else are the same `Fighter` under the same rules |
| `npcspecs.ts` | pure: the document (`people.json`), what each kind has, and filling the blanks (`resolveNpc`) |
| `brain.ts` | pure: `think()`: what somebody wants next, from what they do and who is near |
| `crowd.ts` | pure: everybody together: moving, walls, turns to attack, blows, blasts, cars, events, and the ECS mirror |
| `hands.ts` | pure: the player's keys turned into orders, who a blow is meant for, what is left of the walk meanwhile |
| `poses.ts` | pure: an act as the bend of the joints |
| `crowdmesh.ts` | the drawing |
| `passersby.ts` | pure: the everyday people on the sidewalks |
| `npclayer.ts` | the viewer's end: the world as `Ground`, sounds, marks, words over heads, the player's place among them |

The program's side is `game/session/peopleapi.ts` (`api.npcs`, `api.health`, `api.fight`); the editor's is
`editor/author/peoplemode.ts`; `person_add` in the service writes the same document.

## Frames

The crowd is in site metres (x east, y north, z up) and yaw anticlockwise from east, like the traffic.
The modes' yaw is 0 at north and grows to the east; `hands.ts` speaks that one, because it stands
between the two. `api.npcs.get` answers a compass bearing.

## A frame

`PeopleLayer.step` runs before the program's tick: the player's place goes in, the crowd moves on, and what
happened goes to the sounds and to the program's listeners. `hands` runs just before the walker's own
step and edits its intent. `draw` runs once the camera is settled. A knocked-back or lunging player is
moved by setting the walker's velocity, so walls still stop them.

`ModePlayer.overlay` is the one hook in the modes: it poses the fight over the stride.

## Cost

- **Drawing.** One `Person` (the player's own figure, `modes/figures.ts`) is built as a puppet and never
  drawn. For each person it is posed and its joints are written into instanced batches, one per part and
  colour, left and right sharing one. The number of draws does not depend on the number of people. Health
  bars and the marks of blows are one more batch.
- **Thinking.** `LIMITS` gives out so many thoughts and so many looks at the physics world a frame, to
  whoever is most overdue; near people are due more often. Past 170 m they step four times a second.
- **Looks.** A body remembers the floor and up to two walls between looks and slides along them.
- Nothing is built until there is somebody, and the shaders are compiled then, in the background.

`piedmont.people.stats` has the milliseconds, the thoughts, the looks and the number drawn.

## Cars

`Drivers` (`game/traffic/drivers.ts`) gets everybody on foot each step, the player and the fallen with them.
A driver works out where each will be when the car gets there, leans round them inside its lane where there
is room, stops six metres short where there is not, and after three seconds goes round over the line if
nobody is coming. Close to anybody it slows down. The player's own car is the player's business: people have
between a third of a second and a second and a half to see it, longer in a fight, and then they jump.

## Everyday people

While no program runs, `Passersby` keeps people on the sidewalks round the player: `PEOPLE_ROAM` to a kilometre of
walk at noon and `PEOPLE_ROAM_MAX` at most (tuning panel, world, traffic; a world's `tuning.json` can set both). There
are more near shops, fewer at night (`outAt`) and in rain or hard cold. The first ones are there as the street is first
seen; after that they come and go out of sight.

They walk on `site.walks` (`world/walks.ts`), a net of every sidewalk, crossing and path the map has. Each cell adds its own
as it is built. A walk goes on into any other with a point within 2.2 m, so nothing has to be joined up in the data. At a
crossing with signals they go when everything that drives across it has red for long enough
(`Network.walk`); at any other they wait for a gap, nine seconds at most, and then the drivers stop for them. A map with no walks has nobody.

They are ordinary bodies in the crowd with `extra` set: the health bar and the fighting keys stay away for them until you are
within reach of one, or a fight has begun. Whoever is near a blow or a shot runs, and goes back to the nearest walk
afterwards. A program starts with an empty street, because the people in it are its own.

## Fighting

Wind-up, strike, rest. `tick` answers `strike` at the moment of the blow and the crowd finds who is in
the way (`reaches`), then `land` decides: hit, blocked, parried, broke, down, out. Balance is a second bar
nobody sees: at nought they go down. `out` is knocked out; nothing here kills anybody.

`crowd.turn` hands out turns to attack, two at a time for one target. The rest circle.

The actor presets' health and damage are for guns. `HANDS` in `npcspecs.ts` has the numbers for fists.

## In a test

`new Crowd(actors, ground)` with a `Ground` of four functions is all it takes. A `GameRun` with no
`people` host makes its own crowd on a flat field, which is how `test/npc-api.test.ts` plays
`programs/scuffle.ts` to a win and to a loss.

In a preview with no service, `piedmont.runProgram(js)` runs a program from its JavaScript.
