import { describe, expect, it } from 'vitest'
import { PropList } from '../src/game/world/proplist'
import type { PropRecord } from '../src/game/world/worldbodies'

const post = (x: number, mesh: object, instance = 0, kind = 'furniture:sign'): PropRecord => ({ x, y: 1, z: 0, hx: 0.1, hy: 1, hz: 0.1, qx: 0, qy: 0, qz: 0, qw: 1, mass: 10, kind, breakAt: 400, mesh: mesh as PropRecord['mesh'], instance })
const xs = (l: PropList, x: number, r: number) => l.near(x, 0, r).map(({ i }) => l.at(i)!.x)

describe('what can be hit', () => {
  it('is found nearest first, and only in reach', () => {
    const l = new PropList(() => {}), m = {}
    l.add([post(50, m, 0), post(5, m, 1), post(-20, m, 2), post(400, m, 3)])
    expect(xs(l, 0, 60)).toEqual([5, -20, 50])
    expect(l.of(m, 2)).toBe(2)
    expect(l.of({}, 0)).toBe(-1)
  })
  it('goes with its batch, and its number is given to another only when nobody holds it', () => {
    const l = new PropList(() => {}), a = {}, b = {}, told: number[] = []
    l.add([post(0, a, 0), post(10, a, 1), post(20, b, 0)])
    l.sweep((o) => o !== a, (i) => { told.push(i); return i !== 0 })
    expect([told, l.size, xs(l, 0, 100)]).toEqual([[0, 1], 1, [20]])
    l.add([post(30, {}, 0), post(40, {}, 0)])
    expect([l.at(0), l.at(1)!.x, l.at(3)!.x]).toEqual([null, 30, 40])
  })
  it('a street that is built again draws the same posts from its new batch', () => {
    const l = new PropList(() => {}), a = {}, b = {}
    l.add([post(0, a, 0)])
    l.add([post(0, b, 4)])
    expect([l.size, l.at(0)!.mesh, l.at(0)!.instance, l.of(b, 4), l.of(a, 0)]).toEqual([1, b, 4, 0, -1])
    l.sweep((o) => o !== a, () => true) // the old batch goes: the post is the new one's
    expect(l.size).toBe(1)
  })
  it('what was knocked over is not standing there when its street comes back', () => {
    const hidden: PropRecord[] = [], l = new PropList((p) => hidden.push(p)), a = {}, b = {}
    l.add([post(0, a, 0), post(10, a, 1)])
    l.broke(l.at(1)!)
    l.sweep((o) => o !== a, () => true)
    l.add([post(0, b, 0), post(10, b, 1)])
    expect(hidden.map((p) => [p.mesh, p.instance])).toEqual([[b, 1]])
    expect([...l.all()].filter((p) => !p.off).map((p) => p.x)).toEqual([0])
  })
  it('a building goes with the manifest\'s entry for it', () => {
    const l = new PropList(() => {}), house = {}
    l.add([{ ...post(0, {}), mesh: undefined, instance: undefined, kind: 'building', from: house }])
    l.sweep((o) => o !== house, () => true)
    expect(l.size).toBe(0)
  })
})
