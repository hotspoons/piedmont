// a car on a bridge, in the real physics: it is held by the parapet, and nothing on an open lane stops it
import { beforeAll, describe, expect, it } from 'vitest'
import { loadRapier } from '@apex/engine/physics/rapier'
import { PhysicsWorld } from '@apex/engine/physics/world'
import { addSurface } from '@apex/engine/physics/terrain'
import { buildBridge } from '../src/world/bridges/bridgemesh'
import { planBridge, type Deck, type Row, type Site } from '../src/world/bridges/bridgeplan'
import { designBridge, type BridgeFacts, type BridgeSay } from '../src/world/bridges/bridgetype'
import { Vehicle } from '@apex/engine/physics/vehicle'
import { defaultVehicle, toDriveProfile, toVehicleSpec } from '../src/game/vehicle/vehicles'
beforeAll(async () => { await loadRapier() })

const H = 12, L = 400
/** a straight bridge along +x, 12 m up, its paving 10 m wide; a car at `v` m/s, `turn` radians off to the right */
function drive(v: number, turn: number, say: BridgeSay = {}) {
  const row = (s: number): Row => ({ s, x: s, z: 0, rx: 0, rz: 1, pl: -5, pr: 5, yl: H, yr: H, l: -5.8, r: 5.8, wl: 0, wr: 0, ol: false, or: false, held: false })
  const facts: BridgeFacts = { on: 'road', highway: 'motorway', length: L, width: 11.6, high: H, need: 0, water: 0, radius: Infinity, tags: {} }, site: Site = { earth: () => 0, free: () => true, below: () => null, roadUnder: () => null }
  const deck: Deck = { s0: 0, s1: L, ends: ['earth', 'earth'], row, design: designBridge(facts, { type: 'beam', ...say }), facts }, solid = buildBridge(deck, planBridge(deck, site), site, { step: 6 }).solid.pos
  const phys = new PhysicsWorld({ hz: 120 }), q = new Float32Array(solid.length)
  for (let i = 0; i < q.length; i += 3) { q[i] = solid[i]; q[i + 1] = -solid[i + 2]; q[i + 2] = solid[i + 1] }
  addSurface(phys, q, Uint32Array.from(q.keys()).slice(0, q.length / 3))
  addSurface(phys, new Float32Array([0, 5, H, 0, -5, H, L, 5, H, L, -5, H]), new Uint32Array([0, 1, 2, 1, 3, 2]))
  const doc = defaultVehicle('hero-car'), p = toDriveProfile(doc), car = new Vehicle(phys, toVehicleSpec(doc, p), p)
  car.place(20, H + car.contactDrop, 0, -turn)
  const go = (s: number, each = () => {}) => { for (let t = 0; t < s; t += 1 / 60) { car.control({ throttle: 0, brake: 0, steer: 0, handbrake: false }); phys.step(1 / 60); each() } }
  go(0.6)
  car.body.setLinvel({ x: v * Math.cos(turn), y: 0, z: v * Math.sin(turn) }, true)
  let out = 0, low = Infinity, slowest = v
  go(Math.min(4, 300 / v), () => { const t = car.body.translation(); out = Math.max(out, Math.abs(t.z)); low = Math.min(low, t.y); slowest = Math.min(slowest, car.body.linvel().x) })
  phys.free()
  return { out, low, slowest }
}

describe('a car on a bridge', () => {
  for (const rail of ['barrier', 'balustrade', 'guard', 'railing']) it(`is held by a ${rail}`, () => {
    for (const [v, turn] of [[20, 0.35], [40, 0.25], [40, -0.25]]) { const r = drive(v, turn, { rail }); expect(r.out).toBeGreaterThan(3.6); expect(r.out).toBeLessThan(5.8); expect(r.low).toBeGreaterThan(H - 0.5) }
  })
  it('meets nothing in its lane, over every pier and joint', () => {
    for (const type of ['beam', 'arch', 'truss']) { const r = drive(45, 0, { type }); expect(r.out).toBeLessThan(0.6); expect(r.slowest).toBeGreaterThan(34) }
  })
  it('goes over the edge where there is nothing', () => { expect(drive(20, 0.35, { rail: 'none' }).low).toBeLessThan(H - 3) })
})
