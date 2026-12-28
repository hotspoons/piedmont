// A lamp far off that does not flicker.
//
// The glass of a street lamp is a hand high and nine times as bright as the screen can show. From fifty metres it is
// thinner than a pixel: one frame it falls on a sample and the next it does not, and the glow (bloom) round it turns
// that into a pulsing halo. So a lit piece is never drawn smaller than two pixels each way. What it gains in size it
// loses in strength, so the light that reaches the eye is what it was, and now it is the same in every frame.
//
//   steadyLamp(geometry)          notes the middle and the size of each loose piece in it
//   steady(shader)                in a material's onBeforeCompile, its light times `vLampShare`; every geometry it draws
//                                 must have been through the above
//   steadyBulb(material)          both, for an unlit one
import * as THREE from 'three'
import { windowUniforms } from './windows'

/** half the least size of a lamp, as metres for every metre of distance: one pixel */
export const lampPixel = { value: 0.001 }
/** once a frame: `fov` in degrees, `height` the pixels the scene is drawn with */
export function setLampPixel(fov: number, zoom: number, height: number): void {
  lampPixel.value = (2 * Math.tan((fov * Math.PI) / 360)) / Math.max(0.01, zoom) / Math.max(1, height)
}

/** the middle and half the size of each loose piece, on its vertices */
export function steadyLamp<G extends THREE.BufferGeometry>(g: G): G {
  const pos = g.getAttribute('position'), n = pos.count, ix = g.index
  const up = Array.from({ length: n }, (_, i) => i)
  const root = (i: number): number => { while (up[i] !== i) i = up[i] = up[up[i]]; return i }
  const tie = (a: number, b: number) => { up[root(a)] = root(b) }
  // corners in one place are one corner, and a triangle holds its three together
  const at = new Map<string, number>()
  for (let i = 0; i < n; i++) {
    const k = `${Math.round(pos.getX(i) * 1e3)}|${Math.round(pos.getY(i) * 1e3)}|${Math.round(pos.getZ(i) * 1e3)}`, j = at.get(k)
    if (j === undefined) at.set(k, i)
    else tie(i, j)
  }
  const m = ix ? ix.count : n, v = (i: number) => (ix ? ix.getX(i) : i)
  for (let t = 0; t + 2 < m; t += 3) { tie(v(t), v(t + 1)); tie(v(t), v(t + 2)) }
  const boxes = new Map<number, THREE.Box3>(), p = new THREE.Vector3()
  for (let i = 0; i < n; i++) {
    const r = root(i)
    let b = boxes.get(r)
    if (!b) boxes.set(r, (b = new THREE.Box3()))
    b.expandByPoint(p.fromBufferAttribute(pos, i))
  }
  const mid = new Float32Array(n * 3), half = new Float32Array(n * 3), c = new THREE.Vector3(), s = new THREE.Vector3()
  for (let i = 0; i < n; i++) {
    const b = boxes.get(root(i))!
    b.getCenter(c).toArray(mid, i * 3)
    b.getSize(s).multiplyScalar(0.5).toArray(half, i * 3)
  }
  g.setAttribute('aLampMid', new THREE.BufferAttribute(mid, 3))
  g.setAttribute('aLampHalf', new THREE.BufferAttribute(half, 3))
  return g
}

/** `always`: lit whenever it is drawn (a car's). Otherwise it is lit with the windows, and by day it is left as it is */
export function steady(s: { uniforms: Record<string, THREE.IUniform>; vertexShader: string; fragmentShader: string }, always = false): void {
  s.uniforms.uLampPixel = lampPixel
  if (!always) s.uniforms.uWindowNight = windowUniforms.uWindowNight
  s.vertexShader = s.vertexShader
    .replace('#include <common>', `#include <common>\nattribute vec3 aLampMid;\nattribute vec3 aLampHalf;\nuniform float uLampPixel;\n${always ? '' : 'uniform float uWindowNight;\n'}varying float vLampShare;`)
    .replace('#include <project_vertex>', `#include <project_vertex>
  {
    vec4 lampC = vec4( aLampMid, 1.0 );
    mat3 lampM = mat3( modelViewMatrix );
    #ifdef USE_INSTANCING
      lampC = instanceMatrix * lampC;
      lampM = lampM * mat3( instanceMatrix );
    #endif
    lampC = modelViewMatrix * lampC;
    // how far it reaches across the picture, and up it
    vec2 lampE = abs( lampM[ 0 ].xy ) * aLampHalf.x + abs( lampM[ 1 ].xy ) * aLampHalf.y + abs( lampM[ 2 ].xy ) * aLampHalf.z;
    vec2 lampG = max( vec2( 1.0 ), vec2( - lampC.z * uLampPixel ) / max( lampE, vec2( 1e-4 ) ) );
    ${always ? '' : 'if ( uWindowNight < 0.02 ) lampG = vec2( 1.0 );'}
    vLampShare = 1.0 / ( lampG.x * lampG.y );
    mvPosition.xy = lampC.xy + ( mvPosition.xy - lampC.xy ) * lampG;
    gl_Position = projectionMatrix * mvPosition;
  }`)
  s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vLampShare;')
}

/** a plain bright shape, lit whenever it is drawn */
export function steadyBulb(m: THREE.MeshBasicMaterial): THREE.MeshBasicMaterial {
  m.onBeforeCompile = (s) => {
    steady(s, true)
    s.fragmentShader = s.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vLampShare;')
  }
  m.customProgramCacheKey = () => 'steady-bulb'
  return m
}
