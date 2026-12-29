// an animal's bite, its grass and what it leaves behind
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { FIGURES } from '../src/game/modes/figures'
import { STILL_MOUTH, modeState, type Around } from '../src/game/modes/motion'
import { AGAIN_S, HEAPS, Heaps, LIES_S, Mouth, SNAP_S, biteForce, biteHarm, biteReach, heapLeft, heapSize } from '../src/game/modes/mouth'
import { modeIds, modeRow } from '../src/game/modes/registry'
import { LeftVehicles } from '../src/game/modes/rides'

const F = 1 / 60
const animals = () => modeIds().filter((id) => modeRow(id).animal)

describe('the mouth', () => {
  it('belongs to every animal and to nobody else', () => {
    expect(animals()).toEqual(expect.arrayContaining(['horse', 'deer', 'fox', 'bird']))
    for (const id of ['walk-third', 'winged', 'motorcycle', 'drive']) expect(modeRow(id).animal, id).toBeFalsy()
  })
  it('bites once a press, at the moment of the teeth, and is back soon', () => {
    const m = new Mouth(), said: [number, string][] = []
    expect(m.press({ y: 1, yaw: 0.2 }, true)).toBe(true)
    expect(m.press({ y: 1, yaw: 0 }, true)).toBe(false)
    for (let t = F; t < 1; t += F) { const s = m.step(F, true); if (s) said.push([t, s]) }
    expect(said).toHaveLength(1); expect(said[0][1]).toBe('snap'); expect(said[0][0]).toBeCloseTo(SNAP_S, 1)
    expect(m.pose()).toBe(STILL_MOUTH); expect(m.act).toBe('none')
  })
  it('grazes where there is nothing to bite, until it moves', () => {
    const m = new Mouth(); let crops = 0
    expect(m.press(null, false)).toBe(false)
    m.press(null, true)
    for (let t = 0; t < 6; t += F) if (m.step(F, false) === 'crop') crops++
    expect(m.act).toBe('graze'); expect(m.pose()).toMatchObject({ k: 1, y: 0 }); expect(crops).toBeGreaterThan(3); expect(crops).toBeLessThan(7)
    // something comes by: it is bitten from there
    expect(m.press({ y: 0.5, yaw: 0 }, true)).toBe(true); expect(m.act).toBe('bite')
    for (let t = 0; t < 1; t += F) m.step(F, false)
    m.press(null, true); for (let t = 0; t < 1; t += F) m.step(F, false)
    m.step(F, true); expect(m.act).toBe('none')
    for (let t = 0; t < 0.5; t += F) m.step(F, true)
    expect(m.pose().k).toBe(0)
  })
  it('reaches and hurts by its size', () => {
    expect(biteReach(modeRow('horse'))).toBeGreaterThan(biteReach(modeRow('deer'))); expect(biteReach(modeRow('fox'))).toBeGreaterThan(biteReach(modeRow('bird')))
    expect([560, 90, 7, 1.2].map(biteHarm)).toEqual([18, 10, 6, 5]); expect(biteForce(560)).toBe(2.5); expect(biteForce(1.2)).toBeLessThan(0.5)
  })
})

describe('the head', () => {
  /** the foremost of what is drawn, its height and side; the lowest of all, and the lowest on the midline, where no foot is but a muzzle may be */
  const posed = (id: string, y: number | null, yaw = 0) => {
    const f = FIGURES[modeRow(id).figure](), s = modeState({ x: 0, y: 0, z: 0 }, 0)
    s.grounded = true
    if (y !== null) s.mouth = { k: 1, y, yaw, chew: 0 }
    for (let i = 0; i < 30; i++) f.pose(s, F, 0)
    f.root.updateMatrixWorld(true)
    const box = new THREE.Box3(), v = new THREE.Vector3(), all: THREE.Vector3[] = []
    f.root.traverse((o) => { const g = (o as THREE.Mesh).geometry; if (!g) return; const p = g.getAttribute('position'); for (let i = 0; i < p.count; i += 3) { v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld); box.expandByPoint(v); all.push(v.clone()) } })
    const front = Math.max(...all.map((p) => p.x)), nose = all.filter((p) => p.x > front - (front * 0.12))
    const mid = Math.min(...all.filter((p) => Math.abs(p.z) < modeRow(id).body.height * 0.03).map((p) => p.y))
    return { low: box.min.y, mid, front, noseLow: Math.min(...nose.map((p) => p.y)), side: nose.reduce((a, p) => a + p.z, 0) / nose.length, all }
  }
  it('of every animal goes to the ground, and nothing goes into it', () => {
    for (const id of animals()) {
      const up = posed(id, null), down = posed(id, 0), tall = modeRow(id).body.height
      expect(up.noseLow, id).toBeGreaterThan(tall * 0.25)
      expect(up.mid, id).toBeGreaterThan(tall * 0.2)
      expect(down.mid, id).toBeLessThan(tall * 0.06)
      expect(down.low, id).toBeGreaterThan(-tall * 0.05)
    }
  })
  it('goes to the height of what is bitten, and to its side', () => {
    for (const id of ['horse', 'deer'] as const) {
      const low = posed(id, 0.5), high = posed(id, 1.1)
      expect(high.noseLow, id).toBeGreaterThan(low.noseLow + 0.35)
      expect(posed(id, 1, 0.8).side, id).toBeGreaterThan(0.1); expect(posed(id, 1, -0.8).side, id).toBeLessThan(-0.1)
    }
  })
})

describe('what it leaves', () => {
  const at = { x: 0, y: 1, z: 0, floor: 0, r: 0.1, yaw: 0, white: false }
  it('is as big as the animal', () => {
    expect([560, 90, 7, 1.2].map((k) => +heapSize(k).toFixed(2))).toEqual([0.18, 0.1, 0.04, 0.02])
  })
  it('falls, lies there, and goes after some minutes', () => {
    const h = new Heaps(); let fell = 0
    expect(h.drop(at)).toBe(true); expect(h.drop(at)).toBe(false)
    for (let t = 0; t < 1; t += F) h.step(F, () => fell++)
    expect(h.list[0].y).toBe(0); expect(fell).toBe(1)
    h.step(LIES_S - 4); expect(heapLeft(h.list[0])).toBeLessThan(1)
    h.step(4); expect(h.list).toHaveLength(0)
  })
  it('is never more than so many, the oldest going first', () => {
    const h = new Heaps()
    for (let i = 0; i < HEAPS + 5; i++) { h.drop({ ...at, x: i }); h.step(AGAIN_S) }
    expect(h.list).toHaveLength(HEAPS); expect(h.list[0].x).toBe(5)
  })
})

it('a horse that is bitten runs from it and then stands again', () => {
  const field: Around = { support: () => 0, sweep: () => null, soft: () => 0, water: () => null }
  const left = new LeftVehicles(() => null), l = left.add({ id: 'horse', state: modeState({ x: 0, y: 0, z: 0 }, 0), figure: FIGURES.horse() })
  expect(left.at({ x: 0, y: 1, z: 0 })).toBe(l)
  expect(left.startle(l, { x: -3, y: 0, z: 0 })).toBe(true)
  for (let t = 0; t < 6; t += F) left.tick(F, { x: 0, y: 0, z: 0 }, () => {}, field)
  expect(l.box.at.x).toBeGreaterThan(10); expect(l.state.at).toEqual(l.box.at); expect(l.flee).toBeNull(); expect(l.state.speed).toBe(0)
  const bike = left.add({ id: 'motorcycle', state: modeState({ x: 0, y: 0, z: 0 }, 0), figure: FIGURES.motorcycle() })
  expect(left.startle(bike, { x: -3, y: 0, z: 0 })).toBe(false)
})
