import { describe, expect, it } from 'vitest'
import { settleLook } from '../src/game/session/looksettle'

const drive = (v: { yaw: number; pitch: number }, s: number, speed: number, holding = false) => { for (let t = 0; t < s; t += 1 / 60) settleLook(v, 1 / 60, speed, holding, 12, 2.6); return v }
describe('a look round the car', () => {
  it('stays while the button is held, and while the car stands', () => {
    expect(drive({ yaw: 1.5, pitch: 0.2 }, 10, 20, true)).toMatchObject({ yaw: 1.5, pitch: 0.2 })
    expect(drive({ yaw: 1.5, pitch: 0.2 }, 60, 0)).toMatchObject({ yaw: 1.5, pitch: 0.2 })
  })
  it('comes back behind the car once it has driven on, and not before', () => {
    const v = { yaw: 1.5, pitch: -0.4 }
    drive(v, 0.5, 20)
    expect(v.yaw).toBe(1.5)
    drive(v, 1, 20)
    expect(v.yaw).toBeLessThan(1)
    expect(v.yaw).toBeGreaterThan(0)
    drive(v, 4, 20)
    expect(v).toMatchObject({ yaw: 0, pitch: 0 })
  })
  it('in reverse too, more slowly at a crawl, and starts again when it is held again', () => {
    expect(Math.abs(drive({ yaw: 1, pitch: 0 }, 5, -15).yaw)).toBeLessThan(0.01)
    expect(drive({ yaw: 1, pitch: 0 }, 6, 3).yaw).toBeGreaterThan(drive({ yaw: 1, pitch: 0 }, 6, 12).yaw)
    const v = { yaw: 1, pitch: 0 }
    drive(v, 0.55, 20); drive(v, 0.1, 20, true); drive(v, 0.5, 20)
    expect(v.yaw).toBe(1)
  })
  it('takes the short way, however often the view was turned', () => {
    const v = { yaw: 2 * Math.PI * 3 - 0.5, pitch: 0 }
    let most = 0
    for (let i = 0; i < 300; i++) { settleLook(v, 1 / 60, 20, false, 12, 2.6); if (i > 60) most = Math.max(most, Math.abs(v.yaw)) }
    expect(most).toBeLessThan(0.51)
  })
})
