// The low retaining wall where a row of shops is cut into its hill (bake/piedmont_bake/pads.py): a face of
// split block from the lot up, a course of capstones along the top, and its two ends.
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { upkeep } from '../visuals/upkeep'
import { rained } from '../visuals/settled'

export interface RetainingWall { /** x, y, the ground at its foot, its top; site metres */ pts: [number, number, number, number][]; /** the way it faces */ n: [number, number] }

const BLOCK: [number, number, number] = [0.46, 0.43, 0.38], CAP: [number, number, number] = [0.58, 0.56, 0.51]
/** m */
const SQUARE_M = 1500
const THICK = 0.35, COURSE = 0.2, DEEP = 0.5

export function retainingGeometry(w: RetainingWall): THREE.BufferGeometry | null {
  if (w.pts.length < 2) return null
  const pos: number[] = [], col: number[] = []
  const [nx, ny] = w.n
  type V = [number, number, number]
  /** a quad wound to face `f` (site x, y, z), written in the world's axes */
  const quad = (a: V, b: V, c: V, d: V, f: V, k: readonly number[]) => {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]]
    const turn = (u[1] * v[2] - u[2] * v[1]) * f[0] + (u[2] * v[0] - u[0] * v[2]) * f[1] + (u[0] * v[1] - u[1] * v[0]) * f[2]
    for (const p of turn < 0 ? [a, d, c, a, c, b] : [a, b, c, a, c, d]) { pos.push(p[0], p[2], -p[1]); col.push(k[0], k[1], k[2]) }
  }
  const at = (p: RetainingWall['pts'][number], out: number, z: number): V => [p[0] + nx * out, p[1] + ny * out, z]
  for (let i = 1; i < w.pts.length; i++) {
    const p = w.pts[i - 1], q = w.pts[i], low = Math.min(p[2], q[2]), top = Math.max(p[3], q[3]) // courses are level
    // course by course, each its own shade and set back a little from the one below
    let z = low - DEEP, k = 0
    while (z < top - 1e-6) {
      const up = Math.min(top, z < low ? low : z + COURSE), back = -0.012 * k, t = 0.92 + 0.16 * Math.abs(Math.sin((i * 7 + k) * 12.9898))
      quad(at(p, back, z), at(q, back, z), at(q, back, up), at(p, back, up), [nx, ny, 0], BLOCK.map((c) => c * t))
      z = up; k++
    }
    quad(at(p, 0.04, top - 0.02), at(q, 0.04, top - 0.02), at(q, 0.04, top + 0.08), at(p, 0.04, top + 0.08), [nx, ny, 0], CAP)
    quad(at(p, 0.04, top + 0.08), at(q, 0.04, top + 0.08), at(q, -THICK, top + 0.08), at(p, -THICK, top + 0.08), [0, 0, 1], CAP)
    quad(at(p, -THICK, low - DEEP), at(q, -THICK, low - DEEP), at(q, -THICK, top + 0.08), at(p, -THICK, top + 0.08), [-nx, -ny, 0], BLOCK)
    const ux = q[0] - p[0], uy = q[1] - p[1]
    quad(at(p, 0.04, low - DEEP), at(p, -THICK, low - DEEP), at(p, -THICK, top + 0.08), at(p, 0.04, top + 0.08), [-ux, -uy, 0], BLOCK)
    quad(at(q, 0.04, low - DEEP), at(q, -THICK, low - DEEP), at(q, -THICK, top + 0.08), at(q, 0.04, top + 0.08), [ux, uy, 0], BLOCK)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  g.computeVertexNormals()
  return g
}

export function buildRetaining(walls: RetainingWall[]): THREE.Group {
  const group = new THREE.Group(), mat = upkeep(rained(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 })), 'stone')
  group.name = 'retaining-walls'
  // one shape for all the walls of a square: a wall is a few hundred triangles and there were 110 draws of them in one picture
  const squares = new Map<string, THREE.BufferGeometry[]>()
  for (const w of walls) {
    const g = retainingGeometry(w)
    if (!g) continue
    const k = `${Math.floor(w.pts[0][0] / SQUARE_M)},${Math.floor(w.pts[0][1] / SQUARE_M)}`, at = squares.get(k)
    if (at) at.push(g); else squares.set(k, [g])
  }
  for (const list of squares.values()) {
    const g = list.length > 1 ? mergeGeometries(list) : list[0]
    const m = new THREE.Mesh(g, mat)
    m.name = 'retaining-wall'
    m.castShadow = m.receiveShadow = true
    group.add(m)
  }
  return group
}
