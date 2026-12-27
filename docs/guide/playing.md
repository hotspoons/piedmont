# Playing a world

A baked world plays in any modern desktop browser with WebGL 2. Open it by its address:

```
https://<your install>/#<world>
https://<your install>/#<world>?level=<level-id>
```

From the world editor, **Drive** beside the world's name (or **Drive it** in **World → Bake**) opens
the chosen world. A world deployed to Cloudflare opens on its launch
level ([Deploying to Cloudflare](cloudflare.md)).

## Two views: game and developer

The same page has two interfaces:

- **Game view**: no top bar; a dashboard, the current objective and a waypoint arrow in the lower
  left; settings in the **Escape** menu. A deployed world, or any production build, opens this way.
- **Developer view**: a top bar with a world picker, place search, a readout and buttons, plus the
  F6 tuning panel. The development server opens this way.

Switch with **Developer view** in the Escape menu, or force one in the address with `?ui=game` or
`?ui=dev`. The choice is remembered. A level's program can hide the developer view; `?ui=dev` in
the address still gets you there.

## The Escape menu

Escape, or the menu button in the top left corner, pauses the world (the car, the traffic, the
physics and the level's clock stop) and opens the menu. The sections are on the left; the one you are
on opens beside them (on a phone, in place of them):

- **Resume**, **Abandon the race** while one is on, and **Restart** (back to the start point, the level
  from the beginning), which asks first.
- **Levels**: the world's other levels, when it has more than one.
- **Playing**: how you get about (the car, on foot, on wheels, an
  animal, an aircraft, the free camera) and
  whether the world is solid (applies when the world next loads).
- **Time and weather**: the time of day, the season and the weather. The season goes by the date unless
  you pick one, and says which date that is. An hour you set is kept for next time; a date you set
  is kept until you close the tab.
- **Graphics**: detail, reflections, smooth edges, style, hill height and trees, and **Upkeep**: how well
  every place is kept, from *Idyllic* through *Lived-in* and *Worn* to *Neglected*, or as each world has it.
- **Layers**: show or hide each part of the world.
- **Sound**: mute, and the volume of everything, the engine and the interface.
- **Controls**: the keys and buttons (below).
- **Screen**: full screen, units, hiding the interface, performance stats, light or dark panels, and
  the **Developer view**.
- **Tuning panel** (F6): every live setting of the renderer and the simulation, for when you want
  to tinker. Its search box finds a setting by its name or what it does, **Changed** shows only what
  you have moved, and each setting, section or tab can be put back.
  The *display* section has the camera's tone curve and bloom (`TONEMAP`, `EXPOSURE`, `BLOOM`)
  and the haze (`AERIAL_FOG`); the *weather* section the standing water after rain (`PUDDLES`,
  `PUDDLE_DRY_RATE`) and its reflections (`SSR`); the
  *buildings* section the rooms and night lights behind the windows (`WINDOW_ROOMS`,
  `WINDOW_LIT_SHARE`, `WINDOW_LIGHTS`); the *footprint* section the travel cone that decides what
  streams first at speed (`CONE_*`).

Arrows or WASD move through the menu, Enter, Space or the A button select, Backspace or B go back,
and Start pauses.

## Controls

These are the defaults. Every one can be rebound, keyboard and gamepad separately, in **Controls** in the
Escape menu (tap a key to set it, hold it to add a second).

| Action | Keyboard | Gamepad |
|---|---|---|
| Accelerate | W, ↑ | right trigger |
| Brake / reverse | S, ↓ | left trigger |
| Steer | A / D, ← / → | left stick |
| Handbrake | Left Shift | A |
| Recover the car (put it back on the road), or get unstuck | R | Y |
| Headlights | L | X |
| From behind / first person | C | View (left centre button) |
| Fire a missile | Left Ctrl | RB |
| Machine gun (hold) | Space | LB |
| The whole map (holds the game still) | N | left stick click |
| Small map: closer / further out / its own zoom again | = / − / 0 | can be bound |
| Previous / next objective | Q / E | D-pad ◀ / ▶ |
| Open or fold the list of objectives | O | can be bound |
| Hide the interface | M | |
| Next way of getting about (Shift+Tab: the one before) | Tab | |
| Free camera / back to where you were | V | |
| On foot / back | B | |
| Get in, on or out | G | D-pad ▲ |
| Pause menu | Escape | Start |

The right stick looks around the car. The gamepad's B button is "back" in menus and is left free
while driving.

**The small map** leans back, so most of it is the way ahead, and it draws back as you go faster or
higher. The wheel over it zooms; so do = and −, and 0 puts it back. On a road the way to the next
objective is the thick yellow line, with the distance to the next turn in the corner of the map.
Things out of its sight are held at its edge. **Playing** in the Escape menu has its size, whether it
turns with you and whether it leans.

**The whole map** opens with N, a click of the left stick, or a click on the small one. The game stands
still while it is up.

| On the whole map | Mouse or touch | Keyboard | Gamepad |
|---|---|---|---|
| Move | drag | W A S D, arrows | left stick |
| Zoom | wheel, pinch | + / − | triggers |
| Turn | right drag, twist | Q / E | right stick |
| Lean | right drag | R / F | right stick |
| Mark a place, or take the mark off | click | Enter (at the ring in the middle) | A |
| Back to you, north up | button | 0 | Y |
| Close | the cross | Escape, N | B |

A mark of your own is where the way leads until you get there or remove it. **Move there** on its card
puts you on the nearest road to it; a level can turn that off. A dashed line is a stretch no road was
found for.

**On screen** there is little on purpose. The strip over the map is the job in hand: which way, what, how
far. It opens into the whole list for a few seconds when something changes, and with O or a click. Health
and breath show on the map's edge while they are not full, or in a fight. The street's name shows when it
changes; height and heading show in the air. The menu button goes while you use the keys or a gamepad, and
comes back when you move the mouse.

## Ways of getting about

**Tab** goes to the next way of getting about and **Shift+Tab** to the one before; the name shows on
screen for a moment. You keep your place, your heading and as much of your speed as the new one can
use. **V** leaves your body where it is and flies a free camera; V again goes back to it. A world may
offer only some of them, and a level can stop you changing.

- **On wheels**: car, motorcycle, ATV, bicycle, tricycle, kick scooter, skateboard, skates. They
  stop at deep water; back out of it.
- **On water**: jet ski, motor boat, rowing boat, kayak. They are put on the nearest water; where there is none
  near, Tab passes over them. They have no brakes to speak of: let go early.
- **On legs**: on foot (first or third person), horse, deer, fox. They swim, and climb out on a bank or a low pier.
- **In the air**: hawk, winged person, ornithopter, helicopter, prop plane, jet, drone, UFO. The hawk
  and the winged person also walk: Space takes off, and they land on their feet.

Out of the car the same keys mean:

| | On legs | On wheels | On water | Helicopter, drone, UFO | Plane, jet | Ornithopter, hawk, winged person |
|---|---|---|---|---|---|---|
| W / S | walk | throttle / brake, then back | throttle or paddle / back | forward / back | more / less throttle | beat faster / slow down |
| A / D | sidestep in first person, turn in third | steer | steer | turn | bank | bank |
| Mouse (click first), right stick | look | look round | look round | look round | look round | look round |
| Q / E | turn | | | turn | rudder | rudder |
| ↑ / ↓ | walk | throttle / brake | as W / S | forward / back | nose down / up | nose down / up |
| ← / → | as A / D | steer | steer | slide sideways | bank | bank |
| R / F | | recover | recover | up / down | nose up / down | climb / dive |
| Shift | run | full throttle | full throttle, or a faster stroke | faster | afterburner (jet) | faster |
| Space | jump | brake (motorcycle, ATV, tricycle), hop (bicycle, scooter, skateboard, skates) | stop | up | air brake | air brake (ornithopter), beat upward (hawk, winged person) |

**Getting in and out.** On foot, walk up to a parked car, or to something you left, and press **G**
(D-pad up). Any parked car can be taken, and so can a car in the traffic once it has stopped:
step in front of it, or wait for the lights. Its driver gets out and runs. The car becomes yours. G again gets you out beside it,
and it stays where you left it. You have to be nearly stopped, an aircraft has to have landed, and there
has to be room to stand. From a boat you step on to a pier or a bank if one is beside you, else into the water;
swim up to a boat to get back in. The car, the motorcycle, the ATV, the bicycle, the tricycle, the kick scooter, the helicopter,
the prop plane and the jet have lights (**L**).

Where there is anybody to fight, J, K, I and X (or the mouse buttons) do it: see
[People and fighting](people.md#playing-hand-to-hand).

**People about.** Where the map has sidewalks there are people on them, more by the shops and at noon, few at night
or in the rain. They wait at crossings, cars stop for them, and they run from a fight. `PEOPLE_ROAM` in the tuning panel
says how many; 0 is nobody. A game that is being played brings its own people instead.

**Boats at the shores.** Where a road comes near water that is deep enough, a few boats lie along the bank for
anybody to take. `MOORED_BOATS` in the tuning panel says how many; 0 is none. A boat runs aground where the water
gets thin: go astern, or steer for the deeper side, and it comes off.

**Going into buildings.** Doors open as you come to them and close behind you. Front and shop doors
open for people, small animals and anything else that fits. Garage and loading doors open for a vehicle that
drives up to them, so you can park inside. Houses, garages, offices and shops are furnished; a shop
goes by what the map says trades there.
A tall building has a lift in its lobby: **G** at its doors takes you up to the roof, and down again.

On a gamepad the left stick moves or steers and the right one looks; RB runs, A jumps or brakes. The
triggers are the throttle and the brake, or up and down for what hovers.

**Gamepads** use the standard layout, including pads a browser reports in a non-standard way. Turn
the pad on or off and set **Rumble** strength in the menu's Controls. Rumble responds to bumps,
grass and your own collisions.

**Phones and tablets** get a lighter build automatically (less terrain detail, smaller imagery,
fewer nearby trees), an on-screen move pad and driving buttons. Add `?lite` to the address to get
the light build on a desktop.

Where a level gives you magic or weapons, T casts, Z picks the next spell and Y the next weapon: see
[Magic, weapons and pick-ups](magic.md#playing).

## Lamplighters

A game that plays on any map: **Escape → Games → Lamplighters**, or `#<world>?game=lamplighters` in the address. Five sparks are loose in the town and it is getting dark. Bring them all
back, then put down the Warden, who wants the lamps out.

Each spark is somewhere a different way of getting about is good for:

| Spark | Where | Good for it |
|---|---|---|
| the runner | going down a road at 30 mph; it tires while you are close behind | anything with an engine |
| the percher | on a roof, or over the treetops | the helicopter, wings |
| the drifter | circling high up | the helicopter, wings, the ornithopter |
| the shy one | in rough ground, and runs when you come near | the stag, the horse, the ATV |
| the one they hold | among four of the Hush, who like things quiet | your fists and your magic, on foot |

- Vehicles and a horse stand about near the start, and more near the sparks. **G** gets in and out. The
  helicopter has to land first.
- You start with two spells. **Spark** hits. **Stag** makes you a stag until you cast it again or run
  out of breath. Each lamp teaches you another: Wings, Gust, Ward, Nova.
- **Q** and **E** change which spark the marker points at, except in what uses them to turn.
- You win with five lamps and the Warden down. You lose when the daylight runs out, or when you are knocked
  out three times.
- A lamp gives 500 and 40 seconds of daylight. Doing it a way you have not used yet gives 300 more. Knock-outs give
  50, the Warden 800, and what daylight is left counts too.

To make it the goal of a level, see [A whole game](magic.md#a-whole-game).

## Levels, races and the finish screen

A **level** is a world with something to do: a car to drive, a time of day, traffic, objectives,
races. The objective and score are in the lower-left widget. Driving into a race's start ring
starts it; the gates, laps and time appear while it runs.

When a level ends you get a finish screen: your car on a turntable, the result, the winnings or
score counting up with its breakdown, and the buttons **Next stage** (when the level names one),
**Restart** and **Exit to menu**.

## Address options

Options go after the world, inside the hash, as `#<world>?key=value&flag`:

| Option | Effect |
|---|---|
| `level=<id>` | open on a level |
| `game=<id>` | play a ready-made game on this world: `lamplighters`, `scuffle` |
| `season=winter`, `spring`, `summer`, `autumn` | the season |
| `upkeep=idyllic`, `lived-in`, `worn`, `neglected`, or `0` to `1` | how well the place is kept |
| `style=realistic`, `fantasy` | the visual style |
| `ui=game`, `ui=dev` | the interface (above) |
| `phys=0`, `phys=1` | physics off or on for this load |
| `lite` | the light build |
| `aa=0`, `aa=1` | anti-aliasing off or MSAA for this load |

## If it runs slowly

- **Graphics → Detail** in the Escape menu sets how much geometry is drawn: start at Low and raise it.
- **Performance stats** (or F7) shows the frame rate, frame-time percentiles, draw calls and memory.
- Layers you do not need (grass, trees, buildings) can be hidden under **Layers**.
