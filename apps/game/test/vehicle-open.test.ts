// A stranger's vehicle, everywhere the game's own go: how it is drawn, what its hooks may do, what a program brings.
import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { afterEach, describe, expect, it } from 'vitest'
import { STILL, modeState, stepMode } from '../src/game/modes/motion'
import { mooredKinds } from '../src/game/modes/moorings'
import { modeIds, modeRow } from '../src/game/modes/registry'
import { programVehicles, type VehiclesApi } from '../src/game/vehicles/api'
import { carBody } from '../src/game/vehicles/cars'
import type { VehicleDef } from '../src/game/vehicles/def'
import { drawVehicle, figureFor, findSlots, fitGltf, inPaint, looksOf } from '../src/game/vehicles/figure'
import { lookAtGlb } from '../src/game/vehicles/glb'
import { Ridden, setHooks, dropHooks } from '../src/game/vehicles/hooks'
import { VEHICLES } from '../src/game/vehicles/library'
import { modeIcon } from '../src/ui/gamepics'

const define = (d: object) => VEHICLES.define({ vehicle: 1, name: 'Test', ...d } as VehicleDef, 'program', 'test')
const size = (o: THREE.Object3D) => { o.updateMatrixWorld(true); const b = new THREE.Box3(); for (const c of o.children) if (c.visible) b.expandByObject(c); return b.getSize(new THREE.Vector3()) }
afterEach(() => { VEHICLES.remove('program'); dropHooks('test') })

/** a .glb of boxes: each named node is a cube of `s` at `at` */
function glb(nodes: { name: string; at: [number, number, number]; s: [number, number, number] }[], more: { images?: object[]; materials?: object[] } = {}): Uint8Array {
  const v: number[] = []
  for (const x of [-0.5, 0.5]) for (const y of [-0.5, 0.5]) for (const z of [-0.5, 0.5]) v.push(x, y, z)
  const idx = [0, 1, 3, 0, 3, 2, 4, 6, 7, 4, 7, 5, 0, 4, 5, 0, 5, 1, 2, 3, 7, 2, 7, 6, 0, 2, 6, 0, 6, 4, 1, 5, 7, 1, 7, 3]
  const bin = new Uint8Array(96 + 72)
  new Float32Array(bin.buffer, 0, 24).set(v)
  new Uint16Array(bin.buffer, 96, 36).set(idx)
  const table = JSON.stringify({
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: nodes.map((_, i) => i) }], nodes: nodes.map((n) => ({ name: n.name, mesh: 0, translation: n.at, scale: n.s })),
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }], materials: [{ name: 'paint' }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 8, type: 'VEC3', min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] }, { bufferView: 1, componentType: 5123, count: 36, type: 'SCALAR' }],
    bufferViews: [{ buffer: 0, byteLength: 96 }, { buffer: 0, byteOffset: 96, byteLength: 72 }], buffers: [{ byteLength: bin.length }], ...more,
  })
  const text = new TextEncoder().encode(table.padEnd(Math.ceil(table.length / 4) * 4)), out = new Uint8Array(12 + 8 + text.length + 8 + bin.length), d = new DataView(out.buffer)
  d.setUint32(0, 0x46546c67, true); d.setUint32(4, 2, true); d.setUint32(8, out.length, true)
  d.setUint32(12, text.length, true); d.setUint32(16, 0x4e4f534a, true); out.set(text, 20)
  d.setUint32(20 + text.length, bin.length, true); d.setUint32(24 + text.length, 0x004e4942, true); out.set(bin, 28 + text.length)
  return out
}
const CART = [{ name: 'hull', at: [0, 0.6, 0], s: [2, 0.6, 1] }, { name: 'wheel_FL', at: [0.7, 0.2, -0.5], s: [0.4, 0.4, 0.1] }, { name: 'wheel_FR', at: [0.7, 0.2, 0.5], s: [0.4, 0.4, 0.1] }, { name: 'wheel_RL', at: [-0.7, 0.2, -0.5], s: [0.4, 0.4, 0.1] }] as Parameters<typeof glb>[0]

describe('how it is drawn', () => {
  it('every vehicle there is has a body, near the size it says', () => {
    for (const v of VEHICLES.list()) {
      const o = v.doc ? carBody(v).object : figureFor(v.id).root
      // the shade under a car reaches out from it
      for (const c of o?.children ?? []) if (/shade$/.test(c.name)) c.visible = false
      if (!o) { expect(v.def.model?.loft).toBe('hero'); continue }
      const s = size(o), l = v.def.size.length
      expect(s.length(), v.id).toBeGreaterThan(0.3)
      if (v.doc) { expect(s.x, `${v.id} length`).toBeGreaterThan(l * 0.85); expect(s.x, `${v.id} length`).toBeLessThan(l * 1.2) }
    }
  })
  it('in any of its colours, and always the same one for the same number', () => {
    const taken = [0, 1, 2, 3, -1].map((n) => inPaint(VEHICLES.use('kei'), n).def.paints![0])
    expect(taken).toEqual(['#8fc7c0', '#f0ede2', '#d98ba0', '#8fc7c0', '#f0ede2'])
    expect(VEHICLES.use('kei').def.paints![0]).toBe('#8fc7c0')
    expect(inPaint(VEHICLES.use('taxi'), 5).def.paints).toEqual(['#e9b61e'])
    expect(carBody(VEHICLES.use('kei'), 1).object!.userData).toMatchObject({ vehicle: 'kei', paint: 1 })
  })
  it('one that says nothing of its looks still gets a body on whatever it moves', () => {
    for (const model of Object.keys(VEHICLES.movements()).filter((m) => m !== 'legs')) {
      define({ id: 'plain', movement: { model }, size: { length: 3, width: 1.4, height: 1.5 } })
      expect(size(drawVehicle(VEHICLES.use('plain')).root).x, model).toBeGreaterThan(1.5)
    }
  })
  it('a glTF model is fitted to the length, stood on its wheels, painted, and its wheels roll and steer', async () => {
    const bytes = glb(CART), seen = lookAtGlb(bytes)
    expect(seen).toMatchObject({ ok: true, errors: [], triangles: 48 })
    define({ id: 'cart', movement: { model: 'wheels' }, size: { length: 4, width: 2, height: 2 }, paints: ['#112233'] })
    const g = await new GLTFLoader().parseAsync(bytes.buffer as ArrayBuffer, ''), drawn = fitGltf('cart', g.scene, VEHICLES.use('cart').def, seen)
    drawn.root.updateMatrixWorld(true)
    const b = new THREE.Box3().setFromObject(drawn.root)
    expect(b.max.x - b.min.x).toBeCloseTo(4, 3)
    expect(b.min.y).toBeCloseTo(0, 3)
    const of = (n: string) => { const o = drawn.root.getObjectByName(n)!; o.updateWorldMatrix(true, false); return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().extractRotation(o.matrixWorld)) }
    const front = of('wheel_FL'), back = of('wheel_RL'), hull = of('hull')
    drawn.move({ phase: 0, steer: 0.4, effort: 0 }, 0.1)
    expect(of('wheel_FL').angleTo(front)).toBeCloseTo(0.4, 3)
    expect(of('wheel_RL').angleTo(back)).toBeCloseTo(0, 3)
    drawn.move({ phase: 0.2, steer: 0, effort: 0 }, 0.1)
    expect(of('wheel_RL').angleTo(back)).toBeGreaterThan(0.2)
    expect(of('hull').angleTo(hull)).toBeCloseTo(0, 5)
    const mat = (drawn.root.getObjectByName('hull') as THREE.Mesh).material as THREE.MeshStandardMaterial
    expect(mat.color.getHexString()).toBe('112233')
  })
  it('what is missing from a model is said, and stands still', () => {
    expect(findSlots(['hull', 'wheel_FL'], [], { wheels: ['wheel_FL', 'wheel_FR'] })).toMatchObject({ slots: { wheels: ['wheel_FL'] }, missing: ['wheels: wheel_FR'] })
    expect(looksOf('nobody')).toEqual([])
  })
  it('a file that fetches from elsewhere, is cut short or is no model is refused', () => {
    expect(lookAtGlb(glb(CART, { images: [{ uri: 'https://example.com/a.png' }] })).errors[0]).toMatch(/from elsewhere/)
    expect(lookAtGlb(glb(CART).slice(0, 60)).errors[0]).toMatch(/cut short/)
    expect(lookAtGlb(new TextEncoder().encode('this is not a model at all')).errors[0]).toMatch(/not a \.glb/)
    expect(lookAtGlb(glb(CART), 100).errors[0]).toMatch(/the most is/)
  })
})

describe('where it turns up', () => {
  it('in the lists, at the shores and with a picture, by what its definition says', () => {
    define({ id: 'raft', extends: 'rowboat', icon: 'm-sail', places: { moored: 4 } })
    expect(modeIds()).toContain('raft')
    expect(modeIcon('raft', modeRow('raft'))).toBe('m-sail')
    const kinds = mooredKinds(() => true)
    expect(kinds.filter((k) => k === 'raft')).toHaveLength(4)
    expect(mooredKinds((id) => id !== 'raft')).toEqual(['motorboat', 'motorboat', 'motorboat', 'rowboat', 'rowboat', 'kayak', 'jetski'])
  })
})

describe('its hooks', () => {
  const ride = (id: string) => new Ridden(id, modeState({ x: 0, y: 0, z: 0 }, 0), STILL, null)
  it('see it, change the keys, push it, and have a dashboard', () => {
    const seen: string[] = []
    setHooks('atv', { spawn: () => { seen.push('spawn') }, before: (v) => { v.keys.fwd = 1 }, after: (v) => { v.push(0, 3, 0) }, leave: () => { seen.push('leave') }, gauges: () => [{ label: 'Fuel', value: 7 }] }, 'test')
    const r = ride('atv'), s = modeState({ x: 0, y: 0, z: 0 }, 0)
    expect(r.before(s, { ...STILL }, 0.1).fwd).toBe(1)
    r.after(0.1)
    expect(s.vel.y).toBe(3)
    expect(r.gauges()).toEqual([{ label: 'Fuel', value: '7' }])
    r.leave()
    expect(seen).toEqual(['spawn', 'leave'])
    expect(STILL.fwd).toBe(0)
  })
  it('one that throws is taken off, and one that divides by nothing does not lose the vehicle', () => {
    let calls = 0
    setHooks('atv', { before: () => { calls++; throw new Error('no') }, after: (v) => { if (v.time > 0.15) v.state.at.x = NaN } }, 'test')
    const r = ride('atv'), s = modeState({ x: 5, y: 0, z: 0 }, 0)
    for (let i = 0; i < 3; i++) { r.before(s, { ...STILL }, 0.1); r.after(0.1) }
    expect(calls).toBe(1)
    expect(s.at.x).toBe(5)
  })
})

describe('what a program brings', () => {
  const program = () => { const cleanups: (() => void)[] = [], notes: string[] = []; const api: VehiclesApi = programVehicles(() => ({ set: () => true }) as never, cleanups, (fn) => { fn() }, (l) => notes.push(l)); return { api, notes, end: () => cleanups.forEach((f) => f()) } }
  it('is there until it ends, a movement model of its own too', () => {
    const p = program()
    expect(p.api.movement('rail', { medium: 'ground', fields: { pace: { type: 'number', default: 3 } } }, (v, spec, dt) => { v.state.at.x += (spec.pace as number) * dt })).toBeNull()
    expect(p.api.define({ vehicle: 1, id: 'tram', name: 'Tram', movement: { model: 'rail', pace: 4 } } as VehicleDef)).toMatchObject({ ok: true })
    const s = modeState({ x: 0, y: 0, z: 0 }, 0)
    for (let i = 0; i < 10; i++) stepMode(modeRow('tram'), s, STILL, 0.1, { height: () => 0 } as never, false)
    expect(s.at.x).toBeCloseTo(4)
    p.end()
    expect(VEHICLES.has('tram')).toBe(false)
    expect(VEHICLES.movements().rail).toBeUndefined()
  })
  it('a wrong one is told to whoever wrote it, and a striped cart stands in', () => {
    const p = program(), r = p.api.define({ vehicle: 1, id: 'odd', name: 'Odd', extends: 'atv', movement: { top: 'fast' } } as never)
    expect(r.ok).toBe(false)
    expect(p.notes[0]).toMatch(/movement\.top/)
    expect(p.api.get('odd')!.movement.model).toBe('wheels')
    p.end()
  })
})

describe('a vehicle by somebody who had only the guide', () => {
  // data/fan-cart.vehicle.json as it was written, at the first attempt and with nothing but docs/guide/vehicles.md
  it('is right, has a body, and drives', () => {
    const r = VEHICLES.defineAll(readFileSync(new URL('./data/fan-cart.vehicle.json', import.meta.url), 'utf8'), 'world', 'test')
    expect(r).toEqual([{ ok: true, id: 'fan-cart', errors: [], warnings: [] }])
    const v = VEHICLES.use('fan-cart')
    expect(size(drawVehicle(v).root).x).toBeCloseTo(v.def.size.length, 1)
    const s = modeState({ x: 0, y: 0, z: 0 }, 0), world = { support: () => 0, sweep: () => null, soft: () => 0, water: () => null }
    for (let i = 0; i < 600; i++) stepMode(v.row, s, { ...STILL, fwd: 1, boost: true }, 1 / 60, world, false)
    expect(s.speed).toBeGreaterThan(18)
    expect(s.at.z).toBeLessThan(-100)
    VEHICLES.remove('world')
  })
})
