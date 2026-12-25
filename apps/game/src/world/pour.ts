// Concrete by the metre: swept profiles and flat pads for visuals/flags.ts, cut into chunks that cull.
//
// A profile's faces do not share vertices. A kerb is an edge: smoothing the normal over it turned the
// lip into a pale stripe, and the edge is the one thing that says "kerb" from a car.
import * as THREE from 'three'
import { FLAG, flagMaterial } from '../visuals/flags'

interface Cell { pos: number[]; nor: number[]; flag: number[]; idx: number[] }
type P3 = readonly number[]

export class Pour {
  private cells = new Map<string, Cell>()
  private readonly size: number
  constructor(size: number) { this.size = size }
  get isEmpty() { return this.cells.size === 0 }

  /** Corners in order round the face; `flag` = [across, along, kind] at each. The face is turned to look up. */
  face(c: readonly P3[], flag: readonly P3[]): void {
    const [a, b, , d] = c
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2]
    const vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2]
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    const l = Math.hypot(nx, ny, nz)
    if (l < 1e-9) return
    const k = `${Math.floor(a[0] / this.size)},${Math.floor(a[2] / this.size)}`
    let cell = this.cells.get(k)
    if (!cell) this.cells.set(k, (cell = { pos: [], nor: [], flag: [], idx: [] }))
    const up = ny < 0
    if (up) { nx = -nx; ny = -ny; nz = -nz }
    const base = cell.pos.length / 3
    for (let i = 0; i < 4; i++) {
      cell.pos.push(c[i][0], c[i][1], c[i][2])
      cell.nor.push(nx / l, ny / l, nz / l)
      cell.flag.push(flag[i][0], flag[i][1], flag[i][2])
    }
    if (up) cell.idx.push(base, base + 2, base + 1, base, base + 3, base + 2)
    else cell.idx.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }

  /**
   * A walk between two rings of [kerb foot, kerb top, back edge]. A ring vertex carries its distance
   * along at 8 and what is poured at 9; a corner patch has neither and carries on from its start.
   */
  sweep(a: readonly P3[], b: readonly P3[], width: number): void {
    const s0 = a[0][8] ?? 0
    const s1 = b[0][8] ?? s0 + Math.hypot(b[0][0] - a[0][0], b[0][2] - a[0][2])
    const kind = a[0][9] ?? b[0][9] ?? FLAG.walk
    this.face([a[0], b[0], b[1], a[1]], [[0, s0, FLAG.kerb], [0, s1, FLAG.kerb], [0.1, s1, FLAG.kerb], [0.1, s0, FLAG.kerb]])
    this.face([a[1], b[1], b[2], a[2]], [[0, s0, kind], [0, s1, kind], [width, s1, kind], [width, s0, kind]])
  }

  /** a flat pad a hair above what it lies on, `w` across by `l` along */
  pad(c: readonly P3[], w: number, l: number, kind: number): void {
    this.face(c.map((p) => [p[0], p[1] + 0.012, p[2]]), [[0, 0, kind], [w, 0, kind], [w, l, kind], [0, l, kind]])
  }

  meshes(name: string): THREE.Mesh[] {
    const out: THREE.Mesh[] = []
    for (const c of this.cells.values()) {
      const geo = new THREE.BufferGeometry()
      geo.setAttribute('position', new THREE.Float32BufferAttribute(c.pos, 3))
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(c.nor, 3))
      geo.setAttribute('aFlag', new THREE.Float32BufferAttribute(c.flag, 3))
      geo.setIndex(c.idx)
      geo.computeBoundingSphere()
      const mesh = new THREE.Mesh(geo, flagMaterial())
      mesh.name = name
      mesh.receiveShadow = true
      out.push(mesh)
    }
    return out
  }
  addTo(group: THREE.Object3D, name: string): void {
    this.meshes(name).forEach((m, i) => { m.name = `${name}:${i}`; group.add(m) })
  }
}
