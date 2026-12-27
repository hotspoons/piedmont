# The proof-of-concept game: Lamplighters

**Status:** built. `apps/game/programs/lamplighters.ts` is the game, on public calls only. How to play it:
[the guide](../../guide/playing.md#lamplighters). What differs from this plan is at the end.

Rich: "assemble a fun game with all of the new vehicles, maybe add some NPCs (can be same dummy model
with different colors) and some fighting modes and we'll probably need weapons and of course with the
game engine we can add magic and other things as needed", with "the engine, no snowflakes".

## The game, as a player would be told it

**It is an hour before dark and the town's five lamps are out.** The Hush, a crew in grey who like
things quiet, have carried off the sparks that light them. Get the sparks back before the sun goes
down. Every lamp you light gives you back some daylight and teaches you one piece of magic.

**The first minute.** You start on foot beside a row of things to ride. Wick, who keeps the lamps,
says one line and points down the road. Two of the Hush step out: you hit, block and dodge your way
past them (about fifteen seconds). You take the motorcycle, because the first lamp is four hundred
metres off and the light is going. You light it, the street around it glows, and you can now throw a
bolt.

**Each lamp wants a different way of getting about**, and any way that works is allowed:

| The spark is | so you want |
|---|---|
| in a car that will not stop | the car or the motorcycle: catch it, box it in or knock it loose |
| on a roof | something that hovers or flaps, and then your feet |
| drifting high in the air | wings: the bird-human, the ornithopter, a plane if you dare |
| in rough ground away from the roads | the deer, the horse or the ATV, which do not mind it |
| held by a crowd in the open | your fists, your friends and whatever magic you have |

**Magic, one piece a lamp:** bolt, push, shield, haste, mend. Each costs breath, which comes back when
you stop to fight fairly.

**The end.** With five lamps lit the Hush's captain comes to the first lamp. Beat the captain and the
night is just a night.

- **Win:** five lamps and the captain, before dark.
- **Lose:** the light runs out, or you are knocked out three times.
- **Score:** daylight left, lamps, knock-outs, fights won without being hit, ways of getting about used.
- **Again:** the lamps, the ways to them and the crews are dealt anew from the map each time; a seed on
  the finish screen plays the same deal.

Nobody dies: people are knocked out, sit up and leave. No children, no real people, no gore.

## What the engine has, and what it needs

| Feature | Before | What is added | When |
|---|---|---|---|
| People | ECS components, actor documents and presets; nothing drew them or moved them in the viewer | `game/npc`: a crowd that thinks, walks and fights on a budget, one figure drawn in instanced batches, `people.json`, `api.npcs`, the editor's **People** tab | **1** |
| Hand-to-hand | `actorspecs` numbers only | `game/npc/fight.ts`: light, heavy, block, dodge, stagger, knock-down, knock-out, as data (`api.fight`) | **1** |
| The player's health | none | `api.health`, the bar on the HUD | **1** |
| Teams | `Hostile` component | teams and who is whose foe, `api.npcs.stance` | **1** |
| Cars and blasts against people | none | people leap clear of a car, are thrown by one, and by a blast or a round | **1** |
| Weapons | documents and presets; car gun and missiles | melee weapons change a fighter's numbers now (`api.arm`); shooting and throwing on foot | 1, then 2 |
| Magic | none | an effect system as data: bolt, area, shield, push and pull, haste, mend; cost and cool-down | 2 |
| Pick-ups | `Hunt` | things on the ground that give health, a weapon, a spell, score | 2 |
| Places by rule | points somebody placed | `api.places`: road, roadside, roof, open ground, air, spread and seeded, so a game runs on any map | 2 |
| Ways of getting about | the registry on `look/modes` | what the player is in, offering and locking, parking one somewhere (with the modes agent) | 2 |
| Objectives, score, finish, clock | all there | nothing | |
| The game | | `apps/game/programs/lamplighters.ts`, public API only | 2, 3 |

## Rules the features are built to

- **Data first.** A kind of person, a move and later a spell are rows. A game changes numbers, never code.
- **No map.** Nothing in the engine knows the game's name; nothing in the game knows a coordinate.
- **Cheap.** People are drawn in a fixed number of batches however many there are. Thinking is rationed:
  so many thoughts and so many questions to the physics world a frame, the nearest first.
- **Dry runs step it.** The crowd and the fight have no THREE and no DOM; the same code runs in a test.

How it works: [the people page](../people.md). How to use it: [building with people](../../guide/people.md).

## What was built differently

- **The runner is a light on its own**, going down the road, and not a car somebody drives. Getting into moving traffic, or
  boxing a car in, is not in the engine yet.
- **The magic is Spark, Stag, Wings, Gust, Ward and Nova.** The two shapes make ways of getting about part of the
  magic: a stag or a pair of wings for as long as the breath lasts. Haste, tether, flare and mend are in the engine for other games.
- **The Warden comes to you**, wherever you are, rather than to the first lamp.
- **The hours are the sun's.** It starts 100 minutes before sunset, on any map and in any season, and the sun goes with
  the daylight left.
- Fights won without being hit are not scored.
