// Lamps that hold still: a lit piece knows its own middle and size, and a full cell of the light grid keeps the same
// lamps wherever the eye is.
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { describe, expect, it } from 'vitest'
import { LightGrid } from '../src/visuals/lightgrid'
import { lampPixel, setLampPixel, steady, steadyLamp } from '../src/visuals/steadylamp'

describe('steadyLamp', () => {
  it('gives each loose piece its own middle and size', () => {
    const a = new THREE.BoxGeometry(0.4, 0.02, 0.2).translate(-1, 5, 0), b = new THREE.BoxGeometry(0.2, 0.1, 0.2).translate(1, 5, 0)
    for (const g of [mergeGeometries([a, b])!, mergeGeometries([a, b])!.toNonIndexed()]) {
      steadyLamp(g)
      const mid = g.getAttribute('aLampMid'), half = g.getAttribute('aLampHalf'), n = mid.count
      expect([mid.getX(0), mid.getX(n - 1)]).toEqual([-1, 1])
      expect(half.getX(0)).toBeCloseTo(0.2)
      expect(half.getY(0)).toBeCloseTo(0.01)
      expect(half.getY(n - 1)).toBeCloseTo(0.05)
    }
  })
  it('patches the shaders three ships', () => {
    const lib = THREE.ShaderLib.standard, s = { uniforms: {}, vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader }
    steady(s)
    expect(s.vertexShader).toContain('vLampShare = 1.0')
    expect(s.fragmentShader).toContain('varying float vLampShare')
  })
  it('knows how wide a pixel is', () => {
    setLampPixel(90, 1, 1000)
    expect(lampPixel.value).toBeCloseTo(0.002)
  })
})

describe('a full cell of the light grid', () => {
  it('keeps the lamps that light it most, whoever is looking', () => {
    const g = new LightGrid()
    g.level = 1
    // forty lamps in a row, all of which reach the cell at the origin
    g.setGroup('row', Array.from({ length: 40 }, (_, i) => ({ x: i * 2 + 1, y: 6, z: 1, r: 50, g: 50, b: 50, range: 120 })))
    const seen = [-60, -20, 0, 40, 90].map((x) => { g.end({ x, z: 0 }); return g.at(3, 3).map((l) => l[0]).sort((a, b) => a - b) })
    expect(g.stats.dropped).toBeGreaterThan(0)
    expect(seen[0]).toEqual(Array.from({ length: 16 }, (_, i) => i * 2 + 1))
    for (const s of seen) expect(s).toEqual(seen[0])
  })
})
