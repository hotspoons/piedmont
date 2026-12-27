// What a vehicle's lamps throw: the headlight beams and the red light behind, on whatever wears them.
//
// The car's (car.ts) and, set to its own size, that of every mode that drives at night
// (game/modes/registry.ts `lamps`). Only one of them is lit at a time: three counts the lights it can
// see into every material, so a change in how many are on rebuilds every program in the world.
import * as THREE from 'three'
import * as T from '../../tuning'
import type { LampPlace } from '../modes/registry'

/** a lamp in the world this frame, for the wet streaks and the analytic flood */
export interface RigLamp { pos: THREE.Vector3; dir: THREE.Vector3; tail: boolean }
/** on the hero coupe */
const ON_CAR: LampPlace = { head: [2.1, 0.7, 0.52], tail: [-2.18, 0.66, 0.56] }

/*
 * THE MERGED LAMP'S CONE SHAPE.
 *
 * A three.js SpotLight cone is a circle, so collapsing the symmetric pair into one centred spot
 * would leave a round pool narrower than the two it replaced. `SpotLight.map` projects a texture
 * down the cone and multiplies the light's colour by it, which lets us cut a WIDE, SHORT ellipse
 * out of that circle — the BRDF is untouched, so it stays a real lamp. The texture's u runs across
 * the car and its v runs along the beam, so a wide ellipse in u is wider across than it is deep,
 * which is what the pair of pools actually covered.
 *
 * WIDTH LIVES ON THE CONE, DEPTH ON THE MASK. The map's lateral half-extent is pinned to the cone
 * edge (rx = 0.5), so no mask can make the pool wider than its cone; a knob that only squashed the
 * ellipse's v extent changed the pool's DEPTH, not its width, and looked dead on the short tail
 * wash (2026-10-04). So HERO_*_MERGE_WIDTH moves the cone's half-angle, in degrees. But if the
 * mask's v extent tracked the cone, widening it stretched the pool down the road too, and turning
 * width up looked like the pool TRANSLATED toward the car instead of widening (2026-10-05). So the
 * v extent is pinned to a fixed angular size, HERO_*_MERGE_DEPTH: `ry = depth / width`. The lit
 * band stays the same front-to-back length however wide the cone gets, and only the sides grow.
 *
 * WIDTH is capped below 90°: a SpotLight's map is projected through the light's shadow camera,
 * whose fov is `2 × angle`, and at 90° that fov is 180° — a singular matrix that smears the map
 * over the screen (seen at width 90, 2026-10-05).
 *
 * TWO LAMPS IN ONE CONE. A smooth ellipse still reads as a single source. A valley down the middle
 * (HERO_*_MERGE_SEAM) splits the pool into two lobes — the seam the pair would have where their
 * cones met — and a falloff toward the top of the projection (HERO_*_MERGE_TOP) dims the far/topped
 * part the way one lamp's spill does not. Both are just more of the same mask; the light stays real.
 *
 * A DataTexture, not a canvas: this module is imported by headless tests, and `document` is not
 * there. Cached by shape so head and tail can carry different masks without rebaking every frame.
 */
const DEG2RAD = Math.PI / 180
/** the map's projection camera fov is 2 × angle; keep it far from 180° where the matrix is singular */
const MERGE_ANGLE_MAX = 85 * DEG2RAD
const lampMaps = new Map<string, THREE.DataTexture>()
function lampMap(seam: number, top: number, ry: number): THREE.DataTexture {
  const key = `${seam.toFixed(3)}|${top.toFixed(3)}|${ry.toFixed(4)}`
  const cached = lampMaps.get(key)
  if (cached) return cached
  const S = 128
  const data = new Uint8Array(S * S * 4)
  const rx = 0.5
  // the seam's half-width in u: about the gap between the two real pools at the merged cone's angle
  const sw = 0.13
  const topMag = Math.min(1, Math.abs(top))
  const topDir = top >= 0 ? 1 : -1
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = (x + 0.5) / S - 0.5
      const v = (y + 0.5) / S - 0.5
      const d = Math.sqrt((u / rx) ** 2 + (v / ry) ** 2)
      // a smoothstep fade to zero at the ellipse edge: a hard-ish linear edge showed up as a
      // straight line cutting across the ground pool at grazing camera angles (2026-10-05),
      // and a fade with zero slope at both ends disappears instead. It holds near-full out to 0.6
      // so the lit band stays broad instead of hot in the middle and dim at the sides.
      const fade = Math.min(1, Math.max(0, (d - 0.6) / 0.4))
      let a = d >= 1 ? 0 : 1 - fade * fade * (3 - 2 * fade)
      if (a > 0) {
        // a gaussian valley at u = 0, so the two lobes sit either side of the centreline
        const seamMask = 1 - seam * Math.exp(-(u * u) / (2 * sw * sw))
        // and a ramp to the chosen end of the beam; v/ry hits 1 at the ellipse's own edge
        const t = Math.min(1, Math.max(0, (topDir * v) / ry))
        a *= Math.max(0, seamMask * (1 - topMag * t))
      }
      const i = (y * S + x) * 4
      const g = Math.round(Math.min(1, Math.max(0, a)) * 255)
      data[i] = g
      data[i + 1] = g
      data[i + 2] = g
      data[i + 3] = 255
    }
  }
  const t = new THREE.DataTexture(data, S, S, THREE.RGBAFormat, THREE.UnsignedByteType)
  t.minFilter = THREE.LinearFilter
  t.magFilter = THREE.LinearFilter
  t.needsUpdate = true
  lampMaps.set(key, t)
  return t
}

export class LampRig {
  readonly root = new THREE.Group()
  /** how hard they are on, 0…1: the night fraction */
  level = 0
  private readonly at: LampPlace
  private readonly beams: THREE.SpotLight[] = []
  private readonly tailBeams: THREE.SpotLight[] = []
  /** the one centred lamp each family collapses to in merged mode; see HERO_*_MERGE */
  private readonly mergedBeam: THREE.SpotLight
  private readonly mergedTailBeam: THREE.SpotLight
  private lightSig = ''

  constructor(at: LampPlace = ON_CAR) {
    this.at = { ...at }
    const { root } = this, { head, tail } = at
    root.name = 'lamp-rig'
    for (const zz of [-1, 1]) {
      // THE BEAM. A lamp that glows but lights nothing is a lamp in a photograph; at night the
      // road ahead is the only thing you steer by. One spot per side, aimed down the nose and a
      // little down, with its target parented to the car so it turns with the wheel.
      const beam = new THREE.SpotLight(0xfff4de, 0, 70, T.HEADLIGHT_ANGLE, 0.55, 1.4)
      beam.position.set(head[0], head[1], zz * head[2])
      beam.target.position.set(head[0] + 40, -2.5, zz * head[2])
      beam.userData.family = 'hero-head' // the lighting panel's per-light dump reads this
      // dark until setLights says otherwise: three counts the lights it can see into every material, and
      // one frame with these four on rebuilt every program in the world, and the next frame put them back
      beam.visible = false
      root.add(beam, beam.target)
      this.beams.push(beam)
      // Red, aimed back and a little down, so the road behind the car and the bumper actually
      // catch it. The mesh alone is a photograph of a lamp.
      // Aimed at the road a short way back. A level beam with a wide cone climbs the boot
      // and lights the air above the car.
      const tailBeam = new THREE.SpotLight(0xff180c, 0, T.TAILLIGHT_RANGE, T.TAILLIGHT_ANGLE, 0.55, 2)
      tailBeam.position.set(tail[0], tail[1], zz * tail[2])
      tailBeam.target.position.set(tail[0] - T.TAILLIGHT_RANGE * 0.65, 0.02, zz * tail[2])
      tailBeam.castShadow = false
      tailBeam.userData.family = 'hero-tail'
      tailBeam.visible = false
      root.add(tailBeam, tailBeam.target)
      this.tailBeams.push(tailBeam)
    }
    // THE MERGED LAMPS. One centred spot per family, worn only in merged mode (HERO_*_MERGE) and
    // hidden otherwise — an invisible spot is out of the light loop entirely, so the pair and the
    // merged lamp never cost at the same time. The map (lampMap above) shapes the cone wide and
    // short; setLights sizes it and stamps the map.
    const mergedBeam = new THREE.SpotLight(0xfff4de, 0, T.HEADLIGHT_RANGE, Math.min(T.HERO_HEADLIGHTS_MERGE_WIDTH * DEG2RAD, MERGE_ANGLE_MAX), 0.55, 1.4)
    mergedBeam.position.set(head[0], head[1], 0)
    mergedBeam.target.position.set(head[0] + T.HEADLIGHT_RANGE * 0.6, -T.HEADLIGHT_RANGE * 0.04, 0)
    mergedBeam.castShadow = false
    mergedBeam.visible = false
    mergedBeam.userData.family = 'hero-head'
    root.add(mergedBeam, mergedBeam.target)
    this.mergedBeam = mergedBeam
    const mergedTail = new THREE.SpotLight(0xff180c, 0, T.TAILLIGHT_RANGE, Math.min(T.HERO_TAILLIGHTS_MERGE_WIDTH * DEG2RAD, MERGE_ANGLE_MAX), 0.55, 2)
    mergedTail.position.set(tail[0], tail[1], 0)
    // Aimed steeper than the pair (0.75 m back, ~40° down, against their ~33°). A shallow aim spends
    // the wide cone's outer rays grazing down the road, where they are dim; a steeper one drops them
    // onto the road close behind the bumper and the single spot covers the width the two did
    // (2026-10-05: at max width the wash still would not widen).
    mergedTail.target.position.set(tail[0] - Math.max(0.65, T.TAILLIGHT_RANGE * 0.5), 0.02, 0)
    mergedTail.castShadow = false
    mergedTail.visible = false
    mergedTail.userData.family = 'hero-tail'
    root.add(mergedTail, mergedTail.target)
    this.mergedTailBeam = mergedTail
  }

  /** move them to another vehicle's corners */
  place(at: LampPlace): void {
    const own = this.at as { head: LampPlace['head']; tail: LampPlace['tail']; noRed?: boolean }
    own.head = at.head
    own.tail = at.tail
    own.noRed = at.noRed
    for (const [i, zz] of [-1, 1].entries()) {
      this.beams[i].position.set(at.head[0], at.head[1], zz * at.head[2])
      this.beams[i].target.position.z = zz * at.head[2]
      this.tailBeams[i].position.set(at.tail[0], at.tail[1], zz * at.tail[2])
      this.tailBeams[i].target.position.z = zz * at.tail[2]
    }
    this.mergedBeam.position.set(at.head[0], at.head[1], 0)
    this.mergedTailBeam.position.set(at.tail[0], at.tail[1], 0)
    this.lightSig = ''
  }

  /** On this hard, 0…1. True when that, or a knob, changed something. */
  set(on: number): boolean {
    const v = Math.min(1, Math.max(0, on))
    // The early-out has to watch the KNOBS as well as the level. It used to compare only `v`, so
    // turning HEADLIGHT down did nothing at all until the sun next moved — the panel moved, the
    // beam did not, and the only way to see the change was to wait for dusk (2026-09-27).
    // 0 off / 1 real / 2 fake (HERO_HEADLIGHTS_MODE / HERO_TAILLIGHTS_MODE). Only mode 1 runs a
    // real SpotLight; visible=false leaves the spot out of three's light loop entirely, and a
    // fake lamp feeds the analytic flood instead (main.ts). Mode 0 also silences the retro / grass
    // beam by zeroing `on` in lamps().
    const headReal = Math.round(T.HERO_HEADLIGHTS_MODE) === 1
    const tailReal = Math.round(T.HERO_TAILLIGHTS_MODE) === 1
    // Merged mode replaces the pair with one centred spot per family; the merge knobs have to be in
    // the early-out sig too, or flipping one while parked would do nothing (activeBeams reads them).
    const sig = `${v.toFixed(3)}|${T.HEADLIGHT}|${T.TAILLIGHT}|${T.TAILLIGHT_RANGE}|${T.TAILLIGHT_ANGLE}|${T.HEADLIGHT_RANGE}|${T.HEADLIGHT_ANGLE}|${T.HERO_HEADLIGHTS_MODE}|${T.HERO_TAILLIGHTS_MODE}|${T.HERO_HEADLIGHTS_MERGE}|${T.HERO_TAILLIGHTS_MERGE}|${T.HERO_HEADLIGHTS_MERGE_WIDTH}|${T.HERO_TAILLIGHTS_MERGE_WIDTH}|${T.HERO_HEADLIGHTS_MERGE_DEPTH}|${T.HERO_TAILLIGHTS_MERGE_DEPTH}|${T.HERO_HEADLIGHTS_MERGE_SEAM}|${T.HERO_TAILLIGHTS_MERGE_SEAM}|${T.HERO_HEADLIGHTS_MERGE_TOP}|${T.HERO_TAILLIGHTS_MERGE_TOP}|${headReal}|${tailReal}`
    if (sig === this.lightSig) return false
    this.lightSig = sig
    this.level = v
    // The merged lamps wear their family's wide-ellipse map. Stamped here (not at build) so the
    // shape knobs reach them; a hidden light is out of three's light list entirely, so it costs
    // nothing until merged mode makes it visible. The ellipse's vertical extent is the fixed DEPTH
    // angle over the cone angle, so widening the cone only widens the pool, never deepens it.
    const headAng = Math.min(T.HERO_HEADLIGHTS_MERGE_WIDTH * DEG2RAD, MERGE_ANGLE_MAX)
    const headRy = Math.min(0.5, T.HERO_HEADLIGHTS_MERGE_DEPTH * DEG2RAD / headAng)
    const headMap = lampMap(T.HERO_HEADLIGHTS_MERGE_SEAM, T.HERO_HEADLIGHTS_MERGE_TOP, headRy)
    if (this.mergedBeam && this.mergedBeam.map !== headMap) this.mergedBeam.map = headMap
    const tailAng = Math.min(T.HERO_TAILLIGHTS_MERGE_WIDTH * DEG2RAD, MERGE_ANGLE_MAX)
    const tailRy = Math.min(0.5, T.HERO_TAILLIGHTS_MERGE_DEPTH * DEG2RAD / tailAng)
    const tailMap = lampMap(T.HERO_TAILLIGHTS_MERGE_SEAM, T.HERO_TAILLIGHTS_MERGE_TOP, tailRy)
    if (this.mergedTailBeam && this.mergedTailBeam.map !== tailMap) this.mergedTailBeam.map = tailMap
    // hide BOTH sets, then light only the active one — the pair and the merged lamp are never both
    // in the loop.
    for (const b of this.beams) b.visible = false
    for (const b of this.tailBeams) b.visible = false
    if (this.mergedBeam) this.mergedBeam.visible = false
    if (this.mergedTailBeam) this.mergedTailBeam.visible = false
    const headOn = v > 0.02 && T.HEADLIGHT > 0.001 && headReal
    for (const b of this.activeBeams()) {
      // the merged lamp carries the pair's two beams through its one cone, at the wider merged angle
      b.intensity = v * 140 * T.HEADLIGHT * (b === this.mergedBeam ? 2 : 1)
      b.distance = T.HEADLIGHT_RANGE
      b.angle = b === this.mergedBeam ? Math.min(T.HERO_HEADLIGHTS_MERGE_WIDTH * DEG2RAD, MERGE_ANGLE_MAX) : T.HEADLIGHT_ANGLE
      b.target.position.x = this.at.head[0] + T.HEADLIGHT_RANGE * 0.6
      b.target.position.y = -T.HEADLIGHT_RANGE * 0.04
      b.visible = headOn
    }
    const tailOn = v > 0.02 && T.TAILLIGHT > 0.001 && tailReal
    for (const b of this.activeTailBeams()) {
      b.intensity = v * 55 * T.TAILLIGHT * (b === this.mergedTailBeam ? 2 : 1)
      // The pair's 1.5 m cutoff lands right where the merged lamp's map fades out, and at a grazing
      // chase angle that window is a dead-straight line across the road (2026-10-05). The two
      // real spots mask it by overlapping; the single merged one has nothing to, so its cutoff sits
      // out beyond the map's reach and the soft map/decay falloff draws the edge instead.
      b.distance = b === this.mergedTailBeam ? Math.max(T.TAILLIGHT_RANGE * 2.5, 3.5) : T.TAILLIGHT_RANGE
      b.angle = b === this.mergedTailBeam ? Math.min(T.HERO_TAILLIGHTS_MERGE_WIDTH * DEG2RAD, MERGE_ANGLE_MAX) : T.TAILLIGHT_ANGLE
      b.target.position.x = this.at.tail[0] - Math.max(0.65, T.TAILLIGHT_RANGE * 0.5)
      b.target.position.y = 0.02
      b.visible = tailOn
    }
    return true
  }

  /**
   * The lamps actually in play this frame: the symmetric pair, or the one merged spot
   * (HERO_HEADLIGHTS_MERGE / HERO_TAILLIGHTS_MERGE). Every reader — the retro cone, the wet
   * streaks, the fake flood — goes through these, so merging never double-counts a lamp.
   */
  private activeBeams(): THREE.SpotLight[] {
    return this.mergedBeam && Math.round(T.HERO_HEADLIGHTS_MERGE) === 1 ? [this.mergedBeam] : this.beams
  }
  private activeTailBeams(): THREE.SpotLight[] {
    if (this.at.noRed) return []
    return this.mergedTailBeam && Math.round(T.HERO_TAILLIGHTS_MERGE) === 1 ? [this.mergedTailBeam] : this.tailBeams
  }

  /**
   * Where the lamps are and where they point, in WORLD space, and how hard they are on.
   *
   * The retroreflective materials (retro.ts) light themselves against these rather than against
   * three.js's lights, because a retroreflector returns light along the incoming ray and the
   * standard BRDF cannot express that. Taking the numbers off the SpotLights themselves means
   * the retro cone and the visible beam cannot drift apart: there is one source of truth for
   * where the headlights are pointing, and it is the car.
   */
  /**
   * Headlights and tail lights that are actually on, for the wet-road streaks.
   * The vectors are reused; a caller copies them before the next call.
   */
  streaks(): RigLamp[] {
    const lights: [THREE.SpotLight, boolean][] = []
    for (const b of this.activeBeams()) if (b.visible) lights.push([b, false])
    for (const b of this.activeTailBeams()) if (b.visible) lights.push([b, true])
    while (this.streakPos.length < lights.length) this.streakPos.push(new THREE.Vector3())
    while (this.streakDir.length < lights.length) this.streakDir.push(new THREE.Vector3())
    const out: RigLamp[] = []
    for (let i = 0; i < lights.length; i++) {
      const spot = lights[i][0]
      spot.getWorldPosition(this.streakPos[i])
      spot.target.getWorldPosition(this.streakTmp)
      this.streakDir[i].subVectors(this.streakTmp, this.streakPos[i])
      this.streakDir[i].y = 0
      if (this.streakDir[i].lengthSq() < 1e-8) this.streakDir[i].set(1, 0, 0)
      else this.streakDir[i].normalize()
      out.push({ pos: this.streakPos[i], dir: this.streakDir[i], tail: lights[i][1] })
    }
    return out
  }

  private streakPos: THREE.Vector3[] = []
  private streakDir: THREE.Vector3[] = []
  private streakTmp = new THREE.Vector3()

  lamps(): { each: { pos: THREE.Vector3; dir: THREE.Vector3 }[]; on: number } {
    const each: { pos: THREE.Vector3; dir: THREE.Vector3 }[] = []
    for (const b of this.activeBeams()) {
      const p = new THREE.Vector3()
      const t = new THREE.Vector3()
      b.getWorldPosition(p)
      b.target.getWorldPosition(t)
      each.push({ pos: p, dir: t.sub(p).normalize() })
    }
    // What the beam is really doing, knob included — retroreflection must follow the light that
    // is actually there, or turning the headlights down leaves the paint still answering them at
    // full strength. Scaled rather than switched, so half the beam gives half the answer back.
    // Mode 0 (OFF) zeroes it: no real spot, no fake flood, nothing for the paint to answer.
    const headOn = Math.round(T.HERO_HEADLIGHTS_MODE) === 0 ? 0 : 1
    return { each, on: this.level * headOn * Math.min(1, Math.max(0, T.HEADLIGHT)) }
  }

  /**
   * Every lamp on the car, on or not, in world space — the candidates the analytic flood draws
   * from (main.ts). Head lamps first, then tails; `tail` is the colour the caller should use.
   * Fresh vectors, so the pool can copy them and this can run every frame.
   */
  floodLamps(): RigLamp[] {
    const out: RigLamp[] = []
    const add = (b: THREE.SpotLight, tail: boolean) => {
      const p = new THREE.Vector3()
      const t = new THREE.Vector3()
      b.getWorldPosition(p)
      b.target.getWorldPosition(t)
      out.push({ pos: p, dir: t.sub(p).normalize(), tail })
    }
    for (const b of this.activeBeams()) add(b, false)
    for (const b of this.activeTailBeams()) add(b, true)
    return out
  }
}
