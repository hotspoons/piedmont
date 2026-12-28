// WHAT KIND OF BRIDGE THIS IS, from what it has to do: how far, how high, over what, for whom, and what the map says
// of it. One rule each, all of them here, and pure. A person's word (an area or one bridge in the world editor)
// comes before all of it. The table is in docs/dev/roads.md ("Bridges").

export const BRIDGE_TYPES = ['culvert', 'slab', 'beam', 'steel', 'box', 'haunched', 'truss', 'arch', 'cable', 'suspension', 'timber'] as const
export type BridgeType = (typeof BRIDGE_TYPES)[number]
export const BRIDGE_RAILS = ['barrier', 'balustrade', 'guard', 'railing', 'none'] as const
export type BridgeRail = (typeof BRIDGE_RAILS)[number]
export const BRIDGE_PIERS = ['columns', 'wall', 'single'] as const
export type BridgePier = (typeof BRIDGE_PIERS)[number]
export const BRIDGE_COLOURS = ['concrete', 'white', 'stone', 'green', 'blue', 'grey', 'rust', 'red', 'wood'] as const
export type BridgeColour = (typeof BRIDGE_COLOURS)[number]

/** what a person can say of a bridge; null, 0 or nothing leaves it to the rules */
export interface BridgeSay { type?: string | null; rail?: string | null; pier?: string | null; colour?: string | null; span_m?: number | null }

export interface BridgeTags { structure?: string; bridge?: string; movable?: string; layer?: number; name?: string; surface?: string; covered?: string; maxweight?: string; built?: string; material?: string }

export interface BridgeFacts {
  on: 'road' | 'path' | 'rail'
  /** OSM's class of the road, the path or the railway */
  highway: string | null
  /** metres: end to end, from parapet to parapet, and from the lowest earth to the road */
  length: number
  width: number
  high: number
  /** the longest stretch of road or railway below in which no pier can stand, m */
  need: number
  /** the longest stretch of water below, m */
  water: number
  /** the tightest bend on it, m; Infinity when straight */
  radius: number
  /** the bigger bridge whose deck this one runs into: the two are made alike, or their undersides would not meet */
  joins?: { type: BridgeType; colour: BridgeColour } | null
  tags: BridgeTags
}

export interface BridgeDesign {
  type: BridgeType
  /** the span it is built with where nothing is in the way, m */
  span: number
  rail: BridgeRail
  pier: BridgePier
  /** of its girders, trusses, towers and cables, or of its stone */
  colour: BridgeColour
  /** the rule that chose it, for the editor */
  why: string
}

/** the span each kind is built with, m: the usual, the most */
const SPANS: Record<BridgeType, [number, number]> = {
  culvert: [8, 14], slab: [12, 18], beam: [30, 44], steel: [48, 90], box: [42, 80], haunched: [72, 150],
  truss: [55, 130], arch: [38, 90], cable: [260, 480], suspension: [600, 1400], timber: [6, 12],
}

const BIG = /^(motorway|trunk|primary)/

/** the kinds a ramp takes over from the deck it runs into, and as what */
const ALIKE: Partial<Record<BridgeType, BridgeType>> = { beam: 'beam', steel: 'steel', box: 'box', haunched: 'box' }

const said = <T extends string>(v: string | null | undefined, of: readonly T[]): T | null => (of as readonly string[]).includes(v ?? '') ? (v as T) : null

/** what the map calls it, where that settles it */
function tagged(f: BridgeFacts): [BridgeType, string] | null {
  const t = f.tags, s = t.structure ?? '', b = t.bridge ?? ''
  if (/suspension/.test(s)) return ['suspension', 'mapped as a suspension bridge']
  if (/cable/.test(s)) return ['cable', 'mapped as cable-stayed']
  if (/truss|cantilever/.test(s) || b === 'cantilever') return ['truss', `mapped as a ${s || b}`]
  if (s === 'arch' || b === 'aqueduct') return ['arch', 'mapped as an arch']
  if (s === 'humpback' && f.length < 60) return ['arch', 'mapped as a humpback bridge']
  if (/floating/.test(s) || b === 'pontoon') return ['slab', 'mapped as floating']
  if (b === 'boardwalk' || b === 'trestle' && f.on !== 'rail' || b === 'covered' || t.covered === 'yes' && f.length < 80 || t.material === 'wood' || t.surface === 'wood') return ['timber', 'mapped as wood']
  if (t.movable && f.length > 120) return ['haunched', `mapped as a ${t.movable}`]
  return null
}

function byRule(f: BridgeFacts): [BridgeType, string] {
  const hw = f.highway ?? '', big = BIG.test(hw), link = hw.endsWith('_link'), L = f.length, m = (v: number) => `${Math.round(v)} m`
  if (f.on === 'path') {
    if (L < 9) return ['slab', `a path, ${m(L)} long`]
    if (f.high < 3 && L < 40) return ['timber', `a path, ${m(L)} long and low`]
    if (L <= 48 || Math.max(f.need, f.water) >= 30) return ['truss', `a path, ${m(L)} long, in one piece from a works`]
    return ['steel', `a path, ${m(L)} long`]
  }
  if (f.on === 'rail') {
    if (L <= 9) return ['slab', `a railway, ${m(L)} long`]
    if (f.need >= 45) return ['truss', `a railway with ${m(f.need)} to clear at once`]
    return ['steel', `a railway: plate girders`]
  }
  // a ramp is a box where the bridge is haunched; the other half of a pair is the same
  const alike = f.joins && ALIKE[f.joins.type] && (link ? ALIKE[f.joins.type] : f.joins.type)
  if (alike && L > 20) return [alike, 'made as the deck it runs into']
  if (L <= 12 && f.need < 8) return f.high < 3.5 ? ['culvert', `${m(L)} long and low`] : ['slab', `${m(L)} long`]
  if (L <= 20) return ['slab', `${m(L)} long`]
  if (f.water > 900 && big && f.high > 35) return ['suspension', `${m(f.water)} of water, ${m(f.high)} up`]
  if (f.water > 500 && big && f.high > 32) return ['cable', `${m(f.water)} of water, ${m(f.high)} up`]
  if (f.need >= 45) return ['steel', `${m(f.need)} to clear at once`]
  if (f.radius < 260 && L > 60 || link && L > 110) return ['box', link ? 'a long ramp' : `bends at ${m(f.radius)}`]
  if (f.water >= 150 && L >= 250 && f.high > 12 && big) return ['haunched', `a big road over ${m(f.water)} of water`]
  if (!big && !link && f.water > 28 && L >= 32 && L <= 75 && f.width < 13) return ['truss', `a small road over ${m(f.water)} of water`]
  if (f.high > 22) return ['steel', `${m(f.high)} up`]
  return ['beam', 'nothing else is asked of it']
}

/** the kind of bridge, and how it is made. `say` is a person's word, the smallest area first. */
export function designBridge(f: BridgeFacts, say: BridgeSay | null = null): BridgeDesign {
  const own = said(say?.type, BRIDGE_TYPES)
  const [type, why] = own ? [own, 'set by hand'] as [BridgeType, string] : tagged(f) ?? byRule(f)
  const [usual, most] = SPANS[type], old = Number(/\d{4}/.exec(f.tags.built ?? '')?.[0] ?? NaN) < 1945
  let span = usual
  if (f.on === 'path' && type === 'steel') span = 28
  if (f.on === 'rail' && type === 'steel') span = 24
  if (type === 'truss' && f.length <= 70) span = f.length
  // tall piers are dear: fewer of them, and further apart
  if (type === 'beam' || type === 'steel' || type === 'box') span = Math.max(span, Math.min(most, 1.5 * f.high + 8))
  if (type === 'arch') span = Math.min(most, Math.max(14, Math.min(Math.max(usual, 1.3 * f.high), 4.5 * f.high)))
  // the longest thing in the way sets it, as far as the kind goes
  if (f.need + 5 > span) span = Math.min(most, f.need + 5)
  if (say?.span_m && say.span_m > 0) span = Math.min(1600, Math.max(4, say.span_m))
  const rail = said(say?.rail, BRIDGE_RAILS) ?? (
    f.on === 'rail' ? 'railing' : f.on === 'path' ? 'railing' : type === 'timber' || type === 'culvert' && !BIG.test(f.highway ?? '') ? 'guard' : type === 'arch' || old ? 'balustrade' : 'barrier')
  const pier = said(say?.pier, BRIDGE_PIERS) ?? (type === 'arch' || type === 'haunched' || f.on === 'rail' ? 'wall' : type === 'box' || f.width < 9 ? 'single' : 'columns')
  const colour = said(say?.colour, BRIDGE_COLOURS) ?? (
    type === 'timber' ? 'wood' : type === 'arch' ? 'stone' : type === f.joins?.type ? f.joins.colour : type === 'steel' ? (f.on === 'rail' ? 'rust' : f.on === 'path' ? 'rust' : f.length > 200 ? 'green' : 'grey') : type === 'truss' ? (f.on === 'path' ? 'rust' : 'green') : type === 'cable' || type === 'suspension' ? 'white' : 'concrete')
  return { type, span, rail, pier, colour, why }
}

/** how deep the deck is under the road with a span of `l` metres, at the pier and in the middle of the span */
export function depthsOf(type: BridgeType, l: number, on: BridgeFacts['on'] = 'road'): [pier: number, mid: number] {
  const c = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v)), same = (v: number): [number, number] => [v, v]
  if (on === 'path') return same(type === 'steel' ? c(l / 24, 0.5, 1.2) : type === 'truss' || type === 'cable' || type === 'suspension' ? 0.35 : type === 'timber' ? 0.35 : c(l / 24, 0.25, 0.9))
  if (type === 'haunched') return [c(l / 17, 2.2, 7), c(l / 38, 1.5, 3)]
  return same(type === 'culvert' ? 0.45 : type === 'slab' ? c(l / 22, 0.45, 0.9) : type === 'beam' ? c(l / 19 + 0.25, 0.9, 2.2) : type === 'steel' ? c(l / (on === 'rail' ? 12 : 24) + 0.25, 1.1, 3.6)
    : type === 'box' ? c(l / 20, 1.8, 4) : type === 'truss' ? 1.1 : type === 'arch' ? 0.7 : type === 'timber' ? 0.7 : 2.2)
}
