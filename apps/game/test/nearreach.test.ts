import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { NearReach, coveredWhole, furnitureReach, within } from '../src/world/nearreach'

const at = (x: number, name = 'furniture:sign:post') => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1))
  m.name = name
  m.position.x = x
  m.updateMatrixWorld()
  return m
}

describe('what is built close up is drawn close up', () => {
  it('hides what was passed and shows it again on the way back', () => {
    const g = new THREE.Group(), near = at(10), far = at(5000)
    g.add(near, far)
    const r = new NearReach(() => [g], () => 500)
    r.step(0, 0, 10)
    expect([near.visible, far.visible]).toEqual([true, false])
    r.step(5000, 0, 10)
    expect([near.visible, far.visible]).toEqual([false, true])
  })
  it('leaves alone what somebody else has hidden', () => {
    const g = new THREE.Group(), m = at(10)
    m.visible = false
    g.add(m)
    new NearReach(() => [g], () => 500).step(0, 0, 10)
    expect(m.visible).toBe(false)
  })
  it('does a few at a time, and finds what was added since', () => {
    const g = new THREE.Group(), ms = [at(5000), at(5000), at(5000)]
    g.add(...ms)
    const r = new NearReach(() => [g], () => 500)
    r.step(0, 0, 2)
    expect(ms.map((m) => m.visible)).toEqual([false, false, true])
    r.step(0, 0, 2)
    const late = at(5000)
    g.add(late)
    r.step(0, 0, 9)
    expect(late.visible).toBe(false)
  })
  it('holds on a little past the line, so that it does not flicker', () => {
    expect(within(520, 500, true)).toBe(true)
    expect(within(520, 500, false)).toBe(false)
  })
  it('sees lamps from further than signs', () => {
    expect(furnitureReach('furniture:lamp:lantern:lens')).toBeGreaterThan(furnitureReach('furniture:sign:post'))
  })
  it('knows a piece of coarse ground that the tiles only partly cover', () => {
    expect(coveredWhole(0, 0, 100, 100, () => true)).toBe(true)
    expect(coveredWhole(0, 0, 100, 100, (x) => x < 99)).toBe(false)
  })
})
