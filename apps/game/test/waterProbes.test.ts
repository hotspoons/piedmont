import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { registerWaterProbes, tickWaterProbes } from '../src/visuals/waterProbes'

/** a renderer that only counts what it is asked to draw */
function counting(world: THREE.Scene) {
  let target: unknown = null
  const r = {
    drawn: 0, strips: 0,
    capabilities: { maxTextureSize: 16384 }, coordinateSystem: THREE.WebGLCoordinateSystem, autoClear: true,
    shadowMap: { autoUpdate: true }, xr: { enabled: false }, state: { buffers: { depth: { getReversed: () => false } } },
    getRenderTarget: () => target, getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0, setRenderTarget: (t: unknown) => { target = t },
    getClearColor: (c: THREE.Color) => c, getClearAlpha: () => 1, setClearColor: () => {}, clear: () => {}, clearDepth: () => {},
    render: (s: THREE.Scene) => { if (s === world) r.drawn++; else r.strips++ },
  }
  return r
}

describe('a lake taking its picture of the bank', () => {
  it('draws at most one face a frame, and shows it when all six are there', () => {
    const world = new THREE.Scene(), r = counting(world), eye = new THREE.PerspectiveCamera()
    registerWaterProbes([{ id: 'a', x: 0, y: 0, z: -100, radius: 20 }, { id: 'far', x: 5000, y: 0, z: 0, radius: 20 }], new THREE.Group())
    for (let i = 0; i < 60; i++) {
      const was = r.drawn
      tickWaterProbes(r as unknown as THREE.WebGLRenderer, world, eye)
      expect(r.drawn - was).toBeLessThanOrEqual(1)
      expect(r.strips).toBe(r.drawn === 6 ? 1 : 0)
    }
    expect(r.drawn).toBe(6)
    expect(r.shadowMap.autoUpdate).toBe(true)
  })
})
