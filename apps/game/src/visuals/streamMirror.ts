// Streams in the screen-space reflections (ssr.ts).
//
// A lake has a flat surface and one middle, so it can own a mirror plane or a capture (waterReflect.ts,
// waterProbes.ts). A stream has neither: it runs downhill for miles, and all it ever mirrored was the
// sky, so one in the woods was a white road between dark trees (Rich, 2026-12-26). The pass that puts
// the street in puddles and windows needs nothing but the frame, and off the frame it has the live
// capture at the car, so a stream joins that.
//
// The pass is told what is a mirror by the frame's alpha (gloss.ts), and that cannot come from the
// water's own draw: it is blended, and its alpha is how much of the bed it hides. So the same ribbons
// are drawn once more, writing alpha and nothing else.
//
// Glass and puddles write 1 + how much they reflect, and the pass gives them the difference between
// the sky they were lit with and what stands there. On a surface that is half reflection the leavings
// of that sum were a grey film. So a stream goes the other way from 1 instead, draws itself with no
// sky at all, and gets the whole of its reflection from the pass; at an edge the two mix as any colour
// does. It goes a long way (STREAM_MARK): the soft edge of every leaf leaves some alpha between 0 and 1
// behind, and when a stream's mark was in there too, trees glittered with sky (2026-12-26).
// Drawn by any other camera, into the car's cube say, or with the pass off, it keeps its sky.
import * as THREE from 'three'
import * as T from '../tuning'
import { WATER_FRAG_NORMAL, WATER_FRAG_PARS, WATER_VERT_BODY, WATER_VERT_PARS, type WaterWaveUniforms } from '../world/waterShader'

/** the frame's alpha on a stream is 1 - this * its reflectance: under 0 for any that shows */
export const STREAM_MARK = 64

/** the camera the reflection pass runs for, null while there is no pass; set each frame before the draw */
export const streamMirror = { camera: null as THREE.Camera | null }

/** The stream's own draw: its sky goes when the pass will bring one. After injectWaterReflect. */
export function injectStreamSky(shader: { fragmentShader: string; uniforms: Record<string, THREE.IUniform> }, own: THREE.IUniform): void {
  shader.uniforms.uOwnSky = own
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nuniform float uOwnSky;')
    .replace('#include <lights_fragment_maps>', '#include <lights_fragment_maps>\n#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )\n  radiance *= uOwnSky;\n#endif')
    .replace('vec3 sky = getIBLRadiance(skyV, skyN, uSkyRough);', 'vec3 sky = getIBLRadiance(skyV, skyN, uSkyRough) * uOwnSky;')
}

export function streamMirrorMaterial(water: THREE.MeshStandardMaterial, u: WaterWaveUniforms): THREE.ShaderMaterial {
  const uOpacity = { value: water.opacity }, uRough = { value: water.roughness }
  const mat = new THREE.ShaderMaterial({
    name: 'stream-mirror',
    uniforms: { ...(u as unknown as Record<string, THREE.IUniform>), uOpacity, uRough },
    vertexShader: /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
${WATER_VERT_PARS}
varying vec3 vViewPosition;
void main() {
  #include <begin_vertex>
  ${WATER_VERT_BODY}
  vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0);
  vViewPosition = -mvPosition.xyz;
  // a hair nearer the eye than the water it lies on, along the ray, so it covers the same pixels
  mvPosition.xyz *= 0.9995;
  gl_Position = projectionMatrix * mvPosition;
  #include <logdepthbuf_vertex>
}`,
    fragmentShader: /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
${WATER_FRAG_PARS}
uniform float uSkyReflect;
uniform float uOpacity;
uniform float uRough;
varying vec3 vViewPosition;
void main() {
  #include <logdepthbuf_fragment>
  vec3 normal = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
  ${WATER_FRAG_NORMAL}
  float ndv = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
  // the two ways the water's own draw shows sky: SKY_BODY in waterReflect.ts, and the plain
  // reflectance of a wet surface under what that leaves
  float share = clamp(uSkyReflect * (0.08 + 0.92 * pow(1.0 - ndv, 3.0)) * smoothstep(0.0, 0.8, max(vWater.x, 0.0)), 0.0, 1.0);
  // Karis's fit of the split-sum table, for water's four hundredths
  vec4 k = uRough * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04);
  float a004 = min(k.x * k.x, exp2(-9.28 * ndv)) * k.x + k.y;
  float wet = 0.04 * (-1.04 * a004 + k.z) + 1.04 * a004 + k.w;
  float mirror = (share + (1.0 - share) * wet) * uOpacity * waterEdge();
  gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0 - ${STREAM_MARK.toFixed(1)} * clamp(mirror, 0.0, 1.0));
}`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.ZeroFactor,
    blendDst: THREE.OneFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.ZeroFactor,
  })
  // read each time: a style may change them, and the plain water (WATER_FANCY 0) has no part in this
  mat.onBeforeRender = (_r, _s, camera) => { uOpacity.value = T.WATER_FANCY >= 0.5 && camera === streamMirror.camera ? water.opacity : 0; uRough.value = water.roughness }
  return mat
}
