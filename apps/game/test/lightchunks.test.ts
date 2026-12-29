import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { installCascadeChunks } from '../src/visuals/csm'
import { installFilmCurve } from '../src/visuals/filmcurve'
import { LightGrid, installLightGridChunks } from '../src/visuals/lightgrid'
import { installSettledChunks } from '../src/visuals/settled'
import { installGiChunks } from '../src/visuals/ssgi'

describe('the edits to three\'s own lighting chunks', () => {
  it('all find what they replace in the installed three', () => {
    installCascadeChunks()
    installFilmCurve()
    installLightGridChunks()
    installGiChunks()
    installSettledChunks()
    const C = THREE.ShaderChunk as unknown as Record<string, string>
    expect(C.lights_fragment_begin).toContain('csmSun( directionalShadowMap[ i ]')
    expect(C.lights_fragment_begin).toContain('uLampGridAt.z')
    // the lamps have to run before the indirect half, and after `directLight` exists
    expect(C.lights_fragment_begin.indexOf('uLampGridAt.z')).toBeGreaterThan(C.lights_fragment_begin.indexOf('IncidentLight directLight'))
    expect(C.lights_fragment_maps).toContain('giAt( geometryPosition )')
    const std = THREE.UniformsUtils.clone(THREE.ShaderLib.standard.uniforms) as Record<string, { value: unknown }>
    const again = THREE.UniformsUtils.clone(THREE.ShaderLib.standard.uniforms) as Record<string, { value: unknown }>
    for (const k of ['uCsmMat', 'uGiMap', 'uGiDepth', 'uGiMat', 'uLampGrid', 'uLampGridAt', 'uSettled']) {
      expect(std[k].value, k).toBeTruthy()
      expect(std[k].value, `${k} must be shared, not cloned`).toBe(again[k].value)
    }
  })
})

describe('the light grid', () => {
  it('bins hundreds of lamps and turns few away', () => {
    const g = new LightGrid()
    g.level = 1
    const lamps = []
    for (let i = 0; i < 400; i++) lamps.push({ x: (i % 20) * 25 - 250, y: 8, z: Math.floor(i / 20) * 25 - 250, r: 60, g: 50, b: 40, range: 24 })
    g.setGroup('t', lamps)
    g.end({ x: 0, z: 0 })
    expect(g.stats.lamps).toBe(400)
    expect(g.stats.dropped).toBe(0)
  })
  it('goes dark when there is nothing to light', () => {
    const g = new LightGrid()
    g.level = 0
    g.setGroup('t', [{ x: 0, y: 8, z: 0, r: 60, g: 50, b: 40, range: 24 }])
    g.end({ x: 0, z: 0 })
    expect(g.stats.lamps).toBe(0)
  })
})
