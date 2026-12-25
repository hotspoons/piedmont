// The rules the seamless hand-over rests on, and that the buffers behind them always hold enough.
import { describe, expect, it } from 'vitest'
import { BY_ID } from '../src/flora/catalog'
import { boxSees, bucketFor, BUCKETS, EDGE, keepAt, LOD, meshShare, noteShadowBox, plantHash, shadowKeep, shadowShare } from '../src/flora/lodmath'
import { growPlant, SHRUB_DETAIL } from '../src/flora/treegen'

describe('plant detail', () => {
  it('never jumps: 1 % of distance moves nothing by more than a few percent', () => {
    for (let p = 5; p < 200; p *= 1.01) for (const f of [keepAt, meshShare, shadowShare, shadowKeep]) expect(Math.abs(f(p * 1.01) - f(p))).toBeLessThan(0.06)
  })
  it('a bucket holds every card still on show, and the last one is used', () => {
    for (let p = 5; p < 200; p *= 1.01) for (const k of [keepAt(p), shadowKeep(p)]) expect(BUCKETS[bucketFor(k)]).toBeGreaterThanOrEqual(Math.min(1, k * (1 + EDGE)))
    expect(bucketFor(LOD.least)).toBe(BUCKETS.length - 1)
  })
  it('spreads neighbours', () => {
    const h = Array.from({ length: 500 }, (_, i) => plantHash(i * 6.1, i * 2.3))
    expect(Math.min(...h)).toBeLessThan(0.05)
    expect(Math.max(...h)).toBeGreaterThan(0.95)
  })
  it('a sun box keeps a tall tree whose foot is outside it', () => {
    const c = Math.SQRT1_2
    // light from 45 degrees up in +z: x across, up the picture is (0, c, -c)
    noteShadowBox(0, [1, 0, 0, 0, 0, c, -c, 0, 0, c, c, 0, 0, 0, 0, 1], 16)
    expect(boxSees(0, 0, 0, 40, 25, 4)).toBe(true)
    expect(boxSees(0, 0, 0, 40, 1, 1)).toBe(false)
    expect(boxSees(0, 60, 0, 0, 25, 4)).toBe(false)
  })
})

describe('grown plants', () => {
  const s = BY_ID.get('white-oak')!
  const a = growPlant(s.form, s.twig.card, 7, 0.4), b = growPlant(s.form, s.twig.card, 7, 0.4)
  it('the same seed grows the same tree', () => {
    expect(a.leaves.getAttribute('position').array).toEqual(b.leaves.getAttribute('position').array)
    expect(a.wood.index!.count).toBe(b.wood.index!.count)
  })
  it('prefixes shrink and stay inside the index', () => {
    BUCKETS.forEach((_, k) => {
      expect(a.woodStart[k] + a.woodPrefix[k]).toBeLessThanOrEqual(a.wood.index!.count)
      if (k) { expect(a.leafPrefix[k]).toBeLessThan(a.leafPrefix[k - 1]); expect(a.woodPrefix[k]).toBeLessThan(a.woodPrefix[k - 1]) }
    })
    const n = a.wood.getAttribute('position').count
    for (const i of a.wood.index!.array as Uint32Array) if (i >= n) throw new Error('index past the vertices')
  })
  it('a shrub is cheap wood', () => { expect(growPlant({ ...s.form, height: 2, trunk: 0.02, crown: 1 }, 0.4, 3, SHRUB_DETAIL).woodPrefix[0] / 3).toBeLessThan(2500) })
})
