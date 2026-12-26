// world/masts.ts: a cell tower is a tower, as tall as it is, inside its own fence.
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { buildMast, compoundGeometry, compoundHalf, guyLines, legAt, mastForm, mastGeometry } from '../src/world/masts'

const box = (g: THREE.BufferGeometry) => { g.computeBoundingBox(); return g.boundingBox! }
const phone = (h_m: number, made?: string) => ({ h_m, phone: true, made })

describe('masts', () => {
  it('are what the map says, else what one that tall usually is', () => {
    expect(mastForm(phone(75, 'lattice'))).toBe('lattice')
    expect(mastForm(phone(150, 'guyed_lattice'))).toBe('guyed')
    expect(mastForm(phone(42))).toBe('monopole')
    expect(mastForm(phone(76))).toBe('lattice')
    expect(mastForm({ h_m: 30, phone: false })).toBe('guyed')
  })
  it('stand as tall as they are, and narrow', () => {
    for (const m of [phone(42), phone(75.5, 'lattice'), phone(151.8, 'guyed_lattice'), { h_m: 24, phone: false }]) {
      const g = mastGeometry(m, 1.1), b = box(g)
      expect(b.max.y).toBeCloseTo(m.h_m + 1.8, 1)
      expect(b.min.y).toBeLessThan(-0.4)
      expect(b.max.x - b.min.x).toBeLessThan(12)
      expect([...g.getAttribute('position').array].every(Number.isFinite)).toBe(true)
      expect(g.getAttribute('position').count / 3).toBeLessThan(9000)
      expect(g.getAttribute('color').count).toBe(g.getAttribute('position').count)
    }
    expect(legAt('lattice', 75, 0)).toBeGreaterThan(3)
    expect(legAt('lattice', 75, 0.9)).toBeCloseTo(0.62, 5)
  })
  it('have their fence round them, on ground that slopes', () => {
    const m = phone(75, 'lattice'), half = compoundHalf(m)
    expect(half).toBeGreaterThan(legAt('lattice', 75, 0) + 2)
    expect(compoundHalf({ h_m: 30, phone: false })).toBe(0)
    const y = (x: number) => x * 0.1
    const [solid, net] = compoundGeometry(half, y)
    expect(box(solid).max.x).toBeCloseTo(half, 0)
    const p = net.getAttribute('position')
    for (let i = 0; i < p.count; i++) expect([0, 2.4].some((up) => Math.abs(p.getY(i) - y(p.getX(i)) - up) < 1e-4)).toBe(true)
  })
  it('are held by guys that reach the ground, when they are guyed', () => {
    const l = guyLines({ h_m: 150, phone: true, made: 'guyed_lattice' }, 0, () => -3)
    expect(l.length % 6).toBe(0)
    for (let i = 0; i < l.length; i += 6) { expect(l[i + 4]).toBe(-3); expect(Math.hypot(l[i + 3], l[i + 5])).toBeCloseTo(93, 5) }
    expect(guyLines(phone(40), 0, () => 0)).toHaveLength(0)
  })
  it('stand at their place in the world, and wait for ground', () => {
    const g = buildMast({ id: 'node/1', x: 10, y: 20, ...phone(70, 'lattice') }, () => 5)!
    expect(g.position.toArray()).toEqual([10, 5, -20])
    expect(g.children.map((c) => c.name)).toEqual(['power:mast', 'power:mast-compound', 'power:mast:face', 'power:mast-lamp:face'])
    expect(buildMast({ id: 'node/1', x: 10, y: 20, ...phone(70) }, () => null)).toBeNull()
  })
})
