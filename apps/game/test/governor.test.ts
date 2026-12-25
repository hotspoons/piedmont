// game/session/governor.ts: the level a machine starts at, and holding its frame rate.
import { describe, expect, it } from 'vitest'
import { Governor, MIN_SCALE, startingDetail } from '../src/game/session/governor'

/** a machine whose frame costs `full` ms at full resolution, on a 60 Hz display */
const run = (g: Governor, seconds: number, full: (t: number) => number) => {
  let t = 0
  while (t < seconds) {
    const ms = Math.ceil((full(t) * (0.25 + 0.75 * g.scale * g.scale)) / 16.667 - 1e-6) * 16.667
    g.frame(ms)
    t += ms / 1000
  }
}

describe('startingDetail', () => {
  it('knows a phone from a workstation', () => {
    expect(startingDetail({ coarse: true, short: 390, gpu: 'Apple GPU' })).toBe('low')
    expect(startingDetail({ coarse: true, short: 820, gpu: 'Apple GPU' })).toBe('medium')
    expect(startingDetail({ coarse: false, short: 1117, gpu: 'ANGLE (Apple, ANGLE Metal Renderer: Apple M4 Pro, Unspecified Version)' })).toBe('ultra')
    expect(startingDetail({ coarse: false, short: 900, gpu: 'ANGLE (Intel, Intel(R) UHD Graphics 620)' })).toBe('medium')
    expect(startingDetail({ coarse: false, short: 900, gpu: '' })).toBe('high')
  })
})

describe('Governor', () => {
  it('leaves a machine with room alone', () => {
    const g = new Governor()
    run(g, 60, () => 9)
    expect(g.scale).toBe(1)
    expect(g.wantsLower).toBe(false)
  })
  it('gives up resolution until the frame fits, then stays put', () => {
    const g = new Governor()
    run(g, 30, () => 24)
    expect(g.scale).toBeLessThan(0.85)
    expect(g.scale).toBeGreaterThan(MIN_SCALE)
    let moves = 0
    let last = g.scale
    let t = 0
    while (t < 300) { run(g, 1, () => 24); t++; if (g.scale !== last) { moves++; last = g.scale } }
    // it tries a step up now and then, each time waiting longer
    expect(moves).toBeLessThan(16)
  })
  it('takes the resolution back when the load goes away', () => {
    const g = new Governor()
    run(g, 20, () => 26)
    expect(g.scale).toBeLessThan(1)
    run(g, 300, () => 8)
    expect(g.scale).toBe(1)
  })
  it('asks for a lower level only when resolution has run out, and ignores a hitch', () => {
    const g = new Governor()
    run(g, 30, () => 80)
    expect(g.scale).toBe(MIN_SCALE)
    expect(g.wantsLower).toBe(true)
    const h = new Governor()
    run(h, 5, (t) => (t > 2 && t < 2.2 ? 120 : 8))
    h.frame(900)
    expect(h.scale).toBe(1)
  })
})
