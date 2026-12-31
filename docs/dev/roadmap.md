# What is planned after the port

Asked for on 31 December 2026. Nothing here is begun. The smaller wishes are in [wishlist.md](wishlist.md).

## 1. One engine, and a root one can read

The engine in Rust is the product. TypeScript is what games are written in, and what the editor runs on; the web page is one of the things that are built.

1. **The editor on the Rust engine.** It still draws with three.js and asks the old game's physics. It goes over view by view; each is done when the old one is no longer loaded.
2. **The TypeScript game engine is deleted**: `apps/game/src/game`, `world`, and what only they use. First, a list of what still has no twin in Rust ([rust-parity.md](rust-parity.md)); nothing on it goes away unnoticed. What games import (`GameDef`, `GameApi`, the vehicle and level formats) moves into a small package of its own before that.
3. **`rust/` becomes the root**, and what is left is sorted. A proposal, to be agreed before anything moves:

| Folder | What is in it |
|---|---|
| `engine/` | the crates: engine, render, rays, sound, script, view, tune |
| `apps/` | what is built round it: `desktop` (Mac, Windows, Linux), `web` |
| `games/` | games in TypeScript with their levels, and the API they are written against |
| `tools/` | everything behind the scenes: `editor`, `baker`, `services`, `assets` (the pipelines), `deploy`, `scripts` |
| `docs/` | as now |

   Files in the root: README, LICENSE, NOTICE, CREDITS, Cargo.toml and its lock, justfile, AGENTS.md. `package.json` goes to `tools/editor` and `games`.

   It is one move without any other change in the same commits, with `git mv`, at a moment when no other branch is open. Before it: every path in the CI, the packages, the deploy, the baker and the docs is found and listed. After it: the whole tests, both packages, the page and a bake.

## 2. A world of one's own with one command

`just world <recipe>`: from a fresh clone to a world one drives in.

- **A recipe is one small file**: a name, an area (a circle, a box, or a shape such as "inside this ring road"), and what of it is wanted. It says how much it downloads, how much disk and roughly how long, before it begins.
- **What it does, and says while doing it**: check the tools and install what is missing; fetch the sources (OpenStreetMap, ground heights, aerial pictures, land cover, buildings, night sky, stars); bake; list the stunts; open it in the game.
- **It can be broken off and goes on where it was.** What was fetched is kept and shared between worlds. Every source has its licence and credit beside it, and the ones that need a key say so and can be left out.
- **Recipes that come with it**: a small town (minutes, the one to begin with); several towns next to each other as one world; a whole city out to its ring road, in pieces.
- **A page to follow along** with each step explained in a few sentences, tried on a clean machine by somebody who does nothing but what it says. A test runs the smallest recipe.

## 3. Games the engine has to be able to carry

The rule: a game is TypeScript and its level files. What it needs from the engine is general and open to every game; no game has code of its own in the engine.

### The games

- **Turbo Radrun, on real roads.** The arcade racer (three stages, forks, a countdown that checkpoints extend, traffic to thread, turbo, two gears, a radio) with its stages laid along real roads. Cartoon physics. Its own look over the same world.
- **Stuntin', in this engine.** The stunt track game: low, flat shaded shapes, laps, a replay of each crash; with this engine's physics and sound. Its track pieces are in the engine already.
- **Air races.** Rings in the sky to fly through in order, with a start ring and a finish ring; time, missed rings, a ghost or rivals.
- **The relay.** One race in legs: on foot, tag; by jet ski, tag; by car, tag; by helicopter; then out of the helicopter and down by parachute. First person all the way, but for the scenes between the legs. The owner has ideas for the animations: ask before designing them.

### What each needs, and what there is

| Needed | For | Today |
|---|---|---|
| Forks, a countdown that is extended, stages of one game along real roads | Radrun | races have gates, laps, stages and penalties; forks and countdown are new |
| A handling a game may bend as far as it likes: grip, gravity, turbo, drift, air control | Radrun, Stuntin' | vehicle files and hooks, and the numbers of the tuning panel by `engine.set`; to be tried on a cartoon car, and what is missing opened up |
| **A look by class of thing**: roads, trees, buildings, ground, sky, cars each with palette, flat or banded light, outlines, texture on or off; and one over the whole picture (few colours, low resolution, scan lines) | Radrun, Stuntin' | none; games cannot set anything of the light or the picture yet |
| **Coarser shapes and textures**: a number for each class that says how many triangles and how fine a texture, by the API | Stuntin' | coarser shapes exist for what is far away; they would be chosen by a game instead of by distance |
| Rings in the air as gates, with a start and a finish that look like it | Air races | gates can hang in the air already (`race.rs`); start and finish rings, flying rivals and an editor for courses in the air are to be checked |
| Changing body or vehicle in the middle of a race, with the time running on | Relay | a game can change what the player moves with (`transport`); a race over several kinds is new |
| Parachute: jump out, fall, open, steer, land | Relay | none |
| Scenes: a camera on a path, people and vehicles that play an animation, a cut, skipped with a button | Relay, all | none in the Rust engine; the API has no camera |
| Own arms and hands in first person | Relay | not drawn on foot |
| Replay of the last seconds | Stuntin' | to be checked |

### The order

First what several of them share: the look by class with the coarser shapes; the camera and scenes; races with legs, forks and a countdown. Then the parachute. The first game to be built is the air race, because nearly everything it needs is there, and it tests the API; then Radrun, Stuntin', and the relay.

The look by class goes in after the change to rays for some of the light only and the upscaler, because all of them work on the same buffers.

## Open to games, all of it

The rule, from the owner (2026-12-31): the core is Rust, and TypeScript can hook into, change or replace every part of it, what is drawn included. A part that a game cannot reach is not finished.

1. **The hooks there are, for TypeScript.** `traffic.decide`, `vehicle.step`, `physics.step` and `camera.place` take only WebAssembly today.
2. **Races, stunts and traffic from a game**: made, changed and steered while it runs, with what is won in them.
3. **Own models, rigs and animations**, by the makers ([makers.md](makers.md)).
4. **What is drawn**: fog, clouds, light and water by hooks first, then shaders of a game's own.

This comes before the editor moves, for the editor is to need no more than a game has.

## Out of siomporas-arcade

In this order: the editor moves onto the Rust engine; what the games need from `vendor/arcade` comes into this repository, and the game API and the games leave `apps/game`; the TypeScript engine and the submodule are deleted. Later the imports turn round, and siomporas-arcade takes from Piedmont.

## Spark

[Spark](https://github.com/hotspoons/spark) is a file format of its own for simple animations on a plane in space, with an editor. A player for it in Rust is written in its own repository: it opens a file, runs its timeline and draws with wgpu or into an image, without a browser. Bindings for C and Python and a build for WebAssembly come with it. Piedmont then shows such files on billboards, screens and menus and between scenes, and a game can start them.
