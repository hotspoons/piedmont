// The ways of getting about: the table, the order Tab takes, and that each mode moves through a
// world of walls, kerbs, slopes and water the way it should.
import { VEHICLES } from '../src/game/vehicles/library'
import { describe, expect, it } from 'vitest'
import { isMode, MODE_IDS, type ModeId, modeIds, modeKnob, modeNow, modeRow, nextMode, offeredModes, wasFirst } from '../src/game/modes/registry'
import { STILL, modeState, stepMode, waterOver, type Around, type Intent, type ModeState } from '../src/game/modes/motion'
import { placeMode } from '../src/game/modes/place'
import { FIGURES } from '../src/game/modes/figures'
import { SCHEME_ACTIONS } from '../src/game/session/gamesettings'
import { TRANSPORT } from '../src/game/session/program'

interface Box { x: [number, number]; z: [number, number]; y: number }
/** flat ground with boxes on it: enough of a world to walk into */
function world(o: { ground?: (x: number, z: number) => number; boxes?: Box[]; soft?: number; water?: { y: number; depth: number } } = {}): Around {
  const ground = o.ground ?? (() => 0), boxes = o.boxes ?? []
  const over = (b: Box, x: number, z: number, r = 0) => x > b.x[0] - r && x < b.x[1] + r && z > b.z[0] - r && z < b.z[1] + r
  return {
    support: (x, z, y) => boxes.reduce((h, b) => (over(b, x, z) && b.y <= y && b.y > h ? b.y : h), ground(x, z)),
    sweep: (at, d, body, lift) => {
      const n = Math.max(1, Math.ceil(Math.hypot(d.x, d.y, d.z) / 0.01))
      const hit = (t: number) => boxes.find((b) => at.y + d.y * t + lift < b.y && over(b, at.x + d.x * t, at.z + d.z * t, body.radius))
      if (hit(0)) return null
      for (let i = 1; i <= n; i++) {
        const b = hit(i / n)
        if (!b) continue
        const t = (i - 1) / n, x = at.x + d.x * t, z = at.z + d.z * t
        const out = [b.x[0] - x, x - b.x[1], b.z[0] - z, z - b.z[1]], k = out.indexOf(Math.max(...out))
        return { t, nx: k === 0 ? -1 : k === 1 ? 1 : 0, ny: 0, nz: k === 2 ? -1 : k === 3 ? 1 : 0 }
      }
      return null
    },
    soft: () => o.soft ?? 0,
    water: () => o.water ?? null,
  }
}
const run = (id: ModeId, s: ModeState, c: Partial<Intent>, secs: number, w: Around, first = false) => {
  for (let t = 0; t < secs; t += 1 / 60) stepMode(modeRow(id), s, { ...STILL, ...c }, 1 / 60, w, first)
  return s
}
const origin = { x: 0, y: 0, z: 0 }
const finite = (s: ModeState) => [s.at.x, s.at.y, s.at.z, s.vel.x, s.vel.y, s.vel.z, s.yaw, s.pitch, s.roll].every(Number.isFinite)

describe('walking in first person, which was a mode of its own', () => {
  it('is in no list any more, and its name still means it', () => {
    expect(modeIds()).not.toContain('walk'); expect(MODE_IDS).not.toContain('walk'); expect(modeIds()).toContain('walk-third')
    expect([isMode('walk'), modeNow('walk'), wasFirst('walk'), wasFirst('walk-third'), modeNow('horse')]).toEqual([true, 'walk-third', true, false, 'horse'])
    expect(modeRow('walk').camera.first).toBe(true); expect(modeRow('walk-third').camera.first).toBeFalsy()
    expect(modeRow('walk').motion).toEqual(modeRow('walk-third').motion)
  })
  it('is offered by a world that asks for it by either name', () => {
    // `walk: false` took away the view from inside and never the walking
    const off = (w: Record<string, boolean>) => offeredModes(w).includes('walk-third')
    expect([off({}), off({ walk: true, 'walk-third': false }), off({ walk: false }), off({ 'walk-third': false }), off({ walk: false, 'walk-third': true })]).toEqual([true, true, true, false, true])
  })
  it('leaves the name to a world that has a vehicle called that', () => {
    VEHICLES.define({ vehicle: 1, id: 'walk', name: 'Stilts', extends: 'walk-third' }, 'world')
    try { expect([modeNow('walk'), wasFirst('walk'), modeIds().includes('walk')]).toEqual(['walk', false, true]) } finally { VEHICLES.remove('world') }
    expect(modeNow('walk')).toBe('walk-third')
  })
})

describe('the table', () => {
  it('has a figure, a set of keys and a size for every mode', () => {
    for (const id of MODE_IDS) {
      const r = modeRow(id)
      expect(SCHEME_ACTIONS[r.scheme], id).toBeDefined()
      if (!r.motion) continue
      expect(r.body.height, id).toBeGreaterThanOrEqual(r.body.radius * 2)
      expect(FIGURES[r.figure], id).toBeTypeOf('function')
    }
  })
  it('is what a program may ask for, with the free camera', () => {
    expect([...TRANSPORT].sort()).toEqual(['fly', ...MODE_IDS].sort())
  })
  it('has names that tell them apart', () => {
    expect(new Set(MODE_IDS.map((id) => modeRow(id).name)).size).toBe(MODE_IDS.length)
    expect(modeKnob('walk-third')).toBe('MODE_WALK_THIRD')
  })
})

describe('Tab', () => {
  it('goes round every mode and back again', () => {
    const on = offeredModes(null)
    expect(on).toEqual(MODE_IDS)
    let at: ModeId = 'drive'
    for (let i = 0; i < on.length; i++) { const to = nextMode(on, at); expect(nextMode(on, to, true)).toBe(at); at = to }
    expect(at).toBe('drive')
  })
  it('leaves out what the world does not offer, and the panel has the last word', () => {
    const w = { jet: false, plane: false, ufo: false }
    expect(offeredModes(w)).not.toContain('jet')
    expect(nextMode(offeredModes(w), 'helicopter')).toBe('omnicopter')
    expect(offeredModes(w, (id) => (id === 'jet' ? 1 : id === 'drive' ? -1 : 0))).toEqual(MODE_IDS.filter((id) => !['plane', 'ufo', 'drive'].includes(id)))
    // from one the world has just withdrawn
    expect(nextMode(offeredModes(w), 'jet')).toBe('omnicopter')
  })
  it('always leaves something to be in', () => {
    expect(offeredModes(null, () => -1)).toEqual(['drive'])
  })
})

describe('on foot', () => {
  it('walks, and runs with the sprint key', () => {
    const w = run('walk', modeState(origin, 0), { fwd: 1 }, 2, world())
    const r = run('walk', modeState(origin, 0), { fwd: 1, boost: true }, 2, world())
    expect(-w.at.z).toBeGreaterThan(3)
    expect(-r.at.z).toBeGreaterThan(-w.at.z * 2)
    expect(Math.abs(w.at.x)).toBeLessThan(0.01)
  })
  it('steps up a kerb and is stopped by a wall, a body’s width from it', () => {
    const w = world({ boxes: [{ x: [-9, 9], z: [-5, -2], y: 0.18 }, { x: [-9, 9], z: [-9, -5], y: 3 }] })
    const s = run('walk', modeState(origin, 0), { fwd: 1 }, 5, w)
    expect(s.at.y).toBeCloseTo(0.18, 2)
    expect(s.at.z).toBeGreaterThan(-4.72)
    expect(s.at.z).toBeLessThan(-4.6)
  })
  it('slides along a wall met at an angle', () => {
    const s = run('walk', modeState(origin, 0.8), { fwd: 1 }, 4, world({ boxes: [{ x: [-50, 50], z: [-9, -3], y: 3 }] }))
    expect(s.at.x).toBeGreaterThan(4)
  })
  it('jumps and comes down, and falls off a ledge rather than floating', () => {
    const w = world({ boxes: [{ x: [-2, 2], z: [-2, 2], y: 3 }] })
    const s = modeState({ x: 0, y: 3, z: 0 }, 0)
    stepMode(modeRow('walk'), s, { ...STILL }, 1 / 60, w)
    stepMode(modeRow('walk'), s, { ...STILL, jump: true }, 1 / 60, w)
    run('walk', s, {}, 0.2, w)
    expect(s.at.y).toBeGreaterThan(3.3)
    run('walk', s, { fwd: 1 }, 3, w)
    expect(s.at.y).toBeCloseTo(0, 2)
    expect(s.grounded).toBe(true)
  })
})

describe('the motorcycle', () => {
  it('gets away, leans into a bend, and turns the way it is steered', () => {
    const s = run('motorcycle', modeState(origin, 0), { fwd: 1 }, 4, world())
    expect(s.speed).toBeGreaterThan(20)
    const before = s.yaw
    run('motorcycle', s, { fwd: 0.3, side: 1 }, 1, world())
    expect(s.yaw).toBeGreaterThan(before + 0.2)
    expect(s.roll).toBeGreaterThan(0.3)
  })
  it('stops for the brake and then backs up slowly', () => {
    const s = run('motorcycle', modeState(origin, 0), { fwd: 1 }, 3, world())
    run('motorcycle', s, { jump: true }, 5, world())
    expect(Math.abs(s.speed)).toBeLessThan(0.3)
    run('motorcycle', s, { fwd: -1 }, 3, world())
    expect(s.speed).toBeLessThan(-1)
    expect(s.speed).toBeGreaterThan(-3)
  })
  it('goes over a kerb and not through a house', () => {
    const w = world({ boxes: [{ x: [-9, 9], z: [-40, -10], y: 0.15 }, { x: [-9, 9], z: [-60, -40], y: 6 }] })
    const s = run('motorcycle', modeState(origin, 0), { fwd: 1 }, 6, w)
    expect(s.at.y).toBeCloseTo(0.15, 1)
    expect(s.at.z).toBeGreaterThan(-39.7)
    expect(s.at.z).toBeLessThan(-38)
  })
  it('is slower on grass, and rolls down a hill by itself', () => {
    const hard = run('motorcycle', modeState(origin, 0), { fwd: 1 }, 5, world()), soft = run('motorcycle', modeState(origin, 0), { fwd: 1 }, 5, world({ soft: 1 }))
    expect(soft.speed).toBeLessThan(hard.speed * 0.8)
    const hill = run('motorcycle', modeState(origin, 0), {}, 4, world({ ground: (_x, z) => z * 0.2 }))
    expect(hill.speed).toBeGreaterThan(3)
  })
})

describe('in the air, on a keyboard', () => {
  const up = (id: ModeId) => placeMode(modeRow(id), { at: { x: 0, y: 100, z: 0 }, yaw: 0, vel: { x: 0, y: 0, z: -30 } }, world(), () => false)
  for (const id of MODE_IDS.filter((m) => modeRow(m).motion?.model === 'air')) {
    it(`${id}: keeps its height with nobody on the stick, and climbs when asked`, () => {
      const s = up(id), y = s.at.y
      run(id, s, {}, 8, world())
      expect(finite(s)).toBe(true)
      expect(Math.abs(s.at.y - y), 'height kept').toBeLessThan(18)
      expect(Math.abs(s.roll)).toBeLessThan(0.2)
      const h = s.at.y
      run(id, s, { lift: 1, fwd: 0.4 }, 5, world())
      expect(s.at.y, 'climbed').toBeGreaterThan(h + 6)
      expect(finite(s)).toBe(true)
    })
    it(`${id}: turns right for the right key, and does not fly through a tower`, () => {
      const s = up(id)
      // the stick of a plane and a jet only rolls it: it is let go at a bank, and that turns it
      const stick = !!(modeRow(id).motion as { stunts?: unknown }).stunts
      run(id, s, { side: 1, fwd: 0.5 }, stick ? 0.4 : 1.5, world())
      if (stick) run(id, s, { fwd: 0.5, nose: 0.4 }, 1.5, world())
      expect(s.yaw).toBeGreaterThan(0.05)
      const t = up(id), w = world({ boxes: [{ x: [-400, 400], z: [-300, -120], y: 900 }] })
      run(id, t, { fwd: 1, boost: true }, 12, w)
      expect(t.at.z).toBeGreaterThan(-120)
    })
  }
  it('the helicopter lands and stays landed', () => {
    const s = up('helicopter')
    run('helicopter', s, { lift: -1 }, 25, world())
    expect(s.grounded).toBe(true)
    const at = { ...s.at }
    run('helicopter', s, {}, 3, world())
    expect(Math.hypot(s.at.x - at.x, s.at.z - at.z)).toBeLessThan(0.5)
  })
  it('the prop plane takes off from a road', () => {
    const s = modeState(origin, 0)
    s.grounded = true
    run('plane', s, { fwd: 1 }, 9, world())
    run('plane', s, { nose: 1 }, 6, world())
    expect(s.at.y).toBeGreaterThan(8)
  })
})

describe('every wheel and every foot', () => {
  const rows = MODE_IDS.map((id) => [id, modeRow(id)] as const)
  for (const [id, row] of rows) {
    const m = row.motion
    if (m?.model !== 'wheels' && m?.model !== 'legs') continue
    it(`${id}: gets near its pace, turns right, climbs its kerb and stops at a wall`, () => {
      const s = modeState(origin, 0)
      s.grounded = true
      run(id, s, { fwd: 1, boost: true }, 14, world())
      const top = m.model === 'wheels' ? m.top : m.run
      expect(s.speed, 'pace').toBeGreaterThan(top * 0.72)
      expect(s.speed).toBeLessThan(top * 1.05)
      run(id, s, { fwd: 1, side: 1 }, 1, world())
      expect(Math.sin(s.yaw), 'turned').toBeGreaterThan(0.1)
      // a kerb a foot across it and then a wall
      const w = world({ boxes: [{ x: [-50, 50], z: [-60, -12], y: 0.14 }, { x: [-50, 50], z: [-60, -40], y: 5 }] }), t = modeState(origin, 0)
      t.grounded = true
      run(id, t, { fwd: 1, boost: true }, 16, w)
      expect(t.at.z, 'over the kerb').toBeLessThan(-20)
      expect(t.at.z, 'not in the wall').toBeGreaterThan(-40)
      expect(finite(t)).toBe(true)
    })
  }
  it('a horse lies along the hill it climbs, and jumps a fence', () => {
    const s = modeState(origin, 0)
    s.grounded = true
    run('horse', s, { fwd: 1 }, 3, world({ ground: (_x, z) => -z * 0.2 }))
    expect(s.pitch).toBeCloseTo(Math.atan(0.2), 1)
    const fence = world({ boxes: [{ x: [-50, 50], z: [-60.2, -60], y: 1.15 }] }), t = modeState({ x: 0, y: 0, z: -40 }, 0)
    t.grounded = true
    for (let i = 0; i < 400; i++) stepMode(modeRow('horse'), t, { ...STILL, fwd: 1, boost: true, jump: t.at.z < -55 && t.at.z > -57 }, 1 / 60, fence)
    expect(t.at.z).toBeLessThan(-62)
  })
  it('a bank that stands above the water inside its outline is dry; the bed just under it is deep', () => {
    expect(waterOver(0.02, { y: 0, depth: 3 })).toBe(0)
    expect(waterOver(-0.06, { y: 0, depth: 3 })).toBeCloseTo(1.2)
    expect(waterOver(-0.06, { y: 0, depth: 0.3 })).toBe(0.3)
    expect(waterOver(5, { y: 0, depth: 3 })).toBe(0)
    expect(waterOver(null, { y: 0, depth: 3 })).toBe(3)
  })
  it('everything on wheels can back up the slope it came down', () => {
    for (const row of MODE_IDS.map(modeRow).filter((r) => r.motion?.model === 'wheels')) {
      // facing north, downhill, on one in four
      const s = modeState({ x: 0, y: 0, z: 0 }, 0)
      s.grounded = true
      const w = world({ ground: (_x, z) => z * 0.25, soft: 1 })
      for (let i = 0; i < 240; i++) stepMode(row, s, { ...STILL, fwd: -1 }, 1 / 60, w)
      expect(s.at.z, row.id).toBeGreaterThan(1)
    }
  })
  it('wheels stop at deep water and can be backed out of it', () => {
    const w: Around = { ...world(), water: (_x, z) => (z < -10 ? { y: 0, depth: Math.min(3, (-10 - z) * 0.2) } : null), support: (_x, z) => (z < -10 ? -Math.min(3, (-10 - z) * 0.2) : 0) }
    const s = modeState(origin, 0)
    s.grounded = true
    run('motorcycle', s, { fwd: 1 }, 6, w)
    expect(s.at.z).toBeGreaterThan(-14)
    expect(s.at.z).toBeLessThan(-10)
    run('motorcycle', s, { fwd: -1 }, 8, w)
    expect(s.at.z).toBeGreaterThan(-10)
  })
  it('a bicycle rolls down a hill nobody pedals on', () => {
    const s = modeState(origin, 0)
    s.grounded = true
    run('bicycle', s, { fwd: 1 }, 1, world({ ground: (_x, z) => z * 0.08 }))
    run('bicycle', s, {}, 6, world({ ground: (_x, z) => z * 0.08 }))
    expect(s.speed).toBeGreaterThan(5)
  })
})

describe('what has wings and feet', () => {
  for (const id of ['bird', 'winged'] as const) {
    it(`${id}: walks, takes off with a jump, climbs, glides, and lands on its feet`, () => {
      const s = modeState(origin, 0), w = world()
      s.grounded = true
      run(id, s, { fwd: 1 }, 2, w)
      expect(s.grounded).toBe(true)
      expect(s.at.z).toBeLessThan(-0.4)
      run(id, s, { fwd: 1, jump: true }, 4, w)
      expect(s.grounded).toBe(false)
      expect(s.at.y).toBeGreaterThan(4)
      run(id, s, { fwd: 1 }, 5, w)
      const h = s.at.y
      run(id, s, { fwd: 1 }, 3, w)
      expect(Math.abs(s.at.y - h), 'level').toBeLessThan(6)
      run(id, s, { lift: -1 }, 25, w)
      expect(s.grounded).toBe(true)
      run(id, s, {}, 2, w)
      expect(s.speed).toBeLessThan(0.2)
      expect(Math.abs(s.pitch) + Math.abs(s.roll)).toBeLessThan(0.05)
      const yaw = s.yaw
      run(id, s, { side: 1 }, 1, w)
      run(id, s, { side: 1, fwd: 1 }, 0.5, w)
      expect(s.yaw - yaw, 'turns where it stands').toBeGreaterThan(0.4)
    })
  }
})

describe('where a mode is put', () => {
  const house = world({ boxes: [{ x: [-6, 6], z: [-6, 6], y: 7 }] })
  const inside = (x: number, z: number) => Math.abs(x) < 6 && Math.abs(z) < 6
  it('is outside a house and not in it, on the ground, facing the same way', () => {
    for (const id of ['walk', 'motorcycle', 'helicopter'] as const) {
      const s = placeMode(modeRow(id), { at: { x: 4, y: 0.5, z: 0 }, yaw: 1.1, vel: origin }, house, inside)
      expect(inside(s.at.x, s.at.z), id).toBe(false)
      expect(s.at.y).toBeCloseTo(0, 5)
      expect(s.yaw).toBe(1.1)
      expect(Math.hypot(s.at.x, s.at.z)).toBeLessThan(12)
    }
  })
  it('keeps a wing flying: high enough, and fast enough', () => {
    for (const id of ['plane', 'jet', 'ornithopter'] as const) {
      const r = modeRow(id), s = placeMode(r, { at: { x: 50, y: 0, z: 0 }, yaw: 0, vel: origin }, house, inside)
      if (r.motion?.model !== 'air') throw new Error('not a wing')
      expect(s.at.y).toBeGreaterThanOrEqual(r.motion.height)
      expect(s.speed).toBeGreaterThan(r.motion.craft.stallMs * 1.3)
    }
  })
  it('stands what has feet on them, and leaves it flying where you were flying', () => {
    for (const id of ['bird', 'winged'] as const) {
      expect(placeMode(modeRow(id), { at: { x: 50, y: 0, z: 0 }, yaw: 0, vel: origin }, house, inside).grounded).toBe(true)
      expect(placeMode(modeRow(id), { at: { x: 50, y: 40, z: 0 }, yaw: 0, vel: origin }, house, inside).at.y).toBe(40)
    }
  })
  it('hands on the speed it can use', () => {
    const s = placeMode(modeRow('motorcycle'), { at: { x: 50, y: 0, z: 0 }, yaw: 0, vel: { x: 0, y: 0, z: -25 } }, house, inside)
    expect(s.speed).toBeCloseTo(25, 5)
    const w = placeMode(modeRow('walk'), { at: { x: 50, y: 0, z: 0 }, yaw: 0, vel: { x: 0, y: 0, z: -25 } }, house, inside)
    expect(w.speed).toBeLessThanOrEqual(6.4)
  })
  it('comes down from the air to the ground', () => {
    const s = placeMode(modeRow('walk'), { at: { x: 50, y: 300, z: 0 }, yaw: 0, vel: origin }, house, inside)
    expect(s.at).toEqual({ x: 50, y: 0, z: 0 })
  })
})

describe('ground that arrives late', () => {
  it('takes up with it whoever was set down on the coarse one', () => {
    for (const id of ['walk', 'bicycle', 'horse'] as ModeId[]) {
      let h = 0
      const w = world({ ground: () => h }), s = placeMode(modeRow(id), { at: { ...origin }, yaw: 0, vel: origin }, w, () => false)
      run(id, s, {}, 0.5, w)
      h = 7.8
      run(id, s, {}, 0.5, w)
      expect(s.at.y, id).toBeCloseTo(7.8, 1)
    }
  })
  it('a wall of earth is still a wall', () => {
    const w = world({ ground: (_x, z) => (z < -3 ? 5 : 0) }), s = placeMode(modeRow('walk'), { at: { ...origin }, yaw: 0, vel: origin }, w, () => false)
    run('walk', s, { fwd: 1 }, 4, w)
    expect(s.at.y).toBeLessThan(1)
  })
})
