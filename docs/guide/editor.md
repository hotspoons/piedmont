# The editor

The world editor (`/world.html`) is where a world becomes a game. Its screens are down the left
side, in the order you use them, and each has a number key:

| Key | Screen | What it is for |
|---|---|---|
| 1 | **World** | find a place, draw it, bake it ([Creating worlds](worlds.md)) |
| 2 | **Place** | dress a baked world: corrections, objects, bridges, traffic, stunts, points, races, people, textures |
| 3 | **Levels** | levels: a world with a car, conditions, traffic and something to do |
| 4 | **Assets** | the library of models, materials, vehicles, actors, weapons, sounds and building textures |
| 5 | **Program** | a level's game logic in TypeScript ([Writing a game program](programs.md)) |
| 6 | **Shell** | a command line over the editor's documents |
| 7 | **Captures** | captured 360° video turned into gaussian-splat scenery (needs GPUs) |
| 8 | **Deploy** | publish worlds to Cloudflare ([Deploying to Cloudflare](cloudflare.md)) |

The bar along the top says which world you are working on. Press its name to choose another, start a
new one, or import and export world files; **Drive** opens it in the game. **Search or jump to…**
(`Ctrl+K`, or `⌘K` on a Mac) finds any screen, world, action or settings page by name. The gear
opens **Settings**. A mark in the bar names anything not yet saved, and the editor asks before a
drawn area with unsaved changes is left behind.

On a phone or a narrow window the screens are a strip under the bar and the side panel is the lower
half of the page.

Everything you make is stored on the install's data volume, beside the baked world, and can be
committed to git from Settings (below).

## Place: dressing a world

Place is a 3D view of the baked world from above, with nine tools at the top of the side panel. The
same thing is on its own page at `/editor.html#<world>`. On the Rust page (`just dev`) that address
is the same world drawn by the Rust renderer: drag to slide, Shift-drag or right-drag to turn, the
wheel to zoom, and a click to see what is under the pointer. The tools themselves are still on the
TypeScript page (`just dev-ts`).

| Key | Tool | What you make | Saved as |
|---|---|---|---|
| 1 | **Areas** | an outline, and what to change inside it: trees, grass, ground, fields, road, bridges | `adjustments.json` |
| 2 | **Objects** | models from the library, put down one by one; **Grow** fills in the world's buildings | `placements.json` |
| 3 | **Bridges** | a stretch of the road: a bridge over it, a smoothed bump, or a bridge the map has wrong; and what kind each bridge is | `structures.json` |
| 4 | **Traffic** | an outline, and how busy the roads in it are | `zones.json` |
| 5 | **Stunts** | loops, corkscrews, banked turns and jumps, joined to the road at both ends | `stunts.json` |
| 6 | **Points** | named places: **home**, **start**, **finish**, **checkpoint**, **spot**, **vehicle**; and **Races** | `points.json`, `courses.json` |
| 7 | **Look** | the whole world's road, grass and building textures, and how wide its roads are | `surfaces.json`, `tuning.json` |
| 8 | **People** | who stands about, whose side they are on and what they do ([People and fighting](people.md)) | `people.json` |
| 9 | **Pick-ups** | health, breath, weapons, spells and tokens lying about ([Magic, weapons and pick-ups](magic.md)) | `pickups.json` |

Each tool has an **Add** tab, with what you can put down, and a tab that lists what is there. Drag a thing
from Add onto the ground, or click it and then the ground. Click a thing in the world, or its row, to open
its settings under the row. Everything stays in view whichever tool is open; the open tool's things are
bolder and win a click, and clicking the same spot again takes the next thing under it.

**Undo** is `Ctrl+Z` and **redo** is `Ctrl+Shift+Z`, across every tool, so removing a thing asks nothing.
**Save** (`Ctrl+S`) saves every tool at once; a dot marks the tools with changes. **Preview** (`V`) saves,
rebuilds the world and lets you drive it in a window: W/S/A/D drive, Space handbrake, Tab fly, Esc close.

**Moving around:** drag to slide the ground, the wheel zooms toward the pointer, right-drag zooms,
middle-drag or Shift+drag turns and tilts. W/A/S/D or the arrows slide, Q/E turn, R/F go up and down, `T`
shows the whole world, `C` goes to what is selected, Home puts north up. The button with four squares
beside Undo chooses what is shown and lists the keys.

Headings are a compass: 0 is north, 90 is east. `Z` and `X` turn what is selected, `Del` removes it, and
`Esc` puts down what is in hand.

- **Areas:** **Draw an outline** (`N`), click the corners, then click the first one or press Enter; or
  start with a square. Every setting begins as the bake measured it, so set only what is wrong. Where areas
  overlap, the smaller one wins. **Draw again** gives an area a new outline and keeps its settings.
- **Objects:** the handles move, turn and size a model (`G` changes which), and `[` and `]` size it too. Only
  items marked *placeable in worlds* in Assets are offered.
- **Grow** puts a model where each of the map's buildings stands, the closest in size, and can fill empty
  roadsides. What you touch afterwards is yours, and what you delete stays deleted, the next time you grow.
- **Bridges:** choose what to make, then click the road where it starts and where it ends. A bridge uses a
  library model of category `bridge` at the clearance you set.
- **What kind of bridge:** the game chooses a kind for every bridge the map has, from how long and how high it is
  and what it crosses. To choose yourself, open **Kinds** under Bridges and click a bridge. You can set the kind,
  what is at its edges, what it stands on, its colour, and how far apart its piers are. It changes at once. For
  all the bridges of a place, draw an area and use its **Bridges** settings. One bridge's own setting beats an area.
- **Streams**: draw an area and use its **Streams** settings to say what the streams there run over (rock, gravel, sand or
  mud) and how wide they are. Load the map again to see it.
- **Traffic** goes from empty to standing still. A zone can also vary each time the level loads, and say how
  many drivers obey red lights and how fast they go. Zones do nothing until a level has traffic.
- **Points** take the heading of the nearest road, and say how you arrive: driving, walking or flying. A
  **vehicle** point leaves something there to get into: pick what. A boat goes on the nearest water.
- **Races:** a **stage** goes from a start to a finish, a **circuit** goes round. Click the road to lay a gate
  square across it; its arrow is the way that counts, and **Turn round** swaps it. Driving into the entry
  ring in the game starts the race.

## Levels

A **level** is a baked world with a way to play it. **New level** starts one for the world you have
chosen; the list opens one you have. The form follows what you decide:

- **What it is:** its name, its world, whether you start by driving, flying or walking, and the point
  you **start at** (from the world's Points in Place; the world's home if you choose none). The name
  makes the level's address, which stays when you rename it later.
- **What there is to do:** the **program** that sets the goal, keeps the score and decides when it is
  won (see [Writing a game program](programs.md)). Without one, the level is a world to explore.
- **What you drive:** a vehicle build or a model from the library, its **handling** profile, and
  whether recovering the car mends its dents.
- **How it opens:** time of day, weather, season, upkeep, and a saved look if the world has any.
- **Traffic:** whether there are cars, how much, which **traffic set** they come from (Assets →
  Traffic), the most there may be, and a pattern number that makes the same traffic turn up each time.
- **Where it comes in the game:** whether a published game opens here, whether this is the home level,
  its place in the list, and which level comes **after a win** and **after a loss**.
- **Only in this level:** things that stand here and not in the world itself, and captures to show.

The service checks the level as you work and says what is wrong at the top; it will not save a level
that cannot open. **Play** opens the saved level in the game, **Duplicate** starts a new one from it,
and **Delete this level** is at the end. Leaving with changes unsaved asks first.

A level is plain JSON (`levels/<id>.json`), so Shell and the MCP `level_save` tool can write one too. A
field set to `null` there is taken out:

```json
{
  "id": "rush-hour",
  "world": "my-world",
  "program": "rush-hour.ts",
  "simulations": [{ "kind": "traffic", "set": "commuters", "density": "rush", "seed": 42 }]
}
```

## Assets: the library

The Assets mode fills the screen with the library, in tabs:

| Tab | What it holds |
|---|---|
| **Catalog** | every model: generate one with AI (*describe, draw, pick a view, mesh*), or **Import a model** (a `.glb`). Set its class, size and orientation, and tick **placeable in worlds** to offer it in Place, under Objects |
| **Materials** | tileable textures (albedo, normal, roughness) at a real-world scale, generated or uploaded; new ones arrive as a draft you accept or discard |
| **Service** | which AI models the asset service can reach, and syncing the catalog to a bucket |
| **Blender** | a headless Blender the editor runs for rigging: every render and export it made |
| **Vehicle types** | [every kind of vehicle](vehicles.md), the game's and yours. **From a model** finds the wheels of a 3D model and makes it drive |
| **Vehicles** | a vehicle build: a model plus its handling, engine and gearing, engine sound, sounds, and weapons |
| **Actors** | characters and creatures: a model plus their configuration |
| **Weapons** | weapon builds a vehicle or actor can carry |
| **Traffic** | which vehicle builds a jam is made of, and in what shares |
| **Fixtures** | which model the selected world uses for each kind of built-in object: signs, signals, poles, gates, markers |
| **Sounds** | the sound bank, slot by slot (tyres, crashes, explosions, guns), with a sound board for trimming and saving clips |
| **Buildings** | which materials each class of building (house, apartments, commercial, tower) draws its walls and roofs from |

AI generation needs the asset service and the model endpoints: see
[Generating assets](assets-ai.md).

**Sounds per vehicle or actor:** a vehicle's **Sounds** tab (and an actor's Sounds group) lists every
sound slot with what it resolves to. **Edit** a slot to pick bank clips, alias another slot, paste a
URL, upload a file, or make it silent. **Board** opens the clip in the sound board.

**Traffic sets** (which vehicle builds a jam is made of, and in what shares) are edited in the
**Traffic** tab of the asset library — in both the place editor (`/editor.html`) and the world
editor's Assets mode — or with the MCP `traffic_set_*` tools.

## Program

A level's game logic, in TypeScript, edited with type checking and completion against the real
game API. See [Writing a game program](programs.md).

## Shell

A real command line (coreutils, Python and JavaScript, compiled to WebAssembly) that runs inside the
browser tab. The editor's documents appear as files:

```
worlds/<slug>.json          world definitions
levels/<id>.json            levels
programs/<path>             programs
sites/<slug>/tuning.json    per-world setting overrides, and presets.json beside it
out/                        scratch space; nothing here is saved
```

Writing one of those files saves it to the editor immediately; there is no undo. The baked rasters
are not in the shell.

## Captures

Turns video of a real place into a scene that the game blends into the baked world where it was filmed.

1. **New capture:** give it a name and the world it is in. The world's ground sets the scene at the
   right height.
2. **Footage:** name the camera, then choose the videos or drop them in. Large files go up in pieces. If
   the connection drops, press **Try again**, or add the same file later: it carries on where it stopped.
   Keep the tab open while it sends. File names may have letters, digits, dots and dashes, no spaces.
3. **Make the scene:** **Start** runs it on the cluster's GPUs, for some hours. **Helpers** are extra
   GPUs that share the work; 0 is a complete run on one. **What would run** shows the job without
   starting it. The run goes on when you close the editor, and can be stopped here.

Videos can be deleted one at a time, and **Delete this capture**, at the bottom, removes it with all its
footage. It needs GPUs and the gaussworks training image; on Docker only the single-host batch mode exists.

## Settings

- **Appearance:** dark or light theme.
- **Services:** what works now (map data, bakes, the library, the bucket), and below it every service
  setting, with the worlds anybody may play without signing in. Each one says where its value came from: set here, the environment, or a default. A value set
  here wins over the environment, and **Reset** goes back. A key is never shown again once it is saved.
- **Git:** a history of what people made (worlds, levels, programs, looks and models), and a copy on a
  server such as GitHub. Give it the address of an empty repository, then **Access** (a token, or an SSH
  key), then **Commit** and **Push**. Baked worlds are left out unless you ask for them; large files go
  through Git LFS.
- **Account:** who you are signed in as, a new password, and **Sign out** (also behind the person at the top right).
- **Users:** for administrators: who may use this editor, and what they may do ([Signing in](running.md#signing-in)).
- **Agent:** connect an agent from your platform and work with it here, and the connection details for
  outside agents ([MCP guide](mcp.md)). When an agent asks for permission, the question shows what it
  would do, with a button for each answer.
