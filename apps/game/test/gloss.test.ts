// visuals/gloss.ts: opting a material into the frame's reflections.
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { markGloss } from '../src/visuals/gloss'
import { ProbeSet } from '../src/visuals/probeset'

describe('markGloss', () => {
  it('defines the mask once, and joins a second one', () => {
    const s = { fragmentShader: 'void main() {}' }
    markGloss(s, 'a')
    markGloss(s, 'a')
    expect(s.fragmentShader).toBe('#define FLAT_GLOSS a\nvoid main() {}')
    markGloss(s, 'b')
    expect(s.fragmentShader).toBe('#define FLAT_GLOSS max(a, b)\nvoid main() {}')
  })
})

describe('ProbeSet', () => {
  it('hides the ground and far small things for the capture, and puts back only what it hid', () => {
    const root = new THREE.Group()
    const add = (name: string, x: number, parent: THREE.Object3D = root) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1))
      m.name = name; m.position.x = x; parent.add(m)
      return m
    }
    const ground = add('terrain', 0), house = add('house', 300)
    const cars = new THREE.Group(); cars.name = 'parked-cars'; root.add(cars)
    const near = add('car', 10, cars), far = add('car', 200, cars), off = add('car', 220, cars)
    off.visible = false
    root.updateMatrixWorld(true)
    const s = new ProbeSet()
    s.gather(root, new THREE.Vector3(), 60, 400, () => 0)
    s.enter()
    expect([ground, house, near, far, off, s.sheet].map((o) => o.visible)).toEqual([false, true, true, false, false, true])
    s.leave()
    expect([ground, house, near, far, off, s.sheet].map((o) => o.visible)).toEqual([true, true, true, true, false, false])
  })
})
