// What is underfoot or under a wheel, as far as a sound cares: out of what the map says of the place.
import type { GroundKind } from './tyres'

export interface GroundMap {
  /** m to the nearest pavement's edge, below 0 on it */
  edgeDistance(x: number, z: number): number
  /** lots, sidewalks and paving seen from the air */
  grassBlocked(x: number, z: number): boolean
  zoneAt(x: number, z: number): 'kept' | 'rural' | 'paved' | null
  roadAt(x: number, z: number): { highway: string | null } | null
}

/** roads that are not paved where nothing says otherwise */
const LOOSE = new Set(['track', 'path', 'bridleway'])

export function groundKind(m: GroundMap, x: number, z: number): GroundKind {
  const d = m.edgeDistance(x, z)
  if (d <= 0) return LOOSE.has(m.roadAt(x, z)?.highway ?? '') ? 'gravel' : 'asphalt'
  if (m.grassBlocked(x, z)) return 'asphalt'
  const zone = m.zoneAt(x, z)
  if (zone === 'paved') return 'asphalt'
  // a country road has a shoulder of loose stone before the grass begins
  if (zone === 'rural' && d < 1.4) return 'gravel'
  return 'grass'
}
