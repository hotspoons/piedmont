// Who is heard when there is more to hear than there are voices, and what the tyres say.
import { describe, expect, it } from 'vitest'
import { lockOf } from '../src/game/audio/carsounds'
import { groundKind, type GroundMap } from '../src/game/audio/ground'
import { mixTyres, TYRE_LOOPS, TyreEvents, tyreMix, type TyreFacts } from '../src/game/audio/tyres'
import { atEar, giveVoice, letGo, levelShare, PRIORITY, type VoiceState } from '../src/game/audio/voices'

const voice = (busy: boolean, priority = 3, loud = 0.5, since = 0): VoiceState => ({ busy, priority, loud, since })

describe('voices', () => {
  it('gives a free one while there are any, and never more than the limit', () => {
    const v = [voice(true), voice(false), voice(false), voice(false)]
    expect(giveVoice(v, 3, 3, 0.5, 0)).toBe(1)
    v[1].busy = v[2].busy = true
    // three sound, the fourth is a spare: the new one must take somebody's place, or not play
    expect(giveVoice(v, 3, 3, 0.4, 0)).toBe(-1)
    expect(giveVoice(v, 3, 3, 0.9, 0)).toBeGreaterThanOrEqual(0)
  })
  it('takes the least important first, then the quietest, then the oldest', () => {
    expect(giveVoice([voice(true, PRIORITY.loud, 0.1), voice(true, PRIORITY.step, 1), voice(true, PRIORITY.normal, 0.2)], 3, PRIORITY.normal, 0.01, 0)).toBe(1)
    expect(giveVoice([voice(true, 3, 0.9), voice(true, 3, 0.2)], 2, 3, 0.5, 0)).toBe(1)
    expect(giveVoice([voice(true, 3, 0.5, 9), voice(true, 3, 0.5, 0)], 2, 3, 0.5, 10)).toBe(1)
    // a footstep never cuts off a wreck
    expect(giveVoice([voice(true, PRIORITY.loud, 0.01)], 1, PRIORITY.step, 1, 0)).toBe(-1)
  })
  it('falls off as one over the distance past its own reach', () => {
    expect(atEar(0.8, 5, 10)).toBe(0.8)
    expect(atEar(0.8, 40, 10)).toBeCloseTo(0.2)
  })
  it('crossfades levels at equal power', () => {
    for (const t of [0, 0.1, 0.33, 0.5, 0.8, 1]) {
      const p = [0, 1, 2].reduce((n, i) => n + levelShare(i, 3, t) ** 2, 0)
      expect(p).toBeCloseTo(1, 5)
    }
    expect(levelShare(0, 1, 0.7)).toBe(1)
  })
  it('lets go of the clips longest unused, never of one that plays', () => {
    const held = new Map([['a', { bytes: 40, users: 0, used: 1 }], ['b', { bytes: 40, users: 1, used: 0 }], ['c', { bytes: 40, users: 0, used: 5 }]])
    expect(letGo(held, 200)).toEqual([])
    expect(letGo(held, 90)).toEqual(['a'])
    expect(letGo(held, 10)).toEqual(['a', 'c'])
  })
})

describe('tyres', () => {
  const knobs = { on: 0.12, full: 0.85, min: 2.5 }
  const facts = (o: Partial<TyreFacts>): TyreFacts => ({ speed: 20, slide: 0, slip: 0, spin: 0, lock: 0, down: 1, ground: 'asphalt', wet: 0, tonnes: 1.4, held: 0, ...o })
  const heard = (o: Partial<TyreFacts>) => { const m = mixTyres(facts(o), knobs, tyreMix()); return Object.fromEntries(TYRE_LOOPS.map((k, i) => [k, m.gains[i]])) as Record<(typeof TYRE_LOOPS)[number], number> }
  const loudest = (o: Partial<TyreFacts>) => { const h = heard(o); return TYRE_LOOPS.reduce((a, b) => (h[b] > h[a] ? b : a)) }

  it('says nothing while they hold, in the air, or creeping', () => {
    for (const o of [{}, { slip: 1, slide: 5, down: 0 }, { speed: 0.5, slip: 1 }]) expect(Object.values(heard(o)).every((v) => v === 0)).toBe(true)
  })
  it('has a voice for each way of letting go', () => {
    expect(loudest({ slip: 0.7 })).toBe('tire.squeal.loop')
    expect(loudest({ slip: 0.7, slide: 8, held: 3 })).toBe('tire.howl.loop')
    expect(loudest({ lock: 0.8 })).toBe('tire.lock.loop')
    expect(loudest({ speed: 0, spin: 0.9 })).toBe('tire.spin.loop')
  })
  it('goes by the surface, the wet and the weight', () => {
    expect(loudest({ slip: 0.8, ground: 'gravel' })).toBe('tire.gravel.loop')
    expect(loudest({ slip: 0.8, ground: 'grass' })).toBe('tire.grass.loop')
    expect(loudest({ slip: 0.8, ground: 'dirt' })).toBe('tire.dirt.loop')
    expect(loudest({ slip: 0.8, wet: 1 })).toBe('tire.wet.loop')
    expect(loudest({ lock: 0.8, tonnes: 12 })).toBe('tire.truck.loop')
    // damp is some of both
    const damp = heard({ slip: 0.8, wet: 0.4 })
    expect(damp['tire.squeal.loop']).toBeGreaterThan(0.1)
    expect(damp['tire.wet.loop']).toBeGreaterThan(0.1)
  })
  it('is higher the harder and the faster it slides, and lower under a load', () => {
    const rate = (o: Partial<TyreFacts>) => mixTyres(facts(o), knobs, tyreMix()).rate
    expect(rate({ slip: 0.8 })).toBeGreaterThan(rate({ slip: 0.3 }) + 0.03)
    expect(rate({ slip: 0.8, speed: 40 })).toBeGreaterThan(rate({ slip: 0.8, speed: 10 }) + 0.03)
    expect(rate({ slip: 0.8, tonnes: 12 })).toBeLessThan(rate({ slip: 0.8 }) - 0.05)
    for (const slip of [0, 1]) for (const speed of [0, 80]) for (const tonnes of [0.2, 40]) expect(Math.abs(rate({ slip, speed, tonnes }) - 0.94)).toBeLessThan(0.13)
  })
  it('is never louder than one voice at full, whatever comes together', () => {
    for (const slip of [0.3, 1]) for (const lock of [0, 0.8]) for (const spin of [0, 1]) for (const wet of [0, 0.4, 1]) for (const tonnes of [1, 6, 20]) {
      const p = Object.values(heard({ slip, lock, spin, wet, tonnes, slide: 6, held: 1.5 })).reduce((n, v) => n + v * v, 0)
      expect(p).toBeLessThanOrEqual(1.35)
    }
  })
  it('chirps when it lets go for a moment, skids when it goes at once, and does neither twice running', () => {
    const e = new TyreEvents(), dt = 1 / 60
    expect(e.tick(dt, 0, true, false)).toBeNull()
    expect(e.tick(dt, 0.4, true, false)).toBe('chirp')
    expect(e.tick(dt, 0, true, false)).toBeNull()
    for (let i = 0; i < 90; i++) e.tick(dt, 0, true, false)
    expect(e.tick(dt, 0.9, true, false)).toBe('skid')
    for (let i = 0; i < 10; i++) e.tick(dt, 0, true, false)
    expect(e.tick(dt, 0.9, true, false)).toBeNull()
    expect(new TyreEvents().tick(dt, 0.9, false, true)).toBeNull()
  })
  it('locks with the handbrake or the pedal on the floor, and not at a standstill', () => {
    expect(lockOf(0, true, 10)).toBeGreaterThan(0.5)
    expect(lockOf(1, false, 10)).toBeGreaterThan(0.5)
    expect(lockOf(0.5, false, 10)).toBe(0)
    expect(lockOf(1, true, 0.5)).toBe(0)
  })
})

describe('what is under a wheel', () => {
  const map = (o: Partial<Record<keyof GroundMap, unknown>>): GroundMap => ({ edgeDistance: () => 5, grassBlocked: () => false, zoneAt: () => 'kept', roadAt: () => null, ...o } as GroundMap)
  it('goes by the road, then the paving, then how the land is kept', () => {
    expect(groundKind(map({ edgeDistance: () => -1 }), 0, 0)).toBe('asphalt')
    expect(groundKind(map({ edgeDistance: () => -1, roadAt: () => ({ highway: 'track' }) }), 0, 0)).toBe('gravel')
    expect(groundKind(map({ grassBlocked: () => true }), 0, 0)).toBe('asphalt')
    expect(groundKind(map({}), 0, 0)).toBe('grass')
    expect(groundKind(map({ zoneAt: () => 'rural', edgeDistance: () => 0.5 }), 0, 0)).toBe('gravel')
  })
})
