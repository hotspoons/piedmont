// Places on a world whose buildings have not come yet: they are known by their outlines.
import { describe, expect, it } from 'vitest'
import { FootprintMask } from '../src/world/footprintmask'
import { placesOf } from '../src/game/session/siteplaces'
import { Places } from '../src/game/session/places'
import type { Site } from '../src/world/scene'

/** a square kilometre of nothing but blocks 60 m wide, 20 m apart */
const blocks = Array.from({ length: 144 }, (_, i) => {
  const x = -480 + (i % 12) * 80, y = -480 + Math.floor(i / 12) * 80
  return { ring: [[x, y], [x + 60, y], [x + 60, y + 60], [x, y + 60]] as [number, number][], roof: 'flat', area_m2: 3600, height_m: 12 }
})
const site = (known: boolean): Site => {
  const m = new FootprintMask()
  if (known) m.add(blocks)
  return { manifest: { bbox: [-600, -600, 600, 600], buildings: [] }, outlined: known ? blocks : [], chains: () => [], groundAt: () => 5, edgeDistance: () => 30, waterAt: () => null, insideBuilding: (x: number, z: number, pad = 0) => pad > 0 && m.inside(x, -z, pad) } as unknown as Site
}
const within = (p: { x: number; y: number }, pad: number) => blocks.some(({ ring: [a, , c] }) => Math.hypot(Math.max(a[0] - p.x, 0, p.x - c[0]), Math.max(a[1] - p.y, 0, p.y - c[1])) < pad)

describe('places among buildings that are known but not built', () => {
  it('are clear of them, by as much room as was asked for', () => {
    const h = placesOf(site(true))
    for (let i = 0; i < 400; i++) { const p = { x: -500 + ((i * 137) % 1000), y: -500 + ((i * 89) % 1000) }; if (within(p, 2.9)) expect(h.shut(p.x, p.y, 3), JSON.stringify(p)).toBe(true) }
    const places = new Places(h, () => ({ x: 0, y: 0 }), 7).api
    for (let i = 0; i < 20; i++) { const p = places.find('open', { near: { x: 0, y: 0 }, min: 0, max: 300, room: 4, clear: [], apart: 0 }); if (p) expect(within(p, 3.9)).toBe(false) }
  })
  it('and their roofs can be landed on', () => {
    expect(placesOf(site(true)).roofs()).toHaveLength(144)
    expect(placesOf(site(true)).roofs()[0].z).toBe(17)
    expect(placesOf(site(false)).roofs()).toHaveLength(0)
  })
})
