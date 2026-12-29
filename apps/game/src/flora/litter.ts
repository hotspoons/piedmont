// The leaves on the ground, one by one: how they are lit. Where they lie and how is flora/sward.ts.
import * as THREE from 'three'
import { LAMP_PARS, retro } from '../visuals/retro'
import { ROAD_CLIP_PARS, roadClipUniforms } from '../visuals/roadcover'
import { SCENE_LIGHT_PARS, sceneLightUniforms } from '../visuals/scenelight'
import { ACCUM_PARS, BURY_PARS } from '../visuals/weather'
import { leafSheet, type TwigSpec } from './leafatlas'
import { PALETTE_GLSL, paletteTexture } from './palette'
import { LITTER_REACH, LITTER_VERT, LITTER_VERT_PARS } from './sward'
import { LITTER_ROW, litterFreshU } from './undergrowth'

/** one leaf to a cell, a decimetre long */
const LOOSE: TwigSpec = {
  kind: 'plant', card: 0.1, leaf: 0, count: 0,
  paint: (['whiteoak', 'maple', 'redoak', 'ovate'] as const).map((shape, k) => (p, rnd) => {
    p.leaf(shape, 0, 0.012, 0, 0.082, 0, 0.62, 0.3 + 0.13 * k, (rnd() - 0.5) * 0.3)
    p.line([[0, 0.014], [0.003, 0.002]], 0.0022, 0.0016, 0.5, 0.4, 1)
  }),
}

export function litterMaterial(shared: Record<string, THREE.IUniform>, fog: boolean): THREE.ShaderMaterial {
  const sheet = leafSheet(LOOSE, 256, 77)
  return new THREE.ShaderMaterial({
    uniforms: {
      ...THREE.UniformsUtils.merge([THREE.UniformsLib.fog]),
      ...roadClipUniforms, ...retro.uniforms, ...sceneLightUniforms, ...shared,
      uRadius: { value: LITTER_REACH }, uLampGain: { value: 1 }, uRow: { value: LITTER_ROW }, uFresh: litterFreshU,
      uSheet: { value: sheet.map }, uSheetAux: { value: sheet.aux }, uPal: { value: paletteTexture },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <fog_pars_vertex>
      #include <logdepthbuf_pars_vertex>
      ${LITTER_VERT_PARS}
      ${BURY_PARS}
      void main() {
        ${LITTER_VERT}
        // a leaf is curled and stands a hand high at most: under it altogether
        world.y -= 0.12 * uAccum;
        vec4 mvPosition = viewMatrix * vec4(world, 1.0);
        // the drawn ground is coarser than the measured one: nearer along its own line of sight a leaf
        // stays where it was on the screen, and out of the ground
        mvPosition.xyz *= 1.0 - min(0.2, 0.03 * length(mvPosition.xyz)) / length(mvPosition.xyz);
        gl_Position = projectionMatrix * mvPosition;
        #include <logdepthbuf_vertex>
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uSheet;
      uniform sampler2D uSheetAux;
      uniform float uRow;
      uniform float uFresh;
      uniform float uLampGain;
      varying vec2 vPUv;
      varying float vRand;
      varying float vAbove;
      varying vec3 vNormal;
      varying vec3 vWorld;
      #include <fog_pars_fragment>
      #include <logdepthbuf_pars_fragment>
      ${ACCUM_PARS}
      ${LAMP_PARS}
      ${ROAD_CLIP_PARS}
      ${SCENE_LIGHT_PARS}
      ${PALETTE_GLSL}
      void main() {
        if (roadCovered(vWorld) || hardCovered(vWorld)) discard;
        vec4 s = texture2D(uSheet, vPUv);
        if (s.a < 0.5) discard;
        #include <logdepthbuf_fragment>
        vec4 x = texture2D(uSheetAux, vPUv);
        vec3 v = normalize(cameraPosition - vWorld), n = normalize(vNormal), up = vec3(0.0, 1.0, 0.0);
        n = normalize(n + vec3(x.r - 0.5, 0.0, x.g - 0.5) * 0.7);
        vec3 seen = dot(n, v) < 0.0 ? -n : n;
        // this year's bright ones among last year's brown
        float year = fract(vRand * 17.3), kind = fract(vRand * 91.7);
        vec3 c = plantColour(uRow, vRand, s.b, s.r, 0.0) * (0.62 + 0.75 * year);
        c *= mix(vec3(1.0), kind < 0.3 ? vec3(1.45, 0.72, 0.42) : kind < 0.62 ? vec3(1.4, 1.08, 0.5) : vec3(0.86, 0.84, 0.86), smoothstep(0.25, 0.9, year) * uFresh);
        // what has lain through frost and rain has lost its yellow, and goes grey
        c = mix(vec3(dot(c, vec3(0.3, 0.5, 0.2))) * vec3(0.9, 0.78, 0.64), c, 0.35 + 0.65 * uFresh);
        c = applyWeather(c, up, vWorld);
        float vis = sunVisibility(vWorld, up), ndl = dot(seen, uSlSunDir);
        float open = mix(0.45, 1.0, vAbove);
        vec3 sun = uSlSun * vis;
        vec3 lit = c * sun * (max(ndl, 0.0) * mix(0.7, 1.0, vAbove) + 0.6 * max(-ndl, 0.0) * x.b);
        lit += sun * pow(max(dot(seen, normalize(uSlSunDir + v)), 0.0), 22.0) * 0.05;
        lit += c * open * (sceneAmbient(seen) + uLampGain * gridDiffuse(vWorld, up) + lampDiffuse(vWorld, seen, uLampGain));
        gl_FragColor = vec4(lit, 1.0);
        #include <fog_fragment>
        #include <colorspace_fragment>
      }
    `,
    side: THREE.DoubleSide,
    fog,
  })
}
