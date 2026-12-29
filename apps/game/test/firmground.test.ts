// a jump to a place whose ground comes late: held until it is solid, and never left under it
import { beforeAll, describe, expect, it } from 'vitest'
import { loadRapier } from '@apex/engine/physics/rapier'
import { PhysicsWorld } from '@apex/engine/physics/world'
import { Terrain } from '@apex/engine/physics/terrain'
import { Vehicle } from '@apex/engine/physics/vehicle'
import { FirmGround, floorBelow, type GroundHere, type Stander } from '../src/game/world/firmground'
import { RapierCar } from '../src/game/vehicle/rapiercar'
import { defaultVehicle, toDriveProfile, toVehicleSpec } from '../src/game/vehicle/vehicles'

beforeAll(async () => { await loadRapier() })

const DT = 1 / 60, IDLE = { throttle: 0, brake: 0, steer: 0, handbrake: false }

/** a car on known ground that jumps 3 km to where the ground is `ground(seconds since)`; `fine` from `fineAt` seconds on */
function jump(id: string, ground: (t: number) => number | null, fineAt: number, seconds: number, how: { firm: boolean; hold?: boolean }) {
  let t = -1
  const at = (x: number) => (x < 1000 ? 10 : ground(t)), phys = new PhysicsWorld({ hz: 120 }), terrain = new Terrain(phys, at, { minCoverage: 0.15 })
  const doc = defaultVehicle(id), p = toDriveProfile(doc)
  const car = new RapierCar(new Vehicle(phys, toVehicleSpec(doc, p), p), { heightAt: at, edgeDistance: () => -1, treesNear: () => [] } as unknown as ConstructorParameters<typeof RapierCar>[1])
  const w: GroundHere = { low: at, top: at, floor: (x, y, z) => floorBelow(phys, x, y, z), fine: (x) => how.hold === false || x < 1000 || t >= fineAt }
  const firm = new FirmGround()
  let low = Infinity, released = -1, lost = 0
  car.place(0, 0, 0)
  const frame = () => {
    if (how.firm) {
      const say = firm.car(DT, car, w)
      if (say === 'release' && t > 0) released = t
      if (say === 'lost') { lost++; car.place(3000, 0, 0) }
    }
    terrain.update(car.pos.x, car.pos.z)
    phys.step(DT)
    car.tick(DT, IDLE)
    t += DT
  }
  while (t < 0) frame()
  car.place(3000, 0, 0)
  while (t < seconds) { frame(); low = Math.min(low, car.mesh.position.y - (ground(t) ?? 0)) }
  const out = { y: car.mesh.position.y, up: car.up.y, low, released, lost }
  phys.free()
  return out
}

describe('a car that jumps to where nothing is loaded', () => {
  const late = (t: number) => (t < 1.5 ? 38 : 42)
  it('fell for good when the fine ground came in over it', () => { expect(jump('hero-car', late, 1.5, 20, { firm: false }).y).toBeLessThan(-100) })
  it('is held until it has come, and stands on it', () => {
    const r = jump('hero-car', late, 1.5, 6, { firm: true })
    expect(r.y).toBeCloseTo(42, 0); expect(r.up).toBeGreaterThan(0.99); expect(r.lost).toBe(0)
    expect(r.released).toBeGreaterThan(1.5); expect(r.released).toBeLessThan(2.2)
  })
  it('waits for ground that is not there at all, as long as it takes', () => {
    const r = jump('hero-car', (t) => (t < 12 ? null : 42), 12, 14, { firm: true })
    expect(r.y).toBeCloseTo(42, 0); expect(r.released).toBeGreaterThan(12); expect(r.lost).toBe(0)
  })
  it('is let go on what there is when the finest never comes', () => {
    const r = jump('hero-car', () => 42, 99, 10, { firm: true })
    expect(r.y).toBeCloseTo(42, 0); expect(r.released).toBeGreaterThan(7.9); expect(r.released).toBeLessThan(8.3)
  })
  it('is put back when it is under the ground whatever was done', () => {
    const r = jump('hero-car', (t) => (t < 3 ? 38 : 42), 0, 8, { firm: true, hold: false })
    expect(r.lost).toBe(1); expect(r.y).toBeCloseTo(42, 0); expect(r.up).toBeGreaterThan(0.99); expect(r.low).toBeGreaterThan(-25)
  })
})

describe('who counts as lost', () => {
  const flat: GroundHere = { low: () => 20, top: () => 20, floor: () => 20, fine: () => true }
  const run = (foot: number, w: Partial<GroundHere> = {}, who: Partial<Stander> = {}, n = 60) => {
    const f = new FirmGround(), say: string[] = []
    f.step(DT, { x: 0, foot: 20, z: 0, speed: 0, flying: false }, flat)
    for (let i = 0; i < n; i++) say.push(f.step(DT, { x: 0, foot, z: 0, speed: 5, flying: false, ...who }, { ...flat, ...w }))
    return { f, say }
  }
  it('well below the ground, on foot or in the air, and not at once', () => {
    for (const flying of [false, true]) { const { say } = run(16.5, {}, { flying }); expect(say.indexOf('lost')).toBeGreaterThan(20); expect(say.indexOf('lost')).toBeLessThan(30) }
  })
  it('not a swimmer, nor somebody in a cutting', () => { expect(run(18.6).say).not.toContain('lost') })
  it('not in a tunnel or under a bridge, where the lowest ground is the road there', () => { expect(run(5, { low: () => 5 }).say).not.toContain('lost') })
  it('off the edge of the ground, once the fall is a long one', () => { expect(run(-30, { low: () => null }).say).not.toContain('lost'); expect(run(-50, { low: () => null }).say).toContain('lost') })
  it('where the numbers have gone, with the last good place kept', () => { const { f, say } = run(NaN); expect(say[0]).toBe('lost'); expect(f.good).toEqual({ x: 0, y: 20, z: 0 }) })
  it('does not take a hitch for waiting: five-second frames are frames', () => {
    const f = new FirmGround(), w = { ...flat, fine: () => false }, who = { foot: 20, z: 0, speed: 0, flying: false }
    f.step(DT, { x: 0, ...who }, flat)
    for (let i = 0; i < 40; i++) expect(f.step(5, { x: 3000, ...who }, w)).toBe('hold')
    expect([1, 2, 3, 4, 5].map(() => f.step(5, { x: 3000, ...who }, flat))).toContain('release')
  })
  it('is no jump at a jet\'s speed, and one across the map is', () => {
    const f = new FirmGround(), w = { ...flat, floor: () => null }
    f.step(DT, { x: 0, foot: 20, z: 0, speed: 0, flying: true }, w)
    expect(f.step(0.1, { x: 65, foot: 20, z: 0, speed: 600, flying: false }, w)).toBe('go')
    expect(f.step(DT, { x: 900, foot: 20, z: 0, speed: 0, flying: true }, w)).toBe('go')
    expect(f.step(DT, { x: 3000, foot: 20, z: 0, speed: 0, flying: false }, w)).toBe('hold')
  })
})
