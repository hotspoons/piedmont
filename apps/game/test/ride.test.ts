// What one hears of what one is in, of what goes by and of what breaks.
import { describe, expect, it } from 'vitest'
import { HEARD, PassingSounds, type Passer, type PassingCars } from '../src/game/audio/passing'
import { doorsOf, hornOf, mixRide, RIDE_LOOPS, RideEvents, rideFacts, rideKind, rideMix, RideSounds, VOICES, type RideFacts } from '../src/game/audio/ride'
import type { Sfx } from '../src/game/audio/sfx'
import { SOUND_SLOTS } from '../src/game/audio/soundbank'
import { breakRate, breakSlot, RocketSounds } from '../src/game/audio/things'
import { modeIds, modeRow } from '../src/game/modes/registry'
import { resolveVehicle } from '../src/game/vehicles/check.mjs'
import { docOf } from '../src/game/vehicles/compile'

const heard = (o: Partial<RideFacts>) => {
  const m = mixRide({ ...rideFacts(), kind: 'car', ...o }, rideMix())
  return Object.fromEntries(RIDE_LOOPS.map((s, i) => [s, m.gain[i]])) as Record<(typeof RIDE_LOOPS)[number], number>
}
/** a player that writes down what it is asked for */
const pen = () => {
  const said: string[] = [], loops: { slot: string; level: number; at: unknown }[] = []
  const sfx = { play: (s: string) => { said.push(s); return true }, loop: (slot: string) => { const l = { slot, level: 0, at: null as unknown }; loops.push(l); return { set: (v: number, at?: unknown) => { l.level = v; l.at = at }, stop: () => { l.level = 0 } } } } as unknown as Sfx
  return { said, loops, sfx }
}

describe('what one is in', () => {
  it('has a voice for everything there is to be in, by how it goes', () => {
    const kinds = Object.fromEntries(modeIds().map((id) => [id, rideKind(modeRow(id).motion, modeRow(id).mass)]))
    expect(kinds).toMatchObject({ drive: 'car', bicycle: 'pedal', tricycle: 'pedal', scooter: 'board', skateboard: 'board', skates: 'board', motorcycle: 'car', atv: 'car', helicopter: 'rotor', omnicopter: 'drone', ufo: 'saucer', plane: 'wing', jet: 'wing', bird: 'flap', winged: 'flap', ornithopter: 'flap', motorboat: 'boat', jetski: 'boat', kayak: 'paddle', rowboat: 'paddle', horse: 'body', 'walk-third': 'body' })
    for (const s of [...RIDE_LOOPS, ...Object.values(VOICES)]) expect(SOUND_SLOTS).toContain(s)
  })
  it('hears the road by speed, by what it is made of and by how wet it is', () => {
    expect(heard({ speed: 0 })['road.asphalt.loop']).toBe(0)
    expect(heard({ speed: 30 })['road.asphalt.loop']).toBeGreaterThan(heard({ speed: 10 })['road.asphalt.loop'] * 2)
    const wet = heard({ speed: 25, wet: 1 })
    expect(wet['road.wet.loop']).toBeGreaterThan(wet['road.asphalt.loop'] * 3)
    const gravel = heard({ speed: 8, ground: 'gravel' })
    expect(gravel['road.gravel.loop']).toBeGreaterThan(0.3); expect(gravel['road.asphalt.loop']).toBe(0)
    expect(heard({ speed: 30, down: 0 })['road.asphalt.loop']).toBe(0)
  })
  it('hears the air only when it goes fast', () => {
    expect(heard({ air: 10 })['wind.car.loop']).toBe(0)
    expect(heard({ air: 50 })['wind.car.loop']).toBeGreaterThan(0.6)
    expect(heard({ kind: 'body', down: 0, climb: -30 })['air.rush.loop']).toBeGreaterThan(0.7)
    expect(heard({ kind: 'body', down: 0, climb: -3 })['air.rush.loop']).toBe(0)
  })
  it('ticks the freewheel of a bicycle that is not pedalled', () => {
    expect(heard({ kind: 'pedal', speed: 6, effort: 0 })['bike.coast.loop']).toBeGreaterThan(0.4)
    expect(heard({ kind: 'pedal', speed: 6, effort: 0.6 })['bike.coast.loop']).toBe(0)
  })
  it('keeps every gain between 0 and 1 and every rate above 0, whatever it is told', () => {
    for (const kind of ['car', 'pedal', 'board', 'rotor', 'drone', 'saucer', 'wing', 'flap', 'boat', 'paddle', 'body'] as const) for (const speed of [-8, 0, 12, 90, 400]) for (const wet of [0, 1]) for (const down of [0, 1]) for (const ground of ['asphalt', 'gravel', 'grass', 'dirt'] as const) {
      const m = mixRide({ ...rideFacts(), kind, speed, air: Math.abs(speed), wet, down, ground, tonnes: 12, effort: 1, scrape: 1, climb: -60 }, rideMix())
      for (const v of m.gain) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1.0001) }
      for (const v of m.rate) expect(v).toBeGreaterThan(0.3)
    }
  })
})

describe('what happens once', () => {
  const run = (steps: Partial<RideFacts>[], base: Partial<RideFacts> = {}) => {
    const e = new RideEvents(), f = { ...rideFacts(), kind: 'car' as const, ...base }, out: string[] = []
    for (const s of steps) { Object.assign(f, s); const x = e.tick(1 / 60, f, () => 0); if (x) out.push(x.slot) }
    return out
  }
  it('says nothing on a level road, nor of where it was put down', () => {
    expect(run(Array.from({ length: 200 }, () => ({ speed: 20, climb: 0 })))).toEqual([])
    expect(run([{ speed: 20, climb: 80 }, { climb: 0 }])).toEqual([])
  })
  it('knows a joint in the road from a kerb, and does not drum', () => {
    expect(run([{ speed: 15, climb: 0 }, { climb: 0.7 }])).toEqual(['bump.light'])
    expect(run([{ speed: 15, climb: 0 }, { climb: 2.4 }])).toEqual(['bump.heavy'])
    expect(run(Array.from({ length: 60 }, (_, i) => ({ speed: 15, climb: i % 2 }))).length).toBeLessThan(9)
  })
  it('lands', () => { expect(run([{ speed: 20 }, ...Array.from({ length: 40 }, () => ({ down: 0 })), { down: 1 }])).toEqual(['car.land']) })
  it('lets the air out of a truck’s brakes, and beeps as it backs', () => {
    expect(run([{ speed: 10, brake: 1 }, { speed: 1 }, { speed: 0, brake: 0 }], { tonnes: 8 })).toContain('brake.air')
    expect(run(Array.from({ length: 150 }, () => ({ speed: -1 })), { tonnes: 8 })).toEqual(['reverse.beep', 'reverse.beep', 'reverse.beep'])
    expect(run(Array.from({ length: 150 }, () => ({ speed: -1 })))).toEqual([])
  })
  it('beats a wing once a cycle, while it works', () => {
    const cycle = Array.from({ length: 120 }, (_, i) => ({ phase: (i / 40) % 1 }))
    expect(run(cycle, { kind: 'flap', effort: 0.8, down: 0 })).toEqual(['wing.flap', 'wing.flap'])
    expect(run(cycle, { kind: 'flap', effort: 0, down: 0 })).toEqual([])
  })
  it('scrapes when it touches again and again, and not for one knock', () => {
    const p = pen(), r = new RideSounds(p.sfx), f = { ...rideFacts(), kind: 'car' as const, speed: 12 }
    r.touch(500, 0); r.tick(1 / 60, f)
    expect(p.loops.find((l) => l.slot === 'scrape.loop')).toBeUndefined()
    for (let i = 1; i < 8; i++) r.touch(500, i * 16)
    r.tick(1 / 60, f)
    expect(p.loops.find((l) => l.slot === 'scrape.loop')!.level).toBeGreaterThan(0.3)
    for (let i = 0; i < 40; i++) r.tick(1 / 60, f)
    expect(p.loops.find((l) => l.slot === 'scrape.loop')!.level).toBe(0)
    r.tick(1 / 60, null)
    expect(p.loops.every((l) => l.level === 0)).toBe(true)
  })
  it('gives each its horn and its doors', () => {
    expect([hornOf('car', 1.4), hornOf('car', 9), hornOf('pedal', 0.09), hornOf('boat', 1), hornOf('wing', 1)]).toEqual(['horn.car', 'horn.truck', 'bell.bicycle', 'horn.boat', null])
    expect(doorsOf('car', 8, false)?.shut).toBe('door.truck.close'); expect(doorsOf('car', 0.2, true)).toBeNull(); expect(doorsOf('boat', 1, false)).toBeNull()
  })
})

describe('what goes by', () => {
  const car = (e: number, x: number, speed = 15) => ({ e, mesh: { position: { x, y: 0, z: 0 } }, massKg: 1500, hidden: false, wrecked: false, speed })
  const road = (list: ReturnType<typeof car>[]): PassingCars => ({
    nearestDriven: (x, _z, reach, out: Passer[]) => { out.length = 0; out.push(...list.filter((c) => Math.abs(c.mesh.position.x - x) < reach).sort((a, b) => Math.abs(a.mesh.position.x - x) - Math.abs(b.mesh.position.x - x)).slice(0, HEARD)); return out.length },
    speedOf: (e) => list.find((c) => c.e === e)!.speed,
  })
  it('hears the nearest few of a great many, and never more', () => {
    const p = pen(), s = new PassingSounds(p.sfx), cars = road(Array.from({ length: 300 }, (_, i) => car(i, i * 3)))
    for (let i = 0; i < 200; i++) s.tick(1 / 60, cars, { x: 0, z: 0 }, 0, null)
    expect(s.cars).toBe(HEARD); expect(p.loops.length).toBe(HEARD * 5)
    expect(p.loops.filter((l) => l.slot.startsWith('road') && l.level > 0.1).length).toBe(HEARD)
    // an engine is heard between two of its recordings, never all three
    expect(p.loops.filter((l) => l.slot.startsWith('engine') && l.level > 0.01).length).toBeLessThanOrEqual(HEARD * 2)
    s.tick(1 / 60, null, { x: 0, z: 0 }, 0, null)
    expect(p.loops.every((l) => l.level === 0)).toBe(true)
  })
  it('keeps a voice on its car, and lets it fade before another has it', () => {
    const p = pen(), s = new PassingSounds(p.sfx), list = [car(1, 5)], cars = road(list)
    for (let i = 0; i < 60; i++) s.tick(1 / 60, cars, { x: 0, z: 0 }, 0, null)
    const mine = p.loops.find((l) => l.level > 0.1)!
    list[0] = car(2, 5)
    s.tick(0.3, cars, { x: 0, z: 0 }, 0, null)
    expect(mine.level).toBeLessThan(0.6)
  })
  it('is a horn when it has to stand on its brakes for the player, once', () => {
    const p = pen(), c = car(1, 8, 20), s = new PassingSounds(p.sfx), cars = road([c]), me = { x: 0, z: 0, speed: 0 }
    for (let i = 0; i < 420; i++) s.tick(1 / 60, cars, me, 0, me)
    for (let i = 0; i < 60; i++) { c.speed = Math.max(0, c.speed - 0.2); s.tick(1 / 60, cars, me, 0, me) }
    expect(p.said).toEqual(['horn.car'])
  })
})

describe('what is broken and thrown', () => {
  it('sounds like what it is made of', () => {
    expect([breakSlot('furniture:letterbox'), breakSlot('furniture:stop'), breakSlot('barrier:wall'), breakSlot('furniture:shelter')]).toEqual(['break.wood', 'break.metal', 'break.stone', 'break.glass'])
    expect(breakRate(5)).toBeGreaterThan(1); expect(breakRate(400)).toBeLessThan(0.8)
  })
  it('gives a rocket one loop from its launch to its end, and three at most', () => {
    const p = pen(), r = new RocketSounds(p.sfx), fly = Array.from({ length: 5 }, (_, i) => ({ x: i, y: 0, z: 0 }))
    r.tick((fn) => fly.forEach(fn))
    expect(p.loops.map((l) => l.at)).toEqual(fly.slice(0, 3))
    fly.splice(0, 1)
    r.tick((fn) => fly.forEach(fn))
    expect(p.loops.map((l) => (l.at as { x: number }).x).sort()).toEqual([1, 2, 3]); expect((p.loops[1].at as { x: number }).x).toBe(1)
    r.tick(null)
    expect(p.loops.every((l) => l.level === 0)).toBe(true)
  })
})

describe('a horn of its own', () => {
  it('stands in for the usual one, and gives way to a slot named outright', () => {
    const d = resolveVehicle({ vehicle: 1, id: 'loud', name: 'Loud', movement: { model: 'car' }, sounds: { horn: 'mine', slots: { 'horn.truck': ['theirs'] } } }).def!
    expect(docOf(d)!.sounds).toMatchObject({ 'horn.car': ['mine'], 'horn.truck': ['theirs'] })
  })
})
