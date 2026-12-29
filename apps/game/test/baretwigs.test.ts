import { describe, expect, it } from 'vitest'
import { bareMips, type Level } from '../src/flora/mips'

describe('bare twigs at a distance', () => {
  it('cover the same share of the sky at every size, however thin the line', () => {
    const size = 64, drawn = new Uint8Array(size * size * 4)
    for (let y = 0; y < size; y++) drawn[(y * size + ((y * 0.6) | 0)) * 4 + 3] = 255
    const chain: Level[] = []
    for (let w = size; w >= 1; w >>= 1) chain.push({ data: new Uint8Array(w * w * 4).fill(7), width: w, height: w })
    bareMips(drawn, chain)
    for (const { data, width } of chain) {
      let sum = 0
      for (let i = 3; i < data.length; i += 4) sum += data[i]
      expect(sum / (width * width) / 255).toBeCloseTo(1 / 64, 1.7)
      // the sheet's other channels are not its business
      expect(data[0]).toBe(7)
    }
  })
})
