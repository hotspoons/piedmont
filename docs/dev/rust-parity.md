# The web game and the Rust engine, feature by feature

What `apps/game/src` has, and what of it `rust/crates` has. Written on 2026-12-28 by going through the web game's source folders: the head of every file, and the code of those that were in doubt. Change a row in the same commit that changes the fact.

The order of the work, who has what, and what must land in both versions: [rust-plan.md](rust-plan.md). Ideas for afterwards: [wishlist.md](wishlist.md).

**State.** There: a player would not miss it. Partly: what is left is named. Missing: nothing of it.
**Size**, of what is left, in lines of Rust: S under 150, M to 500, L to 1500, XL more.
**Touches**: the files that work would change, under `rust/crates`, without `src/`. Two people should not have the same file at once. The crowded ones are `view/dress.rs`, `view/lib.rs`, `view/props.rs`, `engine/lib.rs`, `engine/rides.rs`, `engine/input.rs`, `render/scene.rs`.

## Being worked on now

| | By |
|---|---|
| Makers, step 2 ([makers.md](makers.md)): vehicles, then trees, signs and poles (step 1, houses and rooms, is there for native Rust); then loading and memory of large maps | `look/rust` |
| The map and routes; then things that break; then weapons | `look/rust-people` |
| What stands about a place: surveyed street trees; then rocks, retaining walls, guard rails, masts, more road signs | `look/rust-places` |
| Ray traced renderer, off unless chosen: reflections, lamps, insides (`ray-tracing.md`) | `look/rust-rays` |

## Parts that can be given away

Each is nearly alone in its files.

| | Size | Touches |
|---|---|---|
| The picture of a fist or a blow of one's own on foot | L | `engine/arms.rs`, `view/figures/` |
| Low plants and litter in the ray tracer (`Piece.low`, `Piece.litter`): it draws neither | M | `rays/world.rs` |
| Real weather | M | new `engine/weather/real.rs`, `engine/weather/mod.rs`; needs a rule for asking outside services |
| Stunts | L | new `engine/stunts.rs`, `engine/car.rs`, new `view/stunts.rs` |
| Masts, guard rails by rule | S | `view/pylon.rs`, `view/props.rs` |

## Input and the player's own settings

| Feature | Web | State | Size | Touches |
|---|---|---|---|---|
| Keys and pad for car, foot, wheels, boats, aircraft | `game/move/gameinput.ts`, `session/gamesettings.ts` | There. The left trigger opens no map: the D-pad's down does. The page reads pads a browser has no mapping for (Chrome on a Mac) by the web game's own rules, `web/pads.ts`; tried with made-up pads, not yet with a real one | | |
| D-pad left and right go through vehicles, unless a game has them | `main.ts`, `session/programmenu.ts` | There, and other than the web: they stay among those on land, in the air, on the water or by one's own strength, and D-pad up or H goes to the next of these four |  | `engine/rides.rs`, `engine/vehicles.rs` |
| Camera up and down turned over | | Rust only: one direction everywhere, mouse and pad each with a switch | | `engine/input.rs`, `view/menu.rs` |
| Rebinding, "put every key back" | `ui/gamemenu.ts` | Same: every key and button, more than one of each, two that ask for the same are shown; the mouse's buttons stay as they are | | `view/menu/keys.rs`, `engine/input.rs` |
| Rumble | `@apex/engine` Haptics | Partly: blows, landings, guns, blasts, bites, and grass under the wheels, with a strength in the menu; on Windows by XInput, on Linux, and in the page where the browser shakes a pad. Not on a Mac: the library for pads has no motors there, and the menu says so. Not tried on a real pad | S | `engine/feel.rs`, `app/pad.rs`, `web/pads.ts` |
| Look round the car and back | `session/looksettle.ts`, `move/chaselook.ts` | There | | |
| View widens with speed, trembles | `move/speedfeel.ts` | Yes; off, low or full in the menu | S | `engine/speed.rs` |
| Free camera, and the beacon over your car | `move/fly.ts`, `world/beacon.ts` | Done: the free camera, and a mark over the car one has left or flies away from, with how far it is; at the edge of the picture when the car is out of sight | S | `engine/rides.rs`, `view/markers/signs.rs` |
| Views in the air | `modes/player.ts` | Other than the web, by the owner's wish: aeroplanes and helicopters have the view locked to them and the first person, and no third; what hovers or flaps, a person with wings and a saucer have all three. `camera.views` in a vehicle's file says otherwise, so a game can. The web does not read it | | `engine/modes/row.rs`, `engine/rides.rs` |
| First person in the car | `game/vehicle/car.ts` | There: dash, pillars, edge of the roof, a wheel that turns, on the left at the height the web has. Not: hands, mirrors | | `engine/camera.rs`, `view/figures/` |
| Search for an address | `move/search.ts` | Partly, on the whole map (`/`): streets, places, water and houses by name, out of the map's own files; the mark goes there, and one can be there at once. A house's number is found where a map has it, and the bake leaves it out so far. A part of a name is enough. Every street of the map is known, and every name the map has shown; of a large map places and houses only from the squares round where somebody looked for something. Not with a pad | M | `view/map/find.rs`, `view/map/card.rs` |

## Menu, HUD, windows

| Feature | Web | State | Size | Touches |
|---|---|---|---|---|
| Letters of the HUD | page fonts | There: IBM Plex Sans, drawn dot for dot; no kerning | | `view/letters.rs`, `view/hud.rs`, `view/menu.rs` |
| The look of menus, panels and prompts | `ui/tokens.css`, `ui/game.css` | There, in one place (`view/style.rs`): colours, sizes, boards, keys, switches, sliders; a point grows with the picture, so it reads from 1280 x 720 to 3840 x 2160. The world behind the menu is darker and not blurred, which would cost with every picture | | `view/style.rs`, `render/shaders/rect.wgsl` |
| Escape menu | `ui/gamemenu.ts`, `ui/menuview.ts` | Partly, a list on the left and a page on the right as on the web: maps, games and beginning one again, vehicles, stunts, giving up a race; weather, puddles, hour, real clock, season, day, month and year; detail, the rate to hold, reflections of water, upkeep, five layers; sound by family and of the menus, mute; rumble; full screen (native), units, what stands round the small map; keys. Not: levels, style, hills, the page's other layers; reflections in glass and paint are not a choice | L | `view/menu.rs`, `app/window.rs`, `web/lib.rs` |
| HUD: speed, gear, street, height, heading, health, goals, waypoint | `ui/gamehud.ts` | Partly: health and breath on the lower edge of the small map, the name of the vehicle stands where the web has its picture; feet and miles only | S | `view/hud.rs` |
| Pictures for modes, spells, weapons | `ui/gamepics.ts`, `ui/gameicons.ts` | There: the web's own drawings for every way to get about, chosen by the same rule: in the menu, where a new one is named, beside what is said of it, and on the map for what was left standing; for every spell and weapon in the lower corner on the right | S | `view/ways.rs`, `view/hud.rs`, `tools/map-icons.mjs` |
| Name of the vehicle and the ones next to it; one line of help | `ui/modename.ts`, `ui/modehints.ts` | Partly: its name | S | `view/hud.rs`, `engine/rides.rs` |
| A game's own menu | `ui/programmenuview.ts` | There: worked with keys, pad and mouse, drawn as the menu is | | `view/hud.rs` |
| Finish screen on a turntable | `ui/finishscreen.ts` | Missing | M | new `view/finish.rs` |
| Menu bar on macOS, About | none | There: about, hide, quit; full screen; minimize, zoom, close. Nobody has seen it on a Mac yet | | `app/mac.rs` |
| Menu sounds | `ui/uisound.ts` | Partly: another row, a choice, the menu opened and shut, the end of a game or a race, with a volume of their own. How a game ended is only told in words, so there are no other notes for a lost one | S | `sound/sfx.rs`, `view/menu.rs`, `mixer/lib.rs` |
| Performance figures | `ui/perfhud.ts`, `session/perf.ts` | There (M, and the page's corner) | | |
| Who made the data | `world/attribution.ts` | There, on the map: a line that unfolds to all of them, and the first of them on the small map. The menu has a fixed line | | `view/map/credits.rs` |
| Tuning panel, presets | `ui/tune.ts`, `ui/presetpanel.ts` | There: F6, or a line in the menu; keys, pad, mouse; a word finds rows, and what was moved can be seen alone. A row is made beside the number it turns (`tune`, `knobs!`) and names a scene in which `app/tests/tuning.rs` moves it to both ends and wants another game or another picture: light and picture, haze, rain and snow, clouds, grass, trees, distances, camera, free camera, people, traffic, guns and missiles, sound, gravity, how the car handles. Left: water, streets and lots, whose numbers are still constants there; names of one's own for presets; one game's presets for another | M | `view/water.rs`, `view/street.rs` |
| The page starts itself again when the browser takes the graphics card away (a driver that was reset) | `apps/game/src/main.ts` | Missing: it says so and stops, and a reload goes on. It could open again by itself, where the player was | S | `web/main.ts`, `web/lib.rs` |
| Light report | `ui/lightpanel.ts` | Missing. For developers | S | |

## The map

| Feature | Web | State | Size | Touches |
|---|---|---|---|---|
| Small map in the corner; the whole map | `game/map/` | There. Another than the web's: it can be moved past the map's edges; a long press takes the player there, a far way as a flight over the map that lasts as long as the ground takes to come (`map/flight.rs`, `map/hop.rs`; nobody is put back for being late). Not: that flight for a game that sets the player down far away; there the car is held until the ground is there. Not: pictures of vehicles and people on it | S | `view/map/` |
| The way there by road | `game/map/route.ts` | There, on maps with a `roadgraph.bin`; a line straight there on others. It is looked for in the roads of the whole map, so that it also goes over the rivers | | `engine/route.rs` |

## Vehicles and driving

| Feature | Web | State | Size | Touches |
|---|---|---|---|---|
| The car's physics, gears, five feels | `vehicle/rapiercar.ts`, `rigphysics.ts` | There: the same bits | | |
| All 45 vehicles of the library | `vehicles/library/` | There | | |
| Vehicle files with their own models (`.glb`) and wheels found in them | `vehicles/figure.ts`, `rigdraw.ts`, `vehicles/rig/` | In work: `crates/model` reads a file, finds its wheels, says what vehicle it is and makes its plainer copies; nothing draws or drives it yet, a car made by numbers stands for it | L | `model/`, then `render/bodies.rs`, `view/figures/` |
| Movement models a program brings | `vehicles/hooks.ts` | Partly: hooks run, models do not | S | `script/lib.rs`, `rust/script/native.ts` |
| Kerbs felt by a wheel | `world/climb.ts` | Partly: checked for ramps only | S | `engine/roads.rs`, `engine/car.rs` |
| Tyres and weather | `vehicle/weathertyres.ts` | There | | |
| Lamps: beams, tail, brake, indicators | `vehicle/lamprig.ts` | There: beams and tail by a key or by themselves at dusk; brake lamps on the player's car and the traffic, indicators on the traffic before it turns, a white lamp for going back. The player's own car has no indicators, as on the web; vehicles drawn as plain blocks and motorcycles have none of the three | - | `view/figures/`, `render/shaders/car_look.wgsl` |
| Dents | `vehicle/dents.ts` | There: every car, driven, left, parked or thrown, is pressed in where it was hit, deeper each time, by what it runs into, by other cars, by rounds and by blasts; R straightens the player's. The card does it, and a car costs eight bytes. Kept with the car while nobody keeps it solid. Not in the ray traced picture | - | `engine/dents.rs`, `render/shaders/dent.wgsl` |
| Get in and out, horses, motorcycles, aircraft; traffic cars | `modes/rides.ts` | There | | |
| Put the driver out, their gear stays in the car | `modes/gear.ts` | Missing | M | `engine/rides.rs`, `engine/people.rs` |
| Things left standing can be knocked over | `modes/knock.ts`, `vehicle/stoodcars.ts` | There: whatever the player got off or a level put there has its own weight once something heavy, a blast or a burst reaches it; an animal gets up again, a bicycle lies until somebody gets on, a boat drifts off, a car rolls and is parked where it stops | - | `engine/knock.rs` |
| Boats at the shores | `modes/moorings.ts` | There: by the same rule and numbers, each square's boats from its own number; which boats, and how many of each, from `places.moored` of the vehicle files. `Moorings::many` is `MOORED_BOATS`, not yet a row of the tuning panel. A picture does so many questions for water, not so many ms | | `engine/moorings.rs` |
| Wake and spray | `modes/wake.ts` | There | – | `engine/wake.rs` (where the boat was, and its drops), `view/wake.rs`, `shaders/wash.wgsl`: the waves and the foam are part of the water, not a strip over it. Not yet: other boats do not rock in it, and it does not turn back from a bank |
| Boats ride the drawn waves | `visuals/waterReflect.ts` | There: one list of waves (`engine/waves.rs`) for what is drawn and what floats | | |

## On foot, buildings, people

| Feature | Web | State | Size | Touches |
|---|---|---|---|---|
| Walk, run, jump, swim's edge, wings, animals | `modes/motion.ts`, `animals.ts` | There: the same bits | | |
| Steps at a front door that can be climbed | `world/physics.ts`, `footprintboxes.ts`, `dressing.ts` | Missing: drawn, not solid | S | `engine/solid.rs`, `view/house.rs`, `view/dress.rs` |
| Doors that open, rooms, stairs, furniture | `world/interiors/` (2,800 lines) | Partly: doors, garages, rooms, stairs, lifts, furniture and lamps are there, looked at on three maps by day and by night. A shingled row of shops has no rooms, the ray tracer sees no rooms | M | `view/rooms/`, `engine/doors.rs`, `view/house.rs`, `view/building.rs`, `engine/physics.rs`, `engine/rides.rs` |
| Rain stops under a roof | `visuals/dry.ts` | There, and under every roof, porch and bridge near by, not only in the houses that are open: rain and snow are not drawn under the highest thing in the picture of the ground from above that the grass is planted on | | `render/shaders/falling.wgsl` (`roofed`). No memory and no pass of its own |
| People on the pavements | `npc/passersby.ts`, `world/walks.ts` | There | | |
| Passers-by are hit by vehicles, thrown or knocked down, get up; those who saw it run | `npc/crowd.ts`, `fight.ts`, `brain.ts` | There. Nobody jumps clear unless a game sets `People::dodge` (0 here; the web game's `PEOPLE_DODGE` is 0.3) | | `engine/fight.rs`, `engine/people.rs` |
| They fight, call for help, are healed, health over their heads | `npc/brain.ts`, `crowd.ts`, `fight.ts` | Partly: in TypeScript games | L | `engine/people.rs`, `engine/fight.rs` |
| Spells, weapons in the hand, things to pick up | `game/powers/` | Partly: the rules run in TypeScript games; few are drawn; nothing is thrown about | L | `rust/script/native.ts`, new `view/powers.rs` |
| A gun held out of the window | `powers/armout.ts` | There: a car off the street, a rider's left hand, first person; lent by a program or by "A driver's gun" in the panel (nothing at first, as on the web). `look.arms` of a world's tuning.json is not read; no rumble | | `engine/armout.rs`, `view/arms.rs`, `script/native.ts` |

## Weapons, races, stunts

| Feature | Web | State | Size | Touches |
|---|---|---|---|---|
| Things that break: trees, poles, signs, fences, barriers, railings | `world/physics.ts`, `worldbodies.ts` | In, by one rule of energy, jersey and cable barriers too, and heard as wood, metal, stone or glass. A thick trunk that came down and a heavy piece that came to rest are in the way; a loose piece that still moves does not touch vehicles; the wires of a wooden pole that breaks are gone and do not fall | S | `engine/wreck.rs`, `view/props.rs` |
| Missiles, machine gun, explosions | `game/combat/` | In, for cars, aircraft and what else has mounts; a missile passes what it is carried by until it is clear of it. Fire and smoke are not drawn with ray tracing; a missile's smoke goes when it does; houses, roads and earth take no harm | - | `engine/arms.rs`, `view/arms.rs`, `render/puffs.rs` |
| Races: gates, countdown, times | `game/race/` | Done, and beyond the page: `engine/race.rs`, drawn in `view/markers/`. Gates of truss and cloth that show the way through and their state (next, after that, passed, missed) by shape as well as by colour; arches with a light board and lamps that count; chevrons on the road before a gate and boards on the bends of the way there; a column of light, a flag on the ground and a card with length and best time where one enters; an arrow that follows the road, a mark at the edge for a gate out of sight, the time at each gate against the best run, and sounds. Rings in the air (`height`, `radius`, `pitch` of a gate). Each can be turned off in the menu. Best times last as long as the program runs; a map's `courses.json` beside its `web` directory (`engine/papers.rs`). A map without one gets up to eight circuits and stages by rule from its graph of roads (`engine/route/rule.rs`, new here), made while playing so that maps already baked have them too; their rings are on the map, and they rest while a game is on. Three and more on every map but two that are a few hundred metres of motorway. Not: chosen models for gates and rings (`fixtures.json`); a program in Rust can give another shape for each by name (`markers::instead`), a game in TypeScript cannot yet | S | `view/menu.rs` |
| Loops and ramps on real roads | `game/stunt/` | Done: `engine/stunts.rs`, `view/bare.rs`, drawn in `view/veil.rs`; a map's `stunts.json` beside its `web` directory. No map that comes with the game has one, so `stunts/rule.rs` finds places for some while "Stunts" is chosen in the menu, which it is not at first: jumps and humps on wide quiet roads without houses beside them and in car parks, and a loop now and then in an open field beside a road or in a large car park, once the woods there are known; traffic goes over what lies on its road. The middle of a large city has none. The map shows those of all of it: `stunts/list.rs` goes over it square by square by the same rule, in the background, and the list is kept; `examples/stunts-by-rule.rs` of `piedmont-os` writes it beside the map as `web/stunts-by-rule.json`, which a bake and `tools/pack-map.py` run at their end, and one of another rule or another bake is not used. A page without the file shows those near by. All pieces, the curves that join them to roads and to each other, the hold on a car, which gets round a loop at 22 to 52 m/s; the road, trees, lamps, signs and parked cars under one are taken away. They are poured concrete (`cast_look.wgsl`) with joints, edge lines or kerbs and the tracks of tyres, solid down to the ground where that is near, for cars too, and a slab above. Not: the tool that puts them up, and the curve that leads into a loop covers the whole of a narrow road | M | `view/dress.rs`, `engine/solid.rs` |

## Traffic

| Feature | Web | State | Size | Touches |
|---|---|---|---|---|
| Drivers, junctions, signals, turns | `traffic/drivers.ts`, `network.ts`, `signalclock.ts` | There: the same bits | | |
| What drives: which vehicles, how many of each, their colours | `traffic/trafficlayer.ts`, `places` of the vehicle files | There: the three everyday cars are 100 together, and each file's `places.traffic`, `fast` and `city` say the rest (pickups 20, vans 4, trucks 2.5, tiny cars 3.5, taxis 1.3 and eight times that in the middle of a large city: `Plan::density`, m2 of floor to one of ground within 180 m, 2.5 and more; downtown Washington has 4 to 7, Annapolis nowhere more than 1.6). A truck or a bus is put on roads with more than 47 km/h only and turns into others where nothing else is left; its rear axle cuts the corner; motorcycles set out by day. Left out: the police car, which has no markings, and the rally car. Web: `city` is not read there, long ones go everywhere, and their rear follows the road | | `engine/vehicles.rs`, `engine/roads.rs` |
| Traffic stops for a crossing where people wait | `traffic/network.ts` | Partly: they keep to the signals | S | `core/drivers.rs` |
| Hit cars go flying, with their mass | `traffic/contact.ts` | Partly: a hit car becomes loose | S | `engine/roads.rs` |
| Parked cars, and loose ones | `world/parkedcars.ts`, `traffic/loosecars.ts` | There: in bays, at kerbs and on drives, and they come loose. Not: a sign that forbids parking keeps none away; none at kerbs of larger city roads, which have no kerb here | S | `engine/parked.rs` |
| Zones and sets of traffic of a level | `traffic/trafficplan.ts`, `trafficsets.ts`, `world/zones.ts` | Partly: a map's `zones.json` beside its `web` directory or a level's own, how busy each is, how its drivers keep to lights and limit, and a zone that becomes busier on demand; the plan of the cars is the web's to the bit. At most 600 cars, and where that is too few the busiest zones keep theirs, up to three in five (web: 2000, thinned alike everywhere). On a large map the cars are put about the player by the same zones. Not: sets of traffic (city, freight, deserted); a zone that becomes busier changes the cars on large maps only; zones cannot be drawn on the map | M | `engine/zones.rs`, `engine/roads.rs` |

## Ground, roads, bridges

| Feature | Web | State | Size | Touches |
|---|---|---|---|---|
| Streamed ground, photographs, far ground to the horizon | `lod/`, `world/outerground.ts` | There. What is nearest is made first, ground or scenery, and lit signals and parked cars belong to the tile that is drawn. `--pace` measures what is late. On one thread, downtown Washington at 150 m/s is still more than it can do | | `engine/hand.rs`, `engine/site.rs`, `app/pace.rs` |
| Asphalt, wear, kerbs, gutters, walks, ramps, paint, stop bars | `visuals/pavement.ts`, `flags.ts`, `world/kerbs.ts`, `strip.ts` | There, and more of it: kerbs with a round nose, chips and tyre marks, silt in the gutter, oil, patches, ragged edges where there is no kerb. A larger road with pavements along it is a street with kerbs. In a built-up centre the ground is paved from the kerb to the houses, crossings at lights are painted, and there is a line to stop at. A car park is graded, so its lines go round with the ground, and its cracks set out, thin and end. Where two streets meet, their asphalt has a sealed joint; the bars of a crossing wear where wheels go. A drive goes up to the kerb and over the walk slab against slab, and earth and grass come up at the sides of both. No drains in the gutter | S | `view/street.rs`, `render/shaders/road_look.wgsl` |
| Concrete: parapets, barriers, walls that hold a bank | `world/bridges/bridgemesh.ts` | There, and more than the web game has: seams of the form, holes of its ties, joints with dirt beside them, streaks below the edge, lime, rust, and on a barrier beside a lane tyre marks and scrapes. The ray tracer calls the same function | S | `render/shaders/cast_look.wgsl`. No texture and no pass of its own |
| What cars are made of | `world/parkedcars.ts` | There, and more than the web game has: a clear coat, dust where the wheels throw it, glass one sees the seats through, lamps with a depth, number plates, brake dust on rims; a shoulder line, arches with a lip, bumpers with a joint, lamps that stand out of the skin and door handles from near by. Lamps are lit on what somebody drives, and dark on what is parked. The ray tracer calls the same function. Buses and trucks are made by rule from the blocks of their files (`view/figures/lorry.rs`): arches over the wheels, a cab that leans back, a grille, wipers, doors with handles, steps, a tank and beams under the floor, doors and lashings at the back, steel wheels, twins where they are wide, and a sign on a bus; panes in rubber with seats or a dashboard behind them, and sides of sheets with seams, rivets and streaks. Not: nobody sits in the bus | S | `render/shaders/car_look.wgsl`, `view/figures/models.rs`. No texture and no pass of its own |
| Ends of streets: bulbs of a cul-de-sac | `world/scene.ts`, `kerbs.ts` | There: a circle with a kerb all round where the map marks one, as large as the houses leave room for, with an island if it is a loop; the walk goes round it, drives meet it. Where the map only ends, a plain round end as wide as the street and not the bake's 9 m bulb: on 12 such places in the photographs about one had a bulb. The asphalt goes on between a street and a road that was baked short of its crossing. Left: kerbs are uneven where two roads meet at a sharp angle; grass comes through where a wide and a narrow road join on a slope; the bake says loop or circle only on maps baked since 29 December | S | `engine/ends.rs`, `view/street.rs`, `engine/plan.rs`; tests `a_street_that_ends_is_round`, `every_end_is_round` |
| Car parks with bays and islands | `world/parking.ts`, `parkinglayout.ts` | There. Islands and wheel stops are not solid. A service road of another tone shows a patch where it runs in | S | `engine/lots.rs`, `view/lots.rs` |
| Trails, tracks, railways | `world/trail.ts` | There | | |
| Bridges, tunnels, streams | `world/bridges/`, `tunnels.ts`, `streambed.ts`, `streammesh.ts` | There | | |
| Rock on cut faces, outcrops | `world/rocks.ts` | Missing | M | new `view/rocks.rs`, `engine/site.rs` |
| Retaining wall behind a row of shops | `world/retaining.ts` | Partly: the low wall at the end of a row's walk | S | `view/shops.rs` |
| Guard rail where a road is due one | `world/guardrail.ts` | Missing: only mapped ones | S | `view/props.rs` |
| Corrections drawn in the editor: areas, structures, relief | `world/adjust.ts`, `structures.ts`, `visuals/relief.ts` | Missing | M | `engine/site.rs`, `engine/plan.rs` |

## What stands by the road

| Feature | Web | State | Size | Touches |
|---|---|---|---|---|
| Signals, stop and give-way signs, names of streets | `world/furniture.ts`, `intersections.ts`, `signs.ts` | There | | |
| Route shields, one-way, no parking; the limit the map says | `world/roadsigns.ts`, `streetfacts.ts` | Partly: limits by the road's class | M | `view/props.rs`, `view/kit.rs`, `engine/stand.rs` |
| Benches, bins, hydrants, shelters, fences, walls, hedges | `world/streetkit.ts` | There | | |
| Street lamps, lamps of car parks | `world/roadside.ts`, `lotlamps.ts` | There | | |
| Power lines | `world/power.ts` | There | | |
| Radio masts | `world/masts.ts` | Missing | S | `view/pylon.rs` |
| Litter, weeds at the foot of walls, fences, rails and poles and round car parks | `world/litter.ts`, `strays.ts` | There. The menu's upkeep changes how much litter lies, at once; not how many weeds stand | | `view/litter.rs`, `view/under.rs` |
| Assets the editor placed, fixtures | `world/placements.ts`, `game/world/fixtures.ts` | Missing | L | needs `.glb` |

## Houses

| Feature | Web | State | Size | Touches |
|---|---|---|---|---|
| Shapes, roofs, windows, doors, garages, drives, steps | `world/massing.ts`, `dressing.ts`, `drives.ts` | There, by tests against the web's numbers. Not: fire escapes, ridge vents, courtyards | S | `view/house.rs`, `view/building.rs` |
| Rows of shops with one floor and one roof line | `world/stripmall.ts` | There, and beyond the page: where the town round it is dense (`Plan::density` from 0.9) a row has a flat roof, a parapet and a cornice and never shingles. The covered walk and its piers are drawn, not solid, and a row under shingles cannot be walked into yet (`rooms::open` gives none; a flat one can) | M | `view/shops.rs` |
| Names on shops, logos | `world/shopsigns.ts`, `logosigns.ts` | There, in this game's own letters. An office has a plate where the page has bare letters. A name keeps to one flat face of a row, where the page lets it run over a gable's edge. A logo is drawn only if the map's folder has it already; the Mac and Windows packages have none (`no_logos` in `tools/pack-map.py`) | | `view/signs.rs` |
| Walls of other than houses, rooms behind windows | `visuals/facadeproc.ts`, `windows.ts` | There | | |
| Walls and roofs by class of building | `world/facades.ts`, `facadesrt.ts` | There for what has no front of a style: houses, terraces, sheds, barns, churches. The class, the wall and the roof are the page's picks, held to its own code by a test over every tag. Drawn and not photographed: the photographs come from a library that a default install does not ask. Beyond the page: siding over the eaves of a brick house, painted boards under them. Not: a world's own pools (`surfaces.json`); shops, offices, flats and warehouses keep the walls of their style | S | `view/walls.rs`, `render/shaders/walls.wgsl`, `joinery.wgsl` |
| Upkeep: dirt, wear, weeds | `world/upkeep.ts`, `visuals/upkeep.ts` | There, and stronger than the page where a place is worse kept than most: how well a place is kept is the page's number (`view/kept.rs`, held to the page's own by a test), and lawns, fields, blades of grass, walls, roofs, street furniture, cars, streets, pavements and car parks read it. Neglect alone brings weeds in cracks and along gutters, chipped kerbs, crazed asphalt, worn paint. The menu's setting moves all amounts by one number and not each by its own; a row of the tuning panel ("Upkeep") says how much neglect shows. Not yet: weeds at a wall's foot | S | `view/kept.rs`, `render/shaders/stuff.wgsl`, `dirt.wgsl`, `lot_look.wgsl`, `road_look.wgsl` |

## What grows

| Feature | Web | State | Size | Touches |
|---|---|---|---|---|
| Trees near and far, bark, leaves, seasons | `flora/`, `world/trees.ts`, `farwoods.ts` | There. No trunk stands in a house or on anything that is laid, the drives the engine lays itself with it: it is put up to 2 m aside, or left out (`no_tree_stands_on_paving` counts them on a baked map). Not: bare winter twigs | S | `view/trees/` |
| The species that were measured there | `flora/mix.ts`, `world/flora.ts` | Partly: a general mix | S | `view/trees/species.rs`, `engine/site.rs` |
| Trees that were surveyed, pits in the paving | `world/streettrees.ts`, `treepits.ts` | Missing: from the canopy only | S | `view/trees/mod.rs`, `engine/stand.rs` |
| When it is green there | `flora/greenness.ts` | There: a map's `greenness.json` moves the grass, the ground's tint and the days its trees come into leaf and drop it, each by how the place differs from the one they were drawn for. Not: the leaves on the ground | | `engine/green.rs`, `view/light/mod.rs`, `view/trees/`. Read once; no cost after |
| Grass blades, fallen leaves | `flora/sward.ts`, `turf.ts` | There | | |
| Tufts, undergrowth, shrubs at houses, crops | `flora/tufts.ts`, `undergrowth.ts`, `world/beds.ts`, `crops.ts` | There. Corn and soy stand plant by plant and by the day of the year (sown, high, dry, stubble); wheat and hay are long grass; a pumpkin field is a soy field. Not yet: orchards, nurseries, asters, bramble | S | `view/under.rs`, `view/trees/small.rs` |
| No tree in open water | | There (the web has them standing in ponds): no trunk where the drawn water is over 20 cm deep or more than 1 m out from its edge, nor any low plant; trees at the edge lean out over it. Swamps and marshes as mapped are left as they are. `no_tree_stands_in_water` counts them on any map | | `view/trees/mod.rs`, `engine/water.rs` (`Drawn`) |
| The floor of a wood | `world/groundcover.ts` (`mixed_litter`) | There, and more than the web has: leaves of several kinds and sizes, laid twice so that no repeat shows, drifts, bare earth, needles, twigs, moss | | `view/stuff.rs`, `render/shaders/wood_floor.wgsl` (the ray tracer reads the same) |

## Sky, light, weather, picture

| Feature | Web | State | Size | Touches |
|---|---|---|---|---|
| Sun and moon where they are, sky, haze, film curve, local tone, bloom | `visuals/sun.ts`, `sky.ts`, `filmcurve.ts`, `localtone.ts` | There | | |
| Real stars, Milky Way, sky glow | `visuals/stars.ts`, `milkyway.ts`, `skyglow.ts` | There: the same nine thousand stars, turned as they stand at that hour; a town and its haze take the faint ones first, by the map's `nightsky.json`. More than the web has: the towns' light also lies on the ground, on the clouds and low in the sky. From high up the dome is the same air looked at from the eye's height, and the stars, the Milky Way and the moon show by day from about 50,000 ft. Not: the Bortle knob | S | `engine/night.rs`, `view/night.rs`, `view/light/air.rs`, `render/shaders/stars.wgsl`. One draw at night, and by day once the eye is high; the Milky Way is unpacked (5 MB) only where it can be seen, on the maps of today from high up |
| Clouds with height | `visuals/clouds.ts` | There | | |
| Shadows in cascades | `visuals/csm.ts` | There | | |
| Several who look at one scene, each on a part of one surface | none | Partly, in Rust only: `Scene::view` makes room for one more, `Scene::draw_in` lays what he sees on a `Pane`, and nobody has a ghost, a shadow or a cloud of another's in his picture (`app/tests/views.rs`). `--shot --panes` draws up to four side by side and says what each costs. Not: a split screen to play on; the map is loaded round one eye; not with ray tracing ([ray-tracing.md](ray-tracing.md)) | L | `render/scene/view.rs`; next `view/dress.rs`, `app/window.rs` |
| Many lamps at night, windows lit, signs that shine back | `lightgrid.ts`, `windows.ts`, `retro.ts` | There: road signs, street names and the paint on the road send the light of one's own headlamps back out to 175 m, paint less in the wet. Not in the ray tracer | | `render/shaders/lamps.wgsl` (`shines_back`), `thing.wgsl`, `road.wgsl` |
| Bounced light and contact shade | `visuals/ssgi.ts` | Partly: contact shade, from the picture's depth (`contact.wgsl`). No bounced light but with ray tracing | L | `render/post.rs`, new shaders. Costs the card |
| Reflections of the street | `visuals/ssr.ts`, `carProbe.ts`, `waterProbes.ts`, `waterReflect.ts` | Partly: water mirrors its banks, houses and lamps, also those out of the picture if they were seen before (`render/round.rs`); streets and cars mirror the sky alone | L | `render/`. Costs the card |
| Water: colour by depth and mud, waves by the wind and how far it has blown, glitter, white caps, the bed in the shallows, rain rings | `world/water.ts`, `world/waterShader.ts` | There, and more than the web has. The water level is a row of the tuning panel, off until it is turned on; its height runs from the lowest ground on this map to the highest. The current of a tidal river, and what it does round piers, is a guess by its width (`engine/reach.rs`): nobody measured it. It carries the boat one is in; boats that lie about stay where they are, and rock in the wakes of others | | `render/shaders/waterlook.wgsl`, `water.wgsl` |
| The shore of ponds and rivers above the tide: mud, pebbles, drift lines, reeds and rushes by rule, the lawn thins out toward it | | There (the web has a clean cut) | | `view/water.rs` (`shores`), `render/shaders/spot.wgsl` (`banked`) |
| Wetlands: shallow pools between tussocks, sedge, reeds and wet mud; slow to walk in, no water for boats | | There (the web draws them as ponds). By the map's mark alone, marsh everywhere: the bake does not say swamp | | `view/water.rs` (`bog`, `pools`), `engine/water.rs` (`mire`) |
| Rain, sleet, snow in the air | `visuals/weather.ts` | There | | |
| Rain seen from afar under a storm | none | There, in Rust only: shafts that hang under each storm where it rains, lean with the wind, thin out where the air is dry, and are lit by a low sun and by lightning | | `render/shaders/trace.wgsl` (`shafts`), `view/clouds.rs`. Inside the clouds' pass; nothing without a storm |
| Snow lying, puddles, wet film | `settled.ts`, `puddles.ts` | There: snow on ground, walks, roofs, trees and cars and none on a street; a film of water while it rains; pools where the web game has them, which stand on for some ten minutes after. They mirror the sky, the lamps and a dark line of trees and houses across the street, but not the very houses that stand there ("Reflections of the street"). "Puddles all the time" is in the menu | | `render/shaders/puddles.wgsl`. No pass and no memory of its own; nothing is worked out when it is dry |
| Lightning | `visuals/lightning.ts`, `weather/lightning.ts` | There: bolts with branches, light in the clouds, in the rain and on the ground, and the thunder of that same stroke, as late as it is far. Never two flashes within 0.7 s. The ray tracer draws no bolt | | `engine/weather/strike.rs`, `render/shaders/bolt.wgsl` |
| Weather made up from the climate | `weather/simulated.ts` | There | | |
| Weather there really is or was, radar | `weather/real.ts`, `reports.ts`, `radar.ts` | Missing | M | see above |
| Air traffic | `flights/`, `visuals/flights.ts` | Partly: simulated aircraft on their way to and from the airports round the map, with their shapes, lamps and contrails, and marks on both maps; off until the menu's row under Time and weather is on. Not: live flights | S | `engine/flights/`, `view/aircraft/`, `render/air.rs` |
| Captured places (splats) | `visuals/splats.ts` | Missing | XL | |
| Styles | `visuals/style.ts` | Missing | S | shaders |

## Sound

| Feature | Web | State | Size | Touches |
|---|---|---|---|---|
| Engine simulator, tyres, wind, surroundings, steps, horn, thunder, passing cars | `game/audio/`, `vehicle/enginesound.ts` | There. Within 0.1 dB of the web game's own path over one drive. Nobody has judged it by ear for certain |  |  |
| Flags, crossing signals, aircraft overhead, trains | `audio/worldsounds.ts`, `things.ts`, `roar.ts` | Missing. Weapons and what breaks are heard | M | `sound/place.rs`, `sound/others.rs` |
| Volumes by family | `session/gamesettings.ts` | Missing | S | `sound/sfx.rs`, `view/menu.rs` |

## Levels and games

| Feature | Web | State | Size | Touches |
|---|---|---|---|---|
| Games in TypeScript, unchanged | `session/program.ts` | Partly: the API answers, and looks, hour, weather, hiding and the free camera do what they do in the page. A look changes the 16 numbers of the light this engine has, weather, season and the clock's speed; its other knobs are left alone. The clocks of the United States have their summer time, elsewhere it is the hour by the sun. Blasts, the weapons' numbers and hits on the traffic do what they do there (`engine/hits.rs`: a swerve, a knock, a launch), and a game hears of each. Lamplighters, scuffle and sprint, played to the end by one hand in both (`rust/tools/play-games.mjs`, `played_to_the_end`), say the same and end with the same score. Not: `api.upkeep`, `audio`, `models`, `placed`, `ui.mode`, `ui.settings` and `ui.hud` | M | `engine/looks.rs`, `script/lib.rs`, `rust/script/native.ts` |
| Choosing a game from the menu | `session/builtin.ts` | There: `rust/tools/games.json`; the page keeps it in its address | | `view/menu.rs`, `app/window.rs`, `web/main.ts` |
| Levels: start points, goals, zones, people, pick-ups, looks | `game/world/level.ts`, `points.ts`, `session/ecsconfig.ts`, `objectives.ts` | Partly: `World::open_level` takes the web's document and says what it did and what it could not: vehicle, look, hour, weather, season, traffic, points and zones, where one begins (drive, walk, fly), and here also a `finish`. A map's `points.json` is read: it opens at its home, and vehicles stand at their points. Hunts (`hunt`: places to be found in any order or in turn, with the web's hints, on the board and as pins on the map), a time limit (`limit_s`) and stages (`next`, and `onFail` when it is lost) are the engine's own; in the web a game brings them. Two levels come with the engine and are in the menu, each made by rule on the map that is open: "Home through the rush hour" (`level::evening`, wherever there are two named streets) and "A few errands" (`level::errands`, up to six shops, followed by the way home). Both go only where the streets of the traffic lead there and back (`engine/legs.rs`); a map in pieces, such as columbia-md, says that there is nothing here. Leaving a level puts points, zones and cars back, and, unlike the web, the hour, weather and light the player had. A car that has stood for 80 s out of sight goes home, or a full junction never empties. Not: people and pick-ups (`ecs`), `program`, `scenario`, `bindings`, placements, upkeep; a level from a file cannot be chosen in the menu | L | `engine/level.rs`, `engine/hunt.rs`, `engine/points.rs`, `script/lib.rs` |
| Detail levels, and a governor that holds the frame rate | `session/detail.ts`, `governor.ts` | Partly: four levels, and a rate to hold (30, 60, 120 or none). What costs most and is seen least gives a little at a time, comes back when there is room, and the menu says what is less just now. It turns clouds, grass, trees, things by the road, lamps and water; not the picture's size or the shadows, which have no number to turn yet, and nothing while rays draw. How much each saves on a real card is not measured (`what_it_saves` in `app/tests/tuning.rs`) | M | `view/govern.rs`, `view/menu.rs` |

## Worlds that touch

`docs/dev/joining-maps.md` (it comes with look/bridges) was measured over more maps and says what the bake could do.

A wish for after this list: neighbouring maps are loaded side by side and joined at their edges while the game runs, with nothing baked again. This is what is there, what is missing, and what new code must not do.

### What the maps say today

Measured on odenton-md with gambrills-md and with crofton-world, which overlap.

- **Each map is its own flat plane.** `frame.anchor` gives a longitude, latitude and height, and every coordinate is metres east, north and up from there. The plane touches the earth at the anchor, so the same crossing is up to 3.4 m higher in one map than in the other.
- **The move from one plane to the other is exact and rigid.** Through earth-centred coordinates (WGS 84), 373 and 374 shared crossings land within 0.17 m of each other on the flat. In height half of them agree within 0.01 m, and the worst is 0.33 m off. A shift alone is not enough: the planes tilt by about 1 mm in a metre and turn by up to 0.4 m in a kilometre.
- **Ground tiles are shared already.** The pyramid is one grid over the whole earth, so two maps name the same tile the same way: 64 finest tiles for odenton-md and gambrills-md, 72 for odenton-md and crofton-world. What is in the tile can differ, since each map grades the ground for its own roads.
- **Roads are partly shared.** `r` ids come from OpenStreetMap ways, so the same road has the same id in both maps, but it can be cut at another place and then has another length and another start. A crossing carries its OpenStreetMap node (`junctions[].node`, `intersections.list[].nodes`), and that number is the same everywhere.
- **Square-kilometre cells (`vt`) are not shared.** They are counted from each map's own anchor.

### What the format needs

| Need | Why | Can it be had without a rebake |
|---|---|---|
| The anchor with its height, and the word `enu` | To move one map onto another | It is there |
| Ids that hold across maps | Houses, signs, water and signals are named by their place in a list; roads repeat | Yes: the engine puts the map's name in front. A road in both maps is the same if way and node agree |
| The node at each end of a road that is cut at the edge | A car must find the road that goes on. Today a cut end has no node | Mostly: match the cut end with the other map's road of the same way, nearest point. Writing the node, or the way with the distance along it, makes it certain |
| Who owns a place | Houses, trees, signs and traffic must not stand twice where maps overlap | Yes, by a rule: a tile belongs to the map whose anchor is nearest, and a thing to the tile its middle is in. It needs an outline of what was really baked, not only `bbox` |
| Heights that agree at the edge | Else there is a step in the ground and the road | Partly: the engine can blend over the last tile. A border strip graded from both maps' roads would be better, with a mark (`grade_rev`) that says both have it |
| One water level | A lake or river over the edge has a level from each map | Yes, if the owner of the larger part decides. An id from OpenStreetMap on the water would make it certain |
| A list of neighbours | To know what to fetch before the player gets there | A small file beside the maps: name, anchor, outline, version |

### What new code must keep to

- Nothing takes the origin for the middle of the only world. Places are kept with their map, or in the session's frame, and the change is made in one function.
- The session's frame is the first map's plane. Other maps get one matrix. Down differs by 1 mm in a metre, which nobody feels, so physics keeps one gravity. Far from the first anchor (some 50 km) the frame must move with the player, for the tilt and for the precision of 32-bit numbers.
- Keys of caches, saved places, damage and network messages hold the map's name with the id.
- `Site`, `Roads`, `Plan` and the water are one per map. Whoever asks for the ground, a road or the water asks one place, which picks the map. They do not reach into the one `Site`.
- The memory budget is for the session, not for a map.
- A place goes to other players as longitude, latitude and height, or with the name of the map.

### In what order

1. The frame, and two maps drawn side by side, each tile once. 2. Heights blended, and physics over the edge. 3. Road graphs joined, then traffic and lights. 4. Water. 5. Neighbours fetched ahead and dropped behind.

## Not to be ported as things stand

The editor (`editor/`, 33,000 lines), the agent in it (`agent/`), and WebGL under WebGPU (`gpu/`). They are tools of the page and stay there. Whether any of it ever moves is the owner's to say.

## Not known

- Which of the rows marked "there" differ in small things. They were compared by eye from a few places, or by numbers where the tests say so.
- How the native game sounds.
- What Windows does.
