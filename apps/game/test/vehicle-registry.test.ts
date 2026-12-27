// The door every vehicle comes in by: what a definition may say, what is said back, and which of two is used.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import springer from '../programs/springer'
import { STILL, modeState } from '../src/game/modes/motion'
import { programVehicles } from '../src/game/vehicles/api'
import { Ridden } from '../src/game/vehicles/hooks'
import { VEHICLES } from '../src/game/vehicles/library'
import { checkVehicle, checkVehicles, nearest, packVehicles, resolveVehicle } from '../src/game/vehicles/check.mjs'
import type { VehicleDef } from '../src/game/vehicles/def'
import { VehicleRegistry } from '../src/game/vehicles/registry'

const buggy = (more: object = {}) => ({ vehicle: 1, id: 'buggy', name: 'Buggy', movement: { model: 'wheels' }, ...more }) as VehicleDef

describe('a definition', () => {
  it('is five short lines, and everything else has a value', () => {
    const r = resolveVehicle(buggy())
    expect(r.error).toBeUndefined()
    expect(r.def).toMatchObject({ mass: 250, class: 'bike', controls: 'ground', enter: 'Get on', order: 1000, tab: true, movement: { top: 27, cruise: 18, base: 1.32 } })
    // plain data, so that a core in another language can load it
    expect(JSON.parse(JSON.stringify(r.def))).toEqual(r.def)
  })
  it('says what is wrong in words, all of it at once', () => {
    const r = checkVehicle(buggy({ mass: '60', weels: 4, movement: { model: 'wheels', tpo: 30, grip: -3 }, model: { gltf: 'https://example.com/a.glb' } }))
    expect(r.ok).toBe(false)
    const all = r.errors.join('\n')
    expect(all).toContain('Leave out the quotes: 60.')
    expect(all).toContain('no field "weels"')
    expect(all).toContain('Did you mean top?')
    expect(all).toContain('too small')
    expect(all).toContain('web address')
  })
  it('knows a slip of the finger from another word', () => {
    expect(nearest('tpo', ['top', 'grip'])).toBe('top')
    expect(nearest('zeppelin', ['top', 'grip'])).toBeNull()
  })
  it('warns of what cannot work and lets it be tried', () => {
    const r = checkVehicle(buggy({ mass: 3000, movement: { model: 'rotor' } }))
    expect(r.ok).toBe(true)
    expect(r.warnings.join()).toContain('too heavy to take off')
  })
  it('refuses a newer format and a file that is none', () => {
    expect(checkVehicle(buggy({ vehicle: 2 })).errors[0]).toContain('version 2')
    expect(checkVehicles('{').errors[0]).toContain('not a vehicle file')
    expect(checkVehicles(packVehicles([buggy(), buggy({ id: 'other', extends: 'buggy' })])).ok).toBe(true)
  })
})

describe('extends', () => {
  const get = (id: string) => (id === 'buggy' ? buggy({ mass: 400, order: 3, places: { parked: 5 }, lamps: { head: [1, 1, 0.2], tail: [-1, 1, 0.2] }, movement: { model: 'wheels', top: 40, grip: 9 } }) : null)
  it('takes all but who it is and where it is found', () => {
    const d = resolveVehicle({ vehicle: 1, id: 'fast', name: 'Fast', extends: 'buggy', movement: { top: 60 } }, { get }).def!
    expect(d).toMatchObject({ mass: 400, order: 1000, movement: { model: 'wheels', top: 60, grip: 9 }, places: { parked: 0 } })
  })
  it('null takes away, and another way of moving starts afresh', () => {
    expect(resolveVehicle({ vehicle: 1, id: 'dark', name: 'Dark', extends: 'buggy', lamps: null }, { get }).def!.lamps).toBeUndefined()
    const boat = resolveVehicle({ vehicle: 1, id: 'wet', name: 'Wet', extends: 'buggy', movement: { model: 'boat' } }, { get }).def!
    expect(boat).toMatchObject({ class: 'boat', controls: 'boat', movement: { top: 18 } })
    expect(boat.movement.lean).toBe(0.4)
  })
})

describe('the registry', () => {
  it('takes them in any order, and works out again what stands on what has changed', () => {
    const r = new VehicleRegistry()
    r.define({ vehicle: 1, id: 'fast', name: 'Fast', extends: 'buggy' })
    expect(r.get('fast')!.problems[0]).toContain('no such vehicle')
    r.define(buggy({ mass: 400 }))
    expect(r.get('fast')!.problems).toEqual([])
    expect(r.get('fast')!.def.mass).toBe(400)
    const was = r.get('fast')
    r.define(buggy({ id: 'third' }))
    expect(r.get('fast'), 'one that has not changed is the same object').toBe(was)
  })
  it('gives back what was beneath when a layer goes', () => {
    const r = new VehicleRegistry()
    r.define(buggy({ mass: 100 }), 'builtin')
    r.define({ vehicle: 1, id: 'buggy', name: 'Ours', extends: 'buggy', movement: { top: 50 } }, 'world')
    expect(r.get('buggy')!.def).toMatchObject({ name: 'Ours', mass: 100, movement: { top: 50 } })
    r.remove('world')
    expect(r.get('buggy')!.def).toMatchObject({ name: 'Buggy', movement: { top: 27 } })
  })
  it('puts a cart that drives in the place of a broken or an unknown one', () => {
    const r = new VehicleRegistry()
    expect(r.define(buggy({ mass: 'heavy' })).ok).toBe(false)
    const v = r.get('buggy')!
    expect(v.row.motion).toMatchObject({ model: 'wheels' })
    expect(v.def.model!.parts!.length).toBeGreaterThan(4)
    expect(r.use('bugy').problems[0]).toContain('Did you mean buggy?')
    expect(r.get('bugy')).toBeNull()
    for (const odd of [null, 3, [], {}, { id: '__proto__' }, { id: 'Bad Id' }]) expect(r.define(odd).ok).toBe(false)
  })
  it('sees through a circle', () => {
    const r = new VehicleRegistry()
    r.defineAll([{ vehicle: 1, id: 'a', name: 'A', extends: 'b' }, { vehicle: 1, id: 'b', name: 'B', extends: 'a' }, { vehicle: 1, id: 'c', name: 'C', extends: 'c' }])
    expect(r.get('a')!.problems[0]).toContain('extends itself')
    expect(r.get('c')!.problems[0]).toContain('extends itself')
  })
  it('waits for a movement model a program brings', () => {
    const r = new VehicleRegistry()
    r.define(buggy({ movement: { model: 'hopper', spring: 4 } }))
    expect(r.get('buggy')!.problems.length).toBe(1)
    expect(r.addMovement('car', { medium: 'ground', fields: {} })).toContain('one of the engine')
    expect(r.addMovement('hopper', { medium: 'ground', fields: { spring: { type: 'number', default: 1 }, soft: { type: 'number', default: 2 } } }, 'p')).toBeNull()
    expect(r.get('buggy')!.def.movement).toEqual({ model: 'hopper', spring: 4, soft: 2 })
    r.removeMovement({ owner: 'p' })
    expect(r.get('buggy')!.problems.length).toBe(1)
  })
  it('makes a car of the car model', () => {
    const r = new VehicleRegistry()
    r.define({ vehicle: 1, id: 'plain', name: 'Plain', movement: { model: 'car' } })
    expect(r.get('plain')!.doc).toMatchObject({ spec: { mass: 1500, drive: 'fwd', wheelbase: 2.7 }, engine: { power_kw: 110 } })
    expect(r.get('plain')!.row.motion).toBeNull()
  })
})

describe('the guide', () => {
  const page = readFileSync(new URL('../../../docs/guide/vehicles.md', import.meta.url), 'utf8')
  it('has examples that are right', () => {
    const whole = [...page.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1]).filter((s) => s.startsWith('{')).map((s) => JSON.parse(s) as VehicleDef)
    expect(whole.length).toBeGreaterThan(1)
    for (const d of whole) expect(VEHICLES.check(d), d.id).toMatchObject({ ok: true, errors: [], warnings: [] })
    const drawn = /"paints"[\s\S]*?```/.exec(page)![0].replace('```', '')
    expect(VEHICLES.check({ ...buggy(), ...JSON.parse(`{${drawn}}`) })).toMatchObject({ ok: true, errors: [], warnings: [] })
  })
  it('and the types say what the table says', () => {
    expect(spawnSync('node', ['scripts/gen-vehicle-format.mjs', '--check'], { cwd: new URL('../../..', import.meta.url) }).status).toBe(0)
  })
})

describe('springer.ts, the example with hooks', () => {
  it('winds up by driving and hops when it is asked to', () => {
    const cleanups: (() => void)[] = [], modes = { set: () => true } as never
    const api = { vehicles: programVehicles(() => modes, cleanups, (f) => f()), say: () => {}, goal: () => {} }
    ;(springer as { setup: (a: never) => void }).setup(api as never)
    const s = modeState({ x: 0, y: 0, z: 0 }, 0), r = new Ridden('springer', s, STILL, null)
    s.grounded = true
    r.before(s, { ...STILL, jump: true }, 0.1)
    expect(s.vel.y).toBeCloseTo(9)
    expect(r.gauges()[0].value).toBe('0%')
    s.speed = 30
    r.before(s, { ...STILL }, 1)
    expect(r.gauges()[0].value).toBe('50%')
    cleanups.forEach((f) => f())
    expect(VEHICLES.has('springer')).toBe(false)
  })
})
