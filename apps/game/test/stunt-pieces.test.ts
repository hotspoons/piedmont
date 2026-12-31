// The editor shows the pieces the engine drives on: both have the places of one file, which the engine's test writes.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import type { PathPoint } from '@apex/stunt-pieces/pieces'
import { across, PIECES } from '../src/game/stunt/pieces'
import { connectFixture, fixtureGeometry, fixturePath, stuntPieces, validateStunts, type StuntFixture } from '../src/game/stunt/stunts'

const lanes = JSON.parse(readFileSync(new URL('./fixtures/stunt-lanes.json', import.meta.url), 'utf8')) as Record<string, { cells: [number, number]; places: number[][] }>
const one = (piece: string, over: Partial<StuntFixture> = {}): StuntFixture => ({ id: 'p', name: piece, piece, at: [0, 0], yaw_deg: 0, ...over })

describe('the pieces of the engine', () => {
  it('are the same here', () => {
    for (const [type, { cells, places }] of Object.entries(lanes)) {
      const p = PIECES[type]
      expect(p, type).toBeDefined()
      expect([p.w, p.h], type).toEqual(cells)
      places.forEach((want, i) => {
        const o = {} as PathPoint
        p.lanes[0].path(i / (places.length - 1), o)
        const got = [o.x, o.y, o.z, o.ux, o.uy, o.uz]
        want.forEach((v, k) => expect(Math.abs(got[k] - v), `${type} ${i} ${k}: ${got[k]} and ${v}`).toBeLessThan(1e-3))
      })
    }
  })
  it('can all be placed by hand', () => {
    const offered = stuntPieces().map((p) => p.type)
    for (const t of ['loop', 'corkscrew', 'jump', 'hump', 'waves', 'table', 'drawbridge', 'bridge', 'tunnel1', 'tunnel', 'tunnel2', 'curve', 'curve2', 'turn', 'bank2', 'bank6', 'split', 'join']) expect(offered).toContain(t)
    for (const t of offered) {
      expect(validateStunts({ version: 1, fixtures: [one(t)] }).ok, t).toBe(true)
      const g = fixtureGeometry(connectFixture(one(t), () => null)!, 5, t)
      expect(g.indices.length, t).toBeGreaterThan(20)
      expect(Math.max(...g.indices), t).toBeLessThan(g.positions.length / 3)
      expect(g.positions.every(Number.isFinite), t).toBe(true)
    }
  })
  it('close over a tunnel and have a wall outside a fast bend', () => {
    const top = (t: string, over = {}) => { const g = fixtureGeometry(connectFixture(one(t, over), () => null)!, 5, t); let high = 0; for (let i = 2; i < g.positions.length; i += 3) high = Math.max(high, g.positions[i]); return high }
    expect(top('tunnel')).toBeGreaterThan(22)
    expect(top('tunnel')).toBeLessThan(23)
    expect(top('bank6')).toBeGreaterThan(15)
    expect(top('bank6', { flip: true })).toBeCloseTo(top('bank6'), 3)
    expect(across('tube', 0, 0, 1, 4)).toEqual([[-5, 0], [-2.5, 0], [0, 0], [2.5, 0], [5, 0]])
  })
  it('bend the other way in a mirror', () => {
    const [a, b] = [fixturePath(one('turn')), fixturePath(one('turn', { flip: true }))]
    a.forEach((p, i) => { expect(b[i].x).toBeCloseTo(p.x, 6); expect(b[i].y).toBeCloseTo(-p.y, 6); expect(b[i].up!.y).toBeCloseTo(-p.up!.y, 6) })
  })
})
