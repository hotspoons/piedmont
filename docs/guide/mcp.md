# Driving the editor with an AI agent (MCP)

The world editor is also an [MCP](https://modelcontextprotocol.io) server. An agent such as Claude
Code, or anything else that speaks MCP over HTTP, can do through it what you do in the page: define
and bake worlds, write levels and programs, place things, generate assets, and deploy.

## Connect

Open **Settings → Agent** in the world editor. The **MCP: this editor as tools** section shows the
endpoint, the token and a ready-made configuration; **Copy settings** copies it. It looks like
this:

```json
{
  "mcpServers": {
    "piedmont-world-editor": {
      "type": "http",
      "url": "https://<your editor>/api/agent/mcp",
      "headers": { "Authorization": "Bearer aat_…" }
    }
  }
}
```

Put it in your agent's MCP configuration (for Claude Code, a project's `.mcp.json`; keep that file
out of version control, since it holds the token). Copy it rather than retyping it.

**The token** is created on first start and kept on the editor's volume, in `agent/mcp-token.json`.
An administrator sees it in Settings → Agent and can copy it, and agents can use an administrator's editor
window. Anybody else can lend their window to agents by pasting the token there once. The token may do
what an administrator may, except manage users, credentials and the token itself, so treat it like a password.
**Save this token** replaces it with your own and
**Make a new token** with a random one; both ask first, because every agent using the old token is
cut off at once. Two settings control it:

| Setting | Effect |
|---|---|
| `PIEDMONT_EDITOR_MCP_TOKEN` | fix the token from the environment (for example from a Kubernetes Secret); the panel then shows it read-only |
| `PIEDMONT_EDITOR_MCP_AUTH` | `off` disables the token, only while signing in is switched off too ([Running it](running.md#alone-on-your-own-machine)); otherwise the token is always asked for |

If agents reach the editor by a different address than your browser does, set
`PIEDMONT_EDITOR_PUBLIC_URL` so the configuration shows the right URL.

## What it can do

Most tools run on the server and work with no browser open. They go through the same HTTP API the
page uses, so whatever an agent writes is validated exactly like an edit made by hand. Everything the
editor can do has a tool, except entering a secret (a key, a token), which a person does in the page.

**Anything that deletes, publishes, stops a run or changes settings asks first.** Called without
`confirm: true`, such a tool changes nothing and answers with what it would do.

| Tools | What for |
|---|---|
| `logo_list`, `logo_set`, `run_logos` | see where a world's shop logos came from, switch one off or replace it, look for the missing ones |
| `world_*`, `run_bake`, `run_*` | list, preview, create, save, export and import worlds; bake, follow the log, cancel, publish, clear old runs |
| `osm_*` | the roads in an area before it is baked, which map server covers what, adding a region or a drawn area |
| `level_*`, `level_vocab`, `validate_level` | read, validate and save levels; the vocabulary a level and a program may use (weathers, kinds of bridge, profiles, HUD parts, setting ids, sound slots...) |
| `program_*`, `program_api`, `program_refs` | read and write programs; the full API declarations; everything a program can name in one world |
| `site_roads`, `site_road_polygon`, `site_road_gate`, `site_project`, `address_search` | the roads of a baked world in its own metres, a zone polygon along a road, a race gate across one, lat/lon to world metres, finding a road or address by name |
| `point_add`, `person_add`, `pickup_add`, `traffic_zone_add`, `course_save` | points, people, pick-ups, traffic zones and races |
| `vehicle_type_*` | [vehicle definitions](vehicles.md): the game's own, a world's and the library's. `vehicle_type_format` is how to write one, and `vehicle_type_from_model` finds the wheels of a library model and answers with a vehicle to save |
| `vehicle_*`, `actor_*`, `weapon_*`, `preset_*`, `traffic_set_*` | builds, and the traffic sets made from them |
| `catalog_*`, `model_list` | what can be placed |
| `asset_*`, `material_*` | AI generation: describe, draw, **view** a drawing (as an image), choose, mesh; bring in a model, a sound or a texture from a url; textures as drafts to look at, save or discard |
| `settings_*`, `asset_settings_*` | read and change the editor's settings (never a secret) |
| `git_*` | the editor's data as a git repository: status, commit, push, pull |
| `deploy_*` | plan and run a Cloudflare deploy, and its history |
| `splat_*`, `capture_*` | splat captures and training runs |
| `blender_*` | the editor's headless Blender: load, render, **view** the render, export, rig vehicles and characters |
| `editor_config`, `editor_ready`, `editor_version` | what this editor is pointed at, what is answering, and which build it is |
| `list_documents`, `read_document`, `write_document` | a world's authored JSON documents, directly |

A few tools need the world editor page open in a browser, because they run there:

- `code_check`, `code_outline`, `code_hover`, `code_definition`: the Program pane's TypeScript
  service, with the program API loaded;
- `shell_exec`, `shell_list`: the in-browser shell over the editor's documents;
- `editor_state`: what is open and selected right now.

They are listed only while a page is attached. One page holds the connection at a time; Settings →
Agent can take it over from another tab or person. Documents an agent changes are reloaded into
any open editor (unless that editor has unsaved edits, which it then tells you about).

## Tips for agents

- Read `program_api` before writing a program, and `level_vocab` before writing a level: nothing
  else lists what is allowed.
- `blender_view` and `material_view` show a render or a texture as a picture, as `asset_view` does a
  drawing.
- `level_validate` returns every problem with a level, not just the first.
- `asset_view` is the only way for an agent to judge a drawing before spending a reconstruction on
  it.
- `editor_version` says which build answers; a program that type-checks against one build can fail
  on another.
- Use `site_road_polygon` and `site_road_gate` rather than computing coordinates: they work in the
  world's own frame, which is not latitude and longitude.

The complete reference, including how the page bridge works, is
[services/worldeditor/MCP.md](../../services/worldeditor/MCP.md).
