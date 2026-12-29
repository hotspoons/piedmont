// Weather: what is falling, what the road looks like under it, and what has settled.
//
// Three parts, and they are separate on purpose because they fail differently.
//
//   FALLING   instanced quads in a box that follows the camera. Every particle's position is
//             computed in the VERTEX SHADER from the camera position and the clock — there is no
//             per-frame CPU work and no buffer upload at all, which matters because rain wants
//             tens of thousands of particles and the grass has already taught us what a per-frame
//             upload of that size costs. The trick is to wrap each particle into the box with a
//             mod() against a WORLD lattice rather than against the camera: anchoring to the
//             camera makes the whole field travel with you, so at 30 m/s you drive through rain
//             that never passes you, which reads as glass beads hanging in the air.
//
//   WET       a darker, glossier road. Not a texture — roughness and a darkening on the materials
//             that already exist, so it costs nothing and works on every surface class.
//
//   SETTLED   accumulation, as one shader chunk that the strip, the terrain, the grass and (when
//             road-and-car wire it) the pavement all include. It is a white blend weighted by how
//             far a surface faces up, so it lands on the flat and not on a cut face, and it
//             builds over time rather than appearing.
//
// Ice is the odd one: almost nothing falls, but the accumulation is a glaze rather than a mat, and
// it is where WEATHER_GRIP_SCALE bites hardest.
import { hash2 } from './hashes'
import { DRY_PARS, dryUniforms } from './dry'
import { setRained, setSettled } from './settled'
import * as THREE from 'three'
import { clamp, mix, smooth } from '../weather/relations'
import { PRESETS } from '../weather/presets'
import { windAt, type Air, type RainKind } from '../weather/state'
import type { WeatherChoice } from '../weather/system'
import * as T from '../tuning'
import { SCENE_LIGHT_PARS, sceneLightUniforms } from './scenelight'

/** what falls: each has its own particles, and its own way with the ground */
export type Falling = 'clear' | RainKind
/** the choice; what it means is src/weather's to say */
export type Weather = WeatherChoice
export { WEATHERS, WEATHER_ALSO } from '../weather/system'

export interface WeatherLook {
  /**
   * Particles per cubic metre of the box. Small numbers: a 110 m box is 730 000 m³, so 0.03 is
   * twenty-two thousand raindrops.
   */
  density: number
  /**
   * The side of the box, in metres, before WEATHER_BOX scales it. Rain wants a SMALL one and snow
   * a large one. A raindrop is twelve millimetres across: spread the same count over a 110 m box
   * and almost all of it is beyond the distance at which a streak covers a pixel, so the rain is
   * invisible and the frame is spent drawing it. Snow is the opposite — a flake reads at a
   * hundred metres and a tight box around the camera looks like a snow globe.
   */
  box: number
  /** metres per second downward */
  fall: number
  /** metres per second sideways, before the gust field */
  drift: number
  /** and which way: a unit vector, x east and z south */
  way?: [x: number, z: number]
  /** metres: the long axis of a particle */
  length: number
  /** metres: the short axis */
  width: number
  colour: THREE.Color
  opacity: number
  /** how much a particle wanders as it falls — a flake does, a raindrop does not */
  flutter: number
  /** the season's fog density is multiplied by this */
  fogScale: number
  /** the sky is pulled this far toward `skyTint` */
  skyMix: number
  skyTint: THREE.Color
  /** 0…1 — darkens and glosses the ground */
  wet: number
  /** 0…1 — how much settles when it has been falling a while */
  accum: number
  /** what a tyre keeps: vehicle/weathertyres.ts reads WEATHER_GRIP_SCALE, which this sets */
  grip: number
  /** how fast what lies goes and what is wet dries, against the knobs' rates (1) */
  thaw?: number
  dry?: number
  /** the settled layer's colour: snow is white, ice is a grey glaze */
  accumColour: THREE.Color
}

const c = (hex: number) => new THREE.Color(hex)

export const WEATHER: Record<Falling, WeatherLook> = {
  clear: {
    density: 0, box: 60, fall: 0, drift: 0, length: 0, width: 0, colour: c(0xffffff), opacity: 0, flutter: 0,
    fogScale: 1, skyMix: 0, skyTint: c(0xffffff), wet: 0, accum: 0, grip: 1, accumColour: c(0xffffff),
  },
  rain: {
    // a streak, falling fast and nearly straight: the eye reads rain from the streak length, not
    // from the count, so this is fewer and longer than it looks like it should be
    density: 0.45, box: 38, fall: 14, drift: 2.2, length: 0.6, width: 0.006,
    colour: c(0xc8d4e0), opacity: 0.15, flutter: 0.05,
    fogScale: 3.2, skyMix: 0.72, skyTint: c(0x8f98a2), wet: 1, accum: 0, grip: 0.82, accumColour: c(0xffffff),
  },
  sleet: {
    density: 0.08, box: 48, fall: 10, drift: 2.6, length: 0.22, width: 0.02,
    colour: c(0xdfe8f0), opacity: 0.35, flutter: 0.35,
    fogScale: 3.8, skyMix: 0.8, skyTint: c(0x9aa2aa), wet: 0.85, accum: 0.35, grip: 0.55, accumColour: c(0xf0f4f8),
  },
  snow: {
    density: 0.03, box: 105, fall: 1.3, drift: 1.6, length: 0.055, width: 0.055,
    colour: c(0xffffff), opacity: 0.95, flutter: 1,
    fogScale: 4.5, skyMix: 0.88, skyTint: c(0xc6ccd2), wet: 0.2, accum: 1, grip: 0.5, accumColour: c(0xedf0f3),
  },
  ice: {
    // freezing rain: barely anything visible in the air, and everything on the ground
    density: 0.05, box: 34, fall: 13, drift: 1.4, length: 0.4, width: 0.005,
    colour: c(0xd4e2ee), opacity: 0.1, flutter: 0.05,
    fogScale: 2.4, skyMix: 0.62, skyTint: c(0xa8b0b8), wet: 1, accum: 0.55, grip: 0.22, accumColour: c(0xdfe9f2),
  },
}

/**
 * The settled layer, as a chunk every ground material includes.
 *
 * Weighted by how far the surface faces up, so it sits on the flat and slides off a cut face, with
 * a little noise in the band so the line where it stops is not a contour. `uAccum` is the built-up
 * amount, which `Precipitation.tick` ramps rather than switching, because snow that appears
 * between one frame and the next reads as a bug.
 */
export const ACCUM_PARS = /* glsl */ `
  uniform float uAccum;        // 0…1, how much has settled
  uniform vec3 uAccumColour;
  uniform float uWet;          // 0…1, how wet the surface is
  ${hash2('accumHash')}
  float accumWeight(vec3 worldNormal, vec3 worldPos) {
    if (uAccum <= 0.001) return 0.0;
    float up = clamp(worldNormal.y, 0.0, 1.0);
    // a hash of world position breaks the contour line where the layer runs out
    float n = accumHash(floor(worldPos.xz * 3.0));
    float slope = smoothstep(0.42 - 0.12 * uAccum, 0.9 - 0.35 * uAccum, up + (n - 0.5) * 0.14);
    return clamp(slope * uAccum, 0.0, 1.0);
  }
  // for a built-in material, which gets what has settled with all the others (settled.ts): only the wet
  vec3 applyWet(vec3 colour) { return colour * mix(1.0, 0.62, uWet); }
  vec3 applyWeather(vec3 colour, vec3 worldNormal, vec3 worldPos) {
    // wet first: water darkens what it soaks and then the settled layer covers it
    colour *= mix(1.0, 0.62, uWet);
    return mix(colour, uAccumColour, accumWeight(worldNormal, worldPos));
  }
`

/**
 * What stands on the ground stands IN what has settled: it is lowered by this much, in a vertex shader
 * with its place in `world`. Five centimetres leave a mown lawn its tips.
 */
export const BURY_PARS = 'uniform float uAccum;'
export const BURY = 'world.y -= 0.05 * uAccum;'

/** The uniforms `ACCUM_PARS` needs. One object, shared by every material that includes the chunk. */
export function accumUniforms(): Record<string, THREE.IUniform> {
  return {
    uAccum: { value: 0 },
    uAccumColour: { value: new THREE.Color(0xffffff) },
    uWet: { value: 0 },
  }
}

/** what each kind is drawn for, so that a preset comes out as the look above and a drizzle as less of it */
const MEANT: Record<RainKind, { rain: number; wind: number }> = Object.fromEntries((['rain', 'sleet', 'snow', 'ice'] as const).map((k) => [k, { rain: PRESETS[k].rain, wind: Math.hypot(...windAt(PRESETS[k], 10)) }])) as never

export function fallingOf(air: Air): Falling {
  return air.rain > 0.08 ? air.rainKind : 'clear'
}

/**
 * The look of a state: the kind's own particles and settling, as much of them as falls, slanting as it blows;
 * haze by how far one can see; the sky as grey as the cloud makes it (`grey`, relations.ts `overcast`).
 */
export function lookOf(air: Air, grey: number): WeatherLook {
  const kind = fallingOf(air), of = WEATHER[kind]
  const clear = WEATHER.clear
  const much = kind === 'clear' ? 0 : air.rain / MEANT[kind].rain, some = clamp(much * 1.6)
  const wind = windAt(air, 10), blow = Math.hypot(...wind) / (kind === 'clear' ? 5 : MEANT[kind].wind)
  const tint = kind === 'clear' ? GREY : of.skyTint
  return {
    ...of,
    density: of.density * clamp(much ** 0.7, 0, 2.2),
    drift: of.drift * clamp(blow, 0.2, 3),
    way: Math.hypot(...wind) > 0.05 ? [wind[0] / Math.hypot(...wind), wind[1] / Math.hypot(...wind)] : undefined,
    opacity: of.opacity * mix(0.6, 1, some),
    fogScale: clamp(24_000 / air.visibility, 0.5, 12),
    skyMix: grey,
    skyTint: tint,
    wet: of.wet * some,
    accum: of.accum * clamp(much * 2.5),
    grip: mix(clear.grip, of.grip, some),
    // on frozen ground nothing thaws, and what is wet dries by the sun
    thaw: clamp((air.temperature + 0.5) / 6, 0, 2),
    dry: mix(0.35, 1.4, smooth(0, 26, air.temperature)) * mix(1.2, 0.6, grey),
  }
}
const GREY = c(0x9aa1a8)

/**
 * What is falling.
 *
 * One InstancedBufferGeometry of quads, sized once at `capacity`, with the live count driven by
 * the weather's density and the box volume. Nothing is written per frame: the vertex shader gets
 * the camera position and the time and works out where each particle is.
 */
export class Precipitation {
  mesh: THREE.Mesh
  private geo: THREE.InstancedBufferGeometry
  private mat: THREE.ShaderMaterial
  private capacity: number
  private look: WeatherLook = WEATHER.clear
  private weather: Falling = 'clear'
  /** the settled amount, ramped toward the weather's target so snow builds instead of appearing */
  private accum = 0
  private wet = 0
  /** every material that draws settled weather, so one tick updates them all */
  private followers: Record<string, THREE.IUniform>[] = []

  constructor(capacity = 60_000, fog: THREE.FogExp2 | null = null) {
    this.capacity = capacity
    const g = new THREE.InstancedBufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3))
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2))
    g.setIndex([0, 1, 2, 0, 2, 3])
    // a fixed lattice of pseudo-random offsets in the unit cube, plus a per-particle phase
    const seed = new Float32Array(capacity * 4)
    for (let i = 0; i < capacity; i++) {
      seed[i * 4] = hash(i * 3 + 1)
      seed[i * 4 + 1] = hash(i * 7 + 2)
      seed[i * 4 + 2] = hash(i * 11 + 3)
      seed[i * 4 + 3] = hash(i * 13 + 5)
    }
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4))
    g.instanceCount = 0
    this.geo = g

    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        ...THREE.UniformsUtils.merge([THREE.UniformsLib.fog]), ...sceneLightUniforms, ...dryUniforms,
        uTime: { value: 0 },
        uCam: { value: new THREE.Vector3() },
        uBox: { value: new THREE.Vector3(120, 60, 120) },
        uVel: { value: new THREE.Vector3(0, -1, 0) },
        uGone: { value: new THREE.Vector3() },
        uFlutter: { value: 0 },
        uSize: { value: new THREE.Vector2(0.01, 0.4) },
        uHigh: { value: 1080 },
        uColour: { value: new THREE.Color(0xffffff) },
        uOpacity: { value: 0 },
      },
      vertexShader: /* glsl */ `
        attribute vec4 aSeed;
        uniform float uTime;
        uniform vec3 uCam;
        uniform vec3 uBox;
        uniform vec3 uVel;    // metres a second, the wind's and the fall's
        uniform vec3 uGone;   // how far they have come at that, wrapped to the box
        uniform float uFlutter;
        uniform vec2 uSize;   // (width, length)
        uniform float uHigh;  // dots the picture is high
        varying vec2 vUv;
        varying float vFade;
        varying float vRound;
        varying vec3 vAt;
        ${DRY_PARS}
        #include <common>
        #include <fog_pars_vertex>
        #include <logdepthbuf_pars_vertex>
        void main() {
          vUv = uv;
          // a flake is about as long as it is wide; a streak of rain is many times that
          vRound = 1.0 - smoothstep(1.5, 4.0, uSize.y / max(uSize.x, 1e-5));
          // where this particle is in the world. The wrap is against a WORLD lattice, not against
          // the camera, so particles stream PAST you as you drive instead of travelling with you.
          vec3 origin = uCam - uBox * 0.5;
          vec3 wander = vec3(
            sin(uTime * 1.6 + aSeed.w * 31.4) * uFlutter * 0.6,
            0.0,
            cos(uTime * 1.3 + aSeed.w * 17.7) * uFlutter * 0.6
          );
          vec3 raw = aSeed.xyz * uBox + uGone + wander;
          vec3 world = origin + mod(raw - origin, uBox);
          // the quad: a streak hangs along its own velocity, so rain leans with the wind
          vec3 vel = normalize(uVel + vec3(1e-4));
          vAt = world;
          vec3 toCam = normalize(cameraPosition - world);
          vec3 side = normalize(cross(vel, toCam));
          // Never thinner than a dot of the picture, or it would flicker; what it is widened by it covers less.
          // A streak right before the eye would be a bar across the picture, and is left out.
          float camD = distance(world, cameraPosition);
          float wide = max(uSize.x, 2.5 * camD / (projectionMatrix[1][1] * uHigh));
          float thin = uSize.x / wide * mix(smoothstep(1.5, 8.0, camD), 1.0, vRound);
          vec3 p = world + side * position.x * wide + vel * -position.y * uSize.y;
          // fade at the rim of the box so nothing pops in at the boundary
          float d = length(world.xz - uCam.xz) / (uBox.x * 0.5);
          vFade = thin * (1.0 - smoothstep(0.6, 1.0, d));
          vec4 mvPosition = viewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <logdepthbuf_vertex>
          #include <fog_vertex>
          // under a roof: off the screen, and nothing is filled
          if (isDry(world)) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColour;
        uniform float uOpacity;
        varying vec2 vUv;
        varying float vFade;
        varying float vRound;
        varying vec3 vAt;
        #include <common>
        ${SCENE_LIGHT_PARS}
        #include <fog_pars_fragment>
        #include <logdepthbuf_pars_fragment>
        void main() {
          #include <logdepthbuf_fragment>
          // a streak is soft across and runs out to nothing at both ends; a flake is round
          vec2 q = (vUv - 0.5) * 2.0;
          float r = max(abs(q.x), 0.0);
          float a = (1.0 - smoothstep(0.0, 1.0, r)) * (1.0 - smoothstep(0.1, 1.0, abs(q.y)));
          // and the flake is round: the capsule's two fades make a square of it
          a = mix(a, 1.0 - smoothstep(0.25, 1.0, length(q)), vRound);
          a *= uOpacity * vFade;
          if (a < 0.004) discard;
          // It has no light of its own: the sky's, from all round, some of the sun's, and that of the lamps it falls past.
          // A drop is a lens and shows the bright side of the sky, a flake is a white thing
          // and lamplight goes on through a drop, little of it back to whoever is behind the lamp
          vec3 lit = 0.5 * uSlSky + 0.5 * uSlSide + 0.3 * uSlSun * cloudSun(vAt) + mix(0.2, 0.75, vRound) * gridDiffuse(vAt, vec3(0.0, 1.0, 0.0));
          gl_FragColor = vec4(uColour * lit * mix(1.2, 1.15, vRound), a);
          #include <fog_fragment>
        }
      `,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: !!fog,
    })
    this.mesh = new THREE.Mesh(this.geo, this.mat)
    this.mesh.name = 'precipitation'
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 10
    const dots = new THREE.Vector2()
    this.mesh.onBeforeRender = (r) => { this.mat.uniforms.uHigh.value = r.getRenderTarget()?.height ?? r.getDrawingBufferSize(dots).y }
  }

  /** materials that include ACCUM_PARS; their uniforms are driven from here */
  follow(u: Record<string, THREE.IUniform>) {
    this.followers.push(u)
  }
  unfollow(u: Record<string, THREE.IUniform>) {
    const i = this.followers.indexOf(u)
    if (i >= 0) this.followers.splice(i, 1)
  }

  get current(): Falling {
    return this.weather
  }

  /** the look the sky and the particles should show right now, mid-blend */
  private fromLook: WeatherLook = WEATHER.clear
  private toLook: WeatherLook = WEATHER.clear
  private blend = 1
  private blendAt = 0
  private seen = false

  /** Falling precipitation, sky and fog, mid-way between two weathers. Wetness is NOT blended here — tick already ramps it. */
  presented(): WeatherLook {
    const u = this.blend >= 1 ? 1 : Math.min(1, (performance.now() / 1000 - this.blendAt) / 7)
    this.blend = u
    if (u >= 1) return this.toLook
    if (u <= 0) return this.fromLook
    const n = (x: number, y: number) => x + (y - x) * u
    return {
      ...this.toLook,
      density: n(this.fromLook.density, this.toLook.density),
      box: n(this.fromLook.box, this.toLook.box),
      fall: n(this.fromLook.fall, this.toLook.fall),
      drift: n(this.fromLook.drift, this.toLook.drift),
      length: n(this.fromLook.length, this.toLook.length),
      width: n(this.fromLook.width, this.toLook.width),
      opacity: n(this.fromLook.opacity, this.toLook.opacity),
      flutter: n(this.fromLook.flutter, this.toLook.flutter),
      fogScale: n(this.fromLook.fogScale, this.toLook.fogScale),
      skyMix: n(this.fromLook.skyMix, this.toLook.skyMix),
      grip: n(this.fromLook.grip, this.toLook.grip),
      colour: this.fromLook.colour.clone().lerp(this.toLook.colour, u),
      skyTint: this.fromLook.skyTint.clone().lerp(this.toLook.skyTint, u),
      // wet and accum stay the destination: tick ramps those on its own clock
      wet: this.toLook.wet,
      accum: this.toLook.accum,
    }
  }

  get blending(): boolean {
    return this.blend < 1
  }

  private pushLook(look: WeatherLook) {
    this.look = look
    const m = this.mat.uniforms
    ;(m.uColour.value as THREE.Color).copy(look.colour)
    m.uSize.value.set(look.width, look.length)
    m.uFlutter.value = look.flutter
    for (const u of this.followers) (u.uAccumColour.value as THREE.Color).copy(look.accumColour)
  }

  /**
   * What falls, and how it looks at this moment. The same kind again only moves on (the state changes a little
   * twice a second); another kind takes a few seconds to come.
   */
  set(w: Falling, next: WeatherLook = WEATHER[w]) {
    if (!this.seen) {
      this.seen = true
      this.weather = w
      this.fromLook = this.toLook = next
      this.blend = 1
      this.pushLook(next)
      return
    }
    if (this.weather === w) { this.toLook = next; return }
    this.fromLook = this.presented()
    this.weather = w
    this.toLook = next
    this.blendAt = performance.now() / 1000
    this.blend = 0
  }

  /** the settled layer, 0…1 — probes and the HUD read it */
  /** how wet the world is, 0…1 — ramped up while it rains and drying slowly after */
  get wetness(): number {
    return this.wet
  }

  get settled(): number {
    return this.accum
  }

  /** instances actually drawn */
  get count(): number {
    return this.geo.instanceCount
  }

  /** 0 to 1: how much of it falls past the eye, which may be over the cloud it comes out of. What lies on the ground does not ask */
  aloft = 1
  private prevT = -1
  private readonly way = new THREE.Vector2(0.85, 0.53)

  /** `time` is the scene clock; dt comes from it, so the caller needs nothing it does not have */
  tick(eye: THREE.Vector3, time: number) {
    const dt = this.prevT < 0 ? 0 : Math.min(0.25, Math.max(0, time - this.prevT))
    this.prevT = time
    const m = this.mat.uniforms
    const box = m.uBox.value as THREE.Vector3
    const side = this.look.box * T.WEATHER_BOX
    box.set(side, side * 0.6, side)
    m.uTime.value = time
    const shown = this.presented()
    this.pushLook(shown)
    // The way they have come is added up, not worked out from the clock: a wind that changes would throw it all aside.
    // The wind's own direction, turned to over some seconds
    const way = shown.way ?? [0.85, 0.53], turn = 1 - Math.exp(-dt / 2.5)
    this.way.x += (way[0] - this.way.x) * turn
    this.way.y += (way[1] - this.way.y) * turn
    const vel = m.uVel.value as THREE.Vector3, gone = m.uGone.value as THREE.Vector3, blow = shown.drift * T.WEATHER_WIND
    vel.set(this.way.x * blow, -shown.fall, this.way.y * blow)
    gone.addScaledVector(vel, dt)
    gone.set(gone.x % box.x, gone.y % box.y, gone.z % box.z)
    ;(m.uCam.value as THREE.Vector3).copy(eye)
    m.uOpacity.value = shown.opacity * T.WEATHER_OPACITY
    const want = Math.min(this.capacity, Math.round(shown.density * this.aloft * T.WEATHER_RATE * box.x * box.y * box.z))
    this.geo.instanceCount = want

    // settle and thaw on a clock, so a change of weather is a change of scene and not a cut. The
    // build is slower than the melt on purpose: snow takes a while to lie and goes quickly.
    const target = this.look.accum * T.WEATHER_ACCUM
    const rate = target > this.accum ? T.WEATHER_SETTLE_RATE : T.WEATHER_MELT_RATE * (this.look.thaw ?? 1)
    this.accum += Math.max(-rate * dt, Math.min(rate * dt, target - this.accum))
    // WET GOES ON FASTER THAN IT COMES OFF. A road soaks in a minute of rain and stays dark and
    // reflective for many minutes after it stops (Rich, 2026-09-26: "when it is raining and a
    // short period after … so the world looks wet when it is wet"). One rate for both was why the
    // world dried the instant the rain did.
    const wetTarget = this.look.wet
    const wetRate = wetTarget > this.wet ? T.WEATHER_WET_RATE : T.WEATHER_DRY_RATE * (this.look.dry ?? 1)
    this.wet += Math.max(-wetRate * dt, Math.min(wetRate * dt, wetTarget - this.wet))
    setSettled(shown.accumColour, this.accum)
    setRained(this.wet, T.WET_DARKEN, T.WET_ROUGHNESS)
    for (const u of this.followers) {
      u.uAccum.value = this.accum
      u.uWet.value = this.wet
    }
  }

  dispose() {
    this.geo.dispose()
    this.mat.dispose()
  }
}

function hash(n: number): number {
  let x = (n | 0) ^ 0x5bd1e995
  x = Math.imul(x ^ (x >>> 15), 0x2c1b3c6d)
  x = Math.imul(x ^ (x >>> 12), 0x297a2d39)
  return ((x ^ (x >>> 15)) >>> 0) / 4294967296
}
