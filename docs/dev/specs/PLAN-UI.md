# PLAN-UI: the interface, redesigned

The checklist for the redesign of the game's and the editor's interface and for completing the MCP
tools. It has three uses: what exists (every control, with its route and its tool), what is wrong
with it, and where the work stands.

**How the inventory was made.** By reading the code at `a940132`, before anything was changed, so
line numbers refer to that commit. Rows marked "(inferred)" were not proved by running the page.

## The rules

1. **One source for the look.** Every colour, size, radius, shadow and duration is a token in
   `apps/game/src/ui/tokens.css`. No other stylesheet names a raw value where a token exists.
2. **One set of components**, used by the game and the editor: `src/ui/shell.ts` (buttons, tabs,
   dialogs, drawer, menus, toasts, command palette) and `src/ui/controls.ts` (fields, groups,
   lists, states). Existing names and signatures keep working.
3. **Over the world, quiet.** HUD parts have their own surface, so they read on snow and at night.
   Nothing on the HUD writes to the page unless a value changed, and nothing measures layout per frame.
4. **Forms are grouped by what a person is trying to do**, in plain words, with the common things
   first and the rest folded away.
5. **A long job always says** what it is doing, for how long, and how to stop it. **Anything that
   destroys asks first** and names what goes.
6. **Every route has an MCP tool or a written reason why not.**

## Status

| Area | State |
|---|---|
| Inventory | done (this file) |
| Tokens and components | done |
| Game: HUD, map, Escape menu, settings, tuning (F6), developer bar | done |
| Editor: frame and World (Explore, Define, Bake) | done, the pattern for the rest |
| Editor: Levels | done |
| Editor: Place, Captures, Deploy, Settings | done |
| Editor: Assets | the faults that lost work are fixed and its tabs are in groups; the forms for vehicles, actors and weapons are regrouped |
| Editor: Program, Shell | the faults that lost work or hid a failure are fixed |
| MCP: missing tools, confirm and dry run, coverage test | done: `services/worldeditor/mcproutes.mjs` is the list that counts, and the server refuses a route that is not in it |

### Closed with the World area

The inventories below are as found. These rows are fixed:

- Choosing another world keeps the old form, and Save writes the old one: the form follows the picker,
  and unsaved edits are asked about first (also for `N`, Start over and Undo changes).
- A route world became an area when Define was left and opened again. "Along a road" is now a choice of
  its own, apart from what a click on the map does.
- A world that is not baked can be deleted. Deleting says what goes with it.
- Number keys and `N` no longer act behind a dialog.
- Every screen has its own side panel, so an upload or a check that ends elsewhere cannot draw over
  the open form. The run list stops drawing once its step is left.
- The "how long so far" clock of a run ticks. It had stopped itself before it was ever on the page.
- Upload to a bucket and stopping a run ask first.
- Map servers that are down no longer stop an area being measured and saved; the main road can be typed.
- The editor starts with the basemap turned off.
- Git never commits keys and tokens on the volume, and does commit zones, courses, stunts, points,
  fixtures and surfaces.

### Closed with the Levels screen

- A level can be deleted, duplicated and named. Leaving with changes unsaved asks.
- Taking a value away (order, vehicle, start) reaches the file: the service merges, and `null` now removes.
- Weather offers what the game has. Four of the seven words it offered did nothing.
- Traffic has its amount, its cars, a cap, a pattern number and "nobody brakes".
- Things placed only in this level, captures, a saved look and where a published game opens have controls.
- The scenario form is gone, because the game does not play a scenario. One that is in a level is shown,
  with a way to remove it, and the service warns about it.
- The check no longer redraws the form under the cursor, and a failed read says so with Try again.

### Closed with Captures, Deploy and Settings

- Captures: a capture is named by a person, its world is chosen and not taken from the top of the list,
  videos and whole captures can be deleted, an upload can be stopped and carried on, file names are
  checked before anything is sent, progress is drawn without redrawing the form, and runs refresh.
  A change to a capture during an upload could erase a chapter from its record; it cannot now.
- Deploy: the site that is up comes first, with Update. The steps with numbers are gone. The token and the
  query are one button. Deploy asks, and names the address. What is in the bucket is in the page.
- Settings: what works now, in words. A refused value is marked on its field. Resetting one setting keeps
  what is typed in the others. Git asks before a push and says how much goes, takes an SSH key as well as
  a token, and a failed read says so. An agent's permission question has a button for each answer.
- A group somebody opened or closed stays so when its panel is redrawn (`keepScroll`).

### Closed with Place

- One undo and redo for every tool, back past a save, so Remove needs no question.
- A tool whose file cannot be read is shut and says why. It used to open empty, and Save wrote the empty one.
- One file that will not save no longer stops the others, and the message names what was saved.
- Everything can be placed by a click as well as a drag, and has a compass heading and typed coordinates.
- The list stays when something is chosen; its settings open under its own row. Long lists are searched.
- The road's width and the textures (Look) are saved over what the file says at that moment, entry by
  entry, so the Tuning panel and Assets do not lose what they wrote meanwhile.
- Areas can be drawn again and reset; stunts, people and objects copied; an object given another model;
  gates named, made optional and put in order.
- The move and turn handles keep their size at every distance.
- Still open: "Only in level" for a person is a typed id, not a list.

### Closed with the vehicle, actor and weapon forms

- A card over each form says what its numbers add up to (top speed, 0 to 60, hits to knock somebody out) and
  follows a drag. It stays in sight while a field further down is changed. `library/formglance.ts`.
- The vehicle form goes in the order a car is made in: Looks, Handling, Engine, Sounds, Weapons, Fine tuning.
  The engine's own numbers have names and a line on what more of each does (`library/handlingwords.ts`); a new
  one shows under "Not named yet" and a test fails until it is named.
- A number set by hand in Fine tuning wins over the power, weight or gearing it usually comes from. The form
  now says so where those are, with a button that gives it back.
- A problem stands on its field, in the words on the screen, and a line over the form goes to it, also on
  another tab (`library/formkit.ts`, `Fields` and `showReport`).
- Tab after a number went nowhere and a button pressed straight after typing did nothing: the form redrew
  itself in between. It waits for the pointer now and gives the focus back (`redrawer`).
- The id follows the name until somebody types one. Saving with no name goes to the name.
- Another kind of weapon takes out what it cannot have and brings it back on the way back.

### Closed with Assets, first part

- A drawing or a mesh that finishes, or coming back to the screen, no longer throws away a half-filled
  vehicle, actor, weapon, traffic set, texture or fixtures form. Leaving a changed form asks.
- `surfaces.json` and `fixtures.json` that cannot be read are an error with Try again. They were taken for
  empty, and the next save erased the world's roads, grass or fixtures. Fixtures are only saved to the
  world they were read from.
- Something on the placeable list opens with its own numbers. It opened with 8 x 6 x 5 m, "house", and
  changing one field wrote all of them.
- Materials has a preview of its own, so the Catalog keeps its model. A texture can be deleted, a drawing
  that waits to be accepted is found again after a reload, and an id in use is refused.
- Replacing a model, meshing again, copying to and from the bucket, and taking a thing off the placeable
  list ask first. "Mesh again" is off when there is no drawing, and not "Pop out" in its place.
- Tags and notes can be edited and searched. A filter that matches nothing says so.
- The list, the drawings and the item's page have their styles back; `test/librarystyles.test.ts` holds that.

### Closed with Program and Shell

- A file an agent or another window changed is shown as it is now. With edits of your own in it, it says so,
  and Save asks before it writes over theirs.
- A list, a new file or a delete that fails says why. A list that cannot be read is not "No files yet".
- Deleting or moving a program names the levels that run it.
- "No type errors" comes after the check and not before, and not for files that are never checked.
- The code follows the Light theme. The empty pane says what a program is for and starts one.
- Shell: what the commands said stays when the screen is left, a command that runs says so and how to stop it,
  "Start again" asks when it would lose files, and the warning that writing saves at once is in view.
- Still open: a dry run of a program that never ends stops the page.

### What a level's scenario would take

A level can hold a `scenario` (a goal, events, scoring). The service checks it and nothing plays it, so its
form is gone. No level on the live volume has one. A level already names a `program`, which can do all of
it, so the way forward is to let a program take settings, and not to build a second rule engine:

1. **A level gives its program values.** A `programSettings` object in the level (service `levels.mjs`: the
   key, its size, plain values only), handed to the program as `game.settings` (`game/session/program.ts`
   and the program types).
2. **A program says what it can be given.** An exported `settings` list: name, label, kind, usual value,
   limits. `program_check` reads it, and the Levels form draws the fields from it.
3. **Programs that ship with the game** cover what a scenario could say: reach a place in time, score so
   much, wreck so many, keep a jam from growing. They sit beside `apps/game/programs/scuffle.ts`, read only,
   with "Make my own copy".
4. **Moving an old one over:** `goal` becomes the first of those with its time and target; `events` and
   `scoring` become its settings. The service does it when asked, and leaves `scenario` until it is saved.
5. **Then** `scenario` leaves `LEVEL_KEYS`, with `FACTS` and `ACTIONS`, and the MCP words for it.

Steps 1 and 2 are useful without the rest.

### The pattern for a screen

A card at the top says what this is, what state it is in and the one next thing. Groups follow in the
order a person needs them, the rare ones closed. Save sits at the bottom and stays in view. What is
wrong is marked on its field. A long job shows on the card with its time, its log and Stop. Deleting is
the last group, closed, and asks. Nothing is redrawn under the pointer when nothing changed.

## Game

| What | Where | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| Full screen button | `index.html`, `main.ts` | none | none | text button always on top of the sky; the Escape menu has the same thing |
| HUD: speed, gear, revs, heading, road, height, tags | `ui/gamehud.ts` | none | none | bare text on the scene: units and height unreadable on light ground, no grouping |
| HUD: goal, race line, score, objective list, notes | `ui/gamehud.ts` | none | none | notes repeat the toast that said the same thing |
| HUD: mode name on change | `ui/modename.ts` | none | none | bare text |
| Waypoint arrow, distance, message | `ui/waypoint.ts` | none | none | raw colours; the message is a click target with no keyboard way |
| Map: pan, zoom, locate, expand, resize grip, teleport click | `game/move/minimap.ts` | none | none | round map in a black square; buttons sit on the map; grip is mouse only |
| Credits line and list | `world/attribution.ts` | none | none | 10 px at 75 %; contrast too low |
| Toast | `ui/shell.ts` | none | none | one line at a time, technical wording, not announced to a screen reader |
| Escape menu: Resume, Restart, Abandon the race, Getting about, Physics, Mute, Full screen, Levels, Settings, Tuning panel, Developer view | `ui/gamemenu.ts` | none | none | nine rows of equal weight; Restart asks nothing; rare settings (Physics) beside Resume |
| Escape / Settings, Display, Layers, Audio, Controls, remap | `ui/gamemenu.ts` | none | none | four levels deep with no breadcrumb; every choice is stepped one by one; 0 to 100 % in clicks; no sections to jump between |
| Escape: keyboard, pad, mouse | engine `app/Menus.ts` | none | none | rows are not buttons: a screen reader finds no menu |
| Settings dialog (developer view): Layers, Display, Audio, Site, Controls | `ui/viewer.ts` | none | none | season and weather selects show the first value, not the one in force; volumes read `1.00 %` |
| Developer bar: menu, world picker, address search, readout, mode, photo, top, link, tuning, settings | `ui/viewer.ts` | none | none | icon buttons with border and fill each, a heavy row; readout is unlabelled numbers |
| Drawer: Settings, Tuning, Editor, stages, View, Theme, Sites | `ui/viewer.ts` | none | none | repeats the bar; `/editor.html` is a fixed path, wrong when the game is not at the site root |
| Tuning (F6): 9 tabs, hundreds of knobs, presets, copy, reset tab, clear and save site file | `ui/tune.ts`, `ui/presetpanel.ts` | `PUT /sites/<slug>/tuning.json`, `presets.json` | `write_document` | no search, no changed-only, no typed values, names in code style only, hints only on hover; "Clear site file" asks nothing |
| Time of day: day slider, date, time, now | `ui/timecontrols.ts` | none | none | only inside F6; labels not tied to their fields |
| Weather, season | Escape / Display, F6 | none | none | three places, no quick way from the first screen |
| Performance and lighting panels (F7) | `ui/perfhud.ts`, `ui/lightpanel.ts` | none | none | own copies of the same button and panel styles |
| Finish screen | `ui/finishscreen.ts` | none | none | fine; takes the new tokens |
| Touch: brake, gas, gun, missile, tilt; drive and move pads | `index.html` | none | none | bare grey boxes, capital words, no icons |
| Keys: Esc, Tab, Shift+Tab, V, M, N, P, H, X, R, Shift+R, F6, F7 | `main.ts` | none | none | the list exists only deep in Settings; no help key |
| Loading a world | `main.ts` `status()` | none | none | one line of toast over a black page |

## World editor inventory: worldedit/, program/, agent/

Read from the code at a940132, before the redesign. Paths are relative to apps/game/src/editor; a bare file name is in worldedit/. Shared widgets are in apps/game/src/ui (`ui/…`). Everything was read from code; nothing was run. A route or tool is named where the control itself calls it or where a tool does the same job.

### Shared behaviour (applies to every screen below)

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| Toast (info, ok, warn, danger) | ui/shell.ts:607 | none | none | One element, last message wins, so several save warnings in a loop show only the last. No `role=status`/`aria-live`, no close button, no history. Many errors exist only here and vanish in 5–9 s |
| Status line (persistent toast) | ui/shell.ts:619 | none | none | Same element as toasts: a toast replaces the running status, `clearStatus` can hide an unrelated toast |
| Dialog frame: title, close X, Esc, click outside to close | ui/shell.ts:182-240 | none | none | `aria-modal=true` but no focus trap; page shortcuts still fire behind it (see World editor shell) |
| Dialog dock left, float, dock right (movable ones) | ui/shell.ts:215-217 | none | none | Three unlabelled chevron/grid icons; tooltip only, no pressed state |
| Dialog drag and resize grip | ui/shell.ts:297, 325 | none | none | Pointer only, no keyboard way |
| Confirm prompt (Cancel / OK) | ui/shell.ts:584 | none | none | First focus lands on the close X, not on Cancel |
| Ask prompt (one text field, live validation) | ui/shell.ts:528 | none | none | Error text is not linked to the input (`aria-describedby`), and OK is disabled |
| Context menu | ui/shell.ts:803 | none | none | No `role=menu`, no arrow keys, focus does not move into it |
| Collapsible group heading | ui/controls.ts:11-34 | none | none | `aria-expanded` is absent until the first click. State is not remembered, and is lost at each repaint |
| Segmented control | ui/controls.ts:197 | none | none | `role=tablist` with children that have no `role=tab` or `aria-selected`; the choice is colour only |
| Tabs | ui/shell.ts:67 | none | none | Tab and tabpanel are not linked by id; no arrow-key movement |
| Slider | ui/controls.ts:50 | none | none | Double-click the label to reset is the only reset and is only in the tooltip. No number entry |
| Toggle and slider notes | ui/controls.ts:75, 133 | none | none | Note is a hover title only, while selects and text fields print it. Touch and keyboard users never see it |
| Panel repaint | every `render()` calls `replaceChildren` | none | none | Focus, scroll and typed-but-uncommitted text are lost on any repaint; polling screens repaint by themselves |

### World editor shell (top bar, menu, readout, shortcuts)

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| Menu button | main.ts:715 | none | none | Opens a drawer with one entry that the gear button already opens |
| Drawer: Settings row | main.ts:877-882 | none | none | Only item; duplicate of the gear |
| Drawer: close button, backdrop, Esc | ui/shell.ts:457-459, 654 | none | none | Closed drawer is only moved off screen (ui/ui.css:103-114), so its buttons can still be reached with Tab |
| World button: slug, radius, baked or not | main.ts:981-996 | GET /api/worlds | world_list | Shows the slug, never the name a person typed. "radius" here, "half-width" in Define. No `aria-haspopup`/`aria-expanded` |
| World button, nothing selected: "no world", "N defined" | main.ts:987-993 | none | none | - |
| Drive button (globe) | main.ts:1005 | none | none | Same-tab navigation, while Bake's "Open in the viewer" and Stage's Play open a new tab |
| Drive disabled: not baked, or no world | main.ts:1008-1009 | none | none | Reason only in the title of a disabled button, which many browsers do not show |
| Mode: World (1) | main.ts:725 | none | none | - |
| Mode: Place (2) | main.ts:726 | none | none | - |
| Mode: Stage (3) | main.ts:727 | none | none | Tab says Stage, content says level everywhere else |
| Mode: Assets (4) | main.ts:728 | none | none | - |
| Mode: Program (5) | main.ts:729 | none | none | - |
| Mode: Shell (6) | main.ts:730 | none | none | Labelled as a peer of World and Stage, though it is a tool |
| Mode: Splats (7) | main.ts:731 | none | none | Jargon; nothing says it is footage to 3D |
| Mode: Deploy (8) | main.ts:732 | none | none | Overlaps with Publish inside Bake; no wording explains the difference |
| Search field | main.ts:751-765 | GET /api/osm/search | place_search | Visible in every mode, but only moves the map, so in Program, Shell or Assets a result does nothing visible |
| Search as "lat, lon" | main.ts:801-807 | none | none | Flies without confirming what was understood; Enter does nothing special |
| Search result row (up to 10) | main.ts:818-828 | none | none | No arrow keys, no listbox role, no "more" when over 10. Late replies are not discarded, so an older query can replace newer results |
| Search: "searching…" | main.ts:810 | none | none | - |
| Search: "nothing found" | main.ts:815 | none | none | - |
| Search: "from the cache" | main.ts:830 | none | none | Implementation detail shown to users |
| Search error text | main.ts:832 | none | none | Styled exactly like the empty state |
| Search: Esc clears results | main.ts:763 | none | none | Results do not close on click outside |
| "unsaved boundary" / "unsaved level" mark | main.ts:688-691 | none | editor_state (dirty) | One flag for two documents: starting a new world clears the mark of an unsaved level (define.ts:96 to 126). No save action on it |
| Settings gear | main.ts:746 | none | none | - |
| Panel heading | main.ts:1198, 1216; world.html | none | none | Reads "World" in Stage, Splats and Deploy, because only Place, Program and Shell set it |
| Coordinate readout under the pointer | main.ts:421-422 | none | none | Only on pointer movement; never announced; not copyable |
| Keys 1 to 8 | main.ts:1424 | none | none | Ctrl, Alt and Cmd are not checked. Also fire with a dialog open, switching the mode behind it |
| Key n: new world | main.ts:1434 | none | none | Discards an unsaved boundary with no question, from any mode except Place and also behind a dialog; not shown on any button |
| Key / : focus search | main.ts:1440 | none | none | Not shown anywhere |
| Leave-page warning when dirty | main.ts:1447 | none | none | Native prompt. Covers only boundary and level: not name, description, spine, unsaved programs (kept as drafts), or a running upload |
| Service not answering at start | main.ts:1461 | GET /api/config | editor_config | A toast that stays until any other toast replaces it; no retry |
| World list failed to load at start | main.ts:1463 | GET /api/worlds | world_list | Error swallowed: looks like "no world, 0 defined" |
| "picked N run(s) back up" | main.ts:1459 | GET /api/config | none | No link to the runs |
| Address carries mode, step, world | main.ts:1166-1172, nav.ts:103 | none | none | `replaceState` only, so the browser Back button never steps through screens |
| Repaint when an agent changes documents | main.ts:348-352 | WS /api/agent/bridge | world_save, level_save, program_write | A changed level calls `stagePanel.load()` in any mode, which paints the Stage form over whatever panel is open (stage.ts:87, 130) |

### World menu

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| World row: tick or clock, slug, radius | main.ts:1041-1048 | none | world_get | Baked or not is an icon with no text. No name, no filter for a long list. Baked-only worlds read "? m" |
| No worlds | main.ts:1040 | none | none | No empty message, only the import row |
| Choosing a world with unsaved edits | main.ts:1022-1035 | none | none | No question. In Define the old world's form stays: see Define |
| Import a world… | transfer.ts:88 | POST /api/worlds/import | world_import | Accepts a definition only; the name does not say so |
| Import: file is a zip | transfer.ts:96 | none | none | Says "upload it under Bake", but that control is in Define (define.ts:349) |
| Import: not JSON | transfer.ts:98 | none | none | - |
| Import: "Already here" confirm, Overwrite | transfer.ts:106-112 | POST /api/worlds/import?replace=1 | world_import (replace) | Gives a count, not which worlds or levels; all or nothing |
| Import result toast | transfer.ts:55-60, 114 | none | none | "skipped N" gives no reasons |
| Export [slug] | transfer.ts:123 | GET /api/worlds/export | world_export | No option to leave levels out, which the route supports. Failure downloads an error body (inferred) |
| Export everything | transfer.ts:126 | GET /api/worlds/export | world_export | Hidden with one world |
| Closing the menu | main.ts:1064 | none | none | Click outside only. Esc does not close it, focus does not enter it, no menu roles |
| Missing entry: New world | - | none | none | The place people look for it only offers Import |
| Missing entry: Delete or rename | - | none | none | See Define |

### Step strip (Explore, Define, Bake)

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| Explore step | main.ts:1126 | none | none | - |
| Define step, tick when there is a boundary | main.ts:1127, 1135 | none | none | A world saved from the current view (no ring) never gets the tick |
| Bake step, tick when baked | main.ts:1128, 1136 | none | none | Tick stays after the boundary moved since the bake; nothing says "bake is out of date" |
| Strip as a whole | main.ts:1146-1156 | none | none | `role=tab` with no `tablist` parent, no arrow keys |

### Map canvas (all World steps)

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| Canvas | world.html; map.ts:413 | none | none | No label, no role, not focusable: nothing on the map can be done by keyboard |
| Drag to pan | map.ts:463, 496 | GET /api/osm/plan, /api/osm/tile | none | - |
| Pan while drawing: ctrl, right or middle drag | map.ts:422 | none | none | No hand tool; trackpad and touch users have no way to pan while drawing |
| Wheel to zoom | map.ts:594-611 | none | none | No zoom buttons, no +/- keys, no pinch, no fit-to-world |
| Square: drag a box | map.ts:436-437 | none | none | A fresh drag outside the box replaces the old one at once, no undo |
| Square: 8 handles, move from inside | map.ts:429-432, 1312 | none | none | Handles are 8 px |
| Polygon: click to add a point | map.ts:540-545 | none | none | - |
| Polygon: close on the first point, or Enter | map.ts:536, main.ts:1435 | none | none | Enter also closes the ring when a button in the panel has focus |
| Polygon: drag a point | map.ts:441-445, 494 | none | none | No undo |
| Polygon: click an edge to insert | map.ts:448-455 | none | none | A slip on an edge adds a point; no undo |
| Polygon: Backspace or Delete removes a point | main.ts:1436, map.ts:673 | none | none | With none selected it removes the last. Falling under 3 reopens the ring silently |
| Named roads: click a road | map.ts:550-553 | none | none | - |
| Route: click selects only that road, ctrl or shift adds | map.ts:558-586 | none | none | A plain click throws away the other picked routes and their trims, no undo |
| Route: click to set start or end | map.ts:559-577 | none | none | No Esc to cancel. A click on the wrong road gives a toast; a click on nothing gives nothing |
| Hover highlight on a road | map.ts:516-522 | none | none | Road name is not shown on hover |
| Other worlds: green solid baked, grey dashed not | map.ts:1259-1275 | none | none | No legend, not clickable, invisible below 6 px so distant worlds cannot be found |
| Extent circle and square, "N m square" | map.ts:1227-1255 | none | none | Circle and square drawn together with no explanation of which is baked |
| Road, border, coast, place and label layers | map.ts:741-763 | GET /api/osm/borders, /cities, /tile | none | No layer switches, no legend, no imagery background |
| Saved place pins | map.ts:1341 | GET /api/places | place_list | Dead: nothing sets `pins`, and the places API has no screen although agents can add places |
| Scale bar | map.ts:1371 | none | none | - |
| OSM attribution | - | none | none | None drawn (inferred from paint list); OSM data requires it |

### World / Explore

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| Intro text | main.ts:1296 | none | none | Zoom-level trivia; does not say what to do next |
| Warning line | main.ts:1301-1304 | GET /api/osm/plan | none | "nothing to fetch at this zoom" is normal but uses the same warning look as a failure. A tile error stays until the next move |
| Zoom, Scale, View rows | main.ts:1312-1315 | none | none | - |
| borders, cities and per-layer rows | main.ts:1325-1331 | GET /api/osm/tile/… | none | Raw layer ids in lower case beside capitalised labels |
| "loading…", "none here", "N tiles in flight" | main.ts:1331-1333 | none | none | - |
| "last tile" row | main.ts:1337 | none | none | Debug information |
| Provisional tile toast | main.ts:551 | none | none | One toast per tile, each replacing the last |
| Worlds defined, Baked rows | main.ts:1339 | GET /api/worlds | world_list | - |
| New world here | main.ts:1348, 1393 | none | world_create | "here" is ignored: it does not take the view. The toast tells you to click points and close the ring, but the tool it selects is Square, which needs a drag (define.ts:98) |
| Reload roads | main.ts:1349-1358 | GET /api/osm/plan, /tile | none | Asks the server cache again, so it does not fix an empty cached answer; POST /api/osm/cache/purge-empty exists in api.ts and has no button |
| Overpass status | main.ts:1360, 1378 | GET /api/osm/status | osm_coverage | Only the server in use is shown; the per-server table goes to the browser console |
| OSM data | main.ts:1361 | GET /api/osm/coverage | osm_coverage | Second primary button in one row |
| Missing: save this place | - | POST /api/places | place_add | Route and tool exist, no control |

### World / Define

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| Entering Define with a world selected | main.ts:1269-1271, define.ts:106 | GET /api/worlds | world_get | Loads only if no preview is held. After one world was measured, choosing another keeps the first one's form: the bar says B, Save writes A, the delete button deletes B |
| Returning to Define for a route world | main.ts:1108, 1270; define.ts:648 | PUT /api/worlds/:slug | world_save | Map mode is reset to draw and the world is not reloaded, so the route reads as Square and Save turns it into a network world |
| Saved route world, edited twice | define.ts:109, 688 | PUT /api/worlds/:slug | world_save | Save writes `roads: []`; the next load prefers that over `refs`, so the route list opens empty and cannot be saved |
| Selection: Square | define.ts:219 | none | none | - |
| Selection: Polygon | define.ts:220 | none | none | - |
| Selection: Route | define.ts:221-228 | none | none | A different kind of world presented as a drawing tool. Also flips Roads to named; going back does not flip it back |
| Selection hint, per mode | define.ts:237-241 | none | none | Three long sentences; the only place shortcuts are written |
| Name | define.ts:259-271 | none | world_create (name) | Not counted as unsaved. Commits on blur, then repaints and drops focus |
| Slug (read only) | define.ts:258 | none | world_create (slug) | Cannot be edited though the tool accepts one; a clash is only found at Create (409) |
| "The slug is fixed at…" | define.ts:275 | none | none | No way to rename or duplicate a world |
| Description | define.ts:278-283 | none | world_save (note) | One-line field for prose; not counted as unsaved |
| Extent: "No area drawn" | define.ts:297 | none | none | - |
| Extent: "measuring…" | define.ts:297 | POST /api/worlds/preview | world_preview | Also shown for an unclosed ring and after a failed measurement, so it can stay for ever. No spinner, no retry |
| Extent: measurement failed | define.ts:196 | POST /api/worlds/preview | world_preview | Toast only; panel shows "measuring…" |
| Use the current view | define.ts:299-310 | POST /api/worlds/preview | world_preview | Takes half the view height only, so a wide window loses its sides. Not counted as unsaved |
| centre row | define.ts:316 | none | none | Not editable or copyable |
| bake area row, drawn shape | define.ts:319-320 | none | none | No km², which the square case has |
| half-width slider, 150 to 12000 m | define.ts:323-337 | POST /api/worlds/preview | world_preview (radius_m) | A larger world is clamped on the control; no typed value; not counted as unsaved |
| bake area row, square | define.ts:340 | none | none | - |
| Size warnings | define.ts:343 | none | world_preview | Good content, but no estimate of time, disk or money |
| Import a baked world… | transfer.ts:186-207 | POST /api/sites/import | site_import | Button stays live while uploading; no cancel. Leaving the step loses the progress line while the upload goes on. In the middle of a "define" form, and only when creating |
| upload row "idle", "x of y" | transfer.ts:175-180 | none | none | Shows "idle" at rest; no percentage; silent while the server unpacks |
| "Already baked" confirm, Overwrite | transfer.ts:196-202 | POST /api/sites/import?replace=1 | site_import (replace) | Uploads the whole file a second time |
| Import failed toast | transfer.ts:202-204 | none | none | - |
| Contents: baked N ways, km | define.ts:361-364 | POST /api/worlds/preview | world_preview | Label "baked" on something not baked yet |
| Contents: "measuring…" | define.ts:366 | none | none | - |
| Roads: Every street | define.ts:377 | none | none | Not counted as unsaved |
| Roads: Named roads | define.ts:378 | none | none | Turning it back drops the saved list, not the picked set |
| Named-roads hint | define.ts:390-392 | none | none | Does not say that a plain click on a road also makes it the spine (define.ts:149) |
| "nothing picked" | define.ts:393 | none | none | - |
| Picked road row, "whole" or trimmed length | define.ts:394-400 | none | none | Length is only what is loaded in view, so it changes with panning (inferred from map.ts:630) |
| Road: start, end | define.ts:402-419 | none | none | Two clicks each, with the instruction in a 3 s toast; no visible armed state on the button |
| Road: keep all (undo arrow) | define.ts:422-431 | none | none | - |
| Road: remove | define.ts:438-447 | none | none | - |
| Trims, picks and spine as unsaved changes | main.ts:420; define.ts:140-153, 467 | none | none | None of them sets the unsaved mark |
| Spine select | define.ts:457-468 | none | world_create (spine) | Only place that says "Spine"; Bake says "primary", toast says "primary". No explanation. List stops at 60 without saying so |
| Spine missing | define.ts:663-673 | POST /api/worlds | none | Required by the server, not checked in the form; arrives as a toast |
| Agent equivalent of this form | services/worldeditor/mcptools.mjs:61-65 | POST /api/worlds | world_create | The tool sends `spine`, but the route reads only `primary` (worlds.mjs:95, 169), so a create through the tool is refused for a missing spine; it also documents boundary points as [lat, lon] while the route reads [lon, lat] (worlds.mjs:283) |
| Look: style | define.ts:478-487 | none | world_save (look) | - |
| Look: season | define.ts:490-501 | none | world_save (look) | - |
| Look: terrain relief 0.25 to 5 | define.ts:504-516 | none | world_save (look) | Document allows up to 10 |
| Look: set the water level | define.ts:519-527 | none | world_save (look) | If it was the only look value, turning it off sends nothing and the old value stays on the server (define.ts:693 with a merging PUT) |
| Look: water level slider | define.ts:533-543 | none | world_save (look) | 1100 m range in 1 m steps: hard to hit; "NAVD88" unexplained |
| Surfaces: one select per role | define.ts:558-579 | GET /assetsvc/materials | asset_list, world_save (surfaces) | Group vanishes with no word when the asset service is down or empty; no swatch preview |
| Create world / Save changes | define.ts:586-592, 640 | POST /api/worlds, PUT /api/worlds/:slug | world_create, world_save | No busy state, a double click posts twice. A moved boundary returns `movedM`, which is ignored, so nobody is told the bake no longer matches |
| Field errors: "Give it a name", "Drag an area…" | define.ts:663-677 | none | none | - |
| Route error "Pick at least one route" | define.ts:671 | none | none | Shown on Extent, not on Roads, and only for the first problem's focus |
| Clear | define.ts:594 | none | none | Throws away all edits and leaves the selected world's edit form for a blank new one, no question; reads as "clear the shape" |
| Delete [slug] | define.ts:607-617 | DELETE /api/worlds/:slug | world_delete | Shown only for baked worlds: a world that was never baked cannot be deleted in the editor |
| Delete confirm | define.ts:622-637 | DELETE /api/worlds/:slug | world_delete | Does not say what happens to levels and deployments that use it |
| Baked-only world in Define | main.ts:1270 | none | none | Shows a blank or previous draft as "Create world"; no message that it has no definition |
| In the document, not in the form: region, photos, heading_deg | services/worldeditor/worlds.mjs:186-207 | PUT /api/worlds/:slug | world_save | No field |

### World / Bake

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| Where it runs: runner | runs.ts:208-215 | GET /api/config | editor_config | Top of the page for something nobody can change here; anything not "local" (Docker too) is described as Kubernetes |
| "No world selected" | runs.ts:219 | none | none | No button to pick or make one |
| centre, radius, roads, primary, baked rows | runs.ts:233-239 | GET /api/worlds | world_get | "baked" prints a raw date and seconds. A route world reads "0 named" roads because it uses `refs` |
| frame and anchor rows | runs.ts:244-247 | none | world_get | Jargon |
| "Old UTM-relative frame", "No frame stamp" warnings | runs.ts:248-251 | none | none | Says re-bake, not why it matters |
| sharding row | runs.ts:414-427 | none | none | Hidden on the local runner without a word |
| blocks select | runs.ts:429-443 | POST /api/runs/bake (sharded, maxShards, maxSide) | run_bake (sharded) | Repainted by the 4 s poll, which closes an open list. Fixed set 1, 4, 9, 16, 36 |
| Bake / Re-bake | runs.ts:258-272 | POST /api/runs/bake | run_bake | Hours of compute with no confirm, estimate or check for a bake already running; no busy state. Fresh-OSM (`refreshOsm`) and `skip` are supported, not offered |
| Open in the viewer | runs.ts:277 | none | none | - |
| Open in the editor | runs.ts:282-285 | none | none | Opens the separate /editor.html page instead of Place mode in this one |
| Update climate and sky | runs.ts:287-299 | POST /api/runs/refresh | run_refresh | No busy state |
| "Re-baking is quicker" | runs.ts:304 | none | none | - |
| Brand logos: API key | runs.ts:308; settingspanel.ts:144 | GET/PUT /api/settings | none | Global setting in a per-world page, duplicated from Settings |
| Brand logos: most logos per map | runs.ts:308; settings.mjs:82 | GET/PUT /api/settings | none | Same; free text for a number |
| Publish: "No bucket configured" | runs.ts:314-317 | GET /api/config | none | "Set a bucket" with no field and no place named to do it |
| Publish: bucket, endpoint rows | runs.ts:320 | GET /api/config | editor_config | - |
| Publish [slug] / Publish everything baked | runs.ts:323-335 | POST /api/runs/publish | run_publish | Selecting a world that is not baked silently changes the button to publish every world. No confirm |
| Dry run | runs.ts:338-347 | POST /api/runs/publish (dryRun) | none | run_publish has no dry-run argument |
| Download: "Not baked yet" | transfer.ts:145 | none | none | - |
| Download: viewer files only | transfer.ts:149-154 | none | site_export (source) | Turns itself back on: the poll rebuilds the group with the default every 4 to 15 s |
| Download [slug] | transfer.ts:157-160 | GET /api/sites/:slug/archive | site_export | No size shown though the route can describe it; the "too large" refusal arrives as a downloaded or blank page (inferred) |
| Runs: "Nothing has run yet" | runs.ts:381 | GET /api/runs | run_list | - |
| Runs: list failed to load | runs.ts:187-192 | GET /api/runs | run_list | Error swallowed; stale or empty list shown as current |
| Run row: state, label, time | runs.ts:382-390 | GET /api/runs | run_list | Newest 20 of up to 50, no "more". Failure reason (`detail`, `exit`) is never shown. "cancelled" reads "failed". Lists all worlds unfiltered |
| Run row: Remove from history | runs.ts:392-396 | DELETE /api/runs/:id | none | Deletes the log at once, no confirm |
| Run in progress: cancel | runs.ts:391 | POST /api/runs/:id/cancel | run_cancel | Not on the row; only inside the log dialog |
| Clear history, with confirm | runs.ts:372, 469-486 | DELETE /api/runs | none | Confirm does not say the logs go too |
| Live polling | runs.ts:171-178 | GET /api/runs | run_list | A run in state "starting" polls at the slow 15 s rate |

### Run log dialog

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| State chip, label, runner, elapsed | runs.ts:86-89, 136 | GET /api/runs/:id | run_get | Title is always "Run". No progress or stage, no final reason |
| Log text, follows the end | runs.ts:80-84 | GET /api/runs/:id/log | run_log | No copy, download, search or wrap; no "jump to end"; not focusable for keyboard scrolling |
| Before the first answer | runs.ts:50-57 | none | none | Blank body and old header, no loading state |
| Tail error "[tail] …" | runs.ts:112 | none | none | Appended to the log every 2 s while the service is down |
| Cancel this run | runs.ts:94-99 | POST /api/runs/:id/cancel | run_cancel | No confirm for hours of work; sits where Close is expected. Footer is rebuilt every 2 s so focus is lost |
| Close | runs.ts:93 | none | none | Appears only when finished |

### Stage: list of levels

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| Hint | stage.ts:134 | none | none | - |
| Level row: id, world, order, launch/home, time, scenario | stage.ts:138-144 | GET /api/levels | level_list | Shows the id, not the name. Not filtered or grouped by the selected world |
| "no levels yet" | stage.ts:137 | none | none | Also shown when loading failed or is still going |
| Load error toast | stage.ts:85 | GET /api/levels | level_list | - |
| New level | stage.ts:146, 115 | none | level_save | Starts on the first baked world, not the selected one |
| Missing: delete, duplicate a level | api.ts (`deleteLevel` has no caller) | DELETE /api/levels/:id | level_delete | A level can only be deleted by an agent |

### Stage: level form

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| id | stage.ts:158-164 | none | level_save | Changing the id of a saved level turns Save into Create and makes a copy without saying so |
| world | stage.ts:170-177 | none | level_save | If the level's world is not baked, the first baked world is displayed while the document keeps the old one |
| "nothing is baked on this volume yet" | stage.ts:182 | none | none | - |
| mode | stage.ts:185-191 | none | level_vocab | Raw words; changing it does not repaint, so "What you drive" stays or stays missing |
| start at | stage.ts:200-210 | GET /sites/:world/points.json | level_save | Points are fetched once per world for the session, so a point added in Place needs a page reload |
| program | stage.ts:218-227 | GET /api/programs | program_list | Lists every file, .json and .md too, which validation refuses. No link to open it |
| order | stage.ts:239-247 | none | level_save | Text field for a number; letters silently clear it |
| home stage | stage.ts:250-254 | none | level_save | Several levels can claim it; nothing warns, and deploy takes the first it finds (services/worldeditor/deploy.mjs:268) |
| launch into this | stage.ts:256-260 | none | level_save | Same |
| after a win | stage.ts:262-267 | none | level_save | Note says home is the launch stage, "home stage" says otherwise |
| after a loss | stage.ts:269-273 | none | level_save | Cannot say "stay on this stage" when a win goes elsewhere |
| vehicle | stage.ts:304-316 | GET /assetsvc/catalog | asset_list | No picture or search |
| "no vehicles in the library" | stage.ts:301 | none | none | Same text when the asset service is down |
| handling | stage.ts:323-330 | none | level_save | Profile names with no description |
| "has no dynamics saved" | stage.ts:341 | none | none | Names the path to fix it, but is not a link |
| wheels row | stage.ts:346 | none | none | - |
| time | stage.ts:357-363 | none | level_save | Free text HH:MM, no time control |
| weather | stage.ts:366-372 | none | level_save | List is hard-coded in the panel (stage.ts:39) |
| season | stage.ts:375-381 | none | level_save | - |
| "nothing running" | stage.ts:391 | none | none | - |
| Simulation row: kind, density, seed | stage.ts:393 | none | level_save | Read only. density, seed, max and blind are all valid in the document and cannot be edited |
| traffic set | stage.ts:401-410 | GET /assetsvc/traffic | level_save | - |
| Simulation remove | stage.ts:416-422 | none | level_save | - |
| Add traffic | stage.ts:428-436 | none | level_save | Always "rush" density with a random seed |
| "no scenario" and Add a scenario | stage.ts:449-458 | none | level_save | Fixed: score 5000 in 300 s, wreck = 100 |
| goal row | stage.ts:465 | none | level_save | Read only: type, target and time cannot be changed |
| scoring row | stage.ts:466 | none | level_save | Read only |
| Conditions read, Events may | stage.ts:471-472 | GET /api/levels | level_vocab | Bare lists of identifiers; the descriptions the server sends are dropped |
| Event row and its remove | stage.ts:473-475 | none | level_save | Text cut at 28 characters; cannot be edited |
| when | stage.ts:477 | none | level_save | Hand-typed expression; a fact, operator and number could be three controls. Typed text is lost when the check repaints |
| message | stage.ts:478 | none | level_save | The form offers 1 of 6 actions: spawn, end, score, weather and time are missing |
| Add event | stage.ts:481-491 | none | level_save | Empty condition is a toast, not a field error |
| Remove scenario | - | none | level_save | Not possible once added |
| "This will not save" / "Worth knowing" | stage.ts:499-504 | POST /api/levels/validate | level_validate | At the bottom, not beside the field; a blank new level opens already in error |
| Create / Save | stage.ts:510-516, 533 | POST /api/levels, PUT /api/levels/:id | level_save | No busy state |
| Play | stage.ts:519-526 | none | none | Three refusals by toast instead of a disabled state with a reason |
| Close | stage.ts:528 | none | none | Throws away unsaved edits, no question |
| In the document, not in the form | services/worldeditor/levels.mjs:77-82 | PUT /api/levels/:id | level_save | name, description, notes, preset, recoverRepairs, placements, splats. There is no raw JSON view either |

### Program

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| File tab: name, unsaved dot | program/programpanel.ts:596-606 | none | none | Dot has no text; two files with one name look alike; no tab roles or arrow keys |
| Tab close | program/programpanel.ts:603, 627 | none | none | Keeps the text as a browser draft but does not say so |
| No file open: "Program", "Open a file, or make one." | program/programpanel.ts:593, 774 | none | none | The large main area itself is blank |
| Editor loading | program/programpanel.ts:668-697 | GET /api/programs/:path | program_read | Monaco is a 2 MB download with no loading or failure state |
| File that fails to load | program/programpanel.ts:659; main.ts:217 | GET /api/programs/:path | program_read | *Fixed*: a file that cannot be read is not opened, so Save cannot write a template over it |
| "restored what you had typed but not saved" | program/programpanel.ts:702 | none | none | No way to compare with, or go back to, the saved copy |
| Check | program/programpanel.ts:492, 1004 | none (in browser) | program_check, code_check | No progress. Runs only at open, insert or on demand, though it looks live |
| Dry run | program/programpanel.ts:493, 1011 | none (in browser) | none | No progress, no stop: an endless loop in a program freezes the page. For .md or .json it says "it does not compile" |
| Save, Ctrl/Cmd+S | program/programpanel.ts:494, 501, 1030 | PUT /api/programs/:path | program_write | Shows ⌘S on every platform. Works only with focus inside the editor area. No Save all, and no check that someone else changed the file |
| Edited by an agent while open | main.ts:350; program/programpanel.ts:656 | none | program_write | The list refreshes but the open tab keeps the old text; Save overwrites the agent's work |
| Editor text area | program/codeeditor.ts:354 | none | code_hover, code_definition | Always dark, ignoring the Light theme (codeeditor.ts:164) |
| Editor menu, find, rename, format, multi-cursor keys | program/codeeditor.ts:68-89 | none | code_outline | Standard Monaco keys, not listed anywhere |
| Import path completion | program/codeeditor.ts:196-243 | none | none | - |
| Files heading with count | program/programpanel.ts:733 | GET /api/programs | program_list | List errors are swallowed (line 533), so failure looks like "No files yet." |
| New file | program/programpanel.ts:736, 1058 | PUT /api/programs/:path | program_write | A failed create has no message (no catch). Every .ts starts as the 150-line demo; no blank choice |
| New folder | program/programpanel.ts:737, 1115 | POST /api/programs/:path | program_mkdir | - |
| Prompt: New file, path, live validation | program/programpanel.ts:1059-1066 | none | none | Prefilled with "folder/" and shows no rules until you type |
| Prompt: New folder | program/programpanel.ts:1117-1124 | none | none | - |
| Filter box (14 files or more) | program/filetree.ts:149, 164 | none | none | Placeholder only, no label; caret jumps to the end at each key |
| "nothing matching", "No files yet." | program/filetree.ts:154 | none | none | - |
| Folder row: open or close, count | program/filetree.ts:184-200 | none | none | No tree roles, no `aria-expanded`, no arrow keys |
| Folder: new file, new folder (buttons), rest behind "more" | program/programpanel.ts:756-760 | as above | as above | Third icon button is a menu drawn as "bars" |
| Folder: rename or move | program/programpanel.ts:1143 | PUT /api/programs/:path (move) | program_move | Saves unsaved edits in the folder without asking. Levels that name these files are not updated and it does not say so |
| Folder: delete, with confirm | program/programpanel.ts:1178-1188 | DELETE /api/programs/:path?dir=1 | program_delete (recursive) | Does not name levels that use the files |
| File row: open, size, unsaved dot | program/filetree.ts:204-216 | GET /api/programs/:path | program_read | `modified` is in the answer and not shown |
| File: rename, move or change extension | program/programpanel.ts:763, 1086 | PUT /api/programs/:path (move) | program_move | Same as the folder: saves first, breaks levels silently |
| File: delete, with confirm | program/programpanel.ts:764, 1202 | DELETE /api/programs/:path | program_delete | A failure has no message (no catch) |
| Right-click menu on rows | program/filetree.ts:246-249 | none | none | - |
| In this world: heading, count | program/programpanel.ts:833 | GET /sites/:world/*.json, /api/levels, /assetsvc/… | program_refs | Failure reads as "Nothing in this world yet" |
| "Nothing in this world yet", "No world open." | program/programpanel.ts:837-839 | none | none | - |
| Search ids, sounds and assets | program/programpanel.ts:853-908 | none | program_refs | Placeholder only, no label. No message when nothing matches: all groups vanish |
| Kind heading, open or close | program/programpanel.ts:867-876 | none | none | A `div` button without `aria-expanded` |
| Item: click or drag to insert code | program/programpanel.ts:914-926 | none | program_refs | What will be inserted is only in the tooltip |
| Item with no file open | program/programpanel.ts:942 | none | none | - |
| Sound: listen | program/programpanel.ts:932 | GET /sounds/… | none | No stop, no playing state (inferred) |
| "N more — search to narrow" | program/programpanel.ts:905 | none | none | - |
| Problem row, click to go to the line | program/programpanel.ts:778-786 | none | program_check | Severity is colour only |
| "No type errors." | program/programpanel.ts:789 | none | none | Also shown before the check has finished (621-624) and for files that are never checked |
| Dry run result: played, goal, outcome, score, finish, zones, hidden, transport, presets, said | program/programpanel.ts:792-807 | none | none | Result stays after the code changes, with no "out of date" mark |
| Missing: run in the game, which level uses this | - | none | none | No way from a program to its level or to Play |

### Shell

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| Reproject | agent/shellpanel.ts:59, 135 | GET /api/worlds, /api/levels, /api/programs | none | Name means nothing to a user. Restarts the machine and drops `out/` with no confirm (inferred) |
| Clear | agent/shellpanel.ts:60 | none | none | Uses the X icon, reads as close. Output is also wiped on every return to the tab (line 53) |
| Output | agent/shellpanel.ts:66, 84 | none | shell_exec | No live region; coloured by class only; grows without limit |
| Prompt input | agent/shellpanel.ts:69-74 | none | shell_exec | Placeholder only, no label. No Tab completion |
| Enter, Up, Down | agent/shellpanel.ts:144-168 | none | none | - |
| Command running | agent/shellpanel.ts:173-182 | none | shell_exec | No busy mark, no Ctrl+C: a long command can only be ended by Reproject |
| "starting the shell…", "did not start" | agent/shellpanel.ts:107, 130 | none | none | No retry named |
| "the shell is not running" | agent/shellpanel.ts:178 | none | none | - |
| "saved …" and "FAILED: …" lines | agent/shellpanel.ts:112-117 | PUT to the matching document | write_document | Writing a file is a live, unconfirmed save with no undo; the warning is in a collapsed group |
| Files tree: click puts `cat` in the prompt | agent/shellpanel.ts:200-206 | none | shell_list | - |
| File: cat, put path in prompt | agent/shellpanel.ts:208-209 | none | none | - |
| Saved list, last 40 | agent/shellpanel.ts:216-219 | none | none | - |
| What is in here (collapsed) | agent/shellpanel.ts:223-228 | none | none | Holds the one warning people need |
| Sidebar drawn from other modes | agent/shellpanel.ts:111, 185; main.ts:366 | none | none | The shell is started at page load for agents, and its file listing replaces whatever panel is open, in any mode |

### Splats

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| Capture list row | splats.ts:226-231 | GET /api/captures | none | Id and world only; no date, size or state |
| "none yet" | splats.ts:225 | GET /api/captures | none | Also shown when loading failed |
| New capture | splats.ts:233, 97 | POST /api/captures | none | Creates at once with a random id, the first baked world and rig "GoPro Max 2": none of them asked for. No tool |
| Missing: delete, rename, note, rig | splats.ts:97-106 | PATCH /api/captures/:id | capture_update | Note and rig are in the document and have no field; a capture cannot be deleted |
| All captures (back) | splats.ts:239 | none | none | - |
| world select | splats.ts:246-250 | PATCH /api/captures/:id | capture_update | With no world set it displays the first baked world, so what is shown is false. Errors are uncaught |
| "Without a world…" warning | splats.ts:255 | none | none | - |
| footage, unfinished rows | splats.ts:256-257 | GET /api/captures/:id | capture_get | - |
| Chapters by camera | splats.ts:263-265 | GET /api/captures/:id | capture_get | No remove, though DELETE /api/captures/:id/chapters exists |
| "nothing uploaded yet" | splats.ts:267 | none | none | - |
| camera name | splats.ts:270 | none | none | Free text that groups footage; reset to "max2-front" at every repaint, so once per chunk while uploading |
| File picker | splats.ts:272-282 | POST /api/captures/:id/chapters, PUT /api/uploads/:id | none | Bare browser file input with no label, no drop area |
| Upload progress row | splats.ts:285-287 | PUT /api/uploads/:id | none | Text only: no bar, speed or time left. No pause or cancel |
| Upload failed | splats.ts:149, 287 | none | none | Cut at 40 characters; no retry button; the row never goes away |
| Uploads while in another mode | splats.ts:120, 142, 217 | none | none | Each chunk repaints the shared side panel, replacing Stage, Define or any other form being used |
| Leaving or reloading during an upload | main.ts:1447 | none | none | No warning |
| "will use" row, note | splats.ts:292-298 | GET /api/training/plan | splat_plan | "nothing — no workload API installed" but Start stays enabled |
| workers | splats.ts:300-306 | none | none | Limit of 16 is applied silently |
| "still uploading" warning | splats.ts:313 | none | none | - |
| Start run, with confirm | splats.ts:315, 180-209 | GET /api/training/gpus, POST /api/training/runs | splat_gpus, splat_start | Confirm gives GPUs, not time. Trainer options supported by the tool have no field. No busy state |
| Show what would run | splats.ts:316 | POST /api/training/preview | splat_manifest | - |
| As a plain JobSet | splats.ts:317 | POST /api/training/preview?as=jobset | splat_manifest | Looks like a way to start; it only shows |
| What would be created | splats.ts:324-329 | none | none | Raw JSON in a side panel; no copy or close; stays when another capture is opened |
| Runs list | splats.ts:336-341 | GET /api/training/runs | splat_runs, splat_run | Inside one capture but lists all. No log, progress, time or result link; never refreshes |
| "none started from here" | splats.ts:335 | none | none | Also shown when the request failed (line 214) |
| Stop run, with confirm | splats.ts:343-350 | DELETE /api/training/runs/:name | splat_delete | Shown for finished runs too |

### Deploy

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| Whole screen: load error | deploy.ts:87 | GET /api/deploy/status | deploy_status | One line of text, no retry; no loading state before it |
| Past deployments | deploy.ts:257-276 | GET /api/deploy/history | deploy_history | Placed above step 1. Deployments whose worlds were deleted are hidden, so they cannot be removed from R2 here. First 20 only. State never refreshes. History errors are swallowed |
| Past: Load | deploy.ts:269, 230 | none | none | Overwrites the form without asking; "Load" does not say what |
| Past: Redeploy | deploy.ts:270, 189 | POST /api/deploy/start (replacePrefix) | deploy_start | *Fixed*: it asks, uploads beside the live copy, moves the worker, then deletes the old copy |
| Past: Open | deploy.ts:272 | none | none | - |
| Past: Delete, with confirm | deploy.ts:273, 206-226 | DELETE /api/deploy/history/:id | deploy_delete | Good confirm. Says "Runs shows the log" but there is no Runs here; the row vanishes before it succeeds |
| 1 Token: present | deploy.ts:283-284 | GET /api/deploy/status | deploy_status | - |
| 1 Forget it | deploy.ts:285 | DELETE /api/deploy/token | none | No confirm; a failure has no message |
| 1 API token field | deploy.ts:288 | none | none | Required permissions are one dense note; no link to make a token |
| 1 Use this token | deploy.ts:291-303 | POST /api/deploy/token | none | Works on an empty field; no busy state |
| 1 "service has restarted" toast | deploy.ts:151 | GET /api/deploy/status | deploy_status | - |
| 2 World toggles | deploy.ts:313-314 | GET /api/deploy/status | world_list | Does not start from the world selected in the bar; no bake date or size |
| 2 "no baked worlds" | deploy.ts:312 | none | none | No link to Bake |
| 3 Query Cloudflare / Ask again | deploy.ts:321 | GET /api/deploy/cloudflare | deploy_cloudflare | Manual step that could follow the token; no error state in the panel |
| 3 Account | deploy.ts:324 | GET /api/deploy/cloudflare | deploy_cloudflare | Changing it keeps the old account's bucket and zone |
| 3 zones, workers.dev rows | deploy.ts:326-327 | none | deploy_cloudflare | "no subdomain set yet" still lets workers.dev be the address |
| 4 Worker name | deploy.ts:334 | none | deploy_start (worker) | Rule in the note is not checked. Reusing a live name replaces that site with no warning (inferred) |
| 4 serve at … workers.dev | deploy.ts:335 | none | deploy_start | Label shows the old name until the next repaint |
| 4 Zone | deploy.ts:337 | none | deploy_start | - |
| 4 Hostname | deploy.ts:340 | none | deploy_start | A zone with an empty hostname is dropped silently when workers.dev is on |
| 4 Bucket | deploy.ts:344 | none | deploy_cloudflare | The first bucket in the account is chosen for you |
| 4 New bucket | deploy.ts:345 | POST /api/deploy/start (createBucket) | deploy_start | Typing a name does not repaint, so with no buckets Deploy stays disabled until something else changes |
| 4 Prefix | deploy.ts:346 | none | deploy_start | Internal detail given equal weight; changes by itself every repaint until touched |
| 4 delete older copies | deploy.ts:347 | none | deploy_start (prune) | Destructive, no confirm, does not list what goes. The tool describes it as something else ("objects in the prefix that this deploy does not write") |
| 4 include bake sources | deploy.ts:348-352 | none | deploy_start (sources) | - |
| 4 What is in the bucket already | deploy.ts:354-361 | GET /api/deploy/revisions | none | A table shown as a 12 s toast |
| 5 Plan (dry run) | deploy.ts:368, 124 | POST /api/deploy/plan | deploy_plan | Named "dry run", while the real dryRun of deploy_start is never offered |
| 5 Plan: "Planning…" | deploy.ts:368 | none | none | - |
| 5 Plan result: objects, groups, levels, models, builds, app, largest | deploy.ts:369-380 | none | deploy_plan | Long lists run together with dots; no link from a problem to its fix |
| 5 Plan warnings and problems | deploy.ts:381-382 | none | deploy_plan | Text glyphs instead of icons; both use the same style |
| 5 Deploy | deploy.ts:385, 138 | POST /api/deploy/start | deploy_start | Public release with no confirm or summary, and no plan needed first |
| 5 Deploy disabled: "a token first", "query Cloudflare first" | deploy.ts:384-387 | none | none | No reason when the world, the bucket or a plan problem is what is missing |
| Result: the address | deploy.ts:175 | GET /api/runs/:id | run_get | Address is only in the log until the screen is reopened |

### Settings dialog

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| Tabs: Git and LFS, Agent, Appearance, Services | main.ts:904-931 | none | none | Always opens on Git the first time. A cloud icon for Git is the same as Deploy's |
| Appearance: Theme | main.ts:957-972 | none | none | No "follow the system". Code editor ignores it. Per browser, not said |
| Mode ?mode=agent opens the Agent tab | main.ts:1483 | none | none | - |

### Settings / Git and LFS

No MCP tool exists for any Git action.

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| Before the first answer | gitpanel.ts:39-43 | GET /api/git, /api/git/scan | none | Blank tab: no loading state while the volume is scanned |
| "service is not answering" | gitpanel.ts:66 | GET /api/git | none | Same text for any error; no retry |
| Scan failed | gitpanel.ts:41, 91 | GET /api/git/scan | none | Group is simply absent |
| Repository rows: volume, branch, remote, tracking, last commit, changed, LFS | gitpanel.ts:71-81 | GET /api/git | none | Changed files are counted, never listed |
| "git-lfs is not installed" | gitpanel.ts:84 | GET /api/git | none | - |
| Repository error text | gitpanel.ts:86 | GET /api/git | none | - |
| What would be committed | gitpanel.ts:91-105 | GET /api/git/scan | none | Totals of everything tracked, not of the changes, so the title is wrong once a repository exists. Ignores the "include the baked worlds" toggle |
| Scan truncated note | gitpanel.ts:104 | none | none | - |
| Remote URL | gitpanel.ts:112-118 | POST /api/git/init | none | Not checked. An existing remote cannot be cleared |
| include the baked worlds | gitpanel.ts:119-123 | POST /api/git/init (bakes) | none | Always starts off, so Update silently turns it off again. Gigabytes, with only a hover note |
| Set it up / Update | gitpanel.ts:125-133 | POST /api/git/init | none | Demands a remote though the route does not; branch is supported and not offered |
| Credential: stored, as | gitpanel.ts:143-146 | GET /api/git | none | - |
| Credential: host, username, token | gitpanel.ts:153-155 | PUT /api/git/credential | none | SSH keys are supported by the route and shown as "stored", but cannot be entered |
| Store it | gitpanel.ts:157-170 | PUT /api/git/credential | none | Repaints first, so a failed save clears all three fields |
| Forget it, with confirm | gitpanel.ts:173-180 | DELETE /api/git/credential | none | - |
| Commit message | gitpanel.ts:191 | POST /api/git/commit | none | Lost on a failed commit and each time Settings is reopened |
| Commit N files / Nothing to commit | gitpanel.ts:194-203 | POST /api/git/commit | none | All or nothing; no file list, no author |
| Push | gitpanel.ts:206-214 | POST /api/git/push | none | Can take many minutes; feedback is a 6 s toast. Enabled with nothing to push |
| Pull N | gitpanel.ts:217-222 | POST /api/git/pull | none | Only appears when "behind" is already known and there is no Fetch, so new remote work stays invisible. Changes live documents with no confirm and no success message |
| Busy | gitpanel.ts:46-57 | none | none | Buttons go grey; nothing says which action is running |

### Settings / Agent (hosted agent)

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| Title bar "Agent · name" | agent/agentpanel.ts:78 | none | none | The chat lives in a settings tab, inside a modal dialog, so you cannot watch the world while it works |
| Interrupt | agent/agentpanel.ts:82 | WS /api/agent/tunnel | none | - |
| Disconnect | agent/agentpanel.ts:83 | WS /api/agent/tunnel | none | No confirm; the text stays but the session is gone |
| Transcript | agent/agentpanel.ts:89-91, 113 | WS /api/agent/tunnel | none | Plain terminal text, no live region; scroll is forced to the end on each entry |
| Prompt input | agent/agentpanel.ts:94-103 | WS /api/agent/tunnel | none | No label. One line. Repainted on every entry, so it takes focus back from anything else |
| Input disabled: "connect to an agent first", thinking | agent/agentpanel.ts:95-96 | none | none | Thinking is only a "…" |
| Platform not connected: address and token fields, Store it | agent/agentpanel.ts:148-166 | PUT /api/agent/credential | none | Also shown when the status request failed. No busy state. `user` is supported, not offered |
| Missing: forget or change the platform credential | api.ts (`clearAgentCredential` has no caller) | DELETE /api/agent/credential | none | Once stored it cannot be removed or replaced here |
| Agents (N), Refresh | agent/agentpanel.ts:175-177, 221 | GET /api/agent/agents | none | - |
| Agent row | agent/agentpanel.ts:182-186 | WS /api/agent/tunnel | none | Click connects at once and drops a running session with no confirm |
| "shows no agent deployments" | agent/agentpanel.ts:181 | GET /api/agent/agents | none | Same text when the first request failed (line 67) |
| Session: state, id, tools | agent/agentpanel.ts:193-197 | none | none | - |
| "Without the shell running…", "open the Shell tab first" | agent/agentpanel.ts:198-201, 229 | none | none | A chore for the user that the page can do itself |
| What it can do (collapsed) | agent/agentpanel.ts:207-215 | none | none | - |
| Permission prompt | agent/agentpanel.ts:267-277 | WS /api/agent/tunnel | none | Choose by typing a number, with "1" (often allow) prefilled. The detail is squeezed into the placeholder, cut at 100 characters and hidden by the prefilled value, so you approve a write unseen |

### Settings / Agent / MCP access

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| "The service did not answer about MCP" | agent/mcppanel.ts:130 | GET /api/agent/mcp/config | none | No retry |
| Explanation | agent/mcppanel.ts:137-145 | none | none | - |
| URL | agent/mcppanel.ts:147 | GET /api/agent/mcp/config | none | No copy button of its own |
| Auth: required, or off | agent/mcppanel.ts:148 | GET /api/agent/mcp/config | none | "off — anyone can drive the editor" is an ordinary row, not a warning |
| Token field | agent/mcppanel.ts:151-157, 170 | GET /api/agent/mcp/config | none | Shown in clear text, unlike every other secret; its label is not tied to the input |
| Copy the token | agent/mcppanel.ts:159-167 | none | none | Link icon for copy; on plain http there is no clipboard and nothing happens |
| Save this token | agent/mcppanel.ts:175-180, 255 | POST /api/agent/mcp/config | none | Saving an empty field makes a new token. The page then reconnects with the token it read at start (main.ts:354, 390-394), so its own tools drop until a reload |
| Regenerate | agent/mcppanel.ts:181-189, 268 | POST /api/agent/mcp/config | none | Cuts off every configured agent at once, no confirm; same reconnect fault |
| Token set by the environment: read only | agent/mcppanel.ts:156, 172 | none | none | - |
| Client configuration, Copy | agent/mcppanel.ts:195-221 | none | none | One client's format only |
| This page: connection state | agent/mcppanel.ts:101-123, 225 | WS /api/agent/bridge | editor_windows | Coloured dot plus text; good. Visible only three levels deep |
| Take the connection from … | agent/mcppanel.ts:236-245 | WS /api/agent/bridge | editor_claim | - |
| "took the MCP connection" toast | agent/mcppanel.ts:84 | none | editor_claim | - |
| Also attached | agent/mcppanel.ts:248 | none | editor_windows | - |

### Settings / Services

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| Reachable right now: data, runner, bucket, overpass, kubernetes, assetsvc | settingspanel.ts:185-199 | GET /api/ready, /api/config | editor_ready, editor_config | Checked once when the tab is first built, with no refresh; blank while asking. Failed request shows "DOWN" and "?" as if measured. The asset service row shows its address, not whether it answers |
| OSM data… | main.ts:926 | GET /api/osm/coverage | osm_coverage | - |
| "reading…" | settingspanel.ts:65 | GET /api/settings, GET /assetsvc/settings | none | - |
| Section did not answer | settingspanel.ts:73 | same | none | No retry |
| Asset service URL | services/worldeditor/settings.mjs:39 | PUT /api/settings | none | No test button |
| Overpass servers | services/worldeditor/settings.mjs:44 | PUT /api/settings | none | Comma list with a hidden box syntax in one text field |
| Overpass regions | services/worldeditor/settings.mjs:53 | PUT /api/settings | none | A small language typed by hand; the OSM dialog knows the same thing as a picker |
| Place search (Nominatim) | services/worldeditor/settings.mjs:58 | PUT /api/settings | none | - |
| Bake image, OSM import image | services/worldeditor/settings.mjs:64, 70 | PUT /api/settings | none | - |
| logo.dev key, most logos per map | services/worldeditor/settings.mjs:77, 82 | PUT /api/settings | none | Repeated in Bake; whichever was drawn first goes stale |
| Splat runner | services/worldeditor/settings.mjs:94 | PUT /api/settings | none | Raw words auto, training, jobset, batch |
| Splat image, storage class, GPU resource | services/worldeditor/settings.mjs:100, 114, 119 | PUT /api/settings | none | - |
| Splat command, extra arguments | services/worldeditor/settings.mjs:104, 109 | PUT /api/settings | none | JSON typed in one line; no check until Save |
| Docker: bake containers at once | services/worldeditor/settings.mjs:131 | PUT /api/settings | none | Shown on Kubernetes too, where it does nothing |
| Blender binary | services/worldeditor/settings.mjs:138 | PUT /api/settings | none | - |
| Keep a live Blender running | services/worldeditor/settings.mjs:142 | PUT /api/settings | blender_bridge | On/off as a select, while every other on/off is a switch |
| Asset service settings: image generator, mesh reconstructor | settingspanel.ts:35, 55 | GET/PUT /assetsvc/settings | asset_services | Rows come from that service and were not listed here |
| Source mark and variable name | settingspanel.ts:156-159 | none | none | Good |
| Reset to … / Forget it | settingspanel.ts:160-173 | PUT /api/settings (null) | none | Acts at once, and the redraw drops every other unsaved edit in the section. Forgetting a key has no confirm |
| Save | settingspanel.ts:85-99 | PUT /api/settings | none | One at the end of each long section, far from the field; no list of what changed, no cancel, no warning on closing with edits. Errors are a toast, not on the field |

### OSM data dialog

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| "reading coverage…" | osmdata.ts:118 | GET /api/osm/coverage | osm_coverage | - |
| "Coverage did not load" | osmdata.ts:138 | GET /api/osm/coverage | osm_coverage | No retry |
| Coverage problems | osmdata.ts:184-187 | GET /api/osm/coverage | osm_coverage | - |
| Map: pan, wheel zoom | coveragemap.ts:65-136 | GET /api/osm/borders | none | Focusable but without a label or any key for pan or zoom. No zoom buttons, no search |
| Map: worlds, coverage, missing ground | coveragemap.ts:280-377 | none | osm_coverage | Red hatching and dashes are not explained in the legend; colours repeat after 6 instances |
| Legend key: show or hide an instance | osmdata.ts:195-208 | none | none | No `aria-pressed` |
| Instance card: click to draw | osmdata.ts:220-287 | none | none | A clickable `div`: no keyboard way, no role, and drawing starts as a side effect of selecting |
| Instance: answers, DOWN, "asking…" | osmdata.ts:241 | GET /api/osm/upstreams | osm_coverage | If the health request fails it says "asking…" for ever (line 146) |
| Instance: data age, diffs, URL, warnings | osmdata.ts:242-248, 263 | GET /api/osm/upstreams | osm_coverage | Coverage-overlap warnings name a settings path but do not link to it |
| Instance: region chips | osmdata.ts:249-258 | none | osm_coverage | Origin only in a tooltip. No way to remove a region |
| Instance: importing or building chip | osmdata.ts:232-239 | GET /api/runs | run_list | - |
| "No Overpass configured" | osmdata.ts:219, 305 | none | none | No link to the setting |
| Draw: click corners, double-click or Enter to close | coveragemap.ts:81-123, 184; osmdata.ts:90 | none | none | Corners cannot be moved or inserted, unlike Define's polygon |
| Draw: Backspace removes a corner | osmdata.ts:93 | none | none | The key also reaches the page: with Define open in polygon mode it deletes a boundary point of the world behind the dialog (main.ts:1436) |
| Draw: Escape cancels | osmdata.ts:111 | none | none | - |
| Close shape | osmdata.ts:327; coveragemap.ts:204 | none | none | Does nothing visible: drawing stays on and the next click adds another corner |
| Undo corner, Clear | osmdata.ts:328-329 | none | none | - |
| Build this area | osmdata.ts:330-336, 352 | POST /api/osm/builds | none | Allowed on an unclosed shape. The size lookup has no progress. A name is supported and always sent empty |
| Build confirm | osmdata.ts:365-372 | POST /api/osm/builds (dryRun) | none | One long paragraph; still offers Start when it says "no extract found" |
| Worlds row, click to find | osmdata.ts:387-401 | none | osm_coverage | - |
| Region search | osmdata.ts:416-431 | GET /api/osm/geofabrik | osm_regions | Placeholder only, no label. The panel repaints every 5 to 30 s, taking focus from the field. No "nothing found" |
| Region tree | osmdata.ts:460-473 | GET /api/osm/geofabrik | osm_regions | Every open branch closes on each repaint, including the one caused by picking a region |
| "reading the Geofabrik catalogue…" | osmdata.ts:413 | GET /api/osm/geofabrik | osm_regions | Stays for ever when the request failed (line 151) |
| Picked region: size, already held | osmdata.ts:434-439 | GET /api/osm/geofabrik/region | osm_regions | Failure leaves "size…". An instance that claims everywhere is excluded, but the text says "Every instance already holds it" |
| Instance select | osmdata.ts:447 | none | none | Shares its value with the drawing target, so choosing here changes what Build will write to |
| Add to [instance], with confirm | osmdata.ts:448-453, 511-522 | POST /api/osm/imports | osm_import | Confirm carries benchmark trivia |
| Imports list | osmdata.ts:535-545 | GET /api/runs | run_list | Lists builds as well; no time, no cancel; first 12 |

### Assets / Blender tab

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| Status: version, meshes, or "no Blender bridge" | agent/blenderpanel.ts:100-111 | GET /api/blender/status | blender_status | - |
| Refresh | agent/blenderpanel.ts:112 | GET /api/blender/status, /outputs | blender_status | No loading state |
| How to start it: a command line | agent/blenderpanel.ts:113-121 | none | blender_bridge | An agent can start it with a tool, and a setting can keep it running; the person gets a shell command and no copy button |
| Output list row | agent/blenderpanel.ts:128-154 | GET /api/blender/outputs | blender_outputs | Images have no alt text. No delete, sort or filter |
| "Nothing rendered or exported yet." | agent/blenderpanel.ts:135 | none | none | Also shown when the request failed (line 53) |
| Image preview | agent/blenderpanel.ts:174-177 | GET /api/blender/outputs/:name | blender_outputs | No alt text, no zoom |
| 3D preview | agent/blenderpanel.ts:178-203 | GET /api/blender/outputs/:name | none | Load error handling is in the mesh viewer (not read) |
| File this viewer cannot draw | agent/blenderpanel.ts:204-208 | none | none | Video is a known kind and is not played |
| size, made | agent/blenderpanel.ts:209 | none | none | - |
| Download | agent/blenderpanel.ts:211-215 | GET /api/blender/outputs/:name | none | - |
| Open in Blender | agent/blenderpanel.ts:217-224 | POST /api/blender/load | blender_load | Replaces the live scene with no confirm |
| in the scene | agent/blenderpanel.ts:241 | GET /api/blender/status | blender_status | - |
| name | agent/blenderpanel.ts:243 | none | none | One name for renders and exports, defaulting to "render" |
| around, above, distance | agent/blenderpanel.ts:244-254 | none | blender_render | Numbers with no preview; width and height are supported, not offered |
| Render | agent/blenderpanel.ts:256-264 | POST /api/blender/render | blender_render | After a success the panel is drawn while still marked busy, so it keeps "Rendering…" and stays disabled until something else repaints (lines 64-77) |
| export as | agent/blenderpanel.ts:267-276 | none | blender_export | - |
| Export | agent/blenderpanel.ts:278-285 | POST /api/blender/export | blender_export | Same stuck busy state. Selected-only is supported, not offered |
| Missing: rig a vehicle or character | api.ts (`blenderRig` has no caller) | POST /api/blender/rig/:kind | blender_rig_vehicle, blender_rig_character | Route and tools exist, no control in this tab |

## Inventory: 3D Place editor and asset library

Read from code only, nothing was run. Paths are relative to `apps/game/src/editor/` unless they start with `src/` or `services/`. "doc tools" = MCP `read_document` / `write_document` on `sites/<slug>/<file>.json` (whole-file replace). `PUT <x>.json` = `PUT /sites/<slug>/<x>.json`. `/assetsvc` routes are written without the origin. Rows marked (inferred) were deduced, not read directly.

### Place: shell, header and settings

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| Two hosts: standalone `/editor.html`, and the Place mode of the world editor (mounts `#se-rail`, `#se-inspector`, `#se-actions`) | main.ts:53, chrome/editor.ts:211 | none | none | The header differs per host: no site picker, drawer, theme or Assets button when mounted |
| World not baked / no world selected | worldedit/main.ts:1230 | none | none | Text only ("Bake it first"); no button that goes to Bake |
| 3D editor failed to load | worldedit/main.ts:1252 | none | none | Toast for 8 s over an empty pane; no retry |
| Menu button (standalone) | chrome/editor.ts:195 | none | none | - |
| Drawer: Settings, Assets, Viewer | chrome/editor.ts:249 | none | none | "Viewer" leaves the page; only the browser's native beforeunload prompt guards edits |
| Drawer: Save, Preview | chrome/editor.ts:255 | see Save, Preview | none | Drawer Save is never disabled, unlike the header one |
| Drawer: Theme select (Dark / Light) | chrome/editor.ts:262 | none (localStorage) | none | Only in the standalone drawer; not in Settings |
| Drawer: Sites list (slug, road ident, km) | chrome/editor.ts:322 | GET /sites/index.json | world_list | Slugs, not names; current site not marked; no filter |
| Site button (opens the drawer) | chrome/editor.ts:338 | none | none | Looks like a dropdown but opens the whole menu |
| Switch site with unsaved edits: confirm "Discard and load" | main.ts:264 | none | none | No "Save and load"; does not say which files are unsaved |
| Mode rail: Areas, Place, Structures, Traffic, Stunts, Points, World (keys 1-7) | chrome/editor.ts:24, 196 | none | none | role=tablist but buttons have no role=tab or aria-selected (src/ui/controls.ts segmented); overlap in words with the outer "World" and "Place" modes |
| "unsaved edits" mark | chrome/editor.ts:371, main.ts:840 | none | none | Does not name the file; ignores World textures, building pools and the cross-section |
| Save button (label "Save areas", "Save place"...) | chrome/editor.ts:207, main.ts:1167, 1188 | PUT adjustments / placements / structures / zones / stunts / points / courses.json | doc tools | Areas and Structures save every dirty file, other modes save only their own. Enabled when ANY mode is dirty, so "Save traffic" can write a clean file and leave the real edits unsaved |
| Save in World mode | main.ts:1166, 1204 | PUT placements.json | doc tools | BUG: label reads "Save place" and it saves placements, not the textures on screen |
| Save progress: "saved, rebuilding the world with your edits" | main.ts:1216 | none | none | Status toast only; the whole world reloads and selection is lost; no cancel |
| Save failed toast | main.ts:1212 | none | none | One 3 s toast; no retry; first validation error only |
| After a save, all documents are re-read as "seen" | main.ts:1210 | GET all seven docs | none | BUG: a change an agent made to ANOTHER file since the last poll is marked seen, never reloaded, and overwritten by the next save of that mode |
| Ctrl/Cmd+S | main.ts:654 | as Save | none | BUG: the typing-in-a-field check at main.ts:653 returns first, so with focus in any field the browser's own Save Page dialog opens |
| Preview button (V) | chrome/editor.ts:208, main.ts:1091 | PUT every dirty file | none | Saves everything without asking; the warning exists only in the Keys tab |
| Settings button (icon) | chrome/editor.ts:209 | none | none | - |
| Generated assets button (icon, standalone) | chrome/editor.ts:226 | none | none | Called "generated assets" here, "Assets" in the drawer |
| Read-only mode (`?data=`) | store/schema.ts:230, main.ts:1167 | none | none | Save is just disabled; nothing on screen says the page is read-only |
| Loading status text ("loading <slug>...") | main.ts:288 | GET /sites/<slug>/web/manifest.json and layers | none | Text toast, no progress bar; the inspector keeps the old world's panel |
| Load failure (standalone) | main.ts:1428 | none | none | "failed: message" in a toast; no retry |
| "Reloaded X, changed on disk" (poll every 8 s) | main.ts:1062, store/docwatch.ts | GET seven docs | none | surfaces.json and fixtures.json are not watched |
| "X changed on disk, you have unsaved edits" toast | main.ts:1072 | none | none | Shown once, 8 s; no choice between mine, theirs or a compare |
| Browser leave prompt | main.ts:1229 | none | none | Native; does not cover unsaved World textures |
| Undo / redo | none | none | none | MISSING everywhere in this editor; Del, drag and Clear are final until a reload |
| Inspector panel, width grip (drag, Left/Right, Shift for bigger steps) | chrome/dockwidth.ts:42 | none (localStorage) | none | Separator has no accessible name or aria-valuenow |
| Settings dialog, Layers tab: Reference (Aerial imagery, Centreline, Far hills, Trees) | chrome/editor.ts:43, 281 | none | none | Not remembered between sessions |
| Layers tab: What you are editing (Adjustment areas, Placements, Structures, Authored geometry) | chrome/editor.ts:53 | none | none | "Structures" is the baked ones and "Authored geometry" is Structures mode: names mislead. No toggle for Traffic, Stunts, Points or Races |
| Layers tab: Map (Roads, Road names, Buildings (zoomed in)) | main.ts:107 | none | none | No hint when Buildings is on but the zoom is too far out |
| Settings dialog, Keys tab (this mode + Anywhere) | chrome/editor.ts:65, 302 | none | none | Several entries are wrong: Place says "click the ground" (it needs a double-click); C is listed as general but does nothing in Stunts and Points; G is missing for Stunts; World lists only "sliders" |

### Place: map navigation and shared gestures

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| Drag: grab and slide the ground, with a coast | view/nav.ts:749 | none | none | In Place mode a drag that starts on an object moves that object (see Place) |
| Wheel zoom to cursor | view/nav.ts:791 | none | none | - |
| Right-drag zoom, middle-drag or Shift+drag orbit | view/nav.ts:749 | none | none | - |
| Touch: pinch, twist, tilt, double-tap in, two-finger double-tap out | view/nav.ts:800 | none | none | Not listed in the Keys tab |
| Long press places the picked asset (Place only) | main.ts:95 | none | none | Undocumented in the Keys tab; other modes have no touch equivalent |
| W A S D / arrows slide, Q E turn, R F rise and drop, Shift faster | view/nav.ts:971 | none | none | Taken before mode keys, which makes several panel labels wrong ("fly to (F)", "(Q/E)") |
| + and - zoom, Home north up | view/nav.ts:295 | none | none | - |
| T frame world, C centre on selection | main.ts:692, 696 | none | none | C silently does nothing in Stunts, Points, Courses and World |
| 1 to 7 switch mode | main.ts:704 | none | none | Also fires with a dialog open and focus on a button, as do Del and V: only text fields are excluded (main.ts:653) |
| On-screen rail: Zoom in, Zoom out, Compass, Frame world | view/navrail.ts:41 | none | none | - |
| Scale readout ("m/px, z14") | view/navrail.ts:73 | none | none | Developer units; no scale bar in metres |
| Click selects the active mode's thing, then the smallest of the rest; a second click takes the next | main.ts:883 | none | none | Can switch mode on a click with only a status line; nothing says a second click cycles |
| Click uses any mouse button | main.ts:583, 599 | none | none | Button is not checked, so a still right- or middle-click also selects or places (inferred) |
| Hover outline and pointer cursor | main.ts:994 | none | none | No name shown for things of another mode |
| Name labels of the active mode | main.ts:973 | none | none | None in Place mode |
| Camera position remembered per world | view/nav.ts:331 | none (localStorage) | none | - |
| Drop on the map; "drop it on the ground..." refusal | main.ts:487, 501, 511 | none | none | Drag is mouse only |
| World mode still routes press, drag and keys to placements | main.ts:563, 597, 678 | none | none | BUG: in World mode a drag moves a placed object and Del deletes the selected placement, with no placement panel in view |

### Place: Areas

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| Tabs: Draw / Areas (n) | author/areas.ts:329, author/ui.ts:47 | GET adjustments.json | doc tools | role=tab without aria-selected (same in every mode's tab strip) |
| "Sits off the road in this frame" banner with "Move them into this frame" | author/areas.ts:357, store/frameguard.ts:49 | none | none | Shown on the Draw tab only; rewrites every coordinate with no confirm |
| Status line (drawing, n points) | author/areas.ts:359 | none | none | - |
| Chips: small square, square, large square | author/areas.ts:363 | none | none | BUG of wording: a click ignores the chosen square and starts freehand drawing; only a drag gives the square |
| Button "draw an area (N)" / "drawing... n pts" | author/areas.ts:368 | none | none | While drawing, the same button closes the ring; with under 3 points that silently cancels. No Cancel button |
| Draw: click adds a vertex, click the first or Enter closes, Esc cancels | author/areas.ts:258, 301 | none | none | No undo of the last vertex |
| Area list row (source, name, hectares) | author/areas.ts:377 | none | none | A div with onclick: not focusable, no keyboard way; fly-to is a hidden double-click; no search or sort. The same is true of the rows in every mode except Points |
| Empty list | author/areas.ts:384 | none | none | Tells the user to run a Python command |
| Name field | author/areas.ts:392 | none | none | No label |
| Sliders: canopy x, canopy +m, trees x, grass height x, grass density x, ground +m | author/areas.ts:403, store/schema.ts:216 | PUT adjustments.json | doc tools | No live effect until save and rebuild, and nothing says so; notes are tooltips only |
| Pickers: surface, markings, centre line, species, ground cover, crop | author/areas.ts:411, store/schema.ts:190 | PUT adjustments.json | doc tools | Raw ids as options (asphalt_new, solid_left) |
| Crop only: row heading, row spacing | author/areas.ts:427 | PUT adjustments.json | doc tools | No limits; blank becomes 0 |
| Button "fly to" | author/areas.ts:439 | none | none | - |
| Button "reset knobs" | author/areas.ts:442 | none | none | No confirm, no undo; "knobs" is jargon |
| Button "delete (Del)" and Del / Backspace | author/areas.ts:450, 310 | none | none | No confirm, no undo |
| Vertex handles (drag) | author/areas.ts:131, 283 | none | none | Hidden above 40 vertices with no message; cannot add or remove a vertex or move the whole area |

### Place: Place (Assets, Placed, Grow)

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| Tabs: Assets / Placed (n) / Grow | author/place.ts:670 | GET placements.json | doc tools | "Place" is both the mode and the whole editor |
| Warning: placements with no model in this catalog | author/place.ts:647 | GET /assets/catalog.json | catalog_list | Mentions "the frozen one under public/"; no button to list, select or replace them |
| Off-frame banner with move button | author/place.ts:753, 804 | none | none | No confirm |
| Model preview, name, size | author/place.ts:708 | GET model glb | none | - |
| Close the preview (x) | author/place.ts:731 | none | none | Glyph with a title only |
| Heading instruction | author/place.ts:756 | none | none | - |
| Find field (over 12 assets) | author/place.ts:759 | none | none | Placeholder only, no label |
| Asset chip (tint, name, size, "box" when no model) | author/place.ts:777 | none | catalog_list | No thumbnail; tint has no legend; no category filter |
| No match / no catalog | author/place.ts:796 | none | none | "Expected public/assets/catalog.json" is a developer message |
| Pick then double-click to place; Esc puts it back | author/place.ts:532, main.ts:636 | none | none | Esc disarms but the asset stays picked, so a later double-click still places one (author/place.ts:533). Every other mode places on a single click. No keyboard way |
| Drag a chip onto the map | main.ts:507 | none | none | - |
| Placed list row (id, name, yaw, scale) | author/place.ts:807 | none | none | Not focusable; no search, sort or multi-select although Grow can make 15,000 rows |
| Empty list "Nothing placed yet." | author/place.ts:818 | none | none | No next step |
| Drag an object on the map | author/place.ts:539, 551 | none | none | No drag threshold and its centre jumps to the cursor: a small slip on a click, or a pan started on a building, moves it |
| Gizmo mode: move (G), turn (G), size (G) | author/place.ts:832 | none | none | All three show the same key, which cycles |
| Gizmo handles, 0.5 m and 5 degree snap, Shift for free | author/place.ts:230, 325 | none | none | Snap size not shown or adjustable |
| Fields: x, y, yaw, scale | author/place.ts:841 | PUT placements.json | doc tools | Scale accepts 0 or a negative here; the keys and gizmo clamp to 0.1-10 |
| Checkbox "snap to ground", then z | author/place.ts:846, 857 | PUT placements.json | doc tools | - |
| Tags field | author/place.ts:859 | PUT placements.json | doc tools | Purpose not explained |
| Button "fly to (F)" | author/place.ts:874 | none | none | Wrong key: F drops the camera; it is C |
| Button "duplicate" | author/place.ts:876 | none | none | Lands 30 m east whatever the size; no key |
| Button "delete (Del)" and Del / Backspace | author/place.ts:879, 596 | none | none | No confirm, no undo |
| Z X turn (Shift 45 degrees), [ ] scale, Shift+wheel turn | author/place.ts:592, 566 | none | none | - |
| Generated item locks when edited | author/place.ts:445 | none | none | The lock is not shown on the row or the detail and cannot be cleared per item |
| Grow: counts of footprints, land use, points of interest | author/grow.ts:104 | from manifest | none | - |
| Grow: no buildings in the manifest | author/grow.ts:105 | none | none | Tells the user to run a Python command |
| Grow: "generate (G)" | author/grow.ts:112 | none | none | Replaces all unlocked generated items with no confirm; no progress for thousands of models; G runs it only when nothing is selected, otherwise G cycles the gizmo |
| Grow: "clear generated" with confirm | author/grow.ts:115 | none | none | Also erases the deleted list, which the message does not say |
| Grow: "which assets" chips | author/grow.ts:131 | PUT placements.json | none | Folds shut when the last chip is unticked; no search or select-all |
| Grow: tally (generated, locked, by hand, deleted) | author/grow.ts:154 | none | none | - |
| Grow: "restore n deleted", "unlock all" | author/grow.ts:162 | none | none | "unlock all" is only shown when something was deleted; no confirm |
| Grow: last run by category (click flies there) | author/grow.ts:182 | none | none | Click target looks like plain text |
| Grow: not placed, by reason | author/grow.ts:192 | none | none | - |
| Grow: checkbox "invent frontage" | author/grow.ts:208 | none | none | Not marked as an unsaved change |
| Grow: rule sliders (road band, keep-out real and invented, min area, max items, fit min and max, and 4 more when inventing) | author/grow.ts:21, 216 | none | none | Terse labels ("min m2", "fit min x"); changes are not dirty and are lost unless generate is run |
| Grow: "reseed (n)" | author/grow.ts:222 | none | none | Shown when inventing is off, where it does nothing; the seed cannot be typed |

### Place: Structures

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| Tabs: Kinds / Authored (n) | author/structures.ts:505 | GET structures.json | doc tools | Tab says "Authored", other modes say "Placed" |
| Chips: bridge over, flatten, suppress | author/structures.ts:532 | none | none | BUG: clicking "flatten" or "suppress" starts a pick that always creates a bridge (startPick drops the kind, :261, :293); only a drag honours it |
| Button "pick an interval (N)" / "cancel the pick (Esc)" | author/structures.ts:538 | none | none | Always makes a bridge |
| Two-click pick with prompts and live "s, paved, road z" | author/structures.ts:347, 420 | none | none | Works on the main road only; a click anywhere snaps to it with no limit; under 0.5 m is dropped silently |
| Row (kind, name, s range) | author/structures.ts:552 | none | none | "s 2300-2420" is unexplained jargon; row not focusable |
| Empty list | author/structures.ts:564 | none | none | - |
| Name field | author/structures.ts:572 | PUT structures.json | doc tools | No label |
| Kind select | author/structures.ts:583 | PUT structures.json | doc tools | Leaving "bridge over" deletes clearance, asset, span and yaw without warning |
| Fields: s start, s end | author/structures.ts:599 | PUT structures.json | doc tools | Not limited to the road's length |
| Bridge: clearance, asset, span, "= paved + 6" | author/structures.ts:602 | PUT structures.json | doc tools | Accepts zero and negative values |
| Bridge: "yaw offset (Q/E)" | author/structures.ts:631 | PUT structures.json | doc tools | Wrong keys: Z/X turn it; Q/E turn the camera |
| Bridge asset list empty: "(no catalog entry has category bridge)" | author/structures.ts:613 | none | none | No link to the library |
| Notes: deck height, straight grade, detected structures ignored | author/structures.ts:632 | none | none | Flatten cannot be previewed before a rebuild (said in the text) |
| End spheres (drag) | author/structures.ts:431 | none | none | - |
| Buttons "fly to (F)", "delete (Del)"; Del; Z X | author/structures.ts:642, 460 | none | none | Wrong key on "fly to" (C); no confirm or undo on delete |

### Place: Traffic

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| Tabs: Levels / Zones (n) | author/zones.ts:323 | GET zones.json | doc tools | - |
| Off-frame banner | author/zones.ts:379 | none | none | On the Zones tab here, on the Draw tab in Areas |
| Level chips: Clear, Light, Heavy, Slow, Jammed | author/zones.ts:361 | none | traffic_zone_add | Click means "draw by hand", drag means "400 m strip" |
| Button "draw a zone (N)"; Enter, Esc, click the first vertex | author/zones.ts:371, 302 | none | site_road_polygon | No undo of the last vertex; no Cancel button |
| Zone row (colour, name, hectares) | author/zones.ts:382 | none | none | Colour is the only level cue: no text for screen readers or colour-blind users |
| Empty list | author/zones.ts:393 | none | none | - |
| Name field | author/zones.ts:405 | PUT zones.json | doc tools | No label |
| "How busy" swatches | author/zones.ts:421 | PUT zones.json | traffic_zone_add | Five steps only; a density written by an agent (0.9) shows no swatch selected and no number |
| Checkbox "varies" and "At its worst" swatches | author/zones.ts:435, 450 | PUT zones.json | traffic_zone_add | Picking a lower worst level is silently raised; on Jammed the box ticks but changes nothing |
| Sliders: drivers who stop for a red, speed x the limit | author/zones.ts:459 | PUT zones.json | traffic_zone_add | - |
| Summary sentence | author/zones.ts:473 | none | none | Not refreshed while the two sliders move |
| Vertex drag; Del / Backspace deletes | author/zones.ts:277, 305 | none | none | BUG: the panel has NO delete button and no fly-to button; Del is the only way, with no confirm |
| Save validation | author/zones.ts:311 | PUT zones.json | doc tools | First error only, in a toast; does not select the bad zone |
| Which vehicles drive here | none | none | traffic_set_list | No link from a zone to the Traffic sets in the library |

### Place: Stunts

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| Tabs: Pieces / Placed (n) | author/stuntmode.ts:827 | GET stunts.json | doc tools | - |
| Instruction line (arming, linking, idle) | author/stuntmode.ts:840 | none | none | The "click the road you want it joined to, Esc to stop" prompt is on the Pieces tab, but linking starts from the Placed tab, so it is never seen |
| Piece chips (one per registered piece) | author/stuntmode.ts:846 | none | none | No picture or size; the description is a tooltip |
| "snap to the road" / "place it freely" | author/stuntmode.ts:855 | none | none | Two buttons with no radio semantics; silently places freely when the road is over 150 m away |
| Click places; the next free piece chains to the selected open exit | author/stuntmode.ts:544 | none | none | Auto-chaining is not announced |
| Row (piece, name, heading) | author/stuntmode.ts:870 | none | none | Not focusable |
| Empty list "Nothing placed yet." | author/stuntmode.ts:877 | none | none | No next step |
| "move (G)" / "turn (G)" and gizmo, Shift for fine | author/stuntmode.ts:903 | none | none | G is lower case only: does nothing with Caps Lock or Shift (:790); the same for Z and X (:798) |
| White ball slides along the road; yaw ball; entry and exit balls | author/stuntmode.ts:434, 713 | none | none | Colour is the only way to tell them apart |
| "turn it round", "swap the ends" | author/stuntmode.ts:914 | PUT stunts.json | doc tools | - |
| "remove" and Del | author/stuntmode.ts:939, 796 | none | none | No confirm, although it unlinks neighbours; "remove" here, "delete" in Areas and Place |
| Name field | author/stuntmode.ts:946 | PUT stunts.json | doc tools | No label |
| Surface: road tarmac / stuntin' kerbs | author/stuntmode.ts:970 | PUT stunts.json | doc tools | - |
| Sliders: heading, lift, approach tightness | author/stuntmode.ts:988 | PUT stunts.json | doc tools | Heading resets to its current value, not to the road; z/x keys do not refresh the slider |
| Exact position | none | PUT stunts.json | doc tools | MISSING: no x, y fields (`at`), unlike Place and Points |
| Fly to | author/stuntmode.ts:874 | none | none | Double-click on the row only; no button and no C key |
| Ends: "join it to a road...", "join it to a piece...", "leave it open" | author/stuntmode.ts:1002 | PUT stunts.json | doc tools | A miss while linking gives no message and may select another piece |
| Sliders: entry at m, exit at m | author/stuntmode.ts:1034 | PUT stunts.json | doc tools | 5 m steps along the whole chain: too coarse on a long road; no number entry |
| Errors and warnings under the piece | author/stuntmode.ts:1046 | none | none | Both use the same error style; a slider move does not refresh them |
| Save validation | author/stuntmode.ts:815 | PUT stunts.json | doc tools | First error only; blocks the save of all pieces |

### Place: Points

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| Tabs: Kinds / Points (n) / Courses | author/pointmode.ts:261 | GET points.json | doc tools | Any load error other than a missing file is treated as "no points" (src/game/world/points.ts loadPoints); saving after that overwrites the file |
| Kind chips: Home, Start, Finish, Checkpoint, Spot | author/pointmode.ts:279 | none | point_add | Start, Finish and Checkpoint exist again, with other meaning, as race gates two tabs away |
| Home line ("the world opens at...") | author/pointmode.ts:285 | none | none | Not a link to the point |
| Off-frame banner | author/pointmode.ts:290 | none | none | No confirm |
| Empty "nothing placed yet" | author/pointmode.ts:292 | none | none | No next step |
| Point row (a real button) | author/pointmode.ts:294 | none | none | A single click also flies the camera; elsewhere that takes a double-click |
| Name, kind | author/pointmode.ts:304 | PUT points.json | point_add | Changing the kind to Home does not make it the world's home |
| "how you are there": as the level says / drive / walk / fly | author/pointmode.ts:313 | PUT points.json | point_add | - |
| x, y, heading, above the ground, absolute height | author/pointmode.ts:327 | PUT points.json | point_add | Two height fields with no word on which wins (absolute does); heading 0 is east here but north in Place |
| Note | author/pointmode.ts:332 | PUT points.json | point_add | - |
| "make this the world's home" | author/pointmode.ts:338 | PUT points.json | point_add | Pressing it again clears the home, unannounced |
| "remove" and Del | author/pointmode.ts:340, 228 | none | none | No confirm, even for the home point or one a level names |
| Drag a point; Z X turn (Shift 45 degrees) | author/pointmode.ts:203, 229 | none | none | Shift+Z does nothing: the key becomes "Z" and only "z" is tested (:229) |
| Click to place while armed; Esc | author/pointmode.ts:180 | none | point_add | - |

### Place: Points, Courses tab (races)

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| Nested tabs: Gates / Races (n) | author/coursemode.ts:414 | GET courses.json | doc tools | Tab strip inside a tab strip; the same thing is called course, race, circuit and stage |
| "new circuit", "new stage" | author/coursemode.ts:507 | none | course_save | Made with no gates and named "new circuit"; no ask for a name |
| Gate chips: entry ring, start, checkpoint, finish, start/finish, split | author/coursemode.ts:524 | none | site_road_gate | All six are offered for either kind, so wrong gates can be added |
| Drag a gate chip onto the road | author/coursemode.ts:534, main.ts:523 | none | none | BUG: the chip says mode `races`, which is not a mode; dropThing calls setMode('races'), no branch handles it, the drop is refused and the panel falls back to Place. The panel's own text tells people to drag |
| Pick a gate and click the road | author/coursemode.ts:344 | none | site_road_gate | With no race yet, the click does nothing and says nothing (:236) |
| Race row (kind, name, gate count) | author/coursemode.ts:543 | none | none | Not focusable; no fly-to |
| Empty list | author/coursemode.ts:549 | none | none | - |
| Name field | author/coursemode.ts:557 | PUT courses.json | course_save | No label |
| "remove race" | author/coursemode.ts:569 | none | none | No confirm: one click drops every gate |
| Entry radius slider / "without an entry marker..." | author/coursemode.ts:577 | PUT courses.json | course_save | An entry ring cannot be removed; "only from code" is developer wording |
| Laps (circuit), penalty s | author/coursemode.ts:589 | PUT courses.json | course_save | Penalty is offered for circuits, where it is meant for checkpoints |
| Intro and outro texts | none | PUT courses.json | course_save | MISSING: the document has `intro` and `outro`; no fields |
| Gate list, in order | author/coursemode.ts:603 | none | none | Only the first start and finish are listed, so an extra one cannot be selected from the list; order is a slider, not drag or up/down |
| "turn it round", "remove gate", Del | author/coursemode.ts:617, 396 | PUT courses.json | course_save | No confirm |
| Order slider (0-40) | author/coursemode.ts:627 | PUT courses.json | course_save | Duplicates allowed (a warning only); capped at 40 |
| Gate name and "optional" | none | PUT courses.json | course_save | MISSING: both are in the document (src/game/race/races.ts:33, 44); the form offers neither |
| Drag posts and the entry ring | author/coursemode.ts:359 | none | none | - |
| Errors, warnings, "ready" line | author/coursemode.ts:641 | none | none | An invalid race saves without complaint (:403), while Stunts, Zones and Points refuse; course_save also refuses |

### Place: World (textures and cross-section)

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| No world loaded | main.ts:736 | none | none | - |
| Reading the library / no materials | main.ts:821, 749 | GET /assetsvc/materials | material_list | The road selects are still drawn with only "default"; an existing choice then shows blank |
| Road, by class (one select per surface class) | main.ts:751 | PUT surfaces.json | doc tools | No swatch, names only |
| Ground: mown verge, rough grass | main.ts:763 | PUT surfaces.json | doc tools | No swatch |
| Buildings: wall chips, roof chips | main.ts:774 | PUT surfaces.json | building_class_set | Overlaps Assets, Buildings, which has weights and swatches; two editors for one file |
| Seed field | main.ts:795 | PUT surfaces.json | doc tools | 0 is turned into 1; purpose unexplained |
| "save textures" | main.ts:804 | PUT surfaces.json | doc tools | BUG 1: writes the copy taken at load, so building classes saved since in Assets, Buildings are wiped (the world editor's library passes no onWorldSaved, worldedit/main.ts:648). BUG 2: any panel refresh (another file reloaded, a mode switch) discards unsaved choices silently |
| Cross-section sliders: LANE_WIDTH, SHOULDER_OUT, SHOULDER_IN, ROAD_ONEWAY_CENTRE | view/roadwidth.ts:42, 163 | none | none | Code constants as labels; the last is an on/off choice drawn as a 0-1 slider |
| Before / after widths line | view/roadwidth.ts:126 | none | none | - |
| "apply" | view/roadwidth.ts:161, 141 | none | none | BUG: applies to this session only and never writes tuning.json; nothing says the change is not saved |

### Place: Preview

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| Rebuild messages before it opens | main.ts:1098 | PUT dirty files | none | Text only, up to a full world rebuild, no cancel |
| Preview failed | main.ts:1102 | none | none | Status line only |
| Button "fly (Tab)" / "drive (Tab)" | view/preview.ts:134, 187 | none | none | BUG: a mouse click switches mode but the label only changes on the Tab key. Tab is captured, so the bar cannot be reached by keyboard |
| "reset (R)" | view/preview.ts:137 | none | none | - |
| Season select | view/preview.ts:140 | none | none | No label |
| Car select: handling model, your vehicles | view/preview.ts:157, 319 | GET /assetsvc/vehicles | vehicle_list | Does nothing in a world without stunt pieces (no physics, :292) and is not disabled; no label |
| "close (Esc)" | view/preview.ts:171 | none | none | Styled as a destructive button; Esc does nothing while a select has focus (:185) |
| Drive: W S A D or arrows, Shift handbrake, drag to look | view/preview.ts:466 | none | none | No gamepad or touch |
| Fly: W S A D, Q down, E up, Shift faster, drag to look | view/preview.ts:503 | none | none | BUG: A and D are swapped; `right` is forward x up multiplied by -1, which is left (:506) (inferred from the maths, not run) |
| Speed and surface readout, help line | view/preview.ts:131, 175 | none | none | mph only |
| "physics did not start" | view/preview.ts:294 | none | none | Shown as neutral status |
| Dialog frame | view/preview.ts:129 | none | none | No role=dialog, no focus move or trap |

### Library: frame and Catalog list

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| Tabs: Catalog, Materials, Service, Blender, Vehicles, Actors, Weapons, Traffic, Sounds, Fixtures, Buildings | library/assets.ts:332, worldedit/main.ts:636 | none | none | Eleven flat tabs in two different orders (Fixtures before Sounds in the world editor); content and diagnostics mixed. Blender itself is in agent/, not covered here |
| Service off, no built-ins | library/assets.ts:471 | GET /assetsvc/health | asset_services | "Asset generation is off" with no retry button |
| Service off, built-ins present | library/assets.ts:431, 446 | GET /assetsvc/health | none | No banner: only built-ins show, and "New item" is still offered and fails on Create |
| Buttons: New item, Refresh | library/assets.ts:446 | GET /assetsvc/catalog | asset_describe, asset_list | Refresh has no busy state |
| Type tabs: everything, Props, Vehicles, Actors, Weapons, Fixtures | library/assets.ts:527 | none | none | No pressed or selected state for assistive technology |
| Class tabs with counts | library/assets.ts:489 | none | none | Same; a long wrap of chips |
| Scope: all / built-in / shared / <world> | library/assets.ts:566 | none | none | - |
| Search field | library/assets.ts:601 | none | none | Placeholder only, no label; ignores tags |
| Row (picture, id, source, subject, state chip) | library/assets.ts:634 | GET /assetsvc/catalog/:id/file/views/:v | asset_list | Image has no alt text; sorted by id only |
| Empty list and no search match | library/assets.ts:626, 672 | none | none | BUG: when the type, class or scope filter matches nothing and the search is empty, the list is just blank |
| No selection "Pick an item." | library/assets.ts:697 | none | none | - |
| Unsaved item: confirm "Discard" on leaving or closing | library/assets.ts:387 | none | none | Lists raw field names; no Save option. Not asked when switching to another library tab or editor mode |
| Dialog dock left, float, dock right, resize (standalone) | library/assets.ts:351, src/ui/shell.ts Dialog | none | none | - |

### Library: new item

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| Pending row "not created" | library/assets.ts:678 | none | none | - |
| Fields: name, id, class | library/assets.ts:1729 | none | none | Only the prompt-less fields are asked; prompt and size come later |
| Class "new class..." prompt | library/assets.ts:1769 | none | none | Cancel leaves the select on "new class..." until the redraw |
| Errors: name required, id exists | library/assets.ts:1783 | none | none | - |
| Create | library/assets.ts:1777, 1795 | POST /assetsvc/catalog | asset_describe | Button not disabled while saving |
| Cancel | library/assets.ts:1788 | none | none | - |

### Library: item detail

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| Heading (id, state chip, shared / only <world>) | library/assets.ts:701 | GET /assetsvc/catalog | asset_get | Shows the id, not the name |
| Import a model | library/assets.ts:710, 1994 | PUT /assetsvc/catalog/:id/model/:file | none | Replaces the current mesh with no confirm; no upload progress |
| Customise for <world> (asks for a new id) | library/assets.ts:717, 2017 | POST /assetsvc/catalog/:id/fork | asset_fork | asset_fork's schema has only id and to, no world |
| Subject, Class, Orientation | library/assets.ts:761 | POST /assetsvc/catalog | asset_describe | Orientation is not in asset_describe |
| Height, Length, Width | library/assets.ts:743 | POST /assetsvc/catalog | asset_describe | Keyed w and d underneath, shown as Length and Width |
| Prompt, Avoid | library/assets.ts:790 | POST /assetsvc/catalog | asset_describe | - |
| Notes, tags, type | none | POST /assetsvc/catalog | asset_describe | MISSING: stored on the item (src/assets/assetsvc.ts:19) and settable by MCP, not shown or editable here |
| Save changes / Discard bar | library/assets.ts:793, 1265 | POST /assetsvc/catalog | asset_describe | Discard has no confirm; the bar sits inside step 1, so it is off screen when editing Dynamics or Used for |
| Drawings strip: open, lightbox with "Mesh this one" | library/assets.ts:805 | GET .../file/views/:v | asset_view | Images have no alt text |
| "Mesh this" on a drawing | library/assets.ts:844 | POST /assetsvc/catalog/:id/choose | asset_choose | BUG of wording: it only marks the drawing; no meshing starts |
| Delete a drawing (confirm) | library/assets.ts:847, 2184 | DELETE /assetsvc/catalog/:id/views/:v | none | - |
| Seed field | library/assets.ts:855 | none | asset_draw | - |
| Draw / Draw another | library/assets.ts:869, 2157 | POST /assetsvc/catalog/:id/image, GET /assetsvc/jobs/:id | asset_draw, asset_job | Stays enabled while a job runs; progress is one shared toast that the next message replaces; no cancel, no jobs list. Size and steps exist in the API, not here |
| "No view yet." | library/assets.ts:853 | none | none | - |
| Mesh in 3D / Mesh again | library/assets.ts:1045, 2206 | POST /assetsvc/catalog/:id/mesh, GET /assetsvc/jobs/:id | asset_mesh, asset_job | Same; "again" replaces the mesh with no confirm; no seed or finish choice |
| Disabled state of the mesh button | library/assets.ts:1056 | none | none | BUG: with a mesh but no drawings (any imported model) it disables the FIRST button in the group, which is "Pop out", and leaves "Mesh again" enabled |
| 3D viewer: orbit, zoom, drag the bottom edge to resize | library/meshview.ts:150, 267 | GET .../file/:variant | none | Mouse only; load error appears as text in the viewer |
| Viewer after a visit to Materials | library/assets.ts:1331 | none | none | BUG: Materials takes the same viewer element, so the Catalog item loses its preview on return, or shows the material on it, because the key still matches (:908) |
| Pop out, spin, wireframe, skeleton | library/assets.ts:922, 974 | none | none | - |
| Pop-out dialog: Reset the view, Done | library/meshview.ts:361 | none | none | - |
| Mesh variant (finished / raw) and "showing" count | library/assets.ts:936 | none | none | The variant names are not explained |
| Rig readouts, "Edit the rig" | library/assets.ts:968 | none | blender_rig_vehicle | - |
| Used for: hero, opponent, traffic, scenery | library/assets.ts:1004 | POST /assetsvc/catalog | none | A draft choice is not shown after a redraw: the select reads the saved value (:1007) |
| Placeable toggle | library/assets.ts:2066 | POST /api/catalog, DELETE /api/catalog/:id | catalog_add, catalog_delete | Turning it off gives no warning about worlds already using it |
| Placeable: category, footprint, height, mesh | library/assets.ts:2071 | POST /api/catalog | catalog_add | BUG: the form starts from fixed defaults (8 x 6 x 5 m, "house"), not the stored entry, so editing one field of a listed asset overwrites all the others; each edit is live, with no Save |
| Sizes, Download <variant> | library/assets.ts:1022, 1030 | GET .../file/:variant | none | - |
| Provenance (folded) | library/assets.ts:1080 | none | asset_get | - |
| Delete item (confirm) | library/assets.ts:1093, 2130 | DELETE /assetsvc/catalog/:id | none | Does not say which vehicles, worlds or fixtures use it |

### Library: rig editor dialog

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| Summary line | library/assets.ts:1926 | none | none | - |
| Four wheel slots (show button, bone select) | library/assets.ts:1861 | none | none | Selects have no label |
| Infer from the model, Swap front/rear, Swap sides | library/assets.ts:1895 | none | none | - |
| Role select per bone | library/assets.ts:1930 | none | none | No label; every bone is listed (a Rigify rig has hundreds) with no filter |
| Clear, Cancel, Save the rig | library/assets.ts:1957 | POST /assetsvc/catalog | none | Clear, Cancel and Esc lose the work with no confirm |

### Library: built-in item

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| Hint, viewer, Pop out, spin, wireframe, count | library/assets.ts:1109 | GET model glb | none | - |
| Placed as: name, category, footprint, height, rock | library/assets.ts:1145 | GET /assets/catalog.json | catalog_list | - |
| Download | library/assets.ts:1156 | none | none | - |
| Copy into the library (asks for an id) | library/assets.ts:1161, 1173 | POST /assetsvc/catalog, PUT .../model/:file | none | Default id equals the built-in and so replaces it everywhere; that is only in a tooltip and the toast after |

### Library: Materials

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| Service off | library/assets.ts:1304 | GET /assetsvc/materials | material_list | Any error reads as "Asset generation is off" |
| No loading state | library/assets.ts:1297 | GET /assetsvc/materials | material_list | Blank until it answers |
| Stage and caption; tiled / albedo / normal / rough | library/assets.ts:1331, 1348 | GET /assetsvc/materials/:id/file/:f | none | - |
| Pop out, New texture | library/assets.ts:1358 | none | none | - |
| Search field | library/assets.ts:1405 | none | none | No label |
| Category groups and rows | library/assets.ts:1375 | none | material_list | BUG: choosing another row drops unsaved edits silently (:1393) |
| Empty / no match | library/assets.ts:1400 | none | none | - |
| Fields: name, id (new only), category, metres per tile, prompt, seed | library/assets.ts:1467 | PUT /assetsvc/materials/:id | none | "the whole game" is not a useful note; 0 or blank metres is accepted |
| New: Draw it, Cancel, Upload instead | library/assets.ts:1524 | PUT /assetsvc/materials/:id, POST .../generate | material_generate | A typed id that already exists is not refused, so it overwrites that material's record. "Draw it" is not disabled while running |
| Regenerate | library/assets.ts:1537 | POST /assetsvc/materials/:id/generate, GET /assetsvc/jobs/:id | material_generate, asset_job | Text changes to "Drawing..." but stays clickable; edited fields are saved to the live record first (:1584) |
| Save the new one / Discard it, with a warning note | library/assets.ts:1542 | POST /assetsvc/materials/:id/save, DELETE .../draft | material_save, material_discard | Drafts are remembered only in the page: after a reload a waiting draft is invisible (GET .../draft exists, unused) |
| Save changes | library/assets.ts:1547 | PUT /assetsvc/materials/:id | none | No discard button |
| Upload maps dialog (albedo, normal, roughness) | library/assets.ts:1641 | PUT /assetsvc/materials/:id/file/:name | none | Overwrites the live maps with no draft step; Upload is not disabled while running; glass mask not offered |
| Delete a material | none | DELETE /assetsvc/materials/:id | none | MISSING: the client function exists (src/assets/assetsvc.ts deleteMaterial), no button |

### Library: Service

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| URL | library/assets.ts:1211 | none | none | - |
| Models list (dot, id, kind, default, detail) | library/assets.ts:1222 | GET /assetsvc/models | asset_services | State dot is colour only |
| Roster could not be read | library/assets.ts:1217 | GET /assetsvc/models | asset_services | No retry; no loading state |
| Bucket: Push, Pull / no bucket | library/assets.ts:1240, 2228 | POST /assetsvc/sync/push, /pull | asset_sync | No confirm though Pull replaces local files (inferred); no progress; not disabled while running |

### Library: build screens (shared by Vehicles, Actors, Weapons, Traffic)

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| List: search, "Add a <noun>" | library/buildscreen.ts:495 | GET /assetsvc/vehicles, actors, weapons, traffic | vehicle_list, traffic_set_list | None for actors or weapons |
| Loading, service error, empty | library/buildscreen.ts:503 | none | none | Error has no retry; a search with no match shows only "0 of n" |
| Build card (picture, name, summary, tags) | library/buildscreen.ts:478 | GET .../file/views/:v | vehicle_get, traffic_set_get | - |
| Steps strip: Model, Preset, Configure | library/buildscreen.ts:138 | none | none | Looks like navigation, cannot be clicked; no aria-current |
| Model step: Back, search, class filter, "No model for now", cards, empty | library/buildscreen.ts:222 | GET /assetsvc/catalog | asset_list | - |
| Preset step: Back, Skip, built-in and saved presets | library/buildscreen.ts:304 | GET /assetsvc/presets | vehicle_template | A failed preset load is hidden; applying one over an edited form has no confirm |
| Delete a saved preset (confirm) | library/buildscreen.ts:348 | DELETE /assetsvc/presets/:id | none | A failure is not caught: no message |
| Form: Cancel | library/buildscreen.ts:367 | none | none | Drops all edits with no confirm and no unsaved mark; leaving the tab gives no hint either |
| Form: Delete (confirm) | library/buildscreen.ts:369 | DELETE /assetsvc/<kind>/:id | vehicle_delete, traffic_set_delete | A failure is not caught (:376); does not say what uses the build |
| Form: Save | library/buildscreen.ts:387, 448 | PUT /assetsvc/<kind>/:id | vehicle_save, traffic_set_save | Returns to the list; first error only, in a toast; no busy state |
| Change model, Apply a preset, Save as a preset, Start from a template | library/buildscreen.ts:402 | PUT /assetsvc/presets/:id | none | "Start from a template" wipes the numbers with no confirm; saving a preset under an existing name overwrites it silently and its failure is not caught |
| Details: name, id, notes | library/buildscreen.ts:432 | PUT /assetsvc/<kind>/:id | vehicle_save | The id does not follow the name when no model was chosen |
| Unsaved build form when the library refreshes | library/assets.ts:415, 2225 | none | none | BUG: every refresh rebuilds all tabs. A draw or mesh job finishing in the background, or leaving Assets and coming back, silently throws away a half-filled vehicle, actor, weapon, traffic or fixtures form |

### Library: vehicle form (Vehicles tab, and "Dynamics" on a catalog item)

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| Errors and warnings box | library/vehicles.ts:112 | none | none | Not tied to fields; not refreshed by slider moves |
| Section tabs: Basic, Finish, Engine & gearing, Engine sound, Sounds, Weapons & overrides | library/vehicles.ts:99, 126 | none | none | No tab roles; "Engine sound" and "Sounds" are easy to confuse; no mark on the section with the error |
| Model version (finished / raw) or a note | library/vehicles.ts:153 | none | vehicle_save | - |
| Chassis: mass, wheelbase, track, wheel radius, length, width, height, CG height, ride height | library/vehicles.ts:192 | PUT /assetsvc/vehicles/:id | vehicle_save | Metric here, mph in Engine |
| Which end is the front | library/vehicles.ts:203 | PUT /assetsvc/vehicles/:id | vehicle_save | Overlaps the item's Orientation; no preview in the build form |
| Driven wheels, weight on the front axle, front and rear tyres | library/vehicles.ts:210 | PUT /assetsvc/vehicles/:id | vehicle_save | - |
| Readouts: grip balance, mass sits, stability factor | library/vehicles.ts:230 | none | none | Not refreshed while the weight slider moves; stability factor has no scale |
| Headlights, tail lights | library/vehicles.ts:242 | PUT /assetsvc/vehicles/:id | vehicle_save | - |
| Handling: profile, blend toward, blend slider | library/vehicles.ts:250 | PUT /assetsvc/vehicles/:id | vehicle_save | - |
| Finish: chrome mirror, roughness, metalness, reflection, clearcoat | library/vehicles.ts:285 | PUT /assetsvc/vehicles/:id | vehicle_save | Notes name code constants (REFLECT, CAR_SHINE, F6); no live preview |
| Engine: power, peak torque, redline, idle, final drive | library/vehicles.ts:333 | PUT /assetsvc/vehicles/:id | vehicle_save | - |
| Geared top speed; Gear top for n mph | library/vehicles.ts:352, 375 | PUT /assetsvc/vehicles/:id | vehicle_save | Both rewrite the final drive |
| Gears: ratio each, remove, "Add a gear" | library/vehicles.ts:396 | PUT /assetsvc/vehicles/:id | vehicle_save | The bin on gear 3 does not remove gear 3: it drops the count by one and re-spaces them all; the note explains, the button says otherwise |
| Brakes: torque, bias; readouts | library/vehicles.ts:432 | PUT /assetsvc/vehicles/:id | vehicle_save | Readouts sit under Brakes but are about speed |
| Engine sound: setup, gain, low-pass, cabin | library/vehicles.ts:450 | PUT /assetsvc/vehicles/:id | vehicle_save | One long flat list of scripts, no search |
| Listen, Stop, revs slider, status | library/vehicles.ts:462, library/enginelisten.ts:130 | none | none | Stops by itself after 20 s, unannounced; keeps sounding when the tab or mode is left (inferred) |
| Weapons: weapon, mount, Remove, "Mount a weapon", position readout | library/vehicles.ts:504 | GET /assetsvc/weapons | vehicle_save | Selects have no label; `yaw_deg` of a mount is in the document but not offered |
| Weapons list unreadable | library/vehicles.ts:85 | GET /assetsvc/weapons | none | Error swallowed: the note says "reading the armoury..." for ever |
| Overrides: a slider per profile number | library/vehicles.ts:542 | PUT /assetsvc/vehicles/:id | vehicle_save | About forty raw key names with no units, search or grouping |
| Turret angles, steering limit, wheels from the rig | none | PUT /assetsvc/vehicles/:id | vehicle_save | MISSING: `turret` and `wheels` are in the document (src/game/vehicle/vehicles.ts:213), no fields |
| Catalog item: "No dynamics saved", template buttons | library/vehicles.ts:604 | POST /assetsvc/catalog | none | Two places to give a car dynamics (item and build), nothing says which one the game uses |
| Catalog item: "Start again from a template" | library/vehicles.ts:622 | none | none | No confirm |

### Library: actor form (Actors tab, and "Behaviour" on a catalog item)

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| Errors and warnings box | library/actors.ts:69 | none | none | As vehicles |
| Moving: walk, run, climb, fly, jump, turn; jump readouts | library/actors.ts:92 | PUT /assetsvc/actors/:id | none | - |
| Body: health, mass, height, armour, ragdolls | library/actors.ts:107 | PUT /assetsvc/actors/:id | none | Note explains a Uint16 |
| Combat: damage, seconds between hits, reach; readouts | library/actors.ts:124 | PUT /assetsvc/actors/:id | none | Readouts do not follow the armour slider |
| Weapons: pick, Remove, "Carry a weapon" | library/actors.ts:137 | GET /assetsvc/weapons | none | Selects have no label |
| Sounds (5 of 16 slots) | library/actors.ts:169 | PUT /assetsvc/actors/:id | none | - |
| Use the asset's own rig | none | PUT /assetsvc/actors/:id | none | MISSING: `rig.from_asset` (src/game/actors/actorspecs.ts:74) |
| Catalog item: "Start from" template select | library/actors.ts:212 | POST /assetsvc/catalog | none | Replaces everything with no confirm |
| MCP for actors | none | GET/PUT/DELETE /assetsvc/actors | none | MISSING: agents cannot list, save or delete actor builds |

### Library: weapon form (Weapons tab, and "Ballistics" on a catalog item)

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| Errors and warnings box | library/weapons.ts:51 | none | none | As vehicles |
| What it is: kind, damage, rate, magazine, reload | library/weapons.ts:69 | PUT /assetsvc/weapons/:id | none | Melee and beam still show every field, though the note says some do not apply |
| The shot: muzzle speed, range, spread, recoil, impulse; readouts | library/weapons.ts:84 | PUT /assetsvc/weapons/:id | none | Impulse note is written for programmers |
| What it does to somebody (readouts) | library/weapons.ts:97 | none | none | - |
| Attaches to | library/weapons.ts:106 | PUT /assetsvc/weapons/:id | none | In the Weapons tab always a free text field: rig roles are not passed (:187) |
| Fire sound, Reload sound: clip, Listen, file, URL | library/weapons.ts:118, library/soundpicker.ts:203 | PUT /assetsvc/catalog/:id/sound/:file | none | File input and URL field have no label; success is silent; "or: a URL, typed below" is a readout used as a label |
| Catalog item: "Start from" template select | library/weapons.ts:152 | POST /assetsvc/catalog | none | No confirm |
| MCP for weapons | none | GET/PUT/DELETE /assetsvc/weapons | none | MISSING: as actors |

### Library: traffic set form (Traffic tab)

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| Model step before the form | library/trafficsets.ts:105 | none | none | A set has no model; the empty text tells people to skip a step that should not be there |
| Errors and warnings box | library/trafficsets.ts:37 | none | none | - |
| Mix: vehicle, weight, Remove, share readout, "Add a vehicle" | library/trafficsets.ts:47 | GET /assetsvc/vehicles | traffic_set_save | Select has no label; a load failure leaves "reading the fleet..." for ever (:32) |
| Obey rate per vehicle | none | PUT /assetsvc/traffic/:id | traffic_set_save | MISSING: `mix[].obeyRate` (src/game/traffic/trafficsets.ts:33) |
| Sliders: stop for a red, speed x the limit | library/trafficsets.ts:86 | PUT /assetsvc/traffic/:id | traffic_set_save | - |

### Library: Fixtures

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| No world open; service off note | library/fixtures.ts:47, 55 | GET fixtures.json, /assetsvc/catalog | doc tools | A failed read of fixtures.json is treated as "no choices" (src/game/world/fixtures.ts:165); saving then overwrites the file |
| 11 classes: race gate, race entry marker, missile launcher, machine gun, missile, stop sign, give way sign, traffic signal, power pole, lamp post, street name sign | library/fixtures.ts:59, src/game/world/fixtures.ts:69 | none | none | Lamp post is offered but nothing is placed ("the bake carries no lamp posts") |
| Variant select per class | library/fixtures.ts:65 | PUT fixtures.json | doc tools | No picture; a chosen asset that is no longer in the list shows a blank select |
| Settings: height, colour, stripe, arch, keep height | library/fixtures.ts:74 | PUT fixtures.json | doc tools | - |
| Save fixtures | library/fixtures.ts:91 | PUT fixtures.json | doc tools | Always enabled; no unsaved mark, no discard or reset; no word on when it takes effect |

### Library: Buildings (pools per building class)

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| Reading / service off | library/buildingclasses.ts:80, 89 | GET /assetsvc/materials, /assetsvc/facades, surfaces.json | building_class_list | BUG: a failed read of surfaces.json comes back as an empty document (src/assets/surfacesdoc.ts:42) and Save re-reads the same way (:286), so a blip during Save erases the road and ground choices |
| Scope: <world> only / shared default | library/buildingclasses.ts:129 | none | building_class_get | Refuses to switch with edits ("save or discard first") |
| Warning: the world also has one pool for every building | library/buildingclasses.ts:149 | none | none | Text only; no link to World or button to clear it |
| Class group per building class (note, OSM tags) | library/buildingclasses.ts:157 | none | building_class_list | - |
| Walls and Roofs pools: strip, swatch, weight, share, remove, empty text | library/buildingclasses.ts:211 | PUT surfaces.json or PUT /assetsvc/facades/:id | building_class_set | Weight field labelled by a tooltip only |
| Add a material select | library/buildingclasses.ts:260 | none | building_class_set | No label or picture; long flat list |
| Reflectiveness, Roughness, Glass panes, "from" badge | library/buildingclasses.ts:167 | as above | building_class_set | Glass can be switched on with no pane mask (the label only mentions it) |
| Use the shared default | library/buildingclasses.ts:183 | PUT surfaces.json | building_class_set (reset) | World scope only: a shared default cannot be put back to the built-in |
| Save / Discard, "n classes changed" | library/buildingclasses.ts:194 | as above | building_class_set | Discard has no confirm; shared save affects every world and is not confirmed |

### Library: Sounds tab, sound slots and sound board

| What | Where (file:line) | API route | MCP tool | Wrong or missing |
|---|---|---|---|---|
| Intro and credits link | library/sounds.ts:29 | GET /sounds/CREDITS.md | none | Names a build script and a person |
| Bank loading | library/sounds.ts:43 | GET /sounds/bank.json | none | BUG: if the bank never loads it polls for ever, and each 400 ms redraw makes a new sound board and calls GET /assetsvc/catalog again |
| Bank slots (16) with Listen and a button per clip | library/sounds.ts:49 | GET /sounds/... | none | Read-only: the game's own bank cannot be changed here; no Stop button |
| Slot row on a vehicle or actor: state, Listen, Edit / Done | library/soundpicker.ts:74 | none | vehicle_save | - |
| Slot editor: own clips (play, Board, remove) | library/soundpicker.ts:114 | PUT the build | vehicle_save | Cannot reorder, although order matters for tire.squeal.loop |
| Slot editor: add a bank clip, another slot's clips, a URL | library/soundpicker.ts:127 | PUT the build | vehicle_save | URL is not checked |
| Slot editor: upload a clip / "needs a model chosen first" | library/soundpicker.ts:145 | PUT /assetsvc/catalog/:id/sound/:file | none | No progress; uploaded clips cannot be listed or deleted |
| Slot editor: Sound board, Make it silent, Back to the bank | library/soundpicker.ts:170 | none | none | The last two drop the clip list with no confirm |
| Sound board dialog and Close | library/soundpicker.ts:183 | none | none | Closing loses the shaping with no confirm; sound keeps playing (inferred) |
| Board: bank clip, URL or entry, file | library/soundboard.ts:297 | GET the clip | none | - |
| Board: waveform, drag start and end | library/soundboard.ts:283 | none | none | No accessible name; mouse only, though the Start and End sliders cover it. The sliders do not follow until the drag ends |
| Board: Play, Loop, Stop, Whole clip, Trim to selection | library/soundboard.ts:321 | none | none | Trim cannot be undone |
| Board: Start, End, Gain, Pitch, Fade in, Fade out, High-pass, Low-pass, Loop crossfade, Normalise | library/soundboard.ts:328 | none | none | A change while playing is not heard until Play again; no reset all |
| Board: Save as, On asset, Save | library/soundboard.ts:355 | PUT /assetsvc/catalog/:id/sound/:file | none | Keeps the first clip's name when another is loaded (:113), so a save can overwrite; "reading the catalog..." stays if the service is off |
| Board: Download .wav | library/soundboard.ts:379 | none | none | - |

## World editor routes and the MCP tools that cover them

**This is the state before the work.** What covers each route now is in
`services/worldeditor/mcproutes.mjs`, which the server and the tests read.

Read from code at commit a940132. Nothing was run.

How to read the table:

- "server.mjs line" is services/worldeditor/server.mjs unless the cell names another file. `assetsvc:N` is services/assetsvc/server.mjs, reached through the proxy at server.mjs:588.
- UI paths are relative to apps/game/src. `WE/` is editor/worldedit/, `LIB/` is editor/library/, `AG/` is editor/agent/. "none (wrapper ...)" means a client function exists but nothing calls it.
- Each Gap cell starts with one status:
  - **Covered**: a tool calls the route and passes everything that matters.
  - **Partial**: a tool calls the route but omits a parameter, or its schema is wrong.
  - **Equivalent**: a tool does the same work in process and never calls the route. A coverage test that only records `apiFetch` calls will not see it.
  - **Missing**: no tool.
  - **Exception**: proposed for an explicit exception list, with the reason.

| Method | Route | server.mjs line | What it does | Called from the UI (file:line, or none) | MCP tool | Destructive or costly? | Gap |
|---|---|---|---|---|---|---|---|
| OPTIONS | /* | 555 | CORS preflight, 204 | browser only | none | no | **Exception**: transport. PATCH is absent from Access-Control-Allow-Methods (line 327) |
| GET | /sites/<path> | 568 | Any file of the bake tree (every method except PUT lands here) | main.ts:1287, main.ts:1343, editor/main.ts:289, WE/main.ts:177 and many loaders | none | no | **Equivalent**: read_document reads the 12 authored documents from disk. Manifests, index.json, osm.geojson and rasters have no generic reader; site_roads, address_search and site_project read some of them. Propose an exception for the binary files |
| PUT | /sites/<slug>/<doc>.json | 564 | Saves one of the 12 AUTHORED documents (store.mjs:47), checked only as JSON | editor/store/schema.ts:248, zonestore.ts:41, coursestore.ts:27, stuntstore.ts:33, world/sitetuning.ts:127, game/world/points.ts:68, game/world/fixtures.ts:179, assets/surfacesdoc.ts:56, game/session/presetstore.ts:31 | none | overwrites, no undo | **Equivalent**: write_document, point_add, traffic_zone_add, course_save and building_class_set call store.putAuthored directly. They skip apiFetch, so open pages are not told the document changed (server.mjs:545). No dedicated tools for stunts, fixtures, placements, structures, adjustments, tuning, presets, or for deleting one zone, course or point |
| GET | /assets/catalog.json | 575 | The placement catalog (any method) | assets/catalogmerge.ts:64, :156 | none | no | **Equivalent**: catalog_list returns the same document from /api/catalog |
| GET | /assets/*, /surfaces/* | 583 | Kit models and textures, volume copy first | game loaders; world/props.ts:1704 | none | no | **Exception**: static binary files |
| GET | /* | 596 | The built app | the pages themselves | none | no | **Exception**: static app |
| ANY | /assetsvc/* | 588 | Reverse proxy to the asset service, every method, 64 MiB body limit | assets/assetsvc.ts:177 | see the assetsvc rows | depends | **Exception** as a wildcard: test the assetsvc rows instead. The proxy forwards every method and path unchecked |
| GET | /api/health | 612 | Build sha, program API hash, start time (any method) | none (kubelet probe) | editor_version | no | **Covered** |
| GET | /api/uploads/limits | 622 | Largest upload chunk | WE/splats.ts:69 | none | no | **Missing**: belongs with a capture upload tool |
| GET | /api/models | 626 | Which inference endpoints are configured; `?live=1` probes them | none (wrapper WE/api.ts:809) | model_list | no | **Partial**: omits `live`. The description is wrong: it says "every model file on the volume", the route lists inference endpoints |
| GET | /api/ready | 629 | Overpass, Kubernetes, runner, assetsvc readiness (any method) | WE/settingspanel.ts:186 | editor_ready | no | **Covered** |
| GET | /api/config | 647 | Effective configuration (any method) | WE/settingspanel.ts:186, WE/main.ts:1454 | editor_config | no | **Covered** |
| GET | /api/rooms | 672 (rooms.mjs handle) | Rooms and player counts | none | none | no | **Exception**: game relay, in memory. A read-only list would be cheap |
| GET | /api/rooms/<room>/events | 672 (rooms.mjs handle) | Server-sent event stream of a room | none | none | no | **Exception**: endless stream |
| POST | /api/rooms/<room>/pose | 672 (rooms.mjs handle) | A player's position | none | none | no | **Exception**: live game traffic |
| POST | /api/rooms/<room>/claim | 672 (rooms.mjs handle) | First claim of a find wins | none | none | no | **Exception**: live game traffic |
| GET | /api/osm/roads | 675 | Drivable roads in a box, capped span; `refresh` | none (wrapper WE/api.ts:549) | none | network, cached | **Missing**: useful for choosing a world's primary road before a bake. world_preview gives the roads for one circle |
| GET | /api/osm/layers | 694 | Map layer list, layers at a zoom, tile cache stats | none | none | no | **Exception**: map drawing. /api/config carries the same list |
| GET | /api/osm/plan | 706 | Which tiles cover a viewport | WE/main.ts:505 | none | no | **Exception**: map drawing |
| GET | /api/osm/tile/<layer>/<z>/<x>/<y> | 733 | One vector tile; `zoom`, `refresh` | WE/main.ts:547 | none | network, cached | **Exception**: map drawing |
| GET | /api/osm/borders | 740 | Country outlines; `refresh` | WE/main.ts:488, WE/osmdata.ts:120 | none | no | **Exception**: map drawing |
| GET | /api/osm/cities | 744 | World cities; `refresh` | WE/main.ts:488 | none | no | **Exception**: map drawing |
| POST | /api/osm/cache/purge-empty | 755 | Deletes cached empty OSM answers | none (wrapper WE/api.ts:566) | none | deletes cache entries only | **Missing**: the only cure for a map area cached as empty |
| GET | /api/osm/status | 761 | Probes every Overpass upstream in order | WE/main.ts:1381 | none | no | **Missing**: editor_ready gives part of it (all fallbacks only when ours is down) |
| GET | /api/osm/coverage | 777 | Regions per instance and routing per world; `geometry` | WE/osmdata.ts:120, :167 | osm_coverage | no | **Covered** (always geometry=0, on purpose) |
| GET | /api/osm/upstreams | 832 | Health and data age of each instance | WE/osmdata.ts:143 | none | no | **Missing**: no tool says how stale an instance is |
| GET | /api/osm/geofabrik | 865 | Region catalogue | WE/osmdata.ts:147 | osm_regions | no | **Covered** (filter is applied by the tool; at most 200 rows, `count` gives the total) |
| GET | /api/osm/geofabrik/region | 869 | One region: outline, download size, which instances hold it | WE/osmdata.ts:489 | none | no | **Missing**: osm_import has no way to show the download size first |
| POST | /api/osm/imports | 884 | Starts a run that adds a region to an instance | WE/osmdata.ts:526 | osm_import | costly: gigabytes, minutes to hours | **Covered**. The route has no dry run |
| POST | /api/osm/builds | 904 | Builds a drawn area into an instance; `dryRun` returns the source extracts | WE/osmdata.ts:360 (dry run), :375 | none | costly: gigabytes, long run | **Missing**: osm_build {upstream, polygon, name, dryRun} |
| GET | /api/osm/search | 948 | Global place search; `refresh` | WE/main.ts:812 | place_search | no | **Partial**: omits `refresh` |
| GET | /api/places | 955 | Saved places | none (wrapper WE/api.ts:569) | place_list | no | **Covered** |
| POST | /api/places | 956 | Saves a place | none (wrapper WE/api.ts:570) | place_add | overwrites when `id` exists | **Covered**. `id` goes into a file name with no check (see Notes) |
| GET | /api/places/<id> | 965 | One place | none | none | no | **Missing**: minor, place_list has the whole record |
| PUT | /api/places/<id> | 969 | Merges changes into a place | none (wrapper WE/api.ts:571) | none | overwrites | **Missing**: place_update {id, patch} |
| DELETE | /api/places/<id> | 974 | Removes a place | none (wrapper WE/api.ts:572) | place_delete | destructive | **Covered**. No confirm |
| GET | /api/worlds/export | 992 | World definitions and levels as a bundle; `slug`, `levels` | WE/transfer.ts:123, :126 | world_export | no | **Covered** |
| POST | /api/worlds/import | 1015 | Installs a bundle; `replace` | WE/transfer.ts:102, :112 | world_import | overwrites with replace | **Covered**. Worlds from a bundle are not run through worlds.validate |
| GET | /api/sites/<slug>/archive | 1071 | Baked world as a zip; `web`, `describe` | WE/transfer.ts:160 | site_export | large download | **Covered** (describe only; the zip itself cannot fit in a tool result) |
| POST | /api/sites/import | 1108 | Installs a bake from zip bytes or `{url}`; `replace` | WE/transfer.ts:180 | site_import | overwrites with replace | **Covered** for a url. Raw bytes are upload only |
| GET | /api/captures | 1151 | Every capture | WE/splats.ts:68 | none | no | **Missing**: capture_list. capture_get and splat_start need an id that no tool can list |
| POST | /api/captures | 1152 | Creates a capture {id, world, note, rig} | WE/splats.ts:100 | none | no | **Missing**: capture_create |
| GET | /api/captures/<id> | 1157 | A capture and its manifest | WE/splats.ts:90 | capture_get | no | **Covered** |
| PATCH | /api/captures/<id> | 1161 | Changes world, note or rig | WE/splats.ts:250 | capture_update | overwrites | **Covered**. The schema does not say only world, note and rig are read |
| POST | /api/captures/<id>/chapters | 1168 | Begins or resumes a chapter upload | WE/splats.ts:123 | none | no | **Missing**: needs an upload by url, or an exception for the browser's chunk protocol |
| DELETE | /api/captures/<id>/chapters | 1171 | Deletes one chapter's video; `camera`, `name` | none | none | destructive: footage | **Missing**: capture_chapter_delete, with confirm |
| GET | /api/uploads/<id> | 1174 | How far an upload got | none (wrapper WE/api.ts:768) | none | no | **Exception**: browser chunk protocol |
| PUT | /api/uploads/<id> | 1178 | Appends raw bytes at an offset | WE/splats.ts:130 | none | disk use | **Exception**: raw bytes; an import by url would replace it for an agent |
| POST | /api/uploads/<id>/done | 1189 | Finishes a chapter | WE/splats.ts:144 | none | no | **Exception**: browser chunk protocol |
| GET | /api/blender/status | 1219 | Live Blender and its process | AG/blenderpanel.ts:52 | blender_status | no | **Covered** |
| POST | /api/blender/bridge/start | 1220 | Starts Blender | none | blender_bridge | memory | **Covered** |
| POST | /api/blender/bridge/stop | 1221 | Stops Blender | none | blender_bridge | destructive: unsaved scene lost | **Covered**. Any action other than "stop" starts it |
| GET | /api/blender/outputs | 1222 | Lists renders and exports | AG/blenderpanel.ts:53 | blender_outputs | no | **Covered** |
| GET | /api/blender/outputs/<name> | 1225 | One output file | AG/blenderpanel.ts:144, :173 | none | no | **Missing**: blender_view, returning an image like asset_view. blender_render says you can look at the PNG with blender_outputs, which only lists it |
| POST | /api/blender/load | 1236 | Opens a glb, replacing the scene | AG/blenderpanel.ts:223 | blender_load | replaces the live scene | **Covered** |
| POST | /api/blender/render | 1237 | Renders the scene to a PNG | AG/blenderpanel.ts:262 | blender_render | no | **Covered** |
| POST | /api/blender/export | 1238 | Writes the scene out | AG/blenderpanel.ts:283 | blender_export | no | **Covered** |
| POST | /api/blender/exec | 1239 | Runs arbitrary Python in Blender | none | blender_exec | destructive: arbitrary code | **Covered**. It can reach files the process can read (see Notes) |
| POST | /api/blender/rig/vehicle | 1240 | Rigs a car | none (wrapper WE/api.ts:542) | blender_rig_vehicle | minutes | **Covered** |
| POST | /api/blender/rig/character | 1241 | Rigs a character | none (wrapper WE/api.ts:542) | blender_rig_character | minutes | **Covered** |
| GET | /api/levels | 1246 | Levels plus the facts, actions and modes | WE/stage.ts:66, WE/main.ts:203, main.ts:1930 | level_list | no | **Covered** |
| POST | /api/levels | 1247 | Creates a level; requires a baked world | WE/stage.ts:538 | level_save (after a 404 from PUT) | no | **Covered** |
| POST | /api/levels/validate | 1260 | Validates without saving | WE/stage.ts:99 | level_validate | no | **Covered**. The description promises the vocabulary, but this route does not return it; validate_level does |
| GET | /api/levels/<id> | 1265 | One level | WE/main.ts:290, game/world/level.ts:82 | level_get | no | **Covered** |
| PUT | /api/levels/<id> | 1269 | Merges into a level | WE/stage.ts:538 | level_save | overwrites | **Covered**. The tool says "replace"; the route merges, so a removed top-level field stays |
| DELETE | /api/levels/<id> | 1277 | Deletes a level | none (wrapper WE/api.ts:699) | level_delete | destructive | **Covered**. No confirm |
| GET | /api/agent | 1296 | Platform base and user, whether a token is set | AG/agentpanel.ts:65 | none | no | **Missing**: read-only, never returns the token |
| PUT | /api/agent/credential | 1298 | Stores the platform access token | AG/agentpanel.ts:163 | none | overwrites a secret | **Exception**: stored secret, write only |
| DELETE | /api/agent/credential | 1299 | Forgets the platform token | none (wrapper WE/api.ts:746) | none | destructive: secret | **Exception**: stored secret |
| GET | /api/agent/mcp/config | 1307 | MCP url, auth state, attached windows; the token only to a caller who already has it | AG/mcppanel.ts | editor_windows (returns only `.bridge`) | no | **Covered** in part on purpose: the tool must keep dropping `auth` |
| POST, DELETE | /api/agent/mcp/session | new | Signs a browser in with the token, or out | AG/mcppanel.ts | none | no | **Exception**: a browser cookie means nothing to an agent |
| POST | /api/agent/mcp/claim | 1312 | Moves the MCP connection to a window | none (the page sends a socket message, agent/bridge.ts:340) | editor_claim | takes it from another window | **Covered** |
| POST | /api/agent/mcp/config | 1316 | Replaces or mints the MCP token and **returns it** | AG/mcppanel.ts:257 | none | cuts off every current client | **Exception**: stored secret, and a tool could lock its own caller out |
| GET | /api/agent/mcp | 1334 | The mcpServers entry for an agent session | AG/agentpanel.ts:69, :252 | none | no | **Exception**: describes the MCP transport |
| POST | /api/agent/mcp | 1346 | The MCP endpoint | none | none | depends on the tool | **Exception**: the MCP transport itself. The only HTTP route with an authentication check |
| GET | /api/agent/agents | 1363 | Agent deployments on the platform; `workspace` | AG/agentpanel.ts:67, :222 | none | no | **Missing**: agent_list, read-only |
| GET (upgrade) | /api/agent/tunnel | 1649 (agentws.mjs:41) | WebSocket relay to an agent, using the stored platform token | agent/session.ts:122 | none | acts with a stored secret | **Exception**: raw socket. No authentication check |
| GET (upgrade) | /api/agent/bridge | 1650 (mcpbridge.mjs:123) | WebSocket on which a page offers its tools | agent/bridge.ts:217 | none | no | **Exception**: the MCP transport's page side. Checked with the MCP token |
| GET | /api/git | 1386 | Repository status and credential info without the token | WE/gitpanel.ts:40 | none | no | **Missing**: git_status |
| GET | /api/git/scan | 1387 | What a commit would hold, by type and size | WE/gitpanel.ts:41 | none | no | **Missing**: git_scan |
| POST | /api/git/init | 1388 | Makes the volume a repository; remote, branch, bakes, name, email | WE/gitpanel.ts:132 | none | rewrites .gitignore, .gitattributes and the remote | **Missing**: git_init |
| POST | /api/git/commit | 1389 | `git add -A` and commit | WE/gitpanel.ts:201 | none | may commit secrets (see Notes) | **Missing**: git_commit. Fix the ignore list first |
| POST | /api/git/push | 1393 | Pushes; `branch` | WE/gitpanel.ts:213 | none | publishes outside | **Missing**: git_push, with confirm. Fix the ignore list first |
| POST | /api/git/pull | 1394 | Pulls into the live volume | WE/gitpanel.ts:222 | none | changes live files | **Missing**: git_pull, with confirm |
| PUT | /api/git/credential | 1396 | Stores a token or an SSH key | WE/gitpanel.ts:167 | none | overwrites a secret | **Exception**: stored secret, write only |
| DELETE | /api/git/credential | 1397 | Forgets the git credential | WE/gitpanel.ts:180 | none | destructive: secret | **Exception**: stored secret |
| GET | /api/programs | 1416 | Programs and folders | WE/main.ts:216, WE/stage.ts:81 | program_list | no | **Covered** |
| GET | /api/programs/<path> | 1428 | Source; `js=1` builds, `check=1` typechecks | WE/main.ts:217, main.ts:2549 | program_read, program_check, program_build | no | **Covered**. program_build returns the byte count and errors, not the JavaScript |
| PUT | /api/programs/<path> | 1445 | Writes `source`, or renames with `move` | WE/main.ts:218, :220 | program_write, program_move | overwrites | **Covered** |
| POST | /api/programs/<path> | 1459 | Makes a folder | WE/main.ts:257 | program_mkdir | no | **Covered** |
| DELETE | /api/programs/<path> | 1466 | Deletes a file, or a folder with `dir=1` | WE/main.ts:219, :258 | program_delete | destructive, recursive with dir | **Covered**. `recursive` guards folders; no confirm for a file |
| GET | /api/training/plan | 1487 | Which training runner this cluster has | WE/splats.ts:70 | splat_plan | no | **Covered** |
| GET | /api/settings | 1502 | Every setting, value and source; secrets masked | WE/settingspanel.ts:46 | none | no | **Missing**: settings_get. Secret kinds return an empty value and `set` |
| PUT | /api/settings | 1503 | Saves a patch; null clears a key | WE/settingspanel.ts:47 | none | redirects services; images later Jobs run | **Missing**: settings_set, refusing `logos.key` (the one secret kind) |
| POST | /api/training/runs | 1510 | Starts a training run; many options, `via`, `dryRun` | WE/splats.ts:204 | splat_start | costly: GPU hours | **Partial**: everything in `options` is ignored, because training.mjs:74 reads world, workers, nodes, gpusPerNode, config, image and the rest from the top level. `via` and `dryRun` are missing too |
| GET | /api/training/runs | 1515 | Training runs | WE/splats.ts:71 | splat_runs | no | **Covered** |
| GET | /api/training/runs/<name> | 1518 | One training run | none | splat_run | no | **Covered** |
| DELETE | /api/training/runs/<name> | 1521 | Deletes a run and its Jobs | WE/splats.ts:347 | splat_delete | destructive | **Covered**. No confirm |
| GET | /api/training/gpus | 1525 | Free GPUs | WE/splats.ts:183 | splat_gpus | no | **Covered** |
| POST | /api/training/preview | 1529 | The manifest a run would create; `as` | WE/splats.ts:159 | splat_manifest | no | **Partial**: same `options` fault as splat_start; `as` is missing; `capture` is required by the route but optional in the schema |
| GET | /api/worlds | 1537 | Worlds with bake state and shard plan | WE/main.ts:274, :287, :1406 | world_list | no | **Covered** |
| POST | /api/worlds | 1546 | Creates a world | WE/define.ts:704 | world_create | no | **Covered**. `primary` (`spine` is still taken), and every other field, routes included |
| POST | /api/worlds/preview | 1554 | Roads and size inside a boundary | WE/define.ts:186 | world_preview | network, cached | **Covered**. Points are latitude first and a swapped one is refused |
| GET | /api/worlds/<slug> | 1576 | One world | none (wrapper WE/api.ts:580) | world_get | no | **Covered** |
| PUT | /api/worlds/<slug> | 1580 | Merges into a world, creating it if new | WE/define.ts:697, agent/projection.ts:68 | world_save | overwrites | **Covered**. The tool says "replace"; the route merges |
| DELETE | /api/worlds/<slug> | 1588 | Deletes the definition **and the whole bake** | WE/define.ts:632 | world_delete | destructive: hours of baking and all authored documents | **Covered**. No confirm, no dry run |
| GET | /api/runs | 1598 | Runs, newest first; `limit` (50) | WE/runs.ts:188, WE/osmdata.ts:161 | run_list | no | **Partial**: omits `limit` |
| POST | /api/runs/bake | 1599 | Starts a bake; sharded, refreshOsm, skip, halfWidth, maxShards, maxSide | WE/runs.ts:264 | run_bake | costly: hours; `all` bakes every world | **Partial**: omits maxShards and maxSide (the UI sends both), skip and halfWidth |
| POST | /api/runs/refresh | 1605 | Adds measured layers to a bake | WE/runs.ts:293 | run_refresh | a run | **Covered** |
| POST | /api/runs/publish | 1609 | Publishes to the bucket; dryRun, prefix | WE/runs.ts:329, :344 (dry run) | run_publish | publishes outside; `all` allowed | **Partial**: omits `dryRun` (the UI has it) and `prefix` |
| GET | /api/runs/<id> | 1613 | One run | WE/runs.ts:80 | run_get | no | **Covered** |
| GET | /api/runs/<id>/log | 1617 | Log from an offset | WE/runs.ts:80, :105 | run_log | no | **Partial**: omits `offset`, so a long log can only be read from the start |
| POST | /api/runs/<id>/cancel | 1620 | Cancels a run and deletes its Jobs | WE/runs.ts:99 | run_cancel | destructive: loses hours of work | **Covered**. No confirm |
| DELETE | /api/runs | 1623 | Clears every finished run and its log | WE/runs.ts:483 | none | destructive: history | **Missing**: run_clear, with confirm |
| DELETE | /api/runs/<id> | 1626 | Deletes one finished run and its log | WE/runs.ts:461 | none | destructive: history | **Missing**: run_delete |
| GET | /api/catalog | 1631 | The placement catalog | WE/main.ts:656 | catalog_list | no | **Covered** (program_refs reads it too) |
| POST | /api/catalog | 1632 | Merges entries: one, an array, or {assets} | WE/main.ts:657 | catalog_add | overwrites matching ids | **Covered** |
| DELETE | /api/catalog/<id> | 1637 | Takes an entry out of the catalog | WE/main.ts:658 | catalog_delete | destructive, model kept | **Covered**. No confirm; the id is not URL-encoded |
| GET | /api/deploy/status | 1749 | Token presence, baked worlds, defaults | WE/deploy.ts:84, :147 | deploy_status | no | **Covered** |
| POST | /api/deploy/token | 1762 | Holds a Cloudflare token in memory after checking it | WE/deploy.ts:297 | none | overwrites a secret | **Exception**: stored secret, write only |
| DELETE | /api/deploy/token | 1774 | Forgets the token | WE/deploy.ts:285 | none | destructive: secret | **Exception**: stored secret |
| GET | /api/deploy/cloudflare | 1776 | Accounts, zones, buckets; `account` | WE/deploy.ts:112 | deploy_cloudflare | no | **Covered** |
| POST | /api/deploy/bucket | 1784 | Creates an R2 bucket | none (wrapper WE/api.ts:679) | none | creates an outside resource | **Missing**: minor, deploy_start creates the bucket by default |
| POST | /api/deploy/plan | 1790 | What a deploy would upload | WE/deploy.ts:129 | deploy_plan | no | **Covered** |
| GET | /api/deploy/history | 1796 | Past deploys | WE/deploy.ts:85 | deploy_history | no | **Covered** |
| DELETE | /api/deploy/history/<id> | 1799 | Deletes a deployment's objects from R2 | WE/deploy.ts:220 | deploy_delete | destructive, irreversible, public site | **Covered**. No confirm, no dry run |
| GET | /api/deploy/revisions | 1818 | The deploy ledger in a bucket; `account`, `bucket` | WE/deploy.ts:356 | none | no | **Missing**: deploy_revisions. It also shows deploys made from other editors |
| POST | /api/deploy/start | 1822 | Deploys to Cloudflare; `dryRun`, `prune`, `replacePrefix` | WE/deploy.ts:163 | deploy_start | costly; prune and replacePrefix delete objects | **Covered**. Has dryRun, which is off by default |
| GET | /assetsvc/health | assetsvc:264 | Asset service liveness | LIB/assets.ts:400 | none | no | **Missing**: minor, editor_ready only gives the configured url |
| GET | /assetsvc/settings | assetsvc:278 | Model choice and endpoints | WE/settingspanel.ts:55 | none | no | **Missing**: asset_settings_get |
| PUT | /assetsvc/settings | assetsvc:279 | Saves them and rebuilds the model registry | WE/settingspanel.ts:55 | none | redirects generation | **Missing**: asset_settings_set |
| GET | /assetsvc/models | assetsvc:287 | Models and which answer | LIB/assets.ts:1215 | asset_services | no | **Covered** |
| GET | /assetsvc/specs | assetsvc:301 | The roster of prepared asset recipes; `refresh` | none (wrapper WE/api.ts:812) | none | no | **Missing**: spec_list |
| GET | /assetsvc/specs/<id> | assetsvc:307 | One recipe; `view` | none (wrapper WE/api.ts:814) | none | no | **Missing**: spec_get |
| POST | /assetsvc/specs/<id>/candidates | assetsvc:312 | Draws 1 to 8 candidates | none (wrapper WE/api.ts:817) | none | costly: GPU | **Missing**: spec_draw |
| GET | /assetsvc/jobs | assetsvc:372 | Every generation job | none (wrappers WE/api.ts:818, assets/assetsvc.ts:274) | none | no | **Missing**: asset_jobs. A lost job id cannot be found again |
| GET | /assetsvc/jobs/<id> | assetsvc:373 | One job | assets/assetsvc.ts:343 | asset_job | no | **Covered** |
| GET | /assetsvc/catalog | assetsvc:379 | Every asset | LIB/assets.ts:403, LIB/buildscreen.ts:199 | asset_list | no | **Covered** |
| POST | /assetsvc/catalog | assetsvc:380 | Creates an asset or merges into it | LIB/assets.ts:1190, :1271, :1799, :1973 | asset_describe | overwrites fields | **Partial**: the schema omits fields the UI saves or the record holds: rig, orient, use, world, vehicle, actor, weapon |
| GET | /assetsvc/catalog/<id> | assetsvc:388 | One asset | game/vehicle/carmodel.ts:93, main.ts:1987 | asset_get, asset_view | no | **Covered** |
| DELETE | /assetsvc/catalog/<id> | assetsvc:390 | Deletes an asset | LIB/assets.ts:2140 | none | destructive | **Missing**: asset_delete, with confirm |
| POST | /assetsvc/catalog/<id>/fork | assetsvc:401 | Copies an asset; `to`, `world` | LIB/assets.ts:2030 | asset_fork | no | **Partial**: omits `world`, so a world's own copy cannot be made |
| POST | /assetsvc/catalog/<id>/image | assetsvc:409 | Draws a view | LIB/assets.ts:2171 | asset_draw | costly: GPU | **Partial**: omits prompt, negative (the UI sends both) and sources |
| POST | /assetsvc/catalog/<id>/mesh | assetsvc:417 | Reconstructs a mesh | LIB/assets.ts:2207 | asset_mesh | costly: GPU minutes, replaces mesh.glb | **Partial**: omits `views` |
| POST | /assetsvc/catalog/<id>/choose | assetsvc:347 | Picks the view to mesh | LIB/assets.ts:2176 | asset_choose | no | **Covered** |
| DELETE | /assetsvc/catalog/<id>/views/<view> | assetsvc:362 | Deletes one drawing | LIB/assets.ts:2198 | none | destructive | **Missing**: asset_view_delete |
| PUT | /assetsvc/catalog/<id>/model/<name> | assetsvc:432 | Uploads a model file | LIB/assets.ts:1191, :2003 | none | replaces mesh.glb | **Missing**: asset_import {id, url}; raw bytes need a new server-side fetch |
| PUT | /assetsvc/catalog/<id>/sound/<name> | assetsvc:459 | Uploads a sound | LIB/soundboard.ts:371, LIB/soundpicker.ts:154, :221 | none | overwrites | **Missing**: asset_sound_import {id, url}; same need |
| GET | /assetsvc/catalog/<id>/file/<path> | assetsvc:473 | One file: view, mesh or sound | LIB/assets.ts:643, :811, :912, LIB/soundpicker.ts:27 | asset_view | no | **Partial**: views only. Propose an exception for meshes and sounds |
| GET | /assetsvc/vehicles | assetsvc:510 | Vehicle builds | LIB/buildscreen.ts:198, game/traffic/trafficlayer.ts:427, main.ts:1982 | vehicle_list, vehicle_get, traffic_set_save | no | **Covered** |
| PUT | /assetsvc/vehicles/<id> | assetsvc:516 | Creates or merges a vehicle | LIB/buildscreen.ts:455 | vehicle_save | overwrites | **Covered** |
| DELETE | /assetsvc/vehicles/<id> | assetsvc:533 | Deletes a vehicle | LIB/buildscreen.ts:379 | vehicle_delete | destructive | **Covered**. No confirm |
| GET | /assetsvc/actors | assetsvc:510 | Actor builds | LIB/buildscreen.ts:198, WE/main.ts:204 | program_refs (reads it, returns only those a world uses) | no | **Partial**: no actor_list or actor_get |
| PUT | /assetsvc/actors/<id> | assetsvc:516 | Creates or merges an actor | LIB/buildscreen.ts:455 | none | overwrites | **Missing**: actor_save |
| DELETE | /assetsvc/actors/<id> | assetsvc:533 | Deletes an actor | LIB/buildscreen.ts:379 | none | destructive | **Missing**: actor_delete |
| GET | /assetsvc/weapons | assetsvc:510 | Weapon builds | LIB/actors.ts:62, LIB/vehicles.ts:83, main.ts:1994 | program_refs (as above) | no | **Partial**: no weapon_list or weapon_get |
| PUT | /assetsvc/weapons/<id> | assetsvc:516 | Creates or merges a weapon | LIB/buildscreen.ts:455 | none | overwrites | **Missing**: weapon_save |
| DELETE | /assetsvc/weapons/<id> | assetsvc:533 | Deletes a weapon | LIB/buildscreen.ts:379 | none | destructive | **Missing**: weapon_delete |
| GET | /assetsvc/presets | assetsvc:510 | Build presets | LIB/buildscreen.ts:200 | none | no | **Missing**: preset_list |
| PUT | /assetsvc/presets/<id> | assetsvc:516 | Creates or merges a preset | LIB/buildscreen.ts:417 | none | overwrites | **Missing**: preset_save |
| DELETE | /assetsvc/presets/<id> | assetsvc:533 | Deletes a preset | LIB/buildscreen.ts:351 | none | destructive | **Missing**: preset_delete |
| GET | /assetsvc/traffic | assetsvc:510 | Traffic sets | LIB/buildscreen.ts:198, WE/stage.ts:82, game/traffic/trafficlayer.ts:415 | traffic_set_list, traffic_set_get | no | **Covered** |
| PUT | /assetsvc/traffic/<id> | assetsvc:516 | Creates or merges a traffic set | LIB/buildscreen.ts:455 | traffic_set_save | overwrites | **Covered** |
| DELETE | /assetsvc/traffic/<id> | assetsvc:533 | Deletes a traffic set | LIB/buildscreen.ts:379 | traffic_set_delete | destructive | **Covered**. No confirm |
| GET | /assetsvc/facades | assetsvc:510 | Shared building class defaults | LIB/buildingclasses.ts:84, :280 | building_class_list, building_class_get | no | **Covered** |
| PUT | /assetsvc/facades/<id> | assetsvc:516 | Changes a shared building class | LIB/buildingclasses.ts:278 | building_class_set (no slug) | overwrites, affects every world | **Covered** |
| DELETE | /assetsvc/facades/<id> | assetsvc:533 | Resets a shared building class | none | building_class_set (reset, no slug) | destructive | **Covered**. `reset` is explicit |
| GET | /assetsvc/materials | assetsvc:544 | Every material | LIB/assets.ts:1303, LIB/buildingclasses.ts:83, world/props.ts:1678 | material_list, building_class_set | no | **Covered** |
| PUT | /assetsvc/materials/<id> | assetsvc:615 | Creates or merges the record: name, category, metres_per_tile | LIB/assets.ts:1585, :1627, :1678 | none | overwrites, live | **Missing**: material_update. metres_per_tile cannot be corrected through any tool |
| DELETE | /assetsvc/materials/<id> | assetsvc:633 | Removes the record, keeps the files | none (wrapper assets/assetsvc.ts:313) | none | destructive, recoverable | **Missing**: material_delete |
| PUT | /assetsvc/materials/<id>/file/<name> | assetsvc:560 | Uploads one map | LIB/assets.ts:1673 | none | overwrites a live map | **Missing**: material_import by url; raw bytes need a new server-side fetch |
| POST | /assetsvc/materials/<id>/generate | assetsvc:585 | Generates a draft | LIB/assets.ts:1587 | material_generate | costly: GPU | **Partial**: omits metres_per_tile (the UI sends it; the default is 2) and size |
| GET | /assetsvc/materials/<id>/draft | assetsvc:599 | The pending draft | none (wrapper assets/assetsvc.ts:325) | material_draft | no | **Covered** |
| DELETE | /assetsvc/materials/<id>/draft | assetsvc:602 | Discards the draft | LIB/assets.ts:1619 | material_discard | destructive: draft only | **Covered** |
| POST | /assetsvc/materials/<id>/save | assetsvc:606 | Makes the draft live | LIB/assets.ts:1607 | material_save | replaces live maps, keeps previous | **Covered** |
| GET | /assetsvc/materials/<id>/files | assetsvc:645 | File names of a material | world/props.ts:1684 | none | no | **Missing**: minor |
| GET | /assetsvc/materials/<id>/file/<name> | assetsvc:653 | One texture file | LIB/assets.ts:1384, :1429, world/scene.ts:1413 | none | no | **Missing**: material_view. An agent cannot look at a draft before material_save |
| POST | /assetsvc/sync/push | assetsvc:666 | Pushes the catalog to the bucket | LIB/assets.ts:2230 | asset_sync | writes outside | **Covered**. No confirm, no dry run |
| POST | /assetsvc/sync/pull | assetsvc:667 | Pulls the catalog from the bucket | LIB/assets.ts:2230 | asset_sync | may overwrite local files | **Covered**. No confirm, no dry run |

Left out because no UI code and no tool uses them: GET /assetsvc/ready (assetsvc:265), and PUT and POST /assetsvc/catalog/<id> (assetsvc:389), which do the same as POST /assetsvc/catalog.

### Tools without a route

- list_documents, read_document: read the volume directly (mcp.mjs:172, :176).
- write_document: calls store.putProgram, putLevel, putWorld or putAuthored (mcp.mjs:182).
- validate_level: calls levels.mjs in process and also returns the vocabulary.
- point_add, traffic_zone_add, course_save, and building_class_set with a slug: read and write a site document through siteDocAccess (mcp.mjs:233).
- site_roads, site_road_polygon, site_road_gate, site_project, address_search: read the bake's manifest or osm.geojson from disk.
- program_api, level_vocab, vehicle_template: answer from files shipped with the service.
- program_refs: a mix of site documents and GETs of catalog, levels, vehicles, actors and weapons.
- shell_exec, shell_list, code_check, code_outline, code_hover, code_definition, editor_state: run in the owning editor page over /api/agent/bridge. They exist only while a page is attached.

### Destructive tools without confirm or dry run

No tool has a `confirm` parameter. Only deploy_start has `dryRun`.

- Worst: world_delete (definition, bake and authored documents), deploy_delete (public objects in R2, irreversible), blender_exec (arbitrary Python).
- Deletes: level_delete, place_delete, catalog_delete, splat_delete, vehicle_delete, traffic_set_delete, material_discard, program_delete (`recursive` guards folders only), building_class_set with `reset`.
- Stops work: run_cancel, blender_bridge with stop.
- Overwrites with no undo: write_document, world_save, level_save, program_write, vehicle_save, traffic_set_save, course_save and point_add (by id), asset_mesh, blender_load; world_import and site_import only with `replace`.
- Costly or outward: run_bake, run_publish (the route has dryRun, the tool does not), splat_start (same), osm_import, asset_sync, asset_draw, asset_mesh, material_generate.

### Notes on permission and secrets

1. There is no per-route permission check. The HTTP dispatcher (server.mjs:550) and `api()` authenticate nothing. The MCP token is checked in two places: POST /api/agent/mcp (line 1347) and the /api/agent/bridge upgrade. It is off when PIEDMONT_EDITOR_MCP_AUTH says so, or by default when PIEDMONT_EDITOR_HOST is a localhost address. Everything else relies on what fronts the service.
2. So no tool bypasses a permission check, because the routes have none. A tool call is checked once, then `apiFetch` calls 127.0.0.1 with no credentials. If permissions are added to the routes later, every tool will need to carry the caller's identity.
3. Tools that bypass the route's validation:
   - write_document on a world skips worlds.validate.
   - write_document on a new level skips the "world is baked" check that POST /api/levels makes.
   - tools that write site documents skip the change broadcast to open pages.
4. *(Fixed.)* GET and POST /api/agent/mcp/config gave the MCP token to anybody, and CORS defaulted to `*`. Both now need the token itself (or a browser signed in with it), and no other origin is let in by default. Every other credential route reports only whether a secret is set.
5. blender_exec and POST /api/blender/exec run Python as a child of this service, on the same volume as the credential files. The add-on is described as refusing some operators. Whether it blocks file reads was not checked.
6. git commit runs `git add -A`. The ignore list (gitrepo.mjs:47) names .git-credentials and .logo-dev-key but not .git-ssh-key, .platform-credential or agent/mcp-token.json. As read, a commit would include those three when present, and a push would publish them. The same ignore file leaves out zones, courses, stunts, fixtures, surfaces and points, so those documents are not saved to git.
7. write_document on a `.ts` program looks broken: mcp.mjs:188 strips the extension and the folders, then store.putProgram refuses a path with no extension. A program with another extension in a folder would be written at the top level instead. program_write is not affected.
8. POST /api/places uses `body.id` in a file name with no check (server.mjs:959, store.putPlace), so an id with `../` can write a .json file outside places/. place_add passes it through.
9. The tool schemas are not enforced on the server: mcp.mjs:287 runs the tool with whatever arguments arrive. Tools that forward the whole argument object accept undeclared fields; the others drop them.
