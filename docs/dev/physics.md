# Physics

This page is about the Rust version, `rust/crates/engine`. The web version is at the end; it is to be retired.

Solid things are Rapier's (`rapier3d`). It takes 120 steps a second whatever the picture rate is, at most 12 for one picture; what is over
is dropped (`clock.rs`). Axes: x east, y up, z south. Metres, kilograms, seconds.

## What moves by which rules

| What | File | How |
|---|---|---|
| The car under the player | `car.rs` | a solid box on four springs (Rapier's ray-cast vehicle), and helps for the driver |
| On foot, animals, bicycles, motorcycles | `modes/mod.rs` | moved by hand: speed, turn and height by rule, stopped by what is solid |
| Boats | `modes/boat.rs` | the same, on the waves; bow, middle and stern touch piers and the bottom |
| Aircraft | `modes/air.rs` | lift, drag and stall for wings; rotors and the rest by simpler rules |
| Traffic | `piedmont-core`, `roads.rs` | follows its lanes and never uses the car physics; it pushes and is not pushed. Whatever it drives, it brakes at up to 8 m/s² |
| What breaks | `wreck.rs`, `dents.rs` | poles, trees and barriers by energy, dents by the blow. What a crash could do: [collision-damage.md](collision-damage.md) |

Nothing in the game is towed.

**What is solid** is only what is near: the ground within 180 m as heights on a 1 m grid, posts and trees within 60 m, houses within 150 m,
decks within 170 m (`physics.rs`, `solid.rs`). `physics.rs` has the table of who touches whom (`Layer`).

**Handling** is a profile of numbers for each vehicle (`vehicles.rs`), and every one can be turned in the tuning panel (`handling.rs`). The
one idea behind them is `yawAssist`: at 0 the tires decide how the car turns, at 1 the steering wheel does.

## How the springs carry a car

**On every road** they are the web version's to the bit (`tests/car.rs`, five cars), with one exception:

**A spring can push at least the whole weight of its vehicle** (`Profile::most`, setting `springLoad`, 1 by default). Profiles say 30,000 N
for nearly every vehicle. Four times that is eight times the weight of a car, and less than the weight of a city bus, which lay on the road
even when parked. The rule only changes vehicles over 3,058 kg.

| | City bus before | now | Box truck before | now |
|---|---|---|---|---|
| Floor over the road, parked | 0.05 m | 0.30 m | 0.32 m | 0.32 m |
| Body on the road in 3 s at 72 km/h | all of it | never | 87 % | never |
| Stops from 50 km/h | 10.1 m | 15.3 m | 11.7 m | 13.9 m |
| Leans in a slalom | 3.8° | 0.8° | 3.3° | 0.8° |

They stop later because the floor no longer helps to brake: 6.3 m/s² for the bus. Buses and trucks in the traffic do not drive by this. In
ten minutes on a real map they braked harder than that for 0.8 s out of 4,044 s of rolling (test `long_ones_get_on_with_the_rest`).

**On a surface that carries**, one whose collider has the mark `physics::CARRIES`, the springs do two things more (`Car::stops`):

- They end in rubber. A loop taken at 30 m/s presses a car on with some 6 g, and its springs carry about 3.
- They are damped by how fast they really get shorter. Rapier goes by the speed of the car into the road under the wheel, which in a
  hollow is never nothing, so that a loop was a brake.

The ways of stunts have the mark. A surface of a game's own gets it with `.user_data(CARRIES)` or `Physics::carries(body, true)`. The setting
`bumpStop` says how firm the rubber is; 0 is none. A fall of more than seven metres (12 m/s) crushes it: then the floor comes down, and that
is a blow.

**Where such a surface begins** the rubber starts at the height the spring has just then, and rises from there with 1.5 m/s². Otherwise it
threw a car up that was pressed low at that moment. The push now changes by at most 2.4 m/s² from one step to the next (it was 9.9).

**Why not on every road.** Rubber that holds a car in a loop at 54 m/s throws it up at a curb of 12 cm. 54 choices of its limit, its
rebound, its firmness and how long it waits at an edge were tried with every car, and none was good at both.

### What that gives

Mean damage of a clean drive, 0 to 1, over all speeds, driven and coasting: before all this, and now.

| | Cars and vans | Buses and trucks | Motorcycles driven as cars |
|---|---|---|---|
| Loop | 0.89 to 0.00 | 0.86 to 0.36 | 0.90 to 0.15 |
| Corkscrew | 0.62 to 0.00 | 0.46 to 0.00 | 0.59 to 0.17 |
| Ramps | 0.18 to 0.00 | 0.51 to 0.01 | 0.29 to 0.00 |
| Hump | 0.12 to 0.00 | 0.33 to 0.02 | 0.21 to 0.00 |
| Jump | 0.29 to 0.04 | 0.60 to 0.02 | 0.38 to 0.05 |

Trucks take the loop without a scratch. Buses do not get through: they are 12 m long, and their ends reach the way before their wheels do.

## Known and not mended

Measured with `tests/natural.rs` (a table of what everything can do) and `tests/stunts.rs`. Most of it comes from the web version, and
some of it may be wanted: this is a game.

| What | Now | In life |
|---|---|---|
| On foot, up a slope of 200 % (63°), unless the rows below are turned | 6.4 m/s, as on the flat. Horse and deer too | nobody runs up more than some 100 % |
| A plane flown into the ground at 61 m/s, unless the row below is turned | nothing happens, it rolls on | a wreck |
| Falling 20 m on foot | the picture shakes | badly hurt |
| Cars rolling on from 100 km/h, 10 s without gas | 68 km/h | about 90 |
| Braking from 100 km/h | 20 to 24 m for most cars (1.7 to 2 g) | 35 to 40 m |
| Box truck to 100 km/h | 5.3 s | 20 s and more |
| Grip in a bend | 1.2 to 1.4 g, bus and truck too | 0.9; a bus tips at about 0.5 |
| Nose of small cars in a full stop | touches the road: classic-roadster, hot-hatch, interceptor, kei | it does not |
| A dip of 60 m radius at 72 km/h | the everyday car's floor scrapes | the springs take it |
| A sharp crest on an ordinary hill, 126 km/h | scrapes, 134 to 204 J/kg lost | a hard jolt |
| Loop, coasting, the everyday car at 38 and 54 m/s | 4 and 14 % of the energy is lost beyond air and tires | about none |
| Motorcycles driven as cars | fall over in loop and corkscrew | a real one leans |

## Steep slopes and crashes

Both are rows of the tuning panel, and a world can have its own values (below). The web version has neither: there every slope is walked up
and nothing harms an aircraft. `tests/modes.rs`, which compares with it to the bit, turns them off (`Steep::OFF`, `dumps: false`).

**Steep slopes on foot** (`modes::Steep`, owner `steep`): 30, 47 and 50°. At 90 all three are never.

| Row | What it does | At 30, 47 and 50 |
|---|---|---|
| `slow` | from here on one climbs more slowly | 6.4 m/s up to 30°, 4.5 at 35°, 2.6 at 40°, 0.8 at 45° |
| `most` | nobody gets up more, running or jumping | stands still at 49° |
| `slides` | from here on one slides down | at 55° 20 m down in 6 s, at 63° 55 m |

What has four legs gets 5° more of each. A slope counts only where all the ground within 1 m is as steep: stairs are flat on every tread,
and a curb, a porch or a bank a man's height is over before that. On those the path is the same to the bit as with the rows at 90
(`stairs_and_kerbs_are_no_slopes`). Whoever goes slantwise has less of a slope. People of the town keep to their paths and know none of this.

On real maps (`tests/places.rs`: walks each way with the rows at 90 and as they come; "no longer" is what only the first got to the end of):

| Map | Ways walked at 90 | No longer | Of these stairs, bridges, trails | What they are |
|---|---|---|---|---|
| ellicott-city-md | 8,003 | 16 | 0 of 22, 29, 290 | creek and yard banks of 2.3 to 16 m, 48 to 68° |
| annapolis-md | 6,817 | 4 | 0 of 8, 13, 223 | banks of 2 to 6.6 m, 54 to 59° |
| dc-core | 12,501 | 8 | 0 of 56, 0, 1,355 | banks of 2.1 to 6.2 m, 50 to 62° |
| patapsco-river-md (in pieces) | 2,809 | 4 | none tried | cuttings of 1.9 to 8.1 m, 51 to 58° |

**Aircraft damage** (`rides::Harm`, owner `aircraft`, row `harm`): 1. At 0 nothing harms one. The harm is on the scale of a car's `damage`,
0 to 1, and scripts read it in the same place.

- It goes by the speed into the ground or a wall: up to 6 m/s is a hard landing and costs nothing, 14 m/s is a wreck. A helicopter and an
  omnicopter take what they sink at with the key for down held, and 15 % more.
- Ground that rises under it adds to that, if it goes on rising for 12 m. A plane that is braked on its wheels has
  no lift (`Intent.dumps`). NOT SOLVED: bumps of a real runway still throw a plane or a jet up at speed, and the fall harms it, up to a wreck
  (`nobody_is_harmed_by_an_ordinary_landing` in `tests/places.rs` fails). This has to be mended before damage is on in a release.
- With a wing or the nose down first, up to 35 % of the speed along the ground counts too.
- A wreck goes up as a small blast of `arms.rs`, its engine is off, and it lies there. R or a new one mends it.
- Saucers, and what lands on its feet, are not harmed.

| Damage at 1 | Plane | Jet | Helicopter | Omnicopter |
|---|---|---|---|---|
| Landing at 1.5 and at 4.5 m/s down | 0 | 0 | 0 | 0 |
| 10 m/s down, the helicopter 14 | 0.39 | 0.44 | 0.43 | 0.11 |
| A dive at 61 m/s | wreck | wreck | wreck | wreck |
| On one wing at 61 m/s along the ground | wreck | wreck | wreck | wreck |

**A world's own values** are in its definition: **Physics** in the world editor, `look.numbers` in its `tuning.json`:

```json
{ "look": { "numbers": { "steep.slow": 90, "steep.most": 90, "steep.slides": 90, "aircraft.harm": 0 } } }
```

Any number of the engine's own rows can stand there under the name the tuning panel keeps it by; what is not known, or belongs to one vehicle
(`handling.*`), is told and left (`papers.rs`, `World::number`). The panel takes a world's number for what the game comes with, so nothing
of it is kept for the next world, and whoever moved the row themselves still has it their way. A game sets one with
`engine.set('steep.most', 60)` and reads all with `engine.settings()`.

## What cars would need to drive as in life

A list and no more: nothing of it is in the game, and a game may well want its cars as they are. The goals are typical figures for such a
vehicle, from general knowledge and not from data sheets. The numbers were tried in the engine and give what the table says.

For all of them: `fanPerKg` 0 (now 6), `rollingPerKg` 0.15 (0.45), `dragPerKg` 0.0004 (0.0009). From 100 km/h without gas that leaves 85 km/h
after 10 s (68).

| | 100 km/h in, s | Stops from it in, m | Bend, g | `powerPerKg` | `topSpeed` | `brakePerKg` | `gripFront`, `gripRear` |
|---|---|---|---|---|---|---|---|
| taxi | 5.6 → 10.0 | 33 → 40 | 1.32 → 0.77 | 5.4 → 3.1 | 73 → 61 | 10.8 → 9.3 | 1.38, 1.31 |
| kei | 4.6 → 14.0 | 20 → 41 | 1.32 → 0.77 | 6.6 → 2.5 | 64 → 45 | 17.9 → 9.1 | 1.38, 1.31 |
| classic-roadster | 3.9 → 9.5 | 22 → 42 | 1.38 → 0.75 | 7.8 → 3.3 | 66 → 60 | 16.7 → 8.9 | 1.38, 1.31 |
| hot-hatch | 3.7 → 6.5 | 22 → 36 | 1.32 → 0.91 | 9.5 → 4.6 | 78 → 82 | 16.4 → 10.4 | 1.64, 1.56 |
| interceptor | 2.4 → 6.5 | 24 → 39 | 1.37 → 0.82 | 12.1 → 4.5 | 92 → 86 | 15.4 → 9.6 | 1.47, 1.39 |
| muscle | 2.5 → 4.5 | 24 → 36 | 1.40 → 0.98 | 11.8 → 6.5 | 104 → 93 | 15.2 → 10.4 | 1.64, 1.56 |
| sports-saloon | 2.6 → 4.2 | 23 → 35 | 1.38 → 1.00 | 11.0 → 6.9 | 101 → 91 | 15.6 → 10.7 | 1.67, 1.59 |
| supercar | 2.2 → 3.0 | 15 → 31 | 1.40 → 1.29 | 13.0 → 9.5 | 163 → 121 | 24.3 → 12.1 | 1.98, 1.88 |
| rally | 2.1 → 3.5 | 23 → 35 | 1.74 → 1.02 | 17.7 → 8.7 | 60 → 59 | 21.1 → 10.7 | 1.72, 1.64 |
| pickup | 2.5 → 7.5 | 29 → 43 | 1.36 → 0.73 | 12.0 → 4.2 | 94 → 57 | 12.7 → 8.7 | 1.29, 1.23 |
| panel-van | 3.8 → 13.0 | 36 → 46 | 1.27 → 0.63 | 7.9 → 2.5 | 66 → 53 | 9.9 → 8.1 | 1.21, 1.15 |
| box-truck | 5.3 → 25.0 | 54 → 55 | 1.21 → 0.42 | 6.5 → 1.6 | 42 → 39 | 6.3 → 6.7 | 0.63, 0.59 |
| city-bus | 13.2 → 45.6 | 59 → 60 | 1.26 → 0.41 | 5.4 → 1.7 | 30 → 31 | 5.7 → 6.1 | 0.56, 0.53 |

`gripFront` and `gripRear` are 1.35 and 1.25 now, for the rally car 2.40 and 2.30; its fan is 0 already, its rolling 0.40 and its drag 0.0007.
Trucks and buses brake as in life now. The hero car (`drive`: 1.9 s, 11 m, 3.25 g) is meant to be what it is. Without the fan the stunts
would have to be driven again: nobody has tried loop and corkscrew with these numbers.

## Checking

No graphics card is needed: `sh rust/tools/test.sh engine`. Before a branch is called ready, `sh rust/tools/test.sh all`, because every row of
the tuning panel is tried in the app's tests.

- `tests/stunts.rs` holds what is said here. `-- --ignored --nocapture table` prints every drive (`STUNT_VEHICLES=all`, `STUNT_ONLY=loop`);
  `heavy`, `stands`, `hills` and `buses` are other tables.
- `tests/trail.rs` prints drives of every car on ordinary roads as bits. Two versions that drive alike print the same.
- `tests/car.rs` and `tests/modes.rs` compare with drives recorded from the web version.
- `tests/wreck.rs`, table `barrier`: a car against a concrete barrier, by its speed.

**Traps.** A blow is only told of from 30 kN, so `damage` 0 does not mean that nothing touched: count the contacts. A thing made solid is
seen by queries only after `Physics::show`. A mesh has no weight of its own: `Physics::fixed` gives it density 0, or wheels on it neither
brake nor roll.

## The web version

Rapier in the browser, wrapped by the shared engine (`@apex/engine/physics/`: `world.ts`, `vehicle.ts`, `profiles.ts`, `terrain.ts`) and bound
to a map by `game/world/physics.ts`; the car is `game/vehicle/rapiercar.ts`. Physics is on by default, `?phys=0` turns it off. Its buses still lie on
the road, and its loops still scrape.

Further reading: [specs/PLAN-PHYSICS.md](specs/PLAN-PHYSICS.md), [specs/PLAN-VEHICLES-ACTORS.md](specs/PLAN-VEHICLES-ACTORS.md).
