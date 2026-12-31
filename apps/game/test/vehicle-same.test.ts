// The built-in vehicles were tables in the source before they were definitions. This holds them to what they were:
// the same numbers, and the same few seconds of driving.
//
// `data/vehicles-before.json` was written from the old tables. When a vehicle is changed ON PURPOSE, write it again:
//   VEHICLES_WRITE=1 npx vitest run test/vehicle-same.test.ts      and read the diff.
import { readFileSync, writeFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { loadRapier, rapier } from '@apex/engine/physics/rapier'
import { Vehicle } from '@apex/engine/physics/vehicle'
import { PhysicsWorld } from '@apex/engine/physics/world'
import { MODE_IDS, modeRow, type ModeId, type ModeRow } from '../src/game/modes/registry'
import { STILL, modeState, stepMode, type Around, type Intent } from '../src/game/modes/motion'
import { VEHICLE_TEMPLATES, toDriveProfile, toVehicleSpec, type VehicleDoc } from '../src/game/vehicle/vehicles'
import { vehiclePresets, type VehiclePreset } from '../src/game/vehicle/vehiclepresets'

/** three had to give up a name another vehicle has; the ways of getting about are the first two dozen */
const NOW: Record<string, string> = { motorcycle: 'road-bike', van: 'panel-van', bus: 'city-bus' }
const VEHICLE_PRESETS = vehiclePresets().map((p) => { const was = Object.keys(NOW).find((k) => NOW[k] === p.id); return { ...p, id: was ?? p.id, name: was === 'motorcycle' ? 'Motorcycle' : p.name } })

const FILE = new URL('./data/vehicles-before.json', import.meta.url)
interface Before { rows: Record<string, ModeRow>; runs: Record<string, number[][]>; templates: Record<string, VehicleDoc>; presets: VehiclePreset[]; cars: Record<string, number[][]> }

const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v))

/** a rolling field with a wall across it, or a bay with a swell */
const world = (wet: boolean): Around => ({
  support: (x, z) => (wet ? -4 : Math.sin(x * 0.05) * 1.5 + Math.sin(z * 0.08)),
  sweep: (at, d, body) => {
    const x = 160 - body.radius
    return !wet && d.x > 0 && at.x <= x && at.x + d.x > x ? { t: (x - at.x) / d.x, nx: -1, ny: 0, nz: 0 } : null
  },
  soft: (x) => (Math.abs(x) % 40 < 10 ? 1 : 0),
  water: () => (wet ? { y: 0, depth: 4 } : null),
  wave: (x, z) => Math.sin(x * 0.3) * 0.2 + Math.cos(z * 0.2) * 0.1,
})
/** a bit of everything on the stick, the same for all */
const hands = (t: number): Intent => ({
  ...STILL, fwd: t < 4 ? 1 : t < 5 ? -1 : 0.5, side: t > 1 && t < 2.5 ? 0.7 : t > 5.5 ? -1 : 0, strafe: t > 3 && t < 3.5 ? 1 : 0, turn: t > 6 ? 0.5 : 0,
  lift: t < 1.5 ? 1 : 0, nose: t > 2 && t < 3 ? -0.5 : 0, boost: t > 2, jump: t > 3 && t < 3.05, stunt: t > 6.5,
})
function run(row: ModeRow): number[][] {
  const boat = row.motion?.model === 'boat', air = row.motion?.model === 'air', w = world(boat)
  const s = modeState({ x: 0, y: air ? 60 : boat ? 0 : 1, z: 0 }, 1.2), out: number[][] = []
  if (air) { s.vel.x = 30; s.speed = 30 }
  for (let i = 1; i <= 480; i++) {
    stepMode(row, s, hands(i / 60), 1 / 60, w)
    if (i % 48 === 0) out.push([s.at.x, s.at.y, s.at.z, s.yaw, s.pitch, s.roll, s.speed, s.effort, s.phase])
  }
  return out
}
function drive(doc: VehicleDoc): number[][] {
  const R = rapier(), phys = new PhysicsWorld({ hz: 120 })
  phys.world.createCollider(R.ColliderDesc.cuboid(4000, 1, 4000).setTranslation(0, -1, 0))
  const p = toDriveProfile(doc), car = new Vehicle(phys, toVehicleSpec(doc, p), p), out: number[][] = []
  car.place(0, car.contactDrop, 0, 0)
  for (let i = 1; i <= 300; i++) {
    const t = i / 60
    car.control({ throttle: t < 3.5 ? 1 : 0, brake: t > 4 ? 1 : 0, steer: t > 2 && t < 3 ? 0.5 : 0, handbrake: false })
    phys.step(1 / 60)
    if (i % 30 === 0) { const a = car.body.translation(), q = car.body.rotation(), v = car.body.linvel(); out.push([a.x, a.y, a.z, q.x, q.y, q.z, q.w, v.x, v.y, v.z]) }
  }
  phys.free()
  return out
}

const now = (): Before => plain({
  rows: Object.fromEntries(MODE_IDS.map((id) => [id, modeRow(id as ModeId)])),
  runs: Object.fromEntries(MODE_IDS.filter((id) => modeRow(id as ModeId).motion).map((id) => [id, run(modeRow(id as ModeId))])),
  templates: VEHICLE_TEMPLATES, presets: VEHICLE_PRESETS,
  cars: Object.fromEntries([...Object.entries(VEHICLE_TEMPLATES).map(([k, d]) => [`template:${k}`, drive(d)]), ...VEHICLE_PRESETS.map((x) => [x.id, drive(x.doc)])]),
})

describe('the vehicles of before', () => {
  let is: Before, was: Before
  beforeAll(async () => {
    await loadRapier()
    is = now()
    if (process.env.VEHICLES_WRITE) writeFileSync(FILE, `${JSON.stringify(is)}\n`)
    was = JSON.parse(readFileSync(FILE, 'utf8'))
  })
  it('are all there, in the order Tab goes through them', () => {
    expect(Object.keys(is.rows)).toEqual(Object.keys(was.rows))
    expect(Object.keys(was.rows)).toHaveLength(24)
  })
  it('have the numbers they had', () => {
    for (const [id, r] of Object.entries(was.rows)) {
      const now = numbers(is.rows[id]) as Record<string, unknown>
      // since then the drone can be left on the ground and flown again
      if (id === 'omnicopter') delete now.board
      expect(now, id).toEqual(numbers(r))
    }
    expect(is.templates).toEqual(was.templates)
    expect(is.presets).toEqual(was.presets)
  })
  it('move as they moved', () => {
    // (sine and power differ in their last digit from one processor to another)
    for (const [id, r] of Object.entries(was.runs)) is.runs[id].forEach((row, i) => row.forEach((v, k) => expect(Math.abs(v - r[i][k]), `${id} ${i} ${k}: ${v} and ${r[i][k]}`).toBeLessThan(1e-9 * Math.max(1, Math.abs(r[i][k])))))
  })
  it('and so do the cars, in the physics', () => {
    expect(Object.keys(was.cars)).toHaveLength(20)
    for (const [id, r] of Object.entries(was.cars)) expect(is.cars[id], id).toEqual(r)
  })
})

/** a row without what a definition adds to it, and without the craft's own name and note, which nothing reads */
function numbers(r: ModeRow): unknown {
  const { medium: _m, icon: _i, hud: _h, fits: _f, animal: _a, ...rest } = plain(r) as ModeRow & { animal?: unknown; medium?: unknown; icon?: unknown; hud?: unknown; fits?: unknown }
  if (rest.motion?.model === 'air') { const c = rest.motion.craft as { name?: string; note?: string }; delete c.name; delete c.note }
  return rest
}
