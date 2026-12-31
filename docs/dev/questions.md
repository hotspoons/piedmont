# Questions to the map

A map is read a piece at a time round the player. A game that asks "is there a street here?" in its first second may ask before anybody can know. This page says how such a question is asked and answered, by a game in TypeScript and by the engine's own levels.

## The rules

1. **A game never polls.** It asks once and awaits. Whoever has the map does the waiting.
2. **There are three answers.** Yes, with what was found. No, with a reason that has a name. Unknown, with a reason too, where nobody can know.
3. **Not loaded is never no.** "There is no shop here" is only said once all the squares that could have one have been read.
4. **Every question is answered in the end.** What does not load is given up after a while, and then the answer is unknown.
5. **The game goes on meanwhile.** Frames, timers and keys do not wait for an answer.
6. **A game that is stopped hears no more.** Nothing after its `await` happens.
7. **The engine's own levels ask the same questions by the same code.** There is no second way to wait.

## In a game

```ts
export default defineGame({
  async setup(api) {
    const shop = await api.ask.shop({ kind: 'bakery', within: 800 })
    if (shop.is === 'yes') api.waypoint(shop.found, shop.found.name)
    else if (shop.is === 'no') api.say(shop.text)          // reason: 'no-shop'
    else api.say(`Nobody knows: ${shop.text}`, 'warn')     // reason: 'not-loaded', 'too-far' ...
  },
})
```

| Question | Yes has |
| --- | --- |
| `street({ near, within })` | the nearest point of a street that cars use, its name, the way it runs, half its width |
| `shop({ near, within, kind })` | the nearest shop or other place people go to: its place, name, `kind` as the map says it, `what` in words |
| `ground({ x, y })` | the height |
| `place(kind, wish)` | somewhere on a street that cars use (`'road'`) or on a flat roof (`'roof'`), by chance from the seed of `api.places` |
| `several(kind, n, wish)` | up to `n` of them, `apart` (60 m) from each other |
| `level(id)` | the name of the level: `evening` (the rush hour) or `errands` can begin from here |

`place` and `several` take the wishes of `api.places.find` that fit a road or a roof: `min`, `clear`, `apart`, `up`, `below`, `urban`, `long`. They look no further than `within`; a game that would rather go further than have nothing asks again. `api.places.along` goes on from a road that was found. The same seed at the same place finds the same, in whatever order the squares of the map come, and whichever of several questions is answered first.

`near` is the player unless said, `within` is 400 m unless said. Places are metres east and north, as everywhere in the API.

## The reasons

The names are for programs and do not change. `text` is a sentence for the player and may.

| Answer | Reason | When |
| --- | --- | --- |
| no | `no-map` | the world has no map |
| no | `no-street`, `no-shop`, `no-roof`, `no-ground` | all that could have one is read, and there is none |
| no | `no-way-home` | no two streets that one can drive between, for `evening` |
| no | `no-errands` | fewer than three shops that one can drive to, for `errands` |
| no | `no-level` | there is no level of that name |
| unknown | `not-loaded` | part of the map failed, or did not come in time |
| unknown | `too-far` | the place, or part of the circle, is further from the player than the map is read; for `place` and `several`, a circle of more than 3000 m |
| unknown | `too-many` | 64 questions wait already |
| unknown | `not-known` | it is no question, or nobody behind this game can answer it |

## In the engine

`crates/engine/src/questions.rs`.

- `World::answer(&Question) -> Option<Answer>`: what can be said now. None: what it needs is on its way.
- `World::ask(question) -> number`, and `World::answers()`: for whoever cannot hold on to a question, such as a script. The hook `questions` looks after them once a picture.
- `Waiting`: one question that is waited for. A level that was chosen too early holds one; so does `ask`.

A waiting question looks for an answer four times a second at most, and only once the streets round the player are all read (`Site::streets`), for making a level takes some milliseconds. It gives up after 45 s in which nothing new came, or 180 s in all. What had failed before it was asked is asked for once more, because somebody wants it. Where a square failed but what is there is enough, the answer is yes.

`Question::Around` is what `place` asks: the streets and buildings within a circle, from `Site::lying_round`, in an order that is the map's. The squares it needs are read for it wherever they are (`Site::want`) and kept until it is answered. `places.ts` chooses among them (`Places.pick`).

Streets and shops are known about 1500 m round the player on a map in squares, and everywhere on a small one. A circle that reaches further can be answered with yes, but not with no: that is `too-far`.

`play_level` asks `Question::Level`. Yes begins the level, no says the reason in the menu and changes nothing, and no answer yet shows "Getting ready..." until there is one.

Between engine and script: `ask('query', question)` gives a number, and `ask('answers')` brings what has been answered. `native.ts` fetches them once a frame, and only while a question is open. Both script engines run what waits for a promise at the end of every call.

On the page of the TypeScript version, and in a dry run, the whole map is there from the start: `fromPlaces` answers at once. It has no list of shops and no levels by rule, so those two are `not-known` there.

## Games that do not ask

`api.places` answers at once. On a map in squares it answers from the squares that are here, 2000 m round the player at most. So that a game written that way works, `setup` runs only when all squares within 1224 m of the player are read (400 m and three times that: as far as `find` looks when nobody says how far). Until then the board says "Getting ready...". `early: true` in `defineGame` begins at once. A map in one piece begins at once in any case.

A game that finds nowhere to put what it is about says so and ends: `api.finish({ outcome: 'abandoned', text })`. `rust/script/sprint.ts` does.

## Not done yet

- `ask.place` knows roads and roofs. The other kinds of `api.places` (`roadside`, `open`, `rough`, `air`, `water`) need the ground, the water and the walls there, and are still found at once, near the player.
- `street`, `shop` and `level` may only be about what is read round the player; `Site::want` could read squares for them too.
- A question cannot be taken back, other than by ending the game.
- Races and stunts are still asked for at once (`api.races.ids`), before their papers may have come.
- Levels somebody brings (`learn_levels`) begin at once, whether or not the ground at their start is read.
