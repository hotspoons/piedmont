# The editor as an MCP server

An outside agent — Claude Code, or anything that speaks MCP — drives this editor through one URL:
the worlds, the levels, the TypeScript programs, the asset catalog, the materials, the bakes and
the splat runs. Two of those need a browser tab open; the rest do not.

```json
{
  "mcpServers": {
    "piedmont-world-editor": {
      "type": "http",
      "url": "https://<editor>/api/agent/mcp",
      "headers": { "Authorization": "Bearer aat_…" }
    }
  }
}
```

Settings, Agent prints that block for an administrator, with the real URL and token in it.
Copy it; do not retype it.

## The token

Minted on first start and kept `0600` at `<data>/agent/mcp-token.json`; the service prints that path,
never the value, when it starts. Override it by pasting your own (at least 16 characters) and pressing
**Save this token**, or press **Make a new token**. Either one cuts off every client that has the old
one, so both ask first.

| | |
|---|---|
| `PIEDMONT_EDITOR_MCP_TOKEN` | set it from a Secret and the file is never written. The tab then shows it read-only, because changing it belongs where it is set |
| `PIEDMONT_EDITOR_MCP_AUTH` | `off` to disable. Ignored while signing in is on, because the endpoint would then be the way round it |
| default | **on**; with signing in switched off, on unless `PIEDMONT_EDITOR_HOST` is plainly localhost |

The default is on because the failure modes are not symmetric: a needless token costs a
copy-paste, and a missing one costs whatever the cluster can reach.

**An administrator is shown the token, and nobody else who does not have it already.** As a bearer it opens the
whole API with an administrator's rights, except the routes marked `person` in `mcproutes.mjs`: users, stored
credentials, and the token itself. A tool's own calls to the service carry who the session is for.

| Route | Who |
|---|---|
| `GET /api/agent/mcp/config` | anybody signed in gets the URL, where the token is kept and who is attached. `auth.token` is `null` unless the caller is an administrator or has shown the token |
| `POST /api/agent/mcp/session` `{ token }` | for a user who is no administrator: exchanges the token for a cookie that lends this window to agents. `HttpOnly`, `SameSite=Strict`, derived from the token, so a new token ends it. `DELETE` forgets it |
| `POST /api/agent/mcp/config` `{ token }` | replaces the token. An administrator in a browser, never an agent |
| `POST /api/agent/mcp/claim`, the bridge socket | an administrator's window, or one that has shown the token |
| `POST /api/agent/mcp` | the bearer token only |

A cookie counts for a change or a socket only when the request comes from the editor's own origin. Behind a proxy that
rewrites `Host`, have it send `X-Forwarded-Host`, or set `PIEDMONT_EDITOR_PUBLIC_URL`. No other site
may read the API: `PIEDMONT_EDITOR_CORS` names exceptions, and `*` is ignored.

## Where the tools run, and why it matters

```
  agent ──HTTP──> /api/agent/mcp ──┬── most tools run HERE, against this service's own /api
                                   │   (mcptools.mjs, mcpbackend.mjs) — they work with no browser open
                                   │
                                   └── 7 tools run in an attached EDITOR PAGE, over a websocket
                                       the page dials out on (mcpbridge.mjs + agent/bridge.ts)
```

The sketch for this was to put every tool in the UI and have the service call the page. That is
right for three things and wrong for the rest, because the rest are already handlers here.
Server-side means an agent can fix a world at three in the morning with the tab shut, and it means
one implementation of each rule rather than two that drift.

Each server-side tool goes back through this service's **own HTTP API** rather than reaching into
`store` and `levels`. That hop is deliberate: a level written by an agent is validated by the code
that validates one written by a person clicking Save.

Three things genuinely cannot leave the page, so the bridge carries them:

| | |
|---|---|
| `shell_exec`, `shell_list` | a wasm build of coreutils, python and js in a Worker, whose filesystem is the projected documents. There is no process for the service to spawn |
| `code_check`, `code_outline`, `code_hover`, `code_definition` | Monaco's TypeScript service, with the program API's declarations loaded. A `tsc` on the service would not know what `api.physics` is |
| `editor_state` | what is open and selected right now |

When no page is attached those tools are **absent from `tools/list`** — advertising a tool that
must fail is worse than not having it — and calling one by name says *"no editor is attached, open
the world editor"* rather than "no such tool", which would send an agent hunting for a typo.

## Every route has a tool

`mcproutes.mjs` lists every route under `/api` and `/assetsvc`, each with the tool that covers it or
the reason there is none. **The server answers 404 for a route that is not in the table**, so a new
route is declared there before it works. `mcproutes.test.mjs` runs every tool in the table and fails
when one does not call its route, when a tool marked read-only changes something, or when one that
destroys does so before it is confirmed.

What has no tool: storing or forgetting a secret, signing a browser in, the raw bytes of a video, the
tiles of the editor's map, the positions of people playing together, and the MCP connection itself.

**Asking first.** A tool that deletes, publishes, stops a run or changes settings takes `confirm`.
Without it nothing changes and the answer is `{ done: false, would, now, next }`: what it would do,
what is there now, and how to go on. So the first call is also the dry run.

**Arguments** are checked against the tool's `inputSchema` before it runs. A wrong one is named, with
what was expected and what the tool does take.

**Secrets** are never returned and never taken: `settings_set` refuses a key that is one.

**Files** come from a public https url, or from `blender_outputs`; a tool call cannot carry bytes.

## The tools

| prefix | what |
|---|---|
| `world_*` | list, get, preview a boundary before committing, create, save, delete |
| `level_*` | list, get, **validate** (every problem, plus the vocabulary a scenario may use), save, delete |
| `program_*` | the program tab: list, read, write, **move** (rename in one operation), **mkdir**, delete — `recursive` for a folder, asked for explicitly so a mistyped file path cannot become a recursive delete |
| `code_*` | typecheck, outline, hover, definition — *needs a page* |
| `shell_*` | run commands over the documents — *needs a page* |
| `catalog_*`, `model_list` | what is placeable |
| `asset_*` | the generation catalog: describe, draw (2D), mesh (3D), choose a view, fork, import a model or a sound, delete, jobs, services, sync to S3 |
| `spec_*` | the recipes prepared for the library: list, read, draw candidates |
| `actor_*`, `weapon_*`, `preset_*` | builds: list, get, save (merged), delete |
| `settings_*`, `asset_settings_*` | what the editor and the asset service are set to, and changing it |
| `git_*` | the volume as a repository: status, scan, init, commit, push, pull |
| `deploy_*` | plan, start, list and delete Cloudflare deployments, and create a bucket |
| `blender_*` | the live headless Blender: load, render, `blender_view` to look, export, rig, run Python |
| `agent_platform`, `agent_list` | the connected agent platform and what runs on it |
| `material_*` | generate a texture set as a **draft**, inspect it, **look** at it (`material_view`), save or discard; import a map, change the tile size, delete — a wrong texture must not replace a working one before anyone looks |
| `run_*` | bake, refresh and publish, with logs, cancel, delete and clear. A bake is hours. `run_bake { refreshOsm }` re-asks Overpass instead of trusting the cache |
| `osm_roads`, `osm_status`, `osm_servers`, `osm_region`, `osm_build`, `osm_cache_clean` | the roads in a box before there is a bake; which map server answers and how old its data is; add the data of a drawn area; forget empty answers |
| `osm_coverage`, `osm_regions`, `osm_import` | which Overpass instance holds which Geofabrik regions and which one each world reads; the Geofabrik catalogue; add a region to a running instance, as a run (services/overpass/README.md) |
| `splat_*` | gaussian training: plan, gpus, runs, start, delete, and the manifest a run *would* submit |
| `capture_*` | the video a splat is trained from: create, start and finish an upload, delete a chapter or the whole capture |
| `place_*` | search the earth, and the saved place index |
| `editor_config`, `editor_ready`, `editor_version` | what is configured, what is answering, and WHICH BUILD — a program that typechecks against one editor can fail in another |
| `program_api` | the program API's declarations (`@apex/program` and the other importable modules) — read before writing a program; nothing else says what `api` can do |
| `program_refs` | everything a program can name in ONE world — traffic zones, points, people, placements, stunts, races, the level's builds, every sound slot, every spawnable library id — each with a description and a snippet that typechecks as inserted (the Program pane's "In this world" list, the same rows) |
| `level_vocab` | the words a level and a program may use: weather, season, upkeep, kinds of bridge, profiles, point kinds, hideables, transports, HUD parts, setting ids, every engine-sound setup |
| `site_roads`, `site_road_polygon`, `site_road_gate` | the roads of a bake in site metres; a zone polygon along one; a race gate across one |
| `site_project`, `address_search`, `point_add` | lat/lon → site metres through the bake's own frame; the bake's OSM addresses, places and roads by name; a named point (start, finish, home) into points.json — by metres, by lat/lon, or along a road |
| `person_add` | somebody on foot into people.json: what kind, whose side, what they do |
| `pickup_add` | something to find into pickups.json: health, breath, a weapon, a spell or a token |
| `traffic_zone_add`, `course_save`, `vehicle_*`, `traffic_set_*` | zones, races, vehicle builds and traffic sets: the level's moving parts |
| `asset_view` | **look** at a generated view, as an image — the only way to judge a drawing before meshing it |
| `list/read/write_document`, `validate_level` | the original four, unchanged |

## Traps, measured

**The assetsvc proxy is at `/assetsvc/…`, not `/api/assetsvc/…`.** Writing the asset tools by
analogy with every other tool produced a **404 from the router** rather than a 503 from the proxy,
which is the tell: the request never reached the proxy at all. Worth knowing because both look
like "the asset service is down".

**`/api/agent/mcp` matched `/api/agent/mcp/config`.** The existing GET handler does not check path
length, so the config route had to be declared *above* it. A route that matches more than it means
to fails silently in exactly one direction.

**A page that disconnects mid-call.** The call fails at once with *"the editor page disconnected"*
rather than sitting until the 120s timeout and reporting *"did not answer"* — the second reads as
"the tool is slow", which is the wrong thing to go and investigate.

## Running it

```bash
node services/worldeditor/server.mjs --port 8780
curl -s -H "Authorization: Bearer $TOKEN" localhost:8780/api/agent/mcp/config | jq    # the url, who is attached
node --test services/worldeditor/{mcpbridge,auth-server}.test.mjs   # the socket, and who may open it
```

The bridge tests assert the three things that must *fail*: a wrong token does not open the socket,
a disconnect fails the in-flight call, and an unclaimed tool names the fix. A check that can only
pass is not a check.
