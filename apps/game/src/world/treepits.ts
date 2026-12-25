// The hole in the paving a street tree stands in.
//
// In a paved block the ground runs from the kerb to the wall, and a trunk that comes straight up out
// of the concrete looks stuck on. A real one stands in an opening: four feet by eight along the kerb,
// bark mulch, a low stone edge. Drawn only where the ground IS paved (streetsection.ts); a tree in a
// lawn needs none.
import * as THREE from 'three'
import { FLAG } from '../visuals/flags'
import { drain } from './budget'
import { Pour } from './pour'
import { CITY_LIP_M, CITY_LIP_RUN } from './strip'
import type { Manifest } from './site'
import * as T from '../tuning'

export const PIT_W = 1.2
export const PIT_L = 2.4
const EDGE = 0.1

/** Every pit in one call. */
export const buildTreePits = (...a: Parameters<typeof buildTreePitsSteps>): number => drain(buildTreePitsSteps(...a))
export function* buildTreePitsSteps(
  manifest: Manifest,
  group: THREE.Group,
  groundAt: (x: number, z: number) => number | null,
  roadInfo: (x: number, z: number) => { d: number; gx?: number; gz?: number },
  pavedAt: (x: number, z: number) => boolean,
): Generator<void, number> {
  const pour = new Pour(T.FURNITURE_CHUNK_M)
  // on what is drawn, not on the ground: a walk's slab, or the paved strip, which stands at the
  // kerb's height (strip.ts). Laid on the bare ground a pit was under one or the other.
  const SLAB = T.SIDEWALK_SLAB + T.SIDEWALK_LIFT
  let n = 0
  for (const p of manifest.street ?? []) {
    if (p.kind !== 'tree') continue
    yield
    const x = p.x, z = -p.y
    if (!pavedAt(x, z)) continue
    const e = roadInfo(x, z)
    // the long side runs with the kerb; a tree against the kerb keeps its pit off the gutter
    if (e.d < PIT_W / 2 + 0.25 || e.gx === undefined || !Number.isFinite(e.gx)) continue
    const ax = e.gx, az = e.gz ?? 0 // across: out of the road
    const lx = -az, lz = ax // along it
    const at = (u: number, v: number, lift: number) => {
      const px = x + ax * u + lx * v, pz = z + az * u + lz * v
      return [px, (groundAt(px, pz) ?? p.z) + (lift > 0 ? Math.max(SLAB, CITY_LIP_M * Math.min(1, Math.max(0, e.d + u) / CITY_LIP_RUN)) + lift : 0), pz]
    }
    const w = PIT_W / 2, l = PIT_L / 2, top = 0.05
    pour.face([at(-w, -l, 0.022), at(w, -l, 0.022), at(w, l, 0.022), at(-w, l, 0.022)], [[0, 0, FLAG.soil], [PIT_W, 0, FLAG.soil], [PIT_W, PIT_L, FLAG.soil], [0, PIT_L, FLAG.soil]])
    // the edge: an inner face, a top and an outer face on each of the four sides
    const ring = (o: number, y: number) => [at(-w - o, -l - o, y), at(w + o, -l - o, y), at(w + o, l + o, y), at(-w - o, l + o, y)]
    const rows = [ring(0, 0), ring(0, top), ring(EDGE, top), ring(EDGE, 0)]
    for (let s = 0; s < 4; s++) {
      const t = (s + 1) % 4, len = s % 2 ? PIT_L : PIT_W
      for (let k = 0; k < 3; k++) pour.face([rows[k][s], rows[k][t], rows[k + 1][t], rows[k + 1][s]], [[k * EDGE, 0, FLAG.kerb], [k * EDGE, len, FLAG.kerb], [(k + 1) * EDGE, len, FLAG.kerb], [(k + 1) * EDGE, 0, FLAG.kerb]])
    }
    n++
  }
  pour.addTo(group, 'sidewalk:pits')
  return n
}
