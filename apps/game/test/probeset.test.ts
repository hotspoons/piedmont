import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { ProbeSet } from '../src/visuals/probeset'

describe('the ground a reflection capture stands on', () => {
  it('is measured at once on arrival, then a row a frame as the car drives, and swapped in whole', () => {
    const set = new ProbeSet(), root = new THREE.Group()
    let asked = 0
    const ground = (x: number) => { asked++; return x / 100 }
    const mid = () => { const p = set.sheet.geometry.attributes.position; return p.getX((p.count - 1) / 2) }
    set.gather(root, new THREE.Vector3(1000, 0, 0), 60, 400, ground)
    expect(asked).toBe(625); expect(mid()).toBeCloseTo(1000)
    asked = 0
    set.gather(root, new THREE.Vector3(1050, 0, 0), 60, 400, ground)
    expect(asked).toBe(0)
    for (let i = 0; i < 24; i++) { const was = asked; set.tick(ground); expect(asked - was).toBe(25); expect(mid()).toBeCloseTo(1000) }
    set.tick(ground)
    expect(mid()).toBeCloseTo(1050)
    set.tick(ground); expect(asked).toBe(625)
  })
})
