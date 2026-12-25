// Screen-space reflections for the wet road: what the puddles mirror.
//
// The environment map gives a pool the sky. What makes slop-newyork's streets read (mrdoob,
// js/main.js: a half-resolution SSRNode over an MRT G-buffer) is that the pools also mirror the
// cars, the lamps and the buildings standing in them, and that is a screen-space pass: for every
// pixel of pavement that can reflect, a ray is walked from the pavement, off its normal, through
// the depth buffer of the frame just drawn, and whatever it hits is what the pool shows.
//
// THREE PASSES, after the scene is drawn and before anti-aliasing (main.ts, the composer):
//   1. the mask: the pavement meshes alone (layer SSR_LAYER, the scene's override material), at
//      half resolution, writing how reflective each pixel is (puddles.ts: the same field the road
//      shader darkens by), the roughness under the water and the view-space depth
//   2. the march: a full-screen pass at the same half resolution, reading the frame's colour and
//      depth, off a level surface (standing water is), so no normal buffer is drawn. A hit is
//      refined by bisection
//   3. the composite: the reflection added to the frame where the mask says so, faded by the
//      roughness, and only where the mask's depth agrees with the frame's (a car standing on the
//      road is drawn over the road, not reflected through)
//
// WebGL2, GLSL, three's classic materials — nothing here needs WebGPU. The depth is the reversed
// float buffer the renderer already keeps (engine/render/depth.ts); `perspectiveDepthToViewZ`
// linearises either convention, and the logarithmic fallback is the one depth this pass cannot
// read, so it stands down there.

import * as THREE from 'three'
import { FullScreenQuad, Pass } from 'three/examples/jsm/postprocessing/Pass.js'
import { puddleMaskMaterial } from './puddles'

/** the layer the pavement meshes are on, so the mask pass draws them and nothing else */
export const SSR_LAYER = 5

export interface SSRSettings {
  /** 0 … 1 of the frame's resolution the passes run at */
  scale: number
  /** coarse march steps */
  steps: number
  /** metres the ray may travel */
  maxDistance: number
  /** metres a hit may be behind the surface and still count */
  thickness: number
  /** multiplier on the reflection */
  intensity: number
}

const MARCH_FRAG = /* glsl */ `
#include <packing>
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform sampler2D tMask;
uniform vec3 uUp;          // straight up, in view space
uniform vec2 uProj;        // projectionMatrix[0][0], [1][1]
uniform float uNear;
uniform float uFar;
uniform vec2 uResolution;  // of this pass
uniform float uMaxDist;
uniform float uThickness;
uniform int uSteps;
uniform float uTime;
varying vec2 vUv;

float viewZAt(vec2 uv) {
  return perspectiveDepthToViewZ(texture2D(tDepth, uv).x, uNear, uFar);
}
vec3 viewPosAt(vec2 uv, float z) {
  vec2 ndc = uv * 2.0 - 1.0;
  return vec3(ndc.x * -z / uProj.x, ndc.y * -z / uProj.y, z);
}
vec2 project(vec3 p) {
  return vec2(uProj.x * p.x / -p.z, uProj.y * p.y / -p.z) * 0.5 + 0.5;
}
// interleaved gradient noise: a per-pixel offset into the first step, so the march's banding is
// a dither rather than a staircase, and the half-res blur in the composite takes it out
float ign(vec2 px) { return fract(52.9829189 * fract(0.06711056 * px.x + 0.00583715 * px.y)); }

void main() {
  vec4 mask = texture2D(tMask, vUv);
  if (mask.r <= 0.002) { gl_FragColor = vec4(0.0); return; }
  float z0 = viewZAt(vUv);
  if (z0 > -0.1 || z0 < -uFar * 0.9) { gl_FragColor = vec4(0.0); return; }
  vec3 p0 = viewPosAt(vUv, z0);
  // water lies level, whatever the road under it does; the depth's own slope is noise at this scale, and a
  // ray thrown off it finds the pool it came from
  vec3 n = uUp;
  vec3 v = normalize(p0);
  vec3 r = reflect(v, n);
  // a ray that comes back toward the camera (the pavement seen from well above) has nothing in
  // the frame to hit
  float facing = dot(r, -v);
  if (facing > 0.98) { gl_FragColor = vec4(0.0); return; }
  // short steps by the pool, long ones down the street: the k-th ends at (k/N)^2 of the way
  float stepN = float(uSteps);
  float jitter = ign(gl_FragCoord.xy + fract(uTime) * 61.0);
  float first = 0.25 + 0.75 * jitter;
  // clear of the road it leaves before it looks for anything
  float t = 0.25 + uMaxDist * first * first / (stepN * stepN);
  float tPrev = 0.0;
  vec2 hitUv = vec2(-1.0);
  float hitT = 0.0;
  bool hit = false;
  // where the ray went in behind something and has not come out: a wall it cannot be shown to touch
  vec2 lostUv = vec2(-1.0);
  float lostT = 0.0;
  for (int i = 0; i < 64; i++) {
    if (i >= uSteps) break;
    vec3 p = p0 + r * t;
    if (p.z > -uNear) break;
    vec2 uv = project(p);
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) break;
    float sz = viewZAt(uv);
    float dz = sz - p.z; // > 0: the ray is behind what the frame shows here
    if (dz > 0.02 && dz < uThickness + t * 0.03 + (t - tPrev) * 0.5) {
      // bisect between the last miss and this hit
      float a = tPrev, b = t;
      for (int k = 0; k < 5; k++) {
        float m = 0.5 * (a + b);
        vec3 pm = p0 + r * m;
        float dm = viewZAt(project(pm)) - pm.z;
        if (dm > 0.0) b = m; else a = m;
      }
      vec3 ph = p0 + r * b;
      hitUv = project(ph);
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
  // it is behind it still, so that is what stands there; without it the sky would shine through the wall
  if (!hit && lostUv.x >= 0.0) { hit = true; hitUv = lostUv; hitT = lostT; }
  if (!hit) { gl_FragColor = vec4(0.0); return; }
  // fade at the screen's edge (the reflection would run off the frame) and with distance along the ray
  vec2 edge = smoothstep(vec2(0.0), vec2(0.08), hitUv) * smoothstep(vec2(0.0), vec2(0.08), 1.0 - hitUv);
  float fade = edge.x * edge.y * (1.0 - smoothstep(0.6, 1.0, hitT / uMaxDist));
  vec3 c = texture2D(tColor, hitUv).rgb;
  gl_FragColor = vec4(c * fade, fade);
}
`

const COMPOSITE_FRAG = /* glsl */ `
#include <packing>
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform sampler2D tSSR;
uniform sampler2D tMask;
uniform vec2 uSSRResolution;
uniform float uNear;
uniform float uFar;
uniform float uIntensity;
varying vec2 vUv;

void main() {
  vec4 base = texture2D(tColor, vUv);
  vec4 mask = texture2D(tMask, vUv);
  if (mask.r <= 0.002) { gl_FragColor = base; return; }
  // the mask was drawn from the pavement alone: where the frame shows something nearer (a car, a
  // kerb, a tree) the pavement is behind it and must not reflect through
  float sceneZ = -perspectiveDepthToViewZ(texture2D(tDepth, vUv).x, uNear, uFar);
  if (abs(mask.b - sceneZ) > 0.015 * sceneZ + 0.25) { gl_FragColor = base; return; }
  // the reflection, blurred a little by the roughness under the water (a 3x3 tap at half res)
  float rough = clamp(mask.g, 0.0, 1.0);
  float spread = mix(0.5, 2.0, smoothstep(0.08, 0.5, rough));
  vec2 px = spread / uSSRResolution;
  vec4 s = vec4(0.0);
  s += texture2D(tSSR, vUv) * 4.0;
  s += texture2D(tSSR, vUv + vec2(px.x, 0.0)) * 2.0;
  s += texture2D(tSSR, vUv - vec2(px.x, 0.0)) * 2.0;
  s += texture2D(tSSR, vUv + vec2(0.0, px.y)) * 2.0;
  s += texture2D(tSSR, vUv - vec2(0.0, px.y)) * 2.0;
  s += texture2D(tSSR, vUv + px);
  s += texture2D(tSSR, vUv - px);
  s += texture2D(tSSR, vUv + vec2(px.x, -px.y));
  s += texture2D(tSSR, vUv - vec2(px.x, -px.y));
  s /= 16.0;
  // matte stretches reflect nothing; the gloss under a pool reflects it all
  float roughFade = 1.0 - smoothstep(0.55, 0.75, rough);
  // what the ray found stands IN FRONT of the sky the material has already put in the pool: it takes the
  // sky's place, it is not added to it. (s is weighted by its hits, so s.rgb / s.a is their colour)
  vec3 found = s.rgb / max(s.a, 1e-4);
  float seen = clamp(s.a * roughFade, 0.0, 1.0);
  // toward a low sun that sky is many times brighter than any wall, and a tenth of it left behind would
  // still be all there is to see: it goes faster than the wall comes
  float gone = 1.0 - min(1.0, mask.r / 0.85);
  gl_FragColor = vec4(base.rgb * (1.0 - seen * (1.0 - gone * gone)) + found * uIntensity * mask.r * seen, base.a);
}
`

const VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`

/**
 * The pass. Sits in the composer after the scene's RenderPass: reads the frame (colour and the
 * depth texture of the composer's target) and writes the frame with the reflections added.
 */
export class SSRPass extends Pass {
  private readonly scene: THREE.Scene
  private readonly getCamera: () => THREE.PerspectiveCamera
  private readonly maskCamera = new THREE.PerspectiveCamera()
  private readonly maskMaterial = puddleMaskMaterial()
  private readonly maskTarget: THREE.WebGLRenderTarget
  private readonly ssrTarget: THREE.WebGLRenderTarget
  private readonly march: THREE.ShaderMaterial
  private readonly composite: THREE.ShaderMaterial
  private readonly quad: FullScreenQuad
  private width = 1
  private height = 1
  settings: SSRSettings = { scale: 0.5, steps: 24, maxDistance: 40, thickness: 0.6, intensity: 1 }
  /** what the last frame cost to set up, for the perf readout (the GPU time is the profiler's) */
  stats = { masked: 0 }

  constructor(scene: THREE.Scene, getCamera: () => THREE.PerspectiveCamera) {
    super()
    this.scene = scene
    this.getCamera = getCamera
    this.maskCamera.layers.set(SSR_LAYER)
    this.maskTarget = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: true, stencilBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter })
    this.ssrTarget = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, stencilBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter })
    this.march = new THREE.ShaderMaterial({
      name: 'ssr-march',
      uniforms: {
        tColor: { value: null }, tDepth: { value: null }, tMask: { value: this.maskTarget.texture },
        uUp: { value: new THREE.Vector3(0, 1, 0) }, uProj: { value: new THREE.Vector2(1, 1) }, uNear: { value: 0.5 }, uFar: { value: 1000 },
        uResolution: { value: new THREE.Vector2(1, 1) }, uMaxDist: { value: 40 }, uThickness: { value: 0.6 }, uSteps: { value: 24 }, uTime: { value: 0 },
      },
      vertexShader: VERT,
      fragmentShader: MARCH_FRAG,
      depthTest: false,
      depthWrite: false,
    })
    this.composite = new THREE.ShaderMaterial({
      name: 'ssr-composite',
      uniforms: {
        tColor: { value: null }, tDepth: { value: null }, tSSR: { value: this.ssrTarget.texture }, tMask: { value: this.maskTarget.texture },
        uSSRResolution: { value: new THREE.Vector2(1, 1) }, uNear: { value: 0.5 }, uFar: { value: 1000 }, uIntensity: { value: 1 },
      },
      vertexShader: VERT,
      fragmentShader: COMPOSITE_FRAG,
      depthTest: false,
      depthWrite: false,
    })
    this.quad = new FullScreenQuad(this.march)
    this.needsSwap = true
  }

  setSize(width: number, height: number) {
    this.width = Math.max(1, width)
    this.height = Math.max(1, height)
    this.resizeTargets()
  }

  private resizeTargets() {
    const s = Math.min(1, Math.max(0.2, this.settings.scale))
    const w = Math.max(1, Math.round(this.width * s))
    const h = Math.max(1, Math.round(this.height * s))
    if (this.maskTarget.width !== w || this.maskTarget.height !== h) {
      this.maskTarget.setSize(w, h)
      this.ssrTarget.setSize(w, h)
    }
  }

  render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget) {
    const depth = readBuffer.depthTexture
    // the pass has to read the frame's depth: without one (a composer built for another reason)
    // or under a logarithmic buffer (which stores log depth, not what packing.glsl linearises)
    // the frame goes through untouched
    if (!this.enabled || !depth || renderer.capabilities.logarithmicDepthBuffer) {
      this.needsSwap = false
      return
    }
    this.needsSwap = true
    this.resizeTargets()
    const camera = this.getCamera()
    const prevTarget = renderer.getRenderTarget()
    const prevShadow = renderer.shadowMap.autoUpdate
    const prevOverride = this.scene.overrideMaterial
    const prevAutoClear = renderer.autoClear

    // 1. the mask: the pavement alone, through the scene's override material
    this.maskCamera.copy(camera)
    this.maskCamera.layers.set(SSR_LAYER)
    renderer.shadowMap.autoUpdate = false
    this.scene.overrideMaterial = this.maskMaterial
    // the sky's colour behind the road is not a mask: everything that is not pavement reflects nothing
    const prevBackground = this.scene.background
    this.scene.background = null
    renderer.setRenderTarget(this.maskTarget)
    renderer.setClearColor(0x000000, 0)
    renderer.autoClear = true
    renderer.clear()
    renderer.render(this.scene, this.maskCamera)
    this.scene.overrideMaterial = prevOverride
    this.scene.background = prevBackground
    renderer.shadowMap.autoUpdate = prevShadow

    // 2. the march
    const s = this.settings
    const mu = this.march.uniforms
    mu.tColor.value = readBuffer.texture
    mu.tDepth.value = depth
    ;(mu.uProj.value as THREE.Vector2).set(camera.projectionMatrix.elements[0], camera.projectionMatrix.elements[5])
    ;(mu.uUp.value as THREE.Vector3).set(0, 1, 0).transformDirection(camera.matrixWorldInverse)
    mu.uNear.value = camera.near
    mu.uFar.value = camera.far
    ;(mu.uResolution.value as THREE.Vector2).set(this.maskTarget.width, this.maskTarget.height)
    mu.uMaxDist.value = s.maxDistance
    mu.uThickness.value = s.thickness
    mu.uSteps.value = Math.max(4, Math.min(64, Math.round(s.steps)))
    mu.uTime.value = performance.now() / 1000
    renderer.setRenderTarget(this.ssrTarget)
    this.quad.material = this.march
    this.quad.render(renderer)

    // 3. the composite, into the frame
    const cu = this.composite.uniforms
    cu.tColor.value = readBuffer.texture
    cu.tDepth.value = depth
    ;(cu.uSSRResolution.value as THREE.Vector2).set(this.ssrTarget.width, this.ssrTarget.height)
    cu.uNear.value = camera.near
    cu.uFar.value = camera.far
    cu.uIntensity.value = s.intensity
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer)
    if (this.clear) renderer.clear()
    this.quad.material = this.composite
    this.quad.render(renderer)

    renderer.autoClear = prevAutoClear
    renderer.setRenderTarget(prevTarget)
  }

  dispose() {
    this.maskTarget.dispose()
    this.ssrTarget.dispose()
    this.maskMaterial.dispose()
    this.march.dispose()
    this.composite.dispose()
    this.quad.dispose()
  }
}

/** Put a pavement mesh (or a group of them) on the mask layer, so the pools in it reflect. */
export function reflectsInPuddles(o: THREE.Object3D) {
  o.traverse((c) => { if ((c as THREE.Mesh).isMesh) c.layers.enable(SSR_LAYER) })
}
