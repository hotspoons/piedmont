// What `api.places` (places.ts) asks, answered by the world that is open.
import type { Site } from '../../world/scene'
import { waterOver } from '../modes/motion'
import type { PlaceRoad, PlaceRoof, PlacesHost } from './places'

/** a roof smaller than this is a shed's: nothing lands on it */
const ROOF_M2 = 90

export function placesOf(site: Site): PlacesHost {
  let roads: PlaceRoad[] | null = null
  const wet = (x: number, y: number) => { const w = site.waterAt(x, -y); return !!w && !w.under }
  return {
    bounds: () => { const b = site.manifest.bbox; return [b[0], b[1], b[2], b[3]] },
    roads: () => (roads ??= site.chains().filter((c) => c.length_m > 1).map((c) => ({
      name: c.name || c.ref || '', length: c.length_m, half: c.half, lanes: c.lanes, urban: c.urban,
      at: (s: number) => { const { pos, dir } = c.at(s); return { x: pos.x, y: -pos.z, z: pos.y, dx: dir.x, dy: -dir.z } },
    }))),
    // buildings stream in with some worlds, so they are looked at again each time
    roofs: () => {
      const out: PlaceRoof[] = []
      for (const b of new Set([...(site.manifest.buildings ?? []), ...site.outlined])) {
        if (b.roof !== 'flat' || !((b.area_m2 ?? 0) > ROOF_M2) || !b.ring?.length) continue
        let x = 0, y = 0
        for (const p of b.ring) { x += p[0]; y += p[1] }
        x /= b.ring.length; y /= b.ring.length
        // an L's middle is in its yard
        if (!site.insideBuilding(x, -y, 0.01)) continue
        const g = site.groundAt(x, -y), up = Math.max(2.5, b.height_m ?? 6)
        if (g !== null) out.push({ x, y, z: g + up, up, yaw_deg: b.rect?.yaw_deg ?? 0 })
      }
      return out
    },
    ground: (x, y) => site.groundAt(x, -y),
    edge: (x, y) => site.edgeDistance(x, -y),
    water: (x, y) => {
      const w = site.waterAt(x, -y)
      if (!w) return null
      if (w.under) return { z: w.y, depth: w.depth, under: true }
      const depth = waterOver(site.groundAt(x, -y), w)
      return depth > 0 ? { z: w.y, depth } : null
    },
    shut: (x, y, pad) => site.insideBuilding(x, -y, pad) || wet(x, y),
  }
}
