// The vehicle, actor and weapon forms: what their cards say, the words for the numbers, where a problem is shown.
import { describe, expect, it } from 'vitest'
import { DRIVE_PROFILE_NUMBER_KEYS } from '@apex/engine/physics/profiles'
import { HANDLING_UNSET, HANDLING_WORDS } from '../src/editor/library/handlingwords'
import { actorGlance, vehicleGlance, weaponGlance } from '../src/editor/library/formglance'
import { Fields } from '../src/editor/library/formkit'
import { defaultVehicle, estimateSprint, toDriveProfile, validateVehicle } from '../src/game/vehicle/vehicles'
import { ACTOR_TEMPLATE_IDS, defaultActor } from '../src/game/actors/actorspecs'
import { changeKind, defaultWeapon, validateWeapon, WEAPON_KINDS, WEAPON_TEMPLATE_IDS, type WeaponKind } from '../src/game/combat/weapons'

const words = HANDLING_WORDS.flatMap((g) => g.words)

describe('the numbers of a handling profile', () => {
  it('each has a name a person can read, once', () => {
    expect(words.map((w) => w.key).sort()).toEqual([...DRIVE_PROFILE_NUMBER_KEYS].sort())
    expect(new Set(words.map((w) => w.label)).size).toBe(words.length)
    for (const w of words) { expect(w.label).not.toMatch(/[a-z][A-Z]|_/); expect(w.more).not.toBe('') }
  })
  it('one a profile leaves out has the engine’s own value to start from', () => {
    const p = toDriveProfile(defaultVehicle('traffic')) as unknown as Record<string, number | undefined>
    for (const k of DRIVE_PROFILE_NUMBER_KEYS) expect(p[k] ?? HANDLING_UNSET[k], k).toBeTypeOf('number')
  })
})

describe('the time to 60', () => {
  it('is what the hero car was measured to do on the flat', () => {
    const t = estimateSprint(defaultVehicle('hero-car'), 26.82)!
    expect(t).toBeGreaterThan(1.6)
    expect(t).toBeLessThan(2.9)
  })
  it('gets longer with weight, and never comes for a car that cannot go that fast', () => {
    const v = defaultVehicle('traffic'), light = estimateSprint(v, 26.82)!
    v.spec.mass *= 2
    expect(estimateSprint(v, 26.82)!).toBeGreaterThan(light)
    expect(estimateSprint(v, 400)).toBeNull()
    v.spec.mass = 0
    expect(estimateSprint(v, 26.82)).toBeNull()
  })
})

describe('the cards', () => {
  it('say something for everything there is a template of, and never NaN', () => {
    const all = [
      ...['hero-car', 'traffic', 'emergency', 'commercial-vehicle', 'motorcycle'].map((k) => vehicleGlance(defaultVehicle(k))),
      ...ACTOR_TEMPLATE_IDS.map((k) => actorGlance(defaultActor(k))), ...WEAPON_TEMPLATE_IDS.map((k) => weaponGlance(defaultWeapon(k))),
    ]
    for (const card of all) {
      expect(card.length).toBeGreaterThan(2)
      for (const g of card) expect(`${g.label} ${g.value} ${g.note ?? ''}`).not.toMatch(/NaN|Infinity|undefined/)
    }
  })
  it('a half-typed car does not break them', () => {
    const v = defaultVehicle('traffic')
    v.spec.mass = 0
    v.spec.wheelRadius = 0
    for (const g of vehicleGlance(v)) expect(`${g.value} ${g.note ?? ''}`).not.toMatch(/NaN|Infinity/)
  })
})

describe('turning a weapon into another kind', () => {
  it('never leaves an error behind, from any kind to any other', () => {
    for (const id of WEAPON_TEMPLATE_IDS) for (const to of WEAPON_KINDS) {
      const w = defaultWeapon(id)
      changeKind(w, to)
      expect(w.kind).toBe(to)
      expect(validateWeapon(w).errors, `${id} to ${to}`).toEqual([])
    }
  })
  it('and back again gives the gun its magazine back', () => {
    const w = defaultWeapon('rifle'), kept = new Map<WeaponKind, object>()
    changeKind(w, 'melee', kept)
    expect(w).toMatchObject({ magazine: 0, muzzle_ms: 0, range_m: 1.6 })
    changeKind(w, 'ballistic', kept)
    expect(w).toEqual(defaultWeapon('rifle'))
  })
})

describe('a problem', () => {
  const at = (n: string) => ({ n }) as unknown as HTMLElement
  const fields = new Fields()
  fields.add('spec.track', 'Left to right wheels (m)', at('track'), 'drives')
  fields.add('spec.cgHeight', 'Balance point above the road (m)', at('cg'), 'drives')
  fields.add('spec.weightFront', 'Weight on the front wheels', at('front'), 'drives')
  fields.add('range_m', 'Range (m)', at('range'))
  it('finds its field, by the whole name only', () => {
    expect(fields.find('spec.track must be a positive number')?.path).toBe('spec.track')
    expect(fields.find('spec.trackWidth must be a positive number')).toBeNull()
    expect(fields.find('range_m must be a number')?.section).toBeUndefined()
  })
  it('is said in the words on the screen', () => {
    expect(fields.plain('spec.track must be a positive number')).toBe('Left to right wheels must be a positive number')
    expect(fields.plain('this rolls over: cgHeight 1.4 m is high for a 1.5 m track')).toBe('This rolls over: balance point above the road 1.4 m is high for a 1.5 m track')
  })
  it('of a real car has a field to stand on', () => {
    const v = defaultVehicle('traffic')
    v.spec.track = -1
    expect(validateVehicle(v).errors.map((e) => fields.find(e)?.path)).toContain('spec.track')
  })
})
