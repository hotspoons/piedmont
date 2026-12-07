# Handoff: finishing the split

For an agent picking up piedmont after the split from siomporas-arcade. Read this, then
[AGENTS.md](../../../AGENTS.md), [DEVELOPING.md](../../../DEVELOPING.md) and
[ACCEPTANCE.md](ACCEPTANCE.md). State as of 2026-10-12.

## 2026-12-07: the city look is committed; the city swarm is planned

The October round below was committed and pushed today (`901f8f0`) after the gate. The work on
the DC look continues under [specs/PLAN-CITY-SWARM.md](../specs/PLAN-CITY-SWARM.md), with its own
live handoff, [specs/HANDOFF-CITY-SWARM.md](../specs/HANDOFF-CITY-SWARM.md) — read that first if
you are picking up the city.

## 2026-10-29: the cluster is gone, the work is local, and the city look landed

Rich, 2026-10-29: nothing is installed in the cluster any more. Work locally in containers on the
MacBook; the cluster and `harbor.tools.basedweights.com` are there to expand into when a job
outgrows the laptop, and a new Overpass should be Maryland-scale, not North America. Everything
below under "Cluster deployment" and "Deployed worlds" is history. The state as of 2026-10-29:

- **Local worlds.** `sites.local.json` at the repo root holds `dc-downtown` (2 × 2 km, baked
  with `--skip lidar` because the 48 M-point lidar fetch is killed at 7 GB of RAM on the agent
  box) and `dc-core` (1.2 × 1.2 km with lidar). Bake with
  `cd bake && PIEDMONT_SITES=../sites.local.json PIEDMONT_DATA=../data .venv/bin/python -u -m piedmont_bake fetch <slug>`;
  `just dev` serves `data/sites` on :5185. Both have real terrain: the first DC bakes came out
  with an all-nodata DEM, because the newest vintage of the 1 m tile is a Maryland-only product
  that stops at the District line, and `dem.fetch_dem` now paints the older vintages underneath
  when the newest leaves holes (TODO.md, "Recently fixed"). Heights are OSM-tagged or the 6 m
  default: the lidar stage is killed for memory on this box (TODO.md).
- **The city look** ([specs/PLAN-CITY-LOOK.md](../specs/PLAN-CITY-LOOK.md)): the travel cone
  (`lod/travelcone.ts`, Rich's long-standing velocity-cone ask), puddles with screen-space
  reflections (`visuals/puddles.ts`, `visuals/ssr.ts`), rooms and night lights behind the windows
  (`visuals/windows.ts`). Compiles, boots, draws under SwiftShader, 1 045 tests pass. **No frame
  time has been measured**: the first thing to do on a GPU is the rig at 134 m/s on a DC world,
  then the SSR pass under the profiler. The plan lists what is next (cascades, far buildings,
  aerial fog, tone mapping).
- **The second round** (same day): ACES tone mapping with exposure and bloom, aerial-perspective
  fog, procedural facades on the tall buildings, puddles only after rain, the stance as the
  start-up build centre, `STREAM_BUILD_M` 350, and two bake fixes (the DEM vintage, the
  skipped-lidar branch profiles). Two-cascade shadows are the one audited-but-not-started item.
- **Probes:** `node scripts/boot-check.mjs <url>` (boots), `node scripts/look-check.mjs <url>`
  (boots, photographs noon and 22:00 into `shots/`, prints shader errors; `LOOK_TUNE`, `LOOK_AT`,
  `?depth=standard` for the reflections under SwiftShader). `scripts/live.mjs` was waiting for a
  global that no longer exists and is fixed.

## Where things stand (as of 2026-10-12, before the cluster came down)

| Area | State |
|---|---|
| Repository | Pushed to `github.com/hotspoons/piedmont`, `main`. Imported from arcade `34933bd` ([ORIGIN.md](ORIGIN.md)), then renamed, documented and fixed. |
| Local gate | `npx tsc -b`, `npx vitest run` (1033 tests, incl. service suites, oxlint, names, pull policy, links), bake `python -m unittest discover -s tests` (382), `npm run build`: all pass on Node 24. |
| CI | Green. A service suite (`runs-osm.test.mjs`) hung CI on roughly half of pushes — all its tests passed, the process just never exited. Root cause: `Runs.cancel` finishes a run while `#advance` is mid-flight, so the advance started the next phase and re-armed a watcher for an already-terminal run, whose log follower then opened the run's (removed) log file. Fixed 2026-10-12 (`a1439b0`): the phase watchers no-op on a terminal run, sinks tolerate a vanished directory, and the checks wrapper passes `--test-force-exit`. Reproduced and cleared at 16-way concurrency (96 runs). |
| Images | All six published on ghcr as `latest`: `piedmont-bake`, `-worldeditor`, `-assetsvc`, `-recon`, `-blender`, `-core`. The core image's CI smoke ran its inner dockerd, a nested container and the world editor on the Docker runner, on amd64 and arm64. |
| Dev container | Fixed but **never built**: Debian trixie base needs `"moby": false`; Node 24; OpenChamber with opencode's PATH on the extension host. Rich's first build is its first test. |
| Cluster deployment | **Partly done.** `worldeditor`, `assetsvc` and `overpass-na` run in `piedmont`; the editor serves at `piedmont.richard-siomporas.basedweights.com` through the platform Gateway and can draw and build OSM areas. `cluster.yaml` and `worldeditor.yaml` are reconciled to that live state and `just deploy-check gh200-1` is clean. The acceptance items below are still open. |
| Deployed worlds | **Three worlds are built and load on the `piedmont` deployment.** `i70-us15-maryland` — a `kind:"network"` world over I-70 and US-15 (62 km, `tiled:true`), baked sharded (plan → 36 shards → finalize), verified in the viewer (`piedmont.site` = the slug, 14 039 spine coords, 886 trails, 36 rail, 21 drawn layers, road = 8 meshes / 357 k triangles). Its finalize was re-run by hand after the volume filled (see the "Recently fixed" entry in [TODO.md](TODO.md)); the run record shows the disk-full failure. `dc-maryland-nova-suburbs` — the 62 km metro, whose finalize completed 2026-10-12 with the new coarse `vt-lod` levels (z7..z11, 3504 features) and 4138 `vt` tiles. Plus `acceptance-crofton`. Both big worlds' bake intermediates were then pruned (volume 100% → 57%). |
| Docker stack | Statically validated, plus the core image smoke above. No host has run `docker compose up` and baked a world. |

Two workstreams are in flight beyond the split itself. **The `agent/mcp-fixes` port is done** (all
nine live findings, ported by intent — [specs/PLAN-MCP-PORT.md](../specs/PLAN-MCP-PORT.md)); the only
open acceptance item is a real-browser check, now done
(`services/worldeditor/mcp-browser-check.mjs`). **The tiled-network plan**
([specs/PLAN-TILED-NETWORK.md](../specs/PLAN-TILED-NETWORK.md)) has landed Phase 0, the first Phase 1
slice (per-tile-set network artifacts) and **both halves of Phase 4b** (coarse vector LODs written
beside `vt/0`, and the editor map's `chooseVectorLevel` reading them — live-verified in a browser).
The last wholesale reader, the game **minimap**, now reads those coarse cells too (2026-10-12,
`0990b53`; the "spider web" from one `Float32Array` read as a single polyline is gone).
**The rest of Phase 1 is the next real step and is a multi-phase change:** per-tile-set *sourcing*
(an Overpass/Geofabrik query per tile-set) is what removes the long polies, but it cannot be done in
isolation — `cut_line`'s `s0`/`s1` are "along the ORIGINAL chain", and a locally-sourced chain has no
single original, so the `s` semantics only become per-segment once Phase 3 replaces the world primary
with per-segment profiles. Naively feeding halo-local chains through `netsets.assign` now would
double-count a seam-spanning road (each halo clips it at a different start). Phases 2–4 and the
sourcing are tracked in [TODO.md](TODO.md) #6.

**The bake backlog is closed** (2026-10-12): a finished world's intermediates are now pruned
(`piedmont_bake prune`, `finalize --prune` by default — TODO #9, the volume that filled), `export_site`
no longer goes silent or superlinear on a huge world (`cluster_signals` + heartbeats — TODO #10), the
Geofabrik empty-outline fallback is pinned by tests (TODO #3), and the lidar-canopy/roofs item is
closed as already handled by the canopy mask on both bake paths plus the game's footprint mask
(TODO #4). Only the MCP config-token exposure (TODO #8) is left, and it is an edge/deployment
decision — see TODO.md.

**Route selection** (2026-10-12, `ad7cab5`/`0d6dac7`/`7011c82`) is the many-road selector: a third
selection mode beside Square and Polygon where a plain click selects just the road, Ctrl/Cmd-click
adds or removes one, and each picked road takes a start and an end. It writes `kind:"route"`
(`refs` + `clip` + `cuts`), which the bake's `_resolve_route` turns into the same network site;
`routes.trim_line` projects the clicked WGS84 anchors onto the bake's own chain of the ref. Because
the editor labels a road `name || ref`, `routes.fetch_ref_lines` matches a ref on the OSM `ref`
**or** the road's `name` (`9381596`) — an editor-picked route named "Robert Crain Highway" would
otherwise resolve to nothing. Verified in a headless browser against the deployed editor and by
`apps/game/test/editor-routegeom.test.ts` + `bake/tests/test_routes.py`.

## Next, in order

Anything that changes the cluster, DNS, a remote repository other than piedmont, or the arcade
needs Rich's explicit approval first. Ask with the concrete diff in hand.

1. **Rich rebuilds the dev container.** If it fails, the error is the next task.
2. **Decide the deployment's open questions** (Rich's call; bring a recommendation):
   - **Hostnames — RESOLVED.** `worldeditor.yaml` routes through the platform Gateway on
     `piedmont.richard-siomporas.basedweights.com` (Gateway API: a ListenerSet, a cert-manager
     Certificate and an HTTPRoute), not the chart's default ingress host; the Overpass ingress is
     off (in-cluster readers use the Service). The arcade's hosts stay with the arcade releases.
   - **An Overpass in `piedmont` — RESOLVED, North America not Maryland.** `cluster.yaml` now lists
     `overpass-na`, piedmont's own North America instance, which the editor reads by short name
     (`worldeditor.yaml` `overpassUrl`). The arcade's Maryland, europe and north-america instances
     stay in `default` until retired; `overpass.yaml` records the Maryland values but is no longer
     applied here.
   - **Pin the images.** `just deploy-bump gh200-1` rewrites `tag: latest` to the current `sha-`
     builds for review and commit. Values say `latest` only until the first builds existed; they do now.
   - **The data volume starts empty.** The arcade's `worldeditor-data` PVC holds ~126 GB of lidar
     cache; a full dc-metro bake fetches ~180 GB. Fine to refetch, or copy the cache: Rich's call.
3. **Preview, then deploy.** `just deploy-check gh200-1` renders and validates against the API
   server and changes nothing. Show Rich the rendered diff (per release) before `just deploy gh200-1`.
   DNS for new hosts can take a while and a negative answer is cached ~30 min; verify with
   `curl --resolve <host>:443:<ingress IP>` rather than trusting a failed lookup.
4. **Walk the deployment's acceptance items** ([ACCEPTANCE.md](ACCEPTANCE.md), "Images and deploy"):
   draw a small world, bake it as one Job and sharded, publish, play it in a browser; an OSM region
   import; one asset generated through the asset service against the AI endpoints; a splat
   training run where a GPU is free. Record each with its command or link and tick the box.
5. **Docker stack on a host**: `docs/deploy/docker.md` has the commands and a smoke bake.
6. **Arcade side** (in the arcade repo, with Rich's approval): tag the commit `arcade.json` pins and
   bump the pin to the tag (`npm run arcade:bump <tag>`); then, only once every box is ticked, the one
   PR that removes the old copy from the arcade. The arcade's own `default`-namespace releases are
   retired after the new namespace serves everything.

## Known issues

Tracked as TODOs in [TODO.md](TODO.md) — add and close them there.

- **Geofabrik's published index can have empty region outlines** (11 regions on 2026-10-10,
  `virginia.poly` 0 bytes). Routing refuses empty outlines and falls back to the volume's copy or
  the seed (`services/worldeditor/geofabrik.mjs`); an OSM import of Virginia may fail until Geofabrik
  fixes its files. The fallback is pinned by tests (`geofabrik.test.mjs`).
- **Cloudflare deploy from a piedmont install is unproven** (the client is tested against a stand-in).
- dc-metro-take-2's last bake had 12 coarse pyramid tiles with no NAIP, painted the mean colour.

## Things that bite

- **Pushing:** the container pushes over SSH (its forwarded agent authenticates as `hotspoons`). A
  remote with only an `https` URL fails with "could not read Username"; set
  `git config remote.origin.pushurl git@github.com:hotspoons/<repo>.git`. Check `ssh -T git@github.com`
  before concluding a push is impossible.
- **Every image pull policy is `Always`**, in charts, Job specs and compose; CI rejects anything else.
- **The old project name may not appear anywhere** (`scripts/check-names.mjs`). This includes test
  fixtures; do not try to assemble the word to get past the check.
- **Vite reloads every attached tab when a file is saved.** Before a change to the start-up path
  reaches someone's live tab, boot it headlessly first (`scripts/boot-check.mjs`).
- **gh200-1 is arm64** (GH200s). Images must be multi-arch; the image workflows build each
  architecture on a native runner.
- **Never print secrets**: the MCP token in `.mcp.json`, kube configs, R2/Cloudflare credentials.
- **Perf claims come from a real GPU at speed** (the rig at 70 m/s or more), reported as percentiles.

## Where the history is

- [ORIGIN.md](ORIGIN.md): what was imported from where, what changed during the port, how to port a
  later arcade fix.
- [ACCEPTANCE.md](ACCEPTANCE.md): the criteria and the evidence for each.
- [../specs/](../specs/README.md): the design notes and plans the code was built from.
- [../history/](../history/): session logs from the arcade era.
