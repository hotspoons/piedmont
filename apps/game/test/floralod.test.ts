// The rules the seamless hand-over rests on, and that the buffers behind them always hold enough.
import { describe, expect, it } from 'vitest'
import { BY_ID } from '../src/flora/catalog'
import { boxSees, bucketFor, BUCKETS, CARD, EDGE, FADE_S, fadeShare, HYSTERESIS, keepAt, lodView, MESH, noteShadowBox, plantHash, SHADE, shadowKeep, stepFade, SWAP, tierFor, TIERS, WOOD } from '../src/flora/lodmath'
import { growPlant, SHRUB_DETAIL } from '../src/flora/treegen'

describe('bark', () => {
  // the order was once reversed: every trunk drew the inside of its far wall, lit as the far side
  it('faces outward, in the full rings and in the coarse ones', () => {
    for (const id of ['white-oak', 'spruce', 'river-birch', 'sabal-palm']) {
      const s = BY_ID.get(id)!, g = growPlant(s.form, s.twig.card, 3).wood, P = g.getAttribute('position'), N = g.getAttribute('normal'), I = g.getIndex()!
      const at = (i: number) => [P.getX(i), P.getY(i), P.getZ(i)]
      let out = 0, n = 0
      for (let i = 0; i < I.count; i += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => at(I.getX(i + k))), u = b.map((v, k) => v - a[k]), w = c.map((v, k) => v - a[k]), j = I.getX(i)
        const f = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]
        if (Math.hypot(...f) < 1e-9) continue
        n++
        if (f[0] * N.getX(j) + f[1] * N.getY(j) + f[2] * N.getZ(j) > 0) out++
      }
      expect(out / n, id).toBeGreaterThan(0.98)
    }
  })
})

describe('plant detail', () => {
  it('never jumps: 1 % of distance moves nothing by more than a few percent', () => {
    for (let p = 5; p < 200; p *= 1.01) for (const f of [keepAt, shadowKeep]) expect(Math.abs(f(p * 1.01) - f(p))).toBeLessThan(0.06)
  })
  it('a tree is wholly a mesh or wholly a card half a second after the eye stops, wherever it stops', () => {
    for (let p = 5; p < 40; p *= 1.01) for (const from of [CARD, MESH]) {
      const s = stepFade(from, p, 20)
      expect(stepFade(s, p, 20 + FADE_S)).toBe(s)
      expect([0, 1]).toContain(fadeShare(s, 20 + FADE_S + 1e-9))
    }
  })
  it('a hand-over never jumps, even one that turns back half-way', () => {
    let s: number = CARD, was = 0
    for (let k = 0; k < 400; k++) {
      const now = 20 + k / 60, p = SWAP * (1 + 0.3 * Math.sin(k / 9))
      s = stepFade(s, p, now)
      const share = fadeShare(s, now)
      expect(Math.abs(share - was)).toBeLessThan(0.06)
      was = share
    }
  })
  it('a wobble inside the hysteresis changes nothing', () => {
    for (const from of [CARD, MESH]) for (const k of [-0.9, 0.9]) expect(stepFade(from, SWAP * (1 + k * HYSTERESIS), 20)).toBe(from)
  })
  it('a bucket holds every card still on show, and the last one is used', () => {
    for (let p = 5; p < 200; p *= 1.01) for (const k of [keepAt(p), shadowKeep(p)]) expect(BUCKETS[bucketFor(k)]).toBeGreaterThanOrEqual(Math.min(1, k * (1 + EDGE)))
    expect(bucketFor(SHADE.least)).toBe(BUCKETS.length - 1)
  })
  it('a tier holds every card and every twig still on show', () => {
    for (let p = 5; p < 200; p *= 1.01) {
      const [leaf, wood] = TIERS[tierFor(p)]
      expect(BUCKETS[leaf]).toBeGreaterThanOrEqual(Math.min(1, keepAt(p) * (1 + EDGE)))
      expect(BUCKETS[wood]).toBeGreaterThanOrEqual(Math.min(1, keepAt(p, WOOD) * (1 + EDGE)))
    }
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
  it('is still found when the eye has moved on since the box was drawn', () => {
    const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], was = lodView.x
    noteShadowBox(0, identity, 16)
    expect(boxSees(0, 26, 0, 0, 10, 2)).toBe(false)
    // 5 m a frame is 150 m/s at 30 frames: the box is about to be drawn that much further on
    lodView.x = was + 5
    expect(boxSees(0, 26, 0, 0, 10, 2)).toBe(true)
    lodView.x = was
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
      expect(a.castStart + a.castPrefix[k]).toBeLessThanOrEqual(a.wood.index!.count)
      expect(a.castPrefix[k]).toBeLessThanOrEqual(a.woodPrefix[k])
      if (k) { expect(a.leafPrefix[k]).toBeLessThan(a.leafPrefix[k - 1]); expect(a.woodPrefix[k]).toBeLessThan(a.woodPrefix[k - 1]) }
    })
    const n = a.wood.getAttribute('position').count
    for (const i of a.wood.index!.array as Uint32Array) if (i >= n) throw new Error('index past the vertices')
  })
  it('a shrub is cheap wood', () => { expect(growPlant({ ...s.form, height: 2, trunk: 0.02, crown: 1 }, 0.4, 3, SHRUB_DETAIL).woodPrefix[0] / 3).toBeLessThan(2500) })
})
