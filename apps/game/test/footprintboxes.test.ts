import { describe, expect, it } from 'vitest'
import { footprintBoxes, type FootprintBox } from '../src/game/world/footprintboxes'

const turn = (r: [number, number][], a: number, dx = 0, dy = 0) => r.map(([x, y]) => [x * Math.cos(a) - y * Math.sin(a) + dx, x * Math.sin(a) + y * Math.cos(a) + dy] as [number, number])
const within = (boxes: FootprintBox[], yaw: number, x: number, y: number) => boxes.some((b) => {
  const u = (x - b.x) * Math.cos(yaw) + (y - b.y) * Math.sin(yaw), v = -(x - b.x) * Math.sin(yaw) + (y - b.y) * Math.cos(yaw)
  return Math.abs(u) <= b.hx && Math.abs(v) <= b.hy
})
const area = (boxes: FootprintBox[]) => boxes.reduce((n, b) => n + 4 * b.hx * b.hy, 0)

describe('a building as boxes', () => {
  it('is one box for a plain house, however many corners its walls carry', () => {
    // extra corners along one wall: the mean of the corners is not the middle of the house
    const ring: [number, number][] = [[0, 0], [1, 0], [2, 0], [3, 0], [12, 0], [12, 8], [0, 8]]
    const b = footprintBoxes(turn(ring, 0.4, 100, -50), 0.4)
    expect(b).toHaveLength(1)
    expect(area(b)).toBeCloseTo(96, 3)
    const [mid] = turn([[6, 4]], 0.4, 100, -50)
    expect(b[0].x).toBeCloseTo(mid[0], 3)
    expect(b[0].y).toBeCloseTo(mid[1], 3)
  })
  it('leaves the yard of an L open', () => {
    const ring: [number, number][] = [[0, 0], [20, 0], [20, 6], [6, 6], [6, 18], [0, 18]]
    const b = footprintBoxes(ring, 0)
    expect(area(b)).toBeCloseTo(20 * 6 + 6 * 12, 3)
    expect(within(b, 0, 14, 12)).toBe(false)
    expect(within(b, 0, 3, 12)).toBe(true)
  })
  it('leaves a courtyard open', () => {
    const b = footprintBoxes(turn([[0, 0], [40, 0], [40, 30], [0, 30]], 0.7), 0.7, [turn([[10, 8], [30, 8], [30, 22], [10, 22]], 0.7)])
    expect(area(b)).toBeCloseTo(40 * 30 - 20 * 14, 3)
    const [[x, y], [wx, wy]] = turn([[20, 15], [5, 15]], 0.7)
    expect(within(b, 0.7, x, y)).toBe(false)
    expect(within(b, 0.7, wx, wy)).toBe(true)
  })
  it('follows a slanted wall within a couple of metres', () => {
    const b = footprintBoxes([[0, 0], [30, 0], [30, 30]], 0)
    expect(Math.abs(area(b) - 450)).toBeLessThan(5)
    expect(within(b, 0, 5, 9)).toBe(false)
  })
})
