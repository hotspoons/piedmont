// The lights of a car park: square steel poles on concrete drums, a shoebox head to either side.
//
// They stand where a site plan puts them, on the planted islands first. Where a lot has no island near
// enough they stand between the noses of two rows, the one spot in a double row no car can use.
import * as THREE from 'three'
import { steadyLamp } from '../visuals/steadylamp'
import type { Lamp } from '../visuals/lightgrid'
import type { Layout } from './parkinglayout'
import { box, cyl, glassMaterial, join, solidMaterial } from './roadside'

/** how far a pole lights its own ground, and the least distance between two, metres */
const REACH = 24, APART = 26
export const LOT_LAMP_H = 8.4

export interface LotLamp { x: number; z: number; /** unit, the way one head reaches */ dx: number; dz: number; /** the island it stands on, or -1 */ island: number }

/** Where one lot's poles go. `clear` says whether a pole may stand at a point. */
export function planLotLamps(plan: Layout, stall: { w: number; d: number }, clear: (x: number, z: number) => boolean): LotLamp[] {
  const out: LotLamp[] = []
  if (plan.bays.length < 10) return out
  const near = (x: number, z: number, r: number) => out.some((l) => Math.hypot(l.x - x, l.z - z) < r)
  // the heads reach across the rows, over the aisles
  const dx = -plan.uz, dz = plan.ux
  plan.islands.forEach((s, island) => { if (!near(s.x, s.z, APART) && clear(s.x, s.z)) out.push({ x: s.x, z: s.z, dx, dz, island }) })
  // every bay should have a pole within reach; one that has none gets it at the corner of its nose
  for (const b of plan.bays) {
    if (near(b.x, b.z, REACH)) continue
    const x = b.x + b.dx * (stall.d / 2) + plan.ux * (stall.w / 2), z = b.z + b.dz * (stall.d / 2) + plan.uz * (stall.w / 2)
    if (!near(x, z, APART * 0.8) && clear(x, z)) out.push({ x, z, dx, dz, island: -1 })
  }
  return out
}

const CONCRETE = [0.42, 0.41, 0.38], BRONZE = [0.035, 0.03, 0.026], LED = [1, 0.93, 0.82]
let solid: THREE.BufferGeometry | null = null, glass: THREE.BufferGeometry | null = null
function shapes(): [THREE.BufferGeometry, THREE.BufferGeometry] {
  const H = LOT_LAMP_H
  solid ??= join([
    cyl(0.29, 0.29, -0.3, 0.76, CONCRETE, 14), box(0.3, 0.03, 0.3, 0, 0.775, 0, BRONZE), box(0.13, H - 0.76, 0.13, 0, (H + 0.76) / 2, 0, BRONZE),
    ...[-1, 1].flatMap((s) => [box(0.3, 0.06, 0.06, s * 0.2, H - 0.08, 0, BRONZE), box(0.66, 0.17, 0.4, s * 0.67, H - 0.06, 0, BRONZE)]),
  ])
  glass ??= steadyLamp(join([-1, 1].map((s) => box(0.54, 0.025, 0.3, s * 0.67, H - 0.152, 0, LED))))
  return [solid, glass]
}

/** The poles of one cell's lots, and their light. */
export function buildLotLamps(at: (LotLamp & { y: number })[]): { meshes: THREE.InstancedMesh[]; lamps: Lamp[] } {
  if (!at.length) return { meshes: [], lamps: [] }
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1), v = new THREE.Vector3()
  const [s, g] = shapes()
  const meshes = ([[s, solidMaterial(), 'furniture:lamp:lot'], [g, glassMaterial(), 'furniture:lamp:lot:lens']] as const).map(([geo, mat, name]) => {
    const im = new THREE.InstancedMesh(geo, mat, at.length)
    at.forEach((p, i) => im.setMatrixAt(i, m4.compose(v.set(p.x, p.y, p.z), q.setFromAxisAngle(up, Math.atan2(-p.dz, p.dx)), one)))
    im.computeBoundingSphere()
    im.name = name
    im.castShadow = im.receiveShadow = name === 'furniture:lamp:lot'
    return im
  })
  // the two heads are a metre and a half apart and light one pool: one lamp in the grid
  const lamps = at.map((p): Lamp => ({ x: p.x, y: p.y + LOT_LAMP_H - 0.2, z: p.z, r: 170, g: 156, b: 132, range: 32, dx: 0, dy: -1, dz: 0, cosInner: 0.45, cosOuter: 0.1 }))
  return { meshes, lamps }
}
