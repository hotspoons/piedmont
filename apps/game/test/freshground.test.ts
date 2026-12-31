import { beforeAll, describe, expect, it } from 'vitest'
import { PhysicsWorld } from '@apex/engine/physics/world'
import { Terrain } from '@apex/engine/physics/terrain'
import { loadRapier } from '@apex/engine/physics/rapier'
import { FreshGround } from '../src/game/world/freshground'

const settle = (t: Terrain) => { // (an update that lays nothing may only have run out of time, on a slow machine)
  for (let i = 0, idle = 0; i < 3000 && idle < 20; i++) { t.update(0, 0, 1, 2); idle = t.stats.built ? 0 : idle + 1 } }
/** 72 spots within 80 m, round and round, as physics.ts asks */
const spot = (n: number) => { const r = 12 + 68 * Math.sqrt((n % 72) / 72), a = (n % 72) * 2.39996; return [Math.cos(a) * r, Math.sin(a) * r] as const }

describe('ground that has changed', () => {
  beforeAll(async () => { await loadRapier() })
  it('costs nothing while it has not', () => {
    let asked = 0
    const t = new Terrain(new PhysicsWorld(), () => (asked++, 1), { radius: 180, cells: 16 }), f = new FreshGround(t)
    settle(t)
    const tiles = t.stats.tiles
    asked = 0
    for (let n = 0; n < 144; n++) { f.look(...spot(n)); t.update(0, 0, 1, 2) }
    expect([t.stats.tiles, f.stats.relaid]).toEqual([tiles, 0])
    // 25 samples for the spot and 25 for the wheels: no tile was laid again
    expect(asked).toBeLessThanOrEqual(144 * 50)
  })
  it('is laid again, away from the wheels', () => {
    let road = false
    const t = new Terrain(new PhysicsWorld(), (x, z) => (road && x > 40 && x < 60 && z > 10 && z < 30 ? 3 : 1), { radius: 180, cells: 16 }), f = new FreshGround(t)
    settle(t)
    road = true
    for (let n = 0; n < 400; n++) f.look(50, 20)
    expect(f.stats.relaid).toBe(1)
  })
})
