// Car reflection probes.
//
// The car's paint and glass reflect `scene.environment` — the sky dome alone — plus a cube probe at
// the car (this file). Neither knows the TREES from the sky map alone: a car under a canopy, or one
// driving past a treeline, mirrors blue sky where it should mirror leaves. Rich, 2026-10-05: *"add a
// toggle for the car to use the same type of reflections instead of whatever crap is baked into the
// car now."* This is that toggle.
//
// The same idea as waterProbes.ts, and the same trade: a cube camera at the car renders the world
// once, and the paint reads it back along its own reflected ray. Unlike water there is ONE probe,
// because the reflection belongs to the car the eye is with, not to a body of water. Any car whose
// paint is NEAR that capture shares it, faded out with distance in the shader (`CAR_PROBE_REACH`,
// against `uCarProbeOrigin`), so the traffic around you picks up the same trees without a probe per
// car — and a distant car cannot get a wrong one, because it has faded back to the sky map.
//
// Modes. `CAR_PROBES 0` off: nothing is built and the injected branch is skipped. `1` live: the cube
// is re-captured while the car moves or on a timer, so the wood slides over the paint. `2` hold:
// captured once and kept, for a still shot or a cheap frame. A capture is six scene renders, so the
// near world is clipped by `CAR_PROBE_FAR` and the default — like every knob here — is off.
import * as THREE from 'three'
import * as T from '../tuning'
import type { ProbeSet } from './probeset'

/** the cube the car shaders sample; null until the first capture (three binds its own empty cube) */
export const carProbeCube = { value: null as THREE.Texture | null }
/** 1 while a probe is live, so the injected shader branch is skipped entirely when off */
export const carProbeOn = { value: 0 }
/** how much the probe replaces the reflected colour, 0..1 */
export const carProbeBlend = { value: 0 }
/** the global REFLECT dial, clamped to 0..1: scales the probe so the reflect knob moves it too */
export const carProbeGain = { value: 1 }
/** fade distance (m) from the capture point; a car farther than this keeps the sky reflection */
export const carProbeReach = { value: 60 }
/** where the live probe was captured, world space; the shader fades against it */
export const carProbeOrigin = { value: new THREE.Vector3() }

/** how far off the street is taken to stand (m), for a lookup from somewhere else than the capture */
export const carProbeProxy = { value: 25 }
/** how far away each texel of the cube is: its depth, beside its colour */
export const carProbeDepth = { value: null as THREE.Texture | null }
/** near, far, and 1 when the depth is reversed */
export const carProbeLens = { value: new THREE.Vector3(0.5, 400, 0) }
/**
 * A cube says what is seen in a direction from ONE point, at one moment. Read from anywhere else, or
 * any later, it has to be asked about the POINT the ray meets, and for that it must know how far away
 * things are. With one guessed distance for everything, each new cube put the street somewhere else
 * than the last: the paint slid, then jumped, several times a second, and where a screen-space
 * reflection was mixed over it the two showed as a ghost (Rich, 2026-12-26). So the cube keeps its
 * depth, and the lookup walks to where the ray and the street agree. What stands still then stays put
 * from one cube to the next; `proxy` is only where the walk starts.
 */
export const CAR_PROBE_LOOKUP = /* glsl */ `
float probeDistance(highp samplerCube depths, vec3 dir, vec3 lens) {
  float d = textureCube(depths, dir).r;
  float z = lens.x * lens.y / (lens.z > 0.5 ? lens.x + d * (lens.y - lens.x) : lens.y - d * (lens.y - lens.x));
  vec3 a = abs(dir);
  return z / max(a.x, max(a.y, a.z));
}
vec3 probeDir(vec3 at, vec3 ray, vec3 origin, float proxy, highp samplerCube depths, vec3 lens) {
  vec3 off = at - origin;
  float t = proxy + length(off);
  for (int i = 0; i < 4; i++) {
    vec3 p = off + ray * t;
    float l = max(length(p), 1e-3);
    t = clamp(t + probeDistance(depths, p / l, lens) - l, 0.05, lens.y);
  }
  return off + ray * t;
}
`

let cubeRT: THREE.WebGLCubeRenderTarget | null = null
/** the one being drawn while `cubeRT` is being looked at: a refresh is spread over frames, and nobody sees half of one */
let backRT: THREE.WebGLCubeRenderTarget | null = null
let cubeCam: THREE.CubeCamera | null = null
/** what the current cube was built for, so a knob change rebuilds */
let built = { res: 0, far: 0 }
/** where `cubeRT` was taken, and where the one under way is being */
const origin = new THREE.Vector3()
let capturedAt = 0
let primed = false
/** ticks since the last face */
let rest = 0
/** the face a spread refresh renders next, 0…5; -1 when no refresh is in progress */
let nextFace = -1
let reversedDepth = false
/** what the captures cost, for a probe of the frame: draw calls and triangles of the last face, faces drawn so far */
export const carProbeStats = { calls: 0, triangles: 0, faces: 0, ms: 0 }

function disposeTargets() {
  cubeRT?.depthTexture?.dispose()
  backRT?.depthTexture?.dispose()
  cubeRT?.dispose()
  cubeRT = null
  backRT?.dispose()
  backRT = null
  cubeCam = null
  carProbeCube.value = null
  carProbeDepth.value = null
  carProbeOn.value = 0
  built = { res: 0, far: 0 }
  primed = false
  nextFace = -1
}

function ensureTargets(renderer: THREE.WebGLRenderer, res: number, far: number) {
  if (cubeRT && built.res === res && built.far === far) return
  disposeTargets()
  const face = Math.max(8, Math.min(Math.round(res), renderer.capabilities.maxTextureSize))
  const make = () => {
    const t = new THREE.WebGLCubeRenderTarget(face, {
      type: THREE.HalfFloatType,
      depthBuffer: true,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      generateMipmaps: false,
    })
    t.texture.colorSpace = THREE.NoColorSpace
    t.depthTexture = new THREE.CubeDepthTexture(face) as unknown as THREE.DepthTexture
    return t
  }
  cubeRT = make()
  backRT = make()
  cubeCam = new THREE.CubeCamera(0.5, Math.max(20, far), cubeRT)
  built = { res, far }
}

/**
 * Render faces `from`…`to - 1` of the back cube from where the cube camera already stands — what
 * `CubeCamera.update` does for all six, one face at a time (three 0.185: the target and face, the
 * mip level, XR off, the reversed-depth clear). `hide` is the car itself; `set` is what else a
 * reflection does without (probeset.ts).
 */
function captureFaces(renderer: THREE.WebGLRenderer, scene: THREE.Scene, hide: THREE.Object3D | null, set: ProbeSet, from: number, to: number) {
  if (!cubeCam || !backRT) return
  const t0 = performance.now()
  const wasVisible = hide?.visible ?? false
  if (hide) hide.visible = false
  set.enter()
  // shadows do not change between the six faces, and neither is the frame in XR
  const prevShadow = renderer.shadowMap.autoUpdate
  const prevXR = renderer.xr.enabled
  renderer.shadowMap.autoUpdate = false
  renderer.xr.enabled = false
  if (cubeCam.coordinateSystem !== renderer.coordinateSystem) {
    cubeCam.coordinateSystem = renderer.coordinateSystem
    cubeCam.updateCoordinateSystem()
  }
  const target = renderer.getRenderTarget()
  const face = renderer.getActiveCubeFace()
  const mip = renderer.getActiveMipmapLevel()
  const reversed = renderer.state.buffers.depth.getReversed()
  reversedDepth = reversed
  const cams = cubeCam.children as THREE.Camera[]
  for (let i = from; i < Math.min(6, to); i++) {
    const calls = renderer.info.render.calls, tris = renderer.info.render.triangles
    renderer.setRenderTarget(backRT, i, cubeCam.activeMipmapLevel)
    if (reversed && renderer.autoClear === false) renderer.clearDepth()
    renderer.render(scene, cams[i])
    carProbeStats.calls = renderer.info.render.calls - (renderer.info.autoReset ? 0 : calls)
    carProbeStats.triangles = renderer.info.render.triangles - (renderer.info.autoReset ? 0 : tris)
    carProbeStats.faces++
  }
  renderer.setRenderTarget(target, face, mip)
  renderer.shadowMap.autoUpdate = prevShadow
  renderer.xr.enabled = prevXR
  set.leave()
  if (hide) hide.visible = wasVisible
  carProbeStats.ms = performance.now() - t0
}

/** the back cube is whole: it is the one the world looks at now */
function show() {
  if (!cubeCam || !backRT) return
  const done = backRT
  backRT = cubeRT
  cubeRT = done
  carProbeCube.value = done.texture
  carProbeDepth.value = done.depthTexture
  carProbeLens.value.set(0.5, built.far, reversedDepth ? 1 : 0)
  carProbeOrigin.value.copy(cubeCam.position)
  carProbeOn.value = 1
  capturedAt = performance.now()
  primed = true
  nextFace = -1
}

/**
 * Capture or refresh the car probe at most once a frame. Call before the main render with the car's
 * world position and the car object to keep out of its own reflection. Free while `CAR_PROBES` is 0.
 *
 * SPREAD THE REFRESH. A capture is six scene renders — 48 ms in one frame on the DC Beltway, every
 * CAR_PROBE_REFRESH, the rhythmic spike in Rich's frame graph (2026-10-08). So a refresh renders
 * CAR_PROBE_SPREAD faces a frame from one fixed point, into a cube nobody is looking at yet, and is
 * shown when it is whole. Only the FIRST capture and a teleport are done at once.
 */
export function tickCarProbe(renderer: THREE.WebGLRenderer, scene: THREE.Scene, at: THREE.Vector3, hide: THREE.Object3D | null, set: ProbeSet, root: THREE.Object3D, groundAt: (x: number, z: number) => number | null, refresh = T.CAR_PROBE_REFRESH) {
  const mode = Math.round(T.CAR_PROBES)
  carProbeBlend.value = Math.max(0, Math.min(1, T.CAR_PROBE_BLEND))
  carProbeReach.value = Math.max(1, T.CAR_PROBE_REACH)
  carProbeProxy.value = Math.max(1, T.CAR_PROBE_PROXY)
  if (mode <= 0) {
    carProbeOn.value = 0
    if (cubeRT) disposeTargets()
    return
  }
  const far = Math.max(20, T.CAR_PROBE_FAR)
  ensureTargets(renderer, Math.max(8, Math.round(T.CAR_PROBE_RES)), far)
  // A teleport — a level rebuild, a respawn — must re-anchor whatever mode we are in, or every car
  // would reflect a place it is no longer at. Distance from the last capture is that signal.
  const jumped = !primed || origin.distanceTo(at) > far
  let due = jumped
  if (mode === 1) {
    const refreshMs = refresh > 0 ? refresh * 1000 : Infinity
    const move = T.CAR_PROBE_MOVE > 0 ? T.CAR_PROBE_MOVE : Infinity
    due = due || performance.now() - capturedAt >= refreshMs || origin.distanceTo(at) >= move
  }
  set.tick(groundAt)
  if (nextFace < 0 || jumped) {
    if (!due) return
    // the camera stands where the car is now, for all six faces
    origin.set(at.x, at.y + T.CAR_PROBE_LIFT, at.z)
    cubeCam!.position.copy(origin)
    cubeCam!.updateMatrixWorld(true)
    nextFace = 0
    set.gather(root, origin, T.CAR_PROBE_NEAR, far, groundAt)
  }
  // a face is a few milliseconds of GPU: every other frame, unless there is nothing to show yet
  if (!jumped && ++rest < Math.round(T.CAR_PROBE_EVERY)) return
  rest = 0
  const perFrame = jumped ? 6 : Math.max(1, Math.min(6, Math.round(T.CAR_PROBE_SPREAD)))
  captureFaces(renderer, scene, hide, set, nextFace, nextFace + perFrame)
  nextFace += perFrame
  if (nextFace >= 6) show()
}
