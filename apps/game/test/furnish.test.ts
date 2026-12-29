// Furniture goes where furniture can go: inside the walls, off everything else, clear of the doors and
// the windows, and with a way through left for whoever comes in.
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { STYLE } from '../src/world/buildingstyle'
import type { P2, Stood } from '../src/world/interiors/doorplan'
import { furnish, tradeOf, type Thing } from '../src/world/interiors/furnish'
import { thingsMesh } from '../src/world/interiors/interiors'
import { planInterior, type Interior } from '../src/world/interiors/rooms'
import { MAKE, partsOf, type ThingKind } from '../src/world/interiors/things'

const rect = (w: number, d: number): P2[] => [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]]
const street: P2 = [0, -40]
const flat = () => 0
const house = (w = 14, d = 9): Stood => {
  const ring = rect(w, d), mass = { ring, height: 6, area: w * d, rect: { yaw_deg: 0, w, d }, base: 0.4, foot: -0.6, style: -1 }
  return { mass, house: { bd: { ring, height_m: 6, area_m2: w * d, rect: mass.rect, grounds: [0, 0, 0, 0], garage: { wall: 0, t: w - 3.5, w: 2.9 }, kind: 'house' }, base: 0.4, street }, street }
}
const styled = (style: number, w: number, d: number): Stood => ({ mass: { ring: rect(w, d), height: 5, area: w * d, base: 0.1, style }, street })
const inRing = (r: P2[], x: number, y: number) => {
  let hit = false
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i][1] > y !== r[j][1] > y && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) hit = !hit
  return hit
}
/** a point in a thing's frame, on the floor */
const at = (t: Thing, u: number, v: number): P2 => [t.at[0] + Math.cos(t.yaw) * u + Math.sin(t.yaw) * v, t.at[1] - Math.sin(t.yaw) * u + Math.cos(t.yaw) * v]
const covers = (t: Thing, x: number, y: number, pad = 0) => {
  const dx = x - t.at[0], dy = y - t.at[1], u = dx * Math.cos(t.yaw) - dy * Math.sin(t.yaw), v = dx * Math.sin(t.yaw) + dy * Math.cos(t.yaw)
  return Math.abs(u) < t.w / 2 + pad && v > -pad && v < t.d + pad
}
/** how much of a building's floor can be walked to from its doors, by somebody 0.5 m across, of what is bare */
function reached(it: Interior, things: Thing[]): number {
  let bare = 0, got = 0
  for (const [k, r] of it.rooms.entries()) {
    const S = 0.2, xs = r.ring.map((p) => p[0]), ys = r.ring.map((p) => p[1]), x0 = Math.min(...xs), y0 = Math.min(...ys)
    const other = it.rooms.filter((q, i) => i !== k && q.use === 'garage').map((q) => q.ring), solid = things.filter((t) => t.solid)
    const open = (i: number, j: number) => { const x = x0 + i * S, y = y0 + j * S; return inRing(r.ring, x, y) && !other.some((o) => inRing(o, x, y)) && !solid.some((t) => covers(t, x, y, 0.25)) }
    const all = new Set<string>()
    for (let i = 0; i * S < Math.max(...xs) - x0; i++) for (let j = 0; j * S < Math.max(...ys) - y0; j++) if (open(i, j)) all.add(`${i},${j}`)
    const seen = new Set<string>(), go: [number, number][] = []
    for (const d of it.doors) if (d.room === k) go.push([Math.round((d.at[0] - Math.sin(d.yaw) * 0.8 - x0) / S), Math.round((d.at[1] - Math.cos(d.yaw) * 0.8 - y0) / S)])
    expect(go.length).toBeGreaterThan(0)
    for (const g of go) expect(all.has(`${g[0]},${g[1]}`), 'the doorway is clear').toBe(true)
    while (go.length) { const [i, j] = go.pop()!, key = `${i},${j}`; if (seen.has(key) || !all.has(key)) continue; seen.add(key); go.push([i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]) }
    bare += all.size; got += seen.size
  }
  return got / bare
}

const places: [string, Stood, string[]][] = [
  ['house', house(), []], ['small house', house(10, 7), []], ['big house', house(26, 16), []],
  ['shop nobody named', styled(STYLE.retail, 18, 12), []], ['grocery', styled(STYLE.retail, 30, 24), ['shop=supermarket']],
  ['clothes', styled(STYLE.retail, 16, 12), ['shop=clothes']], ['cafe', styled(STYLE.retail, 14, 10), ['amenity=cafe']], ['pub', styled(STYLE.retail, 14, 12), ['amenity=pub']],
  ['hairdresser', styled(STYLE.retail, 12, 10), ['shop=hairdresser']], ['bank', styled(STYLE.classical, 24, 16), ['amenity=bank']], ['bakery', styled(STYLE.retail, 9, 9), ['shop=bakery']],
  ['hardware', styled(STYLE.retail, 20, 16), ['shop=hardware']], ['warehouse', styled(STYLE.shed, 40, 30), []], ['shed', { mass: { ring: rect(6, 7), height: 3.2, area: 42, base: 0.1, style: -1 }, street }, []],
]

describe('a furnished building', () => {
  it.each(places)('%s: inside its walls, off each other, off the doors and windows, and can be walked about in', (_n, b, kinds) => {
    const it = planInterior(b, flat)!
    let most = 0
    for (let seed = 1; seed < 9; seed++) {
      const things = furnish(it, seed * 7.3, { kinds })
      most = Math.max(most, things.length)
      expect(things.length).toBeLessThanOrEqual(150)
      for (const [i, t] of things.entries()) {
        const room = it.rooms.find((r) => inRing(r.ring, ...at(t, 0, t.d / 2)))
        expect(room, t.what).toBeTruthy()
        if (!t.solid) continue
        for (const u of [-0.49, 0, 0.49]) for (const v of [0.02, 0.5, 0.98]) expect(it.rooms.some((r) => inRing(r.ring, ...at(t, u * t.w, v * t.d))), `${t.what} in the wall`).toBe(true)
        for (const o of things.slice(0, i)) if (o.solid) for (const u of [-0.48, 0, 0.48]) for (const v of [0.03, 0.5, 0.97]) expect(covers(o, ...at(t, u * t.w, v * t.d)), `${t.what} in ${o.what}`).toBe(false)
        for (const w of it.windows) if (Math.hypot(w.at[0] - t.at[0], w.at[1] - t.at[1]) < 0.3) expect(t.z + t.h, `${t.what} over a window`).toBeLessThan(w.z + 0.1)
      }
      expect(reached(it, things)).toBeGreaterThan(0.85)
    }
    expect(most).toBeGreaterThan(2)
  })
  it('the same on every load, and not the same next door', () => {
    const it = planInterior(house(), flat)!
    expect(furnish(it, 5)).toEqual(furnish(it, 5))
    expect(furnish(it, 5)).not.toEqual(furnish(it, 6))
  })
  it('a house has what a house has, and a garage still takes the car', () => {
    const it = planInterior(house(), flat)!, whats = new Set(furnish(it, 12).map((t) => t.what))
    for (const w of ['sofa', 'kitchen', 'dining', 'telly']) expect(whats.has(w as ThingKind), w).toBe(true)
    const d = it.doors.find((q) => q.garage)!
    for (let s = 1; s < 30; s++) for (const t of furnish(it, s)) if (t.solid) for (let v = 0.4; v < 4.9; v += 0.3) for (const u of [-1, 0, 1]) expect(covers(t, d.at[0] - Math.cos(d.yaw) * u - Math.sin(d.yaw) * v, d.at[1] + Math.sin(d.yaw) * u - Math.cos(d.yaw) * v), t.what).toBe(false)
  })
  it('a bigger house has more in it, and no great bare floor', () => {
    const n = [house(12, 8), house(18, 12), house(26, 16)].map((b) => { const it = planInterior(b, flat)!; return furnish(it, 5).filter((t) => t.solid).length })
    expect(n[1]).toBeGreaterThan(n[0])
    expect(n[2]).toBeGreaterThan(n[1] + 6)
    const it2 = planInterior(house(26, 16), flat)!, r = it2.rooms.find((q) => q.use === 'home')!, things = furnish(it2, 5).filter((t) => t.solid)
    let far = 0
    for (let x = -12; x <= 12; x++) for (let y = -7; y <= 7; y++) if (inRing(r.ring, x, y)) far = Math.max(far, Math.min(...things.map((t) => Math.hypot(t.at[0] - x, t.at[1] - y))))
    expect(far).toBeLessThan(8)
  })
  it('the trade is the map’s, never made up', () => {
    expect([[], ['highway=bus_stop'], ['shop=bakery'], ['tourism=hotel', 'amenity=pub'], ['shop=books'], ['office=lawyer']].map(tradeOf)).toEqual(['plain', 'plain', 'food', 'bar', 'goods', 'desk'])
  })
})

it('every piece stays in the place it was given, within a hand, and faces outward', () => {
  const size: Partial<Record<ThingKind, [number, number, number]>> = { tableset: [1.5, 1.9, 0.75], dining: [1.5, 0.9, 0.75], barcounter: [3, 1.9, 1.05], rack: [2.7, 1.1, 3.4] }
  for (const what of Object.keys(MAKE) as ThingKind[]) for (const seed of [0.1, 0.5, 0.9]) {
    const [w, d, h] = size[what] ?? [1.2, 0.6, 1.5]
    for (const p of partsOf(what, w, d, h, seed)) {
      expect(p.u0, what).toBeGreaterThan(-w / 2 - 0.12)
      expect(p.u1, what).toBeLessThan(w / 2 + 0.12)
      expect(p.z0, what).toBeGreaterThanOrEqual(-0.01)
    }
  }
  const t: Thing = { what: 'chest', at: [3, 4], z: 1, yaw: 0.7, w: 1, d: 0.5, h: 0.8, seed: 0.3, solid: true }
  const g = thingsMesh([t], new THREE.MeshBasicMaterial()).geometry, p = g.getAttribute('position'), n = g.getAttribute('normal')
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()], q = new THREE.Vector3()
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2)
    expect(b.sub(a).cross(c.sub(a)).normalize().dot(q.fromBufferAttribute(n, i))).toBeCloseTo(1, 3)
  }
})
