# The engine in Rust

One game, native and in a page: the core loop, physics, walking, driving, riding, flying and boats, a real baked map and its traffic, drawn through Vulkan or the browser's WebGPU by the same code. The native one takes WebAssembly modules, and runs games written in TypeScript for the web engine.
It is a third stage. [What is not there](#what-is-not-there) is a long list. The web build needs none of it, and it does not change the web game.

Why, and what comes next: [PLAN-RUST-ENGINE.md](../docs/dev/specs/PLAN-RUST-ENGINE.md). To change the engine from outside: [MODULES.md](MODULES.md).

| | |
|---|---|
| `crates/app` | **the native game**, `piedmont`: a window or a PNG, keys, pads |
| `crates/tune` | numbers that can be turned while the game runs, each described beside the code that owns it |
| `crates/web`, `web` | **the page**: engine and renderer in one wasm, and a small script with the canvas, the keys and `fetch`. `/editor.html` is the same map with a camera of its own, what is under the pointer, and lines over the picture |
| `crates/make` | what a maker is asked and what it answers, and the table of who makes what: houses and rooms so far ([docs/dev/makers.md](../docs/dev/makers.md)). It depends on nothing |
| `crates/render` | the renderer: a device, something to draw on and plain data in. No window, files, threads or clock |
| `crates/rays` | a second renderer for the same data, off unless asked for: light followed by the card's own ray tracing ([docs/dev/ray-tracing.md](../docs/dev/ray-tracing.md)) |
| `crates/view` | what the world looks like as that data: light, ground, streets, bridges, houses, trees, grass, water, clouds, power lines, people and cars, the ground out to the horizon, a plain HUD |
| `crates/sound` | what a world sounds like: which clip plays, where, how loud and how fast. It opens no file and no device |
| `crates/mixer` | clips and one simulated engine in, two channels out: the native sound thread and the page's audio worklet |
| `crates/speaker` | the native side of it: the clips' files, the engine simulator in wasmtime, the sound device |
| `crates/os` | files on threads and a clock, for the native game. The engine only says which bytes it wants (`engine/src/files.rs`) |
| `crates/engine` | the game without a window or a card: loop, registry of subsystems, Rapier, car, everything else one moves in or on, map, water, traffic, camera |
| `crates/host` | WebAssembly modules (wasmtime) and TypeScript games (V8, QuickJS) |
| `crates/script` | what a TypeScript game reaches of the engine, whatever runs the script |
| `crates/guest` | what a module is written with. It depends on nothing |
| `crates/hover` | the sample extension: a hovercraft in place of the car, as a module and compiled in |
| `crates/core` | no platform: cloud noise, map tiles, the traffic's drivers; the hooks' table; the field list the script types are written from |
| `crates/wasm` | the core for a page. The page's side is `apps/game/src/rust` |
| `crates/native`, `crates/sample` | the older proof: a map drawn off the screen and the core timed; a module that hooks the traffic |
| `script` | `native.ts`, the web engine's `GameRun` on the native world; `sprint.ts`, a game for tests; `@apex/core`; our renderer without a browser |
| `tools`, `bench` | builds, comparisons with the TypeScript, measuring in a page |

## Play

`just dev` builds the page and serves it on :5185, with the maps in `$PIEDMONT_DATA/sites`. Open `http://localhost:5185/#<map>`.

`W` is a baked map: `data/sites/<name>`, or its web address, or its name when `--data` says where maps are (a folder or an address with `sites/<name>` in it). What comes from an address is kept on the disk, up to 6 GB, and plays without a network as far as it was seen.
`--memory` and `--card` are the MB that ground and houses may take.

```sh
cd rust
node tools/build-script.mjs                       # once, for TypeScript games
cargo build --profile play -p piedmont
target/play/piedmont $W --at -1108,-1326          # drive
target/play/piedmont $W --program dist/games/lamplighters.ts
target/play/piedmont $W --module dist/hover.wasm --module dist/governor.wasm:1
target/play/piedmont $W --keys W:4,WA:1 --shot out.png      # no window: drive, then draw one picture
target/play/piedmont $W --shot four.png --panes --look 0,0,+2,0,0,60 --look 40,0,+14,90,-10,60 --look 0,40,+9,180,-10,60 --look -40,0,+30,270,-20,60   # four who look, and what each costs in time and memory
target/play/piedmont --help
```

F is the horn. `--volume 0.5` and `--mute` say how loud it is; `--motion off`, `low` or `full` how much the view widens and trembles at speed (a run without a window has none of it unless asked); `--keys W:4,f:0.3 --sound out.wav` writes down what was heard.

The keys and the pad's buttons are the web game's. W A S D or the arrows drive and walk, G gets in and out, left shift is the handbrake or a run, R puts a car back on the road and takes an aircraft up, C changes the camera, L is the lamps, V flies the camera freely, Tab and Shift Tab or the pad's left and right change the vehicle, and kept down they bring a new one of it (`"hold"` in the settings file: seconds, 0.5), M hides the display. N or the pad's down opens the **map**, which also stands small in the corner: drag, wheel, keys or sticks move it, also past its edges. A click or X marks where to go, and again takes the mark away; half a second's press takes you there with what you are in. The way there is shown by road and follows you. `--to <east>,<north>` begins with such a mark, and `--whole <east>,<north>,<dots to a metre>` with the whole map. Escape or a pad's Start opens the **menu**: map, vehicle, weather, hour, season, how loud, and a list of what every key and button does. The keys, a pad or the mouse work it. What is chosen is there again the next time; the command line goes before it, and a run without a window does not look at it.
On foot a click takes the mouse and Escape gives it back. **No pad was ever tried by those who wrote this**: the layout is tested with made-up ones. The mouse was not tried by hand either.

`cargo run --profile play -p piedmont --example lamplighter -- $W --program ../apps/game/programs/lamplighters.ts --headless --seconds 480 --seed 4` watches somebody win a whole game with nothing but keys and the mouse.

A run without a window waits for the ground and takes its chance from `--seed`, so the same command ends at the same millimetre.

On Linux it needs a Vulkan driver, and `libxkbcommon-x11` for a window in X11. Without a graphics card, `VK_DRIVER_FILES` names a software driver's JSON file. Mesa's lavapipe draws to a window and to a file.
The SwiftShader that comes with Chromium draws only to a file.

## Build and test

Rust 1.99 or later, and `npm install` in the repository for the scripts. Output goes to `rust/target` and `rust/dist`, or `$CARGO_TARGET_DIR` and `$OUT`.

```sh
cd rust
sh tools/machine.sh <dir>                    # once a machine, or after a container started anew: a compiler cache for all worktrees, a fast linker, nextest, wasm-bindgen; what it fetches goes into <dir>
sh tools/test.sh                             # the tests of the crates you changed and of what uses them, and whether the page compiles; a changed shader is shown to a browser (none here: NO_BROWSER=1); `all`: every one
QUICK=1 sh tools/build-web.sh                # the page while working, in seconds; without QUICK it is optimized, and only that one says how fast it is
sh tools/test-maps.sh                        # the tests that need baked maps, which test.sh skips
cargo test                                   # core and car against the TypeScript's own answers, the loop, what a module may not do
cargo test -p piedmont-host -- --ignored     # a TypeScript game in both engines; needs build-script.mjs
cargo test -p piedmont-engine -- --ignored   # a real map against the web game's page; needs data/sites/crofton-md
CARGO_PROFILE_PLAY_PANIC=unwind cargo test --profile play -p piedmont --test map -- --ignored --nocapture --test-threads 1   # what the map takes of each picture on a drive, and going there by a long press; needs data/sites/dc-beltway
rustup target add wasm32-unknown-unknown
sh tools/build-web.sh                        # the page, into dist/web; needs a wasm-bindgen of the version in Cargo.lock
sh tools/build-wasm.sh --no-threads          # plain, simd, and the sample modules
sh tools/build-wasm.sh                       # and with threads: needs a nightly with rust-src
node tools/build-script.mjs                  # the game's modules for the script host
node tools/fixtures.mjs                      # writes the test's answers again from the TypeScript
node tools/car-fixtures.mjs                  # and the car's and the vehicle files'
node tools/modes-fixtures.mjs                # and of what walks, rolls, flies and floats
node tools/stuff-fixtures.mjs                # and what ground is made of; house-fixtures.mjs: 48 buildings
node tools/map-fixtures.mjs <dev server>     # and a real map's, from the web game in headless Chromium
cargo run -p piedmont-host --bin bindings    # writes script/generated/car.ts (--check: is it up to date?)
```

## The older tools

Here `W` is a baked map's `web` directory.

```sh
node tools/network.mjs $W net.txt                             # its roads as the core reads them
node tools/compare.mjs $W                                     # TypeScript and wasm on every tile, and on 2,000 cars
cargo run --release -p piedmont-host -- dist net.txt          # hooks, scripts and what they cost
cargo run --release -p piedmont-native -- draw $W net.txt out.png
cargo run --release -p piedmont-native -- bench $W net.txt
PIEDMONT_DATA=../data node tools/bench.mjs <site>             # in headless Chromium, with threads
node tools/three-native.mjs <deno> $W net.txt out.png         # three.js, our GLSL and clouds, no browser
```

In the game: put the three `.wasm` files in `rust/` beside the built page and add `?rust` before the `#`. Tiles and clouds then come from the core. If it cannot start,
the console says so and the TypeScript does the work. Threads and shared memory need the page to be cross-origin isolated;
`node tools/serve.mjs 18795 <a running game's origin>` serves one that is, with the wasm in place.

## How close it is to the web game

- **The car.** Six drives of 24 seconds on a hilly test ground, by five cars, sampled twice a second: position, turn, speed, slip, damage and wheels are **the same bits** as the TypeScript car's. Both were given the same `sin`, `cos` and `pow`,
  as V8's own differ in the last bit (plan, §10). In a page the car will therefore not be the same bits, but as near as that makes it.
- **Everything else that moves.** Thirty rides of 40 seconds over the same hills, into walls and through a pond: people, animals, wheels, aircraft and boats. **The same bits** again.
- **Vehicle files.** Every file of the library is read as the web game reads it.
- **Traffic.** The same bits for 2,000 cars, on roads of a real map.
- **On a real map** (`tests/map.rs`, crofton-md, 2,000 places and 15 journeys of 24 seconds, against the web game's own page). Houses and water are in the same places. The ground is within 6 cm at 95 of 100 places: the web game lays the earth's curve
  over a tile as a flat patch and stands up to 5 cm lower than what it draws. A driver who keeps to the road is within 10 cm after 24 seconds and 300 m. Driven blind, over banks and off the road, a hand's breadth grows into metres.
- **The jet ski, driven blind on that map**, ends more than a hundred metres from the web game's after 24 seconds, because the ground of the two is a few centimetres apart and it runs up a bank. It is no fault of the ski: given the very ground the web game's had, it is within a millionth of a millimetre after 24 seconds (`on_the_same_ground_the_jet_ski_goes_the_same_way`).
- **What differs there.** The web game lays a drive to every house that has none on the map; here a tyre finds grass. The houses are walls of a mesh here and boxes in the web game, so a crash differs.
- **The picture is close where it is done**: sky, sunlight and the film curve, ground with its photograph and materials, streets with paint and kerbs, the sun's shadows, buildings. The same noise, the same wear and the same houses, by tests against the TypeScript's own numbers. It was compared with the web game by eye, from three places in one summer afternoon.
- **Water.** 63 waves in four bands of lengths, higher with the wind and with how far it has blown over open water (`engine/waves.rs`, `engine/reach.rs`), are summed once a picture on the card; boats float on the sum of the longer three. Their heights are within a factor of two of what is measured on lakes, and a test holds the two sums together.
- **Trees, grass, water, clouds, rain and snow, people, animals and cars** are drawn after the web game's recipes, and were compared with it by eye.
- **The ground goes on to the horizon** where a map has `layers.outer`: 400 km of coarser tiles, joined with the map's own coarse ones. Each is drawn by quarters, so no place is drawn twice (`engine/src/outer.rs`).
- **The world has no edge.** Past the map's own ground the finest tile round it is as solid as it is drawn (`Lie` in `engine/src/outer.rs`). Past that there is nothing, and one flies on over it; who drives or walks there falls for three seconds and is put back on the nearest road. A game shuts its ground with `bounds`: [west, south, east, north] in metres, `modes.bounds(...)` in TypeScript, `Rules::bounds` here. Over its last sixty metres the map's own ground is bent to meet the coarser ground (`outer::meet`), so there is no step.
- **Bridges** come from `bridges.json` and a road's own raised stretches. They are solid, and traffic goes over and under. Roads meet by the rule in the manifest, `pyramid.meet` (`engine/src/meet.rs`); a road that is in another square kilometre's file is not met. A bridge is made by what it has to do (`engine/src/bridgework.rs`): slab, beams, haunches, arches, truss, cables, with the rails and piers that suit it. Its piers stand square to the road, or are turned to leave a road below them free.
- **Tunnels** (`engine/src/tunnel.rs`): a road's `under_s`. The hill stays whole and solid, and is cut open only where the road goes in. A car drove through one (`a_car_goes_through_a_tunnel`, by hand, with a map that has one). Rain falls in there, and the light of the day is only painted dark.
- **Streams** run in the channels that were measured (`engine/src/streams.rs`), with stones where the bed has them.
- **What stands about**: signs, signals that show the traffic's own lights, benches, bins, hydrants, shelters, fences and walls, where the map has them (`engine/src/stand.rs`, `view/src/kit.rs`). Near the player they are solid, hedges aside, and break by one rule (`engine/src/wreck.rs`): when the energy a vehicle brings straight at one is more than it holds. A tree holds by its thickness; signs, lamps, signals, fences, walls, parapets and railings by what they are made of. The broken piece falls and lies there, and the vehicle goes on with the rest of its speed. Whoever comes fast at what does not break goes over end over end. `World::knock` breaks things for anything else. What breaks is heard as what it is made of (`Post::made`), a large thing louder and lower. A trunk from 24 cm through is in the way where it came down, without its twigs, and so is a piece from 300 kg once it has come to rest; what is still moving does not touch vehicles. A wooden pole takes the wires on both sides of it with it. Pylons, retaining walls and houses do not break. A program that draws nothing has no trees or poles to hit.
- **Weapons and explosions** (`engine/src/arms.rs`, `view/src/arms.rs`, `render/src/puffs.rs`): a row of the game list says what a vehicle carries. Missiles and rounds are lines through the world, a step at a time, so nothing is too thin for them. What a missile is carried by is no target until the missile is clear of it. `World::blast` is the one call for an explosion, for games too: it throws cars, people and loose things by distance, and breaks what stands by the same rule of energy as a car does. What is fired from the air goes to what is in the middle of the view, and what stands and is parked where it goes off can be hit however far the player is (`Solid::rouse`): only the squares it touches are made solid, 64 at most.
- **At night** street lamps, windows, signals and headlamps give light, and what is bright glows. The ground throws a shadow.
- **The map** (`view/src/map`) is drawn by the engine from the web game's own files for it, so it is sharp at any size. The way there (`engine/src/route.rs`) is searched in the roads of the whole map, `roadgraph.bin`, a millisecond at a time.
- **What is not done**: bounced light.
- **Of buildings** these are left out: small shops in a row under one walk, shop signs, fire escapes, ridge vents, photographed walls, courtyards. A drive of pavers or gravel is drawn as concrete.
- **Sound** follows the web game's recipes and plays its files. Tyres, places, rides, gears and the text of a simulated engine are held to the TypeScript's own numbers by a sheet (`sound/tests/sheet.rs`). **An engine is started by its own starter** before it is held at a speed: held from a standstill, most of them turn backwards and are a pump, which sounds the same whatever the pedal does. `every_engine_runs_forwards` goes through all 35. Over one drive of 26 seconds the sound is within 0.1 dB of the web game's own path in Chromium, second by second (`tools/engine-ab.mjs`, `speaker/examples/course.rs`). **Nobody has listened to it.** The log says every time whether the simulator started, how fast it runs, and what came too late.

## The page

`#<map>` says which map, `?at=<east>,<north>` where, `?vehicle=`, `?handling=`, `?traffic=` and `?seed=` what else, `?scale=1` one dot of picture for one of the page, `?memory=` and `?card=` the MB it may take, `?weather=rain` and the like the weather, `?making=<ms>` how long a picture may be held up to make things, `?program=lamplighters` a TypeScript game. Maps are asked for at `/sites/<map>/web/`. For a host with files and nothing else, `tools/name-files.py` names each by what is in it, so that all but one small index can be kept for ever; it says which headers to set.
The corner shows pictures a second, what the page's thread took, what the card took by its own clock, and the memory of each. For numbers, in the console: `await piedmont.measure(10)`, or `measure(60, 22)` to have the car keep to its lane at 22 m/s meanwhile.

Everything is on one thread, and ground and houses are made 3 ms at a time, 5 while much is missing. It begins to play when all within 300 m and ahead is there; `began` and `opened` in `piedmont.state()` say in ms when what was ready, `worst` what took longest.
Photographs are ETC1S in KTX2. They are read here (`core/src/ktx2.rs`) and go to the card as ETC2 or BC1 blocks, or as dots where it has neither. The bake writes their lowest row first, as three.js wants it, and they are turned over as they are read (`packed` in `view/src/far.rs`). The device has WebGPU's default limits, natively too.
`node tools/browser.mjs dist/web ../data '?weather=rain#dc-core' a.png` opens it in a headless Chromium on a software card, within limits of memory and time; a script of one's own gets the page from its `open`.
A TypeScript game runs in the page's own engine, unchanged; `build-web.sh` takes its types off. Nothing but the browser stops one that never returns. If it sends the player to ground that is not there yet, the page cannot wait for it as the native game does. Modules are not in the page yet.
It is heard from the first key or click on; browsers do not allow it before, and a pad's button may not count. `?mute` is without sound. The menu is the native game's; what is chosen in it is kept in the browser, and the address goes before it. The maps in it are those of `sites/index.json`. `piedmont.state().sound` says how it stands, and what went wrong if it did.

## What is not there

| | |
|---|---|
| Vehicles | movement models that a program brings itself; dents; boats at their moorings, parked cars; what stands about does not fall over when it is hit |
| World | route shields, one-way and parking signs. A speed limit sign says what is usual for such a road, not what the map says |
| Sound | flags, crossing signals, aircraft overhead, a train's horn, a cockpit's own sound. An unpaved track sounds as asphalt. A vehicle's own uploaded clips are silent |
| TypeScript games | the unchanged `GameRun`, so the whole API is there to call. What the native world has not got says so once and does nothing: looks, time, weather, hiding. Spells do not throw things about. `lamplighters.ts` can be won |
| A game's vehicle | its file and its hooks work |
| Player | no saves, no VR, a pad does not rumble; nobody is put out of a car that is taken |
| Modules | four subsystems of nine can be hooked. Only Rust compiled in can come between what is not a car (`rider.step`). The page has the traffic's hooks only |

## A Mac app, made on Linux

```sh
rustup target add aarch64-apple-darwin
sh tools/macos/tools.sh <dir>        # zig, rcodesign and the disk image's tools, of fixed versions; it prints what to export
python3 tools/macos/app.py           # dist/macos: Piedmont.app, a .zip and a .dmg, signed without a certificate
python3 tools/macos/app.py --sign    # with one, and notarized: APPLE_DEVELOPER_ID_P12, APPLE_DEVELOPER_ID_PASSWORD, APPLE_NOTARY_API_KEY
```

No Mac and nothing of Apple's SDK is needed. zig compiles what is C, Rust's own linker links, and `tools/macos/stubs.txt` names the functions taken from each framework. The script checks what can be checked here: processor, macOS version, that every library wanted is macOS's own,
that each function wanted is said to be in a library that has it, that no directory of the builder's is named in the program, the signature's flags, and that each file comes out of the disk image as it went in.

**The maps in `tools/maps.json` are in the app**, and in the Windows program: today one, crofton-bowie-md, which is Crofton, Odenton, Gambrills and Bowie in one piece. One begins in the first of them. They are trimmed by `tools/pack-map.py` to what the engine reads, with what can be seen from them of the ground round them. The engine then compares each with the whole one, and the build fails if they differ. `--map <directory>`, as often as you like, takes others, `--map ""` none. The data is read from `data/sites`, or from wherever `--map` says.

Other maps are looked for in this order: `--data`, `$PIEDMONT_DATA`, `"data"` in `~/Library/Application Support/Piedmont/settings.json`, a folder `sites` beside that file, and the address the build was given in `$PIEDMONT_DATA_URL` (none by default). `"map"` in the same file says which map, else the first of `tools/maps.json`. If that map cannot be had there and the app has it, the app's is used.
From a terminal: `open Piedmont.app --args --data <folder or address>`. What it fetches is kept in `~/Library/Caches/Piedmont`.

The menu lists the maps there are. The key left of 1 shows memory and times. F6 opens the tuning panel: numbers of the light, the weather, the grass, the traffic, the sound, the camera and the car, turned with the arrows, a pad's cross or the mouse while the game goes on. `/` looks for a word. What is moved is kept; the panel puts it back.

Opened by a double click, it writes what it says to `~/Library/Logs/Piedmont/piedmont.log`, and keeps the log of the time before as `piedmont.old.log`. If it cannot go on, a box says why. `tools/macos/README.txt` goes with the app and says how to open it and what to send back.

Signed without a certificate, a downloaded app is refused at first: `xattr -dr com.apple.quarantine Piedmont.app` lets it through. The two exceptions it asks of the hardened runtime are for V8 and wasmtime, which write machine code as they run.

## A Windows installer, made on Linux

```sh
rustup target add x86_64-pc-windows-gnullvm
sh tools/windows/tools.sh <dir>      # llvm-mingw, NSIS and 7-Zip, of fixed versions; it prints what to export
python3 tools/windows/app.py         # dist/windows: Piedmont-0.1.0-setup.exe, and the folder that is in it
python3 tools/windows/app.py --map ../data/sites/crofton-world --map ../data/sites/bowie-md      # with these maps
```

Nothing of Microsoft's SDK is needed. `libclang` is, for the list of QuickJS's functions. There is no V8 in it: a TypeScript game runs in QuickJS.

It is installed for one user, without an administrator, in `%LOCALAPPDATA%\Programs\Piedmont`, with an entry in the Start menu and one in the list of apps, from where it is taken away again. A newer one takes the old one's place; settings stay. `/S` installs without a question.
The script checks that every library wanted is Windows's own and is known to have each function wanted, that no private address, key, or name from this repository's history is in any file, and that each file comes out of the installer as it went in. NSIS cannot hold more than 2 GB.

**The game** takes the whole screen; F11 or Alt and Enter make it a window, `--window` begins as one. It draws by Vulkan, and by Direct3D 12 where Vulkan does not work; `--backend` chooses. Vulkan comes first because it was seen to work, if only with a software driver under Wine; Direct3D 12 failed there ("Parent device is lost") and is untried on Windows. Sound goes to the device Windows plays through, and moves with it when another is chosen. Pads come through XInput.
Started without a terminal it writes to `%LOCALAPPDATA%\Piedmont\piedmont.log`, and a box says why when it cannot go on and where the log is. The log has the version of Windows, every card and driver each way found, which way was taken, and at a fault the file it was in. Settings and a player's own `sites` are in `%APPDATA%\Piedmont`. No address is built in, so it asks no service for anything.

The installer is not signed: a downloaded one is stopped by SmartScreen ("Windows protected your PC") until somebody presses "More info" and "Run anyway". `tools/windows/README.txt` goes with the game.

## A Linux archive, made on Linux

```sh
python3 tools/linux/app.py           # dist/linux: Piedmont-linux-arm64.tar.gz or Piedmont-linux-x86-64.tar.gz, and the folder that is in it
python3 tools/linux/app.py --map ../data/sites/crofton-world --map ../data/sites/bowie-md      # with these maps
```

It builds for the machine it runs on. The script checks that the program is for that machine, that every library wanted is one a Linux with Vulkan has, that no directory of the builder's is named in it, that no private address, key, or name from this repository's history is in any file, and that each file comes out of the archive as it went in.

Unpack the archive and run `./piedmont` from that folder. It needs a Vulkan driver, and for a window `libxkbcommon` and X11. The maps, the sounds and the games' modules are beside the program. Started without a terminal it writes to `~/.cache/piedmont/piedmont.log`. Settings and a player's own `sites` are in `~/.config/piedmont`. No address is built in, so it asks no service for anything. `tools/linux/README.txt` goes with the game.

## Platforms

Looked at on one machine: Linux on Arm, with no graphics card, no pad and no other system.

| | Rust checks | Builds | Was run |
|---|---|---|---|
| Linux, Arm 64 | yes | yes | **Yes**, to a file and in an X11 window, both with software Vulkan. Wayland: no |
| Windows, x86-64 | yes | **yes**, on Linux, with QuickJS: an installer | under Wine only, in an emulated machine: installed, played without a window, drawn by a software Vulkan, heard. Never on Windows, on a card or with a pad |
| Linux, x86-64 | yes, with its C parts left out | not tried | no |
| macOS, Arm | yes | **yes**, on Linux: an app, a zip and a disk image | no: there was no Mac |
| Android, iOS, consoles, macOS on Intel | not tried | no | no |

"Rust checks" is `cargo check`: the types fit. It does not link, and it says nothing of whether a window opens. The page was measured on a real card; the native game was not yet.

## Speed

Linux on Arm (Neoverse V2), other work on the machine. The simulation of one picture's worth, two steps with 160 cars of traffic on a real map: 0.14 ms in the middle, about 0.2 at 95 % and 1.4 at 99 %, when ground is made.
A module's call takes under 1 µs. A TypeScript game's frame took 0.2 ms.

On that machine the native game has all of crofton-md within 5 km, and the horizon, ready 2.3 s after it is started, with six threads.

A software driver took about 0.9 to 1.1 s to draw 1.8 to 2.5 million triangles at 1280 by 720. That says nothing about a card.

## Licences

Ours is the repository's, Apache-2.0. The rules the drivers follow are from slop-newyork: `crates/core/src/LICENSE-slop-newyork`. Direct dependencies:

| Licence | Crates |
|---|---|
| MIT or Apache-2.0 | `earcut`, `evdev`, `gilrs`, `wgpu`, `png`, `image`, `rayon`, `serde_json`, `pollster` |
| Apache-2.0 | `rapier3d`, `winit` |
| Apache-2.0 with the LLVM exception | `wasmtime`; `wat`, for tests |
| Apache-2.0 | `ab_glyph` |
| MIT | `v8`, `rquickjs`, `oxc_*`, `libm` |
| MIT or Apache-2.0 | `lewton` |
| Zlib, Apache-2.0 or MIT | `wide` |

The letters on the picture are IBM Plex Sans and those on signs Overpass, both under the SIL Open Font License 1.1 (`crates/view/fonts`).

The clips are from many hands: `apps/game/public/sounds/CREDITS.md`, which goes with them. The engine simulator is under MIT (`LICENSE-engine-sim.txt`); it is taken from `node_modules` and is not in this repository.

V8, QuickJS and what the crates bring in are BSD, MIT, ISC, Zlib or Unicode, or offer one of the above. Nothing is under a licence that would bind the engine.
