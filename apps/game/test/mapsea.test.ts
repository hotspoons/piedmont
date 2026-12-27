// The sea on the game's map: traced in the heights by the rule the game draws it by, on made ground and on real maps.
import { existsSync, readFileSync } from 'node:fs'
import { Anchor } from '@apex/engine/geo/wgs84'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import type { Cell, Mesh } from '../src/game/map/mapcells'
import { type Decode, type Heights, MapSea, type SeaManifest, wetMesh } from '../src/game/map/mapsea'
import { seaLine } from '../src/world/waterline'

const grid = (w: number, h: number, f: (c: number, r: number) => number): Heights => ({ w, h, z: Float32Array.from({ length: w * h }, (_, i) => f(i % w, Math.floor(i / w))) })
const inside = (m: Mesh, x: number, y: number): boolean => {
  const p = (k: number) => [m.v[m.i[k] * 3], m.v[m.i[k] * 3 + 1]]
  for (let k = 0; k < m.i.length; k += 3) {
    const [a, b, c] = [p(k), p(k + 1), p(k + 2)], s = (q: number[], r: number[]) => (r[0] - q[0]) * (y - q[1]) - (r[1] - q[1]) * (x - q[0])
    const [d, e, f] = [s(a, b), s(b, c), s(c, a)]
    if ((d >= 0 && e >= 0 && f >= 0) || (d <= 0 && e <= 0 && f <= 0)) return true
  }
  return false
}
const area = (m: Mesh): number => { let t = 0; for (let k = 0; k < m.i.length; k += 3) { const [a, b, c] = [m.i[k] * 3, m.i[k + 1] * 3, m.i[k + 2] * 3]; t += Math.abs((m.v[b] - m.v[a]) * (m.v[c + 1] - m.v[a + 1]) - (m.v[c] - m.v[a]) * (m.v[b + 1] - m.v[a + 1])) / 2 } return t }
const metres = (u: number, v: number) => [u * 100, 100 - v * 100] as const

describe('the waterline in a grid of heights', () => {
  it('puts the shore where the ground crosses the line, between the samples', () => {
    const m = wetMesh(grid(51, 51, (c) => (c - 20.5) * 0.1), 0, metres, 0, 0)
    expect(inside(m, 30, 50)).toBe(true)
    expect(inside(m, 45, 50)).toBe(false)
    // sample 20.5 of 51, between middles, is 41.2 m of 100
    expect(area(m)).toBeGreaterThan(41.0 * 100)
    expect(area(m)).toBeLessThan(41.6 * 100)
  })
  it('covers open water to the very edge in a few pieces, and dry ground not at all', () => {
    const m = wetMesh(grid(65, 65, () => -1), 0, metres, 0, 0)
    expect(m.i.length / 3).toBeLessThan(20)
    for (const [x, y] of [[0, 0], [100, 100], [50.1, 49.7], [99.9, 0.1]]) expect(inside(m, x, y)).toBe(true)
    expect(wetMesh(grid(65, 65, () => 3), 0, metres, 0, 0).i.length).toBe(0)
  })
  it('lets a pit of a few samples go, and keeps one that runs into the next tile', () => {
    const pit = (at: number) => wetMesh(grid(40, 40, (c, r) => (Math.abs(c - at) < 2 && Math.abs(r - 20) < 2 ? -1 : 5)), 0, metres, 0, 0)
    expect(pit(20).i.length).toBe(0)
    expect(pit(0).i.length).toBeGreaterThan(0)
  })
})

const DATA = new URL('../../../data/sites/', import.meta.url).pathname
const decode: Decode = async (png, c) => {
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true }), z = new Float32Array(info.width * info.height)
  for (let i = 0; i < z.length; i++) z[i] = (data[i * info.channels] * 256 + data[i * info.channels + 1]) * c.zscale + c.zmin
  return { w: info.width, h: info.height, z }
}
const get = async (url: string): Promise<ArrayBuffer> => { const b = readFileSync(url); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer }
const open = (slug: string) => { const m = JSON.parse(readFileSync(`${DATA}${slug}/web/manifest.json`, 'utf8')) as SeaManifest; return { m, sea: new MapSea(m, `${DATA}${slug}/web`) } }
const around = (x: number, y: number, r: number): [number, number, number, number] => [x - r, y - r, x + r, y + r]
const all = (sea: MapSea, keys: string[], level = 0): Promise<Cell[]> => Promise.all(keys.map((k) => sea.load(k, level, decode, get)))
const wetAt = (cells: Cell[], x: number, y: number): boolean => cells.some((c) => inside(c.fills, x - c.ox, y - c.oy))
const has = (slug: string) => existsSync(`${DATA}${slug}/web/manifest.json`)

describe('the sea on the maps there are', () => {
  it.skipIf(!has('annapolis-md'))('Annapolis: the river is water about the boat, from near and from far', async () => {
    const { m, sea } = open('annapolis-md')
    // the boat's x -237, z -643
    for (const scale of [1.2, 0.3, 0.05]) {
      const cells = await all(sea, sea.want(around(-237, 643, 200), scale, 0))
      for (const [dx, dy] of [[0, 0], [30, 0], [-30, 0], [0, 30], [0, -30]]) expect(wetAt(cells, -237 + dx, 643 + dy), `${scale}: ${dx}, ${dy}`).toBe(true)
    }
    const far = sea.want(m.bbox, 0.05, 0)
    expect(far.length).toBeGreaterThan(0)
    expect(far.length).toBeLessThanOrEqual(20)
    // and nothing of it outside the map, where the last heights go on for ever
    for (const c of await all(sea, far)) for (let i = 0; i < c.fills.v.length; i += 3) {
      expect(c.fills.v[i] + c.ox).toBeGreaterThan(m.bbox[0] - 200)
      expect(c.fills.v[i + 1] + c.oy).toBeLessThan(m.bbox[3] + 200)
    }
  }, 30000)
  it.skipIf(!has('dc-beltway'))('the Beltway: the Potomac at every distance, and the Capitol dry', async () => {
    const { m, sea } = open('dc-beltway'), a = m.frame.anchor!, an = new Anchor(a.lon, a.lat, a.h ?? 0)
    const river = an.toLocal(-77.039, 38.87, 0), hill = an.toLocal(-77.009, 38.89, 0)
    for (const scale of [1, 0.2, 0.02]) {
      const at = async (p: readonly number[]) => wetAt(await all(sea, sea.want(around(p[0], p[1], 150), scale, 0)), p[0], p[1])
      expect(await at(river), `river at ${scale}`).toBe(true)
      expect(await at(hill), `hill at ${scale}`).toBe(false)
    }
  }, 30000)
  it.skipIf(!has('patapsco-river-md'))('the Patapsco stands above the tide: nothing is asked for, until the sea is raised', () => {
    const { m, sea } = open('patapsco-river-md')
    expect(sea.want(m.bbox, 0.05, 0)).toEqual([])
    expect(sea.want(m.bbox, 0.05, 30).length).toBeGreaterThan(0)
  })
  it.skipIf(!has('crofton-world'))('Crofton: wet just where its ground is under the line', async () => {
    const { m, sea } = open('crofton-world'), keys = sea.want(m.bbox, 0.05, 0)
    expect(keys.length).toBeLessThanOrEqual(20)
    // at a flood, against the heights themselves
    const level = 32, some = sea.want(m.bbox, 0.02, level)
    let wet = 0, dry = 0, wrong = 0
    for (const k of some) {
      let g: Heights | null = null
      const cell = await sea.load(k, level, async (p, c) => { g = await decode(p, c); return { ...g, z: g.z.slice() } }, get)
      const h = g!, [x0, y0, x1, y1] = cell.box
      for (let i = 0; i < 60; i++) {
        const u = ((i * 37) % 97) / 97, v = ((i * 61) % 89) / 89, x = x0 + (x1 - x0) * u, y = y1 - (y1 - y0) * v
        if (x < m.bbox[0] + 100 || x > m.bbox[2] - 100 || y < m.bbox[1] + 100 || y > m.bbox[3] - 100) continue
        const z = h.z[Math.min(h.h - 1, Math.floor(v * h.h)) * h.w + Math.min(h.w - 1, Math.floor(u * h.w))]
        // the shore itself falls between samples, and a tile is not quite square to the site
        if (Math.abs(z - seaLine(level)) < 3) continue
        const is = wetAt([cell], x, y)
        if (z < seaLine(level)) wet++; else dry++
        if (is !== z < seaLine(level)) wrong++
      }
    }
    expect(wet).toBeGreaterThan(5)
    expect(dry).toBeGreaterThan(5)
    expect(wrong / (wet + dry)).toBeLessThan(0.05)
  }, 30000)
})
