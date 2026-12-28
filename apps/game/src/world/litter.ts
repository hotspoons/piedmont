// Cups, cans, bottles, bags, boxes and paper, along the kerb, against walls and in the corners of car parks; where
// nobody has cleared up for a long time, sacks and the odd tyre. No name is on any of them.
//
// A draw call for each kind that is there. They lie only near the eye, always the same ones in the same places (a spot's number decides),
// and as many as the upkeep there says (world/upkeep.ts): with none wanted there is no draw call either.
import * as THREE from 'three'

const REACH = 56
const CELL = 6
/** places looked at in a cell */
const TRIES = 22
/** the most of one kind */
export const LITTER_CAP = 420
/** the kinds, how often each is met, and how badly a spot has to be kept before it is there at all */
export const KINDS: [name: string, often: number, from: number][] = [
  ['cup', 0.17, 0], ['can', 0.11, 0], ['bottle', 0.1, 0], ['bag', 0.12, 0], ['paper', 0.18, 0],
  ['scrap', 0.2, 0], ['food box', 0.07, 0], ['cardboard', 0.065, 0.3], ['sack', 0.024, 0.45], ['tyre', 0.008, 0.6],
]
const SACK = 8, OFTEN = KINDS.reduce((a, k) => a + k[1], 0)

const h32 = (a: number, b: number, k: number) => {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(k, 1274126177)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/** each at its own size in metres, lying down, y up from the ground; the colour is what the instance's is multiplied by */
function shapes(): THREE.BufferGeometry[] {
  const made = KINDS.map(() => ({ pos: [] as number[], col: [] as number[], idx: [] as number[] }))
  const tube = (kind: number, rings: [x: number, r: number, c: number][], sides: number, lie: number) => {
    const { pos, col, idx } = made[kind], base = pos.length / 3
    for (const [x, r, c] of rings) for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2
      pos.push(x, lie + Math.cos(a) * r, Math.sin(a) * r); col.push(c, c, c)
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
    const { pos, col, idx } = made[kind], base = pos.length / 3
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
      const u = i / n - 0.5, v = j / n - 0.5, r = h32(i, j, k), mid = 1 - 2 * Math.max(Math.abs(u), Math.abs(v))
      pos.push(u * w * (0.8 + 0.35 * r), 0.006 + high * (0.25 * r + mid * (0.5 + 0.5 * h32(i, j, k + 1))), v * d * (0.8 + 0.35 * h32(j, i, k + 2)))
      const c = 0.72 + 0.28 * h32(i, j, k + 3); col.push(c, c, c)
    }
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = base + j * (n + 1) + i; idx.push(a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2) }
  }
  sheet(3, 0.34, 0.27, 0.13, 4, 11)
  sheet(4, 0.21, 0.28, 0.035, 3, 23)
  // 5 a scrap: a lid, a wrapper, a corner of something; 7 a carton trodden flat
  sheet(5, 0.1, 0.075, 0.02, 2, 31)
  sheet(7, 0.62, 0.46, 0.045, 3, 47)
  // 6 a food box that has come open: the tray, and the lid leaning back from it
  {
    const { pos, col, idx } = made[6]
    const quad = (q: number[][], c: number) => { const b = pos.length / 3; for (const v of q) { pos.push(...v); col.push(c, c, c) } idx.push(b, b + 1, b + 2, b, b + 2, b + 3) }
    const w = 0.1, d = 0.1, h = 0.045, t = 0.012
    quad([[-w + t, 0.008, -d + t], [-w + t, 0.008, d - t], [w - t, 0.008, d - t], [w - t, 0.008, -d + t]], 0.75)
    for (const [ax, az, bx, bz] of [[-1, -1, 1, -1], [1, -1, 1, 1], [1, 1, -1, 1], [-1, 1, -1, -1]]) quad([[ax * (w - t), 0.004, az * (d - t)], [bx * (w - t), 0.004, bz * (d - t)], [bx * w, h, bz * d], [ax * w, h, az * d]], 0.9)
    quad([[-w, h, -d], [-w, h, d], [-w - 0.07, h + 0.17, d * 0.96], [-w - 0.07, h + 0.17, -d * 0.96]], 1)
  }
  // 8 a tied sack, slumped; 9 a tyre lying flat
  {
    const { pos, col, idx } = made[8], sides = 9, rings = [[0, 0.17], [0.06, 0.27], [0.17, 0.29], [0.27, 0.23], [0.34, 0.11], [0.37, 0.035], [0.42, 0.06]]
    rings.forEach(([y, q], j) => { for (let k = 0; k < sides; k++) { const t = (k / sides) * Math.PI * 2, f = q * (0.84 + 0.32 * h32(k, j, 61)); pos.push(Math.cos(t) * f * 1.1, y, Math.sin(t) * f); const c = 0.7 + 0.5 * h32(k, j, 62); col.push(c, c, c) } })
    for (let j = 0; j + 1 < rings.length; j++) for (let k = 0; k < sides; k++) { const a = j * sides + k, b = j * sides + ((k + 1) % sides); idx.push(a, a + sides, b, b, a + sides, b + sides) }
  }
  {
    const { pos, col, idx } = made[9], sides = 14, ring = [[0.2, 0.02, 0.6], [0.31, 0, 1], [0.33, 0.1, 0.8], [0.31, 0.2, 1], [0.2, 0.18, 0.6], [0.19, 0.1, 0.25]]
    ring.forEach(([q, y, c]) => { for (let k = 0; k < sides; k++) { const t = (k / sides) * Math.PI * 2; pos.push(Math.cos(t) * q, y, Math.sin(t) * q); col.push(c, c, c) } })
    for (let j = 0; j < ring.length; j++) for (let k = 0; k < sides; k++) { const n = ((j + 1) % ring.length) * sides, a = j * sides + k, b = j * sides + ((k + 1) % sides), c = n + k, d = n + ((k + 1) % sides); idx.push(a, c, b, b, c, d) }
  }
  return made.map(({ pos, col, idx }) => {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
    g.setIndex(idx)
    g.computeVertexNormals()
    return g
  })
}
/** what each is made of, linear: white and brown paper, bare and painted tin, clear and green bottles, bags */
const COLOURS: [number, number, number][][] = [
  [[0.62, 0.6, 0.55], [0.62, 0.6, 0.55], [0.36, 0.05, 0.04], [0.22, 0.14, 0.08]],
  [[0.42, 0.43, 0.44], [0.4, 0.04, 0.035], [0.04, 0.09, 0.28], [0.05, 0.2, 0.08]],
  [[0.3, 0.36, 0.38], [0.26, 0.33, 0.36], [0.06, 0.16, 0.05], [0.13, 0.06, 0.02]],
  [[0.58, 0.58, 0.57], [0.3, 0.2, 0.11], [0.05, 0.05, 0.055], [0.55, 0.54, 0.5]],
  [[0.5, 0.48, 0.42], [0.42, 0.39, 0.32], [0.52, 0.5, 0.46], [0.36, 0.32, 0.24]],
  [[0.55, 0.53, 0.5], [0.5, 0.3, 0.04], [0.42, 0.04, 0.035], [0.08, 0.14, 0.3]],
  [[0.6, 0.6, 0.57], [0.6, 0.58, 0.52], [0.34, 0.23, 0.13], [0.04, 0.04, 0.045]],
  [[0.3, 0.2, 0.11], [0.26, 0.17, 0.09], [0.34, 0.24, 0.14], [0.22, 0.15, 0.09]],
  [[0.012, 0.012, 0.014], [0.012, 0.012, 0.014], [0.5, 0.5, 0.48], [0.02, 0.022, 0.03]],
  [[0.018, 0.018, 0.019], [0.018, 0.018, 0.019], [0.022, 0.021, 0.02], [0.018, 0.018, 0.019]],
]

export interface LitterSite {
  /** how much lies about there, 0 to 1 */
  amount: (x: number, z: number) => number
  /** how likely it is to stay there: 1 in a gutter or against a wall, 0 in a lane or a house */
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
    const keeps = site.keeps(x, z)
    if (r > most * keeps) continue
    let pick = h32(i, j, 13 + k * 5) * OFTEN, kind = 0
    while (kind + 1 < KINDS.length && (pick -= KINDS[kind][1]) > 0) kind++
    // what nobody could walk past is only where nobody looks, and never out in the open
    if (a < KINDS[kind][2] || (kind >= SACK && keeps < 0.9)) kind = 5
    out.push({ x, z, kind, seed: h32(i, j, 14 + k * 5) })
  }
  return out
}

export class Litter {
  readonly group = new THREE.Group()
  private meshes: THREE.InstancedMesh[] | null = null
  private readonly cells = new Map<string, { m: Float32Array; kind: number; c: [number, number, number] }[]>()
  private eye = new THREE.Vector3(Infinity, 0, 0)
  private todo: [number, number][] = []
  private dirty = false
  density = 1
  private readonly site: LitterSite
  constructor(site: LitterSite) { this.site = site; this.group.name = 'litter' }
  get drawn() { return this.meshes?.reduce((n, m) => n + m.count, 0) ?? 0 }

  /** what lies about changed */
  invalidate() { this.cells.clear(); this.eye.x = Infinity; this.dirty = true }

  private build(): THREE.InstancedMesh[] {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0, side: THREE.DoubleSide })
    mat.name = 'litter'
    return shapes().map((g, kind) => {
      const mesh = new THREE.InstancedMesh(g, mat, LITTER_CAP)
      mesh.name = `litter:${KINDS[kind][0]}`
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(LITTER_CAP * 3), 3)
      mesh.frustumCulled = false
      mesh.receiveShadow = true
      // a cup's shadow is a few pixels; a sack's is not
      mesh.castShadow = kind >= SACK
      mesh.count = 0
      mesh.visible = false
      this.group.add(mesh)
      return mesh
    })
  }

  update(eye: THREE.Vector3, wanted: boolean, budgetMs = 0.6) {
    if (!wanted || this.density <= 0) { if (this.drawn) { for (const m of this.meshes!) { m.count = 0; m.visible = false } this.invalidate() } return }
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
    const meshes = (this.meshes ??= this.build()), at = meshes.map(() => 0)
    for (const list of this.cells.values()) for (const b of list) {
      const n = at[b.kind], mesh = meshes[b.kind]
      if (n >= LITTER_CAP) continue
      ;(mesh.instanceMatrix.array as Float32Array).set(b.m, n * 16)
      ;(mesh.instanceColor!.array as Float32Array).set(b.c, n * 3)
      at[b.kind] = n + 1
    }
    meshes.forEach((mesh, k) => {
      mesh.count = at[k]
      mesh.visible = at[k] > 0
      if (at[k]) mesh.instanceMatrix.needsUpdate = mesh.instanceColor!.needsUpdate = true
    })
  }
}
