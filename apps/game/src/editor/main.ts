// site editor: correct what the data inferred, and put things beside the road.
//
// The viewer (index.html) is read-only by design — it shows the bake. This page is the other
// half: the same scene, from above, with two authoring modes over it. AREAS draw polygons that
// locally override what was measured; PLACE puts catalog objects on the ground. Both write JSON
// beside the bake through the dev server, and neither touches anything the bake produced.
//
// The scene itself is built by the viewer's own `buildSite`, read-only — the editor must be
// looking at exactly what the game looks at, or it is correcting something else.
import { fixturesExtension } from './library/fixtures'
import { buildingsExtension } from './library/buildingclasses'
import { createRenderer } from '@apex/engine/render/depth'
import { readFixtures, saveFixtures } from '../game/world/fixtures'
import { DROP_TYPE } from './author/ui'
import * as THREE from 'three'
import { MapNav } from './view/nav'
import { RoadMap } from './view/maproads'
import { MapBuildings } from './view/mapbuildings'
import { NavRail } from './view/navrail'
import { buildSite, type Site } from '../world/scene'
import { RoadWidth } from './view/roadwidth'
import { TUNE_TABS } from '../tuning'
import { VIEW_FAR, fetchJSON, type IndexEntry, type Manifest } from '../world/site'
import { AreaMode } from './author/areas'
import { PlaceMode } from './author/place'
import { StructureMode } from './author/structures'
import { GrowMode } from './author/grow'
import { Preview, markOverlay } from './view/preview'
import { CAN_SAVE, type Area } from './store/schema'
import { LOOK, type Season } from '../visuals/season'
import { EditorUI, EDITOR_LAYERS } from './chrome/editor'
import { AssetCatalog } from './library/assets'
import { button, confirm, installShellKeys, toast, status } from '../ui/shell'
import { emptyState, keepScroll } from '../ui/controls'
import { History, type Step } from './store/history'
import { WorldMode } from './author/worldmode'
import { restoreTheme } from '../ui/viewer'
import './account/account.css'
import { watchSession } from './account/signin'

watchSession()

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!

/*
 * WHOSE SHELL IS THIS?
 *
 * This file is loaded two ways now. On editor.html it is the page and builds its own bar, drawer
 * and inspector, exactly as before. Inside the world editor it is a MODE, and the host owns all
 * three — plus the world picker, which used to be duplicated here as a site picker (Rich,
 * 2026-09-27: "I thought the world editor was the place editor ... it isn't dumping you into new
 * tabs, very amateurish").
 *
 * The host says so by putting the three mount points in the document before importing this. No
 * flags, no globals: if they are there, this is a panel; if they are not, it is a page.
 */
const mounts = document.querySelector('#se-rail')
  ? {
      rail: $('#se-rail'),
      inspector: $('#se-inspector'),
      actions: $('#se-actions'),
    }
  : null

const canvas = $<HTMLCanvasElement>('#gl')
// the engine's renderer (@apex/engine/render/depth), on the logarithmic buffer the editor has always had
// reversed float depth where the GPU has EXT_clip_control, log depth where it does not — the game's default
const { renderer } = createRenderer({ canvas, antialias: true, depthMode: 'auto', label: null })
renderer.setPixelRatio(Math.min(2, devicePixelRatio))
const scene = new THREE.Scene()
scene.background = new THREE.Color(0x8fa6c2)
// The scene needs its fog BEFORE the first buildSite, not when the preview opens. Grass and the
// tree impostors are custom shaders and they take their fog at COMPILE time from this object —
// handed `null` they are built with no fog term at all, and no amount of setting `scene.fog`
// later reaches them. This is a correctness fix rather than a visible one: at the season
// densities (1.8e-5 in summer) fog over the impostor range is under a thousandth. It matters if
// those densities ever rise. Colour and density are re-set per season; this only has to exist.
scene.fog = new THREE.FogExp2(0x8fa6c2, LOOK.summer.fog)
const camera = new THREE.PerspectiveCamera(55, 1, 1, VIEW_FAR)
/*
 * THE CAMERA IS TRAILWORKS' NAVIGATION (view/nav.ts, which lists everything it does). Rich,
 * 2026-10-10: "adopt the full navigation experience from trailworks, including point-based zooms
 * and pivots, the whole thing." It is still called `orbit` here because every tool in this file
 * hands it the grab lock as `orbit.enabled` and the draw lock as `enableRotate`/`enablePan`, which
 * it honours exactly as OrbitControls did — the place it yields to them is the same.
 */
const orbit = new MapNav({
  camera,
  canvas,
  heightAt: (x, z) => {
    if (!site) return null
    const h = site.heightAt(x, -z)
    return Number.isFinite(h) ? h : null
  },
  // not while the preview owns the keyboard, not while a text field has it, and not while this
  // editor is the hidden half of the world editor
  active: () => active && !preview.open && !typingInAField(),
  // trailworks' long-press drops a pin; this editor's pin is the double-click that places
  onLongPress: (x, y) => {
    if (mode !== 'place') return
    const pt = groundAt({ clientX: x, clientY: y } as PointerEvent)
    if (pt) void place.placeAt(pt)
  },
})
scene.add(markOverlay(orbit.ring))
/*
 * THE MAP LAYER: every road as a line you can read at any zoom, its name, and the footprints
 * (view/maproads.ts, view/mapbuildings.ts). Overlays, so the preview stands them down. Their three
 * toggles are a group of their own in the layers panel.
 */
EDITOR_LAYERS.push({
  title: 'Map',
  layers: [
    { id: 'roads', label: 'Roads', on: true },
    { id: 'labels', label: 'Road names', on: true },
    // off by default: at dc-metro scale a kilometre tile is up to 1.7 MB to fetch for its footprints
    { id: 'buildings', label: 'Buildings (zoomed in)', on: false },
  ],
})
const roads = new RoadMap({ camera, canvas, renderer })
scene.add(markOverlay(roads.group))
const footprints = new MapBuildings()
scene.add(markOverlay(footprints.group))
const rail = new NavRail(orbit, canvas, () => toTop(true))
scene.add(new THREE.HemisphereLight(0xe9eef2, 0x7a6a50, 0.9))
const sun = new THREE.DirectionalLight(0xfff0d8, 1.7)
sun.position.set(-3000, 4000, 2500)
scene.add(sun)

let site: Site | null = null
const areas = new AreaMode((structural) => refresh(structural))
const place = new PlaceMode((structural) => refresh(structural))
const grow = new GrowMode(place, (structural) => refresh(structural))
// Grow renders inside Place's third tab; the mode owns it, the tab shows it
place.growTab = (root) => grow.panel(root, site, place.assets, flyTo)
// STRUCTURES: intervals on the spine — a bridge over the road, a grade to flatten, a detection to
// ignore. Its own file (structures.json) and its own pointer/key handling, so below it is always
// a `mode === 'structures'` branch ahead of the areas/place pair, never mixed into them.
const structs = new StructureMode((structural) => refresh(structural))
// Traffic zones: `zones` the document (src/zones.ts), `ZoneMode` the drawing of it.
const traffic = new ZoneMode((structural) => refresh(structural))
// Loops, corkscrews and jumps standing on the road (src/stunts.ts, src/editor/stuntmode.ts).
const stunts = new StuntMode((structural) => refresh(structural))
// Circuits and stages: the gates you cross (src/races.ts, src/editor/coursemode.ts).
const races = new CourseMode((structural) => refresh(structural))
// Where a world opens and a level starts, ends and passes through (src/points.ts). Rich: "replace
// races tab with something more generic" — the courses are its third tab.
const points = new PointMode((structural) => refresh(structural))
/** who stands about in the world, and what they do (game/npc/npcspecs.ts) */
const people = new PeopleMode((structural) => refresh(structural))
/** health, breath, weapons, spells and tokens lying about (game/powers/pickups.ts) */
const pickups = new PickupMode((structural) => refresh(structural))
/** the whole world's textures and road width (author/worldmode.ts); `roadWidth` draws the outlines */
const roadWidth = new RoadWidth(scene)
const world = new WorldMode(roadWidth, (structural) => refresh(structural))
points.coursesTab = (root) => blockedPanel('races', root) || races.panel(root, (g) => flyTo([g.a, g.b]))
/** the Courses tab of Points is showing: pointer and keys go to the race gates */
const inCourses = () => mode === 'points' && points.panelTab === 'courses'

/**
 * THE TOOLS, BY THE DOCUMENT EACH OWNS. Everything the editor does to a tool — a click, a key, a
 * save, an undo — goes through here, so a tool that lacks something (the World tab has nothing to
 * click) does nothing, rather than passing its clicks on to whichever branch came last.
 */
type ToolKey = 'areas' | 'place' | 'structures' | 'traffic' | 'stunts' | 'races' | 'points' | 'people' | 'pickups' | 'world'
type Pt = { x: number; y: number }
interface Tool {
  doc: unknown
  dirty: boolean
  save(): Promise<string>
  restore(doc: never): void | Promise<void>
  selected?: string | null
  /** in the middle of something: the next click is its own */
  readonly busy?: boolean
  group?: THREE.Object3D
  click?(pt: Pt | null): void
  grab?(ray: THREE.Raycaster): boolean
  dragTo?(pt: Pt | null): void
  drop?(): void
  key?(e: KeyboardEvent): boolean
  dropAt?(pt: Pt, id: string): boolean
  pick?(pt: Pt): { id: string; size: number } | null
  outline?(id: string): [number, number][] | null
  labels?(): { id: string; text: string; at: [number, number] }[]
}
const TOOLS: Record<ToolKey, { tool: Tool; mode: Mode; file: string; what: string }> = {
  areas: { tool: areas, mode: 'areas', file: 'adjustments.json', what: 'areas' },
  place: { tool: place, mode: 'place', file: 'placements.json', what: 'objects' },
  structures: { tool: structs, mode: 'structures', file: 'structures.json', what: 'bridges' },
  traffic: { tool: traffic, mode: 'traffic', file: 'zones.json', what: 'traffic' },
  stunts: { tool: stunts, mode: 'stunts', file: 'stunts.json', what: 'stunts' },
  races: { tool: races, mode: 'points', file: 'courses.json', what: 'races' },
  points: { tool: points, mode: 'points', file: 'points.json', what: 'points' },
  people: { tool: people, mode: 'people', file: 'people.json', what: 'people' },
  pickups: { tool: pickups, mode: 'pickups', file: 'pickups.json', what: 'pick-ups' },
  world: { tool: world, mode: 'world', file: 'surfaces.json', what: 'the world’s look' },
}
const KEYS = Object.keys(TOOLS) as ToolKey[]
const activeKey = (): ToolKey => (inCourses() ? 'races' : mode)
const tool = (): Tool => TOOLS[activeKey()].tool
/**
 * Documents that could not be read. Such a tool shows why instead of an empty list, and nothing of
 * it is saved: an unreadable file taken for an empty one is written over by the next save.
 */
const blocked = new Map<ToolKey, string>()
const history = new History()
import type { Mode } from './chrome/editor'
import { actorExtension } from './library/actors'
import { weaponExtension } from './library/weapons'
import { vehicleExtension } from './library/vehicles'
import { openLibraryVehicles, openWorldVehicles } from '../game/vehicles/store'
import { vehicleTypesExtension } from './library/vehicletypes'
import { trafficExtension } from './library/trafficsets'
import { soundsExtension } from './library/sounds'
import { ZoneMode } from './author/zones'
import { StuntMode } from './author/stuntmode'
import { CourseMode } from './author/coursemode'
import { PointMode } from './author/pointmode'
import { PeopleMode } from './author/peoplemode'
import { PickupMode } from './author/pickupmode'
import { Zones } from '../game/world/zones'
import { fixtureFootprint } from '../game/stunt/stunts'
// every mode's things in every mode, the active one bolder (Rich, 2026-10-10) — see view/emphasis.ts
import { applyEmphasis } from './view/emphasis'
import { Labels, type LabelItem } from './view/labels'
import { ClickCycle, rankHits, type PickHit } from './view/pickorder'
import { outlineMesh } from './view/drape'
import { DocWatch } from './store/docwatch'
import { param } from '../url'
// an old link's `:races` and `:grow` are the Points and Place tabs now
const hashMode = location.hash.split(':')[1]
let mode: Mode = (hashMode === 'races' ? 'points' : hashMode === 'grow' ? 'place' : (hashMode as Mode)) || 'areas'

// The interface. Every callback here is a function declared later in this file, which is fine —
// they are declarations, so they are hoisted, and none of them runs before the first event.
restoreTheme()
const assets = new AssetCatalog({
  extensions: [
    vehicleTypesExtension({ world: () => site?.manifest.slug ?? null }), vehicleExtension(), actorExtension(), weaponExtension(), trafficExtension(), soundsExtension(),
    fixturesExtension({
      slug: () => site?.manifest.slug ?? null,
      current: () => (site ? readFixtures(site.manifest.slug) : Promise.resolve({ version: 1 as const, choices: {} })),
      save: async (doc) => { if (!site) throw new Error('no site open'); await saveFixtures(site.manifest.slug, doc) },
    }),
    // building classes' pools (buildingclasses.ts); a save hands the scene the new surfaces.json so
    // the World tab, which writes the same file, starts from it
    buildingsExtension({ world: () => site?.manifest.slug ?? null, onWorldSaved: (doc) => site?.setSurfaces(doc) }),
  ],
})
// A probe needs to open the library without hunting for the toolbar button; this is the one hook.
;(window as unknown as { __apexEditorAssets: () => void }).__apexEditorAssets = () => void assets.open()
const ui = new EditorUI({
  onAssets: () => void assets.open(),
  onSite: (slug) => void loadSite(slug),
  onMode: (m) => setMode(m),
  onLayers: () => applyLayers(),
  onSave: () => void doSave(),
  onPreview: () => void openPreview(),
  onUndo: () => void step('undo'),
  onRedo: () => void step('redo'),
}, mounts)
if (!mounts) installShellKeys(() => ui.drawer)
let season: Season = 'summer'
// Every group an editing mode puts in the scene is marked, so the preview can stand all of them
// down without knowing which modes exist. A new mode marks its group and needs no other change.
scene.add(markOverlay(areas.group), markOverlay(place.group))
// the move/rotate handles, now that there is a camera and a canvas to hang them on
place.useGizmo(camera, canvas, (on) => { orbit.enabled = on })
// stunt fixtures get the same handles: Rich, 2026-09-29 — "make sure the pieces can be moved and
// rotated with a gizmo"
stunts.useGizmo(camera, canvas, (on) => { orbit.enabled = on })
scene.add(markOverlay(structs.group))
scene.add(markOverlay(traffic.group))
// NOT a mark overlay: a fixture is real road, so it is lit and occluded like the rest of the world
scene.add(stunts.group)
scene.add(markOverlay(races.group))
scene.add(markOverlay(points.group))
scene.add(markOverlay(people.group))
scene.add(markOverlay(pickups.group))
const preview = new Preview(scene, canvas, document.body, () => {
  // back to the editor's own camera and overlays
  orbit.enabled = true
  applyLayers()
  refresh()
})

function resize() {
  // The CANVAS's box, not the window's. As a page those are the same thing; as a panel inside the
  // world editor they are not, and sizing to the window puts the horizon behind the inspector.
  const w = Math.max(1, canvas.clientWidth || innerWidth)
  const h = Math.max(1, canvas.clientHeight || innerHeight)
  renderer.setSize(w, h, false)
  camera.aspect = w / h
  camera.updateProjectionMatrix()
}
addEventListener('resize', resize)
resize()

// ---------------------------------------------------------------------------------------------
// loading
async function loadIndex() {
  const idx = await fetchJSON<{ sites: IndexEntry[] }>('/sites/index.json')
  const want = location.hash.slice(1).split(':')[0] || idx.sites[0]?.slug
  if (!want) throw new Error('no sites baked')
  ui.setSites(idx.sites, want)
  await loadSite(want)
}

/**
 * `quality: 'preview'` passes the renderer to `buildSite`, which bakes the far-tree impostor
 * atlas. That is what the game draws, but it costs real time at load — so the editor opens
 * without it and only the preview pays, once, the first time it is asked for.
 */
let siteHasImpostors = false

/** the load in flight: a later call supersedes an earlier one, and the earlier one's result is dropped */
let loadGen = 0

function dropSite(s: Site) {
  scene.remove(s.group)
  s.group.traverse((o) => {
    if (o instanceof THREE.Mesh) o.geometry.dispose()
  })
}

/** Returns the slug on screen afterwards: the one asked for, or the old one if the load was refused. */
async function loadSite(slug: string, quality: 'edit' | 'preview' = 'edit'): Promise<string | null> {
  // what the pickers offer for a vehicle point: the library's and this world's
  void openLibraryVehicles()
  void openWorldVehicles(slug)
  if (unsaved() && !(await confirm({
    title: 'Leave without saving?',
    message: `You have changes that are not saved: ${andList(unsavedTools().map((k) => TOOLS[k].what))}. Opening another world loses them.`,
    ok: 'Lose them and open',
    danger: true,
  }))) {
    ui.setSite(site?.manifest.slug ?? slug)
    return site?.manifest.slug ?? null
  }
  /*
   * ONE LOAD AT A TIME, AND THE LAST ONE ASKED FOR WINS. `buildSite` takes seconds; while it ran,
   * `site` was null, so a second switch saw nothing to remove and started a second build, and
   * every finished build added its group to the scene — the old world's tiles stayed under the
   * new one (Rich, 2026-09-30: "switching worlds in the place editor doesn't clear out tiles for
   * the old world"). A generation counter: a build that finishes after a newer one was asked for
   * is dropped, not shown.
   */
  const gen = ++loadGen
  location.hash = `${slug}:${mode}`
  ui.setSite(slug)
  if (site) {
    dropSite(site)
    site = null
  }
  status('Opening the world…')
  refresh()
  const manifest = await fetchJSON<Manifest>(`/sites/${slug}/web/manifest.json`)
  // the map's roads are read in a worker while the site builds — the build is the long pole
  roads.prefetch(manifest)
  // the road is built at the width this world gives it
  await world.shapeRoads(slug)
  const built = await buildSite(manifest, status, false, quality === 'preview' ? renderer : undefined, scene.fog as THREE.FogExp2, season, undefined, { plantWhole: true, photoRenderer: renderer })
  if (gen !== loadGen) {
    dropSite(built)
    return null
  }
  site = built
  siteHasImpostors = quality === 'preview'
  sitePredatesEdits = false
  scene.add(site.group)
  // NOT site.heightAt. `groundAt` is the graded road-band strip near the road and the DEM beyond —
  // the surface the game actually drives on. Beside the pavement the two differ by metres, so
  // draping an area or standing a diner on the raw DEM would author against a surface nobody sees.
  // It asks the world it was made for: `site` is empty while the next one is read, and the marks are
  // still drawn then.
  const ground = (x: number, y: number) => built.groundAt(x, -y) ?? built.heightAt(x, y)
  groundH = ground
  watch.clear()
  cycle.reset()
  if (slug !== historyOf) { history.clear(); historyOf = slug }
  blocked.clear()
  await Promise.all([loadTool('areas'), loadTool('place'), loadTool('world')])
  await loadTool('structures') // after place: it shares the catalog place loaded
  for (const k of ['traffic', 'stunts', 'races', 'points', 'people', 'pickups'] as const) await loadTool(k)
  if (gen !== loadGen) return null
  roads.attach(site)
  footprints.attach(site)
  rail.lat = site.manifest.frame?.anchor?.lat ?? 39
  grow.adopt()
  ;(window as unknown as { piedmont: unknown }).piedmont = {
    site, scene, camera, areas, place, grow, preview, orbitTarget: orbit.target,
    /*
     * FOR PROBES: which tool has the pointer, and where a screen pixel lands on the ground.
     *
     * Both were invisible from outside, and both are the questions you actually have when a click
     * does not do what you expected — "did it go to the tool I think is active" and "did the ray
     * find the ground at all". Without them the only observable is that nothing happened, which is
     * true of half a dozen different causes.
     */
    mode: () => mode,
    setMode: (m: Mode) => setMode(m),
    /**
     * A click on the ground, exactly as the canvas delivers one.
     *
     * For probes: the routing — which tool keeps a click and which one takes it — is the part worth
     * asserting, and it cannot be reached by synthesising a pointer event at a screen pixel without
     * also testing the camera.
     */
    click: (pt: { x: number; y: number } | null) => routeClick(pt),
    orbit,
    /** the navigation, the map's roads and footprints, and the renderer — for probes */
    nav: orbit,
    roads,
    footprints,
    renderer,
    groundAtPixel: (clientX: number, clientY: number) =>
      groundAt({ clientX, clientY } as PointerEvent),
  } // probes
  ;(window as unknown as { piedmont: { structs: unknown } }).piedmont.structs = structs
  /*
   * The traffic mode and the `Zones` class it writes for, so a probe can author a zone and then ask
   * the lookup whether it actually covers the road. "The file was written" is not the question —
   * a polygon drawn beside the road saves perfectly and does nothing.
   */
  ;(window as unknown as { piedmont: { traffic: unknown; zonesModule: unknown } }).piedmont.traffic = traffic
  ;(window as unknown as { piedmont: { zonesModule: unknown } }).piedmont.zonesModule = { Zones }
  ;(window as unknown as { piedmont: { stunts: unknown } }).piedmont.stunts = stunts
  ;(window as unknown as { piedmont: { races: unknown } }).piedmont.races = races
  ;(window as unknown as { piedmont: { points: unknown } }).piedmont.points = points
  ;(window as unknown as { piedmont: { people: unknown } }).piedmont.people = people
  ;(window as unknown as { piedmont: { pickups: unknown } }).piedmont.pickups = pickups
  ;(window as unknown as { piedmont: { layers: unknown } }).piedmont.layers = {
    /** what a click at a ground point would choose, in order — the active mode's first */
    hitsAt: (pt: { x: number; y: number }) => rankHits(hitsAt(pt), mode),
    /** the names drawn on the map right now */
    labels: () => labels.texts(),
    /** what the hover ring is on */
    hovered: () => hovered,
    /** look at the documents on disk now, rather than at the next tick */
    poll: () => pollDocs(),
  }
  applyLayers()
  // where you were in this world, across a reload (trailworks' PoseKeeper); the whole world if new
  if (!orbit.restorePose(slug)) toTop()
  refresh()
  status('')
  void watch.prime(docPaths())
  return slug
}

/** the world the undo steps belong to */
let historyOf = ''

/** Read one tool's document. One that cannot be read shuts that tool and leaves the others alone. */
async function loadTool(k: ToolKey): Promise<void> {
  const s = site
  if (!s) return
  const slug = s.manifest.slug
  try {
    if (k === 'place') await place.load(slug, s, groundH)
    else if (k === 'structures') await structs.load(slug, s, place.catalog)
    else if (k === 'world') await world.load(slug, s)
    else await (TOOLS[k].tool as AreaMode | ZoneMode | StuntMode | CourseMode | PointMode | PeopleMode).load(slug, groundH, s)
    blocked.delete(k)
    history.begin(k, TOOLS[k].tool.doc)
  } catch (err) {
    TOOLS[k].tool.dirty = false
    blocked.set(k, (err as Error).message)
    toast(`The ${TOOLS[k].what} of this world could not be read, so they cannot be changed until they can.`, 'danger', 9000)
  }
}

// ---------------------------------------------------------------------------------------------
// view
function applyLayers() {
  if (!site) return
  const state = ui.layers()
  const on = (n: string) => state[n] ?? false
  site.setImagery(on('imagery'))
  groundImagery = on('imagery')
  if (site.layers.trees) { site.layers.trees.userData.layerOn = on('trees'); site.layers.trees.visible = on('trees') }
  site.layers.structures.visible = on('structures')
  site.layers.spine.visible = on('spine')
  if (site.layers.horizon) site.layers.horizon.visible = on('horizon')
  areas.group.visible = on('areas')
  place.group.visible = on('placements')
  structs.group.visible = on('authored')
  /*
   * EVERY MODE'S THINGS, IN EVERY MODE. Rich, 2026-10-10: "traffic zones will show up when you are
   * in the structures tab … we need all the items visible from this editor all the time." These
   * three were shown only in their own mode — the zones because, painted over every road, they hid
   * the ground in the others. That is answered by weight now, not by absence: the passive modes are
   * drawn at under half strength with no handles (view/emphasis.ts, applied in `refresh`).
   */
  traffic.group.visible = true
  stunts.group.visible = true
  races.group.visible = true
  points.group.visible = true
  people.group.visible = true
  pickups.group.visible = true
  roads.roadsOn = on('roads')
  roads.labelsOn = on('labels')
  footprints.on = on('buildings')
}

/** Straight down, north up, high enough that the whole baked road band is in frame — both extents,
 *  not just the long one: some sites are wider than they are long. `animate` eases there (`T`). */
function toTop(animate = false) {
  if (!site) return
  const [x0, y0, x1, y1] = site.manifest.bbox
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2
  const vfov = (camera.fov * Math.PI) / 180
  const hfov = 2 * Math.atan(Math.tan(vfov / 2) * camera.aspect)
  const h = Math.max(600, 1.08 * Math.max((y1 - y0) / 2 / Math.tan(vfov / 2), (x1 - x0) / 2 / Math.tan(hfov / 2)))
  const z = site.groundAt(cx, -cy) ?? site.heightAt(cx, cy)
  const t = new THREE.Vector3(cx, z, -cy)
  const eye = new THREE.Vector3(cx, z + h, -cy)
  if (animate) orbit.flyTo(t, eye)
  else orbit.jumpTo(t, eye)
}

/** Frame a polygon or a point from above, close enough to nudge its vertices. */
function flyTo(pts: [number, number][]) {
  if (!site || !pts.length) return
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
  for (const [x, y] of pts) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y)
  }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2
  const span = Math.max(60, Math.hypot(x1 - x0, y1 - y0))
  const t = new THREE.Vector3(cx, site.groundAt(cx, -cy) ?? site.heightAt(cx, cy), -cy)
  // eased, and cancelled by any input — trailworks' FlyTo
  orbit.flyTo(t, t.clone().add(new THREE.Vector3(0, span * 1.1, span * 0.35)))
}

// ---------------------------------------------------------------------------------------------
// pointer: one raycast against the ground gives every mode its site-frame point
const ray = new THREE.Raycaster()
const ndc = new THREE.Vector2()
let down: { x: number; y: number } | null = null
let grabbing = false

/*
 * THE CANVAS, NOT THE WINDOW.
 *
 * Rich, 2026-09-29: "The draw area tool in the place editor for defining special areas for the map
 * drops the points no where near where it was clicked."
 *
 * This read `innerWidth`/`innerHeight` and raw `clientX`/`clientY`, which is only right when the
 * canvas IS the viewport. On `editor.html` it is — `#gl` is `position: fixed; inset: 0` — so this
 * was correct for as long as the site editor was its own page. Inside the world editor it is one
 * pane of two: below the top bar and left of the inspector (`body.worldedit #gl` in world.css). So
 * every ray was off by the bar's height and scaled by the inspector's width, and the error grows
 * across the screen — a click near the left edge lands close, one near the inspector lands far
 * away. Nothing errors; the point simply appears somewhere else.
 *
 * It is not only the area tool. Every pick in this editor goes through here: dropping a prop,
 * grabbing a vertex handle, the structures picker. The handles are 2.2 m spheres, so a ray that
 * misses by tens of metres never hits one — which is why area pins could not be dragged either.
 */
function castRay(e: PointerEvent | WheelEvent) {
  const r = canvas.getBoundingClientRect()
  ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1)
  ray.setFromCamera(ndc, camera)
  return ray
}

/** Where on the ground is the cursor, in the site frame? null when it is off the terrain. */
function groundAt(e: PointerEvent): { x: number; y: number } | null {
  if (!site) return null
  const targets: THREE.Object3D[] = [site.terrain, site.layers.road]
  const hit = castRay(e).intersectObjects(targets, true)[0]
  return hit ? { x: hit.point.x, y: -hit.point.z } : null
}

/*
 * A DROP FROM THE ROSTER.
 *
 * `dragover` must preventDefault or the browser refuses the drop — that is the whole protocol, and
 * forgetting it is a drag that visibly works and silently ends in nothing. The asset id travels as
 * a string on the dataTransfer rather than through a shared object, so a panel rebuilt mid-gesture
 * cannot break the drag.
 */
canvas.addEventListener('dragover', (e) => {
  if (!e.dataTransfer?.types.includes('text/apex-asset') && !e.dataTransfer?.types.includes(DROP_TYPE)) return
  e.preventDefault()
  e.dataTransfer.dropEffect = 'copy'
  canvas.classList.add('drop-target')
})
canvas.addEventListener('dragleave', () => canvas.classList.remove('drop-target'))
canvas.addEventListener('drop', (e) => {
  canvas.classList.remove('drop-target')
  const thing = e.dataTransfer?.getData(DROP_TYPE)
  if (thing) {
    e.preventDefault()
    try {
      const { mode: m, id } = JSON.parse(thing) as { mode: Mode | 'races'; id: string }
      if (!dropThing(m, id, e.clientX, e.clientY)) toast(m === 'traffic' || m === 'races' || m === 'structures' ? 'That goes on a road. Drop it closer to one.' : 'Drop it on the ground.', 'warn')
    } catch (err) {
      status(`drop: ${(err as Error).message}`)
    }
    return
  }
  const id = e.dataTransfer?.getData('text/apex-asset')
  if (!id) return
  e.preventDefault()
  void dropAsset(id, e.clientX, e.clientY).then((ok) => {
    if (!ok) toast('Drop it on the ground.', 'warn')
  })
})

/**
 * Something from any mode's palette, let go on the world.
 *
 * Rich, 2026-09-30: *"we can drag out of the 'place' palette but no other palette."* One listener,
 * one protocol (`DROP_TYPE`, a mode and an id), and the mode does what its own click would have
 * done there — a piece lands on the road, a gate is laid square across it, a traffic level paints
 * a strip of it. The editor switches to that mode, so what you dropped is what you are looking at.
 */
function dropThing(m: Mode | 'races', id: string, clientX: number, clientY: number): boolean {
  if (!site) return false
  const pt = groundAt({ clientX, clientY } as PointerEvent)
  if (!pt || blocked.has(m)) return false
  if (m === 'races') points.panelTab = 'courses'
  if (TOOLS[m].mode !== mode) setMode(TOOLS[m].mode)
  if (m === 'place') { void dropAsset(id, clientX, clientY); return true }
  const ok = TOOLS[m].tool.dropAt?.(pt, id) ?? false
  refresh()
  return ok
}

/** has the thing that was grabbed been pulled yet, or only pressed? A press that slips is a click. */
let pulled = false
const SLIP_PX = 4
canvas.addEventListener('pointerdown', (e) => {
  // the left button, or the first finger: the others belong to the camera, as does shift
  if (e.button !== 0 || !e.isPrimary || e.shiftKey) return
  down = { x: e.clientX, y: e.clientY }
  pulled = false
  grabbing = !blocked.has(activeKey()) && (tool().grab?.(castRay(e)) ?? false)
  // A PRESS ON A GIZMO HANDLE BELONGS TO THE GIZMO. `onGizmo` is set by a capture-phase listener that
  // runs before this one; without the check, this line hands the camera straight back and it takes
  // the drag that was meant to move the object.
  orbit.enabled = !grabbing && !place.onGizmo && !stunts.onGizmo
})
/**
 * A click is a press and release that did not MOVE. How long you held it is not the question.
 *
 * This used to also require the whole gesture inside 400 ms, to tell a click from the end of an
 * orbit drag — but distance already tells those apart, and the clock quietly rejected deliberate
 * clicks: lining up a polygon vertex and pressing carefully takes longer than that, and so does
 * any click at all on a loaded machine. The point silently did not go down, which reads as the
 * draw tool being broken rather than as the click being too slow. (Measured while chasing exactly
 * that: a press-and-release with zero movement, rejected at 751 ms.)
 *
 * The case the clock protected against — press, orbit away, orbit back to the same pixel, release
 * — needs the camera to return within five pixels of where it started, and while you are drawing
 * the camera cannot rotate at all.
 */
const isClick = (e: PointerEvent) => !!down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5
canvas.addEventListener('pointermove', (e) => {
  if (!grabbing) {
    // while an interval is being picked the panel shows where on the road the click would land
    if (mode === 'structures' && structs.picking) structs.hoverAt(groundAt(e))
    return
  }
  if (!pulled && down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < SLIP_PX) return
  pulled = true
  tool().dragTo?.(groundAt(e))
})
function letGo() {
  if (!grabbing) return
  grabbing = false
  tool().drop?.()
}
addEventListener('pointerup', (e) => {
  // `enabled` is the grab lock; `enableRotate`/`enablePan` are the draw lock, and this must not
  // undo the second while releasing the first
  orbit.enabled = true
  // a click is a click, not the end of an orbit drag — `isClick`, not a second copy of its rule
  if (grabbing) letGo()
  else if (isClick(e as PointerEvent)) routeClick(groundAt(e as PointerEvent))
  down = null
})
// the browser took the gesture (a system swipe, a second finger): what was pulled stays where it is
addEventListener('pointercancel', () => { orbit.enabled = true; letGo(); down = null })
/*
 * A DOUBLE CLICK PLACES, a single one selects.
 *
 * Rich, 2026-09-28: "Should be double click to place new instance, not single." With an asset
 * armed, every click on the ground dropped another copy — including the click you make to look at
 * something, or to deselect. Two clicks is the deliberate gesture, and it matches the drag, which
 * is also something you cannot do by accident.
 */
canvas.addEventListener('dblclick', (e) => {
  if (mode !== 'place') return
  const pt = groundAt(e as unknown as PointerEvent)
  if (pt) void place.placeAt(pt)
})

canvas.addEventListener('wheel', (e) => {
  // shift+wheel rotates the selected placement; everything else is the navigation's zoom. CAPTURE
  // phase, so this runs before the navigation's own listener, which leaves a prevented wheel alone.
  if (mode === 'place' && e.shiftKey && place.wheel(e)) e.preventDefault()
}, { passive: false, capture: true })

addEventListener('keydown', (e) => {
  // Not our keys when we are not the mode being looked at: the world editor's map is using them.
  if (!active) return
  if (preview.open) return // the preview owns the keyboard while it is up
  const t = e.target as HTMLElement
  const k = e.key.toLowerCase()
  const mod = e.ctrlKey || e.metaKey
  // a question over the page is answered first: Delete in a dialog must not remove a building
  if (document.querySelector('.dialog-scrim.in')) return
  if (mod && k === 's') {
    e.preventDefault()
    ;(document.activeElement as HTMLElement | null)?.blur() // a number still being typed counts
    void doSave()
    return
  }
  if (t.tagName === 'INPUT' && (t as HTMLInputElement).type !== 'checkbox' && (t as HTMLInputElement).type !== 'range') return
  if (t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.isContentEditable) return
  if (mod && (k === 'z' || k === 'y')) {
    e.preventDefault()
    void step(k === 'y' || e.shiftKey ? 'redo' : 'undo')
    return
  }
  if (mod) return // the browser's own
  // a focused control keeps the keys that work it
  if (e.key === 'Enter' && t.tagName === 'BUTTON') return
  if (e.key.startsWith('Arrow') && t.closest('[role=radiogroup], [role=tablist], input')) return
  /*
   * NAVIGATION FIRST, and before every mode's own keys.
   *
   * W/A/S/D/Q/E/R/F, the arrows, +/− and Home belong to the camera in every mode — which is why
   * rotating a placement, a bridge and a stunt fixture all moved to Z and X. Ctrl+S is handled above
   * so the navigation keys cannot eat a save.
   */
  if (orbit.keyDown(e)) {
    e.preventDefault()
    return
  }
  const here = !blocked.has(activeKey())
  if (here && tool().key?.(e)) {
    e.preventDefault()
    refresh()
    return
  }
  if (here && mode === 'place' && place.panelTabNow === 'grow' && grow.key(e, site, place.assets)) {
    e.preventDefault()
    return
  }
  switch (k) {
    case 'n':
      if (!here) break
      if (mode === 'areas') areas.startDraw()
      else if (mode === 'traffic') traffic.startDraw()
      else if (mode === 'structures') structs.startPick()
      break
    case 't': toTop(true); break
    case 'v': void openPreview(); break
    // C CENTRES ON THE SELECTION. It was F, and F is now "drop" on the flown camera — a key that
    // both flies you down and jumps you somewhere else is a key that does neither reliably.
    case 'c': {
      const id = tool().selected
      const poly = id && tool().outline?.(id)
      if (mode === 'place') place.flyToSelected(flyTo)
      else if (mode === 'structures') structs.flyToSelected(flyTo)
      else if (inCourses()) { const g = races.selectedGate && races.outline(races.selectedGate); if (g) flyTo(g) }
      else if (poly) flyTo(poly)
      break
    }
    case '1': setMode('areas'); break
    case '2': setMode('place'); break
    case '3': setMode('structures'); break
    case '4': setMode('traffic'); break
    case '5': setMode('stunts'); break
    case '6': setMode('points'); break
    case '7': setMode('world'); break
    case '8': setMode('people'); break
    case '9': setMode('pickups'); break
  }
})

// ---------------------------------------------------------------------------------------------
// modes, panel, saving
function setMode(m: Mode) {
  mode = m
  // the proposed pavement edges are drawn only while the World tab is up
  roadWidth.setShown(m === 'world')
  if (site) location.hash = `${site.manifest.slug}:${m}`
  ui.setMode(m)
  // The traffic overlay is shown only in its own mode, and `applyLayers` runs at load — so without
  // this the zones were painted into the scene and never became visible until the next site load.
  applyLayers()
  refresh()
}
// the same handle the viewer exposes as window.piedmont, so probes can drive the editor too
;(window as unknown as { __ed: unknown }).__ed = { scene, camera, orbit, tune: TUNE_TABS, get site() { return site } }

// Held keys, not key repeat: the navigation integrates them on the frame (view/nav.ts).
addEventListener('keyup', (e) => orbit.keyUp(e))
// A window that loses focus mid-flight never sees the keyup, and the camera flies away for ever.
addEventListener('blur', () => orbit.release())

function typingInAField(): boolean {
  const t = document.activeElement as HTMLElement | null
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')
}

const unsavedTools = () => KEYS.filter((k) => TOOLS[k].tool.dirty && !blocked.has(k))
const unsaved = () => unsavedTools().length > 0

// The loaded site was built from the files as they were on disk at load time. Anything saved
// since means the scene in front of you is behind the JSON — which matters only for the preview,
// since that is the one view claiming to be the game.
let sitePredatesEdits = false

/**
 * Save everything that has changed. One that cannot be saved does not stop the others: it is named,
 * with its reason, and stays unsaved.
 */
async function saveAll(): Promise<{ saved: ToolKey[]; failed: string[] }> {
  finishEdits()
  const saved: ToolKey[] = []
  const failed: string[] = []
  for (const k of unsavedTools()) {
    try {
      await TOOLS[k].tool.save()
      history.markSaved(k, TOOLS[k].tool.doc)
      saved.push(k)
    } catch (err) {
      failed.push(`${TOOLS[k].what}: ${(err as Error).message}`)
    }
  }
  // the scene in front of you is behind the files where one of them is baked into it
  if (saved.length) sitePredatesEdits = true
  // our own writes are not "changed on disk"
  if (saved.length) await watch.prime(docPaths())
  return { saved, failed }
}
const andList = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`)

/**
 * `buildSite` reads both JSON files off the server and bakes the canopy corrections into the
 * height model as it decodes it, so there is no way to show edited canopy without a rebuild.
 * Save, reload, then hand the preview the very same site the editor is holding.
 */
/**
 * A click on the ground: to the tool that owns it, or to whatever was actually under the pointer.
 *
 * Rich, 2026-09-29: *"clicking stunts from the areas tab would focus the stunt and activate the
 * stunts tab… would love to be able to click anything from the editor and have it highlighted in
 * the place editor on the right."* And 2026-10-10: *"The active tab's items should … be first on
 * selection when clicking."*
 *
 * A TOOL IN THE MIDDLE OF SOMETHING owns every click until it is finished — drawing a polygon,
 * holding an armed piece, picking an interval's ends, waiting for you to pick the road an end joins
 * to. Otherwise every mode is asked what it has under the pointer and the order is
 * view/pickorder.ts's: the active mode's thing first, then the smallest of the rest, and a second
 * click on the same spot walks to the next one there — which is how a loop standing inside a canopy
 * area is still reachable from the Areas tab, the case the old smallest-wins rule existed for.
 * Choosing another mode's thing switches to that mode with it selected and its row in view.
 */
function routeClick(pt: { x: number; y: number } | null) {
  if (!pt || modeBusy()) return give(pt)
  const h = cycle.choose(pt, rankHits(hitsAt(pt), mode))
  // nothing of any mode here: the active tool's own click, which clears its selection
  if (!h) return give(pt)
  selectHit(h)
}

/** The active tool's own handling of a click — drawing, placing, clearing. */
function give(pt: Pt | null) {
  if (!blocked.has(activeKey())) tool().click?.(pt)
}

/** Is the active tool in the middle of something, so the click is its own? */
const modeBusy = () => !!tool().busy

/** Everything of every mode under a ground point — one candidate per mode, its smallest. A layer
 *  switched off in Settings is not on the map, so it is not under the pointer either. */
function hitsAt(pt: { x: number; y: number }): PickHit[] {
  const out: PickHit[] = []
  for (const k of ['pickups', 'people', 'points', 'races', 'stunts', 'place', 'structures', 'traffic', 'areas'] as const) {
    const t = TOOLS[k].tool
    const h = t.group?.visible && !blocked.has(k) ? t.pick?.(pt) : null
    if (h) out.push({ mode: TOOLS[k].mode as PickHit['mode'], id: h.id, size: h.size })
  }
  return out
}

/** Select a thing in its own mode, switching to that mode first. */
function selectHit(h: PickHit) {
  if (h.mode !== mode) setMode(h.mode)
  if (h.mode === 'stunts') stunts.select(h.id)
  else if (h.mode === 'people') people.select(h.id)
  else if (h.mode === 'pickups') pickups.select(h.id)
  else if (h.mode === 'traffic') traffic.select(h.id)
  else if (h.mode === 'areas') areas.select(h.id)
  else if (h.mode === 'structures') structs.select(h.id)
  else if (h.mode === 'points') {
    // a point, or a race gate through the Courses tab
    if (points.doc.points.some((p) => p.id === h.id)) { points.panelTab = 'points'; points.select(h.id) }
    else { points.panelTab = 'courses'; races.select(h.id) }
  } else place.select(h.id)
  // the panel that just opened shows the thing: its placed tab, the row highlighted and in view
  refresh()
}

// ---------------------------------------------------------------------------------------------
// every mode's layer, in every mode

const cycle = new ClickCycle()
const labels = new Labels()
scene.add(labels.group)
/** the surface every overlay drapes on, kept from the last load for the hover ring and the labels */
let groundH: (x: number, y: number) => number = () => 0

/**
 * The active mode at full strength, the others quieter; the active mode's names on the map.
 *
 * Run at the end of every `refresh`, and every mode's change goes through `refresh` (it is each
 * mode's `onChange`), so a passive mode that rebuilt its meshes — a reload off disk, a drop that
 * switched modes — is quietened on the same pass. Cheap: tens to hundreds of overlay objects.
 */
function emphasiseLayers() {
  const e = (m: Mode) => (mode === m ? 'active' : 'passive')
  applyEmphasis(areas.group, e('areas'))
  applyEmphasis(place.group, e('place'))
  applyEmphasis(structs.group, e('structures'))
  applyEmphasis(traffic.group, e('traffic'))
  applyEmphasis(stunts.group, e('stunts'))
  applyEmphasis(points.group, e('points'))
  applyEmphasis(people.group, e('people'))
  applyEmphasis(pickups.group, e('pickups'))
  applyEmphasis(races.group, e('points'))
  place.setPassive(mode !== 'place')
  stunts.setPassive(mode !== 'stunts')
  const src = mode === 'points' ? [...points.labels(), ...races.labels()] : tool().labels?.() ?? []
  labels.set(src.map((l): LabelItem => ({ key: `${mode}:${l.id}`, text: l.text, at: l.at })), groundH)
  // the hover ring was drawn from the thing as it was: a selection, a mode switch or a reload may
  // have moved it, or put something else first under the pointer — look again
  if (hovered) { setHover(null); hoverTimer ??= setTimeout(hoverNow, 0) }
}

/*
 * HOVER: what a click here would take, outlined before you click. Across modes too — a zone under
 * the pointer in the Structures tab lights up, which is the only way to know a click will jump
 * there. Coalesced to one ground raycast per 60 ms; it is a raycast into the terrain.
 */
let hovered: string | null = null
let hoverLine: THREE.Object3D | null = null
let hoverEvent: { clientX: number; clientY: number } | null = null
let hoverTimer: ReturnType<typeof setTimeout> | null = null
function setHover(h: PickHit | null) {
  const k = h ? `${h.mode}:${h.id}` : null
  if (k === hovered) return
  hovered = k
  if (hoverLine) {
    scene.remove(hoverLine)
    ;(hoverLine as THREE.Mesh).geometry?.dispose()
    hoverLine = null
  }
  canvas.style.cursor = h ? 'pointer' : ''
  if (!h) return
  const ring = TOOLS[h.mode].tool.outline?.(h.id) ?? (h.mode === 'points' ? races.outline(h.id) : null)
  if (!ring || ring.length < 2) return
  const line = outlineMesh(ring, groundH, 0xffffff, 0.9, 3.5)
  line.renderOrder = 13
  hoverLine = markOverlay(line)
  scene.add(hoverLine)
}
function hoverNow() {
  hoverTimer = null
  const e = hoverEvent
  if (!e || !site || grabbing || modeBusy()) return setHover(null)
  const pt = groundAt(e as PointerEvent)
  setHover(pt ? rankHits(hitsAt(pt), mode)[0] ?? null : null)
}
canvas.addEventListener('pointermove', (e) => {
  // a drag (orbit, a handle) is not a hover
  if (e.buttons) return
  hoverEvent = { clientX: e.clientX, clientY: e.clientY }
  hoverTimer ??= setTimeout(hoverNow, 60)
})
canvas.addEventListener('pointerleave', () => { hoverEvent = null; setHover(null) })

/*
 * DOCUMENTS CHANGED ON DISK — an agent's traffic_zone_add, point_add or course_save while this is
 * open. See store/docwatch.ts. Every eight seconds while the editor is the thing on screen.
 */
const watch = new DocWatch(param('data') ?? '')
const docPaths = () => docs().map((d) => d.path)
function docs(): { path: string; key: ToolKey }[] {
  const s = site
  // the World tab's two files are merged entry by entry when they are saved, so nobody's change to
  // the rest of them is written over
  return s ? KEYS.filter((k) => k !== 'world').map((key) => ({ key, path: `/sites/${s.manifest.slug}/${TOOLS[key].file}` })) : []
}
/** Read a document again, and keep what was selected in it. */
async function reloadTool(k: ToolKey): Promise<void> {
  const t = TOOLS[k].tool
  const was = t.selected
  await loadTool(k)
  if (!was || blocked.has(k)) return
  t.selected = was
  await t.restore(t.doc as never)
}
/** ONE LOOK AT A TIME: a look asked for while another is in flight waits for it and then looks
 *  again, rather than returning nothing — a probe's (or a test's) "look now" must mean now. */
let polling: Promise<string[]> = Promise.resolve([])
function pollDocs(): Promise<string[]> {
  polling = polling.catch(() => []).then(() => pollOnce())
  return polling
}
let pollBusy = false
async function pollOnce(): Promise<string[]> {
  if (!site) return []
  pollBusy = true
  try {
    const list = docs()
    const changed = new Set(await watch.changed(list.map((d) => d.path)))
    const reloaded: string[] = []
    for (const d of list) {
      if (!changed.has(d.path)) continue
      // unsaved edits win; saying so is the whole of what can be done without losing somebody's work
      if (TOOLS[d.key].tool.dirty) { toast(`Somebody else changed the ${TOOLS[d.key].what} of this world. You have changes of your own, and saving them writes over theirs.`, 'warn', 9000); continue }
      await reloadTool(d.key)
      reloaded.push(TOOLS[d.key].what)
    }
    if (reloaded.length) {
      refresh()
      toast(`The ${andList(reloaded)} were changed somewhere else, and are up to date again.`)
    }
    return reloaded
  } finally {
    pollBusy = false
  }
}
setInterval(() => {
  if (!pollBusy && active && !grabbing && !modeBusy() && !preview.open && document.visibilityState === 'visible') void pollDocs()
}, 8000)

async function openPreview() {
  if (!site) return
  try {
    if (unsaved()) {
      const r = await saveAll()
      if (r.failed.length) return void toast(`Not saved, so the preview would not show it. ${r.failed.join('. ')}`, 'danger', 9000)
    }
    // Rebuild when the scene is behind the files, or when it was built without impostors — a
    // preview whose far trees are lollipops while the game's are camera-facing cards is a preview
    // of something else.
    if (sitePredatesEdits || !siteHasImpostors) {
      status(sitePredatesEdits ? 'Building the world with your changes…' : 'Getting the far trees ready…')
      await loadSite(site.manifest.slug, 'preview')
    }
  } catch (err) {
    status('')
    toast(`The preview could not start: ${(err as Error).message}`, 'danger', 8000)
    return
  }
  if (!site) return
  orbit.enabled = false
  gameGround()
  /*
   * A WORLD WITH STUNTS GETS A PHYSICS PREVIEW. The fixtures come from the TOOL rather than from
   * the file, so a loop you have just dropped is solid the first time you look at it — the save
   * above has already written it, but the tool is the thing that knows what is on screen.
   */
  const withPhysics = await preview.usePhysics(site, stunts.doc.fixtures)
  preview.show(site, season)
  status(withPhysics ?? '')
}

/**
 * `structural` false means only a VALUE changed — a slider, a name, a tag list. Rebuilding the
 * panel then would tear the control out from under the pointer mid-drag, so those repaint the
 * save button and nothing else. Everything that changes the SHAPE of the panel (selection,
 * adding, deleting, mode) rebuilds it.
 */
/*
 * WHILE YOU ARE DROPPING PINS, THE WORLD HOLDS STILL.
 *
 * Rich, 2026-09-29: "Also clicking moves the world around - we should disable world move and limit
 * to zoom in/out only when dropping pins."
 *
 * Orbit takes a drag as a rotation and a click is a drag of a few pixels, so drawing a polygon
 * spun the camera between vertices: the fourth point went down on a view that was not the one you
 * chose the first three on. `isClick` upstream stops the rotation being COMMITTED as a click, but
 * the camera has already moved by then and the damage is to your aim, not to the document.
 *
 * ZOOM STAYS. It is the one camera control you want mid-draw — a polygon is usually drawn around
 * something you need to get closer to — and it is on the wheel, so it cannot be confused with
 * placing a point.
 */
function holdTheCamera(still: boolean) {
  orbit.enableRotate = !still
  orbit.enablePan = !still
  orbit.enableZoom = true
}

/** which thing the panel last showed, so it is brought into view once and not on every redraw */
let shownThing = ''

function drawPanel() {
  const root = ui.inspector
  if (!site) return root.replaceChildren(emptyState({ icon: 'globe-alt', title: 'Opening the world…', text: 'A big world takes a minute.' }))
  const back = focusMark(root)
  keepScroll(root, () => {
    if (mode !== 'points' && blockedPanel(mode, root)) return
    if (mode === 'areas') areas.panel(root, (a: Area) => flyTo(a.polygon))
    else if (mode === 'world') world.panel(root)
    else if (mode === 'structures') structs.panel(root, flyTo)
    else if (mode === 'traffic') traffic.panel(root, (z) => flyTo(z.polygon))
    else if (mode === 'stunts') stunts.panel(root, (f) => flyTo(fixtureFootprint(f)))
    else if (mode === 'points') {
      if (!inCourses() && blockedPanel('points', root)) return
      points.panel(root, (p) => flyTo([p.at, [p.at[0] + 1, p.at[1] + 1]]))
    } else if (mode === 'people') people.panel(root, (p) => flyTo([p.at, [p.at[0] + 1, p.at[1] + 1]]))
    else if (mode === 'pickups') pickups.panel(root, (p) => flyTo([p.at, [p.at[0] + 1, p.at[1] + 1]]))
    else place.panel(root, flyTo)
  })
  back()
  /*
   * AND THE SELECTED ROW IS BROUGHT INTO VIEW, with as much of its fields as fits. A panel that
   * lists forty placements and selects the one you clicked somewhere below the fold has, from where
   * you are sitting, done nothing.
   */
  const now = `${activeKey()}:${tool().selected ?? ''}`
  if (now === shownThing) return
  shownThing = now
  const row = root.querySelector<HTMLElement>('.thing.sel')
  const scroll = root.closest<HTMLElement>('.inspector-body') ?? root
  const det = row?.nextElementSibling as HTMLElement | null
  if (!row || !scroll) return
  const box = scroll.getBoundingClientRect()
  const top = row.getBoundingClientRect().top - box.top
  const bottom = (det?.classList.contains('detail') ? det : row).getBoundingClientRect().bottom - box.top
  // left alone when it all shows, or when it starts in the upper half: then the tabs above it stay
  if (top >= 0 && (bottom <= box.height || top < box.height * 0.45)) return
  scroll.scrollTop += top < 0 ? top - 12 : Math.min(top - 12, bottom - box.height + 12)
}

/** The panel is built anew on every change; the keyboard's place in it is not lost with it. */
function focusMark(root: HTMLElement): () => void {
  const at = document.activeElement as HTMLElement | null
  if (!at || !root.contains(at)) return () => {}
  const nameOf = (n: HTMLElement) => n.dataset.thing ?? n.dataset.id ?? n.dataset.value ?? n.dataset.gate ?? `${n.closest('.field')?.querySelector('.field-label')?.textContent ?? ''}|${n.title}|${n.tagName === 'BUTTON' ? n.textContent : ''}`
  const all = () => [...root.querySelectorAll<HTMLElement>('button, input, select, textarea')]
  const name = nameOf(at)
  const nth = all().filter((n) => nameOf(n) === name).indexOf(at)
  return () => all().filter((n) => nameOf(n) === name)[nth]?.focus({ preventScroll: true })
}

/** For a tool whose document could not be read: why, and the way back. False when it can be used. */
function blockedPanel(k: ToolKey, root: HTMLElement): boolean {
  const why = blocked.get(k)
  if (!why) return false
  const again = button({ label: 'Try again', icon: 'arrow-path', variant: 'primary', onClick: () => void loadTool(k).then(() => refresh()) })
  root.replaceChildren(emptyState({ icon: 'exclamation-triangle', title: `The ${TOOLS[k].what} could not be read`, text: `Nothing of them can be changed or saved until they can, so nothing is lost. ${why}`, actions: [again] }))
  return true
}

function refresh(structural = true) {
  season = preview.season
  // the draw state changes from the panel, the keyboard and the canvas, so it is read here rather
  // than mirrored at each of those
  holdTheCamera((mode === 'areas' && areas.drawing) || (mode === 'traffic' && traffic.drawing))
  // a panel redrawn, or half a second without another value: that edit is finished, and is one step
  if (editTimer) clearTimeout(editTimer)
  if (structural) finishEdits()
  else editTimer = setTimeout(() => { finishEdits(); showEdits() }, 500)
  if (structural) drawPanel()
  showEdits()
  emphasiseLayers()
}

let editTimer: ReturnType<typeof setTimeout> | null = null
/** Keep what has changed as a step to undo. Not in the middle of a drag: the end of it is the step. */
function finishEdits() {
  if (editTimer) { clearTimeout(editTimer); editTimer = null }
  if (!site || grabbing || place.dragging || stunts.dragging) return
  for (const k of unsavedTools()) history.commit(k, TOOLS[k].tool.doc)
}

function showEdits() {
  ui.setDirty(CAN_SAVE ? unsavedTools().map((k) => ({ mode: TOOLS[k].mode, what: TOOLS[k].what })) : [])
  ui.setHistory(history.next)
}

/** Undo or redo one step, and show the tool it was made in. */
async function step(way: 'undo' | 'redo') {
  if (!site || grabbing || preview.open) return
  finishEdits()
  const s: Step | null = way === 'undo' ? history.undo() : history.redo()
  if (!s) return void toast(way === 'undo' ? 'Nothing to undo.' : 'Nothing to redo.')
  const k = s.key as ToolKey
  const { tool: t, mode: m } = TOOLS[k]
  if (k === 'races') points.panelTab = 'courses'
  else if (k === 'points' && points.panelTab === 'courses') points.panelTab = 'points'
  await t.restore(JSON.parse(s.text) as never)
  t.dirty = history.differs(k)
  if (k === 'place') grow.adopt()
  if (m !== mode) setMode(m)
  else refresh()
  toast(`${way === 'undo' ? 'Undone' : 'Done again'}: ${s.what.charAt(0).toLowerCase()}${s.what.slice(1)}`)
}

/**
 * Save, and REBUILD IF THE SAVE CHANGED THE WORLD.
 *
 * Rich, 2026-09-29: *"Clicking save areas should redraw everything, I have to reload the page to
 * see the change applied with zeroing out the trees."*
 *
 * He is right and the reason is worth stating, because it decides which saves rebuild. An
 * adjustment area is consumed at BUILD time: the trees are picked out of canopy cells during the
 * "planting" phase and thinned there by `tree_density`, the ground is graded with
 * `ground_offset_m`, the surface classes are baked into the road's material buckets. Nothing
 * re-reads those per frame, so saving the file changed the file and nothing else — and the only
 * way to see it was a reload, which is a reload somebody has to know to do.
 *
 * Placements, traffic zones and stunt fixtures are different: they are drawn from live objects that
 * the editor already updates as you drag them, so rebuilding for those would be a minute of
 * rebuilding to show what is already on screen.
 */
let saving = false
async function doSave() {
  if (saving || !CAN_SAVE) return
  saving = true
  try {
    /*
     * EVERYTHING THAT HAS CHANGED, not only this tool's file. The rebuild goes through `loadSite`,
     * which asks "discard your unsaved edits?" if anything is still unsaved — so a save of one file
     * would meet somebody who also had placements in flight with a dialog threatening to throw them
     * away, in answer to pressing Save.
     */
    const { saved, failed } = await saveAll()
    refresh()
    if (failed.length) toast(`Not saved. ${failed.join('. ')}`, 'danger', 9000)
    if (!saved.length) return
    const names = andList(saved.map((k) => TOOLS[k].what))
    if (!saved.includes('areas') && !saved.includes('structures')) return void toast(`Saved ${names}.`, 'ok')
    // what could not be saved would be lost by reading the world again
    if (failed.length || !site) return
    // SAY SO. A rebuild is seconds on a road band and over a minute on a network site, and an
    // editor that goes quiet for a minute after a save looks like an editor that has crashed.
    toast(`Saved ${names}. Building the world again to show it.`, 'ok')
    try {
      await loadSite(site.manifest.slug)
    } catch (err) {
      status('')
      toast(`Saved, but the world could not be shown again: ${(err as Error).message}. Reload the page.`, 'danger', 9000)
    }
  } finally {
    saving = false
  }
  refresh()
}
addEventListener('beforeunload', (e) => {
  if (unsaved()) e.preventDefault()
})

setMode(mode)
/*
 * ACTIVE ONLY WHEN IT IS THE MODE YOU ARE IN.
 *
 * Embedded, this shares a document with the world editor, so two things have to stop when it is
 * hidden: the render loop, which would otherwise draw a whole 3D scene behind a 2D map forever,
 * and the key handler, which would otherwise answer to keys the map is using.
 */
let active = !mounts
export function setActive(on: boolean) {
  active = on
  if (on) {
    resize()
    orbit.enabled = true
  }
}
/** Point the editor at a world. Called by the host when the picker changes. */
export async function openSite(slug: string): Promise<string | null> {
  if (site?.manifest.slug === slug) return slug
  return loadSite(slug)
}
/** Which site it is looking at, so the host can tell whether it has to load one. */
export const currentSite = () => site?.manifest.slug ?? null

/**
 * Drop an asset from the roster onto the ground under the cursor.
 *
 * Rich, 2026-09-28: "We should be able to drag from the roster, place it on the map, set the pose,
 * that's it." The roster lives in the host's inspector and knows nothing about cameras, so it
 * hands over the asset and the screen point and this does the raycast — the same one every click
 * in this editor goes through, so a drop lands exactly where a click would have.
 *
 * False means the cursor was not over the terrain, which the caller reports rather than placing
 * something at an arbitrary point the person did not choose.
 */
export async function dropAsset(assetId: string, clientX: number, clientY: number): Promise<boolean> {
  if (!site) return false
  const pt = groundAt({ clientX, clientY } as PointerEvent)
  if (!pt) return false
  const ok = await place.addAt(assetId, pt.x, pt.y)
  if (ok) refresh()
  return ok
}

/** Arm an asset so the next click on the ground places it — the keyboard-and-click route. */
export function armAsset(assetId: string | null) {
  place.arming = assetId
  refresh()
}

/** What can be placed, for a roster that lives outside this module. */
export const placeCatalog = () => place.catalog.assets

// For probes: what is actually in the placements document. A drop that "worked" has to be
// visible as an item in the document, not as an event that fired.
;(window as unknown as { __apexPlace: unknown }).__apexPlace = {
  count: () => place.doc.items.length,
  last: () => place.doc.items[place.doc.items.length - 1] ?? null,
  armed: () => place.arming,
}

const clock = new THREE.Clock()
function frame() {
  const dt = Math.min(0.1, clock.getDelta())
  // Hidden: keep the loop alive but draw nothing. Stopping it entirely would mean re-entering the
  // mode had to restart it, and a loop that can be started twice eventually is.
  if (!active) {
    clock.getDelta()
    roads.setShown(false)
    rail.update(false)
    requestAnimationFrame(frame)
    return
  }
  if (preview.open) {
    roads.setShown(false)
    rail.update(false)
    preview.tick(dt, clock.elapsedTime)
    preview.render(renderer)
  } else {
    const t0 = performance.now()
    orbit.tick(dt)
    mapFrame()
    const t1 = performance.now()
    place.fitHandles()
    stunts.fitHandles()
    renderer.render(scene, camera)
    const i = mapPerf.n++ % MAP_PERF_N
    mapPerf.nav[i] = t1 - t0
    mapPerf.render[i] = performance.now() - t1
    mapPerf.calls[i] = renderer.info.render.calls
  }
  requestAnimationFrame(frame)
}
/**
 * What the navigation and the map cost, frame by frame: the camera and map work on this thread,
 * the render call, and the draw calls it issued. For probes (`piedmont.mapPerf()`): "it is fast" is
 * a percentile, not an impression.
 */
const MAP_PERF_N = 600
const mapPerf = { n: 0, nav: new Float32Array(MAP_PERF_N), render: new Float32Array(MAP_PERF_N), calls: new Float32Array(MAP_PERF_N) }
;(window as unknown as { __mapPerf: unknown }).__mapPerf = () => {
  const k = Math.min(mapPerf.n, MAP_PERF_N)
  return { n: mapPerf.n, nav: [...mapPerf.nav.slice(0, k)], render: [...mapPerf.render.slice(0, k)], calls: [...mapPerf.calls.slice(0, k)] }
}

const _look = new THREE.Vector3()
/**
 * What the map needs each frame from where the camera is.
 *
 * THE GROUND FOLLOWS THE CAMERA. The pyramid streams finer tiles toward the eye — but only when
 * somebody tells it where the eye is, and the editor never did (the game does, from `updateNear`):
 * it primed once at the start and the rest of a 40 km world stayed at the overview's 11.7 m a
 * pixel however close you came. The same call the game makes, with the look-at point as the focus.
 *
 * THE HAZE FOLLOWS THE DISTANCE. The season's fog is right for a driver; from 40 km up it is a
 * 70 % veil over the map (summer's 1.8e-5 at that range). It thins with the look distance and is
 * back at full strength from 2.5 km in, where it was always negligible anyway. The preview sets its
 * own and puts this back when it closes.
 */
/**
 * THE GROUND, AS A MAP SHOWS IT: the overview photograph underneath, a pyramid tile over it only
 * where that tile has a photograph of its own.
 *
 * The game hides the overview mesh once a pyramid tile covers the eye, because from a car the tile
 * under you is all that matters. The editor sees forty kilometres at once, with tiles of every
 * level resident across it — and the two surfaces, the overview's 8 m DEM and a tile's 2 m one,
 * were both drawn. This renderer runs a logarithmic depth buffer, which writes gl_FragDepth, so
 * the polygon offset that is meant to let the finer tile win does nothing: the two interleaved
 * by whichever was a few centimetres higher (dc-metro's Rock Creek came out camouflage). And a
 * tile the bake has no NAIP for (`naip: false` — parts of the District) is bare turf for good,
 * covering an overview that does have a picture of the place.
 *
 * So, here and only while the editor is drawing: the overview is drawn FIRST and writes no depth,
 * an underlay every tile simply paints over; and a tile is shown only once it wears a photograph
 * (with imagery off every tile shows, bare, as before). Nothing about the site changes — the
 * preview, which is the game's view, puts the overview's depth back (`openPreview`).
 */
function editorGround() {
  if (!site) return
  const ov = site.terrain
  const m = ov.material as THREE.Material
  if (m.depthWrite) {
    m.depthWrite = false
    // before EVERY tile: the pyramid gives its levels negative orders of their own (−11 … −9 were
    // resident here), and a tile drawn ahead of the underlay let the underlay win the depth test
    // wherever its coarser surface stood higher — the same camouflage by another route
    ov.traverse((o) => { o.renderOrder = -1000 }) // it is a sheet of tiles where the site has no pyramid
    // and whole: it lies under tiles that may be hidden, so it is not cut to them here
    ;(m.userData.sheetMine as { value: number }).value = -1
  }
  ov.visible = true
  // every frame, not every few: a tile drawn even once before its photo compiles its bare program
  // (see the note at `mat.needsUpdate` in lod/pyramidstream.ts), and it is a few dozen children
  const imageryOn = groundImagery
  const pyr = site.group.children.find((o) => o.type === 'Group' && o.name === 'terrain')
  for (const t of pyr?.children ?? []) {
    const mm = (t as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined
    t.visible = !imageryOn || !!mm?.map
  }
}
/** the imagery layer's state, read once per toggle rather than per frame */
let groundImagery = true
/** the game's view: the overview occludes again */
function gameGround() {
  if (!site) return
  ;(site.terrain.material as THREE.Material).depthWrite = true
  site.terrain.traverse((o) => { o.renderOrder = 0 })
  ;((site.terrain.material as THREE.Material).userData.sheetMine as { value: number }).value = 0
  const pyr = site.group.children.find((o) => o.type === 'Group' && o.name === 'terrain')
  for (const t of pyr?.children ?? []) t.visible = true
}

function mapFrame() {
  if (!site) return
  const eye = camera.position
  const pyr = site.pyramidStream
  if (pyr) {
    const g = site.heightAt(eye.x, -eye.z)
    camera.getWorldDirection(_look)
    pyr.update(eye.x, -eye.z, false, { agl: Number.isFinite(g) ? Math.max(0, eye.y - g) : 0, fx: _look.x, fy: _look.y, fz: _look.z, focusX: orbit.target.x, focusNorth: -orbit.target.z })
  }
  editorGround()
  const fog = scene.fog as THREE.FogExp2 | null
  if (fog) fog.density = LOOK[season].fog * Math.min(1, 2500 / Math.max(1, orbit.distance))
  const mpp = orbit.metresPerPixel
  const focus = { x: orbit.target.x, y: -orbit.target.z }
  roads.setShown(true)
  roads.update(mpp, focus, orbit.moving)
  footprints.update(mpp, focus, mpp * Math.max(canvas.clientWidth, canvas.clientHeight) * 0.75)
  rail.update(true)
}
// EMBEDDED, THE HOST SAYS WHICH WORLD. On its own page the editor opens the hash's site or the
// first one; inside the world editor that first site loaded UNDER whatever the host asked for,
// and the two builds raced (see `loadSite`). The host calls `openSite`; here only the list.
if (mounts) {
  fetchJSON<{ sites: IndexEntry[] }>('/sites/index.json').then((idx) => ui.setSites(idx.sites, idx.sites[0]?.slug ?? '')).catch(() => {})
  frame()
} else loadIndex().then(frame).catch((e) => status(`failed: ${e.message}`))
