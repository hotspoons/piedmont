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
| On foot, up a slope of 200 % (63°) | 6.4 m/s, as on the flat. Horse and deer too | nobody runs up more than some 100 % |
| A plane flown into the ground at 61 m/s | nothing happens, it rolls on | a wreck |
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
