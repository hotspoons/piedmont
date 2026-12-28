// The wheels of a loaded model on their joints (game/vehicles/rigdraw.ts): every triangle of a wheel moves with it and
// none of the body does, whether the wheel was a node, a copy, or a piece of one big mesh.
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { type Drawn, fitRigged, looksOf } from '../src/game/vehicles/figure'
import { lookAtGlb } from '../src/game/vehicles/glb'
import { VEHICLES } from '../src/game/vehicles/library'
import { findWheels } from '../src/game/vehicles/rig/findwheels'
import { readGlb } from '../src/game/vehicles/rig/glbtree'
import { rigFrom } from '../src/game/vehicles/rig/rigfrom'
import type { FromFile } from '../src/game/vehicles/rigdraw'
import * as M from './rigmodels'

async function draw(id: string, parts: M.Part[], way?: number[]) {
  const bytes = M.glb(parts, way), found = findWheels(readGlb(bytes).model), r = VEHICLES.define(rigFrom(found, { id, name: 'Drawn', gltf: 'asset:x' }).def, 'program', 'test')
  expect(r.errors).toEqual([])
  const file = await new GLTFLoader().parseAsync(bytes.buffer, ''), d = VEHICLES.use(id).def, drawn = fitRigged(id, file.scene, d, lookAtGlb(bytes), file.parser as unknown as FromFile)
  drawn.root.updateMatrixWorld(true)
  return { drawn, d, found }
}
const joints = (d: Drawn) => { const out: THREE.Object3D[] = []; d.root.traverse((o) => { if (o.name.startsWith('wheel:')) out.push(o) }); return out }
/** the box of the triangles that are drawn, which is not that of all corners */
function boxOf(o: THREE.Object3D): THREE.Box3 {
  const b = new THREE.Box3(), v = new THREE.Vector3()
  o.updateWorldMatrix(true, true)
  o.traverse((c) => { const m = c as THREE.Mesh; if (!m.isMesh) return; const p = m.geometry.getAttribute('position'), i = m.geometry.index!; for (let k = 0; k < i.count; k++) b.expandByPoint(v.fromBufferAttribute(p, i.getX(k)).applyMatrix4(m.matrixWorld)) })
  return b
}
const tris = (o: THREE.Object3D) => { let n = 0; o.traverse((c) => { const m = c as THREE.Mesh; if (m.isMesh) n += (m.geometry.index!.count / 3) * ((m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).count : 1) }); return n }
const WHEEL = M.wheel(0.33, 0.22, 1).i.length / 3, BODY = M.carBody().i.length / 3
const UP = [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1]

const CASES: [string, () => M.Part[], number][] = [['nodes', () => M.namedCar('plain'), WHEEL], ['parts, with a caliper', () => M.partedCar(false), WHEEL + 12 + 28 * 8], ['one mesh of wheels', M.oneMeshWheels, WHEEL], ['one mesh of everything', () => M.mergedCar(), WHEEL + 12], ['copies', M.copiedWheels, WHEEL], ['wheels drawn steered and leaning', M.parkedCar, WHEEL]]
describe('the wheels of a model on their joints', () => {
  for (const [name, parts, count] of CASES) it(name, async () => {
    const { drawn } = await draw('drawn', parts()), all = joints(drawn)
    expect(looksOf('drawn')).toEqual([])
    expect(all).toHaveLength(4)
    for (const j of all) {
      expect(tris(j)).toBe(count)
      const b = boxOf(j), s = b.getSize(new THREE.Vector3())
      // on the ground, upright and as big as it is
      expect(Math.abs(b.min.y)).toBeLessThan(0.02)
      expect(Math.abs(s.x - 0.66)).toBeLessThan(0.03)
      expect(s.z).toBeLessThan(0.28)
      j.traverse((c) => { const m = c as THREE.Mesh; if (m.isMesh) expect(Object.keys(m.geometry.attributes).length).toBeLessThanOrEqual(8) })
    }
    expect(tris(drawn.root)).toBe(count * 4 + BODY)
    // up, to the right, and rolled on
    drawn.move({ phase: 0.4, steer: 0, effort: 0, wheels: { travel: [0.05, 0.05, 0, 0], ask: 0.4 } }, 0.016)
    const [fl, fr, rl] = all.map((j) => boxOf(j))
    expect(fl.min.y).toBeGreaterThan(0.03)
    expect(rl.min.y).toBeLessThan(0.02)
    expect(fr.max.z - fr.min.z).toBeGreaterThan(0.4)
    // the front of a wheel steered to the right points to the right
    expect(new THREE.Vector3(1, 0, 0).applyQuaternion(all[0].quaternion).z).toBeGreaterThan(0.3)
  })
  it('one that is one skin: the lower half of each wheel at least', async () => {
    const { drawn } = await draw('drawn', M.fusedCar())
    for (const j of joints(drawn)) { const b = boxOf(j); expect(tris(j)).toBeGreaterThan(300); expect(Math.abs(b.min.y)).toBeLessThan(0.03) }
  })
  it('one that lies on its side', async () => {
    const m = new THREE.Matrix4().fromArray(UP).multiply(new THREE.Matrix4().fromArray(M.GLTF_WAY)).toArray(), { drawn } = await draw('drawn', M.namedCar('none'), m), b = boxOf(drawn.root), s = b.getSize(new THREE.Vector3())
    expect(s.x).toBeCloseTo(4.48, 1)
    expect(s.y).toBeCloseTo(1.5, 1)
    expect(Math.abs(b.min.y)).toBeLessThan(0.02)
  })
  it('turns the wheel and not the caliper', async () => {
    const { drawn } = await draw('drawn', M.partedCar(true)), j = joints(drawn)[0], spin = j.children.find((c) => c.userData.rolls)!, hold = j.children.find((c) => c !== spin)!
    expect(tris(hold)).toBe(12)
    const at = boxOf(hold).getCenter(new THREE.Vector3())
    drawn.move({ phase: 0.5, steer: 0, effort: 0 }, 0.016)
    expect(spin.rotation.z).toBeCloseTo(-0.5 / 0.33, 2)
    expect(boxOf(hold).getCenter(new THREE.Vector3()).distanceTo(at)).toBeLessThan(1e-6)
  })
  it('a motorcycle dives when it brakes, its wheels on the ground and its bars with the front wheel', async () => {
    const { drawn, d } = await draw('drawn-moto', M.motorcycle(true))
    expect(d.rig!.bars).toEqual(['Handlebar', 'fork'])
    let phase = 0
    for (let i = 0; i < 60; i++) drawn.move({ phase: (phase += 20 / 60), steer: 0, effort: 1 }, 1 / 60)
    for (let i = 0, v = 20; i < 30; i++) drawn.move({ phase: (phase += (v -= 9 / 60) / 60), steer: 0, effort: 0 }, 1 / 60)
    expect(drawn.root.children[0].rotation.z).toBeLessThan(-0.01)
    for (const j of joints(drawn)) expect(Math.abs(boxOf(j).min.y)).toBeLessThan(0.02)
  })
  it('says so when the file is no longer the one it was made for', async () => {
    const bytes = M.glb(M.namedCar('plain')), def = rigFrom(findWheels(readGlb(bytes).model), { id: 'other', name: 'Other', gltf: 'asset:x' }).def
    VEHICLES.define(def, 'program', 'test')
    const now = M.glb(M.namedCar('words')), file = await new GLTFLoader().parseAsync(now.buffer, '')
    fitRigged('other', file.scene, VEHICLES.use('other').def, lookAtGlb(now), file.parser as unknown as FromFile)
    expect(looksOf('other').join()).toContain('Make it a vehicle again')
  })
  it('puts a rider on an ATV only while it is ridden', async () => {
    const { drawn } = await draw('drawn', M.atv()), who = drawn.root.children[0].children.find((c) => !c.visible)!
    expect(who).toBeDefined()
    drawn.move({ phase: 0, steer: 0, effort: 0, rider: true }, 0)
    expect(who.visible).toBe(true)
  })
})
