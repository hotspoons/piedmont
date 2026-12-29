// Boats: that they float on the water that is drawn, go as they are steered, and never leave anybody stuck.
import { describe, expect, it } from 'vitest'
import { MODE_IDS, modeRow, type BoatSpec, type ModeId } from '../src/game/modes/registry'
import { STILL, modeState, stepMode, type Around, type Intent, type ModeState } from '../src/game/modes/motion'
import { dry, lieAfloat } from '../src/game/modes/boat'
import { placeMode, waterRoom } from '../src/game/modes/place'
import { STEP_OFF, apart, overSide, type Box } from '../src/game/modes/rides'
import { berths, Moorings } from '../src/game/modes/moorings'
import { engineLoop } from '../src/game/modes/boatsound'
import { Wake } from '../src/game/modes/wake'
import { FIGURES } from '../src/game/modes/figures'
import { WATER_FRAG_PARS, WAVE_BANDS, waveHeight } from '../src/world/waterShader'
import { type BufferGeometry, type Group, type Mesh, Vector3 } from 'three'
import { validatePoints } from '../src/game/world/points'

const BOATS = MODE_IDS.filter((id) => modeRow(id).motion?.model === 'boat')
const spec = (id: ModeId) => modeRow(id).motion as BoatSpec
interface Solid { x: [number, number]; z: [number, number]; /** its top */ y: number; /** its underside: a bridge */ from?: number }

/** a lake at height 0 over a bed, with solid things in it */
function lake(o: { bed?: (x: number, z: number) => number; solids?: Solid[]; wave?: (x: number, z: number) => number } = {}): Around {
  const bed = o.bed ?? (() => -3), solids = o.solids ?? []
  const over = (b: Solid, x: number, z: number, r = 0) => x > b.x[0] - r && x < b.x[1] + r && z > b.z[0] - r && z < b.z[1] + r
  return {
    support: (x, z, y) => solids.reduce((h, b) => (over(b, x, z) && b.y <= y && b.y > h ? b.y : h), bed(x, z)),
    sweep: (at, d, body, lift) => {
      const n = Math.max(1, Math.ceil(Math.hypot(d.x, d.y, d.z) / 0.02))
      const hit = (t: number) => solids.find((b) => at.y + d.y * t + lift < b.y && at.y + d.y * t + body.height > (b.from ?? -99) && over(b, at.x + d.x * t, at.z + d.z * t, body.radius))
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
    soft: () => 0,
    water: (x, z) => (bed(x, z) < 0 ? { y: 0, depth: -bed(x, z), under: solids.some((b) => b.from !== undefined && b.from > 1 && over(b, x, z)) } : null),
    wave: o.wave,
  }
}
const run = (id: ModeId, s: ModeState, c: Partial<Intent>, secs: number, w: Around, each?: (s: ModeState) => void) => {
  for (let t = 0; t < secs; t += 1 / 60) { stepMode(modeRow(id), s, { ...STILL, ...c }, 1 / 60, w, false); each?.(s) }
  return s
}
const start = (yaw = 0) => { const s = modeState({ x: 0, y: 0, z: 0 }, yaw); s.grounded = true; return s }

describe('the waves', () => {
  it('are the same numbers in the shader and under the hull', () => {
    const bands = [...WATER_FRAG_PARS.matchAll(/WATER_BAND\((?:normalize\([^)]*\)|d\d),\s*([\d.]+),\s*([\d.]+),\s*[\d.]+,\s*([\d.]+)\)/g)].map((m) => m.slice(1, 4).map(Number))
    expect(bands).toEqual(WAVE_BANDS.map((b) => [...b]))
  })
  it('go by, stay in bounds, and are nothing on still water', () => {
    const u = { uWaveAmp: { value: 1 }, uWaveLen: { value: 1 }, uWaveStrength: { value: 1 } }, flow = { x: 1, y: 0 }
    const most = WAVE_BANDS.reduce((n, b) => n + b[0], 0), seen = Array.from({ length: 200 }, (_, i) => waveHeight(i * 0.7, i * 0.3, i * 0.1, flow, 1, u))
    expect(Math.max(...seen)).toBeGreaterThan(0.1)
    for (const h of seen) expect(Math.abs(h)).toBeLessThanOrEqual(most)
    expect(waveHeight(3, 4, 5, flow, 1, { ...u, uWaveStrength: { value: 0 } })).toBe(0)
  })
})

describe('afloat', () => {
  for (const id of BOATS) {
    const m = spec(id)
    it(`${id}: lies on the water, goes, turns right for the right key, and drifts to a stop`, () => {
      const w = lake(), s = run(id, start(), {}, 5, w)
      expect(Math.abs(s.at.y)).toBeLessThan(0.05)
      run(id, s, { fwd: 1, boost: true }, 25, w)
      expect(s.speed).toBeGreaterThan(m.top * 0.6)
      expect(s.speed).toBeLessThanOrEqual(m.top * 1.01)
      expect(s.at.z).toBeLessThan(-20)
      run(id, s, { fwd: 1, side: 1 }, 1, w)
      expect(s.yaw).toBeGreaterThan(0.1)
      if (m.lean) expect(s.roll).toBeGreaterThan(0.02)
      const fast = s.speed
      run(id, s, {}, 1, w)
      // no brakes on the water
      expect(s.speed).toBeGreaterThan(fast * 0.3)
      run(id, s, {}, 40, w)
      expect(Math.abs(s.speed)).toBeLessThan(0.4)
    })
    it(`${id}: turns round where it is, and goes astern`, () => {
      const w = lake(), s = run(id, start(), { fwd: m.strokes ? 0 : 0.3, side: 1 }, 2.5, w)
      expect(s.yaw).toBeGreaterThan(0.6)
      const b = run(id, start(), { fwd: -1 }, 4, w)
      expect(b.speed).toBeLessThan(-0.3)
      expect(b.speed).toBeGreaterThanOrEqual(-m.reverse - 0.01)
    })
    it(`${id}: rides the waves and stays in the sheet that is drawn`, () => {
      const wave = (x: number, z: number) => 0.5 * Math.sin(x * 0.5 + z * 0.4), w = lake({ wave }), s = start()
      let up = 0, tilt = 0, low = 9
      for (let t = 0; t < 20; t += 1 / 60) { s.at.x += 1 / 60; lieAfloat(modeRow(id), s, 1 / 60, w); up = Math.max(up, Math.abs(s.at.y)); tilt = Math.max(tilt, Math.abs(s.roll)); if (m.floor) low = Math.min(low, m.floor[0] + s.at.y - m.floor[1] * Math.abs(Math.sin(s.pitch)) - m.floor[2] * Math.abs(Math.sin(s.roll))) }
      expect(up).toBeGreaterThan(m.draft * 0.25)
      expect(up).toBeLessThan(m.draft * 0.4)
      expect(tilt).toBeGreaterThan(0.02)
      // no water over the floor of an open boat, at its lowest corner
      expect(low).toBeGreaterThan(0)
    })
    it(`${id}: hangs in the water as deep as it says, its bottom's edge under along the most of it`, () => {
      const f = FIGURES[modeRow(id).figure](), v = new Vector3(), under = new Set<number>()
      f.root.updateMatrixWorld(true)
      let deep = 0
      const skin = ((f.root.children[0] as Group).children[0] as Group).children[0] as Mesh, p = (skin.geometry as BufferGeometry).attributes.position
      for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(skin.matrixWorld); deep = Math.min(deep, v.y); if (v.y < -0.06 && Math.abs(v.z) > m.beam * 0.2) under.add(Math.round(v.x * 4)) }
      expect(-deep).toBeCloseTo(m.draft, 1)
      expect((Math.max(...under) - Math.min(...under)) / 4).toBeGreaterThan(m.length * 0.38)
    })
    it(`${id}: goes aground on a shore, is not driven up it, and comes off again`, () => {
      // a beach to the north
      const bed = (_: number, z: number) => Math.max(-3, -3 + Math.max(0, -z - 20) * 0.3), w = lake({ bed }), s = run(id, start(), { fwd: 1 }, 40, w)
      expect(s.at.z).toBeLessThan(-18)
      expect(bed(s.at.x, s.at.z)).toBeLessThan(0)
      expect(Math.abs(s.speed)).toBeLessThan(1)
      const z = s.at.z
      run(id, s, { fwd: -1 }, 15, w)
      expect(s.at.z).toBeGreaterThan(z + 2)
    })
    it(`${id}: put on dry land or in a puddle, it can still be got off it`, () => {
      const bed = (_: number, z: number) => (z > 6 ? -3 : -0.02), w = lake({ bed }), s = start(Math.PI)
      run(id, s, { fwd: 1 }, 40, w)
      expect(s.at.z).toBeGreaterThan(8)
    })
    it(`${id}: is stopped by a pier, bow and stern, and backs off it`, () => {
      const w = lake({ solids: [{ x: [-300, 300], z: [-31, -30], y: 1 }] }), s = run(id, start(), { fwd: 1 }, 30, w)
      expect(s.at.z - m.length / 2).toBeGreaterThan(-30.1)
      expect(s.at.z).toBeLessThan(-22)
      const z = s.at.z
      run(id, s, { fwd: -1 }, 6, w)
      expect(s.at.z).toBeGreaterThan(z + 1)
      // broadside to it, hard over: the bow does not swing through
      const t = start(Math.PI / 2)
      t.at.z = -29.9 + modeRow(id).body.radius + 0.05
      run(id, t, { fwd: 0.3, side: -1 }, 6, w)
      expect(t.at.z - Math.cos(t.yaw) * (m.length / 2 - modeRow(id).body.radius)).toBeGreaterThan(-30.05 + modeRow(id).body.radius * 0.9)
      // and away from it, flush alongside, she comes
      const u = start(Math.PI / 2)
      u.at.z = -29.98 + modeRow(id).body.radius
      let off = -99
      run(id, u, { fwd: 1, side: 1 }, 6, w, (q) => { off = Math.max(off, q.at.z) })
      expect(off).toBeGreaterThan(-27)
    })
    it(`${id}: passes under a bridge at the water's height`, () => {
      const w = lake({ solids: [{ x: [-50, 50], z: [-40, -28], y: 7, from: 6 }] })
      let high = 0
      const s = run(id, start(), { fwd: 1, boost: true }, 30, w, (q) => { high = Math.max(high, q.at.y) })
      expect(s.at.z).toBeLessThan(-45)
      expect(high).toBeLessThan(0.6)
    })
  }
  it('an open boat climbing its own wave, or thrown into a turn, takes none of it in', () => {
    for (const id of BOATS) {
      const m = spec(id)
      if (!m.floor) continue
      const [up, along, across] = m.floor, s = start(), w = lake()
      let low = 9
      const look = (q: ModeState) => { low = Math.min(low, up + q.at.y - along * Math.abs(Math.sin(q.pitch)) - across * Math.abs(Math.sin(q.roll))) }
      run(id, s, { fwd: 1, boost: true }, 12, w, look)
      run(id, s, { fwd: 1, side: 1, boost: true }, 4, w, look)
      run(id, s, { fwd: -1 }, 6, w, look)
      expect(low, id).toBeGreaterThan(-0.01)
      expect(dry(m, 0, 0, 0)).toBe(0)
    }
  })
  it('the bow comes up as she climbs on to the plane, and is lower on it', () => {
    const w = lake(), s = start()
    let most = 0
    run('motorboat', s, { fwd: 1, boost: true }, 25, w, (q) => { most = Math.max(most, q.pitch) })
    expect(most).toBeGreaterThan(0.1)
    expect(s.pitch).toBeLessThan(most * 0.8)
    expect(s.at.y).toBeGreaterThan(0.1)
  })
  it('a jet ski slides when it is thrown about, and leaves a steep crest', () => {
    const w = lake(), s = run('jetski', start(), { fwd: 1, boost: true }, 12, w)
    let slide = 0, air = 0
    run('jetski', s, { fwd: 1, side: 1, boost: true }, 2, w, (q) => { slide = Math.max(slide, Math.abs(q.slide)) })
    expect(slide).toBeGreaterThan(2)
    const rough = lake({ wave: (_, z) => 0.6 * Math.sin(z * 0.5) }), q = run('jetski', start(), { fwd: 1, boost: true }, 12, rough, (p) => { if (!p.grounded) air++ })
    expect(air).toBeGreaterThan(5)
    expect(Number.isFinite(q.at.y)).toBe(true)
  })
})

describe('on and off', () => {
  const box = (id: ModeId): Box => { const [halfL, halfW, height] = modeRow(id).board!.size; return { at: { x: 0, y: 0, z: 0 }, yaw: 0, halfL, halfW, height } }
  const foot = modeRow('walk-third'), nowhere = () => false
  it('is on to a pier when there is one beside it, and into the water when there is not', () => {
    for (const id of BOATS) {
      const side = box(id).halfW + 0.3, pier = lake({ solids: [{ x: [side, side + 3], z: [-20, 20], y: 0.7 }] })
      const p = overSide(foot, box(id), pier, nowhere)!
      expect(p.y, id).toBe(0.7)
      expect(p.x, id).toBeGreaterThan(side)
      const q = overSide(foot, box(id), lake(), nowhere)!
      expect(q.y, id).toBeLessThan(-0.5)
      // and from there it is within reach to get back on
      expect(apart(q, box(id)), id).toBeLessThan(1.7)
    }
    expect(STEP_OFF).toBeGreaterThan(1)
  })
  it('whoever is in the water swims, and climbs out on a pier and up a beach', () => {
    const w = lake({ bed: (_, z) => (z > 25 ? 0.4 : -3), solids: [{ x: [-9, 9], z: [-12, -8], y: 0.9 }] })
    const s = run('walk-third', modeState({ x: 0, y: -1.2, z: 0 }, 0), {}, 2, w)
    expect(s.at.y).toBeGreaterThan(-1.7)
    expect(s.at.y).toBeLessThan(-0.6)
    run('walk-third', s, { fwd: 1 }, 14, w, (q) => { if (q.at.y > 0.8) q.vel.x = q.vel.z = 0 })
    const t = run('walk-third', modeState({ x: 0, y: -1.2, z: 0 }, Math.PI), {}, 1, w)
    t.look.yaw = Math.PI
    run('walk-third', t, { fwd: 1 }, 40, w)
    expect(t.at.y).toBeCloseTo(0.4)
  })
  it('a boat is put on the nearest water with room for it, and nowhere when there is none', () => {
    const bed = (x: number) => (x > 40 ? -2 : 1), w = lake({ bed })
    for (const id of BOATS) {
      const at = waterRoom(modeRow(id), { x: 0, z: 0 }, w)!
      expect(at.x - spec(id).length / 2, id).toBeGreaterThan(39)
      expect(at.x, id).toBeLessThan(70)
      expect(waterRoom(modeRow(id), { x: 0, z: 0 }, lake({ bed: () => 1 })), id).toBeNull()
      const s = placeMode(modeRow(id), { at: { x: 0, y: 1, z: 0 }, yaw: 0, vel: { x: 0, y: 0, z: 0 } }, w, nowhere)
      expect(s.at.x, id).toBeCloseTo(at.x)
    }
  })
})

describe('the boats at the shores', () => {
  const wet = (x: number) => x > 33, road = () => 20
  it('lie just off the bank and along it, where a road comes near', () => {
    const b = berths(0, 0, { wet, road })
    expect(b.length).toBeGreaterThan(5)
    for (const s of b) { expect(s.x).toBeGreaterThan(34); expect(s.x).toBeLessThan(38); expect(Math.abs(Math.sin(s.yaw))).toBeLessThan(0.2) }
    expect(berths(0, 0, { wet, road: () => 500 })).toEqual([])
    expect(berths(0, 0, { wet: () => true, road })).toEqual([])
    // in a creek, and not in a pond
    expect(berths(0, 0, { wet: (x) => x > 33 && x < 70, road }).length).toBeGreaterThan(5)
    expect(berths(0, 0, { wet: (x, z) => Math.hypot(x - 55, z - 55) < 25, road })).toEqual([])
    // a bridge over open water is no shore, and none lies under one
    expect(berths(0, 0, { wet: () => true, decked: (x) => x > 50 && x < 70, road: () => 0 })).toEqual([])
    expect(berths(0, 0, { wet, decked: () => true, road })).toEqual([])
  })
  it('are the same ones every time, go when they are far behind, and are none when the knob is down', () => {
    const make = () => {
      const list: { id: ModeId; state: ModeState }[] = []
      const m = new Moorings({ wet, road, room: (_, x, z) => ({ x, y: 0, z }), put: (id, at, yaw) => { const s = { id, state: modeState(at, yaw) }; list.push(s); return s as never }, has: (b) => list.includes(b as never), remove: (b) => { list.splice(list.indexOf(b as never), 1) } })
      return { list, m }
    }
    const a = make(), b = make()
    for (const q of [a, b]) for (let i = 0; i < 400; i++) q.m.tick({ x: 0, z: 0 }, 1, () => BOATS, i)
    expect(a.list.length).toBeGreaterThan(1)
    expect(a.list.map((s) => [s.id, s.state.at, s.state.yaw])).toEqual(b.list.map((s) => [s.id, s.state.at, s.state.yaw]))
    a.m.tick({ x: 5000, z: 0 }, 1, () => BOATS, 100)
    expect(a.list).toEqual([])
    b.m.tick({ x: 0, z: 0 }, 0, () => BOATS, 100)
    expect(b.list).toEqual([])
  })
  it('are looked for over several frames where the water is slow to answer', () => {
    let asked = 0
    const slow = (x: number) => { asked++; const t = performance.now(); while (performance.now() - t < 0.4); return x > 33 }
    const m = new Moorings({ wet: slow, road, room: () => null, put: () => null, has: () => false, remove: () => {} })
    m.tick({ x: 0, z: 0 }, 1, () => BOATS, 0)
    expect(asked).toBeLessThan(40)
    const first = asked
    m.tick({ x: 0, z: 0 }, 1, () => BOATS, 1)
    expect(asked).toBeGreaterThan(first)
  })
  it('a point can be a vehicle, and says when it names none', () => {
    const p = { id: 'a', name: 'A', kind: 'vehicle' as const, at: [0, 0] as [number, number], yaw_deg: 0 }
    expect(validatePoints({ version: 1, points: [{ ...p, vehicle: 'jetski' }] })).toEqual([])
    expect(validatePoints({ version: 1, points: [p, { ...p, id: 'b', vehicle: 'walk' }, { ...p, id: 'c', vehicle: 'submarine' }] })).toHaveLength(3)
  })
})

describe('seen and heard', () => {
  it('a kayak nobody is in has its paddle on the deck and not in the air', () => {
    const f = FIGURES.kayak(), s = start(), top = () => { f.root.updateMatrixWorld(true); let y = -9; f.root.traverseVisible((o) => { const m = o as unknown as { isMesh?: boolean; geometry: { computeBoundingBox: () => void; boundingBox: { clone: () => { applyMatrix4: (n: unknown) => { max: { y: number } } } } } }; if (m.isMesh) { m.geometry.computeBoundingBox(); y = Math.max(y, m.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld).max.y) } }); return y }
    f.pose(s, 0.1, 0)
    expect(top()).toBeGreaterThan(0.8)
    f.rider!(false); f.pose(s, 0.1, 0)
    expect(top()).toBeLessThan(0.5)
    f.rider!(true); f.pose(s, 0.1, 0)
    expect(top()).toBeGreaterThan(0.8)
  })
  it('every figure is posed through a whole stroke and a hard turn without a number going wrong', () => {
    for (const id of BOATS) {
      const f = FIGURES[modeRow(id).figure](), s = start()
      s.speed = 5; s.effort = 1
      for (let i = 0; i < 40; i++) { s.phase = i / 20; s.steer = Math.sin(i) * 0.5; f.pose(s, 1 / 30, i / 30) }
      f.root.updateMatrixWorld(true)
      f.root.traverse((o) => { for (const n of o.matrixWorld.elements) expect(Number.isFinite(n), id).toBe(true) })
      f.rider?.(false)
    }
  })
  it('a boat under way leaves foam behind it, and it dies away when it stops', () => {
    const w = new Wake(), s = start(), m = spec('motorboat'), row = modeRow('motorboat'), at = lake()
    for (let i = 0; i < 300; i++) { stepMode(row, s, { ...STILL, fwd: 1, boost: true }, 1 / 60, at, false); w.tick(1 / 60, { s, m, line: 0 }) }
    expect(w.group.visible).toBe(true)
    const a = (w.group.children[0] as unknown as { geometry: { drawRange: { count: number }; attributes: { position: { array: Float32Array } } } }).geometry
    expect(a.drawRange.count).toBeGreaterThan(60)
    expect(a.attributes.position.array.every(Number.isFinite)).toBe(true)
    for (let i = 0; i < 800; i++) w.tick(1 / 60, null)
    expect(w.group.visible).toBe(false)
  })
  it('the loops are whole, in bounds, and end where they begin', () => {
    for (const a of [engineLoop(74, 8000), engineLoop(46, 8000)]) {
      const top = a.reduce((n, v) => Math.max(n, Math.abs(v)), 0)
      expect(top).toBeGreaterThan(0.3)
      expect(top).toBeLessThanOrEqual(0.81)
      expect(Math.abs(a[0] - a[a.length - 1])).toBeLessThan(0.5)
    }
  })
})
