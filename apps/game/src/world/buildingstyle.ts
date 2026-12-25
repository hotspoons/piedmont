// What KIND of building a footprint is, and the proportions that kind is built to.
//
// A city drawn from one facade reads as one building repeated. What tells a 1920s limestone block
// from a 1970s office slab at a glance is not its texture but its proportions: how wide a bay is,
// how much of the wall is glass, how deep the glass sits, how tall a storey is, what happens at
// the top. So a building gets a STYLE here, from what the map says about it (its `building=` tag,
// its name, its use) and failing that from its size and a hash, and everything downstream follows
// from the style: the shader (visuals/facadeproc.ts) draws the openings, the massing
// (world/massing.ts) builds the parapet, the cornices and what stands on the roof.
//
// NO THREE AND NO DOM: this runs in the building worker and in the tests.

export const STYLE = {
  /** not one of these: a house, a shed, a church. Gable and dressing kit, as before */
  none: -1,
  /** brick with windows punched in it: apartments, walk-ups, small old offices, schools */
  masonry: 0,
  /** limestone, deep tall windows, cornices: government, courts, banks, museums */
  classical: 1,
  /** bands of glass between bands of concrete: the 1960s to 80s office block */
  ribbon: 2,
  /** glass from floor to floor on a metal grid */
  curtain: 3,
  /** a precast frame with the glass set far back in it */
  grid: 4,
  /** shops: glass at the pavement, a sign band, a plain wall over it */
  retail: 5,
  /** metal or tilt-up panels, loading doors, almost no windows */
  shed: 6,
  /** a parking structure: open decks behind parapets */
  deck: 7,
} as const

export interface StyleFacts {
  height: number
  area: number
  tags?: Record<string, string> | null
}

const HOUSE = new Set(['house', 'detached', 'semidetached_house', 'bungalow', 'cabin', 'farmhouse', 'villa', 'static_caravan', 'shed', 'garage', 'garages', 'carport', 'barn', 'farm', 'farm_auxiliary', 'greenhouse', 'hut', 'roof', 'church', 'chapel', 'cathedral', 'temple', 'mosque', 'synagogue', 'stable', 'terrace', 'townhouse', 'boathouse', 'pavilion', 'gazebo'])
const CIVIC_NAME = /\b(department|federal|court|courthouse|commission|museum|archives?|national|treasury|gallery|library|bank|embassy|memorial|bureau|administration|senate|house office)\b/i
const FLATS = new Set(['apartments', 'residential', 'dormitory', 'flats', 'hotel', 'condominium'])
const INDUSTRIAL = new Set(['industrial', 'warehouse', 'hangar', 'manufacture', 'storage_tank', 'service', 'depot'])
const SHOPS = new Set(['retail', 'supermarket', 'kiosk', 'shop', 'restaurant', 'fast_food'])
const SCHOOLS = new Set(['school', 'university', 'college', 'kindergarten', 'hospital', 'fire_station', 'police'])

/** a stable choice from `[value, share]` pairs by a number in 0..1 */
function draw(seed: number, list: [number, number][]): number {
  let total = 0
  for (const [, w] of list) total += w
  let at = seed * total
  for (const [v, w] of list) { at -= w; if (at < 0) return v }
  return list[list.length - 1][0]
}

/** Which style a footprint is built in, or -1 for one that keeps the house treatment. */
export function styleOf(f: StyleFacts, seed: number, minH = 11): number {
  const t = f.tags ?? {}
  const b = t.building ?? ''
  const { height: h, area: a } = f
  if (HOUSE.has(b)) return STYLE.none
  if (b === 'parking' || t.amenity === 'parking' || t.parking === 'multi-storey') return a > 350 ? STYLE.deck : STYLE.none
  // an untagged thing the size of a house is a house until something says it is not
  const shop = SHOPS.has(b) || !!t.shop || t.amenity === 'restaurant' || t.amenity === 'fast_food' || t.amenity === 'cafe'
  if (h < minH && a < 450 && !shop) return STYLE.none
  if (h < minH && a < 120) return STYLE.none
  if (INDUSTRIAL.has(b)) return STYLE.shed
  if (SCHOOLS.has(b) || t.amenity === 'school') return h >= 18 ? draw(seed, [[STYLE.masonry, 2], [STYLE.ribbon, 1], [STYLE.grid, 1]]) : STYLE.masonry
  if (h >= minH && (b === 'government' || b === 'civic' || b === 'public' || t.office === 'government' || t.amenity === 'courthouse' || t.amenity === 'townhall' || t.tourism === 'museum' || CIVIC_NAME.test(t.name ?? ''))) {
    return draw(seed, [[STYLE.classical, 3], [STYLE.grid, 1]])
  }
  if (h < 9.5) {
    if (shop) return STYLE.retail
    if (a >= 5000) return draw(seed, [[STYLE.shed, 3], [STYLE.retail, 2]])
    return draw(seed, [[STYLE.retail, 5], [STYLE.ribbon, 2], [STYLE.masonry, 2]])
  }
  if (FLATS.has(b)) return draw(seed, [[STYLE.masonry, 6], [STYLE.grid, 3], [STYLE.ribbon, 1]])
  if (h >= 60) return draw(seed, [[STYLE.curtain, 6], [STYLE.grid, 2], [STYLE.ribbon, 2]])
  if (h >= 20) return draw(seed, [[STYLE.ribbon, 25], [STYLE.curtain, 24], [STYLE.grid, 25], [STYLE.classical, 12], [STYLE.masonry, 14]])
  return draw(seed, [[STYLE.masonry, 7], [STYLE.classical, 1], [STYLE.ribbon, 2]])
}

type RGB = [number, number, number]
const PALETTE: Record<number, RGB[]> = {
  [STYLE.masonry]: [[0.42, 0.20, 0.15], [0.50, 0.27, 0.19], [0.36, 0.19, 0.15], [0.58, 0.44, 0.31], [0.48, 0.33, 0.24], [0.62, 0.55, 0.45], [0.33, 0.24, 0.20]],
  [STYLE.classical]: [[0.66, 0.62, 0.53], [0.70, 0.67, 0.60], [0.62, 0.58, 0.50], [0.68, 0.63, 0.55]],
  [STYLE.ribbon]: [[0.58, 0.55, 0.49], [0.50, 0.48, 0.45], [0.62, 0.57, 0.48], [0.44, 0.35, 0.29], [0.66, 0.64, 0.60]],
  [STYLE.curtain]: [[0.20, 0.21, 0.22], [0.46, 0.47, 0.48], [0.16, 0.14, 0.12], [0.60, 0.61, 0.62]],
  [STYLE.grid]: [[0.62, 0.59, 0.53], [0.56, 0.54, 0.51], [0.67, 0.65, 0.60], [0.52, 0.47, 0.41]],
  [STYLE.retail]: [[0.45, 0.24, 0.18], [0.66, 0.59, 0.48], [0.60, 0.50, 0.38], [0.70, 0.67, 0.61], [0.52, 0.34, 0.25]],
  [STYLE.shed]: [[0.62, 0.62, 0.60], [0.55, 0.54, 0.50], [0.68, 0.66, 0.60], [0.44, 0.49, 0.53]],
  [STYLE.deck]: [[0.56, 0.54, 0.50], [0.62, 0.60, 0.56]],
}

/** The wall's own colour (linear), with a little drift so no two neighbours are quite the same. */
export function styleWall(style: number, seed: number): RGB {
  const list = PALETTE[style] ?? PALETTE[STYLE.ribbon]
  const c = list[Math.floor(((seed * 61.7) % 1) * list.length) % list.length]
  const j = 1 + (((seed * 7919) % 1) - 0.5) * 0.14
  return [c[0] * j, c[1] * j, c[2] * j]
}

export interface Storeys {
  /** metres: the ground floor, and each floor over it */
  ground: number
  storey: number
  /** metres of solid wall over the top floor: the parapet the roof hides behind */
  parapet: number
  floors: number
}

/** Fit a WHOLE number of storeys between the pavement and the parapet, by the map's count when it has one. */
export function storeysFor(style: number, height: number, levels?: number): Storeys {
  const parapet = height < 5 ? 0.45 : style === STYLE.retail ? 1.3 : 1.1
  const tall = Math.max(2, height - parapet)
  let ground = style === STYLE.classical ? 5.2 : style === STYLE.deck ? 3.2 : style === STYLE.shed ? tall : style === STYLE.masonry ? 3.9 : 4.6
  const nominal = style === STYLE.masonry ? 3.2 : style === STYLE.classical ? 4.1 : style === STYLE.deck ? 3.1 : 3.8
  // too short for a floor on top: the ground floor is the building
  if (tall - ground < nominal * 0.75) return { ground: tall, storey: nominal, parapet, floors: 1 }
  let upper = Math.max(1, Math.round((tall - ground) / nominal))
  if (levels && levels > 1) {
    const s = (tall - ground) / (levels - 1)
    if (s > 2.6 && s < 5.6) upper = levels - 1
  }
  const storey = (tall - ground) / upper
  if (storey > 5.6) { ground += storey - 5.6 }
  return { ground, storey: (tall - ground) / upper, parapet, floors: upper + 1 }
}
