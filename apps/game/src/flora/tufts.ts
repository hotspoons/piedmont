// Rough grass past the blades: clumps drawn on cards, planted by the graphics card as the blades are
// (sward.ts), from the coarser and wider of the two ground maps. A lawn has none: a few tens of metres off
// it is its painted ground, which wears the same colours (turf.ts).
import * as THREE from 'three'
import { rng } from './leafatlas'
import { FIELD_GLSL, PatchDraws } from './sward'

/** metres a side of a patch of tufts, and tufts in one */
export const TUFT_M = 16, TUFTS = 900
const SHARES = [1, 0.5, 0.22]
/** share of the tufts standing at a distance: all to a fifth of the reach, a seventh of them at its end */
export const tuftKeep = (d: number, reach: number) => Math.min(1, Math.pow(Math.max(d, 1) / (reach * 0.2), -1.2))
export const tuftRing = (near: number, reach: number) => {
  const need = tuftKeep(near, reach)
  let k = 0
  while (k + 1 < SHARES.length && SHARES[k + 1] >= need) k++
  return k
}

function tuftPatch(n: number): THREE.InstancedBufferGeometry {
  const rnd = rng(23), pos = new Float32Array(n * 4 * 2), at = new Float32Array(n * 4 * 4), idx: number[] = []
  for (let i = 0; i < n; i++) {
    const x = rnd(), z = rnd(), r = rnd()
    for (let v = 0; v < 4; v++) {
      pos.set([v === 1 || v === 2 ? 0.5 : -0.5, v > 1 ? 1 : 0], (i * 4 + v) * 2)
      at.set([x * TUFT_M, z * TUFT_M, r, (i + 0.5) / TUFTS], (i * 4 + v) * 4)
    }
    idx.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3)
  }
  const g = new THREE.InstancedBufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(pos, 2))
  g.setAttribute('aAt', new THREE.BufferAttribute(at, 4))
  g.setIndex(idx)
  return g
}
export const tuftDraws = (mat: THREE.Material) => new PatchDraws(SHARES.map((s) => tuftPatch(Math.round(TUFTS * s))), SHARES.map((s) => Math.round(TUFTS * s)), mat, 'grass-tufts', TUFT_M)

export const TUFT_VERT_PARS = /* glsl */ `
  attribute vec4 aAt;
  attribute vec2 aCell;
  uniform float uTime;
  uniform float uWind;
  uniform float uKeep;
  uniform vec4 uFade;
  uniform float uWidth;
  uniform float uLean;
  uniform float uSize;
  varying vec2 vUv;
  varying float vRand;
  varying float vMown;
  varying vec3 vCardWorld;
  varying float vAbove;
  ${FIELD_GLSL}
  float tuftNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(cellHash(i), cellHash(i + vec2(1.0, 0.0)), f.x), mix(cellHash(i + vec2(0.0, 1.0)), cellHash(i + 1.0), f.x), f.y);
  }
`
/** Writes vUv vRand vMown vCardWorld vAbove, as world/grass.ts lights them; leaves `world`. */
export const TUFT_VERT = /* glsl */ `
  float ch = cellHash(aCell);
  vec2 at = aCell + aAt.xy;
  vec4 g = fieldAt(at);
  float rnd = fract(aAt.z + ch * 7.31), rnd2 = fract(rnd * 57.31);
  vec3 root = vec3(at.x, g.x - 0.03, at.y);
  // a card turned to the eye about the upright
  vec3 toCam = cameraPosition - root;
  float d = max(length(toCam.xz), 0.01);
  vec3 right = vec3(toCam.z, 0.0, -toCam.x) / d;
  float keep = min(1.0, pow(max(d, 1.0) / (uFade.w * 0.2083), -1.2)) * min(uKeep, 1.0);
  // each comes and goes at its own distance: there is no line where the blades end or the tufts do
  float dj = d * (0.75 + 0.5 * rnd2);
  float stay = (1.0 - smoothstep(keep * 0.7, keep, aAt.w)) * smoothstep(uFade.x, uFade.y, dj) * (1.0 - smoothstep(uFade.z, uFade.w, dj));
  stay *= smoothstep(0.0, 0.15, g.y - rnd2 * 0.9) * smoothstep(0.14, 0.32, g.z);
  // tall in one place and thin in the next, as nobody planted it
  float size = g.z * 0.85 * uSize * stay * (0.75 + 0.5 * rnd) * (0.45 + 0.85 * tuftNoise(at * 0.16) + 0.35 * (tuftNoise(at * 0.9) - 0.5));
  float gust = (tuftNoise(at * 0.06 + vec2(uTime * 0.35, uTime * 0.12)) - 0.5) * 0.35 * uWind;
  // the ones left stand for the ones left out
  float wide = uWidth * 1.7 * pow(max(keep, 0.05), -0.4);
  vec3 world = root + right * (position.x * size * wide + (rnd - 0.5) * 2.0 * uLean * position.y * size) + vec3(0.0, position.y * size, 0.0) + vec3(0.8, 0.0, 0.5) * gust * position.y * size;
  vUv = vec2(position.x + 0.5, position.y);
  vRand = rnd;
  vMown = 0.0;
  vCardWorld = world;
  vAbove = position.y * size;
`
