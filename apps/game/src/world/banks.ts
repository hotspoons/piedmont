// THE BANK BESIDE A DRIVE OR A CAR PARK. Their asphalt lies on the measured ground; the terrain beside
// them is drawn on a lattice of twelve metres, and between its corners stands up to half a metre
// higher or lower. The terrain is cut away over the asphalt, so where it was the higher of the two the
// cut left an open slit along the far edge, with the sky in it. This closes it the way a builder does:
// a short slope from the asphalt's edge to the ground, running in under the turf.
import * as THREE from 'three'
import { drain } from './budget'

/** how far out the slope runs, metres; and how far under the ground its outer edge ends */
const OUT = 0.6, TUCK = 0.04, LAP = 0.12

/**
 * One slope along every open edge of these surfaces. `groundAt` is the ground as drawn; `covered`
 * says that something else hard lies there (the street a drive meets), which needs no bank.
 */
/** Every slope in one call. */
export const bankGeometry = (...a: Parameters<typeof bankGeometrySteps>): THREE.BufferGeometry | null => drain(bankGeometrySteps(...a))
export function* bankGeometrySteps(surfaces: THREE.BufferGeometry[], groundAt: (x: number, z: number) => number | null, covered: (x: number, z: number) => boolean, /** an edge that wants none: the end of a drive */ across?: (g: THREE.BufferGeometry, a: number, b: number) => boolean): Generator<void, THREE.BufferGeometry | null> {
  const pos: number[] = [], uv: number[] = [], idx: number[] = []
  let done = 0
  for (const g of surfaces) {
    const p = g.getAttribute('position'), ix = g.getIndex()
    if (!ix) continue
    // an edge one triangle has is the rim; the triangle's third corner says which side is out
    const rim = new Map<number, [number, number, number] | null>()
    const n = p.count
    for (let t = 0; t < ix.count; t += 3) for (let e = 0; e < 3; e++) {
      if (t % 1536 === 0 && e === 0) yield
      const a = ix.getX(t + e), b = ix.getX(t + ((e + 1) % 3)), k = a < b ? a * n + b : b * n + a
      rim.set(k, rim.has(k) ? null : [a, b, ix.getX(t + ((e + 2) % 3))])
    }
    for (const r of rim.values()) {
      if (!r) continue
      if ((++done & 7) === 0) yield
      const [a, b, c] = r
      if (across?.(g, a, b)) continue
      const ax = p.getX(a), az = p.getZ(a), bx = p.getX(b), bz = p.getZ(b), l = Math.hypot(bx - ax, bz - az)
      if (l < 1e-4) continue
      let nx = -(bz - az) / l, nz = (bx - ax) / l
      if ((p.getX(c) - ax) * nx + (p.getZ(c) - az) * nz > 0) { nx = -nx; nz = -nz }
      const ox = (ax + bx) / 2 + nx * OUT * 0.5, oz = (az + bz) / 2 + nz * OUT * 0.5
      if (covered(ox, oz)) continue
      const foot = (x: number, y: number, z: number) => {
        const h = groundAt(x + nx * OUT, z + nz * OUT)
        // over a drop of more than this it is not a verge but a wall or a bridge, and not ours
        return h === null || Math.abs(h - y) > 1.5 ? y - 0.3 : h - TUCK
      }
      const ay = p.getY(a), by = p.getY(b), v = pos.length / 3
      // from a little inside the edge, under the asphalt
      pos.push(ax - nx * LAP, ay - 0.02, az - nz * LAP, bx - nx * LAP, by - 0.02, bz - nz * LAP, ax + nx * OUT, foot(ax, ay, az), az + nz * OUT, bx + nx * OUT, foot(bx, by, bz), bz + nz * OUT)
      uv.push(0, 0, 0, 0, 0, 0, 0, 0)
      // whichever way the rim ran, the slope faces up
      if ((bx - ax) * nz - (bz - az) * nx < 0) idx.push(v, v + 1, v + 2, v + 1, v + 3, v + 2)
      else idx.push(v, v + 2, v + 1, v + 1, v + 2, v + 3)
    }
  }
  if (!idx.length) return null
  const out = new THREE.BufferGeometry()
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  out.setIndex(idx)
  out.computeVertexNormals()
  return out
}
