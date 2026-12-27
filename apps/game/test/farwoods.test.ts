import { describe, expect, it } from 'vitest'
import { FAR_LEVELS, levelSize, reachOf, woodsTile, type WoodsEnv } from '../src/world/farwoods'
import { blend, FarLand } from '../src/world/farland'
import { treesFromCanopy } from '../src/world/props'
import { KeepOut } from '../src/world/keepout'
import { chooseKind, STAND_PACK, type Chooser, type Kind } from '../src/flora/choose'

const kinds: Kind[] = [{ id: 'white-oak', habit: 'open', height: 20 }, { id: 'white-oak', habit: 'forest', height: 25 }, { id: 'red-maple', habit: 'open', height: 15 }]
const chooser: Chooser = { kinds, region: { forest: [['white-oak', 1]], street: [['red-maple', 1]], small: [['red-maple', 1]] }, table: null, forced: false }
// woods with a clearing, on a slope
const canopy = (x: number, y: number) => (Math.hypot(x - 60, y - 60) < 30 ? 0 : 12 + 6 * Math.sin(x / 17) * Math.cos(y / 23))
const ground = (x: number, y: number) => 0.1 * x + 0.05 * y
const env: WoodsEnv = { rule: { cellM: 6, minH: 3, density: 0.8, heightScale: 1 }, chooser, classAt: () => -1, mapped: null, land: { canopyAt: canopy, heightAt: ground } }
const key = (x: number, z: number) => `${x.toFixed(2)},${z.toFixed(2)}`

describe('the far woods', () => {
  it('are the same trees the near planter stands, in the same places and as tall', () => {
    const near = treesFromCanopy(new Float32Array(1), [1, 1], [0, 0, 240, 240], 240, ground, 5000, 3, () => false, undefined, { canopyAt: canopy, cellM: 6, radius: 400, centre: [120, 120] })
    while (near.pump(50)) { /* until the disc is whole */ }
    // decided or not is asked of the cell, wherever in it the question falls
    for (let x = 1; x < 240; x += 3.7) for (let y = 2; y < 240; y += 4.3) expect(near.decided(x, y)).toBe(true)
    const full = woodsTile(0, 0, FAR_LEVELS[0], { ...env, rule: { ...env.rule, density: 1 } })
    const mine = new Map<string, number>()
    for (const t of near.records) if (t.h > 0) mine.set(key(t.x, t.z), t.h)
    expect(full.n).toBeGreaterThan(1000)
    let same = 0
    for (let i = 0; i < full.n; i++) {
      const h = mine.get(key(full.at[i * 4], full.at[i * 4 + 2]))
      if (h !== undefined && Math.abs(h - full.at[i * 4 + 3] * kinds[Math.floor(full.inst[i * 4])].height) < 0.01) same++
    }
    expect(same).toBe(full.n)
  })
  it('thin alike whichever tile asks, and make the same tile twice', () => {
    const a = woodsTile(0, 0, FAR_LEVELS[0], env), b = woodsTile(0, 0, FAR_LEVELS[0], env), all = woodsTile(0, 0, FAR_LEVELS[0], { ...env, rule: { ...env.rule, density: 1 } })
    expect(a).toEqual(b)
    expect(a.n / all.n).toBeGreaterThan(0.75)
    expect(a.n / all.n).toBeLessThan(0.85)
  })
  it('leave a clearing clear at every level, and know how high they reach', () => {
    for (const L of FAR_LEVELS) {
      const t = woodsTile(0, 0, L, env)
      for (let i = 0; i < t.n; i++) {
        const [x, y, z, s] = t.at.subarray(i * 4, i * 4 + 4), row = Math.floor(t.inst[i * 4])
        expect(Math.hypot(x - 60, -z - 60)).toBeGreaterThan(24)
        expect(y).toBeGreaterThanOrEqual(t.lo - 1e-4)
        expect(y + s * kinds[row].height).toBeLessThanOrEqual(t.hi + 0.01)
        expect(t.inst[i * 4] - row).toBeLessThanOrEqual(STAND_PACK + 1e-6)
      }
    }
  })
  it('stand one tree for several, and it is one of them', () => {
    const fine = new Set<string>(), L0 = FAR_LEVELS[0], L1 = FAR_LEVELS[1], k = L1.cells / L0.cells
    let n = 0
    for (let y = 0; y < k; y++) for (let x = 0; x < k; x++) { const t = woodsTile(x, y, L0, env); n += t.n; for (let i = 0; i < t.n; i++) fine.add(key(t.at[i * 4], t.at[i * 4 + 2])) }
    const t = woodsTile(0, 0, L1, env)
    expect(t.n).toBeLessThan(n / 2)
    expect(t.n).toBeGreaterThan(n / 5)
    for (let i = 0; i < t.n; i++) expect(fine.has(key(t.at[i * 4], t.at[i * 4 + 2]))).toBe(true)
  })
  it('make a level’s tiles a whole number of the finer level’s, so no tree is on a seam', () => {
    for (let l = 1; l < FAR_LEVELS.length; l++) {
      expect(FAR_LEVELS[l].edge).toBeGreaterThan(FAR_LEVELS[l - 1].edge)
      expect(FAR_LEVELS[l].cells % FAR_LEVELS[l].stride).toBe(0)
    }
    expect(levelSize(FAR_LEVELS[0], 6)).toBe(240)
  })
  it('know how near and far a tile is', () => {
    expect(reachOf(0, 0, 100, 50, 50)).toEqual([0, Math.hypot(50, 50)])
    expect(reachOf(1, 0, 100, 50, 50)[0]).toBe(50)
    expect(reachOf(-1, 0, 100, 50, 0)[1]).toBeCloseTo(Math.hypot(150, 100))
  })
})

describe('which tree', () => {
  it('is the forest form in a stand and the open one alone', () => {
    const t = { x: 10, z: 20, h: 22 }
    expect(chooseKind({ ...t, kind: 'white-oak' }, true, -1, chooser)).toBe(0) // a surveyed tree keeps its open crown
    expect(chooseKind(t, true, -1, chooser)).toBe(1)
    expect(chooseKind(t, false, -1, chooser)).toBe(2)
  })
})

describe('the ground the worker reads', () => {
  it('blends a raster between pixel middles', () => {
    const d = new Float32Array([0, 10, 20, 30])
    expect(blend(d, 2, 2, 0.5, 0.5)).toBe(15)
    expect(blend(d, 2, 2, 0, 0)).toBe(0)
    expect(blend(d, 2, 2, 1, 1)).toBe(30)
  })
  it('reads the overview where there is no tile', async () => {
    const land = new FarLand({ anchor: null, dem: { data: new Float32Array([1, 2, 3, 4]), size: [2, 2], res: 10, bbox: [0, 0, 20, 20], geo: null }, chm: null, tiles: [] }, () => Promise.reject(new Error('none')))
    await land.ready(0, 0, 20, 20)
    expect(land.heightAt(10, 10)).toBe(2.5)
    expect(land.heightAt(5, 15)).toBe(1)
    expect(land.canopyAt(5, 5)).toBe(0)
  })
})

describe('where no tree stands', () => {
  const road = (x: number, half = 5, off = 0, band = 4) => [x, 0, 1, 0, half, off, band]
  it('is on a road, in a house, on a car park and in a stream', () => {
    const k = new KeepOut()
    k.roadM = 1.5
    k.wallM = 1
    k.addRoads(Float32Array.from([0, 5, 10, 15, 20].flatMap((x) => road(x))))
    k.addHomes([{ ring: [[100, 100], [110, 100], [110, 110], [100, 110]] }])
    k.addLots([{ ring: [[200, 100], [240, 100], [240, 140], [200, 140]] }])
    k.addWater([{ id: 'w', kind: 'stream', name: null, width_m: 6, culvert: false, length_m: 100, fall_m: 1, pts: [[300, 0], [300, 100]] } as never])
    expect(k.at(12, 6)).toBe(true) // 1 m off the edge
    expect(k.at(12, 8)).toBe(false)
    expect(k.at(105, 110.5)).toBe(true)
    expect(k.at(105, 112)).toBe(false)
    expect(k.at(220, 120)).toBe(true)
    expect(k.at(301, 50)).toBe(true)
    expect(k.at(305, 50)).toBe(false)
  })
  it('finds a wide road from outside its own cell, and takes new widths', () => {
    const k = new KeepOut()
    k.addRoads(Float32Array.from(road(0, 30)))
    expect(k.at(0, 28)).toBe(true)
    k.addRoads(Float32Array.from(road(0, 4)), true)
    expect(k.at(0, 28)).toBe(false)
  })
  it('is in a pond, and a surveyed tree does not stand there either', () => {
    const k = new KeepOut()
    k.addWater([], [{ id: 'p', ring: [[0, 0], [100, 0], [100, 100], [0, 100]] }])
    expect(k.at(50, 50)).toBe(true)
    expect(k.wet(50, 50)).toBe(true)
    expect(k.at(50, 0.4)).toBe(false) // its feet in the shallows
    const t = woodsTile(0, 0, FAR_LEVELS[0], { ...env, wet: (x) => x > 100 && x < 130 })
    expect(t.n).toBeGreaterThan(0)
    for (let i = 0; i < t.n; i++) expect(t.at[i * 4] > 100 && t.at[i * 4] < 130).toBe(false)
  })
  it('leaves the far woods out of it', () => {
    const t = woodsTile(0, 0, FAR_LEVELS[0], { ...env, keptOut: (x) => x > 100 && x < 130 })
    for (let i = 0; i < t.n; i++) expect(t.at[i * 4] > 100 && t.at[i * 4] < 130).toBe(false)
  })
})
