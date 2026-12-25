// Standing water on the pavement: puddles, damp stains and a wet film, in the road shader.
//
// Taken from mrdoob's slop-newyork (js/tsl-materials.js, `createRoadSurfaceMaterial`), where the
// streets have pools in them on a dry day and the pools mirror the city. The field is three
// octaves of value noise over the road's own metres: water collects in the field's high spots
// first, so as the wetness rises the pools appear, grow and merge instead of fading in everywhere
// at once. Inside a pool the asphalt is mirror-smooth (roughness 0.08) and the water's Fresnel
// rides on METALNESS, so the environment map (the sky dome) reflects in it at a grazing angle and
// the pool only darkens from above; the screen-space pass (ssr.ts) then draws the cars, the
// buildings and the lamps into the same pools, using the same masks (`PUDDLE_MASK_GLSL`).
//
// Two dials: PUDDLES is the standing water on a dry day (Rich: "reflective puddles always, not
// just when it rains"), and the weather's wetness (weather.ts) raises it while it rains and for a
// while after. Both are shared uniforms, so every road material compiled with this reads the same
// numbers and a knob moves them all.
//
// WHY LOCAL POSITION: the field is sampled at the mesh's own `position`, in site metres. World
// position would do the same today (the site group sits at the origin), but a floating origin
// would slide the pools along the road; the facade atlas has the same rule (facadesrt.ts).

import * as THREE from 'three'

/** shared by every road material: one write moves the whole world's water */
export const puddleUniforms = {
  /** standing water on a dry day, 0 … 1 */
  uPuddle: { value: 0.3 },
  /** the weather's wetness, 0 … 1 (weather.ts `wet`) */
  uPuddleWet: { value: 0 },
  /** metres: scales the field, larger pools at > 1 */
  uPuddleScale: { value: 1 },
}

/**
 * The field and the masks, for a fragment shader. Needs `uPuddle`, `uPuddleWet`, `uPuddleScale`.
 * `puddleMasks` answers vec3(damp, puddle, film): damp stains (darker, satin), standing water
 * (mirror-smooth), the wet film over everything.
 */
export const PUDDLE_MASK_GLSL = /* glsl */ `
uniform float uPuddle;
uniform float uPuddleWet;
uniform float uPuddleScale;
float pudHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float pudNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(pudHash(i), pudHash(i + vec2(1.0, 0.0)), u.x), mix(pudHash(i + vec2(0.0, 1.0)), pudHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
// the post-rain puddle field: macro pools, mid-size, and detail along their edges
float puddleField(vec2 w) {
  w /= max(uPuddleScale, 0.05);
  float a = pudNoise(w * vec2(0.095, 0.075));
  float b = pudNoise(w * vec2(0.25, 0.22) + vec2(19.4, 11.8));
  float c = pudNoise(w * 0.68 + vec2(-7.3, 29.1));
  return a * 0.52 + b * 0.34 + c * 0.14;
}
// how wet: the dry-day standing water, raised by the rain
float puddleWetness() { return clamp(uPuddle + uPuddleWet * (1.0 - uPuddle), 0.0, 1.0); }
// x damp stains, y standing water, z wet film. Water collects in the field's high spots first, so
// the pools appear, grow and merge as the wetness rises.
vec3 puddleMasks(float field) {
  float w = puddleWetness();
  float level = mix(0.86, 0.56, clamp((w - 0.1) / 0.55, 0.0, 1.0));
  float damp = smoothstep(level - 0.09, level - 0.015, field);
  float puddle = smoothstep(level, level + 0.022, field) * smoothstep(0.1, 0.22, w);
  float film = smoothstep(0.2, 0.8, w);
  return vec3(damp, puddle, film);
}
// water's Fresnel (F0 = 0.02) for a view that is upDot of the way to straight down
float puddleFresnel(float upDot) { return pow(1.0 - clamp(upDot, 0.0, 1.0), 5.0) * 0.98 + 0.02; }
// what the screen-space pass may reflect here: the pool fully, a damp stain a little, the film barely
float puddleReflectivity(vec3 m, float fres) { return clamp(fres * 1.6, 0.0, 0.85) * max(m.y, max(m.x * 0.35, m.z * 0.15)); }
// the roughness of the surface under the water
float puddleRoughness(float dry, vec3 m) {
  float filmed = mix(dry, 0.68, m.z * 0.7);
  float wet = mix(filmed, 0.4, m.x * 0.85);
  return mix(wet, 0.08, m.y);
}
`

const VERT_DECL = /* glsl */ `
varying vec3 vPudPos;
`
const VERT_BODY = /* glsl */ `
vPudPos = position;
`
const FRAG_DECL = /* glsl */ `
varying vec3 vPudPos;
${PUDDLE_MASK_GLSL}
`
// after <color_fragment>: the masks, and the water darkening the surface it soaks
const FRAG_COLOUR = /* glsl */ `
vec3 pudM = puddleMasks(puddleField(vPudPos.xz));
vec3 pudUpV = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
float pudFres = puddleFresnel(dot(normalize(vViewPosition), pudUpV));
diffuseColor.rgb *= mix(mix(1.0, 0.72, pudM.x), 0.6, pudM.y) * mix(1.0, 0.8, pudM.z);
`
// after <roughnessmap_fragment>
const FRAG_ROUGH = /* glsl */ `
roughnessFactor = puddleRoughness(roughnessFactor, pudM);
`
// after <metalnessmap_fragment>: the water's Fresnel rides on metalness; inside a pool at a grazing
// angle the reflection is near total, so the specular colour (which three takes from the albedo
// once metal) is lifted toward white there
const FRAG_METAL = /* glsl */ `
{
  float pudRefl = puddleReflectivity(pudM, pudFres);
  metalnessFactor = max(metalnessFactor, pudRefl);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.85), pudM.y * pudFres * 0.9);
}
`
// after <emissivemap_fragment> (the last chunk before the lights read `normal`): mirror-smooth
// inside a pool, so the sky and the screen-space reflection stay crisp
const FRAG_NORMAL = /* glsl */ `
normal = normalize(mix(normal, nonPerturbedNormal, pudM.y));
`

/**
 * Give a road material the puddles. Appended through `chainCompile` after the material's own
 * rewrite (the hex tiles replace `<map_fragment>` and `<normal_fragment_maps>`, so this hangs off
 * the chunks that survive: `<color_fragment>`, the roughness and metalness maps, `<emissivemap_fragment>`).
 */
export function injectPuddles(shader: { vertexShader: string; fragmentShader: string; uniforms: Record<string, { value: unknown }> }) {
  if (shader.fragmentShader.includes('uniform float uPuddle;')) return
  shader.uniforms.uPuddle = puddleUniforms.uPuddle
  shader.uniforms.uPuddleWet = puddleUniforms.uPuddleWet
  shader.uniforms.uPuddleScale = puddleUniforms.uPuddleScale
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\n${VERT_DECL}`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERT_BODY}`)
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\n${FRAG_DECL}`)
    .replace('#include <color_fragment>', `#include <color_fragment>\n${FRAG_COLOUR}`)
    .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${FRAG_ROUGH}`)
    .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${FRAG_METAL}`)
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${FRAG_NORMAL}`)
}

/** The knobs, applied each frame by main.ts (PUDDLES, PUDDLE_SCALE) and the weather (wet). */
export function setPuddles(base: number, scale: number, wet: number) {
  puddleUniforms.uPuddle.value = Math.min(1, Math.max(0, base))
  puddleUniforms.uPuddleScale.value = Math.max(0.05, scale)
  puddleUniforms.uPuddleWet.value = Math.min(1, Math.max(0, wet))
}

/**
 * The reflectivity pass's material (ssr.ts): the same field and masks, written out as
 * (reflectivity, roughness, view-space z, 1) for every pixel of pavement.
 */
export function puddleMaskMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'puddle-mask',
    uniforms: { uPuddle: puddleUniforms.uPuddle, uPuddleWet: puddleUniforms.uPuddleWet, uPuddleScale: puddleUniforms.uPuddleScale },
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      varying vec3 vPudPos;
      varying vec3 vViewPosition;
      void main() {
        vPudPos = position;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vViewPosition = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vPudPos;
      varying vec3 vViewPosition;
      ${PUDDLE_MASK_GLSL}
      void main() {
        vec3 m = puddleMasks(puddleField(vPudPos.xz));
        vec3 upV = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
        float fres = puddleFresnel(dot(normalize(vViewPosition), upV));
        float refl = puddleReflectivity(m, fres);
        float rough = puddleRoughness(0.92, m);
        // metres ahead, as the composite (ssr.ts) has the frame: with the sign turned it threw every reflection away
        gl_FragColor = vec4(refl, rough, vViewPosition.z, 1.0);
      }
    `,
  })
}
