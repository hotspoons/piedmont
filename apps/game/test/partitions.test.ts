// The rooms upstairs in a house: every one can be walked into, none is cut through a window, and what is
// put in them stands inside one and out of its doorway.
import { describe, expect, it } from 'vitest'
import type { Stood } from '../src/world/interiors/doorplan'
import { furnish } from '../src/world/interiors/furnish'
import { DOORWAY, PARTITION, pieces } from '../src/world/interiors/partitions'
import { lampSpots, planInterior, shellOf, solidsOf, type Interior, type Room, type Solid } from '../src/world/interiors/rooms'
import { onStair } from '../src/world/interiors/stairs'
import type { MassInput } from '../src/world/massing'
import { inRing } from '../src/world/footprintmask'

type P2 = [number, number]
const flat = () => 0, street: P2 = [0, -30]
const area = (r: P2[]) => Math.abs(r.reduce((s, a, i) => { const c = r[(i + 1) % r.length]; return s + a[0] * c[1] - c[0] * a[1] }, 0)) / 2
const turned = (r: P2[], a: number): P2[] => r.map(([x, y]) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)])
const house = (ring: P2[], w: number, d: number, height = 8, yaw = 0): Stood => {
  const mass: MassInput = { ring, height, area: area(ring), rect: { yaw_deg: (yaw * 180) / Math.PI, w, d }, base: 0.4, foot: -0.6, style: -1 }
  return { mass, house: { bd: { ring, height_m: height, area_m2: mass.area, rect: mass.rect, grounds: ring.map(() => 0), garage: null, kind: 'house' }, base: mass.base, street }, street }
}
const box = (w: number, d: number, x = 0, y = 0): P2[] => [[x - w / 2, y - d / 2], [x + w / 2, y - d / 2], [x + w / 2, y + d / 2], [x - w / 2, y + d / 2]]
const ell = (w: number, d: number, a: number, b: number): P2[] => [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2 - b], [w / 2 - a, d / 2 - b], [w / 2 - a, d / 2], [-w / 2, d / 2]]

const homes: [string, Stood][] = []
for (const w of [6, 8, 10, 12, 14, 17]) for (const d of [7, 9, 11, 14]) homes.push([`${w} by ${d}`, house(box(w, d), w, d)])
for (const a of [0.3, 1.1, 2.4]) homes.push([`turned ${a}`, house(turned(box(13, 9), a), 13, 9, 8, a)])
homes.push(['an L', house(ell(15, 12, 6, 4), 15, 12)], ['a wide L', house(ell(18, 11, 9, 4.5), 18, 11)], ['three floors', house(box(12, 10), 12, 10, 11.5)])

// fifteen real ones, wings and notches and all, about their middles
const REAL: P2[][] = [
  [[-9.7,5.7],[-4.3,1.8],[-3.5,2.9],[-1.6,1.6],[-6.9,-5.7],[0.5,-11.0],[4.9,-5.1],[5.8,-5.7],[9.7,-0.3],[-5.8,11.0]],
  [[-9.7,2.3],[-5.8,-0.3],[-4.6,1.6],[-0.2,-1.3],[-1.6,-3.5],[-2.8,-2.6],[-6.5,-8.1],[-1.2,-11.7],[9.7,4.5],[4.4,8.0],[3.8,7.1],[-3.0,11.7]],
  [[2.8,-1.9],[7.6,-0.6],[5.6,7.0],[-7.6,3.4],[-4.9,-7.0],[3.6,-4.7]],
  [[-1.6,6.1],[-2.5,8.5],[-10.4,5.2],[-4.5,-9.1],[1.5,-6.6],[-0.2,-2.4],[6.5,0.8],[8.3,-0.1],[9.8,0.7],[10.4,2.0],[7.3,9.1]],
  [[0.7,-8.2],[0.4,-7.1],[10.9,-3.9],[7.4,8.1],[-3.1,5.0],[-4.6,10.1],[-10.9,8.2],[-5.4,-10.1]],
  [[-1.2,3.7],[-2.4,10.0],[-8.6,8.9],[-5.3,-10.0],[1.2,-8.9],[1.0,-7.9],[8.6,-6.4],[6.8,3.1],[-1.9,1.5],[-2.4,3.5]],
  [[-9.8,0.1],[-0.7,-11.2],[7.0,-5.6],[2.5,0.6],[9.8,5.8],[5.9,11.2]],
  [[1.4,4.6],[5.0,7.1],[2.8,10.3],[-7.4,2.9],[-4.5,-1.4],[-6.7,-2.9],[-1.7,-10.3],[7.4,-4.2]],
  [[-6.9,9.3],[-7.2,1.9],[-3.1,1.8],[-3.5,-8.9],[7.1,-9.3],[7.2,-5.5],[5.8,-5.5],[6.4,8.8]],
  [[-6.1,6.0],[-2.3,-0.9],[-9.9,-5.1],[-6.8,-10.6],[9.9,-1.4],[6.9,4.1],[5.9,3.6],[2.1,10.6]],
  [[-11.9,1.1],[-9.1,-4.2],[-2.2,-0.6],[-1.0,-2.9],[-3.4,-4.1],[-0.9,-9.0],[11.9,-2.4],[7.8,5.5],[5.6,4.3],[3.2,9.0]],
  [[2.8,1.6],[7.6,3.6],[4.9,10.1],[0.2,8.1],[0.6,7.2],[-7.3,4.0],[-5.2,-1.1],[-7.6,-2.0],[-4.3,-10.1],[5.8,-5.9]],
  [[-8.0,3.4],[-0.6,-8.7],[8.0,-3.4],[-0.0,8.7]],
  [[-8.8,7.3],[-5.9,-1.2],[-8.3,-2.1],[-5.0,-10.1],[8.8,-4.5],[6.4,1.2],[2.2,-0.5],[-1.7,10.1]],
  [[-9.0,2.4],[-7.0,0.7],[-9.6,-2.5],[-0.8,-9.9],[9.6,3.2],[3.1,8.8],[1.3,6.6],[-2.7,9.9]],
]
for (const [i, r] of REAL.entries()) {
  const xs = r.map((v) => v[0]), ys = r.map((v) => v[1])
  homes.push([`real ${i}`, house(r, Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))])
}

const divided = (it: Interior) => it.rooms.filter((r): r is Room & { split: NonNullable<Room['split']> } => !!r.split)
const stuck = (l: Solid[], x: number, y: number, z: number, wide = 0.28) => l.some((s) => {
  const dx = x - s.x, dy = y - s.y, c = Math.cos(s.yaw), n = Math.sin(s.yaw)
  const u = Math.max(0, Math.abs(dx * c + dy * n) - s.hx), v = Math.max(0, Math.abs(-dx * n + dy * c) - s.hy)
  return z + 1.8 > s.z0 && z + 0.46 < s.z1 && Math.hypot(u, v) < wide
})

describe('the rooms upstairs', () => {
  it('most houses with stairs have them, with a bedroom or more and a landing', () => {
    let up = 0, split = 0, bath = 0
    for (const [, b] of homes) {
      const it = planInterior(b, flat)!, over = it.rooms.filter((r) => r.use === 'upstairs')
      if (!over.length) continue
      up++
      const parts = divided(it)[0]?.split.parts.map((p) => p.kind) ?? []
      if (parts.length) { split++; expect(parts).toContain('bedroom'); expect(parts).toContain('landing') }
      if (parts.includes('bath')) bath++
    }
    expect(up).toBeGreaterThan(20)
    expect(split / up).toBeGreaterThan(0.9)
    expect(bath / split).toBeGreaterThan(0.6)
  })

  it.each(homes)('%s: from the head of the stairs into every room, past the walls and the furniture', (_n, b) => {
    const it = planInterior(b, flat)!, solid = solidsOf(b, it), things = furnish(it, 7.3)
    for (const r of divided(it)) {
      const k = it.rooms.indexOf(r), s = it.stairs.find((q) => q.to === k)!, G = 0.12, z = r.floor
      const all = [...solid, ...things.filter((t) => t.solid && Math.abs(t.z - z) < 0.01).map((t): Solid => ({ x: t.at[0] + (Math.sin(t.yaw) * t.d) / 2, y: t.at[1] + (Math.cos(t.yaw) * t.d) / 2, hx: t.w / 2, hy: t.d / 2, z0: z, z1: z + t.h, yaw: -t.yaw }))]
      const seen = new Set<string>(), start = onStair(s, 0, s.run + 0.5), line: P2[] = [[0, 0]], at = (i: number, j: number): P2 => [start[0] + i * G, start[1] + j * G]
      seen.add('0,0')
      while (line.length) {
        const [i, j] = line.pop()!
        for (const [a, c] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const key = `${i + a},${j + c}`, p = at(i + a, j + c)
          if (seen.has(key) || !inRing(r.ring, p[0], p[1]) || stuck(all, p[0], p[1], z)) continue
          seen.add(key)
          line.push([i + a, j + c])
        }
      }
      const got = [...seen].map((q) => at(...(q.split(',').map(Number) as P2)))
      for (const p of r.split.parts) expect(got.filter((q) => inRing(p.ring, q[0], q[1])).length * G * G, `${p.kind} of ${area(p.ring).toFixed(0)} m2`).toBeGreaterThan(p.kind === 'bedroom' ? 1.2 : 0.2)
    }
  })

  it.each(homes)('%s: no wall ends in a window, and the walls are inside the house', (_n, b) => {
    const it = planInterior(b, flat)!
    for (const r of divided(it)) for (const w of r.split.walls) {
      const l = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]), ux = (w.b[0] - w.a[0]) / l, uy = (w.b[1] - w.a[1]) / l
      expect(inRing(r.ring, (w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2)).toBe(true)
      for (const d of w.doors) { expect(d).toBeGreaterThan(DOORWAY.w / 2); expect(d).toBeLessThan(l - DOORWAY.w / 2) }
      expect(pieces(w).reduce((s, q) => s + Math.hypot(q.b[0] - q.a[0], q.b[1] - q.a[1]), 0)).toBeCloseTo(l, 1)
      let bad = 0
      for (const v of it.windows) if (it.rooms[v.room] === r) for (const e of [w.a, w.b]) {
        const dx = e[0] - v.at[0], dy = e[1] - v.at[1], along = Math.abs(dx * Math.cos(v.yaw) - dy * Math.sin(v.yaw)), off = Math.abs(dx * Math.sin(v.yaw) + dy * Math.cos(v.yaw))
        if (off < 0.4 && along < v.w / 2 && Math.abs(ux * Math.sin(v.yaw) + uy * Math.cos(v.yaw)) > 0.7) bad++
      }
      expect(bad).toBe(0)
    }
  })

  it('beds are in bedrooms, the bath is in the bathroom, and nothing stands in a wall', () => {
    let beds = 0, baths = 0
    for (const [, b] of homes) {
      const it = planInterior(b, flat)!, things = furnish(it, 3.1)
      for (const r of divided(it)) for (const t of things.filter((q) => Math.abs(q.z - r.floor) < 1.5 && q.z >= r.floor)) {
        const mid: P2 = [t.at[0] + (Math.sin(t.yaw) * t.d) / 2, t.at[1] + (Math.cos(t.yaw) * t.d) / 2]
        const part = r.split.parts.find((p) => inRing(p.ring, mid[0], mid[1]))
        expect(part, t.what).toBeDefined()
        if (t.what === 'bed') { beds++; expect(part!.kind).toBe('bedroom') }
        if (t.what === 'bath') { baths++; expect(part!.kind).toBe('bath') }
        for (const u of [-0.48, 0.48]) for (const v of [0.02, 0.98]) {
          const c = Math.cos(t.yaw), n = Math.sin(t.yaw), x = t.at[0] + c * u * t.w + n * v * t.d, y = t.at[1] - n * u * t.w + c * v * t.d
          expect(inRing(part!.ring, x, y), `${t.what} at ${x.toFixed(1)}, ${y.toFixed(1)}`).toBe(true)
        }
      }
    }
    expect(beds).toBeGreaterThan(40)
    expect(baths).toBeGreaterThan(8)
  })

  it('every part has a lamp, and the walls are drawn on both sides', () => {
    const it = planInterior(homes.find((h) => h[0] === '14 by 9')![1], flat)!, r = divided(it)[0]
    for (const p of r.split.parts) expect(lampSpots(r).some((l) => inRing(p.ring, l[0], l[1])), p.kind).toBe(true)
    const { split: _, ...open } = r, was = shellOf({ ...it, rooms: it.rooms.map((q) => (q === r ? open : q)) }, flat).faces.length
    expect(shellOf(it, flat).faces.length).toBeGreaterThan(was + r.split.walls.length * 4)
    expect(PARTITION).toBeLessThan(0.2)
  })
})
