# Where Piedmont stands

One line for each feature. Updated 31 December 2026. How the later work is meant to go: [dev/roadmap.md](dev/roadmap.md).

**Done**: in the main line of work, `look/rust`. **Testing**: written, and in the last tests before it goes in. **Started**: some of it is written. **Planned**: agreed, not begun.

## New, on the public site

| Feature | State |
|---|---|
| Punching and other attacks on foot | Done |
| Loops that are smooth to drive into and out of | Done |
| Every stunt piece, placed by the game or by hand in the editor: tunnels, drawbridges, corkscrews, banked turns | Done |
| Number of stunts per square kilometer in the tuning panel | Done |
| Games can change or switch off any built-in behavior | Done |
| Grass blades as soft as they were before | Done |
| Three styles of ground grass to compare | Done |
| Mouse and controller only while the game's window is in front | Done |
| Gravity in the tuning panel works for everything | Done |
| Smooth ring while a button is held | Done |
| Pictures of weapons and spells on the screen | Done |
| "Repair the world" in the pause menu | Done |
| The view widens and trembles at high speed (off, low or full) | Done |
| Calmer corn and soy fields | Done |
| Small map keeps up in fast flight, and comes back after a lost connection | Done |
| Menu themes: a world or a game chooses one of four looks, with colors and fonts of its own | Done |
| Evenly loud sound: a street, a car and a jet are nearer to each other, with a Loudness setting (full, normal, night) | Done |
| Air traffic: airliners, small planes, helicopters and fighters between the real airfields, simulated, with lights, contrails and marks on the map. Off until switched on under Time and weather | Done |
| Aircraft overhead are heard, as late as they are far | Done |
| Water: ripples without stripes, reflections without hard edges, smooth far shores | Done |
| No more stutter with stunts switched on, and no rough ground left lying over the roads | Done |

## In the last tests

| Feature | State |
|---|---|
| Missiles go off on distant ground too, and the trees there fall | Testing |
| Jets, helicopters and cars fire missiles equally fast | Testing |
| The window opens at once with "Loading" and how far it is (Mac, Windows) | Testing |
| Water level in the tuning panel, off until it is turned on; the height runs from this map's lowest ground to its highest | Testing |
| A game controller works right after a pause, and quick presses count at a low frame rate (web page) | Testing |

`main` on GitHub has all of the Rust engine since 31 December. The TypeScript game is frozen: nothing new goes into it, and it is deleted once the editor runs on the Rust engine.

## Next, in this order

| | Feature | State |
|---|---|---|
| 1 | More frames a second on large screens in the browser: the graphics card needs 24 ms for a picture of 3456 x 2000 | Planned |
| 2 | Windows package brought up to date | Planned |
| 3 | Ray tracing only for reflections, ambient occlusion and bounced light, together with upscaling (our own, FSR, MetalFX, DLSS) | Planned |
| 4 | Eyes that adapt to bright and dark | Planned |
| 5 | Slopes too steep to walk, aircraft that take damage | Started |
| 6 | Linux package | Planned |

## Bigger pieces of work

| Feature | State |
|---|---|
| The editor moves onto the Rust engine | Planned |
| The TypeScript engine is deleted, the Rust engine becomes the main project, few folders in the root | Planned, after the editor |
| What the games need from siomporas-arcade moves into this repository, before the TypeScript engine is deleted; later siomporas-arcade takes it from here | Planned |
| Spark animations on billboards, screens and menus and between scenes: a player library in Rust in the [spark](https://github.com/hotspoons/spark) repository, with bindings for C, Python and WebAssembly | Planned |
| One command that fetches all data and builds a world, with ready recipes and a guide | Planned |
| Games in TypeScript can hook into, change or replace every part of the engine, in four steps: [dev/roadmap.md](dev/roadmap.md) | Planned |
| What games can do in TypeScript: a look for each kind of thing, coarser shapes, camera and scenes, races in legs | Planned |
| Game: air races through rings | Planned, first of the games |
| Game: Turbo Radrun on real roads | Planned |
| Game: Stuntin' in this engine | Planned |
| Game: relay on foot, by jet ski, car, helicopter and parachute | Planned |

## Also on the list

| Feature | State |
|---|---|
| Better models of the aircraft you fly, inside and out | Planned |
| A page in the editor to design a menu theme, with a live preview | Planned |
| Rocks on slopes | Started |
| Split screen | Started |
| Realistic handling and reference cars | Planned |
| Craters and damage to buildings | Planned |
| Maps joined at their borders | Started |
| The radio tower at Patuxent River Road and MD 450, gone: first a huge tree, then the tower, now nothing | Open |
| Multiplayer, VR, steering wheels with force feedback, trains, new characters | Ideas: [dev/wishlist.md](dev/wishlist.md) |
