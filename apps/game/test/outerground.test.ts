import { describe, expect, it } from 'vitest'
import { Anchor } from '@apex/engine/geo/wgs84'
import { RasterFrame } from '@apex/engine/geo/raster'
import { tileLattice } from '../src/lod/gridarrays'
import type { PyrTile } from '../src/lod/tiles'
import type { Manifest, PyrEntry, PyrIndex } from '../src/world/site'

;(globalThis as { location?: unknown }).location ??= { search: '' }
const { joinIndex, nearRows, tilePhoto, tileStem } = await import('../src/world/outerground')
const { PyramidSet } = await import('../src/lod/tiles')
const { dropCovered } = await import('../src/lod/pyramidstream')
const { SheetCover } = await import('../src/lod/sheetcover')
const { creditsFor, briefCredits } = await import('../src/world/attribution')

const entry = (z: number, x: number, y: number, more: Partial<PyrEntry> = {}) => ({ z, x, y, naip: true, ...more }) as PyrEntry
const index = (dir: string, list: PyrEntry[], more: Partial<PyrIndex> = {}) =>
  ({ scheme: 'geo-quadtree', format: 'pack-1', dir, zmin: Math.min(...list.map((e) => e.z)), zmax: Math.max(...list.map((e) => e.z)), list, ...more }) as PyrIndex
const own = index('pyr', [entry(10, 5, 5), entry(11, 10, 10), entry(11, 11, 10)], { texture: 'jpg', texture_ktx2: 'ktx2' })
const outer = index('outer', [entry(9, 2, 2), entry(10, 4, 5), entry(11, 11, 10, { edge: true })], { texture_ktx2: 'ktx2' })

describe('the ground past the map', () => {
  it('joins the map’s index: its edge tiles are taken from the outer world, the rest stays the map’s', () => {
    const ix = joinIndex(own, outer), of = (z: number, x: number, y: number) => ix.list.find((e) => e.z === z && e.x === x && e.y === y)!
    expect([ix.zmin, ix.zmax, ix.list.length]).toEqual([9, 11, 5])
    expect(tileStem(ix, of(11, 10, 10))).toBe('pyr/11/10_10')
    expect(tileStem(ix, of(11, 11, 10))).toBe('outer/11/11_10')
    expect([of(11, 11, 10).far, of(10, 4, 5).far, of(10, 5, 5).far]).toEqual([false, true, undefined])
    expect(own.list.every((e) => e.from === undefined)).toBe(true)
  })
  it('asks for no picture that is not there', () => {
    const ix = joinIndex(own, outer)
    expect(tilePhoto(ix, ix.list[0], true)).toEqual({ file: 'pyr/10/5_5.jpg', ktx2: 'pyr/10/5_5.ktx2' })
    const far = ix.list.find((e) => e.z === 9)!
    expect(tilePhoto(ix, far, true)).toEqual({ file: 'outer/9/2_2.ktx2', ktx2: 'outer/9/2_2.ktx2' })
    // no jpg beside it, and a page that cannot draw the other: nothing, and not a 404
    expect(tilePhoto(ix, far, false)).toBeNull()
    expect(tilePhoto(ix, { ...far, naip: false }, true)).toBeNull()
  })
  it('leaves the map’s own rectangle out, turned as it is', () => {
    const [u, v] = nearRows([10, 10], [30, 14], [8, 20])
    const at = (x: number, z: number) => [u[0] * x + u[1] * z + u[2], v[0] * x + v[1] * z + v[2]]
    for (const [p, q] of [[[10, 10], [0, 0]], [[30, 14], [1, 0]], [[8, 20], [0, 1]], [[28, 24], [1, 1]]]) at(p[0], p[1]).forEach((n, i) => expect(n).toBeCloseTo(q[i], 9))
  })
  it('credits what the bake says it used', () => {
    const m = { layers: { outer: { sources: [{ id: 'dem' }, { id: 's2' }, { id: 'cover' }] } } } as unknown as Manifest
    expect(creditsFor(m).map((c) => c.what)).toEqual(['Ground past the map', 'Ground past the map'])
    expect(briefCredits(m).lines.some((c) => /WorldCover/.test(c.brief!))).toBe(true)
    expect(creditsFor({ layers: {} } as unknown as Manifest)).toEqual([])
  })
})

describe('the stream of both', () => {
  it('reads the height of the drawn ground on a tile 300 km wide', () => {
    const anchor = new Anchor(-76.67, 39.0, 0)
    for (const [z, x, y] of [[6, 36, 18], [7, 71, 36], [8, 146, 72], [10, 587, 290]]) {
      const rf = new RasterFrame({ size: [112, 112], geo: tileLattice(z, x, y) }, anchor), p = [0, 0, 0]
      for (let u = 0.03; u < 1; u += 0.094) for (let v = 0.03; v < 1; v += 0.094) {
        rf.toEnu(u, v, 250, p)
        const g = rf.toGrid(p[0], p[1])
        expect(Math.abs(g[0] - u) + Math.abs(g[1] - v)).toBeLessThan(z < 8 ? 2e-3 : 4e-4)
        expect(Math.abs(rf.toEnuUp(g[0], g[1], 250) - p[2])).toBeLessThan(z < 8 ? 40 : 3)
      }
    }
  })
  it('drops nothing that what is missing would uncover', () => {
    // a parent whose child is on its way, and a child whose parent is
    expect(dropCovered(['9/2/2', '9/7/7'], [{ z: 11, x: 11, y: 10 }])).toEqual(['9/7/7'])
    expect(dropCovered(['11/11/10', '11/30/30'], [{ z: 9, x: 2, y: 2 }])).toEqual(['11/30/30'])
    expect(dropCovered(['9/2/2'], [])).toEqual(['9/2/2'])
  })
  it('says the same cover for one tile that came as for all of them', () => {
    const roots = [{ z: 2, x: 0, y: 0 }, { z: 2, x: 1, y: 0 }], held = [...roots, { z: 4, x: 5, y: 1 }]
    const a = new SheetCover(roots, 5), b = new SheetCover(roots, 5)
    a.set(roots); a.set(held, held[2]); b.set(held)
    expect([...a.cells]).toEqual([...b.cells])
    a.set(roots, held[2]); b.set(roots)
    expect([...a.cells]).toEqual([...b.cells])
  })
  it('stands on the overview inside the map, not on a tile a hundred kilometres wide', () => {
    const anchor = new Anchor(-76.67, 39.0, 0)
    const tile = (z: number, h: number): PyrTile => {
      const k = 2 ** z / 180, x = Math.floor((-76.67 + 180) * k), y = Math.floor((90 - 39.0) * k), geo = tileLattice(z, x, y), size: [number, number] = [4, 4]
      const rf = new RasterFrame({ size, geo }, anchor), e = [0, 0, 0], b = [Infinity, Infinity, -Infinity, -Infinity]
      for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { rf.toEnu(u, v, 0, e); b[0] = Math.min(b[0], e[0]); b[1] = Math.min(b[1], e[1]); b[2] = Math.max(b[2], e[0]); b[3] = Math.max(b[3], e[1]) }
      const dem = { layer: { file: '', res: 0, size, bbox: [0, 0, 0, 0], zmin: 0, zscale: 0.01, geo }, data: new Float32Array(16).fill(h), rf }
      return { z, x, y, dem, bare: null, chm: null, bounds: b, cx: 0, cy: 0, hasNaip: false, bytes: 0 } as unknown as PyrTile
    }
    const set = new PyramidSet(6, 14, () => 7, undefined, { z: 10, has: (x, y) => Math.hypot(x, y) < 1000 })
    set.add(tile(6, 100))
    expect(set.heightAt(0, 0)).toBe(7)
    expect(set.covers(0, 0)).toBe(false)
    expect(Math.abs(set.heightAt(1500, 0) - 100)).toBeLessThan(3)
    set.add(tile(12, 50))
    expect(Math.abs(set.heightAt(0, 0) - 50)).toBeLessThan(3)
    set.remove([...set.tiles.keys()].find((k) => k.startsWith('12/'))!)
    expect(set.heightAt(0, 0)).toBe(7)
  })
})
