// `api.places` on a map that comes in pieces, as the Rust engine answers for it (rust/script/native.ts).
import { beforeAll, describe, expect, it } from 'vitest'
import { Places, type PlacesHost } from '../src/game/session/places'

const road = (ident: string, y: number) => ({ ident, name: ident, coords: [[-400, y, 0], [400, y, 0]] })
const hall = (x: number) => ({ ring: [[x, 90], [x + 30, 90], [x + 30, 110], [x, 110]], area_m2: 600, height_m: 9, roof: 'flat' })
const map = (branches: unknown[], buildings: unknown[] = []) => ({ bbox: [-9000, -9000, 9000, 9000], branches, buildings })
let now = map([]), asked = 0, placesOf: () => PlacesHost
beforeAll(async () => {
  Object.assign(globalThis, { __now: new Float64Array(4096), __num: () => 1, __ask: (what: string) => (what === 'map' ? (asked++, JSON.stringify(now)) : 'null') })
  placesOf = (await import('../../../rust/script/native')).placesOf
})
const places = () => new Places(placesOf(), () => ({ x: 0, y: 0 }), 7).api

describe('api.places on a map in pieces', () => {
  it('finds the roads that come after it has first asked', () => {
    now = map([])
    const p = places()
    expect([p.find('road'), p.find('roof')]).toEqual([null, null])
    now = map([road('First', 0)], [hall(50)])
    // (the roofs first: the map is there then, and the empty list of roads must not have stayed)
    expect(p.find('roof')).toMatchObject({ kind: 'roof', x: 65, y: 100 })
    expect(p.find('road')).toMatchObject({ name: 'First', road: 0 })
    // and once they are there the map is not asked again
    const n = asked
    p.find('road'); p.find('roof'); p.find('open')
    expect(asked).toBe(n)
  })
  it('adds what is there by now when it is asked to, and a place found before stays good', () => {
    now = map([road('First', 0), road('Second', 50)])
    const p = places(), was = p.find('road', { near: { x: 0, y: 50 }, max: 20, apart: 1 })!
    expect(was.name).toBe('Second')
    // far from there: one road is the same, and two are new
    now = map([road('Third', 5000), road('Second', 50), road('Fourth', 5100)], [hall(5000)])
    expect(p.find('road', { near: { x: 0, y: 5000 }, max: 50 })).toBeNull()
    expect([p.again(), p.again()]).toEqual([2, 0])
    expect(p.find('road', { near: { x: 0, y: 5000 }, max: 50 })).toMatchObject({ name: 'Third', road: 2 })
    expect(p.along(was, 10)).toMatchObject({ name: 'Second', road: 1 })
    expect(p.find('roof', { near: { x: 5015, y: 100 } })).not.toBeNull()
  })
  it('has nothing new on a map that came whole', () => {
    const p = new Places(undefined, () => null, 7).api
    p.find('road')
    expect(p.again()).toBe(0)
  })
})
