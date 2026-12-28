// The map's `web/airports.json`: the fields round it with their runways (bake/piedmont_bake/airports.py, from OurAirports).

/** one runway, both ends: longitude, latitude, metres above the sea, and how far in the landing threshold stands */
export interface Runway { a: [number, number, number, number]; b: [number, number, number, number]; name: [string, string]; length: number; width: number }
export interface Airport {
  id: string
  name: string
  size: 'large' | 'medium' | 'small' | 'heliport'
  lon: number
  lat: number
  /** metres above the sea */
  elev: number
  /** airlines fly there by the timetable */
  airline: boolean
  military: boolean
  country: string
  runways: Runway[]
}

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** the file as the bake writes it; a field that makes no sense is left out */
export function readAirports(doc: unknown): Airport[] {
  const list = (doc as { v?: number; airports?: unknown[] } | null)?.airports
  if ((doc as { v?: number } | null)?.v !== 1 || !Array.isArray(list)) return []
  return (list as Airport[]).filter((a) => a && num(a.lon) && num(a.lat) && num(a.elev) && Array.isArray(a.runways)).map((a) => ({ ...a, runways: a.runways.filter((r) => [r.a, r.b].every((e) => Array.isArray(e) && e.length === 4 && e.every(num)) && num(r.length)) }))
}

export const metres = (lon0: number, lat0: number, lon: number, lat: number): number => Math.hypot((lon - lon0) * 111_200 * Math.cos((lat0 * Math.PI) / 180), (lat - lat0) * 111_200)

/** how high the ground is at a field: the nearest one's word, or `otherwise` */
export function fieldHeight(all: Airport[], lon: number, lat: number, otherwise: number): number {
  let best = 12_000, h = otherwise
  for (const a of all) {
    if (a.size === 'heliport' || Math.abs(a.lat - lat) > 0.12) continue
    const d = metres(lon, lat, a.lon, a.lat)
    if (d < best) { best = d; h = a.elev }
  }
  return h
}
