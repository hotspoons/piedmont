// The three authored files, and how they get to and from disk.
//
// All live BESIDE the bake (data/sites/<slug>/{adjustments,placements,structures}
// .json), not inside web/ — the bake owns web/ and would overwrite them. In dev the Vite
// middleware serves them at /sites/<slug>/*.json and accepts a PUT back to the same path; that is
// the only writable path in the app. `python -m piedmont_bake areas` writes adjustments.json too,
// seeding the areas this editor then tunes, so the two must agree on the shape exactly.

import type { Manifest } from '../../world/site'
import { param } from '../../url'

/** Every knob an area can turn. NOTHING may be added here without telling the main agent: the
 *  viewer (scene.ts) consumes this key set to decide what a polygon does to trees, grass, the
 *  ground and the pavement. Neutral means "leave what the data inferred alone". */
export interface Adjust {
  canopy_scale: number
  canopy_offset_m: number
  tree_density: number
  grass_height: number
  grass_density: number
  ground_offset_m: number
  surface_class: string | null
  species: string | null
  /** how much paint: none / centre line only / centre + edge + lane lines. null = as inferred */
  markings: string | null
  /** which centre line. OSM has no `overtaking` tag on any baked site, so a passing zone cannot
   *  come from the data — it is authored here or inferred from sight distance by road-and-car. */
  centre_line: string | null
  /** what grows on the ground inside this polygon, where it is not simply verge */
  cover: string | null
  /** with `cover: 'crop'`, which crop */
  crop: string | null
  /** row direction as a compass bearing, and the gap between rows. Only read when cover=crop, so
   *  0 is a safe neutral rather than a sentinel. */
  row_heading_deg: number
  row_spacing_m: number
  /** the bridges whose middle is in the area: their kind and how they are made (world/bridges/bridgetype.ts).
   *  null, and 0 for the span, leave it to the game */
  bridge: string | null
  bridge_rail: string | null
  bridge_pier: string | null
  bridge_colour: string | null
  bridge_span_m: number
  /** the streams through the area (world/streambed.ts): what they run over, null as it was measured, and how wide, 1 as it was measured */
  stream_bed: string | null
  stream_width: number
}

export interface Area {
  id: string
  name: string
  /** where the proposal came from: canopy | structure | surface, absent for hand-drawn */
  source?: string
  /** SITE frame, metres: x east, y north. Closed implicitly — the last vertex joins the first. */
  polygon: [number, number][]
  adjust: Adjust
}

/**
 * Which frame a file's coordinates are in.
 *
 * On 2026-09-22 the road band moved from UTM-relative metres to true ENU. Every authored polygon
 * stayed where it was written and the world rotated by the grid convergence underneath it — a
 * median of 40 m off the road each band was drawn around, up to 439 m, with nothing erroring,
 * nothing logging, and every polygon still drawing a perfectly plausible shape. A file of
 * coordinates must say which frame it is in.
 */
export interface FrameStamp {
  kind?: string
  epsg?: number
  anchor?: { lon: number; lat: number; h?: number }
}

/** The stamp to write into a file saved against this manifest. */
export function frameOf(manifest: Manifest): FrameStamp {
  const f = (manifest as unknown as { frame?: FrameStamp }).frame ?? {}
  return { kind: f.kind ?? 'utm', epsg: f.epsg, anchor: f.anchor }
}

/*
 * WHETHER A FILE IS IN THE BAKE'S FRAME is measured, not dated: `checkFrame` in framecheck.ts asks
 * the roads whether a document's shapes sit on them as written or only after the old UTM→ENU turn.
 * The rule that used to live here — "no stamp, so maybe before 2026-09-22, so say so" — put a red
 * banner over five Beltway zones written over MCP on 2026-10-08 in exactly the frame the bake
 * serves (Rich, 2026-10-10: "This screenshot about zones.json is bullshit").
 */

export interface Adjustments {
  version: 1
  frame?: FrameStamp
  areas: Area[]
}

export interface Placement {
  id: string
  asset: string
  x: number
  y: number
  /** null = sit on the ground; the viewer resolves it from site.groundAt */
  z: number | null
  yaw_deg: number
  scale: number
  snap: 'ground' | 'free'
  tags: string[]
  /**
   * Set on a generated (`g-`) item the moment a human touches it. Regeneration then leaves it
   * alone. This is the whole override story: you are never editing a file that is about to be
   * rewritten out from under you, and you never have to remember which ones you fixed.
   * Absent on hand-placed items, which are never regenerated anyway.
   */
  locked?: boolean
}

/** What autogen remembers between runs. The viewer ignores it; only `items` is rendered. */
export interface AutogenState {
  /** the knobs, plus `allow`: the catalog ids Grow may use */
  params: Record<string, number | boolean | string[]>
  /** generated ids the human deleted — regeneration must not bring them back */
  deleted: string[]
  ran?: string
}

export interface Placements {
  version: 1
  frame?: FrameStamp
  items: Placement[]
  autogen?: AutogenState
}

/** A generated item, as opposed to one a human placed by hand. */
export const isGenerated = (p: Placement) => p.id.startsWith('g-')

/**
 * What a human says the road does where the lidar could not tell. Intervals are ALONG-TRACK
 * metres on the site's spine (`manifest.spine`, `site.spineAt(s)`), never x/y: a re-bake that
 * moves the centreline sideways keeps the bridge over the road.
 *
 *   flatten      the grade between the two ends is a straight line (the viewer applies it to the
 *                spline before anything is built, so the strip, car and paint follow)
 *   suppress     detected structures (profile.json) inside the interval are ignored
 *   bridge_over  `asset` centred at mid-interval, long axis ACROSS the road (+ yaw_offset_deg),
 *                scaled so its long axis = span_m, underside at road + clearance_m, abutments on
 *                the ground
 *
 * The four bridge keys are present only on `bridge_over`. The viewer (src/structures.ts, the
 * main agent's) consumes this key set — nothing may be added without telling them.
 */
export type StructureKind = 'bridge_over' | 'flatten' | 'suppress'

export interface StructureItem {
  id: string
  name: string
  kind: StructureKind
  s_start: number
  s_end: number
  clearance_m?: number
  asset?: string
  span_m?: number
  yaw_offset_deg?: number
}

/**
 * The kind of ONE bridge the map already has, on any road, path or railway. `bridge` is its id in the bake's
 * `bridges.json` (`site.bridges.list()`); x and y are for people, and for finding it. What is absent is left to the
 * game's own rules, and to the areas it stands in.
 */
export interface BridgeTypeItem {
  id: string
  name: string
  kind: 'bridge_type'
  bridge: string
  x: number
  y: number
  type?: string
  rail?: string
  pier?: string
  colour?: string
  span_m?: number
}

/** Which of two lines is above the other where they cross, against what the bake worked out (`web/levels.json`). The next bake follows it. */
export interface LevelOrderItem {
  id: string
  name: string
  kind: 'level_order'
  over: string
  under: string
  x: number
  y: number
}

export interface Structures {
  version: 1
  items: (StructureItem | BridgeTypeItem | LevelOrderItem)[]
}
export const isBridgeType = (it: Structures['items'][number]): it is BridgeTypeItem => it.kind === 'bridge_type'
export const isLevelOrder = (it: Structures['items'][number]): it is LevelOrderItem => it.kind === 'level_order'

export const STRUCTURE_KINDS: { kind: StructureKind; label: string; note: string }[] = [
  { kind: 'bridge_over', label: 'Bridge over the road', note: 'A bridge you drive under.' },
  { kind: 'flatten', label: 'Smooth the road', note: 'One even slope between two points, where the measured road has a bump that is not there.' },
  { kind: 'suppress', label: 'Remove a false bridge', note: 'Where a tree or a sign was taken for a bridge.' },
]

export const NEUTRAL: Adjust = {
  canopy_scale: 1,
  canopy_offset_m: 0,
  tree_density: 1,
  grass_height: 1,
  grass_density: 1,
  ground_offset_m: 0,
  surface_class: null,
  species: null,
  markings: null,
  centre_line: null,
  cover: null,
  crop: null,
  row_heading_deg: 0,
  row_spacing_m: 0.76,
  bridge: null,
  bridge_rail: null,
  bridge_pier: null,
  bridge_colour: null,
  bridge_span_m: 0,
  stream_bed: null,
  stream_width: 1,
}

/** The texture sets pipelines/surfaces/gen.py bakes; `null` means "whatever the classifier said". */
export const SURFACE_CLASSES = ['asphalt_new', 'asphalt_aged', 'asphalt_patched', 'chipseal', 'concrete', 'shoulder_gravel']

/** What trees.ts can actually grow; `null` means "pick by height as usual". */
export const SPECIES = ['oak', 'ash', 'aspen', 'pine']

/** What a bridge can be, in the words of the panel; the values are the engine's (world/bridges/bridgetype.ts), and a test holds the two together. */
export const BRIDGE_CHOICES: Record<'bridge' | 'bridge_rail' | 'bridge_pier' | 'bridge_colour', { value: string; label: string }[]> = {
  bridge: [
    { value: 'culvert', label: 'Culvert' }, { value: 'slab', label: 'Concrete slab' }, { value: 'beam', label: 'Concrete beams' }, { value: 'steel', label: 'Steel girders' }, { value: 'box', label: 'Concrete box' },
    { value: 'haunched', label: 'Deep over its piers' }, { value: 'truss', label: 'Steel truss' }, { value: 'arch', label: 'Arches' }, { value: 'cable', label: 'Cable-stayed' }, { value: 'suspension', label: 'Suspension' }, { value: 'timber', label: 'Timber' },
  ],
  bridge_rail: [{ value: 'barrier', label: 'Concrete barrier' }, { value: 'balustrade', label: 'Stone parapet' }, { value: 'guard', label: 'Guard rail' }, { value: 'railing', label: 'Railing' }, { value: 'none', label: 'Nothing' }],
  bridge_pier: [{ value: 'columns', label: 'Columns and a cap' }, { value: 'wall', label: 'A wall' }, { value: 'single', label: 'One column' }],
  bridge_colour: [{ value: 'concrete', label: 'Concrete' }, { value: 'white', label: 'White' }, { value: 'stone', label: 'Stone' }, { value: 'green', label: 'Green' }, { value: 'blue', label: 'Blue' }, { value: 'grey', label: 'Grey' }, { value: 'rust', label: 'Rust brown' }, { value: 'red', label: 'Red' }, { value: 'wood', label: 'Wood' }],
}

/**
 * The dropdown vocabularies, and who consumes each one. A `null` selection always means "as the
 * bake inferred it", which is why every one of these is optional rather than defaulted.
 */
export const PICKERS: { key: keyof Adjust; group: AdjustGroup; label: string; options: { value: string; label: string }[]; note: string }[] = [
  { key: 'species', group: 'trees', label: 'Kind of tree', options: SPECIES.map((value) => ({ value, label: value.charAt(0).toUpperCase() + value.slice(1) })), note: 'The trees close to you. As measured picks them by height.' },
  { key: 'cover', group: 'ground', label: 'What grows here', options: [{ value: 'crop', label: 'A crop, in rows' }, { value: 'pasture', label: 'Pasture' }, { value: 'orchard', label: 'Orchard' }, { value: 'scrub', label: 'Scrub' }, { value: 'bare', label: 'Bare ground' }], note: 'Away from the mown edge of the road.' },
  { key: 'crop', group: 'ground', label: 'Crop', options: [{ value: 'corn', label: 'Corn' }, { value: 'soy', label: 'Soy' }, { value: 'wheat', label: 'Wheat' }, { value: 'hay', label: 'Hay' }, { value: 'fallow', label: 'Fallow, nothing sown' }], note: '' },
  { key: 'surface_class', group: 'road', label: 'Road surface', options: [{ value: 'asphalt_new', label: 'New asphalt' }, { value: 'asphalt_aged', label: 'Old asphalt' }, { value: 'asphalt_patched', label: 'Patched asphalt' }, { value: 'chipseal', label: 'Chip seal' }, { value: 'concrete', label: 'Concrete' }, { value: 'shoulder_gravel', label: 'Gravel' }], note: 'For the road where it crosses this area.' },
  { key: 'markings', group: 'road', label: 'Painted lines', options: [{ value: 'none', label: 'No lines' }, { value: 'class', label: 'Centre line only' }, { value: 'full', label: 'Centre, edges and lanes' }], note: '' },
  { key: 'centre_line', group: 'road', label: 'Centre line', options: [{ value: 'dashed', label: 'Dashed: overtake either way' }, { value: 'solid', label: 'Solid: no overtaking' }, { value: 'solid_left', label: 'Solid on the left' }, { value: 'solid_right', label: 'Solid on the right' }], note: '' },
  { key: 'stream_bed', group: 'stream', label: 'What they run over', options: [{ value: 'rocky', label: 'Rock and boulders' }, { value: 'gravel', label: 'Gravel' }, { value: 'sandy', label: 'Sand' }, { value: 'muddy', label: 'Mud' }], note: 'A stream goes by the area its middle is in, for its whole length. Shows when the map is loaded again.' },
  { key: 'bridge', group: 'bridge', label: 'Kind of bridge', options: BRIDGE_CHOICES.bridge, note: 'For every bridge whose middle is in this area. One bridge alone is set under Bridges.' },
  { key: 'bridge_rail', group: 'bridge', label: 'At its edges', options: BRIDGE_CHOICES.bridge_rail, note: '' },
  { key: 'bridge_pier', group: 'bridge', label: 'What it stands on', options: BRIDGE_CHOICES.bridge_pier, note: 'Where a road below is in the way, whatever fits stands there instead.' },
  { key: 'bridge_colour', group: 'bridge', label: 'Colour', options: BRIDGE_CHOICES.bridge_colour, note: 'Of its steel, or of the stone of an arch.' },
]

/** Shown only when `cover === 'crop'`: the rows themselves. */
export const CROP_FIELDS: { key: keyof Adjust; label: string; step: number; note: string }[] = [
  { key: 'row_heading_deg', label: 'Rows run towards (°)', step: 1, note: '0 is north, 90 is east. Picking a crop sets it along the road.' },
  { key: 'row_spacing_m', label: 'Between rows (m)', step: 0.02, note: '0.76 m is a row of corn in the US.' },
]

export type AdjustGroup = 'trees' | 'grass' | 'ground' | 'road' | 'bridge' | 'stream'

export interface SliderDef {
  key: keyof Adjust
  group: AdjustGroup
  label: string
  min: number
  max: number
  step: number
  unit?: string
  percent?: boolean
  /** What the game does with it, on hover: two of these have limits. */
  note: string
}

/** One slider each, in panel order. */
export const SLIDERS: SliderDef[] = [
  // Thinning only. The viewer picks trees out of canopy cells, so there is nothing to add trees
  // from above 1 — a density of 2 would need cells the lidar never measured.
  { key: 'tree_density', group: 'trees', label: 'How many trees', min: 0, max: 1, step: 0.05, percent: true, note: 'Takes trees away. 100% is every tree that was measured, and there are no more than that' },
  { key: 'canopy_scale', group: 'trees', label: 'Tree height', min: 0.2, max: 3, step: 0.05, unit: '×', note: 'Times the height that was measured' },
  { key: 'canopy_offset_m', group: 'trees', label: 'Taller by', min: -10, max: 20, step: 0.5, unit: 'm', note: 'Added after the height above' },
  { key: 'grass_density', group: 'grass', label: 'How thick', min: 0, max: 3, step: 0.05, unit: '×', note: 'How many blades of grass' },
  { key: 'grass_height', group: 'grass', label: 'How tall', min: 0, max: 3, step: 0.05, unit: '×', note: 'How long the blades are' },
  { key: 'ground_offset_m', group: 'ground', label: 'Raise the ground', min: -10, max: 10, step: 0.25, unit: 'm', note: 'Beside the road. It fades in from the edge, so the road itself never moves' },
  { key: 'stream_width', group: 'stream', label: 'How wide', min: 0.3, max: 3, step: 0.1, unit: '×', note: 'Times the width that was measured, inside the area. Shows when the map is loaded again' },
  { key: 'bridge_span_m', group: 'bridge', label: 'Between piers', min: 0, max: 150, step: 1, unit: 'm', note: 'About how far apart its piers stand. 0 leaves it to the kind of bridge' },
]

// `location` guarded: the pure parts of this module (the frame check) are unit-tested under node
const base = param('data') ?? ''
/** Saving writes through the dev middleware; a remote ?data= bucket is read-only. */
export const CAN_SAVE = base === ''

export async function loadDoc<T>(path: string, empty: T): Promise<T> {
  const r = await fetch(`${base}${path}`, { cache: 'no-cache' })
  if (r.status === 404) return empty // never authored yet — that is not an error
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`)
  // A file that does not exist yet does NOT come back as a 404 in dev: the bake middleware calls
  // next(), Vite's SPA fallback answers with index.html, and `r.json()` dies on a tag. Sniff the
  // body. A body that opens with `{` and still fails to parse is a real file we have corrupted,
  // and that must throw — returning `empty` there would silently overwrite the human's edits on
  // the next save.
  const text = (await r.text()).trimStart()
  if (!text.startsWith('{')) return empty
  return JSON.parse(text) as T
}

async function save(path: string, body: unknown): Promise<number> {
  if (!CAN_SAVE) throw new Error('read-only: this viewer is pointed at a published bucket')
  const r = await fetch(path, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body, null, 1) })
  const j = (await r.json()) as { ok: boolean; bytes?: number; error?: string }
  if (!r.ok || !j.ok) throw new Error(j.error ?? `HTTP ${r.status}`)
  return j.bytes ?? 0
}

/**
 * Areas written before a key existed do not have it, and `undefined` is not `NEUTRAL[key]`: the
 * crop-row default is "set it from the road when it is still 0", and an absent key is never 0, so
 * it silently never fired and the two row fields never reached the file. Fill every area's
 * `adjust` from NEUTRAL on the way in and the rest of the editor can assume a complete object.
 * The viewer reads `adjust` as a Partial and does not care either way.
 */
export async function loadAdjustments(slug: string): Promise<Adjustments> {
  const doc = await loadDoc<Adjustments>(`/sites/${slug}/adjustments.json`, { version: 1, areas: [] })
  for (const a of doc.areas) a.adjust = { ...NEUTRAL, ...a.adjust }
  return doc
}
export const saveAdjustments = (slug: string, doc: Adjustments) => save(`/sites/${slug}/adjustments.json`, doc)
export const loadPlacements = (slug: string) => loadDoc<Placements>(`/sites/${slug}/placements.json`, { version: 1, items: [] })
export const savePlacements = (slug: string, doc: Placements) => save(`/sites/${slug}/placements.json`, doc)
export const loadStructures = (slug: string) => loadDoc<Structures>(`/sites/${slug}/structures.json`, { version: 1, items: [] })
export const saveStructures = (slug: string, doc: Structures) => save(`/sites/${slug}/structures.json`, doc)

/** Lowest free `a-NN` / `p-NN` / `st-NN`, so hand-drawn ids never collide with the generated ones. */
export function nextId(prefix: string, taken: Iterable<string>): string {
  const used = new Set(taken)
  for (let i = 1; i < 1000; i++) {
    const id = `${prefix}-${String(i).padStart(2, '0')}`
    if (!used.has(id)) return id
  }
  return `${prefix}-${Date.now()}`
}

/** Even-odd point-in-polygon in the site frame; picking an area under the cursor. */
export function inside(poly: [number, number][], x: number, y: number): boolean {
  let hit = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]
    const [xj, yj] = poly[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit
  }
  return hit
}

/** Shoelace area, m² — the panel shows it so a stray click is obvious. */
export function areaOf(poly: [number, number][]): number {
  let a = 0
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) a += poly[j][0] * poly[i][1] - poly[i][0] * poly[j][1]
  return Math.abs(a) / 2
}
