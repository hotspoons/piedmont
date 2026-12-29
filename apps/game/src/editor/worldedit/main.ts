// The world editor: find a place, draw its extent, bake it, watch it, place an asset, publish it.
//
// One page, three modes, one docked inspector — the same shell, tokens and controls as the viewer
// and the editor, because they are one product. The map is a canvas; everything else is the
// design system (`src/ui/`).
//
//   EXPLORE   pan, zoom, search. The roads on screen are the ways the bake would chain, from our
//             own Overpass, cached beside the bake's own cache.
//   DEFINE    draw a boundary, see what it costs, name it, save it as a site definition.
//   BAKE      start the bake, watch its log, open the result, publish it to the bucket.
//
// WHERE THE DATA LIVES. Nothing in this page holds state that matters. Worlds, runs, logs, the
// authored files and the placement catalog are all on the service's volume, so closing the tab,
// reloading, or the pod restarting loses a scroll position and nothing else.
import '../account/account.css'
import { buildAccount, buildUsers } from '../account/people'
import { signOut, watchSession, whoAmI, type Who } from '../account/signin'
import { fixturesExtension } from '../library/fixtures'
import { buildingsExtension } from '../library/buildingclasses'
import { readFixtures, saveFixtures } from '../../game/world/fixtures'
import { Dialog, Tabs, button, commandPalette, confirm, contextMenu, dialogOpen, el, installShellKeys, toast, typing, type Command } from '../../ui/shell'
import { badge, bodyOf, callout, emptyState, group, progress, readout, select } from '../../ui/controls'
import { icon, type IconName } from '../../ui/icons'
import { AssetCatalog } from '../library/assets'
import { api, type Config, type Way, type World } from './api'
import { MapView, type LonLat } from './map'
import { DefinePanel, deleteGroup, zoomFor } from './define'
import { SCREENS, buildRail, openWorldPicker, worldBadge, worldName, worldSize, type Mode } from './frame'
import { LogView, RunsPanel } from './runs'
import { StagePanel } from './stage'
import { ProgramPanel } from '../program/programpanel'
import { ShellPanel } from '../agent/shellpanel'
import { AgentPanel } from '../agent/agentpanel'
import { AgentBridge } from '../../agent/bridge'
import { buildReach, buildSettings } from './settingspanel'
import { openOsmData } from './osmdata'
import { McpPanel } from '../agent/mcppanel'
import { fromUrl, load as loadNav, resolve as resolveNav, save as saveNav, toUrl } from './nav'
import { ROOT, SITE_DOCS } from '../../agent/projection'
import { SplatsPanel } from './splats'
import { DeployPanel } from './deploy'
import { worldMenuTransfer } from './transfer'
import { GitPanel } from './gitpanel'
import { dockWidth } from '../chrome/dockwidth'
import { actorExtension } from '../library/actors'
import { weaponExtension } from '../library/weapons'
import { soundsExtension } from '../library/sounds'
import { vehicleExtension } from '../library/vehicles'
import { openWorldVehicles } from '../../game/vehicles/store'
import { vehicleTypesExtension } from '../library/vehicletypes'
import { trafficExtension } from '../library/trafficsets'
import { levelBuilds, worldThings, type LevelBuild, type PlacementDoc, type SoundSlotInfo } from '../../game/world/worldthings'
import type { PointsDoc } from '../../game/world/points'
import type { PeopleDoc } from '../../game/npc/npcspecs'
import type { PickupsDoc } from '../../game/powers/pickups'
import { loadSpawnCatalog } from '../../assets/catalogmerge'
import { assetsvc, type Build } from '../../assets/assetsvc'
import type { ZoneDoc } from '../../game/world/zones'
import type { StuntDoc } from '../../game/stunt/stunts'
import type { CourseDoc } from '../../game/race/races'
import { format as gameHash } from '../../url'

/**
 * The tabs, as one list.
 *
 * A list and not just a union, because the navigation restore has to be able to ask whether a
 * remembered tab still exists — a stored `'places'` from before a rename would otherwise open a
 * page with no panel and no way to see why.
 */
/*
 * EIGHT PLACES TO BE, not eleven.
 *
 * Rich, 2026-09-29: "Explore, define, and bake need to be collapsed into a single item with a
 * multistage wizard form or something, maybe with tabs to bounce between them. Total mess right
 * now. Index doesn't make any sense."
 *
 * Those four were never four things. They are what you do to ONE world, in order: find the place,
 * draw its boundary, bake it. A row of eleven peers said they were alternatives to each other and
 * to the Assets library, which is a different kind of thing entirely — so the top bar read as a
 * pile rather than as a pipeline, and there was nothing anywhere to say what to press first. They
 * are steps inside `world` now. The places list that sat between finding a place and drawing one
 * is gone: it kept pins and nothing else used them.
 */
// THE AGENT IS NOT A MODE (Rich, 2026-09-30: "move the agents tab out of the main strip and into
// the settings panel"). It never was a place you build a world; it is a client of this editor, and
// it lives in Settings → Agent now, where its connection and MCP settings already pointed. A
// `?mode=agent` link opens that tab.
// WHICH ONES, and in what order, is `SCREENS` in frame.ts: the rail, the number keys and this agree.
const MODES: readonly Mode[] = SCREENS.map((s) => s.mode)

/** The stages of making a world, in the order you do them. */
const STEPS = ['explore', 'define', 'bake'] as const
type Step = (typeof STEPS)[number]

/*
 * THE SITE EDITOR IS A MODE, not another page.
 *
 * It used to be a link that opened a new tab (Rich, 2026-09-27: "why are we just linking to a
 * place editor — I thought the world editor was the place editor ... it isn't dumping you into
 * new tabs, very amateurish"). It is loaded on first use rather than up front, because it brings
 * three.js and the whole scene builder with it and most sessions here never open it.
 */
type SiteEditor = typeof import('../main')
let siteEditor: SiteEditor | null = null
let siteEditorLoading: Promise<SiteEditor> | null = null

async function siteEditorFor(slug: string): Promise<SiteEditor> {
  siteEditorLoading ??= import('../main')
  siteEditor = await siteEditorLoading
  await siteEditor.openSite(slug)
  return siteEditor
}

const canvas = document.getElementById('map') as HTMLCanvasElement
const inspector = document.getElementById('panel') as HTMLElement
/**
 * A side panel for each screen that has one. They used to share `#panel`, so an upload finishing on
 * Captures or a check finishing on Program drew itself over whichever form was open by then.
 */
const sides = new Map<Mode, HTMLElement>([['world', inspector], ['place', inspector]])
function side(m: Mode): HTMLElement {
  let n = sides.get(m)
  if (!n) {
    n = el('div', 'inspector-body')
    n.dataset.side = m
    n.hidden = true
    inspector.after(n)
    sides.set(m, n)
  }
  return n
}
function showSide(m: Mode) {
  const shown = side(m)
  for (const n of new Set(sides.values())) n.hidden = n !== shown
}

// the panel is draggable by its left edge and remembers the width (ui/dockwidth.ts); the map
// sizes itself from the same custom property, so there is nothing to keep in step
const aside = inspector.closest('aside') as HTMLElement | null
if (aside) dockWidth(aside)

/**
 * The Stage panel: a baked world, dressed and given something to do.
 *
 * `bakedWorlds` is what is ACTUALLY on the volume, not every world definition — a level for a
 * world that was drawn but never baked cannot open, and the server refuses it, so the panel
 * should not offer it either.
 */
const stagePanel = new StagePanel({
  host: side('stage'),
  bakedWorlds: () => worlds.filter((w) => w.baked).map((w) => w.slug),
  worldName: (slug) => { const w = worlds.find((x) => x.slug === slug); return w ? worldName(w) : slug },
  world: () => selected,
  programs: () => setMode('program'),
  play: (level) => {
    // the viewer, on that world, with the level applied — `#world?level=id` (url.ts). `/index.html`
    // by name: in the pod `/` IS this page (the world editor), so `/#…` opened a second editor and
    // never the game (Rich, 2026-09-30). The dev server serves index.html at both.
    window.open(`/index.html${gameHash({ slug: level.world, params: { level: level.id } })}`, '_blank', 'noopener')
  },
  onDirty: (d) => setDirty(d, 'level'),
})

/** Footage in, a captured world out: uploads, then the training run (splats.ts). */
const splatsPanel = new SplatsPanel({
  host: side('splats'),
  worlds: () => worlds.filter((w) => w.baked).map((w) => w.slug),
  worldName: (slug) => { const w = worlds.find((x) => x.slug === slug); return w ? worldName(w) : slug },
  world: () => selected,
})
const readoutEl = document.getElementById('readout') as HTMLElement

let config: Config | null = null
let worlds: World[] = []
let selected: string | null = fromUrl(location.search).world ?? loadNav().world
/**
 * The Program panel: stage 6, the code half of a level.
 *
 * It renders into `#code` — the whole main area — rather than the inspector, because Monaco in a
 * 340 px dock is a code editor nobody writes anything in. Its diagnostics go in the inspector
 * beside it, where a row is a jump to the line.
 */
/**
 * ONE PANE, THREE PANELS, A DIV EACH.
 *
 * Program, Shell and Agent share `#code`, and each of them opened by calling
 * `host.replaceChildren()` — so visiting the Shell destroyed the program editor's DOM, taking
 * with it every open tab, its undo history and anything typed but not saved (Rich, 2026-09-28:
 * "it does not store state and what ever was typed is wiped when you move away"). They get a
 * child each, and `showCode` shows one.
 */
const codePane = document.getElementById('code')!
function pane(name: string): HTMLElement {
  const found = codePane.querySelector<HTMLElement>(`:scope > [data-pane="${name}"]`)
  if (found) return found
  const p = document.createElement('div')
  p.className = 'code-pane'
  p.dataset.pane = name
  p.hidden = true
  codePane.append(p)
  return p
}

/**
 * One of a site's authored documents, or null.
 *
 * A 404 IS THE NORMAL CASE — a world nobody has painted has no `zones.json` — so it is not logged
 * and not an error. The `{` check catches the other normal case: a dev server that answers every
 * unknown path with index.html, which `JSON.parse` would otherwise report as a syntax error in a
 * file that does not exist.
 */
async function siteDoc<T>(slug: string, name: string): Promise<T | null> {
  try {
    const r = await fetch(`/sites/${slug}/${name}`, { cache: 'no-cache' })
    if (!r.ok) return null
    const text = (await r.text()).trimStart()
    if (!text.startsWith('{')) return null
    return JSON.parse(text) as T
  } catch {
    return null
  }
}

/** The sound bank's slots, as `api.audio.slots()` answers them — read from the bank the game plays. */
async function bankSlots(): Promise<SoundSlotInfo[]> {
  try {
    const r = await fetch('/sounds/bank.json', { cache: 'no-cache' })
    if (!r.ok) return []
    const bank = (await r.json()) as { slots?: Record<string, { desc?: string; loop?: boolean; clips?: unknown[] }> }
    return Object.entries(bank.slots ?? {}).map(([slot, x]) => ({ slot, desc: x.desc ?? '', loop: !!x.loop, clips: x.clips?.length ?? 0 }))
  } catch {
    return []
  }
}

/** The vehicle, actor and weapon builds this world's levels name — the hero car and what it overrides. */
async function worldBuilds(world: string): Promise<LevelBuild[]> {
  try {
    const [levels, ...colls] = await Promise.all([
      api.levels().then((r) => r.levels).catch(() => []),
      ...(['vehicles', 'actors', 'weapons'] as const).map((c) => assetsvc.builds<Build<unknown>>(c).catch(() => [])),
    ])
    const kinds = ['vehicle', 'actor', 'weapon'] as const
    return levelBuilds(levels as { id: string; world: string; player?: { vehicle?: string } | null }[], world, colls.flatMap((list, i) => list.map((build) => ({ kind: kinds[i], build }))))
  } catch {
    return []
  }
}

const programPanel = new ProgramPanel({
  host: pane('program'),
  reportHost: side('program'),
  list: () => api.programs(),
  // a failure is a failure, never an empty answer: see `openFile`
  load: async (id) => (await api.program(id)).source,
  save: async (id, source) => { await api.saveProgram(id, source) },
  remove: async (id) => { await api.deleteProgram(id) },
  move: async (id, to) => { await api.moveProgram(id, to) },
  usedBy: async (id) => (await api.levels()).levels.filter((l) => l.program === id).map((l) => l.name || l.id),
  /*
   * WHAT IS IN THE WORLD, for the list beside the code.
   *
   * Read straight from the document the Place editor saves, rather than through the scene — the
   * scene only exists while Place is open, and the ids a program refers to are a property of the
   * world, not of what happens to be loaded.
   */
  instances: async () => {
    if (!selected) return { world: null, items: [] }
    /*
     * ALL FOUR LAYERS, not just the placements. Rich, 2026-09-29: *"Nothing shows up in the
     * programming world listing except a set of apartments, no traffic zones, no stunts,
     * nothing."* Each file is fetched independently and a missing one is simply absent — most
     * worlds have no stunts and no races, and a list that fails because one file is a 404 shows
     * nothing at all, which is exactly the symptom.
     */
    /*
     * AND WHAT A PROGRAM BRINGS TO IT (Rich, 2026-10-10: *"no sound or placed items (e.g. traffic
     * zones, points) listing in the right, nor no assets we can reference from the library"*): the
     * points, the bank's slots, everything `api.models.spawn` can find, and the builds this world's
     * levels name. Each of those is optional in the same way — no asset service is a list without a
     * library, not an empty list.
     */
    const world = selected
    const [placements, zones, stunts, courses, points, people, pickups, sounds, library, builds] = await Promise.all([
      siteDoc<PlacementDoc>(world, 'placements.json'),
      siteDoc<ZoneDoc>(world, 'zones.json'),
      siteDoc<StuntDoc>(world, 'stunts.json'),
      siteDoc<CourseDoc>(world, 'courses.json'),
      siteDoc<PointsDoc>(world, 'points.json'),
      siteDoc<PeopleDoc>(world, 'people.json'),
      siteDoc<PickupsDoc>(world, 'pickups.json'),
      bankSlots(),
      loadSpawnCatalog().catch(() => []),
      worldBuilds(world),
    ])
    return { world, items: worldThings({ placements, zones, stunts, courses, points, people, pickups, sounds, library, builds }) }
  },
  makeDir: async (id) => { await api.makeProgramDir(id) },
  removeDir: async (id) => { await api.deleteProgramDir(id) },
  refresh: () => { if (mode === 'program') void programPanel.render() },
})

/**
 * The Shell panel: a prompt over the editor's own documents.
 *
 * `docs` asks the service what exists and `read` fetches one document's text; the shell projects
 * both into an in-browser filesystem and saves a write back. The reads happen HERE rather than in
 * the worker because the worker has no network at all by design — see src/agent/shell.ts.
 */
const shellPanel = new ShellPanel({
  host: pane('shell'),
  sidebarHost: side('shell'),
  docs: async () => {
    const [w, l, p] = await Promise.all([
      api.worlds().then((r) => r.worlds).catch(() => []),
      api.levels().then((r) => r.levels).catch(() => []),
      api.programs().then((r) => r.programs).catch(() => []),
    ])
    // a site's authored documents: offered for every baked world, and the ones that do not exist
    // simply come back empty and are not projected
    const sites = w.filter((x) => x.baked).map((x) => ({ slug: x.slug, docs: SITE_DOCS }))
    return { worlds: w.map((x) => ({ slug: x.slug })), levels: l.map((x) => ({ id: x.id })), programs: p, sites }
  },
  read: async (path) => {
    const rel = path.slice(`${ROOT}/`.length)
    try {
      if (rel.startsWith('worlds/')) {
        const w = (await api.worlds()).worlds.find((x) => `worlds/${x.slug}.json` === rel)
        return w ? JSON.stringify(w, null, 1) : null
      }
      if (rel.startsWith('levels/')) return JSON.stringify((await api.level(rel.slice(7, -5))).level, null, 1)
      if (rel.startsWith('programs/')) return (await api.program(rel.slice(9))).source
      if (rel.startsWith('sites/')) {
        // static files beside the bake; a missing optional document is a 404, not an error
        const r = await fetch(`/${rel}`, { cache: 'no-cache' })
        if (!r.ok) return null
        const text = await r.text()
        return text.trimStart().startsWith('{') ? text : null
      }
    } catch {
      return null
    }
    return null
  },
})

/**
 * The Agent panel: the picker, the session and the transcript.
 *
 * Its FILES are the Shell's — an agent's read of `worlds/x.json` is the projection's read and its
 * write is a live edit — so it asks for the live machine rather than making a second one. Two
 * filesystems over the same documents is two answers to "what does this file say".
 */
/*
 * THE MCP BRIDGE (agentmcp lane, 2026-09-29).
 *
 * This page dials the service and offers the tools that cannot live on it: the wasm shell and
 * Monaco's TypeScript service. Everything else an outside agent can reach — worlds, levels,
 * programs, the catalog, the runs, the splats — is a server-side tool and works with this tab shut
 * (services/worldeditor/mcptools.mjs). So this is not "the agent's access"; it is the part of it that
 * needs a browser.
 */
const mcpSection = el('div', 'mcp-section')
const bridge = new AgentBridge({
  shell: () => shellPanel.machine,
  // start the machine on demand for an agent's shell_exec, rather than asking a human to open the
  // Shell tab first — see ShellPanel.ensureMachine
  ensureShell: () => shellPanel.ensureMachine(),
  programs: async () => {
    const list = await api.programs().then((r) => r.programs).catch(() => [])
    const out: { path: string; text: string }[] = []
    // Sources one at a time rather than one bulk endpoint, because there is no bulk endpoint and
    // a program list is tens of files, not thousands.
    for (const p of list) {
      const src = await api.program(p.id).then((r) => r.source).catch(() => null)
      if (src !== null) out.push({ path: p.id, text: src })
    }
    return out
  },
  // `step` as well as `mode` since main split them: an agent asking what is on screen wants
  // the stage, not just that we are in world mode.
  state: () => ({ mode, step, world: selected, dirty }),
  /*
   * A DOCUMENT CHANGED BEHIND THIS PAGE. The service broadcasts what an MCP write moved; the shell
   * pulls the new text into its machine, and the list that moved is repainted. Without the shell
   * half, a program_write left the shell serving the text it seeded at tab-open and the next
   * `sed -i` wrote that stale text back over the agent's edit, exit 0.
   */
  onDocuments: (docs) => {
    void shellPanel.refresh(docs)
    if (docs.some((d) => d.startsWith('programs/')) && mode === 'program') void programPanel.render()
    if (docs.some((d) => d.startsWith('worlds/'))) void refreshWorlds().then(worldsMoved)
    if (docs.some((d) => d.startsWith('levels/'))) void stagePanel.load()
  },
  label: 'world editor',
  onStatus: (st) => {
    mcpPanel.onBridge(st)
    // WHICH WINDOW THIS IS, for a probe and for a console session. Two editors attached are
    // indistinguishable from outside without it, and the whole point of ownership is that they
    // are not the same window.
    ;(window as unknown as { __mcpown?: unknown }).__mcpown = st.own ?? null
    // PRE-WARM. An agent that calls shell_exec the moment it attaches should not pay the ~7 s of
    // Worker start as an unexplained pause that reads as a hang. Kick the boot off on attach, not
    // awaited, and swallow a failure: a shell that cannot start must not stop this page offering
    // code_check and editor_state, which do not need one.
    if (st.state === 'attached') void shellPanel.ensureMachine().catch(() => {})
  },
})
const mcpPanel = new McpPanel(mcpSection, () => bridge)

// the agent's two surfaces — the terminal and the sidebar with the picker, the session and the
// MCP section — live in the Settings dialog's Agent tab (see `buildAgentSettings`)
const agentHost = el('div', 'agent-pane')
const agentSide = el('div', 'agent-side')
const agentPanel = new AgentPanel({
  host: agentHost,
  transcriptHost: agentSide,
  shell: () => shellPanel.machine,
  extraSections: (host) => {
    host.append(mcpSection)
    void mcpPanel.load()
  },
})

/*
 * The bridge dials only from a browser that is signed in to agent access (or when no token is
 * asked for): dialling anyway would be refused every few seconds for as long as the page is open.
 * Settings, Agent signs it in and starts the bridge itself.
 */
void api
  .mcpConfig()
  .then((c) => {
    if (c.auth.authorised || !c.auth.required) bridge.start()
  })
  .catch((e) => {
    // An older service with no MCP config still runs the editor; the Agent tab says so. Warn rather
    // than swallow: a silent failure here is why "the agent bridge never connected" had nothing to
    // go on.
    console.warn('mcp config unavailable — the agent bridge will not connect:', String((e as Error)?.message ?? e))
  })

let mode: Mode = 'world'
let step: Step = 'explore'
let dirty = false

/** Showing that stage right now? Two facts, asked together everywhere, so asked once here. */
const at = (s: Step) => mode === 'world' && step === s

/* ---- the map ------------------------------------------------------------------------------- */

type Box = { south: number; west: number; north: number; east: number }

const map = new MapView({
  canvas,
  onViewport: (bbox, zoom) => void loadRoads(bbox, zoom),
  onBoundary: (ring, closed) => define.onBoundary(ring, closed),
  onPick: (way, additive) => define.onPick(way, additive),
  onRouteCuts: () => define.render(),
  onHover: (p, mpp) => {
    readoutEl.textContent = `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}  ·  ${mpp < 1 ? `${(mpp * 100).toFixed(0)} cm` : mpp < 1000 ? `${mpp.toFixed(1)} m` : `${(mpp / 1000).toFixed(1)} km`}/px`
  },
})

/**
 * THE LAYER LOADER.
 *
 * What replaced a single "fetch every drivable way in this box" is a stack the SERVER decides:
 * `/api/osm/plan` says which layers apply at this zoom and which tiles of each cover the view, and
 * this fetches them one at a time, newest-view-first, drawing as they land. Zoom numbers live in
 * `services/worldeditor/layers.mjs` beside the queries they select, because a client that hard-coded
 * them would drift from the questions they stand for.
 *
 * WHY TILES. The old cache was viewport-shaped, so every pan was a box nobody had ever asked for
 * and therefore a miss. Tiles are a fixed grid — the same geographic quadtree as the rest of the
 * project — so panning re-uses whole cells and the cache is bounded and shareable.
 *
 * WHY ONE AT A TIME. A screenful can be nine tiles and Overpass is a shared service. Nine at once
 * is how a public mirror decides it has heard enough from you; and the tiles nearest the middle of
 * the screen are fetched first, so what you are looking at fills in before its corners.
 */
let planReq: AbortController | null = null
let loading = 0
/** why the map could not load what belongs on screen, in the service's words */
let roadsOff: string | null = null
/** too far out for any layer: not a fault, but worth saying */
let farOut = false
/** What the last tile fetch did, for the Explore panel to report. */
let lastRoads: { count: number; cache: string; upstream: string | null; layer: string } | null = null
/** Tiles already held or in flight, so a re-plan after a small pan asks for nothing new. */
const tileState = new Map<string, 'live' | 'done'>()

/**
 * A tile's identity includes the QUESTION it answered, not just where it is.
 *
 * `major` is motorway+trunk below zoom 9 and adds primary above it, and the server's cache file
 * has always keyed on that. The client's key did not, so a tile fetched at zoom 9 stayed in the
 * map, was drawn unchanged at zoom 8 beside neighbours that had answered a different question, and
 * `tileState.has(key)` stopped it ever being re-asked at the right one. That is why primary road
 * numbers appeared on a motorways-only view of Northern Italy and why road density jumped from
 * tile to tile (Rich, 2026-09-27).
 */
const tileKey = (layer: string, t: { z: number; x: number; y: number }, variant = '') => `${layer}/${variant}/${t.z}/${t.x}/${t.y}`

/**
 * Drop tiles that are far outside the view.
 *
 * Without this, an afternoon of panning across Europe is every tile ever fetched held in memory and
 * re-drawn every frame. Keeps what intersects a box three times the viewport, which is generous
 * enough that a pan back does not re-fetch.
 */
function pruneTiles(bbox: Box) {
  const padLat = (bbox.north - bbox.south) * 1.5
  const padLon = (bbox.east - bbox.west) * 1.5
  const keep = { south: bbox.south - padLat, north: bbox.north + padLat, west: bbox.west - padLon, east: bbox.east + padLon }
  for (const [key, t] of map.tiles) {
    const b = t.bounds
    if (b.south > keep.north || b.north < keep.south || b.west > keep.east || b.east < keep.west) {
      map.tiles.delete(key)
      tileState.delete(key)
    }
  }
}

/** The basemap: fetched once, then local for ever. Borders and world cities. */
let basemapDone = false
let basemapNote: string | null = null
async function ensureBasemap() {
  if (basemapDone) return
  basemapDone = true
  const [borders, cities] = await Promise.allSettled([api.borders(), api.cities()])
  if (borders.status === 'fulfilled') {
    map.borders = borders.value.features ?? []
    // said in the panel, where it can be read again, and only where outlines would be the picture
    basemapNote = map.borders.length ? null : (borders.value.note ?? null)
  }
  // a service with the basemap turned off answers with a note and no list
  if (cities.status === 'fulfilled') map.worldCities = cities.value.cities ?? []
  map.draw()
}

async function loadLayers(bbox: Box, zoom: number) {
  void ensureBasemap()
  pruneTiles(bbox)
  planReq?.abort()
  const mine = new AbortController()
  planReq = mine
  let plan
  try {
    plan = (await api.plan(bbox, zoom, mine.signal)).plan
  } catch (e) {
    if ((e as Error).name !== 'AbortError') {
      roadsOff = (e as Error).message
      if (at('explore')) renderExplore()
    }
    return
  }
  roadsOff = null
  farOut = !plan.length
  // Always, even when the plan is empty: at world zoom nothing loads, and without this the panel
  // kept whatever numbers it had when the last tile landed — it read "zoom 15" over Europe.
  if (at('explore')) renderExplore()
  const wanted = new Set<string>()
  for (const layer of plan) for (const t of layer.tiles) wanted.add(tileKey(layer.layer, t))
  // what each layer is asking at this zoom, so the map draws that variant's tiles (map.itemsOf)
  for (const layer of plan) if (layer.variant) map.variants.set(layer.layer, layer.variant)
  map.draw()

  /*
   * A LAYER'S TILES GO TOGETHER, NOT ONE AFTER ANOTHER.
   *
   * This awaited each tile in turn, and the server ran one at a time per layer on top of that. A
   * Northern Italy view is six motorway tiles at fifteen seconds each, so the two serialisations
   * multiplied into a minute and a half of a browser waiting on a server that was idle for most
   * of it. The server has lanes now; this stops holding them shut.
   *
   * Layers still go in order, because the plan is ordered by what matters — a road layer arriving
   * before the place names is the right way round, and a screen that fills in that order reads as
   * progress rather than as a flicker.
   */
  for (const layer of plan) {
    const want = layer.tiles.filter((t) => !tileState.has(tileKey(layer.layer, t, layer.variant)))
    if (!want.length) continue
    await Promise.all(
      want.map(async (t) => {
        const key = tileKey(layer.layer, t, layer.variant)
        tileState.set(key, 'live')
        loading++
        if (at('explore')) renderExplore()
        try {
          // the plan's own signal, so a pan ABORTS the tiles it superseded instead of leaving
          // them to finish into a view nobody is looking at any more
          const doc = await api.tile(layer.layer, t, zoom, mine?.signal)
          map.tiles.set(key, doc)
          tileState.set(key, 'done')
          lastRoads = { count: doc.items.length, cache: doc.cache, upstream: doc.upstream, layer: layer.layer }
          if (doc.provisional && doc.note) toast(doc.note, 'warn', 8000)
          if (layer.layer === 'roads') syncDetail()
          map.draw()
        } catch (e) {
          tileState.delete(key)
          if ((e as Error).name !== 'AbortError') roadsOff = (e as Error).message
        } finally {
          loading--
          if (at('explore')) renderExplore()
        }
      }),
    )
    // A newer viewport has superseded this plan; stop working through a stale one.
    if (planReq !== mine) return
  }
  void wanted
}

/**
 * The detail layer, in the shape the Define panel needs.
 *
 * `roads` tiles carry the same records the old single-box fetch produced, so everything downstream
 * — picking a road, counting what a boundary holds — reads one array and does not know it is now
 * assembled from tiles.
 */
function detailWays(): Way[] {
  // Out of the detail band there is nothing to hand the rest of the app: the Define panel counts
  // what a boundary holds, and counting tiles left over from three zoom levels ago is worse than
  // counting nothing.
  if (!map.inBand('roads')) return []
  const seen = new Set<number>()
  const out: Way[] = []
  for (const t of map.tiles.values()) {
    if (t.layer !== 'roads') continue
    for (const w of t.items as Way[]) {
      // A way crossing a tile edge is in both tiles; the bake dedupes by id and so must this.
      if (seen.has(w.id)) continue
      seen.add(w.id)
      out.push(w)
    }
  }
  return out
}

/**
 * Keep `map.ways` — the detail layer everything downstream reads — in step with the tiles.
 *
 * Called BEFORE the load as well as after each tile, and that is the point: at zoom 10 the plan
 * contains `places` and `major`, whose tiles can take a minute each against a public mirror, and
 * the detail band is long gone. Updating only after the whole load resolved meant the map went on
 * drawing 59 474 street segments from three zoom levels ago for as long as the fetch took.
 */
function syncDetail() {
  const next = detailWays()
  if (next.length !== map.ways.length) {
    map.ways = next
    map.draw()
  }
}

async function loadRoads(bbox: Box, zoom: number) {
  syncDetail()
  await loadLayers(bbox, zoom)
  syncDetail()
}

/* ---- panels -------------------------------------------------------------------------------- */

const logs = new LogView()
/** a world (or several) to Cloudflare: R2 for the data, a Worker for the app (deploy.ts) */
const deployPanel = new DeployPanel({ host: side('deploy'), logs, world: () => selected })
/**
 * THE ASSET LIBRARY IS A TAB, not a dialog over the map.
 *
 * Rich, 2026-09-28: "No reason to have the map visible, no reason to have place buttons - this
 * should really just be the catalog and materials and service form taking up the whole area in
 * tabs... The assets area really needs to focus on the assets and materials."
 *
 * So it takes `#assets`, the same full-width box the code editor takes, and the Place mode is
 * where placing happens — its palette is the roster now.
 */
const assets = new AssetCatalog({
  host: document.getElementById('assets')!,
  world: () => selected,
  // the physics lane's Dynamics group, on the items that are vehicles (src/ui/vehicles.ts)
  extensions: [
    vehicleTypesExtension({ world: () => selected }), vehicleExtension(), actorExtension(), weaponExtension(), trafficExtension(),
    // what the selected world wears for its signs, signals, poles, gates and markers (src/fixtures.ts)
    fixturesExtension({
      slug: () => selected,
      current: () => (selected ? readFixtures(selected) : Promise.resolve({ version: 1 as const, choices: {} })),
      save: async (doc) => { if (!selected) throw new Error('no world selected'); await saveFixtures(selected, doc) },
    }),
    // the sound bank, slot by slot, with a Listen on everything (src/editor/library/sounds.ts)
    soundsExtension(),
    // which materials each class of building is drawn from, shared or this world's (buildingclasses.ts)
    buildingsExtension({ world: () => selected }),
  ],
  /*
   * PLACEABLE IS A TICK BOX, not a second screen.
   *
   * The world's placeable catalog is this volume's (`/api/catalog`), which is why this is wired
   * here and not inside the library: the viewer has a library too and no catalog to add to.
   */
  placeable: {
    listed: async () => new Map((await api.catalog()).assets.map((a) => [a.id, a])),
    add: async (entry) => { await api.mergeCatalog([entry]) },
    remove: async (id) => { await api.unlistAsset(id) },
  },
})

const define = new DefinePanel({
  map,
  host: inspector,
  onSaved: async (w) => {
    selected = w.slug
    await refreshWorlds()
    setMode('world')
    setStep('bake')
  },
  onDirty: (d) => setDirty(d, 'area'),
  worlds: () => worlds,
  selected: () => selected,
  onImported: async () => {
    await refreshWorlds()
    renderWorldSelect()
    renderPanel()
  },
  onDeleted: worldDeleted,
})

/** One unsaved mark for the whole bar, naming what is unsaved: two panels can both be editing. */
const unsaved = new Set<string>()
function setDirty(d: boolean, what = 'changes') {
  if (d) unsaved.add(what)
  else unsaved.delete(what)
  dirty = unsaved.size > 0
  dirtyEl.classList.toggle('on', dirty)
  dirtyEl.textContent = dirty ? `Unsaved ${[...unsaved].join(' and ')}` : ''
}

/** Ask before a drawn area is thrown away. True when there is nothing to lose, or they said so. */
async function leaveArea(): Promise<boolean> {
  if (!unsaved.has('area')) return true
  const yes = await confirm({
    title: 'Leave without saving?',
    message: 'The area on the map has changes that are not saved. They will be lost.',
    ok: 'Leave without saving',
    danger: true,
  })
  if (yes) setDirty(false, 'area')
  return yes
}

async function worldDeleted(slug: string) {
  if (selected === slug) selected = null
  define.clear()
  await refreshWorlds()
  rememberNav()
  renderSteps()
  renderPanel()
}

/** The world list changed behind this page. A form with edits in it is left alone. */
function worldsMoved() {
  renderSteps()
  if (at('define') && unsaved.has('area')) return
  if (at('define')) {
    const w = worlds.find((x) => x.slug === selected)
    if (w && w.source !== 'bake-only') define.load(w)
    return
  }
  if (mode === 'world') renderPanel()
}

const runsPanel = new RunsPanel({
  host: inspector,
  logs,
  worlds: () => worlds,
  selected: () => selected,
  onFinished: () => void refreshWorlds().then(renderSteps),
  refreshWorlds,
  onPlace: () => setMode('place'),
  onDefine: () => void newWorld(),
})

/* ---- chrome -------------------------------------------------------------------------------- */

const bar = el('header', 'topbar')
const rail = buildRail((m) => setMode(m))
const dirtyEl = el('span', 'dirty')
dirtyEl.setAttribute('role', 'status')
const worldSel = el('div', 'topbar-site')
const mapTools = el('div', 'map-tools')
const searchBox = el('div', 'search')
const searchInput = el('input', 'input wide')
const searchResults = el('div', 'search-results')

/*
 * THE BAR IS WHICH WORLD, AND HOW TO GET ANYWHERE. The screens are the rail on the left
 * (frame.ts); what is true of this installation is the Settings button. Finding a place is a thing
 * you do to the map, so its box is on the map.
 */
function buildBar() {
  const find = el('button', 'cmd-button')
  find.type = 'button'
  find.title = 'Go to any screen, world or action'
  find.append(icon('magnifying-glass', 15), el('span', '', 'Search or jump to…'), el('kbd', '', /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K'))
  find.onclick = openPalette
  bar.append(
    worldSel,
    el('div', 'topbar-spacer'),
    dirtyEl,
    find,
    button({ icon: 'cog-6-tooth', title: 'Settings', variant: 'ghost', onClick: () => openSettings() }),
    meButton,
  )
  document.body.append(bar, rail.root)
  measureBar()

  searchInput.type = 'search'
  searchInput.placeholder = 'Find a place, or type “lat, lon”'
  searchInput.setAttribute('aria-label', 'Find a place on the map')
  const wrap = el('label', 'search-field')
  wrap.append(icon('map-pin', 15), searchInput, el('kbd', '', '/'))
  searchBox.append(wrap, searchResults)
  const zoom = (by: number) => map.flyTo(map.centre, Math.max(2, Math.min(19, map.zoom + by)))
  const buttons = el('div', 'map-zoom')
  buttons.append(
    button({ icon: 'plus', title: 'Zoom in', variant: 'ghost', onClick: () => zoom(1) }),
    button({ icon: 'minus', title: 'Zoom out', variant: 'ghost', onClick: () => zoom(-1) }),
    button({
      icon: 'viewfinder-circle',
      title: 'Show the whole world area',
      variant: 'ghost',
      onClick: () => {
        const w = worlds.find((x) => x.slug === selected)
        if (w && Number.isFinite(w.lat)) map.flyTo({ lat: w.lat, lon: w.lon }, zoomFor(w.radius_m))
        else toast('Choose a world first')
      },
    }),
  )
  mapTools.append(searchBox, buttons)
  document.body.append(mapTools)

  let t = 0
  searchInput.addEventListener('input', () => {
    clearTimeout(t)
    t = window.setTimeout(() => void search(searchInput.value), 300)
  })
  // the arrow keys walk the results, and Enter takes the first
  mapTools.addEventListener('keydown', (e) => {
    const rows = [...searchResults.querySelectorAll<HTMLElement>('.search-row')]
    if (e.key === 'Escape') {
      searchResults.replaceChildren()
      searchInput.blur()
    } else if (e.key === 'Enter' && e.target === searchInput) {
      rows[0]?.click()
    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && rows.length) {
      e.preventDefault()
      const stops = [searchInput, ...rows]
      stops[(stops.indexOf(document.activeElement as HTMLInputElement) + (e.key === 'ArrowDown' ? 1 : -1) + stops.length) % stops.length].focus()
    }
  })
  addEventListener('pointerdown', (e) => { if (!searchBox.contains(e.target as Node)) searchResults.replaceChildren() })
}

/** Who is signed in. Null until the service has said, and in a build with no service behind it. */
let who: Who | null = null
const meButton = button({
  icon: 'user',
  title: 'Your account',
  variant: 'ghost',
  onClick: () => {
    const at = meButton.getBoundingClientRect()
    contextMenu({ x: at.right, y: at.bottom + 4 }, [
      { label: `${who?.user?.username}: account and password`, icon: 'user', onPick: () => openSettings('account') },
      'separator',
      { label: 'Sign out', icon: 'lock-closed', onPick: () => void signOut().catch((e: Error) => toast(e.message, 'warn', 6000)) },
    ])
  },
})
meButton.hidden = true
watchSession()
const knowMe = whoAmI().then((w) => {
  who = w
  meButton.hidden = !w.user || w.off
  if (w.user) meButton.title = `Signed in as ${w.user.username}`
}, () => {})

/** Every screen, every world and the things you can do from here, for the command palette. */
function commands(): Command[] {
  const w = worlds.find((x) => x.slug === selected)
  const out: Command[] = SCREENS.map((s, i) => ({ label: s.label, group: 'Go to', hint: s.hint, icon: s.icon, key: String(i + 1), run: () => setMode(s.mode) }))
  const step = (s: Step) => () => { setMode('world'); setStep(s) }
  out.push(
    { label: 'New world', group: 'World', hint: 'Draw an area on the map', icon: 'plus', key: 'N', run: () => void newWorld() },
    { label: 'Explore the map', group: 'World', icon: 'map', run: step('explore') },
  )
  if (w) {
    out.push(
      { label: `Change the area of ${worldName(w)}`, group: 'World', hint: 'Define', icon: 'pencil-square', run: step('define') },
      { label: `${w.baked ? 'Bake, download or upload' : 'Bake'} ${worldName(w)}`, group: 'World', hint: 'Bake, runs and logs', icon: 'play', run: step('bake') },
    )
    if (w.baked) out.push({ label: `Drive ${worldName(w)}`, group: 'World', hint: 'Open it in the game', icon: 'play', run: () => { location.href = `/index.html${gameHash({ slug: w.slug })}` } })
  }
  out.push(
    { label: 'Map data', group: 'World', hint: 'OpenStreetMap coverage: which regions are held, and adding one', icon: 'globe-alt', run: () => openOsmData(logs) },
    { label: 'Check the map servers', group: 'World', hint: 'Overpass status', icon: 'server-stack', run: () => void showOverpass() },
    { label: 'Git and large files', group: 'Settings', icon: 'cloud-arrow-up', run: () => openSettings('git') },
    { label: 'Agent and MCP', group: 'Settings', hint: 'Connect a coding agent to this editor', icon: 'sparkles', run: () => openSettings('agent') },
    { label: 'Appearance', group: 'Settings', hint: 'Light or dark', icon: 'eye', run: () => openSettings('look') },
    { label: 'Services', group: 'Settings', hint: 'Map servers, storage, keys', icon: 'server-stack', run: () => openSettings('services') },
    { label: 'Your account', group: 'Settings', hint: 'Password, sign out', icon: 'user', run: () => openSettings('account') },
    ...(runsUsers() ? [{ label: 'Users', group: 'Settings', hint: 'Who may use this editor', icon: 'user' as const, run: () => openSettings('users') }] : []),
    { label: document.documentElement.dataset.theme === 'light' ? 'Use the dark theme' : 'Use the light theme', group: 'Settings', icon: 'sun', run: () => setTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light') },
  )
  for (const x of worlds) out.push({ label: worldName(x), group: 'Open a world', hint: `${x.slug} · ${x.baked ? 'baked' : 'not baked'}`, icon: 'map-pin', run: () => void chooseWorld(x.slug) })
  return out
}
const openPalette = () => commandPalette(commands)

/**
 * Publish the bar's REAL height as `--we-bar-h`, and keep it published.
 *
 * `--bar-h` is a 50px token and tokens.css itself says the bar's height is content-driven — it was
 * raised from 46 to 50 once already for exactly this reason. This bar carries a search field and a
 * two-line world button and measures 63, so the map, sized off the token, spent its first thirteen
 * pixels underneath the bar. A ResizeObserver rather than a one-off read: the world button grows a
 * second line when a world is selected, and the bar is shorter at phone width.
 */
function measureBar() {
  const apply = () => document.documentElement.style.setProperty('--we-bar-h', `${Math.ceil(bar.getBoundingClientRect().height)}px`)
  apply()
  new ResizeObserver(() => {
    apply()
    map.draw()
  }).observe(bar)
}

/**
 * Search: a coordinate if it looks like one, otherwise a place name in our own extract.
 *
 * The coordinate case first, and not as a fallback, because "39.004, -76.683" is how anyone with a
 * fix in their hand arrives here and it must never go to Overpass to be told there is no town of
 * that name. Nominatim is deliberately not used: a third-party geocoder has a usage policy, may
 * have no route from this pod, and our extract already knows every `place` node in the region it
 * covers — which is the only region a bake can succeed in anyway.
 */
async function search(q: string) {
  searchResults.replaceChildren()
  const text = q.trim()
  if (!text) return
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(text)
  if (m) {
    const lat = Number(m[1])
    const lon = Number(m[2])
    if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
      map.flyTo({ lat, lon }, Math.max(map.zoom, 15))
      return
    }
  }
  searchResults.append(el('p', 'search-empty', 'Searching…'))
  try {
    const { places } = await api.search(text)
    if (searchInput.value.trim() !== text) return // an answer to letters that have since changed
    searchResults.replaceChildren()
    if (!places.length) {
      searchResults.append(el('p', 'search-empty', 'No place by that name. You can type a position as “lat, lon”.'))
      return
    }
    for (const p of places.slice(0, 10)) {
      const b = el('button', 'search-row')
      const t = el('span', 'search-text')
      t.append(el('span', 'search-name', p.short), el('span', 'search-where', p.name.split(',').slice(1, 4).join(',').trim()))
      b.append(t, el('span', 'search-kind', p.kind))
      b.onclick = () => {
        frame(p)
        searchResults.replaceChildren()
        searchInput.value = p.short
      }
      searchResults.append(b)
    }
  } catch (e) {
    searchResults.replaceChildren(el('p', 'search-empty', `The search did not work: ${(e as Error).message}`))
  }
}

/**
 * Put a search result on screen at the size of the thing it is.
 *
 * A country, a region and a mountain pass are all "a place", and dropping a pin at street zoom for
 * all three is why the old search was useless for exploring: you asked for Italy and got a car
 * park in Rome. Nominatim returns the extent, so this frames it and lets the zoom fall out of how
 * big the thing actually is.
 */
function frame(p: { lat: number; lon: number; bbox: { south: number; west: number; north: number; east: number } | null }) {
  if (!p.bbox) return map.flyTo({ lat: p.lat, lon: p.lon }, Math.max(map.zoom, 13))
  const spanLat = Math.max(1e-4, p.bbox.north - p.bbox.south)
  const spanLon = Math.max(1e-4, p.bbox.east - p.bbox.west)
  const r = map.canvasSize
  // The zoom at which the extent fills the canvas, minus a margin, clamped to the map's range.
  const zLat = Math.log2((r.h * 180) / (spanLat * 256))
  const zLon = Math.log2((r.w * 360) / (spanLon * 256))
  const zoom = Math.max(2, Math.min(17, Math.min(zLat, zLon) - 0.25))
  map.flyTo({ lat: (p.bbox.north + p.bbox.south) / 2, lon: (p.bbox.east + p.bbox.west) / 2 }, zoom)
}

/**
 * Settings: everything that is true of this installation rather than of a world.
 *
 * A dialog and not a ninth mode, because none of it is a place you work — you come, change a
 * thing, and go back to what you were doing. A mode would have thrown your panel away to show you
 * a remote URL.
 */
let settingsDialog: Dialog | null = null
let settingsTabs: Tabs | null = null
let gitPanel: GitPanel | null = null
/** the pages of Settings that are an administrator's; the service refuses the rest either way */
const runsUsers = () => who?.user?.role === 'admin' && !who.off
function openSettings(tab?: 'git' | 'agent' | 'look' | 'services' | 'account' | 'users') {
  if (!settingsDialog) {
    settingsDialog = new Dialog({ title: 'Settings', icon: 'cog-6-tooth', size: 'lg', movable: true })
    settingsTabs = new Tabs([
        { id: 'look', label: 'Appearance', icon: 'eye', build: (h) => buildAppearance(h) },
        {
          id: 'services',
          label: 'Services',
          icon: 'server-stack',
          // EDITABLE, not a readout: every external service is settable here as well as from the
          // environment, with each value saying where it came from (settingspanel.ts)
          build: (h) => {
            const reach = el('div', 'settings-reach')
            const form = el('div', 'settings-form')
            h.append(reach, form)
            void buildReach(reach, () => openOsmData(logs))
            buildSettings(form)
          },
        },
        { id: 'account', label: 'Account', icon: 'user', build: (h) => buildAccount(h) },
        ...(runsUsers() ? [{ id: 'users', label: 'Users', icon: 'user' as const, build: (h: HTMLElement) => buildUsers(h, who?.user?.id ?? null) }] : []),
        ...(who?.user?.role === 'user' ? [] : [{
          id: 'git',
          label: 'Git',
          icon: 'document-duplicate' as const,
          build: (h: HTMLElement) => {
            gitPanel = new GitPanel({ host: h, refresh: () => void gitPanel?.load() })
            void gitPanel.load()
          },
        }]),
        { id: 'agent', label: 'Agent', icon: 'sparkles', build: (h) => buildAgentSettings(h) },
      ])
    settingsDialog.body.append(settingsTabs.root)
  }
  if (tab) settingsTabs?.show(tab)
  settingsDialog.open()
  void gitPanel?.load()
}

/**
 * The agent, in Settings. The whole surface — the terminal on the left, and on the right the
 * platform credential, the picker, the session and the MCP section the `agentmcp` lane hung on
 * `extraSections`. It was the seventh tab of the bar until 2026-09-30, and it never belonged
 * there: the bar is the pipeline for making a world, and the agent is a client of it.
 *
 * Built once (Tabs builds lazily) and kept: the panel draws into its two hosts on every `render`,
 * and a session survives the dialog closing exactly as it survived leaving the tab.
 */
function buildAgentSettings(host: HTMLElement) {
  const wrap = el('div', 'agent-settings')
  wrap.append(agentHost, agentSide)
  host.append(wrap)
  void agentPanel.render()
}

function buildAppearance(host: HTMLElement) {
  host.append(
    select({
      label: 'Theme',
      value: (localStorage.getItem('piedmont.theme') as 'dark' | 'light') ?? 'dark',
      options: [
        { value: 'dark', label: 'Dark' },
        { value: 'light', label: 'Light' },
      ],
      onChange: setTheme,
    }),
  )
}

function setTheme(v: 'dark' | 'light') {
  document.documentElement.dataset.theme = v
  try {
    localStorage.setItem('piedmont.theme', v)
  } catch {
    /* a private window has no storage; the theme still applies for this session */
  }
  map.draw()
}

/** Which world this page is about, what state it is in, and the way into the game. */
function renderWorldSelect() {
  const w = worlds.find((x) => x.slug === selected)
  const b = el('button', 'site-button')
  b.type = 'button'
  b.setAttribute('aria-haspopup', 'dialog')
  b.setAttribute('aria-expanded', 'false')
  b.title = 'Choose a world'
  b.append(icon('map-pin', 16), el('span', 'site-name', w ? worldName(w) : selected === null && at('define') ? 'New world' : 'Choose a world'))
  if (w) b.append(worldBadge(w))
  b.append(icon('chevron-down', 14))
  b.onclick = () => openWorldPicker(b, {
    worlds,
    selected,
    onPick: (slug) => void chooseWorld(slug),
    onNew: () => void newWorld(),
    extra: (close) => worldMenuTransfer({
      selected: () => selected,
      worlds: () => worlds,
      reload: async () => { await refreshWorlds(); worldsMoved() },
    }, close),
  })
  // It opens in place, carrying the world, so the browser's own back button returns you here.
  const drive = button({
    label: 'Drive',
    icon: 'play',
    title: w?.baked ? `Drive ${worldName(w)} in the game` : w ? 'Bake it first' : 'Choose a world first',
    disabled: !w?.baked,
    onClick: () => { if (w?.baked) location.href = `/index.html${gameHash({ slug: w.slug })}` },
  })
  drive.classList.add('drive')
  worldSel.replaceChildren(b, drive)
}

/** A person choosing a world: the same as `selectWorld`, once unsaved edits are dealt with. */
async function chooseWorld(slug: string) {
  if (slug !== selected && !(await leaveArea())) return
  selectWorld(slug)
}

/**
 * Point the whole page at a world: the map, the panel, and whichever mode is showing.
 *
 * One function, called by the picker and by `__we.select`, because "choose a world" now means
 * four things at once — fly the map there, draw its extent, re-render the panel, and tell the
 * Place mode to load that bake. Two code paths for that is how the picker and the 3D scene end up
 * looking at different places.
 */
function selectWorld(slug: string) {
  const w = worlds.find((x) => x.slug === slug)
  if (!w) return
  selected = slug
  // its own vehicles, for whatever offers one to choose
  void openWorldVehicles(slug)
  rememberNav()
  renderWorldSelect()
  renderSteps()
  if (Number.isFinite(w.lat)) {
    map.flyTo({ lat: w.lat, lon: w.lon }, zoomFor(w.radius_m))
    // the form follows the picker, or its Save would write the last world's shape over this one's
    if (define.showing() !== slug) define.open(w)
  } else define.clear()
  map.mode = at('define') ? define.mapMode() : 'pan'
  drawOthers()
  map.draw()
  renderPanel()
}

/* ---- modes --------------------------------------------------------------------------------- */

function setMode(m: Mode) {
  if (mode === 'world' && step === 'bake') runsPanel.stop()
  if (mode === 'assets') assets.stop() // a preview spinning for nobody
  // NOT shellPanel.stop(): a machine with a Pyodide in it takes fifteen seconds to come back, and
  // leaving the tab to look something up must not cost that
  // NOT splatsPanel.stop(): leaving the tab must not abort a forty-gigabyte upload
  if (mode === 'place' && m !== 'place') siteEditor?.setActive(false)
  mode = m
  rememberNav()
  rail.set(m)
  document.body.dataset.mode = m
  showSiteEditor(m === 'place')
  // one pane, three things that want it: the map, the Place scene, and the code surface the
  // Program and Shell modes share
  showCode(m === 'program' || m === 'shell')
  showAssets(m === 'assets')
  mapTools.hidden = m !== 'world'
  // Define says what a click does: draw a shape, or choose a road
  map.mode = at('define') ? define.mapMode() : 'pan'
  renderWorldSelect()
  renderSteps()
  renderPanel()
}

/**
 * Move between the stages of making a world.
 *
 * Separate from `setMode` because they are separate questions — "what am I working on" and "how
 * far along am I" — and because the panels have per-stage teardown that a mode switch does not
 * want to repeat. A stage switch is cheap; it must stay cheap, since the point of putting them in
 * one place is that you bounce between them.
 */
function setStep(s: Step) {
  if (step === 'bake' && s !== 'bake') runsPanel.stop()
  step = s
  rememberNav()
  map.mode = at('define') ? define.mapMode() : 'pan'
  renderWorldSelect()
  renderSteps()
  renderPanel()
}

/* ---- the world wizard ------------------------------------------------------------------------
   Four stages of one job, with their state on them.

   A plain tab strip would have been the smaller change, but it would not have answered the
   question the old top bar could not answer either: WHICH ONE FIRST. So each stage says whether
   it is done for the world you have selected — a tick on Define when there is a boundary, a tick
   on Bake when there is a bake — and the strip reads as progress rather than as four alternatives.

   Every stage stays clickable regardless. Rich asked to "bounce between them", and a wizard that
   refuses to show you the next screen until you have finished this one is the reason people hate
   wizards; the state is information, not a gate. */

const STEP_LABEL: Record<Step, { label: string; icon: IconName; hint: string }> = {
  explore: { label: 'Explore', icon: 'map', hint: 'Look around the map' },
  define: { label: 'Define', icon: 'pencil-square', hint: 'Draw its area and name it' },
  bake: { label: 'Bake', icon: 'play', hint: 'Build it, watch it, move it' },
}

/** Done, for the world in the picker. Unknowable without one, which is itself worth showing. */
function stepDone(s: Step): boolean {
  const w = worlds.find((x) => x.slug === selected)
  if (!w) return false
  if (s === 'define') return !!w.boundary?.length || Number.isFinite(w.radius_m) || w.source === 'bake-only'
  if (s === 'bake') return !!w.baked
  return false
}

function renderSteps() {
  const host = document.getElementById('steps')
  if (!host) return
  host.hidden = mode !== 'world'
  if (mode !== 'world') return
  host.replaceChildren()
  const strip = el('div', 'tab-strip steps')
  strip.setAttribute('role', 'tablist')
  strip.setAttribute('aria-label', 'Steps to make a world')
  for (const s of STEPS) {
    const b = el('button', `tab${step === s ? ' on' : ''}${stepDone(s) ? ' done' : ''}`)
    b.type = 'button'
    b.setAttribute('role', 'tab')
    b.dataset.step = s
    b.setAttribute('aria-selected', String(step === s))
    b.append(icon(stepDone(s) ? 'check' : STEP_LABEL[s].icon, 16), el('span', '', STEP_LABEL[s].label))
    b.title = STEP_LABEL[s].hint
    b.onclick = () => setStep(s)
    strip.append(b)
  }
  host.append(strip)
}

/**
 * Keep where you are, in the URL and in this browser.
 *
 * `replaceState`, not `pushState`: switching tabs is not navigating, and forty tab switches should
 * not be forty presses of the back button to leave the page. Guarded on `booted` so the restore
 * itself does not immediately write back a half-built state.
 */
function rememberNav() {
  if (!booted) return
  // the step only travels with the mode that has steps, so a link to the Assets library does not
  // carry an opinion about which stage of world-building the sender happened to be on
  const nav = { mode, step: mode === 'world' ? step : null, world: selected }
  saveNav(nav)
  history.replaceState(null, '', toUrl(location.search, nav))
}

/** Swap the program editor in and out. Same pane as the map and the Place scene, one at a time. */
function showAssets(on: boolean) {
  const pane = document.getElementById('assets')
  if (pane) pane.hidden = !on
  const mapCanvas = document.querySelector<HTMLCanvasElement>('#map')
  if (mapCanvas && (on || mode !== 'place')) mapCanvas.hidden = on
  // the inspector too: nothing in the world panel helps while you are working on a texture
  const aside = document.querySelector<HTMLElement>('.inspector')
  if (aside) aside.hidden = on
  const readout = document.getElementById('readout')
  if (readout && on) readout.hidden = true
}

function showCode(on: boolean) {
  const code = document.getElementById('code')
  const mapCanvas = document.querySelector<HTMLCanvasElement>('#map')
  if (code) code.hidden = !on
  // and which of the three panes inside it. Hidden rather than removed, so a panel keeps its DOM
  // — see `pane`.
  for (const p of codePane.querySelectorAll<HTMLElement>(':scope > [data-pane]')) p.hidden = !on || p.dataset.pane !== mode
  // only the Place mode may hide the map as well; this must not un-hide it on the way out of a
  // mode that was never showing it
  if (mapCanvas && (on || mode !== 'place')) mapCanvas.hidden = on
  const title = document.getElementById('panel-title')
  if (title && on) title.textContent = screenTitle()
  const readout = document.getElementById('readout')
  if (readout) readout.hidden = on || readout.hidden
}

const screenTitle = () => SCREENS.find((s) => s.mode === mode)?.label ?? 'World'

/** Swap the 3D scene and its chrome in and out. The map keeps its own canvas either way. */
function showSiteEditor(on: boolean) {
  const gl = document.querySelector<HTMLCanvasElement>('#gl')
  const mapCanvas = document.querySelector<HTMLCanvasElement>('#map')
  if (gl) gl.hidden = !on
  if (mapCanvas) mapCanvas.hidden = on
  for (const id of ['se-rail', 'se-inspector', 'se-actions']) {
    const n = document.getElementById(id)
    if (n) n.hidden = !on
  }
  showSide(mode)
  if (on) inspector.hidden = true
  const title = document.getElementById('panel-title')
  if (title) title.textContent = screenTitle()
  const readout = document.getElementById('readout')
  if (readout) readout.hidden = on
}

function renderPanel() {
  if (mode === 'place') {
    // Needs a BAKED world: there is nothing to stand on otherwise.
    const w = worlds.find((x) => x.slug === selected)
    if (!w?.baked) {
      showSiteEditor(false)
      inspector.replaceChildren(emptyState({
        icon: 'cube',
        title: w ? `${worldName(w)} is not baked yet` : 'No world chosen',
        text: w ? 'You can place things in a world once it has been baked.' : 'Choose a baked world in the bar above.',
        actions: w ? [button({ label: 'Go to Bake', icon: 'play', variant: 'primary', onClick: () => { setMode('world'); setStep('bake') } })] : [],
      }))
      return
    }
    void siteEditorFor(w.slug)
      .then((se) => {
        // the load takes seconds; if Place was left (or another world picked) meanwhile, the
        // 3D editor must not wake up under the map
        if (mode !== 'place' || selected !== w.slug) return
        se.setActive(true)
        // the editor refused the switch (unsaved edits, kept): the picker follows the editor
        const shown = se.currentSite()
        if (shown && shown !== selected && worlds.some((x) => x.slug === shown)) selectWorld(shown)
      })
      .catch((e) => {
        showSiteEditor(false)
        toast(`The Place screen could not open: ${(e as Error).message}`, 'danger', 8000)
      })
    return
  }
  if (mode === 'program') {
    void programPanel.render()
    return
  }
  if (mode === 'shell') {
    void shellPanel.render()
    return
  }
  if (mode === 'stage') {
    void stagePanel.load()
  } else if (mode === 'assets') {
    void assets.open()
  } else if (mode === 'splats') {
    void splatsPanel.load()
  } else if (mode === 'deploy') {
    void deployPanel.load()
  } else if (at('define')) {
    void define.loadSurfaces()
    const w = worlds.find((x) => x.slug === selected)
    if (w?.source === 'bake-only') renderBakeOnly(w)
    // the form follows the picker: only edits to THIS world are carried between the steps
    else if (w && (define.showing() !== w.slug || !define.preview)) {
      // edits in hand are kept; anything else is what is on file
      if (define.showing() === w.slug && unsaved.has('area')) define.render()
      else define.load(w)
    }
    else if (!w && define.showing()) define.fresh()
    else define.render()
  } else if (at('bake')) {
    runsPanel.render()
    runsPanel.start()
  } else {
    renderExplore()
  }
}

/** A world that arrived already baked has no drawn area, so there is nothing here to edit. */
function renderBakeOnly(w: World) {
  map.mode = 'pan'
  inspector.replaceChildren(
    emptyState({
      icon: 'map',
      title: `${worldName(w)} came already baked`,
      text: 'Its area was not brought along, so it cannot be changed or baked again here. Everything else works.',
      actions: [
        button({ label: 'Edit what is in it', icon: 'cube', variant: 'primary', onClick: () => setMode('place') }),
        button({ label: 'Draw a new world', icon: 'plus', onClick: () => void newWorld() }),
      ],
    }),
    deleteGroup(w, worldDeleted),
  )
}

/**
 * Explore: the world you have chosen, a way to start another, and what the map is showing.
 *
 * An empty map has several causes: too far out, still loading, a map server that is down, or
 * nothing there. Each says which it is, in words. The exact numbers are under Details, closed.
 */
let mapSlot: HTMLElement | null = null
let exploreKey = ''
function renderExplore() {
  const w = worlds.find((x) => x.slug === selected)
  const key = JSON.stringify([w, worlds.length])
  // tiles land many times a second: only the part about the map is redrawn for them
  if (mapSlot?.isConnected && key === exploreKey) { drawMapState(mapSlot); return }
  exploreKey = key
  const parts: HTMLElement[] = []
  if (w) {
    const card = el('div', 'card world-card')
    const head = el('div', 'world-card-head')
    head.append(el('span', 'card-title', worldName(w)), worldBadge(w))
    card.append(head)
    const facts = [worldSize(w), w.note].filter(Boolean).join('. ')
    if (facts) card.append(el('p', 'card-note', facts))
    const acts = el('div', 'panel-actions')
    if (w.baked) acts.append(button({ label: 'Edit what is in it', icon: 'cube', variant: 'primary', onClick: () => setMode('place') }), button({ label: 'Make a level', icon: 'flag', onClick: () => setMode('stage') }))
    else acts.append(button({ label: 'Go to Bake', icon: 'play', variant: 'primary', onClick: () => setStep('bake') }))
    if (w.source !== 'bake-only') acts.append(button({ label: 'Change its area', variant: 'ghost', onClick: () => setStep('define') }))
    card.append(acts)
    parts.push(card)
  }
  const start = el('div', 'explore-new')
  start.append(
    el('h3', '', w ? 'Make another world' : 'Make a world'),
    el('p', 'panel-hint', 'Move the map to a place you like, then draw the area you want.'),
    button({ label: 'New world here', icon: 'plus', variant: w ? 'default' : 'primary', onClick: () => void newWorld() }),
  )
  mapSlot = el('div', 'explore')
  parts.push(start, mapSlot)
  inspector.replaceChildren(...parts)
  drawMapState(mapSlot)
}

/** What each layer of the map is, in the order they appear as you zoom in. */
const LAYER_WORDS: Record<string, string> = { coast: 'Coastline', places: 'Towns', major: 'Main roads', roads: 'Every street' }
let mapDetails = false
function drawMapState(host: HTMLElement) {
  const parts: HTMLElement[] = [el('h3', '', 'What the map shows')]
  if (roadsOff) {
    const why = el('div')
    const more = el('details')
    more.append(el('summary', '', 'What the servers said'), el('p', 'mono', roadsOff))
    why.append(el('span', '', 'The map servers did not answer, so roads may be missing.'), more)
    parts.push(callout(why, 'danger', button({ label: 'Try again', small: true, onClick: reloadRoads })))
  } else if (farOut) parts.push(el('p', 'panel-hint', basemapNote ? `There are no country outlines to show (${basemapNote}). Zoom in for towns, then roads.` : 'Only countries and big cities from this far out. Zoom in for towns, then roads.'))

  // Only the layers that belong at this zoom: tiles held from another zoom are not on screen.
  const list = el('ul', 'layer-list')
  for (const l of config?.layers ?? []) {
    const here = map.zoom >= l.minZoom && map.zoom < l.maxZoom
    const n = map.inBand(l.id) ? map.itemsOf(l.id).length : 0
    const row = el('li')
    row.append(
      el('span', `layer-dot${here && n ? ' on' : ''}`),
      el('span', 'list-main', LAYER_WORDS[l.id] ?? l.label),
      el('span', 'layer-state', here ? (n ? n.toLocaleString() : loading ? 'Loading…' : roadsOff ? 'Missing' : 'None here') : map.zoom < l.minZoom ? 'Zoom in' : 'Zoom out'),
    )
    if (!here) row.classList.add('off')
    list.append(row)
  }
  if (list.childElementCount) parts.push(list)
  if (loading) parts.push(progress(null, 'Loading the map'))

  const g = group('Details', { collapsed: !mapDetails })
  g.querySelector('.group-head')?.addEventListener('click', () => { mapDetails = !g.classList.contains('collapsed') })
  const b = map.bbox()
  const w = (b.east - b.west) * 111.1 * Math.cos((map.centre.lat * Math.PI) / 180)
  const h = (b.north - b.south) * 111.1
  const km = (v: number) => (v > 100 ? Math.round(v).toLocaleString() : v.toFixed(1))
  bodyOf(g).append(readout('On screen', `${km(w)} × ${km(h)} km`), readout('Zoom', map.zoom.toFixed(1)))
  // WHERE THE DATA CAME FROM: "does it fall back to the public Overpass" is answered beside the map
  if (lastRoads) bodyOf(g).append(readout('Last loaded from', lastRoads.cache === 'hit' ? 'This editor (kept)' : (lastRoads.upstream ?? 'Overpass'), false))
  const acts = el('div', 'panel-actions')
  acts.append(
    button({ label: 'Reload the map', icon: 'arrow-path', small: true, onClick: reloadRoads }),
    button({ label: 'Check the servers', icon: 'server-stack', small: true, onClick: () => void showOverpass() }),
    button({ label: 'Map data…', icon: 'globe-alt', small: true, title: 'Which regions are held, and adding one', onClick: () => openOsmData(logs) }),
  )
  bodyOf(g).append(acts)
  parts.push(g)
  host.replaceChildren(...parts)
}

/** Drop what is held and ask again for this view. */
function reloadRoads() {
  map.tiles.clear()
  tileState.clear()
  map.ways = []
  void loadRoads(map.bbox(), map.zoom)
}

/**
 * Every map server, in the order they are tried, and what each just answered: is it using ours,
 * or did it fall back?
 */
async function showOverpass() {
  const d = new Dialog({ title: 'Map servers', icon: 'server-stack' })
  d.body.classList.add('pad')
  d.body.append(el('p', 'panel-hint', 'Roads and towns come from the first of these that answers.'), progress(null, 'Asking each server'))
  d.open()
  try {
    const s = await api.overpassStatus()
    const ours = s.ours ? new URL(s.ours).host : null
    const rows = el('div', 'server-list')
    for (const u of s.upstreams) {
      const row = el('div', 'list-row')
      const main = el('span', 'list-main')
      main.append(el('span', 'list-title', u.host), el('span', 'list-sub', u.ok ? `Answered in ${u.ms} ms` : (u.detail ?? 'No answer')))
      row.append(main)
      if (u.host === ours) row.append(badge('Yours'))
      row.append(u.host === s.using ? badge('In use', 'ok') : badge(u.ok ? 'Ready' : 'Down', u.ok ? '' : 'danger'))
      rows.append(row)
    }
    const say = !s.using
      ? callout('None of them is answering. Roads that were loaded before still show; new places will be empty.', 'danger')
      : ours && s.using !== ours ? callout('Your own server is not answering, so a public one is being used. Bakes may be slower.', 'warn') : callout('Your own server is answering.', 'ok')
    d.body.replaceChildren(ours || !s.using ? say : el('p', 'panel-hint', 'Roads and towns come from the first of these that answers.'), rows)
  } catch (e) {
    d.body.replaceChildren(callout(`The check did not work: ${(e as Error).message}`, 'danger'))
  }
  d.footer(button({ label: 'Close', onClick: () => d.close() }))
}

async function newWorld() {
  if (!(await leaveArea())) return
  selected = null
  drawOthers()
  if (mode !== 'world') setMode('world')
  define.fresh()
  setStep('define')
}

/* ---- boot ---------------------------------------------------------------------------------- */

async function refreshWorlds() {
  worlds = (await api.worlds()).worlds
  drawOthers()
  map.draw()
  renderWorldSelect()
}

/** Every world but the one in hand, faintly on the map. That one is drawn as itself. */
function drawOthers() {
  map.others = worlds
    .filter((w) => w.slug !== selected && Number.isFinite(w.lat) && Number.isFinite(w.radius_m))
    .map((w) => ({ slug: w.slug, centre: { lat: w.lat, lon: w.lon }, radius_m: w.radius_m, baked: !!w.baked }))
}

async function boot() {
  document.documentElement.dataset.theme = localStorage.getItem('piedmont.theme') ?? 'dark'
  buildBar()
  installShellKeys(() => null)

  addEventListener('keydown', (e) => {
    // Ctrl or Cmd+K works from a text field too, but not over a dialog. Monaco keeps its own.
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !(e.target as HTMLElement).closest?.('.monaco-editor') && !dialogOpen()) {
      e.preventDefault()
      openPalette()
      return
    }
    // a key pressed over a dialog is for the dialog, and one with Ctrl held is the browser's
    if (typing(e) || dialogOpen() || e.ctrlKey || e.metaKey || e.altKey) return
    // the number keys are the top bar, in the order it is drawn; the steps are not on keys,
    // because a wizard you bounce between with the mouse does not need eight shortcuts
    const nth = '123456789'.indexOf(e.key)
    if (nth >= 0 && nth < MODES.length) setMode(MODES[nth])
    /*
     * NOT WHILE THE SITE EDITOR HAS THE KEYBOARD.
     *
     * `n` is "new world" here and "new area" in the site editor, and both handlers are on
     * `window` — so pressing it in Place mode started a polygon AND threw you out of Place into
     * the Define stage, which looked like the draw tool doing nothing. The site editor is a whole
     * application inside this one; while it is showing, its shortcuts win.
     */
    else if (e.key.toLowerCase() === 'n' && mode !== 'place') void newWorld()
    else if (e.key === 'Enter' && at('define')) map.closeRing()
    else if ((e.key === 'Backspace' || e.key === 'Delete') && at('define') && map.select === 'polygon') {
      e.preventDefault()
      map.removeVertex()
    }
    else if (e.key === '/') {
      e.preventDefault()
      searchInput.focus()
    }
  })

  // A drawn-but-unsaved boundary is the only thing on this page that is not already on the volume.
  addEventListener('beforeunload', (e) => {
    if (!dirty) return
    e.preventDefault()
    e.returnValue = ''
  })

  await knowMe // Settings has other pages for an administrator
  try {
    config = await api.config()
    for (const l of config.layers ?? []) map.bands.set(l.id, { minZoom: l.minZoom, maxZoom: l.maxZoom })
    runsPanel.bucket = config.bucket
    runsPanel.runner = config.runs.runner
    runsPanel.shard = config.runs.shard ?? { aboveM: 0, sideM: 0, maxShards: 0 }
    if (config.adoptedRuns.length) toast(`The server restarted. ${config.adoptedRuns.length === 1 ? 'A run is' : `${config.adoptedRuns.length} runs are`} still going.`, 'info', 5000)
  } catch (e) {
    toast(`The editor's server is not answering: ${(e as Error).message}`, 'danger', 0)
  }
  await refreshWorlds().catch(() => {})

  /*
   * WHERE YOU WERE. The URL wins over this browser's memory, per field — a link that names a world
   * and no tab opens that world where you left off rather than throwing your tab away because the
   * link was silent about it.
   */
  const want = resolveNav(fromUrl(location.search), loadNav(), {
    modes: [...MODES], steps: [...STEPS], worlds: worlds.map((w) => w.slug),
  })
  const start = worlds.find((w) => w.slug === want.world) ?? worlds.find((w) => w.baked)
  selected = start?.slug ?? null
  if (start && Number.isFinite(start.lat)) {
    define.open(start)
    // Only if nobody has moved the map while the world list was loading — see `MapView.moved`.
    if (!map.moved) map.flyTo({ lat: start.lat, lon: start.lon }, zoomFor(start.radius_m), { user: false })
  }
  drawOthers()
  renderWorldSelect()
  step = (want.step as Step) ?? 'explore'
  setMode((want.mode as Mode) ?? 'world')
  // the agent was a mode until 2026-09-30; a link that still says so opens where it went
  if (fromUrl(location.search).mode === 'agent') openSettings('agent')
  // LAST LINE OF BOOT, and it exists because `window.__we` is assigned when the module finishes
  // evaluating — long before this runs. A probe that waited for the handle and then set a mode
  // had it silently undone by the setMode above, and the failure was intermittent because it
  // depended on how fast the world list came back.
  booted = true
  // and write where we landed into the URL, so the address bar is copyable the moment the page is
  // up rather than only after the next click
  rememberNav()
}
let booted = false

/**
 * The handle a probe or a console session drives this page by: `window.__we`.
 *
 * NOT `window.__apex`, and not `window.piedmont`. Those two both exist on the viewer and the
 * editor and both carry `site`/`scene`/`camera`, which is how someone probes the wrong one and
 * gets true answers about the wrong object for an afternoon. This page has no three.js scene and
 * no renderer, so it gets its own name and holds only what it really has.
 *
 * It is exported in the build as well as in development, deliberately: this is the surface the
 * probe asserts against in a POD, where there is no Vite and no dev bridge.
 */
declare global {
  interface Window {
    __we: {
      ready: () => boolean
      mode: () => Mode
      /** which stage of `world`; meaningless in any other mode, and reported anyway rather than
       *  hidden, because a probe that cannot see stale state cannot tell you it is stale */
      step: () => Step
      map: MapView
      define: DefinePanel
      runs: RunsPanel
      setMode: (m: Mode) => void
      setStep: (s: Step) => void
      worlds: () => World[]
      selected: () => string | null
      select: (slug: string) => void
      config: () => Config | null
      refreshWorlds: () => Promise<void>
      /** The layer stack's state. A probe that cannot see this can only see symptoms. */
      roads: () => {
        off: string | null
        ways: number
        last: typeof lastRoads
        loading: number
        tiles: { layer: string; z: number; x: number; y: number; items: number }[]
        borders: number
        worldCities: number
      }
      loadRoads: (bbox: Box, zoom: number) => Promise<void>
    }
  }
}

window.__we = {
  /** false until boot() has finished; see the note where it is set */
  ready: () => booted,
  /** which panel is showing */
  mode: () => mode,
  step: () => step,
  map,
  define,
  runs: runsPanel,
  setMode,
  setStep,
  worlds: () => worlds,
  selected: () => selected,
  /** point the page at a world, exactly as clicking it in the picker does */
  select: selectWorld,
  config: () => config,
  refreshWorlds,
  roads: () => ({
    off: roadsOff,
    ways: map.ways.length,
    last: lastRoads,
    loading,
    tiles: [...map.tiles.values()].map((t) => ({ layer: t.layer, z: t.z, x: t.x, y: t.y, items: t.items.length })),
    borders: map.borders.length,
    worldCities: map.worldCities.length,
  }),
  loadRoads,
}

void boot()

// `LonLat` is re-exported so a console session can build one without importing the map module.
export type { LonLat }
