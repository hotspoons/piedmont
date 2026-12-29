// Grass: every blade its own geometry near the eye, tufts drawn on cards beyond that, and the same sward
// painted on the ground under both (flora/turf.ts).
//
// The graphics card plants all of it, from a picture of the ground it draws itself (flora/groundmap.ts).
// There is no queue and nothing is measured on the way: what a frame costs the processor is the list of
// patches in view. Where grass grows, how thick and how tall is the ground's own shader's to say
// (flora/undergrowth.ts `swardSpot`), and what it looks like is the season's. This file lights it.
import { breeze } from '../visuals/breeze'
import * as THREE from 'three'
import { LAMPS, LAMP_PARS, retro } from '../visuals/retro'
import { SCENE_LIGHT_PARS, sceneLightUniforms } from '../visuals/scenelight'
import { leafSheet } from '../flora/leafatlas'
import { litterMaterial } from '../flora/litter'
import { lodView } from '../flora/lodmath'
import { BLADE_VERT, BLADE_VERT_PARS, bladeDraws, litterDraws, LITTER_REACH, litterRing, PATCH_M, type PatchDraws, ringFor } from '../flora/sward'
import { GroundMaps, type GroundRoots } from '../flora/groundmap'
import { TUFT_VERT, TUFT_VERT_PARS, tuftDraws, tuftRing } from '../flora/tufts'
import { SWARD_GLSL, swardGain, swardUniforms } from '../flora/turf'
import { PLACE_PARS, placeUniforms } from '../visuals/upkeep'
import { floorUniforms } from '../flora/undergrowth'
import { SWARD } from '../flora/understorey'
import { SPLAT_MASK_PARS, splatMaskUniforms } from '../visuals/splatmask'
import type { SeasonLook } from '../visuals/season'
import { GRASS_LOOK, type GrassType } from './groundcover'
import { ACCUM_PARS, BURY, BURY_PARS, accumUniforms } from '../visuals/weather'
import * as T from '../tuning'
import { ROAD_CLIP_PARS, roadClipUniforms } from '../visuals/roadcover'

/** Four clumps on one sheet, drawn and mipped like a tree's twigs: R shade, G a number a blade, A coverage. */
function clumpTexture(): THREE.Texture {
  return leafSheet(SWARD, 1024, 5).map
}

/** Colour grading over the season's palette: hue turned about the grey axis (YIQ), saturation, lightness. */
export function gradeSward(c: THREE.Color, hueDeg: number, sat: number, light: number): THREE.Color {
  const { r, g, b } = c, a = (hueDeg * Math.PI) / 180, y = 0.299 * r + 0.587 * g + 0.114 * b
  const i0 = 0.596 * r - 0.274 * g - 0.322 * b, q0 = 0.211 * r - 0.523 * g + 0.312 * b
  const i = i0 * Math.cos(a) - q0 * Math.sin(a), q = i0 * Math.sin(a) + q0 * Math.cos(a)
  const o = [y + 0.956 * i + 0.621 * q, y - 0.272 * i - 0.647 * q, y - 1.106 * i + 1.703 * q], m = 0.299 * o[0] + 0.587 * o[1] + 0.114 * o[2]
  const f = (v: number) => Math.max(0, (m + (v - m) * sat) * light)
  return c.setRGB(f(o[0]), f(o[1]), f(o[2]))
}

/**
 * SUN-SHADOW RECEIVE, shared by the blade and card materials. Both light themselves in raw
 * ShaderMaterials, which sit outside three's light/shadow system, so `receiveShadow` does nothing;
 * each samples the sun's own depth texture by hand. Four-tap hardware PCF — the depth texture is a
 * sampler2DShadow with a compare function, so each texture() is itself a comparison. Outside the
 * sun's frustum, or before the map exists, everything is lit, as is everything once the sun is
 * below the horizon. Returns the RAW mask; the caller folds in the SHADOW knob. The `varying vec4
 * vSunShadow` is declared here; each vertex shader declares its own and writes it.
 */
const SUN_SHADOW_PARS = /* glsl */ `
  // the sun's cascades (visuals/csm.ts), and the light the lit materials are using (scenelight.ts)
  ${SCENE_LIGHT_PARS}
  float sunShadowMask() {
    return sunVisibility(vWorld, vec3(0.0, 1.0, 0.0));
  }
`

/**
 * GRASS CASTS ON ITSELF, on the distant cards: the turf is a made-up canopy height field, and two
 * samples are marched along the ground TOWARD THE BRIGHTEST LIGHT (the sun by day, the nearest
 * headlamp by night); a fragment darkens where the canopy up-light stands above it, in clumps. `mown`
 * damps it. The blades near the eye know how deep they stand and shade themselves by that.
 */
const GRASS_CAST_PARS = /* glsl */ `
  uniform float uCastStrength;
  uniform float uCastFreq;
  uniform float uCastReach;
  uniform float uCastHeight;
  float chash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }
  float cnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(chash(i), chash(i + vec2(1, 0)), u.x), mix(chash(i + vec2(0, 1)), chash(i + vec2(1, 1)), u.x), u.y);
  }
  float grassCanopy(vec2 p) {
    // 0 in the gaps, 1 in the tall clumps (same clumpy character as the turf lattice)
    return smoothstep(0.45, 0.8, cnoise(p * uCastFreq));
  }
  vec2 brightLightXZ(vec3 w, float sunW) {
    vec2 best = uSun.xz;
    float bestW = sunW;
    // the lamp loop is only worth its ALU once the headlights are actually on
    if (uLampOn > 0.5) {
      for (int k = 0; k < ${LAMPS}; k++) {
        vec3 dir;
        float reach = lampReach(w, k, dir) * uLampOn;
        if (reach > bestW) { best = uLampPos[k].xz - w.xz; bestW = reach; }
      }
    }
    return best * inversesqrt(max(dot(best, best), 1e-6));
  }
  float grassSelfShadow(vec3 w, float above, float mown) {
    if (uCastStrength <= 0.001) return 1.0;
    // how tall this fragment stands against the canopy: a short blade is shadowed by far
    // more of the clumps up-light than a tip is
    float hFrac = clamp(above / max(uCastHeight, 0.05), 0.0, 1.0);
    vec2 d = brightLightXZ(w, uNightMul) * (uCastReach * 0.5);
    float lo = hFrac + 0.03, hi = hFrac + 0.45;
    float occ = smoothstep(lo, hi, grassCanopy(w.xz + d));
    occ = max(occ, smoothstep(lo, hi, grassCanopy(w.xz + d * 2.0)));
    return 1.0 - clamp(occ * uCastStrength * mix(1.0, 0.35, mown), 0.0, 1.0);
  }
`

/** what a machine this size is given: texels and metres of the two ground maps, and how far each is read */
const FULL = { maps: [{ n: 1024, m: 0.25 }, { n: 1024, m: 0.75 }] }, LITE = { maps: [{ n: 512, m: 0.375 }, { n: 512, m: 1 }] }

export class Grass {
  /** blades, leaves and tufts; the scene adds this */
  mesh: THREE.Group
  private blades: PatchDraws
  private litter: PatchDraws
  private tufts: PatchDraws
  private litterMat: THREE.ShaderMaterial
  private bladeMat: THREE.ShaderMaterial
  private cardMat: THREE.ShaderMaterial
  /** the ground as the graphics card draws it, near and far */
  readonly maps: GroundMaps
  private readonly lite: boolean
  /** the ground's height at world (x, z), only to tell whether a patch is in view */
  private readonly ground: (x: number, z: number) => number
  private readonly heights = new Map<number, number>()
  private heightScale = 0.4
  private dryBase = 0
  private fade = 0
  private base = new THREE.Color()
  private tip = new THREE.Color()
  private readonly lead = new THREE.Vector3()
  private readonly was = new THREE.Vector3(NaN, 0, 0)
  private wasAt = 0
  /** one frame's work for the processor, ms, and the last map drawn */
  private ms = 0
  /**
   * The settled layer's uniforms, shared by every material here so Precipitation.follow drives them with one
   * object. Snow has to lie on the grass as well as the ground: a white verge with green grass standing out
   * of it is worse than no snow at all.
   */
  readonly weatherUniforms = accumUniforms()
  /** what grows here: shape multipliers over the season palette and the knobs (groundcover.ts) */
  private type: GrassType = 'common'
  private look = GRASS_LOOK.common
  private bladeScale = 1

  constructor(ground: (x: number, z: number) => number, look: SeasonLook, lite = false, fog: THREE.FogExp2 | null = null, sun = new THREE.Vector3(-3000, 4000, 2500).normalize()) {
    this.ground = ground
    this.lite = lite
    this.heightScale = look.grass.height
    this.dryBase = look.grass.dry
    this.fade = look.grass.fade
    this.base.copy(look.grass.base)
    this.tip.copy(look.grass.tip)
    this.maps = new GroundMaps((lite ? LITE : FULL).maps, [this.reach + PATCH_M, this.tuftReach])
    const eye = { uFieldEye: { value: new THREE.Vector3() }, uPixel: { value: 0.001 }, uKeep: { value: 1 } }
    const near = { ...eye, ...this.maps.maps[0].uniforms() }, far = { ...eye, ...this.maps.maps[1].uniforms() }
    const lit = () => ({
      ...THREE.UniformsUtils.merge([THREE.UniformsLib.fog]),
      ...roadClipUniforms,
      ...swardUniforms,
      ...placeUniforms,
      uTime: { value: 0 },
      uWind: { value: 1 },
      uSun: { value: sun },
      // the car's lamps, shared BY REFERENCE with every other self-lighting shader (retro.ts)
      ...retro.uniforms,
      uLampGain: { value: 1 },
      // the seam: where a capture has taken over, the blades dissolve away (splatmask.ts)
      ...splatMaskUniforms(),
      uNightMul: { value: 1 },
      ...sceneLightUniforms,
      ...this.weatherUniforms,
    })

    // --- blades -------------------------------------------------------------------------------
    this.bladeMat = new THREE.ShaderMaterial({
      uniforms: { ...lit(), ...near, uBlade: { value: new THREE.Vector4(1, 0, 0.85, 0.95) }, uRadius: { value: 40 } },
      vertexShader: /* glsl */ `
        #include <common>
        #include <fog_pars_vertex>
        #include <logdepthbuf_pars_vertex>
        ${BLADE_VERT_PARS}
        ${BURY_PARS}
        void main() {
          ${BLADE_VERT}
          ${BURY}
          vec4 mvPosition = viewMatrix * vec4(world, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <logdepthbuf_vertex>
          #include <fog_vertex>
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uSun;
        // the scene's day/night level: grass is drawn by its own shader and knows nothing about the
        // lights, so without this it glows in the dark (Rich, 2026-09-26)
        uniform float uNightMul;
        varying float vT;
        varying float vRand;
        varying float vMown;
        varying vec3 vNormal;
        varying vec3 vWorld;
        varying float vAbove;
        varying float vDeep;
        #include <fog_pars_fragment>
        #include <logdepthbuf_pars_fragment>
        ${ACCUM_PARS}
  ${SWARD_GLSL}
        ${PLACE_PARS}
        ${LAMP_PARS}
        ${SPLAT_MASK_PARS}
        ${ROAD_CLIP_PARS}
        ${SUN_SHADOW_PARS}
        uniform float uLampGain;
        void main() {
          if (roadCovered(vWorld) || hardCovered(vWorld)) discard;
          splatDissolve(vWorld);
          #include <logdepthbuf_fragment>
          vec3 v = normalize(cameraPosition - vWorld), n = normalize(vNormal);
          // the side that faces the eye, whichever way the strip was wound
          if (dot(n, v) < 0.0) n = -n;
          vec3 up = vec3(0.0, 1.0, 0.0);
          // from some way off one pixel is many blades: what each does by itself (its shade of green, the way it
          // is turned) goes over into what they do together, or the lawn is strewn with sparks
          float off = distance(cameraPosition, vWorld), many = smoothstep(6.0, 26.0, off), own = mix(vRand, 0.45, many * 0.8), t = mix(vT, 0.5, many * 0.75);
          swPlace = upPlace(vWorld.xz);
          vec3 c = swardColour(vWorld.xz, t, own, mix(fract(vRand * 7.13), 0.5, many * 0.8)) * (0.8 + 0.4 * own);
          // a blade catches the settled layer at its TIP, not at its root, so the normal it is weighed by is
          // faked upright near the top. It goes on before the light does: laid over the lit colour it was
          // the same white in the sun, in the shade and at night
          float snow = accumWeight(vec3(0.0, mix(0.1, 1.0, t), 0.0), vWorld);
          c = applyWeather(c, vec3(0.0, mix(0.1, 1.0, t), 0.0), vWorld);
          // the sward shades itself: light has to come down through the blades above, and a low sun
          // through more of them; light that goes through a blade is not all lost to the next
          float path = mix(vDeep, 0.45, many * 0.6) * mix(1.5, 0.75, vMown) * (1.0 - 0.8 * snow);
          float sunDown = exp(-path * 0.9 / max(uSun.y, 0.22)), skyDown = exp(-path * 1.25);
          float vis = sunVisibility(vWorld, up);
          float ndl = dot(n, uSun), side = 0.32 * length(uSun.xz);
          float front = mix(max(ndl, 0.0), side, many), back = mix(max(-ndl, 0.0), side, many);
          vec3 sun = uSlSun * vis;
          // off this side: part by the blade's own facing, part as the turf it belongs to
          vec3 lit = c * sun * sunDown * (0.62 * front + 0.5 * max(uSun.y, 0.0));
          // THROUGH it. A blade is two sheets of cells and passes about as much light as it throws
          // back, yellower and purer than it went in; it glows when the sun is behind it
          vec3 through = c * vec3(1.3, 1.22, 0.42) * (1.0 - snow);
          float ahead = max(dot(v, -uSun), 0.0);
          lit += through * sun * mix(sunDown, 1.0, 0.4) * (1.05 * back + (1.3 * pow(ahead, 4.0) + 2.2 * pow(ahead, 20.0)) * (0.3 + 0.7 * t));
          // wax: a narrow glint, stronger at a glance along the blade
          vec3 hv = normalize(uSun + v);
          float gl = pow(max(dot(n, hv), 0.0), 36.0) * (0.05 + 0.6 * pow(1.0 - max(dot(v, hv), 0.0), 5.0));
          lit += sun * sunDown * gl * 1.5 * (1.0 - smoothstep(3.0, 12.0, off));
          vec3 amb = sceneAmbient(normalize(mix(up, n, 0.35)));
          lit += (c + through * 0.18) * amb * skyDown;
          // it cannot give more light than it gets
          lit = min(lit, (uSlSun + amb) * mix(0.6, 1.0, snow));
          lit += c * skyDown * uLampGain * gridDiffuse(vWorld, up);
          vec3 outCol = lit + c * skyDown * lampDiffuse(vWorld, n, uLampGain);
          gl_FragColor = vec4(outCol, 1.0);
          #include <fog_fragment>
          #include <colorspace_fragment>
        }
      `,
      side: THREE.DoubleSide,
      fog: !!fog,
    })
    this.blades = bladeDraws(this.bladeMat)
    this.litterMat = litterMaterial({ ...near, ...this.weatherUniforms }, !!fog)
    this.litter = litterDraws(this.litterMat)

    // --- tufts ----------------------------------------------------------------------------------
    this.cardMat = new THREE.ShaderMaterial({
      uniforms: {
        ...lit(),
        ...far,
        uMap: { value: clumpTexture() },
        /** where the blades hand over (from, to) and where the tufts end (from, to), metres */
        uFade: { value: new THREE.Vector4(20, 60, 150, 300) },
        uWidth: { value: 1.2 },
        uLean: { value: 0.25 },
        uSize: { value: 1 },
        uCastStrength: { value: 0.55 },
        uCastFreq: { value: 0.8 },
        uCastReach: { value: 1.8 },
        uCastHeight: { value: 0.6 },
      },
      vertexShader: /* glsl */ `
        #include <common>
        #include <fog_pars_vertex>
        #include <logdepthbuf_pars_vertex>
        ${TUFT_VERT_PARS}
        ${BURY_PARS}
        void main() {
          ${TUFT_VERT}
          ${BURY}
          vec4 mvPosition = viewMatrix * vec4(world, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <logdepthbuf_vertex>
          #include <fog_vertex>
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        uniform vec3 uSun;
        // the scene's day/night level: grass is drawn by its own shader and knows nothing about the
        // lights, so without this it glows in the dark (Rich, 2026-09-26)
        uniform float uNightMul;
        varying vec2 vUv;
        varying float vRand;
        varying float vMown;
        varying vec3 vCardWorld;
        varying float vAbove;
        #include <fog_pars_fragment>
        #include <logdepthbuf_pars_fragment>
        ${ACCUM_PARS}
  ${SWARD_GLSL}
        ${PLACE_PARS}
        ${LAMP_PARS}
        ${SPLAT_MASK_PARS}
        ${ROAD_CLIP_PARS}
        ${SUN_SHADOW_PARS.replace('vWorld', 'vCardWorld')}
        ${GRASS_CAST_PARS}
        uniform float uLampGain;
        void main() {
          if (roadCovered(vCardWorld) || hardCovered(vCardWorld)) discard;
          splatDissolve(vCardWorld);
          #include <logdepthbuf_fragment>
          vec3 c;
          float shade;
          {
            // one of the four clumps, or its mirror
            float pick = floor(fract(vRand * 91.7) * 8.0);
            // no seed head survives the mower: the first clump, or its mirror
            if (vMown > 0.5) pick = pick >= 4.0 ? 4.0 : 0.0;
            vec2 q = vec2(pick >= 4.0 ? 1.0 - vUv.x : vUv.x, vUv.y);
            vec4 s = texture2D(uMap, (q * 0.98 + 0.01 + vec2(mod(pick, 2.0), mod(floor(pick * 0.5), 2.0))) * 0.5);
            if (s.a < 0.5) discard;
            swPlace = upPlace(vCardWorld.xz);
            c = swardColour(vCardWorld.xz, vUv.y, s.g, vRand);
            shade = 0.5 + 0.85 * s.r;
          }
          // a mown card is a low even turf; keep it a touch darker like the strip's mown texture
          c *= shade * mix(1.0, 0.85, vMown);
          c = applyWeather(c, vec3(0.0, mix(0.1, 1.0, vUv.y), 0.0), vCardWorld);
          vec3 outCol = c;
          // a card is a billboard with no honest normal; light it as the turf it represents,
          // which is flat, so the beam rakes across it the way it rakes across the verge
          // RECEIVE the sun's shadow (tree/building/car) and ADD the fake self-shadow, so a card
          // goes dark with the ground beside it and clumps cast on their neighbours
          float shR = sunShadowMask();
          float selfSh = grassSelfShadow(vCardWorld, vAbove, vMown);
          outCol = outCol * (sceneDiffuse(vec3(0.0, 1.0, 0.0), shR * selfSh) + uLampGain * gridDiffuse(vCardWorld, vec3(0.0, 1.0, 0.0))) + c * lampDiffuse(vCardWorld, vec3(0.0, 1.0, 0.0), uLampGain);
          gl_FragColor = vec4(outCol, 1.0);
          #include <fog_fragment>
          #include <colorspace_fragment>
        }
      `,
      side: THREE.DoubleSide,
      fog: !!fog,
    })
    this.tufts = tuftDraws(this.cardMat)

    this.mesh = new THREE.Group()
    this.mesh.name = 'grass'
    this.mesh.add(this.blades.group, this.litter.group, this.tufts.group)
    this.dress()
  }

  /** the ground the maps are drawn from, and what lies on it (scene.ts) */
  set roots(r: GroundRoots) { this.maps.roots = r }

  /**
   * The site's ground cover: the blade style, and how much of it there is.
   *
   * `blades` is the second half of a ground-cover class (groundcover.ts `CoverLook`). Chaparral and
   * conifer duff are not swards — they are woody scrub and needle mat with a few stems in the gaps —
   * so the class that chooses the blade SHAPE also says how many blades belong there at all.
   */
  setType(t: GrassType, blades = 1) {
    if (t === this.type && blades === this.bladeScale) return
    this.type = t
    this.bladeScale = blades
    this.look = blades === 1 ? GRASS_LOOK[t] : { ...GRASS_LOOK[t], density: GRASS_LOOK[t].density * blades }
    this.dress()
  }
  get grassType(): GrassType { return this.type }

  /** What the blades are ACTUALLY drawing with, read back off the uniforms. probes/flora.mjs prints this per season. */
  get applied(): { type: GrassType; blades: number; dry: number; base: string; tip: string } {
    return { type: this.type, blades: this.bladeScale, dry: swardUniforms.uSwDry.value, base: '#' + swardUniforms.uSwBase.value.getHexString(), tip: '#' + swardUniforms.uSwTip.value.getHexString() }
  }

  setLook(look: SeasonLook) {
    this.base.copy(look.grass.base)
    this.tip.copy(look.grass.tip)
    this.dryBase = look.grass.dry
    this.fade = look.grass.fade
    this.heightScale = look.grass.height
    this.dress()
  }

  private rule = ''
  /** the season, the kind of grass and the knobs, handed to the blades, the tufts and the ground alike */
  private dress() {
    const hue = T.GRASS_HUE + this.look.hue, sat = T.GRASS_SAT * this.look.sat
    gradeSward(swardUniforms.uSwBase.value.copy(this.base), hue, sat, T.GRASS_LIGHT)
    gradeSward(swardUniforms.uSwTip.value.copy(this.tip), hue, sat, T.GRASS_LIGHT)
    swardUniforms.uSwDry.value = Math.min(1, Math.max(0, this.dryBase + T.GRASS_DRY_ADD + this.look.dry))
    swardUniforms.uSwFade.value = this.fade
    const high = 1.5 * T.GRASS_HEIGHT
    floorUniforms.uSwardRule.value.set(T.GRASS_MOWN_HEIGHT * 0.36 * this.look.mown * high, this.heightScale * T.GRASS_ROUGH_HEIGHT * T.GRASS_RURAL_TALL * this.look.height * high, Math.min(1, this.look.density), T.GRASS_SLOPE_MAX)
    // these change what is planted, so the maps have to be drawn again
    const rule = floorUniforms.uSwardRule.value.toArray().join()
    if (rule !== this.rule) { this.rule = rule; this.maps.invalidate() }
  }

  /** the scene's day/night light level, for a shader that does its own lighting */
  setLight(level: number, _tint: THREE.Color) {
    for (const m of [this.bladeMat, this.cardMat]) m.uniforms.uNightMul.value = level
  }

  /** the real sun */
  setSun(dir: THREE.Vector3) {
    const u = this.bladeMat.uniforms.uSun.value as THREE.Vector3
    u.copy(dir)
    if (u.lengthSq() > 1e-8) u.normalize()
    swardGain(u.y)
  }

  tick(t: number) {
    this.dress()
    this.bladeMat.uniforms.uRadius.value = this.reach
    ;(this.bladeMat.uniforms.uBlade.value as THREE.Vector4).set((T.GRASS_THICK / 0.6) * this.look.width, this.look.lean * 0.6 + (T.GRASS_LEAN - 0.2), T.GRASS_TAPER_SHORT, T.GRASS_TAPER_LONG)
    this.litterMat.uniforms.uLampGain.value = T.HEADLIGHT_BOUNCE
    for (const m of [this.bladeMat, this.cardMat]) {
      m.uniforms.uTime.value = t
      m.uniforms.uWind.value = T.GRASS_WIND * breeze.much
      m.uniforms.uLampGain.value = T.HEADLIGHT_BOUNCE
    }
    const u = this.cardMat.uniforms
    u.uCastStrength.value = T.GRASS_CAST
    u.uCastFreq.value = 1 / Math.max(0.05, T.GRASS_CAST_SCALE)
    u.uCastReach.value = T.GRASS_CAST_REACH
    u.uCastHeight.value = Math.max(0.15, this.heightScale * T.GRASS_ROUGH_HEIGHT * this.look.height)
    u.uWidth.value = T.GRASS_SPRITE_WIDTH * T.GRASS_THICK
    u.uLean.value = T.GRASS_SPRITE_LEAN
    u.uSize.value = T.GRASS_SPRITE_SCALE
    const cards = T.grassMode() === 1, r = this.tuftReach
    ;(u.uFade.value as THREE.Vector4).set(cards ? -2 : T.GRASS_LOD_MID * 0.6, cards ? -1 : T.GRASS_LOD_MID * 1.8, r * 0.5, r * 0.96)
    this.blades.group.visible = !cards
  }

  /** how far single blades go, and how far tufts */
  private get reach() { return Math.min(112, T.GRASS_RADIUS * (this.lite ? 0.5 : 1)) }
  private get tuftReach() { return Math.min(this.lite ? 200 : 320, T.GRASS_SPRITE_RADIUS) }

  /** where there is no fine ground yet: asked again twice a second, and not every frame */
  private readonly none = new Set<number>()
  private noneAt = 0
  /** the ground under a patch's middle, remembered: it only says whether the patch is in view */
  private readonly heightAt = (x: number, z: number): number => {
    const k = Math.round(x) * 1048583 + Math.round(z), had = this.heights.get(k)
    if (had !== undefined) return had
    if (this.none.has(k)) return NaN
    const y = this.ground(x, z)
    if (y === y) this.heights.set(k, y); else this.none.add(k)
    return y
  }

  /** something under the grass changed */
  invalidate() { this.dress(); this.heights.clear(); this.none.clear(); this.maps.invalidate() }
  invalidateWithin(_x0: number, _z0: number, _x1: number, _z1: number) { this.maps.invalidate() }

  /** Called every frame: the maps, when they are due, and which patches are in view. */
  update(eye: THREE.Vector3, renderer: THREE.WebGLRenderer | null) {
    const t0 = performance.now()
    const dt = Math.min(0.25, Math.max(1e-3, (t0 - this.wasAt) / 1000))
    // where the eye will be in half a second, so the window opens ahead of a fast car
    if (this.was.x === this.was.x && eye.distanceTo(this.was) / dt < 250) this.lead.lerp(this.was.sub(eye).multiplyScalar(-0.5 / dt), 0.2)
    else this.lead.set(0, 0, 0)
    this.was.copy(eye)
    this.wasAt = t0
    if (this.heights.size > 60_000) this.heights.clear()
    if (t0 - this.noneAt > 500) { this.none.clear(); this.noneAt = t0 }
    let scene: THREE.Object3D = this.mesh
    while (scene.parent) scene = scene.parent
    if (renderer && (scene as THREE.Scene).isScene) this.maps.update(renderer, scene as THREE.Scene, eye, this.ahead.copy(eye).add(this.lead), t0)
    const keep = Math.min(1.3, Math.max(0.25, T.GRASS_DENSITY / 3.1)) * (this.lite ? 0.5 : 1)
    const u = this.bladeMat.uniforms
    u.uKeep.value = keep
    u.uPixel.value = 1 / Math.max(50, lodView.px)
    ;(u.uFieldEye.value as THREE.Vector3).copy(eye)
    if (T.grassMode() === 0) this.blades.update(this.heightAt, eye, this.reach, (near) => ringFor(near, keep))
    this.litter.update(this.heightAt, eye, Math.min(LITTER_REACH, this.reach), (near) => litterRing(near, keep))
    this.tufts.update(this.heightAt, eye, this.tuftReach, (near) => tuftRing(near, this.tuftReach))
    this.ms = performance.now() - t0
  }
  private readonly ahead = new THREE.Vector3()

  /** counts for probes and the HUD. Nothing is ever pending: the first map is drawn before the first blade */
  get counts(): { blades: number; leaves: number; cards: number; maps: number[]; pending: number; type: GrassType } {
    return { blades: this.blades.items, leaves: this.litter.items, cards: this.tufts.items, maps: this.maps.maps.map((m) => m.drawn), pending: this.maps.maps.some((m) => !m.drawn) ? 1 : 0, type: this.type }
  }
  /** what the last update() cost the processor, and what it handed the graphics card */
  get perf(): { ms: number; triangles: number } {
    return { ms: this.ms, triangles: this.blades.triangles + this.litter.triangles + this.tufts.triangles }
  }
}
