// What a vehicle looks like: from its definition to something in the scene that rolls, steers and spins.
//
// Four ways, one result. `figure` is a moving model of the engine's own (modes/figures.ts), `parts` are simple shapes
// written in the definition, `gltf` is a file, and `loft` one of the street's car bodies. With none of them, or while a file is still on its way,
// or when it cannot be used, a plain body is made from the size: a vehicle is never invisible.
//
// The frame is x forward, y up, z right, the origin on the ground under the middle.
import * as THREE from 'three'
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MESH_FILE, assetsvc } from '../../assets/assetsvc'
import { FIGURES } from '../modes/figures'
import type { ModeState } from '../modes/motion'
import { Person, seat, type Figure } from '../modes/person'
import { ball, block, glassOf, joint, limb, paintOf, tube, wheel, wing, type Ring } from '../modes/shapes'
import { meshVariantOf, orientAsset } from '../vehicle/carmodel'
import type { WholeVehicle } from './types'
import type { Part } from './def'
import { GLB_LIMITS, lookAtGlb } from './glb'
import { VEHICLES, type Vehicle } from './registry'
import { type FromFile, type RigDrawn, type WheelsNow, drawRig } from './rigdraw'
import type { Rig } from './rig/arms'
import { refsOf } from './rig/glbtree'
import { fitMatrix } from './rig/model'

/** what a figure is moved by: a mode's state, or as much of a car's */
export type Moved = Pick<ModeState, 'phase' | 'steer' | 'effort'> & {
  /** how the springs stand, from a physics that has some */
  wheels?: WheelsNow | null
  /** somebody is on it, and seen from outside: for a car one sits on and not in */
  rider?: boolean
}
export interface Drawn { root: THREE.Object3D; move(s: Moved, dt: number): void }

/** what is wrong with how a vehicle looks, by its id: what the editor shows, and the console */
const said = new Map<string, string[]>()
export const looksOf = (id: string): string[] => said.get(id) ?? []
function say(id: string, line: string): void {
  const had = said.get(id) ?? []
  if (had.includes(line)) return
  said.set(id, [...had, line])
  console.warn(`vehicle ${id}: ${line}`)
}

export const DEFAULT_PAINT = '#8f2a22'
const hex = (c: string | undefined, paint: string) => parseInt((!c || c === 'paint' ? paint : c).slice(1), 16)

/* ---- shapes ------------------------------------------------------------------------------------ */

type V3 = [number, number, number]
const less = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const NONE: V3 = [0, 0, 0]

/** one part, with its places measured from `o` */
function shape(p: Part, paint: string, o: V3): THREE.BufferGeometry {
  const c = hex(p.colour, paint)
  switch (p.shape) {
    case 'block': return block(p.size[0], p.size[1], p.size[2], less(p.at, o), c, (p.turn ?? NONE).map((d) => (d * Math.PI) / 180) as V3)
    case 'ball': return ball(less(p.at, o), p.size[0] / 2, p.size[1] / 2, p.size[2] / 2, c)
    case 'tube': { const a = less(p.at ?? NONE, o); return tube(p.rings.map((r) => [r[0] + a[0], r[1] + a[1], r[2] + a[2], ...r.slice(3)] as unknown as Ring), { colour: c, sides: p.sides }) }
    case 'limb': return limb(less(p.from, o), less(p.to, o), p.radius, p.taper ?? p.radius, c)
    case 'wing': return wing(less(p.at, o), p.span, p.chord[0], p.chord[1], p.thick ?? 0.06, p.sweep ?? 0, p.rise ?? 0, c)
    case 'wheel': { const g = wheel(p.radius, p.width, { spokes: p.spokes || undefined, rim: p.colour && p.colour !== 'paint' ? c : undefined }), a = less(p.at, o); g.translate(...a); return g }
  }
}
const pivot = (p: Part): V3 => ('at' in p && p.at ? p.at : NONE)

/** everything that moves, turned about its own middle */
class Moving {
  private readonly list: { o: THREE.Object3D; inner: THREE.Object3D; does: string; r: number }[] = []
  private spun = 0
  add(o: THREE.Object3D, inner: THREE.Object3D, does: string, r: number): void { this.list.push({ o, inner, does, r }) }
  move(s: Moved, dt: number): void {
    this.spun += (s.effort - this.spun) * Math.min(1, dt * 1.5)
    for (const { o, inner, does, r } of this.list) {
      if (does === 'steer' || does === 'steer-roll') o.rotation.y = -s.steer
      if (does === 'roll' || does === 'steer-roll') inner.rotation.z = -s.phase / r
      if (does === 'rotor') inner.rotation.y = (inner.rotation.y + this.spun * 40 * dt) % (Math.PI * 2)
      if (does === 'prop') inner.rotation.x = (inner.rotation.x + this.spun * 55 * dt) % (Math.PI * 2)
    }
  }
}

export function drawParts(list: Part[], d: WholeVehicle): Drawn {
  const root = new THREE.Group(), moving = new Moving(), paint = d.paints?.[0] ?? DEFAULT_PAINT
  const still = list.filter((p) => !p.does)
  for (const [glass, mat] of [[false, paintOf], [true, glassOf]] as const) {
    const g = still.filter((p) => !!p.glass === glass).map((p) => shape(p, paint, NONE))
    if (g.length) joint(root, NONE, g, mat)
  }
  // what moves alike about one place is one piece: a rotor's blades, a wheel and its hub
  const groups = new Map<string, Part[]>()
  for (const p of list) if (p.does) { const k = `${p.does}|${pivot(p).join()}|${!!p.glass}`; groups.set(k, [...(groups.get(k) ?? []), p]) }
  for (const g of groups.values()) {
    const at = pivot(g[0]), o = joint(root, at), inner = joint(o, NONE, g.map((p) => shape(p, paint, at)), g[0].glass ? glassOf : paintOf)
    moving.add(o, inner, g[0].does!, Math.max(...g.map((p) => (p.shape === 'wheel' ? p.radius : 0))) || (d.movement.wheel as number) || 0.3)
  }
  return { root, move: (s, dt) => moving.move(s, dt) }
}

/** a body for one that says nothing about its looks, from its size and how it moves */
export function plainParts(d: WholeVehicle): Part[] {
  const { length: l, width: w, height: h } = d.size, m = d.movement as Record<string, number> & { model: string }, medium = VEHICLES.movements()[m.model]?.medium ?? 'ground'
  const dark = '#22262b', seat: Part[] = d.seats?.[0] ? [{ shape: 'block', at: [d.seats[0].at[0] - 0.05, d.seats[0].at[1] - 0.05, d.seats[0].at[2]], size: [0.4, 0.1, 0.4], colour: dark }] : []
  if (medium === 'water') return [{ shape: 'tube', rings: [[-l / 2, h * 0.12, 0, w * 0.4, h * 0.3], [-l * 0.2, h * 0.1, 0, w / 2, h * 0.36], [l * 0.25, h * 0.14, 0, w * 0.4, h * 0.34], [l / 2, h * 0.3, 0, 0.04, 0.05]] }, { shape: 'block', at: [-l * 0.05, h * 0.6, 0], size: [l * 0.25, h * 0.4, w * 0.5], colour: dark, glass: true }, ...seat]
  if (medium === 'air') return [
    { shape: 'tube', rings: [[-l / 2, h * 0.5, 0, w * 0.06, h * 0.08], [-l * 0.15, h * 0.45, 0, w * 0.22, h * 0.3], [l * 0.25, h * 0.42, 0, w * 0.22, h * 0.3], [l / 2, h * 0.4, 0, 0.05, 0.05]] },
    { shape: 'ball', at: [l * 0.22, h * 0.6, 0], size: [l * 0.25, h * 0.4, w * 0.36], colour: dark, glass: true },
    ...(m.model === 'rotor' ? [{ shape: 'block', at: [0, h, 0], size: [l, 0.04, l * 0.05], colour: dark, does: 'rotor' } as Part, { shape: 'block', at: [0, h, 0], size: [l * 0.05, 0.04, l], colour: dark, does: 'rotor' } as Part]
      : [-1, 1].map((z): Part => ({ shape: 'wing', at: [0, h * 0.5, 0], span: z * w, chord: [l * 0.22, l * 0.12], thick: 0.05 }))), ...seat]
  const r = m.wheelRadius || m.wheel || h * 0.22, base = m.wheelbase || m.base || l * 0.62, track = m.track ?? w * 0.86, tyre = Math.max(0.03, r * 0.5)
  const at = (x: number, z: number): Part => ({ shape: 'wheel', at: [x, r, z], radius: r, width: tyre, does: x > 0 ? 'steer-roll' : 'roll' })
  const wheels = w < l * 0.34 && w < 1 ? [at(base / 2, 0), at(-base / 2, 0)] : [[1, -1], [1, 1], [-1, -1], [-1, 1]].map(([x, z]) => at((x * base) / 2, (z * track) / 2))
  if (m.model !== 'car') return [{ shape: 'block', at: [0, r + h * 0.2, 0], size: [l * 0.8, h * 0.3, w * 0.5] }, ...wheels, ...seat]
  // a box on wheels with a cab at the front: a van, a lorry, a bus
  const floor = (m.rideHeight ?? 0.16) + r * 0.5, body = h - floor
  return [
    { shape: 'block', at: [0, floor + body * 0.5, 0], size: [l, body, w] },
    { shape: 'block', at: [l / 2 - 0.02, floor + body * 0.72, 0], size: [0.07, body * 0.34, w * 0.88], colour: dark, glass: true },
    ...[-1, 1].map((z): Part => ({ shape: 'block', at: [l / 2 - 0.75, floor + body * 0.72, (z * w) / 2], size: [0.9, body * 0.3, 0.03], colour: dark, glass: true })),
    ...[-1, 1].flatMap((z): Part[] => [{ shape: 'block', at: [l / 2, floor + body * 0.2, z * w * 0.36], size: [0.05, 0.16, 0.24], colour: '#e6eaec' }, { shape: 'block', at: [-l / 2, floor + body * 0.25, z * w * 0.4], size: [0.05, 0.22, 0.14], colour: '#8f120d' }]),
    { shape: 'block', at: [l / 2, floor + 0.1, 0], size: [0.12, 0.2, w * 0.96], colour: dark },
    ...wheels,
  ]
}

/* ---- a glTF model ------------------------------------------------------------------------------- */

type Slots = NonNullable<NonNullable<WholeVehicle['model']>['nodes']>
const WORDS: [keyof Slots, RegExp][] = [
  ['steering', /steering|handlebar|yoke/i], ['wheels', /wheel|tyre|tire/i], ['rotors', /rotor/i], ['props', /prop(eller)?(\b|_|\d|$)/i], ['glass', /glass|window|windscreen|windshield/i],
  ['paint', /paint|body.?colou?r|carpaint/i], ['seat', /^seat|driver.?seat/i], ['lamps', /head.?(lamp|light)/i], ['tails', /tail.?(lamp|light)/i],
]
/**
 * Which nodes and materials are what: as the definition says, or by the names people give them. `missing` is what
 * it named and the file has not.
 */
export function findSlots(nodes: string[], materials: string[], said: Slots = {}): { slots: Record<string, string[]>; missing: string[] } {
  const all = new Set([...nodes, ...materials]), slots: Record<string, string[]> = {}, missing: string[] = []
  for (const [k, re] of WORDS) {
    const own = said[k] === undefined ? null : [said[k]!].flat()
    if (own) { missing.push(...own.filter((n) => !all.has(n)).map((n) => `${k}: ${n}`)); slots[k] = own.filter((n) => all.has(n)); continue }
    const from = k === 'glass' || k === 'paint' ? materials : nodes
    slots[k] = from.filter((n) => re.test(n) && !(k === 'wheels' && /steering|well|arch/i.test(n)))
  }
  const steer = said.steered
  if (steer) { missing.push(...steer.filter((n) => !all.has(n)).map((n) => `steered: ${n}`)); slots.steered = steer.filter((n) => all.has(n)) }
  else slots.steered = [...slots.wheels.filter((n) => /front|fore|(^|[^a-z])(f[lr]|[lr]f)([^a-z]|$)/i.test(n)), ...nodes.filter((n) => /(^|[^a-z])(fork|rudder)([^a-z]|$)/i.test(n))]
  return { slots, missing }
}

let loader: GLTFLoader | null = null
const gltf = () => (loader ??= new GLTFLoader().setDRACOLoader(new DRACOLoader().setDecoderPath('/assets/vendor/draco/')))
/** a file that has been looked at (glb.ts), as the renderer has it */
export const parseGlb = (bytes: Uint8Array) => gltf().parseAsync((bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer : bytes.slice().buffer) as ArrayBuffer, '')

/** the file as bytes, never more of it than is allowed */
async function fetchGlb(from: string): Promise<{ bytes: Uint8Array; most: number; item: Awaited<ReturnType<typeof assetsvc.get>> | null }> {
  if (from.startsWith('data:')) {
    const text = from.slice(from.indexOf(',') + 1)
    if (text.length * 0.75 > GLB_LIMITS.inside) throw new Error(`The model inside it is over ${GLB_LIMITS.inside / 1048576} MB: put it in the asset library and name it.`)
    return { bytes: Uint8Array.from(atob(text), (c) => c.charCodeAt(0)), most: GLB_LIMITS.inside, item: null }
  }
  const id = from.slice('asset:'.length)
  const item = await assetsvc.get(id).catch(() => null), kind = item ? meshVariantOf(item) : null
  if (!item || !kind) throw new Error(`The asset library has no model called "${id}".`)
  const r = await fetch(assetsvc.fileUrl(item.id, MESH_FILE[kind]))
  if (!r.ok || !r.body) throw new Error(`The model of "${id}" could not be fetched (${r.status}).`)
  const chunks: Uint8Array[] = [], reader = r.body.getReader()
  let n = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    n += value.length
    if (n > GLB_LIMITS.bytes) { void reader.cancel(); throw new Error(`The model of "${id}" is over ${GLB_LIMITS.bytes / 1048576} MB.`) }
    chunks.push(value)
  }
  const bytes = new Uint8Array(n)
  let at = 0
  for (const c of chunks) { bytes.set(c, at); at += c.length }
  return { bytes, most: GLB_LIMITS.bytes, item }
}

/** the model of a definition, fitted to its size, with everything that moves on a joint of its own */
export async function drawGltf(v: Vehicle): Promise<Drawn> {
  const d = v.def, m = d.model!, { bytes, most, item } = await fetchGlb(m.gltf!)
  const seen = lookAtGlb(bytes, most)
  if (!seen.ok) throw new Error(seen.errors.join(' '))
  const file = await parseGlb(bytes)
  // a rig was made for the file as it is
  if (d.rig) return fitRigged(v.id, file.scene, d, seen, file.parser as unknown as FromFile)
  orientAsset(file.scene, item)
  return fitGltf(v.id, file.scene, d, seen)
}
export function fitGltf(id: string, scene: THREE.Object3D, d: WholeVehicle, names: { nodes: string[]; materials: string[] }): Drawn {
  const m = d.model ?? {}, root = new THREE.Group(), turned = new THREE.Group(), moving = new Moving()
  turned.add(stoodUp(scene, m.up))
  turned.rotation.y = -((m.turn ?? 0) * Math.PI) / 180
  root.add(turned)
  root.updateMatrixWorld(true)
  const box = new THREE.Box3().setFromObject(turned), size = box.getSize(new THREE.Vector3()), mid = box.getCenter(new THREE.Vector3())
  if (!(size.x > 1e-6 && size.y > 1e-6)) throw new Error('There is nothing to see in the model.')
  if (size.z > size.x * 1.15 && d.size.length > d.size.width) say(id, 'The model is longer sideways than forwards. Its nose should point along +x: set model.turn to 90 or -90.')
  const k = m.scale ?? d.size.length / size.x, water = VEHICLES.movements()[d.movement.model]?.medium === 'water'
  turned.scale.setScalar(k)
  // on its wheels; a boat's own zero is the waterline
  turned.position.set(-mid.x * k, water ? 0 : -box.min.y * k, -mid.z * k)
  if (m.scale !== undefined && m.middle) turned.position.set(-m.middle[0], -m.middle[1], -m.middle[2])
  root.updateMatrixWorld(true)

  // the loader takes some letters out of names, and so must we to find them again
  const clean = (n: string) => THREE.PropertyBinding.sanitizeNodeName(n)
  const { slots, missing } = findSlots(names.nodes, names.materials, m.nodes)
  if (missing.length) say(id, `The model has no ${missing.join(', ')}. It drives all the same; what is not found stands still.`)
  if (!slots.wheels.length && VEHICLES.movements()[d.movement.model]?.medium === 'ground' && d.movement.model !== 'legs') say(id, 'No wheels were found in the model, so none turn: name the nodes wheel_FL, wheel_FR and so on, or list them in model.nodes.wheels.')
  const nodes = (list: string[] = []) => {
    const want = new Set(list.map(clean)), out: THREE.Object3D[] = []
    // the uppermost of that name: a wheel's own tyre goes with it
    const walk = (o: THREE.Object3D) => { if (want.has(o.name)) out.push(o); else for (const c of [...o.children]) walk(c) }
    walk(scene)
    return out
  }
  /** a joint at the thing's own middle, square to the vehicle, whatever its node says */
  const mount = (o: THREE.Object3D, does: string) => {
    const b = new THREE.Box3().setFromObject(o), s = b.getSize(new THREE.Vector3())
    if (b.isEmpty()) return
    const outer = new THREE.Group(), inner = new THREE.Group()
    b.getCenter(outer.position)
    root.add(outer)
    outer.add(inner)
    root.updateMatrixWorld(true)
    inner.attach(o)
    moving.add(outer, inner, does, Math.max(0.01, s.y / 2))
  }
  const steered = new Set(nodes(slots.steered)), wheels = nodes(slots.wheels)
  for (const o of wheels) mount(o, steered.has(o) ? 'steer-roll' : 'roll')
  for (const o of steered) if (!wheels.includes(o)) mount(o, 'steer')
  for (const o of nodes(slots.rotors)) mount(o, 'rotor')
  for (const o of nodes(slots.props)) mount(o, 'prop')

  coat(root, d, slots)
  const s = nodes(slots.seat)[0]
  if (s && !d.seats?.length) root.userData.seat = root.worldToLocal(s.getWorldPosition(new THREE.Vector3())).toArray()
  return { root, move: (st, dt) => moving.move(st, dt) }
}
/** a model that lies on its side in its file, on its feet */
function stoodUp(scene: THREE.Object3D, up: 'y' | 'z' | '-z' | 'x' | '-x' | '-y' = 'y'): THREE.Object3D {
  if (up === 'y') return scene
  const g = new THREE.Group()
  g.applyMatrix4(new THREE.Matrix4().fromArray(fitMatrix({ up, turn: 0, scale: 1, middle: [0, 0, 0] })))
  g.add(scene)
  return g
}
/** its paint, its glass and its shadow */
function coat(root: THREE.Object3D, d: WholeVehicle, slots: Record<string, string[]>): void {
  const paint = d.paints?.[0], coloured = new Set(slots.paint), clear = new Set(slots.glass), under = (o: THREE.Object3D | null, set: Set<string>): boolean => !!o && (set.has(o.name) || under(o.parent, set))
  root.traverse((o) => {
    const mesh = o as THREE.Mesh
    if (!mesh.isMesh) return
    mesh.castShadow = mesh.receiveShadow = true
    const mat = mesh.material as THREE.MeshStandardMaterial
    if (Array.isArray(mat) || !mat?.isMeshStandardMaterial) return
    if (paint && (coloured.has(mat.name) || under(mesh, coloured))) { const own = mat.clone(); own.color.set(paint); Object.assign(own, d.finish?.roughness === undefined ? {} : { roughness: d.finish.roughness }, d.finish?.metalness === undefined ? {} : { metalness: d.finish.metalness }); mesh.material = own }
    if ((clear.has(mat.name) || under(mesh, clear)) && !mat.transparent) { const own = mat.clone(); own.transparent = true; own.opacity = 0.35; own.roughness = 0.05; own.depthWrite = false; mesh.material = own }
  })
}

/** how far the springs of a vehicle are pushed in as it stands, m */
const sagOf = (d: WholeVehicle): number => { const k = ((d.movement as { handling?: { overrides?: Record<string, number> } }).handling?.overrides?.suspensionStiffness ?? 90) || 90; return Math.min(0.4, 9.81 / (4 * k)) }
/** a model whose wheels stand on springs (docs/dev/vehicles.md) */
export function fitRigged(id: string, scene: THREE.Object3D, d: WholeVehicle, names: { nodes: string[]; materials: string[] }, file: FromFile): Drawn {
  const m = d.model ?? {}, rig = d.rig as Rig, root = new THREE.Group(), body = new THREE.Group(), turned = new THREE.Group(), light = d.movement.model !== 'car'
  root.add(body)
  body.add(turned)
  turned.add(scene)
  turned.applyMatrix4(new THREE.Matrix4().fromArray(fitMatrix({ up: m.up ?? 'y', turn: m.turn ?? 0, scale: m.scale ?? 1, middle: m.middle ?? [0, 0, 0] })))
  root.updateMatrixWorld(true)
  for (const ref of m.leave_out ?? []) hideNode(scene, file, ref)
  const { slots } = findSlots(names.nodes, names.materials, m.nodes), drawn: RigDrawn = drawRig(body, scene, rig, file, light ? 0.06 : sagOf(d))
  if (drawn.missing.length) say(id, `The model has no ${drawn.missing.slice(0, 5).join(', ')}${drawn.missing.length > 5 ? ' and others' : ''}: the file has changed since its wheels were found. Make it a vehicle again.`)
  coat(root, d, slots)
  // on the car model nobody is drawn inside; on what has a saddle there is, while it is ridden
  const who = light ? null : driver(d)
  if (who) { who.root.visible = false; body.add(who.root) }
  const sway = light ? new Sway(rig) : null, none: number[] = []
  drawn.move(0, { travel: none, ask: 0 })
  return {
    root,
    move: (s, dt) => {
      if (who && s.rider !== undefined) who.root.visible = s.rider
      if (!sway) return drawn.move(s.phase, s.wheels ?? { travel: none, ask: s.steer })
      sway.step(s.phase, dt)
      body.position.y = sway.sinks
      body.rotation.z = sway.dips
      drawn.move(s.phase, { travel: sway.travel, ask: s.steer })
    },
  }
}
/** what is not drawn: the node's own meshes, and not what hangs from it */
export function hideNode(scene: THREE.Object3D, file: FromFile, ref: string): void {
  const at = refsOf((file.json.nodes ?? []).map((n) => n.name)).indexOf(ref), gone: THREE.Object3D[] = []
  if (at < 0) return
  scene.traverse((o) => { if (file.associations.get(o)?.nodes === at) gone.push(o) })
  for (const o of gone) for (const c of [o, ...o.children.filter((x) => file.associations.get(x)?.nodes === undefined)]) if ((c as THREE.Mesh).isMesh) { if (c.children.length) c.layers.set(31); else c.removeFromParent() }
}
/**
 * The springs of what has none in the physics: a motorcycle dives on its fork when it brakes and sits down when it pulls
 * away. Only to be looked at: it follows the speed, and nothing follows it.
 */
class Sway {
  readonly travel: number[]
  sinks = 0
  dips = 0
  private was: number | null = null
  private speed = 0
  private pull = 0
  private readonly ends: { x: number; bump: number; t: number; v: number }[]
  private readonly of: number[]
  constructor(rig: Rig) {
    this.ends = [rig.axles[0], rig.axles[rig.axles.length - 1]].map((a) => ({ x: a.wheels[0].at[0], bump: a.hang === 'fixed' ? 0 : a.bump ?? 0.08, t: 0, v: 0 }))
    this.of = rig.axles.flatMap((a, i) => a.wheels.map(() => (i ? 1 : 0)))
    this.travel = this.of.map(() => 0)
  }
  step(phase: number, dt: number): void {
    if (dt > 0) {
      const v = this.was === null ? 0 : (phase - this.was) / dt, a = Math.max(-12, Math.min(12, (v - this.speed) / dt))
      this.pull += (a - this.pull) * Math.min(1, dt * 6)
      if (this.was !== null) this.speed = v
      this.was = phase
      for (const [i, e] of this.ends.entries()) {
        const want = Math.max(-e.bump * 0.5, Math.min(e.bump * 0.8, (i ? 1 : -1) * this.pull * e.bump * 0.075))
        for (let left = Math.min(dt, 0.1); left > 0; left -= 1 / 120) { const h = Math.min(left, 1 / 120); e.v += ((want - e.t) * 160 - e.v * 16) * h; e.t += e.v * h }
      }
    }
    const [f, b] = this.ends, long = Math.max(0.2, f.x - b.x)
    this.dips = (b.t - f.t) / long
    this.sinks = -(f.t - this.dips * -f.x)
    this.of.forEach((e, i) => { this.travel[i] = this.ends[e].t })
  }
}

/* ---- the whole thing ---------------------------------------------------------------------------- */

/** the body alone. A file comes later: until then, and if it never does, a plain one stands there */
export function drawVehicle(v: Vehicle): Drawn & { ready: Promise<void> } {
  const d = v.def, m = d.model
  if (!m?.gltf) return { ...drawParts(m?.parts?.length ? m.parts : plainParts(d), d), ready: Promise.resolve() }
  const root = new THREE.Group()
  let now = drawParts(plainParts(d), d)
  root.add(now.root)
  const ready = drawGltf(v).then((g) => {
    now.root.removeFromParent()
    now.root.traverse((o) => (o as THREE.Mesh).geometry?.dispose())
    now = g
    root.add(g.root)
  }).catch((e: Error) => say(v.id, `${e.message} A plain body stands in.`))
  return { root, move: (s, dt) => now.move(s, dt), ready }
}

/** the same vehicle in another of its colours: `n` is any whole number, 0 the one it has by itself */
export function inPaint(v: Vehicle, n: number): Vehicle {
  const p = v.def.paints ?? [], k = p.length ? Math.abs(Math.trunc(n)) % p.length : 0
  return k ? { ...v, def: { ...v.def, paints: [p[k], ...p.filter((_, i) => i !== k)] } } : v
}

/** somebody in the first seat, as they sit on it */
function driver(d: WholeVehicle, found?: V3): Person | null {
  const s = d.seats?.[0] ?? (found && { at: found, pose: 'sit' as const })
  if (!s || s.pose === 'hidden') return null
  const p = new Person({ top: 0x2f5d8c, legs: 0x2b3444 }), [x, y, z] = s.at
  p.root.position.set(x, y - Person.HIP + (s.pose === 'stand' ? 0 : 0.09), z)
  p.set(s.pose === 'stand' ? { armL: [0.9, 0.5], armR: [0.9, 0.5], legL: [0.05, 0.1], legR: [-0.05, 0.1] }
    : s.pose === 'astride' ? { lean: 0.3, astride: 0.32, legL: [1.12, 1.6], legR: [1.12, 1.6], armL: [0.95, 0.45], armR: [0.95, 0.45], out: 0.26 }
      : { legL: [1.45, 1.2], legR: [1.45, 1.2], armL: [0.75, 0.7], armR: [0.75, 0.7], lean: -0.05 })
  return p
}

/** what a way of getting about is drawn as, new each time (modes/player.ts) */
export function figureFor(id: string, paint = 0): Figure {
  const v = inPaint(VEHICLES.use(id), paint), name = v.def.model?.figure
  if (name && v.row.figure === name) {
    if (Object.hasOwn(FIGURES, name)) return FIGURES[name]()
    say(id, `There is no figure called "${name}". A plain body stands in.`)
  }
  const drawn = drawVehicle(v), root = new THREE.Group(), who = driver(v.def), place = new THREE.Group()
  root.add(drawn.root, place)
  if (who) place.add(who.root)
  // a file may say itself where the driver sits
  else void drawn.ready.then(() => { const at = drawn.root.children[0]?.userData.seat as V3 | undefined, p = at && driver(v.def, at); if (p) place.add(p.root) })
  return { root, pose: (s, dt) => drawn.move(s, dt), ...seat(place, who ?? undefined) }
}
