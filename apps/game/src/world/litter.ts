// Cups, cans, bottles, bags and paper, along the kerb and in the corners of car parks. No name is on any of them.
//
// ONE draw call: the five shapes are one small mesh and each instance shows its own, the others folded to a point in
// the vertex shader. They lie only near the eye, always the same ones in the same places (a spot's number decides),
// and as many as the upkeep there says (world/upkeep.ts): with none wanted there is no draw call either.
import * as THREE from 'three'

const REACH = 46
const CELL = 6
/** places looked at in a cell */
const TRIES = 4
export const LITTER_CAP = 420

const h32 = (a: number, b: number, k: number) => {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(k, 1274126177)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/** each at its own size in metres, lying down, y up from the ground; the colour is what the instance's is multiplied by */
function shapes(): THREE.BufferGeometry {
  const pos: number[] = [], col: number[] = [], which: number[] = [], idx: number[] = []
  const tube = (kind: number, rings: [x: number, r: number, c: number][], sides: number, lie: number) => {
    const base = pos.length / 3
    for (const [x, r, c] of rings) for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2
      pos.push(x, lie + Math.cos(a) * r, Math.sin(a) * r); col.push(c, c, c); which.push(kind)
    }
    for (let k = 0; k + 1 < rings.length; k++) for (let i = 0; i < sides; i++) {
      const a = base + k * sides + i, b = base + k * sides + ((i + 1) % sides)
      idx.push(a, b, a + sides, b, b + sides, a + sides)
    }
  }
  // 0 a paper cup on its side, its mouth dark; 1 a can; 2 a bottle
  tube(0, [[-0.055, 0.001, 0.8], [-0.055, 0.028, 0.95], [0.05, 0.04, 1], [0.055, 0.042, 1], [0.05, 0.036, 0.35], [-0.04, 0.01, 0.12]], 7, 0.034)
  tube(1, [[-0.06, 0.001, 0.75], [-0.06, 0.026, 0.8], [-0.052, 0.032, 1], [0.052, 0.032, 1], [0.06, 0.026, 0.8], [0.058, 0.001, 0.6]], 7, 0.032)
  tube(2, [[-0.11, 0.001, 0.8], [-0.11, 0.032, 0.9], [0.03, 0.033, 1], [0.075, 0.014, 1], [0.1, 0.013, 1.5], [0.112, 0.001, 1.5]], 7, 0.033)
  // 3 a bag, 4 a sheet of paper: a square that has been trodden on
  const sheet = (kind: number, w: number, d: number, high: number, n: number, k: number) => {
    const base = pos.length / 3
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
      const u = i / n - 0.5, v = j / n - 0.5, r = h32(i, j, k), mid = 1 - 2 * Math.max(Math.abs(u), Math.abs(v))
      pos.push(u * w * (0.8 + 0.35 * r), 0.006 + high * (0.25 * r + mid * (0.5 + 0.5 * h32(i, j, k + 1))), v * d * (0.8 + 0.35 * h32(j, i, k + 2)))
      const c = 0.72 + 0.28 * h32(i, j, k + 3); col.push(c, c, c); which.push(kind)
    }
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = base + j * (n + 1) + i; idx.push(a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2) }
  }
  sheet(3, 0.34, 0.27, 0.13, 4, 11)
  sheet(4, 0.21, 0.28, 0.035, 3, 23)
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  g.setAttribute('aShape', new THREE.Float32BufferAttribute(which, 1))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}
/** what each is made of, linear: white and brown paper, bare and painted tin, clear and green bottles, bags */
const COLOURS: [number, number, number][][] = [
  [[0.62, 0.6, 0.55], [0.62, 0.6, 0.55], [0.36, 0.05, 0.04], [0.22, 0.14, 0.08]],
  [[0.42, 0.43, 0.44], [0.4, 0.04, 0.035], [0.04, 0.09, 0.28], [0.05, 0.2, 0.08]],
  [[0.3, 0.36, 0.38], [0.26, 0.33, 0.36], [0.06, 0.16, 0.05], [0.13, 0.06, 0.02]],
  [[0.58, 0.58, 0.57], [0.3, 0.2, 0.11], [0.05, 0.05, 0.055], [0.55, 0.54, 0.5]],
  [[0.5, 0.48, 0.42], [0.42, 0.39, 0.32], [0.52, 0.5, 0.46], [0.36, 0.32, 0.24]],
]

export interface LitterSite {
  /** how much lies about there, 0 to 1 */
  amount: (x: number, z: number) => number
  /** how likely it is to stay there: 1 in a gutter, 0 in a lane or a house */
  keeps: (x: number, z: number) => number
  height: (x: number, z: number) => number | null
}
export interface Bit { x: number; z: number; kind: number; seed: number }

/** what lies in a cell of the map, before anybody asks how high the ground is there */
export function litterIn(i: number, j: number, site: Pick<LitterSite, 'amount' | 'keeps'>, density: number): Bit[] {
  const out: Bit[] = [], a = site.amount((i + 0.5) * CELL, (j + 0.5) * CELL)
  if (a <= 0.01) return out
  // a corner where the wind drops it, and then a stretch with nothing
  const heap = 0.35 + 1.5 * h32(i, j, 1) ** 3
  for (let k = 0; k < TRIES; k++) {
    const r = h32(i, j, 10 + k * 5), most = a * density * heap
    if (r > most) continue
    const x = (i + h32(i, j, 11 + k * 5)) * CELL, z = (j + h32(i, j, 12 + k * 5)) * CELL
    if (r > most * site.keeps(x, z)) continue
    const pick = h32(i, j, 13 + k * 5)
    out.push({ x, z, kind: pick < 0.26 ? 0 : pick < 0.42 ? 1 : pick < 0.58 ? 2 : pick < 0.74 ? 3 : 4, seed: h32(i, j, 14 + k * 5) })
  }
  return out
}

export class Litter {
  readonly group = new THREE.Group()
  private mesh: THREE.InstancedMesh | null = null
  private readonly cells = new Map<string, { m: Float32Array; kind: number; c: [number, number, number] }[]>()
  private eye = new THREE.Vector3(Infinity, 0, 0)
  private todo: [number, number][] = []
  private dirty = false
  density = 1
  private readonly site: LitterSite
  constructor(site: LitterSite) { this.site = site; this.group.name = 'litter' }
  get drawn() { return this.mesh?.count ?? 0 }

  /** what lies about changed */
  invalidate() { this.cells.clear(); this.eye.x = Infinity; this.dirty = true }

  private build(): THREE.InstancedMesh {
    const g = shapes(), mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0, side: THREE.DoubleSide })
    mat.name = 'litter'
    mat.onBeforeCompile = (s) => {
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aShape;\nattribute float aWhich;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nif (abs(aShape - aWhich) > 0.5) transformed = vec3(0.0);')
    }
    mat.customProgramCacheKey = () => 'litter'
    const mesh = new THREE.InstancedMesh(g, mat, LITTER_CAP)
    mesh.name = 'litter'
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(LITTER_CAP * 3), 3)
    g.setAttribute('aWhich', new THREE.InstancedBufferAttribute(new Float32Array(LITTER_CAP), 1))
    mesh.frustumCulled = false
    mesh.receiveShadow = true
    mesh.count = 0
    this.group.add(mesh)
    return mesh
  }

  update(eye: THREE.Vector3, wanted: boolean, budgetMs = 0.6) {
    if (!wanted || this.density <= 0) { if (this.mesh?.count) { this.mesh.count = 0; this.mesh.visible = false; this.invalidate() } return }
    if (!(Math.hypot(eye.x - this.eye.x, eye.z - this.eye.z) < 3)) {
      this.eye.copy(eye)
      const c0 = Math.floor(eye.x / CELL), c1 = Math.floor(eye.z / CELL), n = Math.ceil(REACH / CELL)
      this.todo = []
      for (let a = -n; a <= n; a++) for (let b = -n; b <= n; b++) if (Math.hypot(a, b) * CELL <= REACH && !this.cells.has(`${c0 + a},${c1 + b}`)) this.todo.push([c0 + a, c1 + b])
      this.todo.sort((p, q) => Math.hypot(q[0] - c0, q[1] - c1) - Math.hypot(p[0] - c0, p[1] - c1))
      for (const k of this.cells.keys()) { const [i, j] = k.split(',').map(Number); if (Math.hypot(i - c0, j - c1) * CELL > REACH + 2 * CELL) { this.cells.delete(k); this.dirty = true } }
    }
    const t0 = performance.now(), m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), p = new THREE.Vector3(), s = new THREE.Vector3()
    while (this.todo.length && performance.now() - t0 < budgetMs) {
      const [i, j] = this.todo.pop()!
      const list: { m: Float32Array; kind: number; c: [number, number, number] }[] = []
      for (const b of litterIn(i, j, this.site, this.density)) {
        const y = this.site.height(b.x, b.z)
        if (y === null || !Number.isFinite(y)) continue
        const size = 0.85 + 0.35 * b.seed
        m.compose(p.set(b.x, y + 0.004, b.z), q.setFromAxisAngle(up, b.seed * 43.98), s.set(size, size, size))
        list.push({ m: new Float32Array(m.elements), kind: b.kind, c: COLOURS[b.kind][Math.floor(b.seed * 997) % 4] })
      }
      this.cells.set(`${i},${j}`, list)
      if (list.length) this.dirty = true
    }
    if (!this.dirty) return
    this.dirty = false
    const mesh = (this.mesh ??= this.build()), which = mesh.geometry.getAttribute('aWhich') as THREE.InstancedBufferAttribute
    let at = 0
    for (const list of this.cells.values()) for (const b of list) {
      if (at >= LITTER_CAP) break
      ;(mesh.instanceMatrix.array as Float32Array).set(b.m, at * 16)
      ;(mesh.instanceColor!.array as Float32Array).set(b.c, at * 3)
      ;(which.array as Float32Array)[at++] = b.kind
    }
    mesh.count = at
    mesh.visible = at > 0
    mesh.instanceMatrix.needsUpdate = mesh.instanceColor!.needsUpdate = which.needsUpdate = true
  }
}
