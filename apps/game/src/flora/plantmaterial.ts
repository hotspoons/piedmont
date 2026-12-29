// The one material family for everything grown by treegen.ts: leaves, wood, their shadows, and the
// G-buffer the impostor baker photographs.
//
// Lit by three's own chunks (MeshLambertMaterial with injections), so the sun, the sky, the shadow
// cascades and the fog are the road's. Lambert and not Standard for the reason trees.ts recorded:
// a leaf card shades every fragment it covers, and the PBR wrapper cost twice as much a frame.
import { DRY_PARS, dryUniforms } from '../visuals/dry'
import * as THREE from 'three'
import { installRoadClip } from '../visuals/roadcover'
import { injectLeafTranslucency } from '../visuals/leaves'
import type { BarkKind } from './bark'
import { barkSheet } from './bark'
import type { LeafSheet } from './leafatlas'
import { SHADOW_AREA, SHADOW_LOD, DITHER_GLSL, LOD_GLSL, lodUniforms, type LodTuning, PART_COVER_GLSL } from './lodmath'
import { PALETTE_GLSL, paletteTexture } from './palette'

type Shader = { vertexShader: string; fragmentShader: string; uniforms: Record<string, { value: unknown }> }

/** Shared by reference by every plant program. */
/** how far plants move in the usual breeze */
export const PLANT_WIND = 0.35
export const plantUniforms = {
  ...lodUniforms,
  ...dryUniforms,
  uPal: { value: paletteTexture as THREE.Texture },
  uPlantTime: { value: 0 },
  /** 0 calm … 1 a stiff breeze */
  uPlantWind: { value: PLANT_WIND },
  uPlantWindDir: { value: new THREE.Vector2(0.85, 0.53) },
  /** how strongly the baked crown occlusion counts */
  uPlantOcc: { value: 1 },
  /** share of the leaves still on deciduous trees is per material; this is the instance spread of turning */
  uPlantTurn: { value: 0.7 },
  /** samples a pixel of the picture has: what a twig thinner than a pixel can be shared out over */
  uPlantSamples: { value: 1 },
}

/** Under a closed canopy little sky is left, and it has come through leaves. One rule for the mesh and the card. */
export const STAND_GLSL = /* glsl */ `
  // stand: 0 in the open, 1 with crowns all round; up: 0 at the foot, 1 at the top
  // x the shade of leaves overhead, y that of bare stems and twigs: a winter sun is low, and comes through the whole wood
  vec2 standAt(float stand, float up, float leaf) {
    return stand * vec2((1.0 - smoothstep(0.3, 0.78, up)) * leaf, (1.0 - 0.45 * smoothstep(0.55, 1.0, up)) * (1.0 - leaf));
  }
`
export const STAND_LIGHT_GLSL = /* glsl */ `
  vec3 standSky(vec2 s) { return mix(vec3(1.0), vec3(0.46, 0.43, 0.34), s.x) * (1.0 - 0.36 * s.y); }
  vec3 standSun(vec2 s) { return mix(vec3(1.0), vec3(0.68, 0.64, 0.53), s.x) * (1.0 - 0.62 * s.y); }
`

/**
 * LEAVES FALL OFF TWIGS. A card is a twig with its leaves on; when they go the card stays and shows the bare
 * wood of it (the sheet's aux alpha). A crown used to lose the card and with it everything finer than a
 * finger, so a wood in January was poles. Which cards are bare is the card's own number, not its rank: thinning
 * a crown with distance must not change how much leaf is on it.
 */
export const LEAFED_GLSL = /* glsl */ `
  // 1 a card in leaf, 0 a bare twig; and how much of a summer's shade the crown still gives itself
  float leafed(float own, float share) { return share > 0.999 || own < share ? 1.0 : 0.0; }
  // what still hangs when the others are down is dry, and lets a fifth of the light through
  float leafSap(float share) { return 0.2 + 0.8 * smoothstep(0.0, 0.5, share); }
  float openSky(float sky, float share) { return mix(1.0, sky, 0.22 + 0.78 * share); }
`

const VERT_PARS = /* glsl */ `
  attribute vec3 aOff;
  attribute vec4 aPlant; // rank, open sky, flex, random
  uniform float uPlantTime;
  uniform float uPlantWind;
  uniform vec2 uPlantWindDir;
  uniform float uPlantHeight;
  uniform float uPlantShare;
  uniform float uMelt;
  uniform float uBare;   // the sheet has bare twigs
  varying float vLeafed;
  ${LEAFED_GLSL}
  attribute vec2 aFade; // when this tree began to change hands (lodmath.ts, stepFade), and how deep in a wood it stands
  varying vec2 vStand;
  ${STAND_GLSL}
  varying vec2 vPUv;
  varying vec4 vPlant; // open sky, random, mesh share, instance hash
  ${LOD_GLSL}
  ${DRY_PARS}
  vec3 plantWind(vec3 p, vec3 org, float h, float flex, float r) {
    // gusts travel downwind across the country; each tree answers late by its own amount
    float along = dot(org.xz, uPlantWindDir);
    float gust = 0.5 + 0.5 * sin(uPlantTime * 0.55 - along * 0.035 + h * 1.7) * sin(uPlantTime * 0.23 - along * 0.011 + h * 5.0);
    float up = clamp(p.y / uPlantHeight, 0.0, 1.0);
    float trunk = up * up * (0.25 + 0.75 * gust) * (0.7 + 0.3 * sin(uPlantTime * 1.1 + h * 40.0)) * uPlantHeight * 0.012;
    float limb = flex * flex * (0.35 + gust) * sin(uPlantTime * (1.7 + h) + p.x * 0.6 + p.z * 0.5 + h * 20.0) * 0.11;
    float leaf = flex * (0.3 + gust) * sin(uPlantTime * (5.0 + 3.0 * r) + r * 60.0) * 0.022;
    return (vec3(uPlantWindDir.x, 0.0, uPlantWindDir.y) * (trunk + limb) + vec3(0.0, limb * 0.45, 0.0) + vec3(leaf, leaf * 0.7, -leaf)) * uPlantWind * 2.0;
  }
`

const vertBody = (leaf: boolean, shadow = false) => /* glsl */ `
  vec3 transformed = position;
  {
    vPUv = uv;
    #ifdef USE_INSTANCING
      mat4 pm = modelMatrix * instanceMatrix;
    #else
      mat4 pm = modelMatrix;
    #endif
    vec3 org = pm[3].xyz;
    float h = plantHash(org.xz);
    float ppm = plantPpm(org, h);
    // a shadow map is coarser than the screen: it is cast by about a third of the crown, grown to cover the same
    float keep = plantKeep(${shadow ? `min(ppm, uLodShade.x) * ${SHADOW_LOD}, uLodShade` : leaf ? 'ppm, uLodA' : 'ppm, uLodWood'});
    float cs = cardScale(aPlant.x${leaf ? ' / (uBare > 0.5 ? 1.0 : max(uPlantShare, 1e-3))' : ''}, keep)${shadow ? ` * sqrt(max(keep, ${SHADOW_AREA}))` : ''};
    vLeafed = leafed(aPlant.w, uPlantShare);
    vPlant = vec4(openSky(aPlant.y, uPlantShare), aPlant.w, uMelt > 0.5 ? 1.0 : fadeShare(aFade.x), h);
    ${leaf
      ? 'transformed += aOff * (cs * (uPlantShare < 0.999 && uBare < 0.5 ? min(1.25, inversesqrt(uPlantShare)) : 1.0) - 1.0);'
      : 'transformed += aOff * (min(1.0, cs) - 1.0);'}
    vStand = uMelt > 0.5 ? vec2(0.0) : standAt(aFade.y, position.y / uPlantHeight, uPlantShare);
    if (uMelt > 0.5) transformed *= plantMelt(ppm);
    // the wind blows in the world; bring it into the plant's own turned and scaled frame
    vec3 w = plantWind(position, org, h, aPlant.z, aPlant.w);
    mat3 im = mat3(pm);
    transformed += (transpose(im) * w) / max(1e-4, dot(im[0], im[0]));
    ${shadow ? '' : '// a branch that has grown into the house: the whole of the card or the ring goes to its middle\n    if (uIndoors > 0.5 && isDry((pm * vec4(position - aOff, 1.0)).xyz)) transformed = position - aOff;'}
  }
`

const LEAF_FRAG_PARS = /* glsl */ `
  uniform sampler2D uSheet;
  uniform sampler2D uSheetAux;
  uniform float uRow;
  uniform float uPlantOcc;
  uniform float uPlantTurn;
  uniform float uPlantShare;
  ${LEAFED_GLSL}
  varying vec2 vPUv;
  varying vec4 vPlant;
  varying float vLeafed;
  float leafThin = 1.0;
  varying vec2 vStand;
  ${STAND_LIGHT_GLSL}
  vec4 plantAux;
  ${PALETTE_GLSL}
  ${DITHER_GLSL}
  ${PART_COVER_GLSL}
  // where on the ramp a leaf sits, before the tree's own offset: its own number, the twig's, and the sun it gets
  float leafTurn(float own, float twig, float sky) { return 0.5 * own + 0.25 * twig + 0.25 * sky; }
  vec3 plantNormal(vec3 n, vec2 t, float k) {
    vec3 px = dFdx(vViewPosition), py = dFdy(vViewPosition);
    vec2 ux = dFdx(vPUv), uy = dFdy(vPUv);
    float det = ux.x * uy.y - ux.y * uy.x;
    vec3 T = (px * uy.y - py * ux.y) * sign(det), B = (py * ux.x - px * uy.x) * sign(det);
    // vViewPosition is minus the view position, hence the minus
    float s = inversesqrt(max(max(dot(T, T), dot(B, B)), 1e-20));
    return normalize(n - (T * t.x + B * t.y) * s * k);
  }
`

const HAND_OVER = /* glsl */ `
  if (vPlant.z < 0.999 && plantDither(gl_FragCoord.xy) >= vPlant.z) discard;
`

const OCCLUDE = /* glsl */ `
  {
    // light bounces about inside a crown: even its heart is not black
    float sky = mix(1.0, (0.3 + 0.7 * vPlant.x) * SELF_AO, uPlantOcc);
    reflectedLight.indirectDiffuse *= sky * standSky(vStand);
    // what the shadow map is too coarse to catch, deep in the crown
    reflectedLight.directDiffuse *= mix(1.0, smoothstep(0.02, 0.42, vPlant.x), 0.6 * uPlantOcc) * standSun(vStand);
  }
`

/** the shadow pass must not carry the logarithmic depth (visuals/shading.ts, linearShadowDepth) */
function linearDepth(s: Shader) {
  s.vertexShader = s.vertexShader.replace('#include <logdepthbuf_pars_vertex>', '').replace('#include <logdepthbuf_vertex>', '')
  s.fragmentShader = s.fragmentShader.replace('#include <logdepthbuf_pars_fragment>', '').replace('#include <logdepthbuf_fragment>', '')
}

function vertex(s: Shader, leaf: boolean, shadow = false) {
  s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${VERT_PARS}`).replace('#include <begin_vertex>', vertBody(leaf, shadow))
}

export interface PlantMaterials {
  leaf: THREE.MeshLambertMaterial
  wood: THREE.MeshLambertMaterial
  leafDepth: THREE.MeshDepthMaterial
  woodDepth: THREE.MeshDepthMaterial
  own: { uPlantHeight: { value: number }; uPlantShare: { value: number }; uRow: { value: number }; uMelt: { value: number }; uBare: { value: number } }
  sheet: LeafSheet
  bark: { map: THREE.DataTexture; aux: THREE.DataTexture }
}

/** a winter crown has more twigs than the dozen a card draws: seen as a share of the sky, each stands for this many */
const TWIGS = '1.5'

/** is there anything on its cards today: leaves, or the twigs they fell from */
export const showsCards = (m: PlantMaterials) => m.own.uBare.value > 0.5 || m.own.uPlantShare.value > 0.02

export function plantMaterials(sheet: LeafSheet, bark: BarkKind, row: number, height: number, barkSize = 512, lod?: LodTuning, flat = false): PlantMaterials {
  const wood = barkSheet(bark, barkSize)
  const own = { uPlantHeight: { value: height }, uPlantShare: { value: 1 }, uRow: { value: row }, uMelt: { value: lod ? 1 : 0 }, uBare: { value: sheet.bare ? 1 : 0 } }
  // small plants have a rule of their own: they thin and shrink into the ground, not into a card
  if (lod) Object.assign(own, { uLodA: { value: [lod.full, lod.thin, lod.least, 0] }, uLodShade: { value: [lod.full, lod.thin, lod.least, 0] }, uLodWood: { value: [lod.full, lod.thin, lod.least, 0] }, uLodB: { value: [lod.swapHi, lod.swapLo] } })
  const leafU = { uSheet: { value: sheet.map }, uSheetAux: { value: sheet.aux } }
  const woodU = { uSheet: { value: wood.map }, uSheetAux: { value: wood.aux } }

  const leaf = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, alphaTest: 0.5 })
  leaf.alphaToCoverage = true
  injectLeafTranslucency(leaf, 'leafThin', 'vPlant.x')
  const chain = (mat: THREE.Material, f: (s: Shader) => void, key: string) => {
    const prev = mat.onBeforeCompile, pk = mat.customProgramCacheKey.bind(mat)
    mat.onBeforeCompile = (s, r) => { prev?.call(mat, s, r); f(s as unknown as Shader) }
    mat.customProgramCacheKey = () => `${pk()}|${key}`
  }
  chain(leaf, (s) => {
    Object.assign(s.uniforms, plantUniforms, own, leafU)
    vertex(s, true)
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n#define SELF_AO 1.0`)
      .replace('#include <lights_lambert_pars_fragment>', `#include <lights_lambert_pars_fragment>\n${LEAF_FRAG_PARS}`)
      .replace('#include <map_fragment>', /* glsl */ `
        ${HAND_OVER}
        vec4 sheet = texture2D(uSheet, vPUv);
        plantAux = texture2D(uSheetAux, vPUv);
        diffuseColor.a = sheet.a;
        float turn = leafTurn(sheet.g, vPlant.y, vPlant.x) + (vPlant.w - 0.62) * uPlantTurn;
        diffuseColor.rgb = plantColour(uRow, turn, sheet.b, sheet.r, 0.0);
        leafThin = plantAux.b * leafSap(uPlantShare);
        vec2 texels = fwidth(vPUv) * vec2(textureSize(uSheetAux, 0));
        if (vLeafed < 0.5) {
          // nearer than its texels are fine a twig has an edge; further off it has a share of the pixel
          float small = max(texels.x, texels.y), soft = 0.5 * clamp(small, 0.05, 1.0);
          diffuseColor.a = mix(smoothstep(0.5 - soft, 0.5 + soft, plantAux.a), min(1.0, plantAux.a * ${TWIGS}), smoothstep(0.7, 1.5, small));
          diffuseColor.rgb = plantColour(uRow, 0.0, 0.0, 0.12 + 0.34 * vPlant.y, 0.0);
          leafThin = 0.0;
          plantAux = vec4(0.5, 0.5, 0.0, 1.0);
        }
      `)
      .replace('#include <alphatest_fragment>', `
        if (vLeafed < 0.5) { diffuseColor.a = partCover(diffuseColor.a, gl_FragCoord.xy); if (diffuseColor.a <= 0.0) discard; }
        else {
        #include <alphatest_fragment>
        }`)
      // the normal is the crown's: it does not flip with the card, or every crown is salt and pepper
      .replace('#include <normal_fragment_maps>', 'normal = plantNormal(normalize(vNormal), plantAux.rg * 2.0 - 1.0, 0.75);')
      .replace('#include <aomap_fragment>', OCCLUDE)
    // a leaf on the ground must not sink where the drawn terrain is coarser than the measured one:
    // brought nearer along its own line of sight it stays exactly where it was on the screen
    if (flat) s.vertexShader = s.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\nmvPosition.xyz *= 1.0 - min(0.3, 0.06 * length(mvPosition.xyz)) / length(mvPosition.xyz);\ngl_Position = projectionMatrix * mvPosition;')
  }, flat ? 'plant-leaf-flat' : 'plant-leaf')

  const trunk = new THREE.MeshLambertMaterial()
  installRoadClip(trunk)
  chain(trunk, (s) => {
    Object.assign(s.uniforms, plantUniforms, own, woodU)
    vertex(s, false)
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n#define SELF_AO plantAux.b`)
      .replace('#include <lights_lambert_pars_fragment>', `#include <lights_lambert_pars_fragment>\n${LEAF_FRAG_PARS}`)
      .replace('#include <map_fragment>', /* glsl */ `
        ${HAND_OVER}
        vec4 sheet = texture2D(uSheet, vPUv);
        plantAux = texture2D(uSheetAux, vPUv);
        // the same bark at a tenth of the scale breaks the repeat up a long stem
        float wide = texture2D(uSheet, vPUv * 0.13 + 0.37).g;
        diffuseColor.rgb = plantColour(uRow, 0.0, 0.0, sheet.r * (0.75 + 0.5 * wide), sheet.g) * (0.85 + 0.3 * vPlant.w);
      `)
      .replace('#include <normal_fragment_maps>', 'normal = plantNormal(normalize(vNormal), plantAux.rg * 2.0 - 1.0, 1.0);')
      .replace('#include <aomap_fragment>', OCCLUDE)
  }, 'plant-wood')

  // a shadow is handed over texel by texel, as the picture is pixel by pixel: the card casts into the rest
  const depth = (isLeaf: boolean) => {
    const m = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide })
    m.onBeforeCompile = (raw) => {
      const s = raw as unknown as Shader
      linearDepth(s)
      Object.assign(s.uniforms, plantUniforms, own, leafU)
      vertex(s, isLeaf, true)
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D uSheet; uniform sampler2D uSheetAux;\nvarying vec2 vPUv;\nvarying vec4 vPlant;\nvarying float vLeafed;\n' + DITHER_GLSL)
        .replace('#include <map_fragment>', `if (vPlant.z < 0.999 && plantDither(gl_FragCoord.xy) >= vPlant.z) discard;\n${isLeaf ? `if (vLeafed > 0.5 ? texture2D(uSheet, vPUv).a < 0.5 : texture2D(uSheetAux, vPUv).a * ${TWIGS} <= plantDither(gl_FragCoord.xy)) discard;` : ''}`)
    }
    m.customProgramCacheKey = () => (isLeaf ? 'plant-leaf-depth' : 'plant-wood-depth')
    return m
  }
  return { leaf, wood: trunk, leafDepth: depth(true), woodDepth: depth(false), own, sheet, bark: wood }
}

/** What the impostor baker draws with: no light, two targets of facts (lod/impostors.ts). */
export function plantGBuffer(m: PlantMaterials, isLeaf: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    side: THREE.DoubleSide,
    uniforms: {
      uSheet: { value: isLeaf ? m.sheet.map : m.bark.map },
      uSheetAux: { value: isLeaf ? m.sheet.aux : m.bark.aux },
      uPlantShare: m.own.uPlantShare,
      uBare: m.own.uBare,
      uDepth: { value: new THREE.Vector2(0, 1) },
    },
    vertexShader: /* glsl */ `
      in vec4 aPlant; in vec3 aOff;
      uniform float uPlantShare; uniform float uBare;
      ${LEAFED_GLSL}
      out float vLeafed;
      out vec2 vPUv; out vec4 vPlant; out vec3 vN; out vec3 vViewPosition;
      void main() {
        vPUv = uv; vPlant = aPlant; vPlant.y = openSky(aPlant.y, uPlantShare); vLeafed = leafed(aPlant.w, uPlantShare);
        vec3 p = position;
        ${isLeaf ? 'if (uBare < 0.5) p += aOff * (aPlant.x > uPlantShare ? -1.0 : (uPlantShare < 0.999 ? min(1.25, inversesqrt(uPlantShare)) : 1.0) - 1.0);' : ''}
        vN = normalMatrix * normal;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vViewPosition = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      precision highp float;
      layout(location = 0) out vec4 oMain;
      layout(location = 1) out vec4 oAux;
      uniform sampler2D uSheet; uniform sampler2D uSheetAux; uniform vec2 uDepth;
      in float vLeafed; in vec2 vPUv; in vec4 vPlant; in vec3 vN; in vec3 vViewPosition;
      ${DITHER_GLSL}
      void main() {
        vec4 s = texture(uSheet, vPUv), a = texture(uSheetAux, vPUv);
        ${isLeaf ? `if (vLeafed > 0.5 ? s.a < 0.5 : a.a * ${TWIGS} <= plantDither(gl_FragCoord.xy)) discard;` : ''}
        vec3 n = normalize(vN);
        float d = clamp((vViewPosition.z - uDepth.x) / uDepth.y, 0.0, 1.0);
        ${isLeaf
          ? 'oMain = vec4(s.r, 0.5 * s.g + 0.25 * vPlant.w + 0.25 * vPlant.y, 1.0, 1.0); if (vLeafed < 0.5) oMain = vec4(0.12 + 0.34 * vPlant.w, 0.0, 0.0, 1.0);'
          : 'oMain = vec4(s.r, s.g, 0.0, 1.0);'}
        oAux = vec4(n.xy * 0.5 + 0.5, 1.0 - d, vPlant.y ${isLeaf ? '' : '* a.b'});
      }`,
  })
}
