// What a place sounds like out of what the map says of it, and what a foot comes down on.
import { describe, expect, it } from 'vitest'
import { Feet, feetFacts, footfalls, footGround, gaitOf, legsOf, stepSlot, underfoot, type FootGround } from '../src/game/audio/feet'
import type { Sfx } from '../src/game/audio/sfx'
import { SOUND_SLOTS } from '../src/game/audio/soundbank'
import { AMBIENT, CALLS, mixSurroundings, placeFacts, placeMix, seasonOf, Survey, waterKind, WATERS, type Land, type PlaceFacts } from '../src/game/audio/surroundings'
import { nearestOf, overOf, roadPoints, WorldSounds } from '../src/game/audio/worldsounds'

const heard = (o: Partial<PlaceFacts>) => {
  const m = mixSurroundings({ ...placeFacts(), ...o }, placeMix())
  return { ...Object.fromEntries(AMBIENT.map((s, i) => [s, m.level[i]])), ...Object.fromEntries(CALLS.map((s, i) => [s, m.rate[i]])) } as Record<(typeof AMBIENT)[number] | (typeof CALLS)[number], number>
}
const WOOD = { trees: 0.9 }, TOWN = { built: 1, tall: 0.9, trees: 0.1 }

describe('the surroundings', () => {
  it('names only slots the bank has', () => { for (const s of [...AMBIENT, ...CALLS, ...WATERS]) expect(SOUND_SLOTS).toContain(s) })
  it('keeps every level between 0 and 1 and every rate at or over 0, wherever and whenever', () => {
    for (const season of ['winter', 'spring', 'summer', 'autumn'] as const) for (const sun of [-30, -5, 2, 50]) for (const rain of [0, 2, 60]) for (const wind of [0, 6, 40]) for (const built of [0, 1]) for (const up of [0, 80, 3000]) {
      const m = mixSurroundings({ ...placeFacts(), season, sun, hour: sun < 0 ? 3 : 9, rain, wind, built, tall: built, trees: 1 - built, up, inside: 1, highway: 300, people: 50, pond: 20, sea: 100, rails: true }, placeMix())
      for (const v of [...m.level, ...m.strength]) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1) }
      for (const v of m.rate) expect(v).toBeGreaterThanOrEqual(0)
    }
  })
  it('knows the season of a date on both sides of the equator', () => {
    expect([20, 100, 170, 300, 360].map((d) => seasonOf(d))).toEqual(['winter', 'spring', 'summer', 'autumn', 'winter'])
    expect([20, 100, 170, 300].map((d) => seasonOf(d, true))).toEqual(['summer', 'autumn', 'winter', 'spring'])
    const jan = heard({ ...WOOD, sun: 30, season: seasonOf(20), temperature: 27 }), july = heard({ ...WOOD, sun: 30, season: seasonOf(190), temperature: 27 })
    expect(jan['day.cicadas.loop']).toBe(0); expect(july['day.cicadas.loop']).toBeGreaterThan(0.3)
    expect(jan['birds.day.loop']).toBeLessThan(july['birds.day.loop'] / 2)
  })
  it('puts wind in leaves in summer and in bare twigs in winter, more the harder it blows', () => {
    const s = heard({ ...WOOD, wind: 9, leaf: 1 }), w = heard({ ...WOOD, wind: 9, leaf: 0 })
    expect(s['wind.trees.loop']).toBeGreaterThan(0.3); expect(s['wind.bare.loop']).toBe(0)
    expect(w['wind.trees.loop']).toBe(0); expect(w['wind.bare.loop']).toBeGreaterThan(0.3)
    expect(heard({ ...WOOD, wind: 16 })['wind.trees.loop']).toBeGreaterThan(s['wind.trees.loop'])
    expect(heard({ wind: 9 })['wind.open.loop']).toBeGreaterThan(s['wind.open.loop'])
  })
  it('has birds by day and a chorus at a spring sunrise, crickets and frogs by night, and none of them in a downpour or in winter', () => {
    const day = heard({ ...WOOD, sun: 40 }), night = heard({ ...WOOD, sun: -30, hour: 23, season: 'spring', pond: 10 }), dawn = heard({ ...WOOD, sun: 1, hour: 6, season: 'spring' })
    expect(day['birds.day.loop']).toBeGreaterThan(0.4); expect(day['night.crickets.loop']).toBe(0)
    expect(dawn['birds.dawn.loop']).toBeGreaterThan(dawn['birds.day.loop'])
    expect(heard({ ...WOOD, sun: 1, hour: 20, season: 'spring' })['birds.dawn.loop']).toBe(0)
    expect(night['birds.day.loop']).toBe(0); expect(night['bird.call']).toBe(0); expect(night['bird.owl']).toBeGreaterThan(0)
    expect(night['night.crickets.loop']).toBeGreaterThan(0.3); expect(night['night.frogs.loop']).toBeGreaterThan(0.3)
    expect(heard({ ...WOOD, sun: -30, season: 'spring', pond: 900 })['night.frogs.loop']).toBe(0)
    expect(heard({ ...WOOD, sun: -30, season: 'winter', temperature: 0 })['night.crickets.loop']).toBe(0)
    expect(heard({ ...WOOD, rain: 20 })['birds.day.loop']).toBeLessThan(day['birds.day.loop'] * 0.3)
  })
  it('rains on the ground, on leaves where there are any, and on the roof only for who sits under it', () => {
    const out = heard({ ...WOOD, rain: 8 }), car = heard({ rain: 8, inside: 1 })
    expect(out['rain.ground.loop']).toBeGreaterThan(0.2); expect(out['rain.leaves.loop']).toBeGreaterThan(0.2); expect(out['rain.roof.loop']).toBe(0)
    expect(car['rain.roof.loop']).toBeGreaterThan(0.5); expect(heard({ rain: 0, inside: 1 })['rain.roof.loop']).toBe(0)
  })
  it('hums in a town by day, less by night, and carries a big road over a field', () => {
    const noon = heard(TOWN), night = heard({ ...TOWN, hour: 3, sun: -40 })
    expect(noon['city.hum.loop']).toBeGreaterThan(0.6); expect(night['city.hum.loop']).toBeLessThan(noon['city.hum.loop'] / 2)
    expect(noon.construction).toBeGreaterThan(0); expect(night.construction).toBe(0); expect(heard(WOOD)['city.hum.loop']).toBe(0)
    expect(heard({ highway: 200 })['highway.far.loop']).toBeGreaterThan(0.5); expect(heard({ highway: 5 })['highway.far.loop']).toBe(0); expect(heard({})['highway.far.loop']).toBe(0)
  })
  it('leaves the ground behind from high up', () => { const h = heard({ ...WOOD, up: 2000 }); expect(h['birds.day.loop']).toBe(0); expect(h['bird.call']).toBe(0) })
})

/** a brook down x = 40 that falls from z = 0 on, a lake past x < -60, houses north of z = -80, trees elsewhere */
const land: Land = {
  groundAt: () => 0,
  waterAt: (x, z) => (Math.abs(x - 40) < 6 ? { y: z > 0 ? -z * 0.08 : 0, depth: 0.4, waves: { size: 0, flow: { x: 0, y: 1 } } } : x < -60 ? { y: 0, depth: 3, waves: { size: 0.2 } } : null),
  insideBuilding: (x, z) => z < -80 && x > -60, buildingTall: () => 12,
  treesNear: () => Array(12).fill(0),
}
describe('the survey', () => {
  it('finds the nearest water of each kind, the houses and the trees', () => {
    const s = new Survey()
    // twelve seconds of looking
    for (let i = 0; i < 120; i++) s.look(land, 0, 0, 8)
    expect(s.rounds).toBe(10)
    expect(s.water[1].d).toBeLessThan(42); expect(s.water[3].d).toBeGreaterThan(59); expect(s.water[3].d).toBeLessThan(66); expect(s.water[4].d).toBe(Infinity)
    expect(s.trees).toBeGreaterThan(0.5); expect(s.built).toBeGreaterThan(0.1); expect(s.roof.d).toBeLessThan(170)
    s.reset(); expect(s.water[1].d).toBe(Infinity)
  })
  it('tells water by how it runs, how deep it is and how big its waves are', () => {
    const at = (w: object, fall = 0) => { const l: Land = { ...land, waterAt: (_x, z) => ({ y: -z * fall, depth: 0.3, ...w }) }; return WATERS[waterKind(l, 0, 0, l.waterAt(0, 0)!)] }
    const flow = { waves: { size: 0, flow: { x: 0, y: 1 } } }
    expect(at(flow)).toBe('stream.loop'); expect(at(flow, 0.06)).toBe('rapids.loop'); expect(at({ ...flow, depth: 2 })).toBe('river.loop')
    expect(at({ waves: { size: 0.2 } })).toBe('shore.loop'); expect(at({ waves: { size: 0.9 } })).toBe('surf.loop')
  })
})

/** a stand-in that writes down what is asked of it */
function ears() {
  const played: string[] = [], loops: Record<string, number> = {}
  const sfx = { play: (s: string) => { played.push(s); return true }, loop: (s: string) => ({ level: 0, stop() {}, set(l: number) { loops[s] = l } }) } as unknown as Sfx
  return { sfx, played, loops }
}
describe('the world played', () => {
  it('has the brook, the flag and the aircraft where they are, and is silent when there is no world', () => {
    const { sfx, loops, played } = ears(), w = new WorldSounds(sfx, () => 0.5)
    w.setMap([{ slot: 'flag.loop', x: 10, y: 9, z: 0 }], new Float32Array([200, 0]))
    w.facts.wind = 10
    const jet = { x: 0, y: 900, z: 0, vx: 90, vy: 0, vz: 0, ground: false, show: 1, craft: { kind: { sort: 'airliner', engines: { n: 2 } } } }
    for (let i = 0; i < 1200; i++) w.tick(land, { x: 0, y: 2, z: 0 }, [jet])
    for (const s of ['rapids.loop', 'flag.loop', 'plane.over.loop', 'highway.far.loop', 'wind.trees.loop']) expect(loops[s], s).toBeGreaterThan(0)
    expect(loops['heli.over.loop'] ?? 0).toBe(0)
    // two minutes in a wood by day
    expect(played.filter((s) => s === 'bird.call').length).toBeGreaterThan(3); expect(played).not.toContain('bird.owl')
    w.tick(null, { x: 0, y: 2, z: 0 })
    expect(Object.values(loops).every((v) => v === 0)).toBe(true)
  })
  it('knows a propeller from a jet, and measures to the nearest big road', () => {
    expect(overOf({ sort: 'light', engines: { n: 1, prop: 1.9 } })).toBe(1); expect(overOf({ sort: 'airliner', engines: { n: 2 } })).toBe(0)
    expect(overOf({ sort: 'helicopter', rotor: {}, engines: { n: 1 } })).toBe(2); expect(overOf({ sort: 'glider', engines: { n: 0 } })).toBe(-1)
    const line = (highway: string, z: number) => ({ length_m: 600, highway, at: (s: number) => ({ pos: { x: s, z } }) })
    expect(nearestOf(roadPoints([line('residential', 5), line('motorway', 80)]), 300, 0)).toBe(80); expect(nearestOf(roadPoints([]), 0, 0)).toBe(Infinity)
  })
})

describe('feet', () => {
  const on = (o: Partial<FootGround>) => underfoot({ ...footGround(), ...o })
  it('comes down on what lies on top', () => {
    expect(on({})).toBe('concrete'); expect(on({ wet: 0.8 })).toBe('wet'); expect(on({ ground: 'grass' })).toBe('grass'); expect(on({ ground: 'gravel' })).toBe('gravel')
    expect(on({ ground: 'grass', snow: 0.4 })).toBe('snow'); expect(on({ snow: 0.4 })).toBe('concrete'); expect(on({ ground: 'grass', sea: 10 })).toBe('sand')
    expect(on({ ground: 'grass', trees: 6 })).toBe('dirt'); expect(on({ ground: 'grass', trees: 3, autumn: true })).toBe('leaves'); expect(on({ boards: true, snow: 1 })).toBe('wood')
  })
  it('has a slot in the bank for every foot on every ground', () => {
    for (const g of ['two', 'hoof', 'paw'] as const) for (const u of ['concrete', 'grass', 'gravel', 'dirt', 'wood', 'snow', 'wet', 'sand', 'leaves'] as const) expect(SOUND_SLOTS).toContain(stepSlot(g, u))
    expect(gaitOf({}, 80)).toBe('two'); expect(gaitOf({ base: 1.4 }, 500)).toBe('hoof'); expect(gaitOf({ base: 0.4 }, 6)).toBe('paw')
    expect(legsOf({ model: 'air', legs: { base: 1 } })).toEqual({ base: 1 }); expect(legsOf({ model: 'wheels' })).toBeNull()
  })
  it('counts two steps a round on two legs and four on four, whatever the frame rate', () => {
    for (const [gait, fast, n] of [['two', false, 2], ['hoof', false, 4], ['hoof', true, 4]] as const) for (const dt of [0.013, 0.07, 0.21]) {
      let was = 0, sum = 0
      for (let i = 1; i * dt < 50; i++) { const now = (i * dt) % 1; sum += footfalls(was, now, gait, fast); was = now }
      expect(Math.abs(sum - 50 * n)).toBeLessThanOrEqual(n)
    }
    expect(footfalls(0.3, 0.3, 'two', false)).toBe(0)
  })
  it('steps, lands, wades, swims and falls in', () => {
    const { sfx, played } = ears(), f = new Feet(sfx), s = feetFacts()
    const go = (o: Partial<typeof s>) => { played.length = 0; f.tick(Object.assign(s, o), () => 'concrete'); return [...played] }
    go({ phase: 0.1, speed: 1.4 })
    expect(go({ phase: 0.3 })).toEqual(['step.concrete']); expect(go({ phase: 0.4 })).toEqual([]); expect(go({ phase: 0.8, speed: 0 })).toEqual([])
    expect(go({ phase: 0.3, speed: 1.4, depth: 0.3 })).toEqual(['step.wade'])
    go({ grounded: false, up: -6, depth: 0 }); expect(go({ grounded: true, up: 0 })).toEqual(['foot.land'])
    go({ grounded: false, up: -6 }); expect(go({ swims: true, up: 0 })).toEqual(['splash']); expect(go({ phase: 0.8 })).toEqual(['swim.stroke'])
  })
  it('hears those who walk close by, and nobody far off', () => {
    const { sfx, played } = ears(), f = new Feet(sfx), near = { e: 1, x: 3, y: 0, z: 0, phase: 0 }, far = { e: 2, x: 60, y: 0, z: 0, phase: 0 }
    for (let i = 0; i < 40; i++) { near.phase = far.phase = (i * 0.1) % 1; f.passing([near, far], { x: 0, y: 1.7, z: 0 }, () => 'concrete') }
    expect(played.length).toBeGreaterThanOrEqual(7); expect(played.length).toBeLessThanOrEqual(8)
  })
})
