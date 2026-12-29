// Cars standing still: at the kerb of a city street, in the bays of a lot.
//
// A street with nobody parked on it is a street after an evacuation. These are the lofted bodies of
// carloft.ts at a fraction of the detail, the whole car in ONE instanced draw per kind: the paint is
// the instance's colour, everything else on the car is in the vertices.
//
// Three levels a group, swapped by the group's distance (`tickParkedCars`). The furthest, and the shade under them all, are drawn for all the
// groups together (`Pool`): a group has a dozen cars, and each kind in each group was a draw. The middle one carries the name the physics catalogue reads (worldbodies.ts), so a parked car is as
// solid as it looks.
import * as THREE from 'three'
import { upkeep } from '../visuals/upkeep'
import { drain } from './budget'
import { COUPE, PICKUP, SEDAN, SUV, VAN, buildCar, buildWheel, type CarPart, type CarSpec } from './carloft'

/** world metres; `yaw` turns the nose (+x) about up, as three does */
export interface ParkedSpot { x: number; y: number; z: number; yaw: number; pitch?: number; roll?: number; seed: number; /** at a kerb: the road's id in the bake, metres along it as drawn, metres right of its line */ kerb?: { road: string; s: number; o: number } }

const KINDS: { spec: CarSpec; share: number; name: string }[] = [
  { spec: SEDAN, share: 0.44, name: 'sedan' }, { spec: SUV, share: 0.94, name: 'suv' }, { spec: COUPE, share: 1, name: 'coupe' },
  // (only for a vehicle whose file asks for them: no die shows more than 1)
  { spec: PICKUP, share: 2, name: 'pickup' }, { spec: VAN, share: 3, name: 'van' },
]
/** what Americans buy, as screen colours: white, black, the greys, then the rest */
const PAINTS: [number, number][] = [
  [0xe4e5e4, 0.25], [0x14161a, 0.45], [0x55595e, 0.62], [0xa9adb0, 0.75], [0x1f3557, 0.84], [0x7c1417, 0.91], [0x2f4a3a, 0.94], [0x8b7a5e, 0.97], [0x9fb4c4, 1],
]

const PART: Record<CarPart, { c: [number, number, number]; rough: number; metal: number; paint: number }> = {
  paint: { c: [1, 1, 1], rough: 0.3, metal: 0.3, paint: 1 },
  glass: { c: [0.012, 0.016, 0.02], rough: 0.07, metal: 0.2, paint: 0 },
  trim: { c: [0.012, 0.012, 0.013], rough: 0.85, metal: 0, paint: 0 },
  chrome: { c: [0.55, 0.56, 0.57], rough: 0.2, metal: 1, paint: 0 },
  head: { c: [0.62, 0.65, 0.68], rough: 0.12, metal: 0.3, paint: 0 },
  tail: { c: [0.3, 0.012, 0.012], rough: 0.2, metal: 0, paint: 0 },
  amber: { c: [0.5, 0.18, 0.02], rough: 0.25, metal: 0, paint: 0 },
  plate: { c: [0.6, 0.62, 0.6], rough: 0.6, metal: 0, paint: 0 },
}

function whole(spec: CarSpec, detail: number, wheels = true): THREE.BufferGeometry {
  const m = buildCar(spec, detail)
  const pos: number[] = [], norm: number[] = [], col: number[] = [], fin: number[] = [], idx: number[] = []
  for (const [part, list] of Object.entries(m.parts) as [CarPart, Uint32Array][]) {
    const look = PART[part]
    const map = new Map<number, number>()
    for (const v of list) {
      let k = map.get(v)
      if (k === undefined) {
        k = pos.length / 3
        map.set(v, k)
        pos.push(m.pos[v * 3], m.pos[v * 3 + 1], m.pos[v * 3 + 2])
        norm.push(m.norm[v * 3], m.norm[v * 3 + 1], m.norm[v * 3 + 2])
        col.push(...look.c)
        fin.push(look.paint, look.rough, look.metal)
      }
      idx.push(k)
    }
  }
  const w = buildWheel(spec.wheelR, 0.23, detail)
  if (wheels) for (const x of [spec.axleF, spec.axleR]) for (const s of [-1, 1]) {
    const base = pos.length / 3
    for (let i = 0; i < w.pos.length; i += 3) {
      pos.push(w.pos[i] + x, w.pos[i + 1] + spec.wheelR, w.pos[i + 2] + s * (spec.halfW - 0.15))
      norm.push(w.norm[i], w.norm[i + 1], w.norm[i + 2])
      col.push(w.col[i], w.col[i + 1], w.col[i + 2])
      fin.push(0, 0.55, 0.2)
    }
    for (const v of w.idx) idx.push(base + v)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  g.setAttribute('finish', new THREE.Float32BufferAttribute(fin, 3))
  g.setIndex(idx)
  // how far up the car it is, for the road film (visuals/upkeep.ts)
  let high = 0
  for (let i = 1; i < pos.length; i += 3) high = Math.max(high, pos[i])
  g.setAttribute('aRise', new THREE.Float32BufferAttribute(pos.flatMap((v, i) => (i % 3 === 1 ? [1 + Math.min(1, Math.max(0, v / high))] : [])), 1))
  return g
}

const DETAIL = [0.35, 0.2, 0.05]
let shapes: THREE.BufferGeometry[][] | null = null
let material: THREE.MeshStandardMaterial | null = null

export function carMaterial(): THREE.MeshStandardMaterial {
  if (material) return material
  material = upkeep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.3 }), 'car')
  material.name = 'parked-car'
  material.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 finish;\nvarying vec3 vFinish;')
      // the paint takes the instance's colour; rubber, glass and lamps keep their own
      .replace('#include <color_vertex>', '#include <color_vertex>\nvFinish = finish;\n#ifdef USE_INSTANCING_COLOR\nvColor.xyz = color.xyz * mix(vec3(1.0), instanceColor.xyz, finish.x);\n#endif')
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vFinish;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = vFinish.y;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = vFinish.z;')
  }
  material.customProgramCacheKey = () => 'parked-car'
  return material
}

/**
 * The dark under a car. The sun's shadow falls beside it, but what seats it on the road is the sky it
 * hides, and that is there at noon, in the shade and in the rain.
 */
let shadeMat: THREE.MeshBasicMaterial | null = null
let shadeGeo: THREE.PlaneGeometry | null = null
export function underneath(): [THREE.PlaneGeometry, THREE.MeshBasicMaterial] {
  if (!shadeGeo) { shadeGeo = new THREE.PlaneGeometry(5.5, 2.75); shadeGeo.rotateX(-Math.PI / 2); shadeGeo.translate(0, 0.025, 0) }
  if (!shadeMat) {
    shadeMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 })
    shadeMat.name = 'parked-car-shade'
    shadeMat.onBeforeCompile = (s) => {
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vUnder;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvUnder = position.xz;')
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vUnder;')
        // distance outside a rounded 4.2 x 1.5 m box, let go over 60 cm
        .replace('#include <opaque_fragment>', 'vec2 q = abs(vUnder) - vec2(1.85, 0.5);\nfloat d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);\nfloat a = 1.0 - smoothstep(0.0, 0.86, d);\ndiffuseColor.a = 0.78 * a * a;\n#include <opaque_fragment>')
    }
    shadeMat.customProgramCacheKey = () => 'parked-car-shade'
  }
  return [shadeGeo, shadeMat]
}

/** what somebody drives, from two random numbers: which body, and its paint */
export function carKind(u: number, w: number): { kind: number; paint: number; spec: CarSpec } {
  const kind = KINDS.findIndex((x) => u < x.share)
  return { kind, paint: PAINTS.find(([, share]) => w < share)![0], spec: KINDS[kind].spec }
}
/** the body of that car in its paint, with or without its wheels */
export function carGeometry(kind: number, detail: number, paint: number, wheels: boolean): THREE.BufferGeometry {
  const g = whole(KINDS[kind].spec, detail, wheels), c = new THREE.Color(paint), col = g.getAttribute('color'), fin = g.getAttribute('finish')
  for (let i = 0; i < col.count; i++) if (fin.getX(i) > 0.5) col.setXYZ(i, col.getX(i) * c.r, col.getY(i) * c.g, col.getZ(i) * c.b)
  return g
}
const axles = new Map<number, THREE.BufferGeometry>()
/** the two wheels of an axle, about the axle */
export function carWheels(kind: number): THREE.BufferGeometry {
  let g = axles.get(kind)
  if (g) return g
  const { spec } = KINDS[kind], w = buildWheel(spec.wheelR, 0.23, 0.65), n = w.pos.length / 3
  g = new THREE.BufferGeometry()
  const twice = (a: Float32Array, z = 0) => { const o = new Float32Array(a.length * 2); o.set(a); o.set(a, a.length); if (z) for (let i = 0; i < n; i++) { o[i * 3 + 2] -= z; o[(n + i) * 3 + 2] += z } return new THREE.BufferAttribute(o, 3) }
  g.setAttribute('position', twice(w.pos, spec.halfW - 0.15))
  g.setAttribute('normal', twice(w.norm))
  g.setAttribute('color', twice(w.col))
  const fin = new Float32Array(n * 6)
  for (let i = 0; i < n * 2; i++) fin.set([0, 0.55, 0.2], i * 3)
  g.setAttribute('finish', new THREE.BufferAttribute(fin, 3))
  g.setIndex([...w.idx, ...Array.from(w.idx, (v) => v + n)])
  axles.set(kind, g)
  return g
}
/** its lamps as shapes of their own, a hair proud of the body: what glows when they are lit */
export function carLamps(kind: number): Record<'head' | 'tail' | 'left' | 'right', THREE.BufferGeometry> {
  const { spec } = KINDS[kind], m = buildCar(spec, 0.65)
  const shape = (lists: (Uint32Array | undefined)[], keep: (z: number) => boolean) => {
    const pos: number[] = []
    for (const list of lists) for (let t = 0; list && t < list.length; t += 3) {
      const v = [list[t], list[t + 1], list[t + 2]]
      if (!keep((m.pos[v[0] * 3 + 2] + m.pos[v[1] * 3 + 2] + m.pos[v[2] * 3 + 2]) / 3)) continue
      for (const i of v) for (let k = 0; k < 3; k++) pos.push(m.pos[i * 3 + k] + m.norm[i * 3 + k] * 0.006)
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    return g
  }
  const { head, tail } = m.parts, out = spec.halfW * 0.78
  // the outer end of each lamp is the indicator; +z is the right
  return { head: shape([head], (z) => Math.abs(z) < out), tail: shape([tail], (z) => Math.abs(z) < out), left: shape([head, tail], (z) => z < -out), right: shape([head, tail], (z) => z > out) }
}

/** Cars of many groups in one draw: a slot for each that is shown, the last one moved into the place of one that goes. */
class Pool {
  mesh: THREE.InstancedMesh
  private cars: ParkedCar[] = []
  private at = new Map<ParkedCar, number>()
  private readonly root: THREE.Object3D
  private readonly painted: boolean
  constructor(root: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, name: string, painted: boolean) {
    this.root = root
    this.painted = painted
    this.mesh = this.make(geo, mat, name, 256)
  }
  private make(geo: THREE.BufferGeometry, mat: THREE.Material, name: string, room: number): THREE.InstancedMesh {
    const im = new THREE.InstancedMesh(geo, mat, room)
    if (this.painted) im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(room * 3), 3)
    im.count = 0
    im.name = name
    im.castShadow = false
    im.userData.casts = false
    im.receiveShadow = this.painted
    // they stand all round the eye
    im.frustumCulled = false
    im.raycast = () => {}
    this.root.add(im)
    return im
  }
  add(car: ParkedCar): void {
    if (this.at.has(car)) return
    const i = this.cars.length, was = this.mesh
    if (i === was.instanceMatrix.count) {
      this.mesh = this.make(was.geometry, was.material as THREE.Material, was.name, i * 2)
      ;(this.mesh.instanceMatrix.array as Float32Array).set(was.instanceMatrix.array)
      if (this.painted) (this.mesh.instanceColor!.array as Float32Array).set(was.instanceColor!.array)
      this.mesh.renderOrder = was.renderOrder
      this.root.remove(was)
      was.dispose()
    }
    this.cars.push(car)
    this.put(car, i)
    this.mesh.count = i + 1
  }
  drop(car: ParkedCar): void {
    const i = this.at.get(car)
    if (i === undefined) return
    this.at.delete(car)
    const last = this.cars.pop()!
    if (last !== car) { this.cars[i] = last; this.put(last, i) }
    this.mesh.count = this.cars.length
  }
  private put(car: ParkedCar, i: number): void {
    this.at.set(car, i)
    this.mesh.setMatrixAt(i, stand(car.spot, poolAt))
    this.mesh.instanceMatrix.needsUpdate = true
    if (this.painted) { this.mesh.setColorAt(i, poolPaint.setHex(car.paint)); this.mesh.instanceColor!.needsUpdate = true }
  }
}
const poolAt = new THREE.Matrix4(), poolPaint = new THREE.Color()
interface Pools { specks: Pool[]; shade: Pool }
const pools = new WeakMap<THREE.Object3D, Pools>()
/** the pools of the world a group hangs in */
function poolsOf(o: THREE.Object3D): Pools {
  let top = o
  while (top.parent) top = top.parent
  let p = pools.get(top)
  if (!p) {
    const root = new THREE.Group()
    root.name = 'parked-cars'
    p = { specks: KINDS.map((_, k) => new Pool(root, shapes![k][2], carMaterial(), 'parked-car:speck:face', true)), shade: new Pool(root, ...underneath(), 'parked-car:shade:face', false) }
    p.shade.mesh.renderOrder = 2
    pools.set(top, p)
    top.add(root)
  } else if (!p.shade.mesh.parent!.parent) top.add(p.shade.mesh.parent!)
  return p
}
const shown = (o: THREE.Object3D | null): boolean => { for (; o; o = o.parent) if (!o.visible) return false; return true }

/** one car of a place: which body in which paint, and its slot in the buffers that draw it */
export interface ParkedCar { spot: ParkedSpot; kind: number; paint: number; spec: CarSpec; /** the batch the physics catalogue reads, and its slot there */ mesh: THREE.InstancedMesh; slot: number; /** driven off, or thrown off, by somebody (game/traffic/loosecars.ts) */ gone: boolean; /** gone, but no further than a shove: drivers still go round it */ beside?: boolean; draws: [THREE.InstancedMesh, number][] }
interface Held { group: THREE.Group; levels: THREE.InstancedMesh[][]; x: number; z: number; r: number; level: number; cars: ParkedCar[]; /** where its cars are drawn from while they are far off, and what of them */ far: Pools | null; speck: boolean }
const held = new Set<Held>()
/** where the near body gives way to the middle one, that to the speck, and that to nothing */
const ENDS = [30, 110, 700]

const frac = (x: number) => x - Math.floor(x)

/** The cars of one place. Null when there are none. */
export function buildParkedCars(spots: ParkedSpot[]): THREE.Group | null {
  if (!spots.length) return null
  shapes ??= KINDS.map((k) => DETAIL.map((d) => whole(k.spec, d)))
  const mat = carMaterial()
  const group = new THREE.Group()
  group.name = 'parked-cars'
  const h: Held = { group, levels: [[], []], x: 0, z: 0, r: 0, level: 1, cars: [], far: null, speck: false }
  for (const p of spots) { h.x += p.x / spots.length; h.z += p.z / spots.length }
  for (const p of spots) h.r = Math.max(h.r, Math.hypot(p.x - h.x, p.z - h.z))
  const m4 = new THREE.Matrix4(), c = new THREE.Color()
  KINDS.forEach((kind, k) => {
    const mine = spots.filter((p) => KINDS.findIndex((x) => frac(p.seed * 7.13) < x.share) === k)
    if (!mine.length) return
    for (let l = 0; l < 2; l++) {
      const im = new THREE.InstancedMesh(shapes![k][l], mat, mine.length)
      mine.forEach((p, i) => {
        im.setMatrixAt(i, stand(p, m4))
        im.setColorAt(i, c.setHex(paintOf(p.seed)))
      })
      im.computeBoundingSphere()
      im.castShadow = true
      im.receiveShadow = true
      im.name = l === 1 ? `furniture:car:${kind.name}` : 'parked-car:near:face'
      im.visible = l === h.level
      h.levels[l].push(im)
      group.add(im)
    }
    mine.forEach((spot, slot) => h.cars.push({
      spot, kind: k, paint: paintOf(spot.seed), spec: kind.spec, mesh: h.levels[1][h.levels[1].length - 1], slot, gone: false,
      draws: h.levels.map((l) => [l[l.length - 1], slot] as [THREE.InstancedMesh, number]),
    }))
  })
  held.add(h)
  // a street that is built again does not bring back who has left it
  if (away.size) for (const car of h.cars) if (away.has(keyOf(car.spot))) show(car, false)
  alongMemo = null
  return group
}

const place = { q: new THREE.Quaternion(), e: new THREE.Euler(0, 0, 0, 'YZX'), one: new THREE.Vector3(1, 1, 1), v: new THREE.Vector3() }
/** where a parked car stands, as a matrix */
export function stand(p: ParkedSpot, into: THREE.Matrix4): THREE.Matrix4 {
  return into.compose(place.v.set(p.x, p.y, p.z), place.q.setFromEuler(place.e.set(p.roll ?? 0, p.yaw, p.pitch ?? 0)), place.one)
}
const paintOf = (seed: number): number => { const u = frac(seed * 31.7); return PAINTS.find(([, share]) => u < share)![0] }

/* ---- leaving --------------------------------------------------------------------------------- */

/** the places whose car is not in them, whatever is built there */
const away = new Set<string>()
const keyOf = (p: ParkedSpot) => `${p.x.toFixed(2)}|${p.z.toFixed(2)}`
const NOTHING = new THREE.Matrix4().makeScale(0, 0, 0)
const back = new THREE.Matrix4()
function show(car: ParkedCar, on: boolean): void {
  car.gone = !on
  car.beside = false
  for (const h of held) if (h.far && h.cars.includes(car)) pool(h, car)
  for (const [im, i] of car.draws) { im.setMatrixAt(i, on ? stand(car.spot, back) : NOTHING); im.instanceMatrix.needsUpdate = true }
}
/** This one is no longer parked: it is drawn, and solid, somewhere else. */
export function takeParked(car: ParkedCar): void {
  away.add(keyOf(car.spot))
  show(car, false)
  alongMemo = null
}
/** It has been pushed about: is it still, more or less, at the kerb? */
export function setBeside(car: ParkedCar, on: boolean): void {
  if (!!car.beside === on) return
  car.beside = on
  alongMemo = null
}
/** Its place has it again: the car that stands there now, or null where nothing is built. */
export function returnParked(spot: ParkedSpot): ParkedCar | null {
  const key = keyOf(spot)
  if (!away.delete(key)) return null
  alongMemo = null
  for (const h of held) if (h.group.parent) for (const car of h.cars) if (car.gone && keyOf(car.spot) === key) { show(car, true); return car }
  return null
}
/** Every car standing within `r` of here. */
export function parkedWithin(x: number, z: number, r: number, each: (car: ParkedCar) => void): void {
  for (const h of held) {
    if (!h.group.parent || Math.hypot(x - h.x, z - h.z) > h.r + r) continue
    for (const car of h.cars) if (!car.gone && Math.hypot(x - car.spot.x, z - car.spot.z) < r) each(car)
  }
}
/** The parked car drawn by this slot of this batch. */
export function parkedAt(mesh: THREE.Object3D, slot: number): ParkedCar | null {
  for (const h of held) if (h.levels[1].includes(mesh as THREE.InstancedMesh)) return h.cars.find((c) => c.mesh === mesh && c.slot === slot && !c.gone) ?? null
  return null
}

/** who is parked along each road, for those driving by (game/traffic). A new object whenever that changes */
let alongMemo: Map<string, { s: number; o: number }[]> | null = null
export function parkedAlong(): Map<string, { s: number; o: number }[]> {
  // (asked for every car on the road: who has gone is seen once a frame, by tickParkedCars)
  if (alongMemo) return alongMemo
  alongMemo = new Map()
  for (const h of held) if (h.group.parent) for (const { spot: { kerb }, gone, beside } of h.cars) {
    if (!kerb || (gone && !beside)) continue
    const l = alongMemo.get(kerb.road)
    if (l) l.push(kerb); else alongMemo.set(kerb.road, [kerb])
  }
  return alongMemo
}

/** Is one of them standing within `m` of here? The player is not put down inside a parked car. */
export function parkedNear(x: number, z: number, m: number): boolean {
  for (const h of held) {
    if (!h.group.parent || Math.hypot(x - h.x, z - h.z) > h.r + m) continue
    if (h.cars.some((c) => !c.gone && Math.hypot(x - c.spot.x, z - c.spot.z) < m)) return true
  }
  return false
}

/** a car as its group is drawn: its shade, and itself where it is a speck */
function pool(h: Held, car: ParkedCar): void {
  const p = h.far!, speck = p.specks[car.kind]
  if (car.gone) p.shade.drop(car); else p.shade.add(car)
  if (car.gone || !h.speck) speck.drop(car); else speck.add(car)
}
function far(h: Held, on: boolean, speck: boolean): void {
  if (!on) {
    if (h.far) for (const car of h.cars) { h.far.shade.drop(car); h.far.specks[car.kind].drop(car) }
    h.far = null
    h.speck = false
    return
  }
  h.far ??= poolsOf(h.group)
  h.speck = speck
  for (const car of h.cars) pool(h, car)
}

/** Once a frame: each group at the level its distance asks for, and nothing for a group that has gone. */
export function tickParkedCars(x: number, z: number): void {
  for (const h of held) {
    if (!h.group.parent) { held.delete(h); far(h, false, false); alongMemo = null; continue }
    const d = Math.hypot(x - h.x, z - h.z) - h.r
    let level = 0
    // a level is kept a little past its end, so standing on the line does not flicker
    while (level < 3 && d > ENDS[level] + (h.level <= level ? 6 : 0)) level++
    // (what hides the streets from high up hides these)
    const on = level < 3 && shown(h.group)
    if (level === h.level && !!h.far === on) continue
    h.level = level
    h.levels.forEach((list, l) => { for (const o of list) o.visible = l === level })
    far(h, on, on && level === 2)
  }
}

/* ---- at the kerb ------------------------------------------------------------------------------ */

export interface KerbRoad {
  id: string
  at: (s: number) => { pos: THREE.Vector3; dir: THREE.Vector3 }
  len: number
  half: (s: number) => number
  off: (s: number) => number
  highway: string | null
  name?: string | null
  urban: boolean
  kerbed: boolean
  fact?: { noParking?: ('both' | 'left' | 'right')[] }
  junctions: number[]
}
export interface KerbEnv {
  ground: (x: number, z: number) => number | null
  /** signed distance to the nearest pavement edge: under the walk it is positive unless a drive is there */
  edge: (x: number, z: number) => number
  /** is this kerb kept clear: a hydrant, a bus stop, a crossing? */
  keepClear?: (x: number, z: number) => boolean
  skip?: (s: number) => boolean
}

const BAY = 6.4

/**
 * Who has parked along [s0, s1) of a road. Downtown the kerb lane is mostly full; in a subdivision
 * there is one car every few houses. Nobody parks near a corner, across a drive, on a road too
 * narrow to pass, or where the map says no.
 */
export const kerbSpots = (...a: Parameters<typeof kerbSpotsSteps>): ParkedSpot[] => drain(kerbSpotsSteps(...a))
/** the same, giving way every few bays */
export function* kerbSpotsSteps(r: KerbRoad, env: KerbEnv, s0: number, s1: number, share = 1): Generator<void, ParkedSpot[]> {
  const hw = r.highway ?? ''
  const local = /^(residential|living_street|unclassified)$/.test(hw)
  if (!r.kerbed || !(local || (r.urban && /^(tertiary|secondary|primary)$/.test(hw)))) return []
  // a road that goes somewhere, whatever OSM calls it: a double yellow and nobody at the kerb
  if (!r.urban && (r.len > 1200 || (r.len > 600 && /\b(road|highway|parkway|pike|boulevard)$/i.test(r.name ?? '')))) return []
  const full = (r.urban ? 0.66 : 0.07) * share
  const out: ParkedSpot[] = []
  const no = r.fact?.noParking ?? []
  if (no.includes('both')) return []
  // where cars on both sides would leave one lane between them, people keep to one side of the street
  let h = 0
  for (const ch of r.id) h = (h * 31 + ch.charCodeAt(0)) | 0
  const mine = h & 1 ? 1 : -1, sole = no.includes(mine < 0 ? 'left' : 'right') ? -mine : mine
  for (let n = Math.ceil(s0 / BAY); n * BAY < s1; n++) {
    const s = n * BAY
    if (n % 4 === 3) yield
    if (s < 12 || s > r.len - 12 || env.skip?.(s) || r.junctions.some((j) => Math.abs(j - s) < 15)) continue
    for (const side of [-1, 1]) {
      if (no.includes(side < 0 ? 'left' : 'right')) continue
      const seed = frac(Math.sin(n * 12.9898 + side * 4.1 + r.len * 0.731 + r.id.length * 3.3) * 43758.5453)
      const half = r.half(s)
      if (half < 5 && side !== sole) continue
      if (seed > (half < 5 ? full * 2 : full)) continue
      if (half < (r.urban ? 5 : 3.6)) continue
      const { pos, dir } = r.at(s)
      const l = Math.hypot(dir.x, dir.z) || 1
      const dx = dir.x / l, dz = dir.z / l
      const rx = -dz, rz = dx
      const u = frac(seed * 91.7)
      const o = r.off(s) + side * (half - 1.22 - 0.12 * u)
      const x = pos.x + rx * o + dx * (u - 0.5) * 0.7, z = pos.z + rz * o + dz * (u - 0.5) * 0.7
      // a drive or a side street crosses the walk here: it would be blocked
      const bx = pos.x + rx * (r.off(s) + side * (half + 1.6)), bz = pos.z + rz * (r.off(s) + side * (half + 1.6))
      let blocked = false
      // (a car and a metre more at each end, for the drive's flare)
      for (const k of [-3.6, -1.8, 0, 1.8, 3.6]) if (env.edge(bx + dx * k, bz + dz * k) < 0.4) blocked = true
      if (env.keepClear?.(bx, bz)) blocked = true
      if (blocked) continue
      const y = env.ground(x, z), yn = env.ground(x + dx * 1.4 * side, z + dz * 1.4 * side), yt = env.ground(x - dx * 1.4 * side, z - dz * 1.4 * side)
      if (y === null || yn === null || yt === null || Math.abs(y - pos.y) > 1.5) continue
      // keep right: the nose points the way that side drives
      const nx = dx * side, nz = dz * side
      out.push({ x, y: (yn + yt) / 2 + 0.01, z, yaw: Math.atan2(-nz, nx) + (u - 0.5) * 0.03, pitch: Math.atan2(yn - yt, 2.8), seed: frac(seed * 577.3), kerb: { road: r.id, s: s + (u - 0.5) * 0.7, o } })
    }
  }
  return out
}
