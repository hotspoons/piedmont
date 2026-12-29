import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { CornerCover, KERB_LIP, kerbRun, kerbSay, kerbTall } from '../src/world/kerbs'
import { clipBy, mouthRise, wingAt } from '../src/world/mouth'
import { Pour } from '../src/world/pour'
import { walkKind } from '../src/world/furniture'
import { FLAG } from '../src/visuals/flags'

describe('kerbSay', () => {
  it('stands a kerb on open ground, drops it for a driveway or a ramp, and yields to a street', () => {
    expect(kerbSay(0.4, 7, 0.4, false)).toBe('kerb')
    expect(kerbSay(0.4, 7, 0.4, true)).toBe('drop')
    expect(kerbSay(-1.2, -2, 0.4, false)).toBe('drop')
    expect(kerbSay(-1.2, 9, 0.4, true)).toBe('none')
  })
})

describe('kerbRun', () => {
  const at = (s: number) => ({ pos: new THREE.Vector3(s, 0, 0), dir: new THREE.Vector3(1, 0, 0) })
  const run = async (probe: (x: number, z: number) => { d: number; who: number }) => {
    const p = new Pour(1e6)
    await kerbRun(p, at, 0, 30, 4, 0, { id: 'x', height: 0.12, lawn: false, probe, ramp: () => false })
    const pos = p.meshes('k')[0].geometry.getAttribute('position')
    return Array.from({ length: pos.count }, (_, i) => [pos.getX(i), pos.getY(i), pos.getZ(i)])
  }
  it('keeps the asphalt between its pans clear and stands no taller than its kerb', async () => {
    const v = await run((_x, z) => ({ d: Math.abs(z) - 4, who: 3 }))
    expect(Math.min(...v.map((p) => Math.abs(p[2])))).toBeGreaterThan(3.5)
    expect(Math.max(...v.map((p) => p[1]))).toBeCloseTo(0.12, 5)
  })
  it('is a lip across a driveway', async () => {
    const v = await run((x, z) => (z > 0 && x > 10 && x < 16 ? { d: -1, who: -2 } : { d: Math.abs(z) - 4, who: 3 }))
    expect(Math.max(...v.filter((p) => p[2] > 0 && p[0] > 11 && p[0] < 15).map((p) => p[1]))).toBeLessThan(0.04)
  })
})

describe('walkKind', () => {
  it('reads the tag and falls back to concrete', () => {
    expect([walkKind('brick'), walkKind('paving_stones'), walkKind('concrete:plates'), walkKind('asphalt'), walkKind(null)]).toEqual([FLAG.brick, FLAG.brick, FLAG.city, FLAG.walk, FLAG.walk])
  })
})

describe('a corner', () => {
  // our street runs along x, 4 m half; theirs along z at x = 30, 5 m half
  const at = (s: number) => ({ pos: new THREE.Vector3(s, 0, 0), dir: new THREE.Vector3(1, 0, 0) })
  const probe = (x: number, z: number) => {
    const a = Math.abs(z) - 4, b = Math.abs(x - 30) - 5
    return a < b ? { d: a, who: 1, gx: 0, gz: Math.sign(z) || 1 } : { d: b, who: 2, gx: Math.sign(x - 30) || 1, gz: 0 }
  }
  const run = async (corner: number, who = 1) => {
    const p = new Pour(1e6), cover = new CornerCover()
    await kerbRun(p, at, 0, 30, 4, 0, { id: 'x', who, height: 0.12, lawn: false, probe, ramp: () => false, corner, cover, kerbed: () => true })
    const pos = p.meshes('k')[0].geometry.getAttribute('position')
    return { cover, v: Array.from({ length: pos.count }, (_, i) => [pos.getX(i), pos.getY(i), pos.getZ(i)]) }
  }
  it('turns on its radius and leaves the lawn behind it, not across the other street', async () => {
    const { v, cover } = await run(4)
    const top = v.filter((p) => p[1] > 0.119)
    expect(Math.max(...top.map((p) => p[0]))).toBeLessThan(25.01)
    expect(Math.max(...top.map((p) => Math.abs(p[2])))).toBeGreaterThan(7.5) // round to their edge
    for (const p of top) if (p[0] > 21.2) expect(Math.hypot(p[0] - 21, Math.abs(p[2]) - 8)).toBeLessThan(4.01)
    expect(cover.at(24.7, 4.3)).toBe(true)
    expect(cover.at(21.5, 7.5)).toBe(false)
  })
  it('is filled with the street, not with concrete', async () => {
    const p = new Pour(1e6), corner: THREE.BufferGeometry[] = []
    await kerbRun(p, at, 0, 30, 4, 0, { id: 'x', who: 1, height: 0.12, lawn: false, probe, ramp: () => false, corner: 4, kerbed: () => true })
    const concrete = p.meshes('k', undefined, (g) => { corner.push(g); return new THREE.Mesh(g) }).filter((m) => m.name === 'k').map((m) => m.geometry)
    // the middle of the corner between the curve's pan and the two streets
    const covers = (g: THREE.BufferGeometry, x: number, z: number) => {
      const q = g.getAttribute('position'), ix = g.getIndex()!
      for (let i = 0; i < ix.count; i += 3) {
        const v = [0, 1, 2].map((k) => ix.getX(i + k)).map((j) => [q.getX(j) - x, q.getZ(j) - z])
        const c = [0, 1, 2].map((k) => v[k][0] * v[(k + 1) % 3][1] - v[k][1] * v[(k + 1) % 3][0])
        if (c.every((n) => n > 1e-6) || c.every((n) => n < -1e-6)) return true
      }
      return false
    }
    expect(corner.some((g) => covers(g, 24.7, 4.35))).toBe(true)
    expect(concrete.some((g) => covers(g, 24.7, 4.35))).toBe(false)
    expect(concrete.some((g) => covers(g, 19.4, 4.1))).toBe(true) // and the kerb itself still is
  })
  it('is poured by one of the two streets', async () => {
    expect(Math.max(...(await run(4, 3)).v.map((p) => p[0]))).toBeLessThan(21.01)
  })
  it('meets the other pan in a mitre when it is square', async () => {
    const { v } = await run(0)
    expect(Math.max(...v.map((p) => p[0]))).toBeCloseTo(25.4, 1)
  })
})

describe('a dropped kerb', () => {
  const at = (s: number) => ({ pos: new THREE.Vector3(s, 0, 0), dir: new THREE.Vector3(1, 0, 0) })
  const road = (z: number) => ({ d: Math.abs(z) - 4, who: 3, gx: 0, gz: Math.sign(z) || 1 })
  const pts = (p: Pour) => { const a = p.meshes('k')[0].geometry.getAttribute('position'); return Array.from({ length: a.count }, (_, i) => [a.getX(i), a.getY(i), a.getZ(i)]) }
  const base = { id: 'x', height: 0.12, lawn: false, ramp: () => false }
  it('slopes down to its lip and up again, with no step in its top', () => {
    const tall = (s: number) => kerbTall(s, [[10, 14]], 0.12)
    expect([tall(8), tall(9), tall(10), tall(12), tall(14), tall(15)]).toEqual([0.12, 0.12, KERB_LIP, KERB_LIP, KERB_LIP, 0.12])
    expect(tall(9.5)).toBeCloseTo((0.12 + KERB_LIP) / 2, 6)
  })
  it('keeps the gutter going past the drive', async () => {
    const p = new Pour(1e6)
    await kerbRun(p, at, 0, 30, 4, 0, { ...base, probe: (x, z) => (z > 0 && x > 10 && x < 16 ? { d: -1, who: -2 } : road(z)) })
    const xs = pts(p).filter((q) => q[2] > 3 && q[2] < 4.01).map((q) => q[0]).sort((a, b) => a - b)
    expect(Math.max(...xs.slice(1).map((x, i) => x - xs[i]))).toBeLessThan(1.3)
  })
  it('comes out the same in two pieces as in one, a corner near the cut and all', async () => {
    const probe = (x: number, z: number) => { const a = road(z), b = Math.abs(x - 40) - 5; return a.d < b ? a : { d: b, who: 9, gx: Math.sign(x - 40) || 1, gz: 0 } }
    const o = { ...base, probe, who: 3, corner: 4.5, kerbed: () => true, reach: [0, 40] as [number, number] }
    const whole = new Pour(1e6), cut = new Pour(1e6)
    await kerbRun(whole, at, 0, 40, 4, 0, o)
    for (const [a, b] of [[0, 33], [33, 40]]) await kerbRun(cut, at, a, b, 4, 0, o)
    const box = (p: Pour) => { const v = pts(p); return [0, 1, 2].flatMap((k) => [Math.min(...v.map((q) => q[k])), Math.max(...v.map((q) => q[k]))]) }
    box(cut).forEach((v, i) => expect(v).toBeCloseTo(box(whole)[i], 3))
    // and the curve is there, not a square end
    expect(Math.max(...pts(cut).map((q) => Math.abs(q[2])))).toBeGreaterThan(8)
  })
  it('eases out to a wider street that takes over', async () => {
    const p = new Pour(1e6)
    await kerbRun(p, at, 0, 30, 4, 0, { ...base, who: 3, kerbed: () => true, reach: [0, 30], probe: (x, z) => (x > 28 ? { d: Math.abs(z) - 5, who: 9, gx: 0, gz: Math.sign(z) || 1 } : road(z)) })
    const end = pts(p).filter((q) => q[0] > 29 && q[1] > 0.119)
    expect(Math.max(...end.map((q) => Math.abs(q[2])))).toBeGreaterThan(5)
  })
})

describe('the mouth of a drive', () => {
  it('is cut along the kerb, however the drive comes at it', () => {
    const pos = [0, 0, 0, 4, 0, 0, 0, 0, 4, 4, 0, 4], d = [-1, -2, 3, 2] // the street's edge runs across it aslant
    const idx = clipBy([0, 1, 2, 1, 3, 2], d, 0.1, [{ a: pos, n: 3 }])
    expect(idx.length % 3).toBe(0)
    expect(Math.min(...idx.map((i) => d[i]))).toBeCloseTo(0.1, 9)
    expect(pos.length / 3).toBe(d.length)
  })
  it('starts at the lip and is level with the drive further in', () => {
    expect(mouthRise(0.1, 0, 0.12, 0.018)).toBeCloseTo(KERB_LIP - 0.004, 6)
    expect(mouthRise(3, 0, 0.12, 0.018)).toBeCloseTo(0.018, 6)
    expect(wingAt(0.1, 3)).toBeCloseTo(1, 6)
    expect(wingAt(3, 3)).toBe(0)
  })
})
