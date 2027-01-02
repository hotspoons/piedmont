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
- **Time and weather**: the time of day, the season and the weather. The season goes by today's
  date. *Pick a date* opens a slider with a stop for every day of the year and one for the year, or you can have a
  season whatever the date. With *Real* weather you choose where it is from: *Current*, what it is like outside there now,
  or *Season date and time*, what it was like at the date and hour you set, back to about 1950 (radar from 2013), or the
  forecast for up to a week ahead. Set 29 October 2012 for Hurricane Sandy. Real weather asks the US National Weather
  Service and the Iowa Environmental Mesonet, whose servers see your network address, and nothing is asked until you choose
  it. An hour you set is kept for next time; a date you set is kept until you close the tab.
  **Flights** puts aircraft in the sky. *Simulated* makes up arrivals and departures at the real airports round the map.
  *Live* shows the aircraft that are there now, where the server offers it; otherwise, and at any other date, they are
  simulated. **Aircraft on the map** marks the near ones with callsign and type. The common airliners, business jets,
  light aircraft, military types and helicopters have their own shape; others get one of their size.
- **Graphics**: detail, reflections, smooth edges, style, hill height and trees, and **Upkeep**: how well
  every place is kept, from *Idyllic* through *Lived-in* and *Worn* to *Neglected*, or as each world has it.
  The picture opens in the dark, as eyes do: a tunnel is dim at first and then readable, and coming out is bright for a moment before they close again.
- **Layers**: show or hide each part of the world.
- **Sound**: mute, and the volume of everything, of the engine, of all effects, and of each kind of them: surroundings, weather, tyres and vehicles, weapons, menus.
- **Controls**: the keys and buttons (below).
- **Screen**: full screen, units, hiding the interface, performance stats, light or dark panels, and
  the **Developer view**.
- **Tuning panel** (F6): every live setting of the renderer and the simulation, for when you want
  to tinker. Its search box finds a setting by its name or what it does, **Changed** shows only what
  you have moved, and each setting, section or tab can be put back. Lengths and speeds follow
  **Screen → Units**: feet and mph, or meters and km/h.
  The *display* section has the camera's tone curve and bloom (`TONEMAP`, `EXPOSURE`, `BLOOM`)
  and the haze (`AERIAL_FOG`); the *weather* section the standing water after rain (`PUDDLES`,
  `PUDDLE_DRY_RATE`) and its reflections (`SSR`); the *buildings* section the rooms and night
  lights behind the windows (`WINDOW_ROOMS`, `WINDOW_LIT_SHARE`, `WINDOW_LIGHTS`); the *footprint*
  section the travel cone that decides what streams first at speed (`CONE_*`).
  Under **Water**, **Water level** is off. Turned on, **Height** runs from the lowest ground on this
  map to the highest — about sea level to 400 ft on a Washington map, and from the valley floor to
  the peaks about Boulder — and raising it floods the land below that height. Off, the map keeps
  its own water.

Arrows or WASD move through the menu, Enter, Space or the A button select, Backspace or B go back,
and Start pauses.

## Controls

These are the defaults. Every one can be rebound, keyboard and gamepad separately, in **Controls** in the
Escape menu (tap a key to set it, hold it to add a second).

**In everything**

| Action | Keyboard | Gamepad |
|---|---|---|
| Get in, on or out | G | Y |
| Beside a car: put on what is in it | U | hold LB |
| Reset the vehicle (put it back on the road), or get unstuck | R | hold Y |
| Next view: from behind, first person (on foot too: there is no separate way of getting about for it); in the air also locked to the aircraft | C | View (left centre button) |
| Pause menu | Escape | Start |
| The whole map (holds the game still) | N | D-pad ▼, unless the game uses it |
| Small map: closer / further out / its own zoom again | = / − / 0 | can be bound |
| Open or fold the list of objectives | O | can be bound |
| Hide the interface | M | |
| Next way of getting about (Shift+Tab: the one before) | Tab | D-pad right, left |
| A new one of the vehicle the switch lands on | hold Tab, half a second | hold D-pad right or left |
| Free camera / back to where you were | V | |
| On foot / back | B | |

**Getting into a car as you are.** On foot, on a skateboard, skates or a kick scooter, or with wings while you stand, you
can get straight into a car. What you had on goes into the car with you. You always get out on foot with nothing on. Beside
the car, hold LB (U on the keyboard) for a list of what is in it and pick one to put it on; it also has *On foot*, which puts
it back. The car keeps it all, however often you take something out. Motorcycles, bicycles and everything bigger do not fit.
In a fight LB is still the guard.

Y answers when you let it go; held, a ring fills and then the vehicle is reset. On foot Y is also
the heavy blow. With somebody after you at arm's length it is the blow, even beside a car. Otherwise,
beside anything you can get into, it is the door. With nothing to get into and people about it is the blow.

**As an animal** (horse, deer, fox, hawk)

| Action | Keyboard | Gamepad |
|---|---|---|
| Bite what is close in front, the nearest first: a person, a vehicle, another animal. With nothing there: graze, until you move | J, click | X |
| Leave a heap | X | B |
| Dodge, in a fight | Left Ctrl | RB |

People are hurt and run or fight back, a car gets a dent, and a horse that stands about bolts. A heap is as big as the
animal; it is gone after four minutes, or when there are sixty.

**Driving a car**

| Action | Keyboard | Gamepad |
|---|---|---|
| Accelerate | W, ↑ | right trigger |
| Brake / reverse | S, ↓ | left trigger |
| Steer | A / D, ← / → | left stick |
| Handbrake | Left Shift | A |
| Headlights | L | X |
| Horn | F | |
| Look round the car | drag the mouse | right stick |
| With weapons aboard: missile, machine gun (hold) | Left Ctrl, Space | RB, LB |
| Without: hold a gun out of the window, fire it | hold Left Ctrl or the right mouse button; Space or click | hold RB; LB |
| Previous / next objective | Q / E | D-pad ◀ / ▶, unless the game uses them |

**A gun out of the window.** A car from the street has no weapons of its own, so the driver uses what is in
their hand. Hold RB and the arm comes out; the right stick aims; LB fires. On a motorcycle or a bicycle it is the
rider's left hand. (On a bicycle and boards Space is the hop, so J or a click fires.) With no gun on you there is
nothing to hold out, unless the world or the game gives drivers one. People run from shots and drivers hurry off.

**The D-pad** belongs to the game you are playing, which says what it does. In a game's own menu it moves, A
chooses and B leaves. Where a game has a list of objectives and says nothing else, ◀ and ▶ go through it (Q / E),
and on foot with more than one spell ▼ is the next spell. Otherwise ▼ opens the whole map and shuts it again. While nothing has a use for ◀ and ▶ they change what you get about in: the one before and the
next, as Shift+Tab and Tab do. Held for half a second as
it lands on a vehicle, there is a new one without a scratch on the nearest road and you are in it; the old one stays
parked, and the last six of those are kept. A game that keeps you in one vehicle, or a button you have bound yourself, comes first.

The gamepad's B button is "back" in menus and is left free on the road.

**The small map** leans back, so most of it is the way ahead, and it draws back as you go faster or
higher. The wheel over it zooms; so do = and −, and 0 puts it back. On a road the way to the next
objective is the thick yellow line, with the distance to the next turn in the corner of the map.
Things out of its sight are held at its edge. **Playing** in the Escape menu has its size, whether it
turns with you and whether it leans.

**The whole map** opens with N, D-pad ▼ or a click on the small one, whatever you are. The game stands
still while it is up.

| On the whole map | Mouse or touch | Keyboard | Gamepad |
|---|---|---|---|
| Move | drag | W A S D, arrows | left stick |
| Zoom | wheel, pinch | + / − | triggers |
| Turn | right drag, twist | Q / E | right stick |
| Lean | right drag | R / F | right stick |
| Mark a place, or take the mark off | click | Enter (at the ring in the middle) | A or X |
| Go there | hold the button | hold Enter | hold A or X |
| Back to you, north up | button | 0 | Y |
| Close | the cross | Escape, N | B |

The map does not stop at its edge: you can move well past it, and zoom all the way in anywhere.

The map names the city and the state of where you are, and of a mark you drop.
A mark of your own is where the way leads until you get there or remove it. **Move there** on its card
puts you on the nearest road to it, and so does a long press on any place of the map, with whatever you are in; a ring
fills while you hold. On the water, or where no road is near, you come down on the spot itself, and what was flying goes
on flying. **Teleport from the map** in **Playing** turns that off, and a level can too. A dashed line is a stretch no road was
found for.

**On screen** there is little on purpose. The strip over the map is the job in hand: which way, what, how
far. It opens into the whole list for a few seconds when something changes, and with O or a click. Health
and breath show on the map's edge while they are not full, or in a fight. The street's name shows when it
changes, and not when the map has no name for it; height and heading show in the air. The menu button goes while you use the keys or a gamepad, and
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
- **On legs**: on foot, horse, deer, fox. They swim, and climb out on a bank or a low pier.
- **In the air**: hawk, winged person, ornithopter, helicopter, prop plane, jet, drone, UFO. The hawk
  and the winged person also walk: Space takes off, and they land on their feet.

Out of the car the same keys mean:

| | On legs | On wheels | On water | Helicopter, drone, UFO | Plane, jet | Ornithopter, hawk, winged person |
|---|---|---|---|---|---|---|
| W / S | walk | throttle / brake, then back | throttle or paddle / back | forward / back | more / less throttle | beat faster / slow down |
| A / D | sidestep in first person, turn in third | steer | steer | turn | roll | bank |
| Mouse (click first) | look | look round | look round | look round | look round | look round |
| Q / E | turn | | | turn | rudder | rudder |
| ↑ / ↓ | walk | throttle / brake | as W / S | forward / back | nose down / up | nose down / up |
| ← / → | as A / D | steer | steer | slide sideways | roll | bank |
| R / F | | reset | reset | up / down | nose up / down | climb / dive |
| Shift | run | full throttle | full throttle, or a faster stroke | faster | afterburner (jet) | faster |
| Space | jump | brake (motorcycle, ATV, tricycle), hop (bicycle, scooter, skateboard, skates) | stop | up | air brake | air brake (ornithopter), beat upward (hawk, winged person) |
| Left Ctrl | | gun out | | guns (helicopter) | guns | |
| X | dodge | | | rocket (helicopter) | rocket (jet) | |

and on a gamepad:

| | On legs | On wheels | On water | Helicopter, drone, UFO | Plane, jet | Ornithopter, hawk, winged person |
|---|---|---|---|---|---|---|
| Left stick | walk | steer | steer | tilt: forward, back, sideways | roll and pull (below) | bank and pitch |
| Right stick | look | look round | look round | look round | look round | look round |
| LB / RB | guard, or held beside a car what is in it / next weapon | gun: fire / hold out | | turn left / right | rudder | rudder |
| Triggers | left: map | brake / throttle | brake, then back / throttle, to the floor for all of it | down / up | right: more throttle, to the floor for the afterburner; left: less, then the brake | right: beat faster; left: slow down |
| A | jump | brake, hop | stop | faster | air brake | air brake, beat upward |
| X | strike, fire | headlights | headlights (motor boat) | guns (helicopter) | guns | |
| B | dodge | | | rocket (helicopter) | rocket (jet) | |
| Left stick click | run: on, off | | | lights | lights | lights |

**The jet.** Hold the right trigger all the way down (Shift on the keyboard) for the afterburner: a long flame, a deeper roar,
and about 820 mph near the ground against 650 without it. Higher up the air is thinner and it goes faster still, past 1000 mph at 20,000 feet. A lighter pull only opens the
throttle, which stays where you leave it. The left trigger closes it and is then the brake. Rolled on its edge with the
stick right back it turns at 9 g; slow down for a tighter turn. In anything fast the view widens and the camera
drops back as you accelerate: `SPEED_FOV` and `SPEED_SHAKE` in the tuning panel turn that down, and a system set to reduced motion has none of it.
In the desktop game it is **Speed effects** on the Graphics page: off, low or full.

**Landing and getting out.** Anything with wings that has come to rest on the ground is parked: it stays there with the
triggers let go, and Y gets you out. Pull the right trigger to go again.

**Running on a gamepad.** On foot and as an animal, click the left stick in while you move and you run; click it again and
you walk. Let the stick go and running is over, so you set off again at a walk. The triggers and the shoulder buttons do not run.
The hawk and the winged person do the same while they are on their feet. On the keyboard you run while you hold Shift.

**Flying the plane and the jet.** The stick is a real one, as in a flight simulator, and nothing levels the wings but you.

- **Over** (left stick, A / D or ← / →) rolls, for as long as you hold it: a tap is a bank, held it goes round and round. Let go and the bank
  stays where it is, upside down too. A little stick is a slow roll.
- **Back** (left stick, R or ↓) pulls. Level, that is a climb; banked, it is the turn; held, it is a loop.
- **To turn**, roll to a side, let go, and pull. Left alone in a bank the aircraft comes round slowly and its nose sinks.
- Too slow, the wings let go and the nose drops: let it, open the throttle, and pull out once it has speed again.

What flaps its wings banks with the stick and levels itself.

From about 50,000 ft the sky overhead goes dark and the stars show, by day as well as by night. The day stays along the horizon, and the horizon itself sinks.

**Three views in the air.** Anything that flies starts in the view *locked to the aircraft*, from behind, like a flight
simulator: it banks, rolls and loops with the aircraft, so it is the horizon that tilts. The camera button (C) goes on to the
first person, and then to the view from behind that keeps level. The mouse or the right stick looks round in all of them.

**Rockets from the air.** The helicopter and the jet carry them: X on the keyboard, B on a gamepad, one a press. They go
where you look, as far off the nose as the rails swing, reach about 3 km, and do what the car's do when they land.

**What is on the screen.** The street, your height above sea level, the heading and the speed stand beside the small map.
**Screen** in the pause menu turns each of them, and the map, on or off.

**The view from behind** looks up as far as 45° and never goes under the road or the car. `CAM_UP_DEG` in the tuning
panel changes it. The first person looks up freely.

**What you leave standing can be hit.** Your cars, a motorcycle, an ATV, a horse, an aircraft or a boat takes a rocket, a burst of
gunfire or somebody's bumper like anything else on the street. A machine stays where it falls, and is stood up again when you get on.
A horse gets up by itself. A boat falls back into the water.

**Getting in and out.** On foot, walk up to a parked car, or to something you left, and press **G**
(Y on a gamepad). Any parked car can be taken, and so can a car in the traffic once it has stopped:
step in front of it, or wait for the lights. Its driver gets out and runs. The car becomes yours. G again gets you out beside it,
and it stays where you left it. You have to be nearly stopped, an aircraft has to have landed, and there
has to be room to stand. From a boat you step on to a pier or a bank if one is beside you, else into the water;
swim up to a boat to get back in. The car, the motorcycle, the ATV, the bicycle, the tricycle, the kick scooter, the helicopter,
the prop plane and the jet have lights (**L**). Lights you switch by hand go back
to automatic when you change vehicles.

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
