// The road mesh is the pavement. Grass, trunk bark and the coarse terrain used to trust a station
// distance, and wherever that distance and the asphalt disagree a trunk or a triangle stands in
// the lane. This draws the pavement into a top-down mask and every one of those GROUND-LEVEL
// materials discards the fragments the mask covers, so the cut is the edge the road actually
// rendered.
//
// IT IS NOT FOR CANOPIES. A crown that reaches over the lane from a tree beside it is meant to be
// there; clipping the leaf and impostor materials punched a hole in the trees above every road.
// Only bark, trunk, grass, rocks and terrain take the mask now.
import * as THREE from 'three'
import { setDepthClear } from '@apex/engine/render/depth'

/** Half-width of the mask around the eye, metres. Past this, nothing is clipped. */
const HALF = 256
const TEX = 2048
/** Half-width of the ground cover (the strips, lots and walks), metres: half a metre a texel. */
const GROUND_HALF = 512
/** how far the eye moves before the wider ground cover is drawn again, metres */
const GROUND_STEP = 24
/**
 * The same again, coarse and twice as far, above the near one in the same texture (the terrain has no
 * texture unit to spare). Streets are drawn out to a kilometre and the near cover ends at half of
 * that: past it the 12 m terrain lattice stood through every road in patches.
 */
const FAR_HALF = 1280
const FAR_TEX = 1024
const FAR_STEP = 96

/**
 * Shared by every clipped material. One write here updates the trees, the grass and the terrain
 * on the next frame, because they all hold these same uniform objects.
 */
export const roadClipUniforms = {
  uRoadCover: { value: null as THREE.Texture | null },
  uRoadViewProj: { value: new THREE.Matrix4() },
  uRoadCoverOn: { value: 0 },
  /**
   * How far ABOVE the pavement a fragment is still "on" it, metres.
   *
   * This is the difference between cutting the sliver of ground that pokes through asphalt and
   * DELETING THE LAND above a road. 80 m is the right answer for a tree: a crown that reaches over
   * the lane from the verge is a tree that should not be there, so the whole thing goes. It is the
   * wrong answer for the GROUND: a hill over an underpass, or a slope above a road, stands inside
   * that band and was being discarded too — the fine DEM disappeared, the coarse overview showed
   * through from below, and the world read as see-through (Rich, 2026-10-06). Terrain and grass
   * take the shared value below (a thin shell at the pavement); foliage passes its own wide ceiling
   * to `installRoadClip`. The grass shader splices `ROAD_CLIP_PARS` and spreads `roadClipUniforms`
   * itself, so this default is what keeps grass blades on a hillside too.
   */
  uRoadCoverCeil: { value: 2.5 as number },
  uGroundCeil: { value: 2.5 as number },
  /** and how far below a surface something still counts as on it */
  uGroundSill: { value: 1.2 as number },
  /**
   * THE DETAILED GROUND, a second and wider mask. Red is the lowest height of ANY fine surface at
   * that spot (a road, its verge strip, a car park, a walk), green the lowest HARD one (all but the
   * verge), both relative to `uGroundRef`; an empty texel holds a height nothing reaches.
   *
   * The coarse terrain gives way wherever red says something finer is drawn. Sinking its vertices
   * cannot do that: a pyramid tile's lattice is some 18 m, wider than most verges, so the chord
   * between two sunk vertices still rises through the strip. Grass gives way to green, so a blade
   * stops at the edge of the asphalt that was drawn, not at a polygon's idea of it.
   */
  uGroundCover: { value: null as THREE.Texture | null },
  uGroundRect: { value: new THREE.Vector4(0, 0, 0, 0) },
  uGroundFar: { value: new THREE.Vector4(0, 0, 0, 0) },
  uGroundRef: { value: 0 },
}

/**
 * Declares the mask and the test. The sample is per fragment, so a terrain triangle that
 * straddles the kerb is cut on the road's edge rather than at its own vertices.
 *
 * The mask stores the LOWEST pavement height at that ground position (an overpass does not
 * erase the ground under it). A fragment is covered when it stands on that pavement: from just
 * below the asphalt up through a tree's crown.
 */
export const ROAD_CLIP_PARS = /* glsl */ `
uniform sampler2D uRoadCover;
uniform mat4 uRoadViewProj;
uniform float uRoadCoverOn;
uniform float uRoadCoverCeil;
bool roadCovered(vec3 world) {
  if (uRoadCoverOn < 0.5) return false;
  vec4 c = uRoadViewProj * vec4(world, 1.0);
  if (c.w <= 0.0) return false;
  vec2 uv = c.xy / c.w * 0.5 + 0.5;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return false;
  float s = texture2D(uRoadCover, uv).r;
  if (s > 9000.0) return false;
  float roadY = s - 2000.0;
  return world.y > roadY - 1.2 && world.y < roadY + uRoadCoverCeil;
}
// uGroundRect: the mask's west and north edge, one over its width, and 1 when it is live
uniform sampler2D uGroundCover;
uniform vec4 uGroundRect;
uniform vec4 uGroundFar;
uniform float uGroundRef;
uniform float uGroundCeil;
uniform float uGroundSill;
const vec2 GROUND_ATLAS = vec2(1.0, ${(TEX / (TEX + FAR_TEX)).toFixed(8)});
bool groundIn(float h, float y) { return h < 9000.0 && y > h - uGroundSill && y < h + uGroundCeil; }
// Cut only what would come UP THROUGH the finer ground. What lies under it is hidden by it, except at
// its rim: a car park or a strip has no side wall, and where the earth was cut from beneath one, the sky
// showed under its edge from anywhere low. The lowest of the four readings is the slope's allowance.
bool groundOver(vec4 h, float y) {
  float lo = min(min(h.x, h.y), min(h.z, h.w)), hi = max(max(h.x, h.y), max(h.z, h.w));
  return hi < 9000.0 && y > lo - 0.02 && y < lo + uGroundCeil;
}
/** Inside by a texel on every side: at the rim the terrain runs on under the strip and no gap opens. */
bool groundCovered(vec3 world) {
  if (uGroundRect.w < 0.5) return false;
  float y = world.y - uGroundRef;
  vec2 uv = (world.xz - uGroundRect.xy) * uGroundRect.z;
  const float e = ${(1 / TEX).toFixed(8)};
  if (min(uv.x, uv.y) < e || max(uv.x, uv.y) > 1.0 - e) {
    const float f = ${(1 / FAR_TEX).toFixed(8)};
    uv = (world.xz - uGroundFar.xy) * uGroundFar.z;
    if (uGroundFar.w < 0.5 || min(uv.x, uv.y) < f || max(uv.x, uv.y) > 1.0 - f) return false;
    // half a texel each way: at this grain a whole one would leave nothing of a street
    vec2 s = vec2(${(FAR_TEX / TEX).toFixed(8)}, 1.0 - GROUND_ATLAS.y);
    vec2 o = vec2(0.0, GROUND_ATLAS.y);
    return groundOver(vec4(textureLod(uGroundCover, o + (uv + vec2(-f, -f) * 0.5) * s, 0.0).r,
      textureLod(uGroundCover, o + (uv + vec2(f, -f) * 0.5) * s, 0.0).r,
      textureLod(uGroundCover, o + (uv + vec2(-f, f) * 0.5) * s, 0.0).r,
      textureLod(uGroundCover, o + (uv + vec2(f, f) * 0.5) * s, 0.0).r), y);
  }
  return groundOver(vec4(textureLod(uGroundCover, (uv + vec2(-e, -e)) * GROUND_ATLAS, 0.0).r,
      textureLod(uGroundCover, (uv + vec2(e, -e)) * GROUND_ATLAS, 0.0).r,
      textureLod(uGroundCover, (uv + vec2(-e, e)) * GROUND_ATLAS, 0.0).r,
      textureLod(uGroundCover, (uv + vec2(e, e)) * GROUND_ATLAS, 0.0).r), y);
}
bool hardCovered(vec3 world) {
  if (uGroundRect.w < 0.5) return false;
  vec2 uv = (world.xz - uGroundRect.xy) * uGroundRect.z;
  if (min(uv.x, uv.y) < 0.0 || max(uv.x, uv.y) > 1.0) return false;
  return groundIn(textureLod(uGroundCover, uv * GROUND_ATLAS, 0.0).g, world.y - uGroundRef);
}
// WHAT LIES UNDER A HARD SURFACE STOPS JUST INSIDE ITS EDGE: cut at the edge, the sky showed through
// the slits; cut texel by texel, or by a blend of four, both sides of every drive were a saw of 25 cm
// teeth (Rich, 2026-12-25). Nine texels under a quadratic spline have a contour that runs straight along
// a straight edge. The same weights give the surface's own height at the spot, slope and all: told from
// the lowest texel near by, turf a finger UNDER a sloping drive was cut too, and the sky showed there.
float roadTexel(ivec2 c) { return texelFetch(uRoadCover, clamp(c, ivec2(0), ivec2(${TEX - 1})), 0).r; }
bool roadCoveredInside(vec3 world, float sill) {
  if (uRoadCoverOn < 0.5) return false;
  vec4 c = uRoadViewProj * vec4(world, 1.0);
  vec2 uv = c.xy / c.w * 0.5 + 0.5;
  if (min(uv.x, uv.y) < 0.0 || max(uv.x, uv.y) > 1.0) return false;
  vec2 q = uv * ${TEX}.0, f = fract(q);
  ivec2 i = ivec2(floor(q));
  vec2 w0 = 0.5 * (1.0 - f) * (1.0 - f), w2 = 0.5 * f * f, w1 = 1.0 - w0 - w2;
  float cover = 0.0, high = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    float h = roadTexel(i + ivec2(x, y));
    if (h > 9000.0) continue;
    float w = (x < 0 ? w0.x : x > 0 ? w2.x : w1.x) * (y < 0 ? w0.y : y > 0 ? w2.y : w1.y);
    cover += w;
    high += w * (h - 2000.0);
  }
  if (cover < 0.93) return false; // never past the edge itself: the sky showed there, and the drive covers the rest (flags.ts)
  high /= cover;
  return world.y > high - sill && world.y < high + uRoadCoverCeil;
}
float hardTexel(ivec2 c, float y) {
  return groundIn(texelFetch(uGroundCover, clamp(c, ivec2(0), ivec2(${TEX - 1})), 0).g, y) ? 1.0 : 0.0;
}
bool hardCoveredInside(vec3 world) {
  if (uGroundRect.w < 0.5) return false;
  vec2 uv = (world.xz - uGroundRect.xy) * uGroundRect.z;
  if (min(uv.x, uv.y) < 0.0 || max(uv.x, uv.y) > 1.0) return false;
  vec2 q = uv * ${TEX}.0 - 0.5, f = fract(q);
  ivec2 i = ivec2(floor(q));
  float y = world.y - uGroundRef;
  return mix(mix(hardTexel(i, y), hardTexel(i + ivec2(1, 0), y), f.x), mix(hardTexel(i + ivec2(0, 1), y), hardTexel(i + ivec2(1, 1), y), f.x), f.y) > 0.8;
}
`

const ROAD_VARYING = 'varying vec3 vRoadWorld;'
const ROAD_VERTEX = /* glsl */ `
{
  vec4 roadW = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    roadW = instanceMatrix * roadW;
  #endif
  vRoadWorld = (modelMatrix * roadW).xyz;
}
`
// Well inside, too: at 0.8 a kerb lying aslant the grid cut a slot a hand wide just behind itself, and
// there is nothing under the verge but sky.
// The verge goes only where it would come up through the asphalt. Lower than that it stays: a drive
// laid a finger above the lawn has no side wall, and with the turf cut from under it the sky showed there.
const VERGE_DISCARD = 'if (roadCoveredInside(vRoadWorld, 0.0)) discard;'
const ROAD_DISCARD = 'if (roadCovered(vRoadWorld)) discard;'
const GROUND_DISCARD = 'if (roadCoveredInside(vRoadWorld, uGroundSill) || hardCoveredInside(vRoadWorld + vec3(0.0, -1.18, 0.0)) || groundCovered(vRoadWorld)) discard;'

/** Pavement, not paint and not the verge. The mask's edge is this mesh's edge. */
function isPavement(name: string): boolean {
  return name.startsWith('road:') && name !== 'road:markings'
}
/** What the ground cover draws: 2 a hard surface, 1 the verge strip, 0 nothing of ours. */
export function groundKind(name: string): 0 | 1 | 2 {
  if (isPavement(name) || name === 'far-roads' || name === 'parking:surface' || name.startsWith('sidewalk:')) return 2
  return name === 'strip' ? 1 : 0
}

/**
 * Chain the clip onto a three built-in material (terrain, bark, leaves, lollipops, rocks).
 * Custom shader materials splice {@link ROAD_CLIP_PARS} themselves and share {@link roadClipUniforms}.
 */
export function installRoadClip(mat: THREE.Material, ceil = 80, ground: boolean | 'verge' = false, groundCeil = ceil): void {
  const ud = mat.userData as { roadClip?: boolean }
  if (ud.roadClip) return
  ud.roadClip = true
  const prev = mat.onBeforeCompile
  const prevKey = mat.customProgramCacheKey
  mat.onBeforeCompile = (shader, renderer) => {
    prev?.call(mat, shader, renderer)
    if (shader.fragmentShader.includes('uRoadCover')) return
    Object.assign(shader.uniforms, roadClipUniforms)
    // A ceiling of its own: the shared 80 is for foliage. Assigning a fresh object (not mutating
    // the shared one) keeps terrain at its tight band while trunks and crowns keep the wide one.
    shader.uniforms.uRoadCoverCeil = { value: ceil }
    // ground that lies UNDER a surface hides nothing, and seen past the surface's edge it is what keeps
    // the sky out: only what stands at its height or over it goes
    if (ground) Object.assign(shader.uniforms, { uGroundCeil: { value: groundCeil }, uGroundSill: { value: 0.03 } })
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${ROAD_VARYING}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${ROAD_VERTEX}`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${ROAD_VARYING}\n${ROAD_CLIP_PARS}`)
      .replace('#include <clipping_planes_fragment>', `${ground === 'verge' ? VERGE_DISCARD : ground ? GROUND_DISCARD : ROAD_DISCARD}\n#include <clipping_planes_fragment>`)
    }
  mat.customProgramCacheKey = () => `${prevKey ? prevKey.call(mat) : ''}|roadclip4${ground ? `|${ground}` : ''}`
}

/**
 * Put three's clear colour back after a raw `gl.clearColor`. Three caches the last one it set and skips
 * a repeat, so it is given another first. Never by asking GL what it was: a `getParameter` waits
 * for the GPU to finish everything it has been sent, 60 ms on a busy frame, five times a second at speed.
 */
function restoreClear(r: THREE.WebGLRenderer, color: THREE.Color, alpha: number): void {
  r.setClearColor(OTHER, alpha > 0.5 ? 0.25 : 0.75)
  r.setClearColor(color, alpha)
}
const OTHER = new THREE.Color(0.123, 0.456, 0.789)

/**
 * Orthographic pavement mask for the neighbourhood around the eye. Refreshed as the eye moves
 * and as new road meshes arrive. The main camera never sees this pass.
 */
export class RoadCover {
  private renderer: THREE.WebGLRenderer
  private target: THREE.WebGLRenderTarget
  private cam = new THREE.OrthographicCamera(-HALF, HALF, HALF, -HALF, 1, 2000)
  private mat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    toneMapped: false,
    fog: false,
    // The camera looks down, so a larger depth is a lower road. GreaterEqual keeps that one
    // where a bridge and the street under it share a column.
    depthTest: true,
    depthWrite: true,
    depthFunc: THREE.GreaterEqualDepth,
    vertexShader: /* glsl */ `
      varying vec3 vCoverWorld;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vCoverWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vCoverWorld;
      void main() {
        gl_FragColor = vec4(vCoverWorld.y + 2000.0, 0.0, 0.0, 1.0);
      }
    `,
  })
  private lastX = Number.NaN
  private lastZ = Number.NaN
  private lastCount = -1
  private ground: THREE.WebGLRenderTarget
  private groundCam = new THREE.OrthographicCamera(-GROUND_HALF, GROUND_HALF, GROUND_HALF, -GROUND_HALF, 1, 4000)
  /** MIN blending keeps the lowest surface of each kind, with no depth buffer to pay for */
  private groundMats = [1, 2].map((kind) => new THREE.ShaderMaterial({
    side: THREE.DoubleSide, toneMapped: false, fog: false, depthTest: false, depthWrite: false,
    transparent: true, blending: THREE.CustomBlending, blendEquation: THREE.MinEquation,
    blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    uniforms: { uGroundRef: roadClipUniforms.uGroundRef },
    vertexShader: /* glsl */ `
      varying float vY;
      uniform float uGroundRef;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vY = w.y - uGroundRef;
        gl_Position = projectionMatrix * viewMatrix * w;
      }
    `,
    fragmentShader: `varying float vY;\nvoid main() { gl_FragColor = vec4(vY, ${kind === 2 ? 'vY' : '9999.0'}, 0.0, 1.0); }`,
  }))
  private groundX = Number.NaN
  private groundZ = Number.NaN
  private groundCount = -1
  private farX = Number.NaN
  private farZ = Number.NaN
  private farCount = -1

  constructor(renderer: THREE.WebGLRenderer) {
    this.renderer = renderer
    this.target = new THREE.WebGLRenderTarget(TEX, TEX, {
      format: THREE.RedFormat,
      type: THREE.FloatType,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: true,
      stencilBuffer: false,
    })
    this.target.texture.generateMipmaps = false
    this.target.texture.colorSpace = THREE.NoColorSpace
    roadClipUniforms.uRoadCover.value = this.target.texture
    // half float: it blends without an extension, and heights near the eye's are good to centimetres
    this.ground = new THREE.WebGLRenderTarget(TEX, TEX + FAR_TEX, {
      format: THREE.RGFormat, type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
      depthBuffer: false, stencilBuffer: false,
    })
    this.ground.texture.generateMipmaps = false
    this.ground.texture.colorSpace = THREE.NoColorSpace
    roadClipUniforms.uGroundCover.value = this.ground.texture
  }

  /** Draw every fine ground surface under `roots` into the ground cover (see `uGroundCover`). */
  refreshGround(roots: readonly THREE.Object3D[], eye: THREE.Vector3): void {
    let count = 0
    // a root that says itself when it has something new nearby is not counted (`userData.turn`: the plain roads, whose cells come and go miles off)
    for (const root of roots) { if (typeof root.userData.turn === 'number') count += root.userData.turn * 1e5; else root.traverseVisible((o) => { if (o instanceof THREE.Mesh && groundKind(o.name)) count++ }) }
    if (count === this.groundCount && Math.hypot(eye.x - this.groundX, eye.z - this.groundZ) < GROUND_STEP) return
    this.groundCount = count
    this.groundX = eye.x
    this.groundZ = eye.z
    const rect = roadClipUniforms.uGroundRect.value
    if (!count) { rect.w = 0; roadClipUniforms.uGroundFar.value.w = 0; return }
    // the height both halves are told from: it moves only when the far one is drawn again
    const far = count !== this.farCount || !(Math.hypot(eye.x - this.farX, eye.z - this.farZ) < FAR_STEP) || Math.abs(eye.y - roadClipUniforms.uGroundRef.value) > 40
    const hidden: THREE.Object3D[] = []
    const swapped: { mesh: THREE.Mesh; material: THREE.Material | THREE.Material[] }[] = []
    for (const root of roots) root.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return
      const kind = groundKind(o.name)
      if (!kind) { if (o.visible) { hidden.push(o); o.visible = false } return }
      swapped.push({ mesh: o, material: o.material })
      o.material = this.groundMats[kind - 1]
    })
    if (far) {
      this.farCount = count
      this.farX = eye.x
      this.farZ = eye.z
      roadClipUniforms.uGroundRef.value = Math.round(eye.y)
    }
    this.groundCam.position.set(eye.x, eye.y + 1500, eye.z)
    // up is SOUTH, so v grows with world z and a fragment looks itself up with no flip. That mirrors
    // nothing: u then grows west, so the camera's own left and right are swapped to put east back.
    this.groundCam.up.set(0, 0, 1)
    this.groundCam.lookAt(eye.x, eye.y, eye.z)
    this.groundCam.updateMatrixWorld()
    const r = this.renderer
    const prevTarget = r.getRenderTarget()
    const prevAlpha = r.getClearAlpha()
    const prevColor = new THREE.Color()
    r.getClearColor(prevColor)
    const prevAuto = r.autoClear
    const prevShadow = r.shadowMap.autoUpdate
    const gl = r.getContext()
    try {
      r.shadowMap.autoUpdate = false
      r.autoClear = false
      const draw = (half: number, y: number, size: number) => {
        const c = this.groundCam, t = this.ground
        c.left = c.top = half
        c.right = c.bottom = -half
        c.updateProjectionMatrix()
        t.viewport.set(0, y, size, size)
        t.scissor.set(0, y, size, size)
        t.scissorTest = true
        r.setRenderTarget(t)
        gl.clearColor(9999, 9999, 0, 1)
        gl.clear(gl.COLOR_BUFFER_BIT)
        for (const root of roots) r.render(root, c)
      }
      if (far) {
        draw(FAR_HALF, TEX, FAR_TEX)
        roadClipUniforms.uGroundFar.value.set(eye.x - FAR_HALF, eye.z - FAR_HALF, 1 / (2 * FAR_HALF), 1)
      }
      draw(GROUND_HALF, 0, TEX)
      rect.set(eye.x - GROUND_HALF, eye.z - GROUND_HALF, 1 / (2 * GROUND_HALF), 1)
    } finally {
      r.setRenderTarget(prevTarget)
      restoreClear(r, prevColor, prevAlpha)
      r.autoClear = prevAuto
      r.shadowMap.autoUpdate = prevShadow
      for (const s of swapped) s.mesh.material = s.material
      for (const o of hidden) o.visible = true
    }
  }

  /** Draw `root`'s pavement into the mask and publish the matrix the shaders project with. */
  refresh(root: THREE.Object3D, eye: THREE.Vector3): void {
    let count = 0
    root.traverse((o) => {
      if (o instanceof THREE.Mesh && isPavement(o.name)) count++
    })
    if (count === this.lastCount && Math.hypot(eye.x - this.lastX, eye.z - this.lastZ) < 8) return
    this.lastCount = count
    this.lastX = eye.x
    this.lastZ = eye.z
    if (!count) {
      roadClipUniforms.uRoadCoverOn.value = 0
      return
    }

    const hidden: THREE.Object3D[] = []
    const swapped: { mesh: THREE.Mesh; material: THREE.Material | THREE.Material[] }[] = []
    root.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return
      if (!isPavement(o.name)) {
        if (o.visible) {
          hidden.push(o)
          o.visible = false
        }
        return
      }
      swapped.push({ mesh: o, material: o.material })
      o.material = this.mat
    })

    this.cam.position.set(eye.x, eye.y + 250, eye.z)
    this.cam.up.set(0, 0, -1)
    this.cam.lookAt(eye.x, eye.y, eye.z)
    this.cam.updateProjectionMatrix()
    this.cam.updateMatrixWorld()

    const prevTarget = this.renderer.getRenderTarget()
    const prevAlpha = this.renderer.getClearAlpha()
    const prevColor = new THREE.Color()
    this.renderer.getClearColor(prevColor)
    const prevAuto = this.renderer.autoClear
    const prevShadow = this.renderer.shadowMap.autoUpdate
    const gl = this.renderer.getContext()
    try {
      this.renderer.shadowMap.autoUpdate = false
      this.renderer.autoClear = false
      this.renderer.setRenderTarget(this.target)
      // Depth clears to 0 so GreaterEqual keeps the farther (lower) pavement. Colour clears to
      // the empty sentinel. Three's own clear colour is 0..1, which cannot hold either value.
      gl.clearColor(9999, 0, 0, 1)
      // THROUGH THREE'S STATE, not gl.clearDepth: three caches the clear depth and, under a
      // reversed depth buffer, inverts it. A raw gl.clearDepth(1) here left GL at 1 while three
      // believed 0, the main frame cleared its depth to "nearest", and every depth test failed —
      // a sky and nothing else (2026-10-08). setDepthClear is that, from the engine.
      setDepthClear(this.renderer, 0)
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      setDepthClear(this.renderer, 1)
      this.renderer.render(root, this.cam)
      roadClipUniforms.uRoadViewProj.value.multiplyMatrices(this.cam.projectionMatrix, this.cam.matrixWorldInverse)
      roadClipUniforms.uRoadCoverOn.value = 1
    } finally {
      this.renderer.setRenderTarget(prevTarget)
      restoreClear(this.renderer, prevColor, prevAlpha)
      this.renderer.autoClear = prevAuto
      this.renderer.shadowMap.autoUpdate = prevShadow
      for (const s of swapped) s.mesh.material = s.material
      for (const o of hidden) o.visible = true
    }
  }

  dispose(): void {
    this.target.dispose()
    this.mat.dispose()
    this.ground.dispose()
    for (const m of this.groundMats) m.dispose()
    if (roadClipUniforms.uGroundCover.value === this.ground.texture) {
      roadClipUniforms.uGroundCover.value = null
      roadClipUniforms.uGroundRect.value.w = 0
    }
    if (roadClipUniforms.uRoadCover.value === this.target.texture) {
      roadClipUniforms.uRoadCover.value = null
      roadClipUniforms.uRoadCoverOn.value = 0
    }
  }
}
