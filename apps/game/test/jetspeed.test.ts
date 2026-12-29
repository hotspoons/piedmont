// The jet is fast, turns, lands, and goes faster high up; and what speed does to the view.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { roarMix } from '../src/game/audio/roar'
import { fullBank } from '../src/game/modes/air'
import { STILL, stepMode, wrap, type Around, type Intent, type ModeState } from '../src/game/modes/motion'
import { placeMode } from '../src/game/modes/place'
import { modeRow, type AirSpec, type ModeId } from '../src/game/modes/registry'
import { SpeedFeel } from '../src/game/move/speedfeel'
import { airAt } from '../src/game/move/transport'
import { CRAFT } from './crafts'
import { DEFAULT_KEYS, DEFAULT_PAD } from '../src/game/session/gamesettings'
import { modeHint } from '../src/ui/modehints'

const open: Around = { support: () => 0, sweep: () => null, soft: () => 0, water: () => null }
const jet = modeRow('jet'), air = jet.motion as AirSpec
const speed = (s: ModeState) => Math.hypot(s.vel.x, s.vel.y, s.vel.z)
const aloft = (y = 300, id: ModeId = 'jet') => placeMode(modeRow(id), { at: { x: 0, y, z: 0 }, yaw: 0, vel: { x: 0, y: 0, z: 0 } }, open, () => false)
/** `level`: held at its height, which is what a top speed is measured at */
function fly(s: ModeState, c: Partial<Intent>, secs: number, level = false) { const y = s.at.y; for (let t = 0; t < secs; t += 1 / 60) { stepMode(jet, s, { ...STILL, ...c }, 1 / 60, open); if (level) s.at.y = y } return s }

describe('the jet', () => {
  it('is handed over fast, and is past 290 m/s in ten seconds of burner', () => {
    const s = aloft()
    expect(speed(s)).toBeGreaterThan(160)
    expect(speed(fly(s, { fwd: 1, boost: true }, 10, true))).toBeGreaterThan(290)
    expect(s.lit).toBe(true)
  })
  it('tops out at about 290 dry and 370 lit near the ground, and faster high up', () => {
    const dry = speed(fly(aloft(), { fwd: 1 }, 90, true)), lit = speed(fly(aloft(), { fwd: 1, boost: true }, 90, true)), high = speed(fly(aloft(6000), { fwd: 1, boost: true }, 90, true))
    expect(dry).toBeGreaterThan(275); expect(dry).toBeLessThan(310)
    expect(lit).toBeGreaterThan(350); expect(lit).toBeLessThan(385)
    expect(high).toBeGreaterThan(lit * 1.15); expect(high).toBeLessThan(lit * 1.35)
  })
  it('has thinner air by its own numbers, and nothing else does', () => {
    expect(airAt(CRAFT.jet, 0)).toBe(1); expect(airAt(CRAFT.jet, 1e5)).toBe(0.6); expect(airAt(CRAFT.jet, -50)).toBe(1)
    expect(airAt(CRAFT.plane, 9000)).toBe(1)
  })
  it('turns hard, rolled over and pulled, at any speed it flies at', () => {
    for (const [c, most] of [[{ fwd: 1 }, 1450], [{ fwd: 1, boost: true }, 2300], [{}, 900]] as const) {
      const s = fly(aloft(1500), c, 'fwd' in c ? 40 : 1, true)
      while (s.roll < 1.35) fly(s, { ...c, side: 1 }, 1 / 61)
      let turned = 0, was = Math.atan2(s.vel.x, -s.vel.z), v = 0
      for (let i = 0; i < 300; i++) { fly(s, { ...c, nose: 1 }, 1 / 61); const now = Math.atan2(s.vel.x, -s.vel.z); turned += wrap(now - was); was = now; v += speed(s) / 300 }
      expect(v / (turned / 5), JSON.stringify(c)).toBeLessThan(most)
    }
    // what has no stick of its own leans no further than its wings can carry
    expect(fullBank(air, 70)).toBeLessThan(fullBank(air, 300))
    expect(fullBank(modeRow('plane').motion as AirSpec, 70)).toBe(1)
  })
  it('lands from the burner: throttle off, down, and stopped on its wheels', () => {
    const s = fly(aloft(500), { fwd: 1, boost: true }, 25)
    fly(s, { fwd: -1 }, 25)
    let secs = 0
    for (; secs < 240 && !(s.grounded && speed(s) < 1); secs += 0.1) {
      const sink = s.at.y > 60 ? -0.12 : -0.05, v = speed(s)
      fly(s, { fwd: s.grounded ? -1 : v < 95 ? 0.6 : -1, nose: s.grounded ? 0 : Math.max(-1, Math.min(1, (sink - s.path) * 6)) }, 0.1)
    }
    expect(s.grounded).toBe(true); expect(speed(s)).toBeLessThan(1)
  })
  it('does not go through a wall or the ground at its best speed', () => {
    const wall: Around = { ...open, sweep: (at, d) => { const z = -2000; return at.z > z && at.z + d.z < z ? { t: (z - at.z) / d.z, nx: 0, ny: 0, nz: 1 } : null } }
    const s = aloft(200); s.vel = { x: 0, y: 0, z: -365 }; s.lever = 1
    for (let i = 0; i < 1200; i++) { stepMode(jet, s, { ...STILL, fwd: 1, boost: true }, 1 / 60, wall); expect(s.at.z).toBeGreaterThan(-2000.01) }
    const dive = aloft(900); dive.vel = { x: 0, y: -260, z: -260 }; dive.pitch = -0.8
    for (let i = 0; i < 600; i++) { stepMode(jet, dive, { ...STILL, nose: -1, fwd: 1, boost: true }, 1 / 60, open); expect(dive.at.y).toBeGreaterThan(-0.01) }
  })
  it('rolls and loops at its best speed as well', () => {
    const s = aloft(600); s.vel = { x: 0, y: 0, z: -365 }; s.lever = 1
    let rolled = 0, was = 0, low = 600
    for (let i = 0; i < 480; i++) { fly(s, { side: 1, fwd: 1, boost: true }, 1 / 61); rolled += wrap(s.roll - was); was = s.roll; low = Math.min(low, s.at.y) }
    expect(rolled).toBeGreaterThan(Math.PI * 6); expect(low).toBeGreaterThan(520)
    const l = aloft(600); l.vel = { x: 0, y: 0, z: -365 }; l.lever = 1
    let over = false, back = false
    for (let i = 0; i < 2400 && !back; i++) { fly(l, { nose: 1, fwd: 1, boost: true }, 1 / 61); over ||= Math.abs(l.roll) > 2.5; back = over && Math.abs(l.roll) < 0.5 && Math.abs(l.pitch) < 0.3 }
    expect(back).toBe(true)
  })
  it('is louder and deeper on the burner', () => {
    const dry = roarMix(jet.roar!, 1, false), lit = roarMix(jet.roar!, 1, true)
    expect(lit.burner).toBeGreaterThan(dry.burner * 3); expect(lit.hz).toBeLessThan(dry.hz)
  })
})

describe('what speed does to the view', () => {
  const settle = (g: { speed: number; boost?: boolean; height?: number }, calm = false) => { const f = new SpeedFeel(); for (let i = 0; i < 400; i++) f.step(1 / 60, { boost: false, height: 500, ...g }, calm); return f }
  it('is nothing at a walk or in town, more the faster, and most on the burner', () => {
    expect(settle({ speed: 6 }).wide).toBe(0); expect(settle({ speed: 30 }).wide).toBe(0)
    const a = settle({ speed: 120 }).wide, b = settle({ speed: 290 }).wide, c = settle({ speed: 290, boost: true }).wide
    expect(a).toBeGreaterThan(0.5); expect(b).toBeGreaterThan(a); expect(c).toBeGreaterThan(b + 2)
  })
  it('leaves the camera behind in a hard push, and lets it catch up', () => {
    const f = settle({ speed: 150 })
    let most = 1, v = 150
    for (let i = 0; i < 240; i++) { v += 24 / 60; f.step(1 / 60, { speed: v, boost: true, height: 500 }); most = Math.max(most, f.back) }
    expect(most).toBeGreaterThan(1.15); expect(most).toBeLessThanOrEqual(1.3)
    for (let i = 0; i < 300; i++) f.step(1 / 60, { speed: v, boost: true, height: 500 })
    expect(f.back).toBeCloseTo(1, 1)
  })
  it('trembles only low and fast or lit, and finely', () => {
    expect(settle({ speed: 290 }).tremble).toBeLessThan(0.002)
    const low = settle({ speed: 290, height: 15 }).tremble
    expect(low).toBeGreaterThan(0.1); expect(low).toBeLessThan(0.3)
    expect(settle({ speed: 290, boost: true }).tremble).toBeGreaterThan(0.03)
  })
  it('is off for a system set to reduced motion', () => {
    const f = settle({ speed: 360, boost: true, height: 10 }, true)
    expect([f.wide, f.back, f.tremble]).toEqual([0, 1, 0])
  })
  it('gives the lens back as it was', () => {
    const f = settle({ speed: 300 }), c = new THREE.PerspectiveCamera(60)
    f.apply(c); expect(c.fov).toBe(60 + f.wide)
    for (let i = 0; i < 600; i++) f.step(1 / 60, null)
    f.apply(c); expect(c.fov).toBe(60)
  })
})

describe('the line shown on getting in', () => {
  it('names the player’s own buttons for the burner, the roll and the loop', () => {
    const o = { keys: DEFAULT_KEYS, pad: DEFAULT_PAD }
    expect(modeHint(jet, { ...o, onPad: true })).toMatch(/to the floor: afterburner.*roll.*pull/)
    expect(modeHint(jet, { ...o, onPad: false })).toMatch(/Shift.*afterburner.*A \/ D: roll/)
    expect(modeHint(modeRow('plane'), { ...o, onPad: false })).not.toMatch(/afterburner/)
    expect(modeHint(modeRow('horse'), { ...o, onPad: true })).toBe('X: bite or graze · B: leave a heap')
    expect(modeHint(modeRow('drive'), { ...o, onPad: true })).toBe('')
    console.log(modeHint(jet, { ...o, onPad: true }), '|', modeHint(jet, { ...o, onPad: false }))
  })
})
