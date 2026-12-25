// What OSM says about one street, and what is assumed where it says nothing (scripts/street-facts.mjs).
export interface StreetFact {
  mph?: number
  ref?: string
  surface?: string
  /** `lane_markings=no`: a street with no paint down the middle */
  unpainted?: boolean
  lit?: boolean
  noParking?: ('both' | 'left' | 'right')[]
}
export type StreetFacts = Record<string, StreetFact>

export async function loadStreetFacts(slug: string): Promise<StreetFacts> {
  try {
    const r = await fetch(`${import.meta.env.BASE_URL}streetfacts/${slug}.json`)
    if (!r.ok || !/json/.test(r.headers.get('content-type') ?? '')) return {}
    return ((await r.json()) as { ways?: StreetFacts }).ways ?? {}
  } catch {
    return {}
  }
}

/** the statutory limits the region posts by class, where the way carries no `maxspeed` */
const MPH: Record<string, number> = { residential: 25, living_street: 15, unclassified: 30, tertiary: 30, secondary: 40, primary: 45, trunk: 55, motorway: 55 }
export function speedLimit(fact: StreetFact | undefined, highway: string | null | undefined, urban: boolean): number | null {
  if (fact?.mph) return fact.mph
  const v = MPH[highway ?? '']
  if (!v) return null
  // a downtown grid is posted at the city's limit whatever the class
  return urban ? Math.min(v, 25) : v
}

export interface RouteRef { kind: 'interstate' | 'us' | 'state'; state: string; num: string }
/** "US 50;MD 450" as the shields a post carries */
export function routeRefs(ref: string | null | undefined): RouteRef[] {
  const out: RouteRef[] = []
  for (const r of (ref ?? '').split(/[;,/]/)) {
    const m = /^\s*([A-Z]{1,3})[\s-]*(\d+[A-Z]?)\s*$/.exec(r)
    if (!m) continue
    out.push({ kind: m[1] === 'I' ? 'interstate' : m[1] === 'US' ? 'us' : 'state', state: m[1], num: m[2] })
  }
  return out
}

const TYPE: Record<string, string> = {
  Street: 'St', Avenue: 'Ave', Road: 'Rd', Drive: 'Dr', Lane: 'Ln', Court: 'Ct', Boulevard: 'Blvd', Place: 'Pl', Parkway: 'Pkwy', Circle: 'Cir',
  Highway: 'Hwy', Terrace: 'Ter', Square: 'Sq', Trail: 'Trl', Expressway: 'Expy', Freeway: 'Fwy', Turnpike: 'Tpke', Crossing: 'Xing', Way: 'Way', Alley: 'Aly',
}
const QUAD: Record<string, string> = { Northwest: 'NW', Northeast: 'NE', Southwest: 'SW', Southeast: 'SE', North: 'N', South: 'S', East: 'E', West: 'W' }
/** a street's name as its sign spells it: the type and the quadrant shortened, the name itself whole */
export function signName(name: string): string {
  const w = name.trim().split(/\s+/)
  let end = w.length - 1
  if (end > 0 && QUAD[w[end]]) { w[end] = QUAD[w[end]]; end-- }
  if (end > 0 && TYPE[w[end]]) w[end] = TYPE[w[end]]
  if (end > 1 && QUAD[w[0]]) w[0] = QUAD[w[0]]
  return w.join(' ')
}
