# What a crash does to a vehicle

Status: **a design, nothing of it is built.** Numbers marked *est.* are worked out and not measured. What a missile does to the ground and
to buildings is in [damage.md](damage.md).

## 1. How it is today

| Step | Where | What it does |
|---|---|---|
| A blow is told of | `physics.rs`, `Hits` | Rapier reports a contact that pushes with more than 30 kN. Its impulse is the sum over all contact points, in N s |
| It becomes damage | `car.rs`, `Car::hit` | impulse / (40 x mass) is added to one number from 0 to 1. A fall faster than the profile's limit adds 0.35 |
| It becomes dents | `dents.rs` | the skin is pressed in at the nearest of 16 places, 18 mm for each 1,000 N s over 800, at most 35 cm. The graphics card bends the shared model |
| It is felt | `feel.rs`, scripts | the pad shakes, and a script can read the number |

**What is wrong with it:**

1. **The same crash gives another number each time.** The built-in car (`drive`) against a concrete barrier, planted just now or half a second
   before: 0.01 and 0.24 at 9 m/s, 0.21 and 0.11 at 8 m/s, 0.56 and 0.38 at 14 m/s (`tests/wreck.rs`, table `barrier`). One blow is spread
   over several steps of 1/120 s, and what falls under 30 kN in a step is lost.
2. **Damage does nothing.** A car at 1.0 drives like a new one.
3. **Nothing gives.** The body is a hard box, so a car springs off a wall, rears up and goes over: at 23 to 29 m/s against the barrier the
   same car ends on its roof or side, or turns end over end. Part of that is meant: `wreck.rs` turns over whoever meets something solid
   head-on at more than 13 m/s ("Flip speed"). A real car crumples and stays on its wheels.
4. **Only cars have it.** On legs, in the air and on the water a blow only shakes the camera.
5. **The ground never dents.** That is meant (a car that lies on it would dent for ever), but a car that falls on its roof stays smooth.

## 2. One crash is one event

Blows on the same vehicle from the same thing are gathered from the first contact until there has been none for 0.1 s. Then the crash is
told once, with: with whom, where, which way, and **how much speed the vehicle lost** in m/s along the blow. That is the number crash
research uses, and it does not depend on how the steps fall. It is worked out from the vehicle's speed before and after, less what
gravity, tires and air did, and not from the sum of the contact points.

- The threshold for each step goes down to 5 kN, and a crash that took less than 1.5 m/s is forgotten. So curbs and hedges stay free.
- The pad and the sound do not wait: they go by the first step, as today.

## 3. From speed lost to harm

| Speed lost | Everyday words | Harm (*est.*) |
|---|---|---|
| under 1.5 m/s | a nudge | 0 |
| 4 m/s | a dented wing | 0.08 |
| 8 m/s | towed away | 0.3 |
| 15 m/s | a wreck | 1.0 |

Harm grows with the square of the speed lost, as energy does: `(lost / 15)²`. A profile can say another number than 15 (`crashSpeed`), so
that a rally car holds more and a game can have cars of rubber or of glass.

## 4. The front gives

A real front end gives way over about half a metre, at some 20 to 30 g. Here the solid box stays as it is, and **the push is limited**:

- While a crash lasts, the contact may push with at most `crush` x mass (250 m/s² to begin with, *est.*). What it does not stop in one step
  it stops in the next ones, and the box may go into the wall by as much as is left of the 50 cm of that side.
- What was used up is used up: the next blow on the same side is harder. The dents are drawn from the same number, so what one sees and
  what is left always agree. The dents lose their own rule.
- Nothing springs back: the speed out of a crash is at most a tenth of the speed in.

How to do it in Rapier: a hook on the contact (`PhysicsHooks::modify_solver_contacts`) that limits the impulse, for vehicles only. **This is
the open question.** A trial must show that it holds against a wall that is a mesh, and that a car is never left inside something. If it
does not hold, the way back is a slow-down by hand while the shape of the wall is asked by a cast, as `World::ram` does already.

With this the flip at a barrier should go by itself. The setting `over` ("Flip speed") stays for games that want it.

## 5. What harm does

Four parts, each from 0 to 1, by where the blows were. All off for a game that wants cars to stay whole.

| Part | Hit from | What one notices |
|---|---|---|
| engine | the front | up to 60 % less power, smoke from half on |
| steering | the front corners | pulls to one side, by up to 3 degrees |
| wheel, each of four | its corner, or a hard landing | less grip on it, and it leans |
| body | everywhere | doors and bumpers come loose, glass breaks. No effect on driving |

A car never becomes undrivable by a single part: at the worst it limps at 30 km/h, so that nobody is stranded. R repairs it, as today.

**Off, or mild, by default?** That is a question for the owner. The proposal: looks on, effect on driving off.

## 6. Everything else that moves

- **Boats and aircraft** get rule 2 and 3 with their own `crashSpeed`. Today a plane can be flown into the ground at 61 m/s and rolls on.
- **Who falls** on foot is hurt by the same table: 20 m is 20 m/s, and that is the end of the table.
- **Traffic** that is hit becomes a car like any other already, so it gets all this.

## 7. In small pieces

| | What | How we know it holds |
|---|---|---|
| 1 | one crash, one event, told by the speed lost | the table `barrier` at both waiting times: the same harm within 5 % at each speed from 8 to 20 m/s; a clean stunt still 0; every ordinary drive the same to the bit |
| 2 | harm by the square, `crashSpeed` in the panel | 4, 8 and 15 m/s against a wall give the table's numbers within 10 % |
| 3 | the front gives | 50 km/h against a wall: stopped within 50 cm, out at less than 1.5 m/s, on its wheels; never inside a wall in 1,000 random crashes |
| 4 | parts, with a switch | each part alone changes what it says and nothing else; off is the same to the bit |
| 5 | boats, aircraft, on foot | one test each |

1 and 2 are small and worth doing alone. 3 is the one that changes how a crash feels, and the one that can fail.
