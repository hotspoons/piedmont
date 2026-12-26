// Reflections of the street in everything flat that shines: windows, shopfronts, towers, puddles.
//
// The environment map gives every one of them the sky, and the sky alone, whatever is standing in
// front of them. slop-newyork (mrdoob, MIT, js/main.js) is where this comes from: its materials say
// how much of a mirror each pixel is, and one screen-space pass walks a ray off it through the depth
// buffer and shows what it meets. Here the materials say it in the frame's alpha (gloss.ts), so there
// is no second drawing of the scene and no extra attachment.
//
// WHAT IS NOT ON SCREEN. A ray that leaves the frame has nothing to hit, and in a street that is most
// of them: the window beside the car looks back at the car, the pool at its nose looks up at a
// cornice above the frame. slop-newyork shows nothing there. This falls back to the live cube the
// car's paint uses (carProbe.ts), looked up from where the surface stands rather than from where the
// cube was taken, and past its reach to the sky the material already had.
//
//   1. march       half resolution: the normal from the depth, the ray, a bisected hit. It writes the
//                  DIFFERENCE between what the surface should mirror and the sky it was lit with
//   2. composite   full resolution: that difference times the pixel's own reflectance, on top of the
//                  frame. A window's bars, the edge of a pool and a car in front are all as sharp as
//                  the frame, because the reflectance is the frame's
//
// WebGL2, GLSL, three's classic materials. The depth is the reversed float buffer the renderer already
// keeps (engine/render/depth.ts); `perspectiveDepthToViewZ` linearises either convention, and the
// logarithmic fallback is the one depth this cannot read, so it stands down there.

import * as THREE from 'three'
import { FullScreenQuad, Pass } from 'three/examples/jsm/postprocessing/Pass.js'
import { CAR_PROBE_LOOKUP, carProbeCube, carProbeDepth, carProbeLens, carProbeOn, carProbeOrigin, carProbeProxy } from './carProbe'
import { STREAM_MARK } from './streamMirror'

export interface SSRSettings {
  /** 0 … 1 of the frame's resolution the march runs at */
  scale: number
  /** coarse march steps */
  steps: number
  /** metres the ray may travel */
  maxDistance: number
  /** metres a hit may be behind the surface and still count */
  thickness: number
  /** multiplier on the reflection */
  intensity: number
  /** metres from the cube's centre at which a surface stops believing it */
  probeReach: number
}

const LENS = /* glsl */ `
#include <packing>
precision highp sampler2D;
uniform sampler2D tColor;
uniform highp sampler2D tDepth;
uniform float uNear;
uniform float uFar;
varying vec2 vUv;
float viewZAt(vec2 uv) { return perspectiveDepthToViewZ(texture2D(tDepth, uv).x, uNear, uFar); }
`

const MARCH_FRAG = /* glsl */ `
${LENS}
#include <cube_uv_reflection_fragment>
${CAR_PROBE_LOOKUP}
uniform vec3 uUp;          // straight up, in view space
uniform vec2 uProj;        // projectionMatrix[0][0], [1][1]
uniform vec2 uPixel;       // one of the frame's pixels
uniform mat4 uCamWorld;
uniform float uMaxDist;
uniform float uThickness;
uniform int uSteps;
uniform float uTime;
uniform sampler2D tSky;
uniform float uSkyGain;
uniform samplerCube tProbe;
uniform highp samplerCube tProbeDepth;
uniform vec3 uProbeLens;
uniform float uProbeOn;
uniform float uProbeReach;
uniform float uProbeProxy;
uniform vec3 uProbeOrigin;

vec3 viewPosAt(vec2 uv) {
  float z = viewZAt(uv);
  vec2 ndc = uv * 2.0 - 1.0;
  return vec3(ndc.x * -z / uProj.x, ndc.y * -z / uProj.y, z);
}
vec2 project(vec3 p) { return vec2(uProj.x * p.x / -p.z, uProj.y * p.y / -p.z) * 0.5 + 0.5; }
// interleaved gradient noise: a per-pixel offset into the first step, so the march's banding is
// a dither rather than a staircase, and the blur in the composite takes it out
float ign(vec2 px) { return fract(52.9829189 * fract(0.06711056 * px.x + 0.00583715 * px.y)); }

void main() {
  // alpha here is "there is a reflection in this texel", for the composite to weigh by
  gl_FragColor = vec4(0.0);
  float mark = texture2D(tColor, vUv).a;
  // under 0 it is a stream (streamMirror.ts), drawn with no sky of its own: what it is given is the whole
  // reflection. Between 0 and 1 is what a leaf's soft edge leaves, and no mirror
  bool stream = mark < 0.0;
  if (!stream && mark < 1.002) return;
  vec3 p0 = viewPosAt(vUv);
  if (p0.z > -0.1 || -p0.z > uFar * 0.9) return;
  // the flat it lies on, from the nearer neighbour each way so an edge does not bend it
  vec2 dx = vec2(uPixel.x, 0.0), dy = vec2(0.0, uPixel.y);
  vec3 r1 = viewPosAt(vUv + dx) - p0, l1 = p0 - viewPosAt(vUv - dx);
  vec3 u1 = viewPosAt(vUv + dy) - p0, d1 = p0 - viewPosAt(vUv - dy);
  vec3 n = normalize(cross(abs(r1.z) < abs(l1.z) ? r1 : l1, abs(u1.z) < abs(d1.z) ? u1 : d1));
  vec3 v = normalize(p0);
  if (dot(n, v) > 0.0) n = -n;
  // water lies level whatever the road under it does, and a wall stands plumb: what is left of the
  // depth's rounding would otherwise shimmer in both
  float rise = dot(n, uUp);
  bool level = rise > 0.85;
  if (stream) {
    // never quite still: the picture in it breaks and stretches as the surface tilts
    level = true;
    vec2 at = (uCamWorld * vec4(p0, 1.0)).xz;
    float t = mod(uTime, 600.0);
    vec2 tilt = sin(at.yx * 1.7 + t * 1.3) * 0.5 + sin(at * 3.9 + at.yx * 2.3 - t * 2.1) * 0.3 + sin(at.yx * 8.3 - at * 3.1 + t * 3.2) * 0.2;
    tilt *= 0.022 * (1.0 - smoothstep(30.0, 150.0, -p0.z));
    n = normalize(uUp + (vec4(tilt.x, 0.0, tilt.y, 0.0) * uCamWorld).xyz);
  } else if (level) n = uUp;
  else if (abs(rise) < 0.12) n = normalize(n - uUp * rise);
  vec3 r = reflect(v, n);
  p0 += n * (0.02 - 0.001 * p0.z);

  // THE SKY it was lit with, and what stands there as far as the cube knows
  vec3 wr = normalize((uCamWorld * vec4(r, 0.0)).xyz);
  vec3 wp = (uCamWorld * vec4(p0, 1.0)).xyz;
  vec3 sky = vec3(0.0);
  #ifdef ENVMAP_TYPE_CUBE_UV
    sky = textureCubeUV(tSky, wr, 0.0).rgb;
  #endif
  vec3 around = sky;
  // the scene is lit with more sky than there is, and a mirror must not show the surplus: a far pool came
  // out whiter than the horizon it was reflecting
  vec3 lit = sky * uSkyGain;
  if (uProbeOn > 0.5) {
    float known = 1.0 - smoothstep(uProbeReach * 0.5, uProbeReach, distance(wp, uProbeOrigin));
    if (known > 0.0) around = mix(sky, textureCube(tProbe, probeDir(wp, wr, uProbeOrigin, uProbeProxy, tProbeDepth, uProbeLens)).rgb, known);
  }

  // short steps by the surface, long ones down the street: the k-th ends at (k/N)^2 of the way
  float stepN = float(uSteps);
  float first = 0.25 + 0.75 * ign(gl_FragCoord.xy + fract(uTime) * 61.0);
  // clear of the surface it leaves before it looks for anything
  float t = 0.25 + uMaxDist * first * first / (stepN * stepN);
  float tPrev = 0.0;
  vec2 hitUv = vec2(-1.0);
  float hitT = 0.0;
  bool hit = false;
  // where the ray went in behind something and has not come out: a wall it cannot be shown to touch
  vec2 lostUv = vec2(-1.0);
  float lostT = 0.0;
  // a ray that comes straight back at the eye has nothing in the frame to meet
  if (dot(r, -v) < 0.97) for (int i = 0; i < 64; i++) {
    if (i >= uSteps) break;
    vec3 p = p0 + r * t;
    if (p.z > -uNear) break;
    vec2 uv = project(p);
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) break;
    float dz = viewZAt(uv) - p.z; // > 0: the ray is behind what the frame shows here
    if (dz > 0.02 && dz < uThickness + t * 0.03 + (t - tPrev) * 0.5) {
      // bisect between the last miss and this hit
      float a = tPrev, b = t;
      for (int k = 0; k < 5; k++) {
        float m = 0.5 * (a + b);
        vec3 pm = p0 + r * m;
        if (viewZAt(project(pm)) - pm.z > 0.0) b = m; else a = m;
      }
      hitUv = project(p0 + r * b);
      hitT = b;
      hit = true;
      break;
    }
    if (dz <= 0.02) lostUv = vec2(-1.0);
    else if (lostUv.x < 0.0) { lostUv = uv; lostT = t; }
    tPrev = t;
    float kth = (float(i) + 1.0 + first) / stepN;
    t = 0.25 + uMaxDist * kth * kth;
  }
  // in a pool it is behind that wall still, so the wall is what stands there. Off a window it is as
  // likely the car in the foreground, a street away from the ray, and the cube knows better
  if (!hit && level && lostUv.x >= 0.0) { hit = true; hitUv = lostUv; hitT = lostT; }
  vec3 seen = around;
  if (hit) {
    // fade at the screen's edge, where the next frame's ray runs off it, and with the ray's length
    vec2 edge = smoothstep(vec2(0.0), vec2(0.08), hitUv) * smoothstep(vec2(0.0), vec2(0.08), 1.0 - hitUv);
    float sure = edge.x * edge.y * (1.0 - smoothstep(0.6, 1.0, hitT / uMaxDist));
    seen = mix(around, min(texture2D(tColor, hitUv).rgb, vec3(24.0)), sure);
  }
  vec3 change = stream ? seen : seen - lit;
  if (any(isnan(change)) || any(isinf(change))) return;
  gl_FragColor = vec4(change, 1.0);
}
`

const COMPOSITE_FRAG = /* glsl */ `
${LENS}
uniform sampler2D tSSR;
uniform vec2 uSSRResolution;
uniform float uIntensity;

void main() {
  vec4 base = texture2D(tColor, vUv);
  float mirror = base.a < 0.0 ? min((1.0 - base.a) / ${STREAM_MARK.toFixed(1)}, 1.0) : clamp(base.a - 1.0, 0.0, 1.0);
  gl_FragColor = vec4(base.rgb, clamp(base.a, 0.0, 1.0));
  if (mirror <= 0.002) return;
  // the half-resolution texels round this pixel, those on the same surface only
  float z = viewZAt(vUv);
  vec4 sum = vec4(0.0);
  vec2 px = 1.0 / uSSRResolution;
  vec2 mid = (floor(vUv * uSSRResolution) + 0.5) * px;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 uv = mid + vec2(float(x), float(y)) * px;
    vec2 off = (uv - vUv) * uSSRResolution;
    float e = (viewZAt(uv) - z) / (0.02 * -z + 0.1);
    vec4 s = texture2D(tSSR, uv);
    sum += vec4(s.rgb, 1.0) * s.a * exp(-dot(off, off) * 0.9 - e * e);
  }
  if (sum.a < 1e-3) return;
  vec3 c = base.rgb + sum.rgb / sum.a * mirror * uIntensity;
  // the sky being taken back out was dimmed by whatever shades the surface: never below what is under it
  gl_FragColor.rgb = max(c, base.rgb * (1.0 - mirror) * 0.6);
}
`

const VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`

/** three samples a samplerCube bound to null as its own empty cube; the march must not count on it */
const lens = () => ({ tColor: { value: null as THREE.Texture | null }, tDepth: { value: null as THREE.Texture | null }, uNear: { value: 0.5 }, uFar: { value: 1000 } })

/**
 * The pass. Sits in the composer after the scene's RenderPass: reads the frame (colour, the
 * reflectance in its alpha, the depth texture of the composer's target) and writes it with the
 * reflections in it and the alpha back to 1.
 */
export class SSRPass extends Pass {
  private readonly getCamera: () => THREE.PerspectiveCamera
  private readonly scene: THREE.Scene
  private readonly target: THREE.WebGLRenderTarget
  private readonly march: THREE.ShaderMaterial
  private readonly composite: THREE.ShaderMaterial
  private readonly quad: FullScreenQuad
  private width = 1
  private height = 1
  private skyHeight = 0
  settings: SSRSettings = { scale: 0.5, steps: 24, maxDistance: 90, thickness: 0.6, intensity: 1, probeReach: 120 }

  constructor(scene: THREE.Scene, getCamera: () => THREE.PerspectiveCamera) {
    super()
    this.scene = scene
    this.getCamera = getCamera
    this.target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, stencilBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter })
    this.march = new THREE.ShaderMaterial({
      name: 'ssr-march',
      uniforms: {
        ...lens(),
        uUp: { value: new THREE.Vector3(0, 1, 0) }, uProj: { value: new THREE.Vector2(1, 1) }, uPixel: { value: new THREE.Vector2(1, 1) }, uCamWorld: { value: new THREE.Matrix4() },
        uMaxDist: { value: 40 }, uThickness: { value: 0.6 }, uSteps: { value: 24 }, uTime: { value: 0 },
        tSky: { value: null }, uSkyGain: { value: 1 },
        tProbe: carProbeCube, tProbeDepth: carProbeDepth, uProbeLens: carProbeLens, uProbeOn: carProbeOn, uProbeOrigin: carProbeOrigin, uProbeProxy: carProbeProxy, uProbeReach: { value: 120 },
      },
      vertexShader: VERT,
      fragmentShader: MARCH_FRAG,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    })
    this.composite = new THREE.ShaderMaterial({
      name: 'ssr-composite',
      uniforms: { ...lens(), tSSR: { value: this.target.texture }, uSSRResolution: { value: new THREE.Vector2(1, 1) }, uIntensity: { value: 1 } },
      vertexShader: VERT,
      fragmentShader: COMPOSITE_FRAG,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    })
    this.quad = new FullScreenQuad(this.march)
    this.needsSwap = true
  }

  setSize(width: number, height: number) {
    this.width = Math.max(1, width)
    this.height = Math.max(1, height)
  }

  /** the sky's prefiltered map is an atlas whose layout goes by its height (three, `generateCubeUVSize`) */
  private bindSky(env: THREE.Texture | null) {
    const h = env?.mapping === THREE.CubeUVReflectionMapping ? (env.image as { height: number }).height : 0
    this.march.uniforms.tSky.value = h ? env : null
    this.march.uniforms.uSkyGain.value = this.scene.environmentIntensity
    if (h === this.skyHeight) return
    this.skyHeight = h
    const mip = Math.log2(h) - 2
    this.march.defines = h
      ? { ENVMAP_TYPE_CUBE_UV: '', CUBEUV_TEXEL_WIDTH: 1 / (3 * Math.max(2 ** mip, 7 * 16)), CUBEUV_TEXEL_HEIGHT: 1 / h, CUBEUV_MAX_MIP: `${mip.toFixed(1)}` }
      : {}
    this.march.needsUpdate = true
  }

  render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget) {
    const depth = readBuffer.depthTexture
    if (!depth || renderer.capabilities.logarithmicDepthBuffer) {
      this.needsSwap = false
      return
    }
    this.needsSwap = true
    const s = this.settings
    const scale = Math.min(1, Math.max(0.2, s.scale))
    const w = Math.max(1, Math.round(this.width * scale)), h = Math.max(1, Math.round(this.height * scale))
    if (this.target.width !== w || this.target.height !== h) this.target.setSize(w, h)
    const camera = this.getCamera()
    const prevTarget = renderer.getRenderTarget()
    const prevAutoClear = renderer.autoClear
    renderer.autoClear = false

    this.bindSky(this.scene.environment)
    const mu = this.march.uniforms
    mu.tColor.value = readBuffer.texture
    mu.tDepth.value = depth
    mu.uNear.value = camera.near
    mu.uFar.value = camera.far
    mu.uProj.value.set(camera.projectionMatrix.elements[0], camera.projectionMatrix.elements[5])
    mu.uUp.value.set(0, 1, 0).transformDirection(camera.matrixWorldInverse)
    mu.uPixel.value.set(1 / readBuffer.width, 1 / readBuffer.height)
    mu.uCamWorld.value.copy(camera.matrixWorld)
    mu.uMaxDist.value = s.maxDistance
    mu.uThickness.value = s.thickness
    mu.uSteps.value = Math.max(4, Math.min(64, Math.round(s.steps)))
    mu.uTime.value = performance.now() / 1000
    mu.uProbeReach.value = Math.max(1, s.probeReach)
    renderer.setRenderTarget(this.target)
    this.quad.material = this.march
    this.quad.render(renderer)

    const cu = this.composite.uniforms
    cu.tColor.value = readBuffer.texture
    cu.tDepth.value = depth
    cu.uNear.value = camera.near
    cu.uFar.value = camera.far
    cu.uSSRResolution.value.set(w, h)
    cu.uIntensity.value = s.intensity
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer)
    this.quad.material = this.composite
    this.quad.render(renderer)

    renderer.autoClear = prevAutoClear
    renderer.setRenderTarget(prevTarget)
  }

  dispose() {
    this.target.dispose()
    this.march.dispose()
    this.composite.dispose()
    this.quad.dispose()
  }
}
