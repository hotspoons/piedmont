// Tunnels on the screen and under the wheels: builds the pieces near the eye (tunnels.ts), lets the far ones go, and
// keeps the list of the mouths that the ground is cut for. The one file of the two that knows three.js.
import * as THREE from 'three'
import { build, lid, mouthOf, mouthRows, mouthUniform, pieces, type Mouth, type Piece, type TubeArrays, type TubeRoad, type TubeWorld } from './tunnels'

const SEEN_M = 700
const KEPT_M = 1000

export interface Solid { key: string; positions: Float32Array; indices: Uint32Array }

/** `cell`: metres between two samples of the wheels' ground */
export function createTunnels(roads: readonly TubeRoad[], world: TubeWorld, cell: number) {
  const group = new THREE.Group()
  group.name = 'tunnels'
  const shellMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, emissive: 0x2a2620, emissiveIntensity: 1 })
  const lampMat = new THREE.MeshBasicMaterial({ vertexColors: true })
  const byWho = new Map<number, TubeRoad>()
  let all: Piece[] = [], known = 0
  const made = new Map<string, { group: THREE.Group; solid: Solid }>(), lids = new Map<string, Solid>()
  let mouths: Mouth[] = [], eye = { x: Infinity, z: Infinity }
  const meshOf = (a: TubeArrays, mat: THREE.Material, name: string, casts: boolean) => {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(a.pos, 3))
    g.setAttribute('normal', new THREE.BufferAttribute(a.nor, 3, true))
    g.setAttribute('color', new THREE.BufferAttribute(a.col, 3, true))
    g.computeBoundingSphere()
    const m = new THREE.Mesh(g, mat)
    m.name = name
    m.castShadow = m.receiveShadow = casts
    m.matrixAutoUpdate = false
    return m
  }
  const make = (p: Piece) => {
    const had = made.get(p.key)
    if (had) return had
    const b = build(byWho.get(p.who)!, p, world), g = new THREE.Group()
    g.name = p.key
    g.add(meshOf(b.shell, shellMat, 'tunnel:shell', true), meshOf(b.lamps, lampMat, 'tunnel:lamps', false))
    group.add(g)
    const q = { group: g, solid: { key: p.key, ...b.solid } }
    made.set(p.key, q)
    return q
  }
  const drop = (key: string) => {
    const q = made.get(key)
    if (!q) return
    group.remove(q.group)
    for (const m of q.group.children) (m as THREE.Mesh).geometry.dispose()
    made.delete(key)
  }
  const far = (p: Piece, x: number, z: number) => Math.hypot(p.x - x, p.z - z) - p.r
  // walls round bare earth were the first thing seen after a jump into a tunnel, and a headwall across it where the next road was still to come
  const ready = (p: Piece) => made.has(p.key) || (world.ready?.(p.who, p.s[0], p.s[1]) ?? true)
  /** roads arrive while one plays: their tunnels are added, and what they touch is built again */
  const arrive = () => {
    if (known === roads.length) return
    const fresh = new Set(roads.slice(known).map((r) => r.who))
    for (const r of roads) byWho.set(r.who, r)
    known = roads.length
    all = pieces(roads, world)
    const came = all.filter((p) => fresh.has(p.who)), keys = new Set(all.map((p) => p.key))
    for (const k of [...made.keys()]) if (!keys.has(k)) drop(k)
    for (const p of all) if (made.has(p.key) && came.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < q.r + p.r)) drop(p.key)
    eye = { x: Infinity, z: Infinity }
  }
  /** the earth comes in finer as one gets nearer: a lid says by its key what it was made from */
  const seen = (p: Piece): string => { let h = 0; for (const f of [0.1, 0.3, 0.5, 0.7, 0.9]) { const q = byWho.get(p.who)!.at(p.s[0] + (p.s[1] - p.s[0]) * f); h = h * 31 + Math.round((world.earth(q.x, q.z) ?? 0) * 10) } return `${p.key}:lid:${h}` }
  return {
    group,
    /** once a frame. One piece a frame is built, the nearest first */
    follow(x: number, z: number): void {
      arrive()
      const next = all.filter((p) => !made.has(p.key) && far(p, x, z) < SEEN_M && ready(p))
      if (next.length) make(next.reduce((a, b) => (far(b, x, z) < far(a, x, z) ? b : a)))
      if (Math.hypot(x - eye.x, z - eye.z) < 15) return
      eye = { x, z }
      mouths = []
      for (const p of all) {
        const d = far(p, x, z)
        if (d > KEPT_M) drop(p.key)
        if (d < 2 * KEPT_M) for (const e of [0, 1] as const) if (p.ends[e]) mouths.push(mouthOf(byWho.get(p.who)!, p, e, world))
      }
      mouthRows(mouths, x, z, mouthUniform.value)
    },
    /** what a car hits in a tunnel, and the earth over it that another drives on */
    solidsNear(x: number, z: number, r: number): Solid[] {
      arrive()
      const out: Solid[] = []
      for (const p of all) {
        if (far(p, x, z) > r) continue
        const key = seen(p)
        let l = lids.get(key)
        if (!l) { if (lids.size > 200) lids.clear(); l = { key, ...lid(byWho.get(p.who)!, p, world.earth, cell) }; lids.set(key, l) }
        if (ready(p)) out.push(make(p).solid)
        out.push(l)
      }
      return out
    },
    near: (x: number, z: number, r: number): number => all.filter((p) => made.has(p.key) && far(p, x, z) < r).length,
    stats: () => ({ pieces: all.length, built: made.size, mouths: mouths.length }),
    free(): void { for (const k of [...made.keys()]) drop(k); shellMat.dispose(); lampMat.dispose(); mouthUniform.value.fill(0) },
  }
}
export type Tunnels = ReturnType<typeof createTunnels>
