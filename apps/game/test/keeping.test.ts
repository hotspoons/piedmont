import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { Hold, Keeping, type KeepAsk, type KeptUnit } from '../src/world/keeping'

const unit = (key: string, x: number): KeptUnit => ({ key, x, z: 0, r: 50, done: true, ready: true })
const rules = { far: 700, after: 1000, ms: 1 }
/** the world as one walks along x */
const at = (ex: number, over: Partial<KeepAsk> = {}): KeepAsk => ({ away: (u) => Math.abs(u.x - ex) - u.r, wanted: () => false, busy: () => false, ...over })
/** a clock that says each step took a tenth of a millisecond */
const ticking = () => { let t = 0; return () => (t += 0.1) }
const run = (k: Keeping, from: number, to: number, ask: KeepAsk, r = rules) => { for (let t = from; t <= to; t += 16) k.step(t, ask, r, ticking()) }

describe('what a unit holds', () => {
  it('goes last thing first, with what is under it, its buffers and its undos', () => {
    const scene = new THREE.Group(), g = new THREE.Group(), geo = new THREE.BoxGeometry(), im = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.Material(), 2)
    g.add(new THREE.Mesh(geo, new THREE.Material()), im)
    const said: string[] = []
    geo.addEventListener('dispose', () => said.push('geometry'))
    im.addEventListener('dispose', () => said.push('instances'))
    const h = new Hold(unit('a', 0))
    h.also(() => said.push('first'))
    h.hang(scene, g)
    h.also(() => said.push('last'))
    expect(scene.children).toEqual([g])
    for (const _ of h.down()) void _
    expect(scene.children).toEqual([])
    expect(im.parent).toBeNull() // whoever keeps a list of these sees that it has gone
    expect(said).toEqual(['last', 'instances', 'geometry', 'first'])
  })
  it('keeps a shape on the card that another still uses', () => {
    const scene = new THREE.Group(), geo = new THREE.BoxGeometry(), a = new Hold(unit('a', 0)), b = new Hold(unit('b', 0))
    let gone = 0
    geo.addEventListener('dispose', () => gone++)
    a.hang(scene, new THREE.Mesh(geo)); b.hang(scene, new THREE.Mesh(geo))
    for (const _ of a.down()) void _
    expect(gone).toBe(0)
    for (const _ of b.down()) void _
    expect(gone).toBe(1)
  })
  it('undoes the later of two of one name', () => {
    const h = new Hold(unit('a', 0)), said: number[] = []
    h.also(() => said.push(1), 'road'); h.also(() => said.push(2), 'road')
    for (const _ of h.down()) void _
    expect(said).toEqual([2])
  })
})

describe('the rule', () => {
  it('lets go of what has been far for a while, and it is unbuilt again', () => {
    const k = new Keeping(), u = unit('a', 0)
    let down = 0
    k.of(u).also(() => down++)
    run(k, 1, 500, at(0))
    run(k, 516, 1300, at(5000))
    expect(down).toBe(0) // not at once: one may come straight back
    run(k, 1316, 3000, at(5000))
    expect([down, u.done, u.ready, k.held]).toEqual([1, false, false, 0])
  })
  it('keeps what is near anybody, what the pump wants, and what is being worked on', () => {
    for (const ask of [at(700), at(5000, { wanted: () => true }), at(5000, { busy: () => true }), at(5000, { away: () => 10 })]) {
      const k = new Keeping(), u = unit('a', 0)
      k.of(u)
      run(k, 1, 5000, ask)
      expect(u.done).toBe(true)
    }
  })
  it('does not flicker at the edge: what the pump builds there is well inside what is let go', () => {
    const k = new Keeping(), u = unit('a', 0)
    k.of(u)
    for (let t = 1; t < 20000; t += 16) k.step(t, at(749 + Math.sin(t / 300) * 20), rules, ticking())
    expect(u.done).toBe(true)
  })
  it('takes the longest unseen first', () => {
    const k = new Keeping(), order: string[] = [], ask = (e: number) => at(e)
    for (const [key, x] of [['b', 2000], ['a', 0], ['c', 4000]] as const) k.of(unit(key, x)).also(() => order.push(key))
    run(k, 1, 300, ask(0)); run(k, 316, 600, ask(2000)); run(k, 616, 900, ask(4000)); run(k, 916, 6000, ask(20000))
    expect(order).toEqual(['a', 'b', 'c'])
  })
  it('spends no more than its share of a frame, and finishes what it began', () => {
    const k = new Keeping(), u = unit('a', 0), h = k.of(u)
    let n = 0
    for (let i = 0; i < 100; i++) h.also(() => n++)
    run(k, 1, 100, at(0))
    k.step(2000, at(5000), rules, ticking())
    const first = n
    expect(first).toBeGreaterThan(0)
    expect(first).toBeLessThan(15)
    expect([u.done, u.ready]).toEqual([true, false])
    run(k, 2016, 3000, at(0)) // back already
    expect([n, u.done]).toEqual([100, false])
  })
  it('waits while a road is being taken into the network', () => {
    const k = new Keeping(), u = unit('branch:1:0', 0), h = k.of(u)
    let n = 0
    for (let i = 0; i < 100; i++) h.also(() => n++)
    run(k, 1, 100, at(0))
    k.step(2000, at(5000), rules, ticking())
    const was = n
    run(k, 2016, 3000, at(5000, { busy: () => true }))
    expect(n).toBe(was)
    run(k, 3016, 4000, at(5000))
    expect([n, u.done]).toEqual([100, false])
  })
  it('switched off, nothing goes', () => {
    const k = new Keeping(), u = unit('a', 0)
    k.of(u)
    run(k, 1, 20000, at(9000), { ...rules, far: 0 })
    expect(u.done).toBe(true)
  })
})
