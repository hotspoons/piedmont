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
    expect(g.drop).toBe(0)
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
  it('takes a lower level only when resolution has run out, and ignores a hitch', () => {
    const g = new Governor(1000 / 60, 3)
    let least = 1
    for (let i = 0; i < 60 && !g.drop; i++) { run(g, 0.5, () => 80); least = Math.min(least, g.scale) }
    expect(least).toBe(MIN_SCALE)
    expect(g.drop).toBe(1)
    const h = new Governor()
    run(h, 5, (t) => (t > 2 && t < 2.2 ? 120 : 8))
    h.frame(900)
    expect(h.scale).toBe(1)
  })
  /** the browser or the OS slows the display: the interval is the same whatever is drawn */
  const idle = (g: Governor, seconds: number, ms: number) => { for (let t = 0; t < seconds; t += ms / 1000) g.frame(ms) }
  it('hands everything back when the display was slowed and giving up bought nothing', () => {
    const g = new Governor(1000 / 60, 3)
    idle(g, 60, 16.7)
    idle(g, 120, 33.4)
    expect([g.scale, g.drop, g.helpless]).toEqual([1, 0, true])
    // and holds it for the rest of the hour, and after
    let moved = false
    for (let t = 0; t < 3600; t += 0.0334) moved = g.frame(33.4) || moved
    expect(moved).toBe(false)
    idle(g, 60, 16.7)
    expect([g.scale, g.drop, g.helpless]).toEqual([1, 0, false])
  })
  it('climbs back to the level it started at when a real load goes away', () => {
    const g = new Governor(1000 / 60, 3)
    // drawn at a lower level the frame is cheaper, so giving up does help here
    const step = (seconds: number, full: number) => { for (let t = 0; t < seconds; t += 1) run(g, 1, () => full * (1 - 0.2 * g.drop)) }
    step(60, 90)
    expect(g.drop).toBeGreaterThan(0)
    expect(g.helpless).toBe(false)
    step(400, 8)
    expect([g.scale, g.drop]).toEqual([1, 0])
  })
  it('looks again when the frame gets later than when nothing helped', () => {
    const g = new Governor(1000 / 60, 0)
    idle(g, 60, 33.4)
    expect(g.helpless).toBe(true)
    run(g, 20, () => 70)
    expect(g.scale).toBeLessThan(1)
  })
  it('takes back a step up to full resolution as resolution, not as a level', () => {
    const g = new Governor(1000 / 60, 3)
    for (let i = 0; i < 300; i++) {
      run(g, 1, () => 18)
      expect(g.drop).toBe(0)
      expect(g.scale).toBeGreaterThanOrEqual(0.8)
    }
  })
  it('is blurred for under a minute and a half while it finds that out', () => {
    const g = new Governor(1000 / 60, 3)
    let t = 0
    while (!g.helpless && t < 300) { g.frame(33.4); t += 0.0334 }
    expect(t).toBeLessThan(90)
  })
})
