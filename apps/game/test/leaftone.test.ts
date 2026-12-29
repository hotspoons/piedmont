import { describe, expect, it } from 'vitest'
import { leafTone } from '../src/flora/palette'
import { SPECIES } from '../src/flora/catalog'

const linear = (v: number) => ((v /= 255) <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))
const rgb = (h: number) => [(h >> 16) & 255, (h >> 8) & 255, h & 255]

describe('the colour of a leaf', () => {
  it('a summer crown gives back what a leaf does, and is no purer', () => {
    for (const s of Object.values(SPECIES)) {
      const c = s.colours.leaf.map((h) => leafTone(rgb(h)).map(linear)).reduce((a, v) => a.map((x, i) => x + v[i] / 4), [0, 0, 0])
      expect(c[1], s.id).toBeLessThan(0.16)
      expect(c[1], s.id).toBeGreaterThan(0.03)
      expect(c[2] / c[1], s.id).toBeGreaterThan(0.24)
    }
  })
  it('never brightens, and moves smoothly from green to turned', () => {
    let last: number[] | null = null
    for (let i = 0; i <= 60; i++) {
      const t = i / 60, c = [0x55 + (0xb7 - 0x55) * t, 0x74 + (0x60 - 0x74) * t, 0x36], o = leafTone(c)
      expect(o[1]).toBeLessThanOrEqual(c[1] + 1e-6)
      if (last) for (let k = 0; k < 3; k++) expect(Math.abs(o[k] - last[k])).toBeLessThan(9)
      last = o
    }
  })
})
