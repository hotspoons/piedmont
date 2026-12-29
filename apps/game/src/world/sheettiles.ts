// One sheet of ground, cut into tiles.
//
// The site's overview terrain is a single grid of up to 1.1 million vertices. Every strip of road that arrives
// sinks the ground beneath it and drops the triangles it covers, and as one mesh that sent the whole index
// (20 MB) and every position to the GPU again for a hole a few metres wide: 60 to 110 ms of a stopped frame per
// strip, sixty times in twenty seconds of driving through DC. It was also drawn whole, seen or not, into the
// frame and into every shadow map. Cut up, a strip touches the few tiles it crosses and the rest is culled.
//
// Each tile has its own vertices, edges doubled. So that the light does not break at a doubled edge, a tile also
// knows its neighbours' triangles along it (`userData.rim`): they are never drawn, only counted in its normals.
import * as THREE from 'three'

/** triangles that lie outside a tile but touch its edge, as indices into the tile's own vertices */
type Rim = Uint16Array | Uint32Array

/** `geo` as tiles of about `side` by `side` cells, sharing nothing with it. Any indexed sheet will do, holes and all. */
export function splitSheet(geo: THREE.BufferGeometry, side = 96): THREE.BufferGeometry[] {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute
  const index = geo.getIndex()!, idx = index.array, tris = idx.length / 3
  geo.computeBoundingBox()
  const b = geo.boundingBox!, w = Math.max(1e-6, b.max.x - b.min.x), d = Math.max(1e-6, b.max.z - b.min.z)
  const across = Math.sqrt((pos.count * w) / d), down = pos.count / across
  const nx = Math.max(1, Math.round(across / side)), nz = Math.max(1, Math.round(down / side))
  if (!tris || nx * nz === 1) return [geo]

  const tileOf = new Uint16Array(tris)
  // the tiles a vertex is drawn in: never more than four where the cuts are straight
  const seats = new Int32Array(pos.count * 4).fill(-1)
  const own = new Uint32Array(nx * nz)
  for (let t = 0; t < tris; t++) {
    const p = idx[t * 3], q = idx[t * 3 + 1], r = idx[t * 3 + 2]
    const x = (pos.getX(p) + pos.getX(q) + pos.getX(r)) / 3, z = (pos.getZ(p) + pos.getZ(q) + pos.getZ(r)) / 3
    const k = Math.min(nz - 1, Math.floor(((z - b.min.z) / d) * nz)) * nx + Math.min(nx - 1, Math.floor(((x - b.min.x) / w) * nx))
    tileOf[t] = k
    own[k]++
    for (const v of [p, q, r]) for (let s = v * 4; s < v * 4 + 4; s++) {
      if (seats[s] === k) break
      if (seats[s] < 0) { seats[s] = k; break }
    }
  }
  const drawn = Array.from(own, (n) => new Uint32Array(n * 3)), at = new Uint32Array(nx * nz)
  const rims: number[][] = Array.from(own, () => []), told: number[] = []
  for (let t = 0; t < tris; t++) {
    const k = tileOf[t], p = idx[t * 3], q = idx[t * 3 + 1], r = idx[t * 3 + 2]
    drawn[k].set([p, q, r], at[k]); at[k] += 3
    told.length = 0
    for (const v of [p, q, r]) for (let s = v * 4; s < v * 4 + 4 && seats[s] >= 0; s++) {
      const o = seats[s]
      if (o === k || told.includes(o)) continue
      told.push(o)
      rims[o].push(p, q, r)
    }
  }

  const out: THREE.BufferGeometry[] = [], names = Object.keys(geo.attributes), local = new Int32Array(pos.count).fill(-1)
  for (let k = 0; k < own.length; k++) {
    if (!own[k]) continue
    const from: number[] = []
    const seat = (v: number) => { if (local[v] < 0) { local[v] = from.length; from.push(v) } return local[v] }
    const face = drawn[k].map(seat), rim = rims[k].map(seat)
    const small = from.length <= 65535
    const g = new THREE.BufferGeometry()
    for (const name of names) {
      const a = geo.getAttribute(name) as THREE.BufferAttribute, n = a.itemSize
      const to = new (a.array.constructor as new (n: number) => THREE.TypedArray)(from.length * n)
      for (let i = 0; i < from.length; i++) for (let c = 0; c < n; c++) to[i * n + c] = a.array[from[i] * n + c]
      g.setAttribute(name, new THREE.BufferAttribute(to, n, a.normalized))
    }
    g.setIndex(new THREE.BufferAttribute(small ? new Uint16Array(face) : face, 1))
    g.userData.rim = small ? new Uint16Array(rim) : new Uint32Array(rim)
    for (const v of from) local[v] = -1
    out.push(g)
  }
  return out
}

/**
 * Drop the triangles whose three corners are all `buried`. In place: the index keeps its length and its buffer, the
 * draw stops at what is left, and what is behind that is a point, so whoever reads the whole index finds no ghost.
 */
export function dropTriangles(geo: THREE.BufferGeometry, buried: (vertex: number) => boolean): void {
  const keep = (a: THREE.TypedArray): number => {
    let n = 0
    for (let t = 0; t < a.length; t += 3) {
      const p = a[t], q = a[t + 1], r = a[t + 2]
      if (p === q || (buried(p) && buried(q) && buried(r))) continue
      a[n++] = p; a[n++] = q; a[n++] = r
    }
    a.fill(0, n)
    return n
  }
  const index = geo.getIndex()
  if (!index) return
  geo.setDrawRange(0, keep(index.array))
  index.needsUpdate = true
  if (geo.userData.rim) keep(geo.userData.rim as Rim)
}

/** The normals of a sheet; of a tile, with its neighbours' share of what meets at the edge. */
export function sheetNormals(geo: THREE.BufferGeometry): void {
  geo.computeVertexNormals()
  const rim = geo.userData.rim as Rim | undefined
  if (!rim?.length) return
  // the sums again for the vertices the rim touches only: what they had was already brought to length one
  const pos = geo.getAttribute('position') as THREE.BufferAttribute, nor = geo.getAttribute('normal') as THREE.BufferAttribute
  const sum = new Map<number, [number, number, number]>()
  for (const v of rim) sum.set(v, [0, 0, 0])
  const add = (idx: ArrayLike<number>) => {
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t], b = idx[t + 1], c = idx[t + 2], A = sum.get(a), B = sum.get(b), C = sum.get(c)
      if (!A && !B && !C) continue
      const ux = pos.getX(a) - pos.getX(b), uy = pos.getY(a) - pos.getY(b), uz = pos.getZ(a) - pos.getZ(b)
      const vx = pos.getX(c) - pos.getX(b), vy = pos.getY(c) - pos.getY(b), vz = pos.getZ(c) - pos.getZ(b)
      const x = vy * uz - vz * uy, y = vz * ux - vx * uz, z = vx * uy - vy * ux
      for (const s of [A, B, C]) if (s) { s[0] += x; s[1] += y; s[2] += z }
    }
  }
  add(geo.getIndex()!.array)
  add(rim)
  for (const [v, [x, y, z]] of sum) { const l = Math.hypot(x, y, z); if (l > 0) nor.setXYZ(v, x / l, y / l, z / l) }
  nor.needsUpdate = true
}
