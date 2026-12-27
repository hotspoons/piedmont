// Stand-ins: the things the game will eventually place for real, drawn here at the right SIZE
// and in the right PLACE so a ground-level view reads correctly before any TRELLIS asset exists.
//
//   road    an asphalt ribbon as wide as OSM's lane count says, with edge lines and lane dashes
//   trees   one instanced lollipop per canopy cell, as tall as the lidar canopy there
//   piers   an overpass deck resting on two piers that reach the measured ground
//
// Everything is in the viewer's world frame (X east, Y up, Z south) and sized in metres, so
// swapping a stand-in for a generated glb later is a one-line change per prop kind.
import * as THREE from 'three'
import { upkeep } from '../visuals/upkeep'
import type { Budget } from './budget'
import { paintMaterial, retro } from '../visuals/retro'
import { HEX_GLSL } from '../visuals/hextile'
import type { TreeRecord } from './trees'

import type { Drape } from './roadsurface'
import * as T from '../tuning'
import { KERBED } from './farroads'
import { installRoadClip } from '../visuals/roadcover'
import { cellHash, thinned, treeH, treeX, treeY } from '../flora/lattice'
import { chainCompile, injectRelief, injectWetStreak } from '../visuals/shading'
import { injectPuddles } from '../visuals/puddles'
import { PAVE_CLASSES, pavementMaterial } from '../visuals/pavement'

// road cross-section: knobs in tuning.ts (F6 → road); a change needs a site reload to rebuild
/** @deprecated read T.LANE_WIDTH live — a knob changes it */
export const LANE_M = T.LANE_WIDTH
/** @deprecated read T.SHOULDER_OUT live — a knob changes it */
export const SHOULDER_OUT_M = T.SHOULDER_OUT
/** @deprecated read T.SHOULDER_IN live — a knob changes it */
export const SHOULDER_IN_M = T.SHOULDER_IN

export interface Station {
  pos: THREE.Vector3 // road surface centreline
  dir: THREE.Vector3 // unit, horizontal
  s: number
}

const UP = new THREE.Vector3(0, 1, 0)

/** Dense stations along a spineAt() function, every `step` metres. */
export function stations(spineAt: (s: number) => { pos: THREE.Vector3; dir: THREE.Vector3 }, length: number, step = 6): Station[] {
  const out: Station[] = []
  for (let s = 0; s <= length; s += step) {
    const p = spineAt(s)
    out.push({ pos: p.pos, dir: p.dir.clone().setY(0).normalize(), s })
  }
  // AND THE ROAD'S OWN LAST METRE. Whole steps alone stopped every ribbon up to six metres short of
  // the street it runs into, and the mouth of the junction was a wedge of grass.
  const end = out.length ? out[out.length - 1].s : 0
  if (out.length && length - end > 0.05) {
    const p = spineAt(length)
    out.push({ pos: p.pos, dir: p.dir.clone().setY(0).normalize(), s: length })
  }
  return out
}

/**
 * Lane counts come out of OSM as a step function: `lanes=3` for 550 m, then `lanes=4` for 200 m with
 * `turn:lanes=|||merge_to_left`, then `lanes=3` again. Drawn literally that is a lane that appears
 * and disappears in one 6 m quad — a road that grows a lane sideways. Real ones taper: an auxiliary
 * lane between two interchanges opens and closes over a few tens of metres, and the edge line
 * converges across it.
 *
 * This wraps a step `lanesAt` into a ramped one, so a lane count is fractional inside a taper and the
 * paved width, the edge line and the shoulder all converge together. Tapers shrink where two changes
 * are closer than `taper` apart, so a short auxiliary lane still opens and closes cleanly.
 *
 * Sampled onto a dense array once and read by interpolation, because `edgeDistance` calls this for
 * every grass blade and every car tick.
 */
function taperSamples(lanesAt: (s: number) => number, s0: number, n: number, step: number, taper: number): Float32Array {
  const raw = new Float32Array(n)
  for (let i = 0; i < n; i++) raw[i] = lanesAt(s0 + i * step)
  const out = Float32Array.from(raw)
  if (taper > 0) {
    const changes: { s: number; from: number; to: number }[] = []
    for (let i = 1; i < n; i++) if (raw[i] !== raw[i - 1]) changes.push({ s: (i - 0.5) * step, from: raw[i - 1], to: raw[i] })
    changes.forEach((c, i) => {
      const prevGap = i > 0 ? (c.s - changes[i - 1].s) / 2 : Infinity
      const nextGap = i < changes.length - 1 ? (changes[i + 1].s - c.s) / 2 : Infinity
      const h = Math.min(taper / 2, prevGap, nextGap)
      if (!(h > 0)) return
      const i0 = Math.max(0, Math.floor((c.s - h) / step)), i1 = Math.min(n - 1, Math.ceil((c.s + h) / step))
      for (let k = i0; k <= i1; k++) {
        const t = Math.min(1, Math.max(0, (k * step - (c.s - h)) / (2 * h)))
        out[k] = c.from + (c.to - c.from) * t
      }
    })
  }
  return out
}

export function taperedLanes(lanesAt: (s: number) => number, length: number, taper = T.ROAD_TAPER_M, step = 2): (s: number) => number {
  // A coast-to-coast spine sampled every 2 m is millions of lanes. The ramp at s only depends on
  // lane changes within `taper` of s, so a long road samples that window when it is asked.
  // STREAM_LOCAL = 0 keeps the full table, which is what a short road still gets either way.
  if (T.STREAM_LOCAL > 0 && length > 80_000) {
    const span = Math.max(step, taper)
    return (s) => {
      const s0 = Math.max(0, s - span)
      const s1 = Math.min(length, s + span)
      const n = Math.max(2, Math.ceil((s1 - s0) / step) + 1)
      const out = taperSamples(lanesAt, s0, n, step, taper)
      const x = Math.min(n - 1, Math.max(0, (s - s0) / step))
      const i = Math.floor(x), f = x - i
      return out[i] * (1 - f) + out[Math.min(n - 1, i + 1)] * f
    }
  }
  const n = Math.max(2, Math.ceil(length / step) + 1)
  const out = taperSamples(lanesAt, 0, n, step, taper)
  return (s) => {
    const x = Math.min(n - 1, Math.max(0, s / step))
    const i = Math.floor(x), f = x - i
    return out[i] * (1 - f) + out[Math.min(n - 1, i + 1)] * f
  }
}

/**
 * The lanes of a way that runs on into a narrower one (`end_lanes`: the neighbour's count at each end,
 * from the bake). The step from three lanes to two at the shared node was a notch in both edges of the
 * asphalt; the wider way now narrows to its neighbour over ROAD_TAPER_M. A leg that splits off a wider road
 * (a traffic circle's approach) has the wider count at that end, and draws in over FORK_TAPER_M.
 */
export const FORK_TAPER_M = 14
export function laneEnds(lanes: number, ends: (number | null)[] | null | undefined, length: () => number, forks?: (number | null)[] | null): (s: number) => number {
  const less = (k: number) => Math.min(0, (ends?.[k] ?? lanes) - lanes), more = (k: number) => Math.max(0, (forks?.[k] ?? lanes) - lanes)
  const [l0, l1, m0, m1] = [less(0), less(1), more(0), more(1)]
  if (!l0 && !l1 && !m0 && !m1) return () => lanes
  return (s) => {
    const len = length(), over = Math.min(T.ROAD_TAPER_M, len / 2) || 1, fork = Math.min(FORK_TAPER_M, len * 0.7) || 1
    const line = (d: number) => 1 - Math.min(1, Math.max(0, d / over))
    const ease = (d: number) => { const f = Math.min(1, Math.max(0, d / fork)); return 1 - f * f * (3 - 2 * f) }
    return lanes + Math.min(l0 * line(s), l1 * line(len - s)) + Math.max(m0 * ease(s), m1 * ease(len - s))
  }
}

/** Width of the paved surface at station s: lanes × 3.66 + both shoulders. */
/**
 * Road classes that are KERBED in an American suburb: the asphalt ends at a gutter a few hundred
 * millimetres past the lane, there is no shoulder and no edge line, and a stop line runs from
 * the centre line to the kerb. Everything else (arterials, links, motorways) carries shoulders
 * and edge lines. Rich, at an all-way stop in Crofton: "the line not spanning the lane" — the
 * residential street was modelled with a 3 m shoulder and its edge line 2.5 m from the centre,
 * so the bar crossed the edge line onto asphalt that is not there.
 */
export { KERBED } from './farroads'
export const isKerbed = (highway: string | undefined | null) => KERBED.has(highway ?? '')

export function pavedWidth(lanes: number, twoWay = false, kerbed = false): number {
  if (kerbed) return lanes * T.LANE_WIDTH + 2 * T.KERB_GUTTER
  return lanes * T.LANE_WIDTH + T.SHOULDER_OUT + (twoWay ? T.SHOULDER_OUT : T.SHOULDER_IN)
}

/**
 * How far right of the spine the asphalt's centre sits.
 *
 * A one-way carriageway is not symmetric: it carries a wide outside shoulder and a narrow median
 * one, so the middle of the asphalt is (SHOULDER_OUT − SHOULDER_IN)/2 = 0.9 m right of the middle of
 * the travel lanes. OSM's motorway way is drawn down the TRAVEL LANES, not down the asphalt, so
 * centring the asphalt on the spine puts every lane 0.9 m too far left. Offsetting it puts the lanes
 * where OSM says they are and the shoulders where they belong.
 *
 * `ROAD_ONEWAY_CENTRE` = 0 anchors the lanes on the spine (the truthful one, default); 1 restores
 * the old symmetric asphalt. Two-way roads have equal shoulders, so their offset is always 0.
 */
export function pavedOffset(twoWay = false, kerbed = false): number {
  if (twoWay || kerbed || T.ROAD_ONEWAY_CENTRE >= 0.5) return 0
  return (T.SHOULDER_OUT - T.SHOULDER_IN) / 2
}

/**
 * The road as the game would draw it: a ribbon of asphalt, a yellow line on the left edge (US
 * divided highway), white on the right, white dashes between lanes. `lanesAt(s)` comes from the
 * spine's OSM segments; siblings without tags get 2.
 */
export interface SurfaceSet {
  name: string
  material: THREE.Material
  metresPerTile: number
  /** a described surface (visuals/pavement.ts): the class it draws, so a paving joint can carry two */
  pave?: string
  /** the hex-tiling inputs, kept so two sets can be mixed in one shader (see blendMaterial) */
  hex?: {
    albedo: THREE.DataArrayTexture
    normal: THREE.DataArrayTexture
    layers: number
    macro: THREE.Texture | null
    macroMetres: number
  }
}

/**
 * A material that hex-tiles TWO surface sets and mixes them along a `blend` vertex attribute.
 *
 * Where the surface class changes the pavement used to change in one edge — a paving joint with a
 * ruler's edge, which is what a resurfacing joint never looks like. The transition strip is its own
 * geometry sitting in the gap left by trimming the two neighbouring quads back, so the two
 * materials never overlap and there is nothing to z-fight; the mix happens in the shader.
 *
 * `hextile.ts` is world-look's file, so rather than reshape `hexSample` to take its samplers as
 * parameters, this declares a second set of uniforms and a `hexSampleB` that reuses HEX_GLSL's own
 * `hexTriangleGrid` and `hexHash`. If that file ever grows a parameterised sampler, delete this.
 *
 * UVs on the blend geometry are in METRES (u across the road, v along it) and divided by each set's
 * metresPerTile here, because the two sets tile at different scales.
 */
export function blendMaterial(a: SurfaceSet, b: SurfaceSet): THREE.Material | null {
  if (a.pave && b.pave) return pavementMaterial(a.pave, b.pave)
  // one side described and the other a library texture: the joint takes the first, so the strip the
  // two quads were trimmed back for is never left as a hole
  if (a.pave || b.pave) return a.material
  if (!a.hex || !b.hex) return null
  const base = a.material as THREE.MeshStandardMaterial
  const mat = new THREE.MeshStandardMaterial({ map: base.map, normalMap: base.normalMap, normalScale: new THREE.Vector2(1.25, 1.25), roughnessMap: base.roughnessMap, roughness: 1, metalness: 0, side: THREE.DoubleSide })
  const A = a.hex, B = b.hex
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.hexAlbedo = { value: A.albedo }
    shader.uniforms.hexNormal = { value: A.normal }
    shader.uniforms.hexLayers = { value: A.layers }
    shader.uniforms.hexCell = { value: 1.6 }
    shader.uniforms.hexAlbedoB = { value: B.albedo }
    shader.uniforms.hexNormalB = { value: B.normal }
    shader.uniforms.hexLayersB = { value: B.layers }
    shader.uniforms.macroA = { value: A.macro }
    shader.uniforms.macroB = { value: B.macro }
    shader.uniforms.useMacroA = { value: A.macro ? 1 : 0 }
    shader.uniforms.useMacroB = { value: B.macro ? 1 : 0 }
    shader.uniforms.mptA = { value: a.metresPerTile }
    shader.uniforms.mptB = { value: b.metresPerTile }
    shader.uniforms.macroMetresA = { value: A.macroMetres }
    shader.uniforms.macroMetresB = { value: B.macroMetres }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float blend;\nvarying float vBlend;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBlend = blend;')
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <map_pars_fragment>',
        `#include <map_pars_fragment>
${HEX_GLSL}
uniform sampler2DArray hexAlbedoB;
uniform sampler2DArray hexNormalB;
uniform float hexLayersB;
uniform sampler2D macroA;
uniform sampler2D macroB;
uniform int useMacroA;
uniform int useMacroB;
uniform float mptA;
uniform float mptB;
uniform float macroMetresA;
uniform float macroMetresB;
varying float vBlend;
vec3 hexN = vec3(0.0, 0.0, 1.0);

vec4 hexSampleB(vec2 uv, out vec3 n) {
  float w1, w2, w3; ivec2 v1, v2, v3;
  hexTriangleGrid(uv / hexCell, w1, w2, w3, v1, v2, v3);
  vec3 h1 = hexHash(v1), h2 = hexHash(v2), h3 = hexHash(v3);
  vec2 dx = dFdx(uv), dy = dFdy(uv);
  vec3 uv1 = vec3(uv + h1.xy, floor(h1.z * hexLayersB));
  vec3 uv2 = vec3(uv + h2.xy, floor(h2.z * hexLayersB));
  vec3 uv3 = vec3(uv + h3.xy, floor(h3.z * hexLayersB));
  vec3 w = pow(vec3(w1, w2, w3), vec3(4.0));
  w /= (w.x + w.y + w.z);
  vec4 c = textureGrad(hexAlbedoB, uv1, dx, dy) * w.x + textureGrad(hexAlbedoB, uv2, dx, dy) * w.y + textureGrad(hexAlbedoB, uv3, dx, dy) * w.z;
  vec3 nn = textureGrad(hexNormalB, uv1, dx, dy).xyz * w.x + textureGrad(hexNormalB, uv2, dx, dy).xyz * w.y + textureGrad(hexNormalB, uv3, dx, dy).xyz * w.z;
  n = nn * 2.0 - 1.0;
  return vec4(c.rgb, 1.0);
}`,
      )
      .replace(
        '#include <map_fragment>',
        `
        #ifdef USE_MAP
          vec3 nA, nB;
          vec4 cA = hexSample(vMapUv / mptA, nA);
          vec4 cB = hexSampleB(vMapUv / mptB, nB);
          if (useMacroA == 1) cA.rgb *= mix(vec3(1.0), texture2D(macroA, vMapUv / macroMetresA).rgb * 2.0, 0.85);
          if (useMacroB == 1) cB.rgb *= mix(vec3(1.0), texture2D(macroB, vMapUv / macroMetresB).rgb * 2.0, 0.85);
          float t = smoothstep(0.0, 1.0, clamp(vBlend, 0.0, 1.0));
          hexN = normalize(mix(nA, nB, t));
          diffuseColor *= mix(cA, cB, t);
        #endif
        `,
      )
      .replace('#include <normal_fragment_maps>', THREE.ShaderChunk.normal_fragment_maps.replace('vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;', 'vec3 mapN = hexN;'))
  }
  mat.customProgramCacheKey = () => `road-blend-${a.name}>${b.name}`
  chainCompile(mat, (shader) => {
    injectRelief(shader)
    injectWetStreak(shader)
  }, 'relief-shade-wet-vert')
  return mat
}

const blendCache = new Map<string, THREE.Material | null>()
function blendFor(sets: Record<string, SurfaceSet>, from: string, to: string): THREE.Material | null {
  const k = `${from}>${to}`
  if (!blendCache.has(k)) blendCache.set(k, sets[from] && sets[to] ? blendMaterial(sets[from], sets[to]) : null)
  return blendCache.get(k) ?? null
}

/**
 * Paint scheme from OSM: a one-way carriageway (a divided highway's lanes, `oneway=yes` or a
 * motorway) has a yellow line on its left edge and white on the right, with white dashes between
 * lanes. A two-way road (`oneway=no`, or a non-motorway with no tag) has a DOUBLE YELLOW down the
 * centre and white edge lines both sides; its lanes are split evenly about the centreline.
 */
/**
 * Build a carriageway: asphalt, then its markings.
 *
 * `paintOff(x, z)` is how a junction stays bare. Nothing is painted through an intersection in
 * the real world — no double yellow crossing another double yellow, no edge line ruled across the
 * mouth of a side road — and we were painting every line straight through every one of them
 * (Rich, twice). The predicate is asked for each marking quad at its own lateral offset, so a
 * junction on the right erases the right-hand edge line and leaves the left one alone.
 */
/**
 * `skipAt` LEAVES A HOLE IN THE ROAD, by station.
 *
 * Rich, 2026-09-29, on stunt fixtures: *"don't render the openstreet map road underneath the
 * stunt"*. A loop IS the road where it stands, so drawing both gives you a vertical circle with a
 * strip of tarmac through the middle of it. Answering per QUAD rather than per vertex matters: a
 * quad is trimmed at a class boundary and blended across it, so a vertex-level skip would leave
 * half-quads and torn blend bands at the edge of every fixture.
 */
/** the grid a ribbon is cut into where it shares its surface with another road, metres */
const DRAPE_CELL_M = 2
/** what the pavement shader is told about a road: its own seed, and how far from its class's age it is */
export interface RoadWearFrame { seed: number; age: number }

function* roadMeshGen(st: Station[], lanesAt: (s: number) => number, classAt: (s: number) => string = () => 'asphalt_aged', sets: Record<string, SurfaceSet> = {}, lift = 0.02, twoWayAt: (s: number) => boolean = () => false, paintOff: ((x: number, z: number) => boolean) | null = null, kerbedAt: (s: number) => boolean = () => false, skipAt: ((s: number) => boolean) | null = null, wear: RoadWearFrame = { seed: 0.5, age: 0 }, drape: Drape | null = null): Generator<void, THREE.Group, void> {
  const g = new THREE.Group()
  // one asphalt geometry per surface class, so each gets its own textured material
  const byClass: Record<string, { pos: number[]; uv: number[]; idx: number[]; road: number[]; lane: number[] }> = {}
  const bucket = (cls: string) => (byClass[cls] ??= { pos: [], uv: [], idx: [], road: [], lane: [] })
  /**
   * The pavement shader's frame for the two edge vertices of one station (visuals/pavement.ts): lateral
   * metres from the lane grid's origin, the station, the metres to each edge; the shoulder (negative
   * on a one-way carriageway), the road's seed and age, and 0 inside a junction, where nothing wears in a line.
   */
  const frameAt = (p: Station, w: number, off: number, twoWay: boolean, kerbed: boolean, across: number, road: number[], lane: number[]) => {
    const origin = twoWay ? 0 : off - w / 2 + (kerbed ? T.KERB_GUTTER : T.SHOULDER_IN)
    const shoulder = (kerbed ? T.KERB_GUTTER : T.SHOULDER_OUT) * (twoWay ? 1 : -1)
    const open = paintOff && paintOff(p.pos.x, p.pos.z) ? 0 : 1
    road.push(off - w / 2 - origin + across, p.s, across, w - across)
    lane.push(shoulder || 1e-3, Math.max(1e-3, wear.seed), wear.age, open)
  }
  const frame = (p: Station, w: number, off: number, twoWay: boolean, kerbed: boolean, road: number[], lane: number[]) => {
    for (const across of [0, w]) frameAt(p, w, off, twoWay, kerbed, across, road, lane)
  }
  const marks: number[] = []
  const mcol: number[] = []
  const midx: number[] = []
  // linear albedo of thermoplastic a few years down, not of the bead-blasted sample in the catalogue
  const white = [0.62, 0.62, 0.6]
  const yellow = [0.62, 0.36, 0.035]

  const quad = (pos: number[], idx: number[], a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, col?: number[], cols?: number[], uv?: number[], uvs?: number[]) => {
    const k = pos.length / 3
    pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, d.x, d.y, d.z)
    idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2) // counter-clockwise from above: the face points up
    if (col && cols) for (let i = 0; i < 4; i++) cols.push(...col)
    if (uv && uvs) uvs.push(...uv)
  }

  // Class per quad, so a quad knows whether either of its ends is a class boundary. The blend band
  // is a strip of its own geometry in the gap left by trimming both neighbours back by half a band;
  // no quad overlaps another, so there is nothing to z-fight.
  const quadClass: string[] = []
  for (let i = 0; i < st.length - 1; i++) quadClass.push(classAt((st[i].s + st[i + 1].s) / 2))
  const blends: Record<string, { pos: number[]; uv: number[]; idx: number[]; bl: number[]; road: number[]; lane: number[] }> = {}
  const lerpSt = (a: Station, b: Station, t: number): Station => ({
    pos: a.pos.clone().lerp(b.pos, t),
    dir: a.dir.clone().lerp(b.dir, t).normalize(),
    s: a.s + (b.s - a.s) * t,
  })

  for (let i = 0; i < st.length - 1; i++) {
    const a0 = st[i], b0 = st[i + 1]
    // A stunt fixture stands here and IS the road: drawing the baked tarmac as well puts a strip
    // through the middle of a loop. Tested at the quad's midpoint, so a fixture takes whole quads.
    if (skipAt && skipAt((a0.s + b0.s) / 2)) continue
    // half a band, but never more than 40% of the quad, so a short station interval stays sane
    const half = Math.min(T.ROAD_BLEND_M / 2, (b0.s - a0.s) * 0.4)
    const cutStart = i > 0 && quadClass[i - 1] !== quadClass[i] ? half : 0
    const cutEnd = i < quadClass.length - 1 && quadClass[i + 1] !== quadClass[i] ? half : 0
    const span = b0.s - a0.s || 1
    const a = cutStart > 0 ? lerpSt(a0, b0, cutStart / span) : a0
    const b = cutEnd > 0 ? lerpSt(a0, b0, 1 - cutEnd / span) : b0
    const la = lanesAt(a.s), lb = lanesAt(b.s)
    // ROOT CAUSE of "lanes ~35% too narrow on the 2-lane road" (Rich, 2026-09-21): this called
    // pavedWidth(lanes) without the two-way flag, so a two-way road got one inside shoulder
    // (1.2 m) instead of two outside ones (3.0 m) — 11.5 m of asphalt instead of 13.3 — and the
    // edge lines, drawn SHOULDER_OUT in from that edge, sat 2.76 m from the centre: a 2.76 m lane
    // where 3.66 was meant (0.75×). The paved-edge lookup in scene.ts already used the flag, so
    // the strip and the asphalt disagreed by 0.9 m a side as well.
    const twoWay = twoWayAt((a.s + b.s) / 2)
    const kerbed = kerbedAt((a.s + b.s) / 2)
    const wa = pavedWidth(la, twoWay, kerbed), wb = pavedWidth(lb, twoWay, kerbed)
    // the asphalt's centre, right of the spine: 0 for a two-way road, half the shoulder difference
    // for a carriageway (see pavedOffset)
    const off = pavedOffset(twoWay, kerbed)
    const sa = a.dir.clone().cross(UP), sb = b.dir.clone().cross(UP) // right of travel
    const ya = a.pos.y + lift, yb = b.pos.y + lift
    const P = (base: THREE.Vector3, side: THREE.Vector3, off: number, y: number) => new THREE.Vector3(base.x + side.x * off, y, base.z + side.z * off)
    // asphalt, edge to edge (left shoulder edge is -w/2 + (SHOULDER_IN - SHOULDER_OUT)/2, but the
    // centreline of a carriageway in OSM is drawn mid-pavement; keep it symmetric)
    const cls = classAt((a.s + b.s) / 2)
    const bk = bucket(cls)
    const mpt = sets[cls]?.metresPerTile ?? 1
    // UVs in metres over the tile size: u across the pavement, v along the road, so the texture
    // repeats at its real scale and lane dashes stay where paint would be
    // WHERE ANOTHER ROAD IS NEAR, the quad becomes a grid lying on the one surface the two share
    // (roadsurface.ts): the side road ramps to the through road's edge, and what is well inside
    // the through road's pavement is not drawn at all, so no two ribbons cross or fight.
    const busy = drape !== null && (drape.busy(a.pos.x, a.pos.z, wa / 2 + Math.abs(off)) || drape.busy(b.pos.x, b.pos.z, wb / 2 + Math.abs(off)))
    if (busy) {
      const nx = Math.max(2, Math.ceil(Math.max(wa, wb) / DRAPE_CELL_M)), ns = Math.max(1, Math.ceil((b.s - a.s) / DRAPE_CELL_M))
      const k0 = bk.pos.length / 3
      const under: number[] = []
      for (let r = 0; r <= ns; r++) {
        const t = r / ns
        const q = r === 0 ? a : r === ns ? b : lerpSt(a, b, t)
        const sd = q.dir.clone().cross(UP)
        const w = wa + (wb - wa) * t
        for (let c = 0; c <= nx; c++) {
          const o = off - w / 2 + (w * c) / nx
          const x = q.pos.x + sd.x * o, z = q.pos.z + sd.z * o
          const h = drape!.at(x, z, q.pos.y)
          under.push(h.under)
          // the sliver that stays under the through road's edge goes beneath it, not beside it
          // and a kerbed road dips under its concrete gutter, whose own lattice is not this one
          bk.pos.push(x, h.y + lift - (h.under > 0 ? Math.min(0.03, h.under * 0.1) : 0) - (kerbed && (c === 0 || c === nx) ? 0.045 : 0), z)
          bk.uv.push((w * c) / nx / mpt, q.s / mpt)
          frameAt(q, w, off, twoWay, kerbed, (w * c) / nx, bk.road, bk.lane)
        }
      }
      for (let r = 0; r < ns; r++) for (let c = 0; c < nx; c++) {
        const i0 = r * (nx + 1) + c, i2 = i0 + nx + 1
        if (Math.min(under[i0], under[i0 + 1], under[i2], under[i2 + 1]) > 0.3) continue
        const k = k0 + i0, m = k0 + i2
        bk.idx.push(k, k + 1, m, k + 1, m + 1, m)
      }
    } else {
      quad(bk.pos, bk.idx, P(a.pos, sa, off - wa / 2, ya), P(a.pos, sa, off + wa / 2, ya), P(b.pos, sb, off - wb / 2, yb), P(b.pos, sb, off + wb / 2, yb), undefined, undefined,
      [0, a.s / mpt, wa / mpt, a.s / mpt, 0, b.s / mpt, wb / mpt, b.s / mpt], bk.uv)
      frame(a, wa, off, twoWay, kerbed, bk.road, bk.lane)
      frame(b, wb, off, twoWay, kerbed, bk.road, bk.lane)
    }
    // Paint runs over the untrimmed station interval: it sits 0.04 m above the asphalt, so it
    // crosses the blend band without a gap and without fighting it. Widths are MUTCD's: normal
    // lines 150 mm (edge, lane), the double yellow two 100 mm lines 100 mm apart.
    const ml = 0.075
    /**
     * One marking from station `from` to station `to`, at lateral offsets o0 → o1, CLIPPED where
     * it enters a junction. The first version dropped any quad whose either end was inside, so
     * every line stopped up to a whole station (6 m) short of the stop bar — Rich: "lines didn't
     * intersect at stop lines. That was a big tell." Now the boundary is found by bisection on
     * the predicate (seven steps, 5 cm on a 6 m quad) and the quad ends exactly there.
     */
    const paintSeg = (o0: number, o1: number, half: number, col: number[], from: Station = a, to: Station = b) => {
      const at = (t: number) => {
        const s = t <= 0 ? from : t >= 1 ? to : lerpSt(from, to, t)
        const sd = s.dir.clone().cross(UP)
        const o = o0 + (o1 - o0) * t
        return { s, sd, o }
      }
      let t0 = 0, t1 = 1
      if (paintOff) {
        const inside = (t: number) => { const q = at(t); return paintOff(q.s.pos.x + q.sd.x * q.o, q.s.pos.z + q.sd.z * q.o) }
        const i0 = inside(0), i1 = inside(1)
        if (i0 && i1) return
        if (i0) { let lo = 0, hi = 1; for (let k = 0; k < 7; k++) { const m = (lo + hi) / 2; if (inside(m)) lo = m; else hi = m } t0 = hi }
        if (i1) { let lo = 0, hi = 1; for (let k = 0; k < 7; k++) { const m = (lo + hi) / 2; if (inside(m)) hi = m; else lo = m } t1 = lo }
        if (t1 - t0 < 0.02) return
      }
      if (busy) {
        // on the shared surface, in pieces no longer than the grid under them, and none of it on
        // the through road's pavement
        const n = Math.max(1, Math.ceil(((to.s - from.s) * (t1 - t0)) / DRAPE_CELL_M))
        for (let k = 0; k < n; k++) {
          const A = at(t0 + ((t1 - t0) * k) / n), B = at(t0 + ((t1 - t0) * (k + 1)) / n)
          const V = (e: ReturnType<typeof at>, o: number) => {
            const x = e.s.pos.x + e.sd.x * o, z = e.s.pos.z + e.sd.z * o
            const h = drape!.at(x, z, e.s.pos.y)
            return { p: new THREE.Vector3(x, h.y + lift + 0.012, z), under: h.under }
          }
          const v = [V(A, A.o - half), V(A, A.o + half), V(B, B.o - half), V(B, B.o + half)]
          if (v.some((q) => q.under > 0)) continue
          quad(marks, midx, v[0].p, v[1].p, v[2].p, v[3].p, col, mcol)
        }
        return
      }
      const A = at(t0), B = at(t1)
      const yA = A.s.pos.y + lift + 0.006, yB = B.s.pos.y + lift + 0.006
      quad(marks, midx, P(A.s.pos, A.sd, A.o - half, yA), P(A.s.pos, A.sd, A.o + half, yA), P(B.s.pos, B.sd, B.o - half, yB), P(B.s.pos, B.sd, B.o + half, yB), col, mcol)
    }
    const cycle = Math.floor(a0.s / 12) * 12
    const dash = a0.s - cycle < 3.01 && Math.round(la) === Math.round(lb)
    const dashLen = Math.min(3, b0.s - a0.s)
    const dashEnd: Station = { pos: a0.pos.clone().add(a0.dir.clone().multiplyScalar(dashLen)), dir: a0.dir, s: a0.s + dashLen }
    if (twoWay) {
      // two-way: white edge lines on both shoulders, double yellow at the centre, white dashes
      // between the lanes of each direction (3+ lanes a side)
      // a kerbed street has no edge line; an arterial's sits SHOULDER_OUT in from the edge
      if (!kerbed) {
        const edgeA = wa / 2 - T.SHOULDER_OUT + off, edgeB = wb / 2 - T.SHOULDER_OUT + off
        for (const sgn of [-1, 1]) paintSeg(sgn * edgeA, sgn * edgeB, ml, white)
      }
      for (const off of [-0.1, 0.1]) paintSeg(off, off, 0.05, yellow)
      const perSide = Math.max(1, Math.floor(la / 2))
      if (dash) for (const sgn of [-1, 1]) for (let l = 1; l < perSide; l++) paintSeg(sgn * l * T.LANE_WIDTH, sgn * l * T.LANE_WIDTH, ml, white, a0, dashEnd)
    } else {
      // one-way carriageway: yellow left (median side), white right, on the shoulder boundaries. A
      // kerbed one has no shoulders and, like a kerbed two-way street, no edge lines: its lanes start
      // at the gutter. Laid out with shoulders it does not have, a two-lane street carried its white
      // edge line down the middle, 6 cm beside its own lane dashes, and the line jogged at every dash.
      const inner = kerbed ? T.KERB_GUTTER : T.SHOULDER_IN
      const leftA = -wa / 2 + inner + off
      if (!kerbed) {
        paintSeg(leftA, -wb / 2 + inner + off, ml, yellow)
        paintSeg(wa / 2 - T.SHOULDER_OUT + off, wb / 2 - T.SHOULDER_OUT + off, ml, white)
      }
      // lane dashes: 3 m paint / 9 m gap is the US standard; one dash per 12 m station cycle
      if (dash) for (let l = 1; l < Math.round(la); l++) paintSeg(leftA + l * T.LANE_WIDTH, leftA + l * T.LANE_WIDTH, ml, white, a0, dashEnd)
    }

    // the transition strip into the gap this quad's trimmed end left
    if (cutEnd > 0 && T.ROAD_BLEND_M > 0) {
      const from = quadClass[i], to = quadClass[i + 1]
      const key = `${from}>${to}`
      const bk2 = (blends[key] ??= { pos: [], uv: [], idx: [], bl: [], road: [], lane: [] })
      const n0 = lerpSt(a0, b0, 1 - cutEnd / span) // = b
      const nextSpan = st[i + 2] ? st[i + 2].s - b0.s || 1 : span
      const n1 = st[i + 2] ? lerpSt(b0, st[i + 2], Math.min(T.ROAD_BLEND_M / 2, nextSpan * 0.4) / nextSpan) : b0
      const w0 = pavedWidth(lanesAt(n0.s), twoWayAt(n0.s), kerbedAt(n0.s)), w1 = pavedWidth(lanesAt(n1.s), twoWayAt(n1.s), kerbedAt(n1.s))
      const s0 = n0.dir.clone().cross(UP), s1 = n1.dir.clone().cross(UP)
      const y0 = n0.pos.y + lift, y1 = n1.pos.y + lift
      const k = bk2.pos.length / 3
      for (const [p, sd, w, yy] of [[n0, s0, w0, y0], [n1, s1, w1, y1]] as [Station, THREE.Vector3, number, number][]) {
        const bo = pavedOffset(twoWayAt(p.s), kerbedAt(p.s))
        for (const o of [bo - w / 2, bo + w / 2]) bk2.pos.push(p.pos.x + sd.x * o, yy, p.pos.z + sd.z * o)
        frame(p, w, bo, twoWayAt(p.s), kerbedAt(p.s), bk2.road, bk2.lane)
      }
      // uv in METRES here (blendMaterial divides by each set's metresPerTile)
      bk2.uv.push(0, n0.s, w0, n0.s, 0, n1.s, w1, n1.s)
      bk2.bl.push(0, 0, 1, 1)
      bk2.idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2)
    }
    // one quad, then the caller may yield. A whole carriageway in one turn is the drive hitch.
    yield
  }
  // the blend band and the paint are one more slice, not part of the last quad
  yield

  for (const [key, bk2] of Object.entries(blends)) {
    const [from, to] = key.split('>')
    const mat = blendFor(sets, from, to)
    if (!mat || bk2.idx.length === 0) continue
    const bg = new THREE.BufferGeometry()
    bg.setAttribute('position', new THREE.Float32BufferAttribute(bk2.pos, 3))
    bg.setAttribute('uv', new THREE.Float32BufferAttribute(bk2.uv, 2))
    bg.setAttribute('blend', new THREE.Float32BufferAttribute(bk2.bl, 1))
    bg.setAttribute('aRoad', new THREE.Float32BufferAttribute(bk2.road, 4))
    bg.setAttribute('aLane', new THREE.Float32BufferAttribute(bk2.lane, 4))
    bg.setIndex(bk2.idx)
    bg.computeVertexNormals()
    const mesh = new THREE.Mesh(bg, mat)
    mesh.name = `road:blend:${key}`
    mesh.receiveShadow = true
    g.add(mesh)
  }
  for (const [cls, bk] of Object.entries(byClass)) {
    const ag = new THREE.BufferGeometry()
    ag.setAttribute('position', new THREE.Float32BufferAttribute(bk.pos, 3))
    ag.setAttribute('uv', new THREE.Float32BufferAttribute(bk.uv, 2))
    ag.setAttribute('aRoad', new THREE.Float32BufferAttribute(bk.road, 4))
    ag.setAttribute('aLane', new THREE.Float32BufferAttribute(bk.lane, 4))
    ag.setIndex(bk.idx)
    ag.computeVertexNormals()
    const mat = sets[cls]?.material ?? fallbackMaterial(cls)
    const mesh = new THREE.Mesh(ag, mat)
    mesh.name = `road:${cls}`
    mesh.receiveShadow = true
    g.add(mesh)
  }
  // a chunk wholly inside a junction, or skipped, has asphalt and no paint
  if (!midx.length) return g
  const mg = new THREE.BufferGeometry()
  mg.setAttribute('position', new THREE.Float32BufferAttribute(marks, 3))
  mg.setAttribute('color', new THREE.Float32BufferAttribute(mcol, 3))
  mg.setIndex(midx)
  // the paint shader wants a normal: without one the attribute is absent and every normal reads
  // zero, and `mix(1.0, dot(NaN), 0.0)` is NaN, not 1.0 — GLSL's mix multiplies before it adds
  mg.computeVertexNormals()
  // Paint is LIT, and retroreflective. It used to be a MeshBasicMaterial, which ignores every
  // light in the scene by definition — so at midnight the lines glowed (Rich, 2026-09-27). See
  // retro.ts for why "lit" alone is not enough and what replaces the glow.
  const marksMat = paintMaterial(retro.uniforms, { vertexColors: true })
  retro.add(marksMat, 'paint')
  const marksMesh = new THREE.Mesh(mg, marksMat)
  marksMesh.name = 'road:markings' // probes read the paint off this geometry (probes/geometry.mjs)
  // the paint as laid, so a style can repaint it and the realistic style can put it back
  marksMesh.userData.paintAsLaid = Float32Array.from(mcol)
  g.add(marksMesh)
  return g
}

/** The whole ribbon in one turn. Load time and a fixture hole, where nothing is driving. */
export function roadMesh(st: Station[], lanesAt: (s: number) => number, classAt: (s: number) => string = () => 'asphalt_aged', sets: Record<string, SurfaceSet> = {}, lift = 0.02, twoWayAt: (s: number) => boolean = () => false, paintOff: ((x: number, z: number) => boolean) | null = null, kerbedAt: (s: number) => boolean = () => false, skipAt: ((s: number) => boolean) | null = null, wear?: RoadWearFrame, drape: Drape | null = null): THREE.Group {
  const gen = roadMeshGen(st, lanesAt, classAt, sets, lift, twoWayAt, paintOff, kerbedAt, skipAt, wear, drape)
  let step = gen.next()
  while (!step.done) step = gen.next()
  return step.value
}

/** The same ribbon, yielding every quad so a branch that comes online beside the car stays inside the frame budget. */
export async function roadMeshPaced(st: Station[], lanesAt: (s: number) => number, classAt: (s: number) => string, sets: Record<string, SurfaceSet>, lift: number, twoWayAt: (s: number) => boolean, paintOff: ((x: number, z: number) => boolean) | null, kerbedAt: (s: number) => boolean, skipAt: ((s: number) => boolean) | null, budget: Budget, wear?: RoadWearFrame, drape: Drape | null = null): Promise<THREE.Group> {
  const gen = roadMeshGen(st, lanesAt, classAt, sets, lift, twoWayAt, paintOff, kerbedAt, skipAt, wear, drape)
  let step = gen.next()
  while (!step.done) {
    await budget.tick()
    step = gen.next()
  }
  return step.value
}

/**
 * Repaint every marking in a road group: a vertex that was laid yellow (the centre line) takes
 * `centre`, one laid white takes `edge`. Yellow is told from white by the blue channel, which is
 * what separates the two paints in the colours `roadMesh` lays.
 */
export function repaintMarkings(road: THREE.Object3D, centre: THREE.Color, edge: THREE.Color) {
  road.traverse((o) => {
    const m = o as THREE.Mesh
    const laid = m.userData?.paintAsLaid as Float32Array | undefined
    if (!laid || !m.geometry) return
    const attr = m.geometry.getAttribute('color') as THREE.BufferAttribute
    const arr = attr.array as Float32Array
    for (let i = 0; i < laid.length; i += 3) {
      const yellow = laid[i + 2] < laid[i] * 0.5
      const cc = yellow ? centre : edge
      arr[i] = cc.r
      arr[i + 1] = cc.g
      arr[i + 2] = cc.b
    }
    attr.needsUpdate = true
  })
}

/**
 * Trees from the canopy height model, at a FIXED density, around a centre.
 *
 * It used to walk the whole site and coarsen its cell — 6 m, 8 m, 10 m … up to 40 — until the
 * whole site's tree count fitted one global budget. That makes density a function of SITE SIZE:
 * measured on 2026-09-26, arrowhead-farms (0.68 km²) planted one tree per 6.1 m of canopy and
 * crofton-crownsville (355 km²) one per 34.2 m — the same woods, 31× thinner, which is exactly
 * what Rich saw ("trees still seem sparser in the crownsville and Crofton worlds than the
 * arrowhead farms world where I live").
 *
 * So the cell is fixed (`cellM`) and the budget is spent AROUND THE EYE instead: candidates
 * inside `radius` of the plant centre, nearest first, up to `budget`. A site ten times larger
 * now looks the same from the driver's seat; what it loses is trees beyond the radius, where the
 * imagery and the horizon drape already carry the woods.
 *
 * The lattice is WORLD-ALIGNED and every jitter is a hash of the cell indices, so a replant puts
 * every tree back exactly where it was; only the set near the eye changes. `plant` may be called
 * again with a new centre (the meshes and the record array are allocated once, at `budget`, and
 * the array is MUTATED IN PLACE so NearTrees' reference stays live).
 *
 * `TREE_PATCH` keeps that slot: a cell that was already planted stays at the same index, and only
 * the cells that entered or left are written. `TREE_SPARE_M` plants a ring past the draw radius
 * into those same slots and marks it `spare` — uploaded, not drawn — and evicts a cell once it
 * falls outside that ring so the budget is not spent on woods the eye has left.
 *
 * A later `plant` does not walk the disk again. Cells that stayed keep their slots; cells that
 * left are freed; only the crescent that entered is measured, and `pump` does that a few
 * milliseconds at a time. Those trees are out in the spare ring, so arriving over a second is
 * invisible from the driver's seat. When the budget is already full the rim is the farthest
 * set, so a new rim cell waits for a slot instead of sorting the whole disk.
 */
export interface TreePatch {
  /** the record list was rebuilt from scratch; every slot needs a matrix */
  rebuilt: boolean
  /** slots whose tree is new */
  changed: number[]
  /** slots that were freed */
  removed: number[]
  /** where each freed slot's tree stood, world x and z in pairs — the indexes that keyed on its position drop it from there */
  removedAt: number[]
  /** slots that left the spare ring and should be drawn */
  shown: number[]
  /** slots that fell into the spare ring and should hide */
  hidden: number[]
}
/** `diagnose`: the cells within `r` of a point, by what the planter decided there */
export interface TreeDiagnosis {
  r: number
  cellM: number
  /** the canopy height a cell needs */
  minH: number
  cells: number
  /** cells whose canopy reaches minH now */
  canopy: number
  planted: number
  /** the rest, by reason: 'low', 'stale' (cached low, canopy now tall), 'road', 'building', 'fixture', 'adjust', 'thinned', 'outside', 'unplanted' (a tree the budget had no slot for) */
  why: Record<string, number>
  stale: number
  /** cells nothing has asked yet — the cursor has not reached them, or the cache trim dropped the answer */
  unmeasured: number
  unmeasuredCanopy: number
  /** canopy boxes still waiting to be rechecked, how many were queued, cells they regrew, trees footprints removed */
  redo: number
  rechecks: number
  staleFixed: number
  culled: number
  capped: boolean
  /** the crescent cursor is still walking */
  pending: boolean
}
export function treesFromCanopy(
  chm: Float32Array,
  size: [number, number],
  bbox: [number, number, number, number],
  res: number,
  groundAt: (x: number, y: number) => number,
  budget: number,
  minH = 3,
  /** true, or a reason ('road', 'building', …), when nothing may grow at site (x, y); the reason is what `diagnose` reports */
  exclude: (x: number, y: number) => boolean | string = () => false,
  speciesAt?: (x: number, y: number) => string | null,
  opts: {
    /** canopy height at site (x, y); the default reads the raster passed in. A tiled site should
     * pass its TileSet's sampler: the tiles are 2 m where this overview is 8 m. */
    canopyAt?: (x: number, y: number) => number
    /** metres between candidate trees */
    cellM?: number
    /** plant no further than this from the centre */
    radius?: number
    /** the same, asked each time, when something else draws the trees beyond: metres drawn, and kept ready past that */
    near?: () => { radius: number; spare: number } | null
    /** site (x, y) to plant around */
    centre?: [number, number]
    /**
     * Measure only this disc on the first plant, then let `pump` fill out to the draw radius.
     * 0 keeps the old path: the whole disc is measured before the function returns.
     */
    seedM?: number
    /** trees with a surveyed place (world/streettrees.ts): each takes over a cell, and nothing scattered stands near one */
    mapped?: {
      at: (i: number, j: number, cellM: number, canopy: (x: number, y: number) => number) => { x: number; y: number; h: number; kind: string } | null
      near: (x: number, y: number) => boolean
      /** a reason it cannot stand there after all: it is in the carriageway, or in a building */
      refuse: (x: number, y: number) => string | false
    }
  } = {},
): { crowns: THREE.InstancedMesh; trunks: THREE.InstancedMesh; count: number; records: TreeRecord[]; refresh: (skip: Set<number>) => void; plant: (cx: number, cy: number) => number; pump: (budgetMs: number) => boolean; patch: () => TreePatch; forget: () => void; invalidateRegion: (x0: number, z0: number, x1: number, z1: number) => void; invalidateAll: () => void; recheck: (x0: number, y0: number, x1: number, y1: number) => void; cull: (x0: number, y0: number, x1: number, y1: number, pred: (x: number, y: number) => boolean) => number; diagnose: (x: number, y: number, r: number) => TreeDiagnosis; decided: (x: number, y: number) => boolean; undecided: (x0: number, y0: number, x1: number, y1: number, from: number) => number; stats: () => { count: number; cellM: number; radius: number; centre: [number, number]; capped: boolean; spare: number; drawn: number; changed: number; evicted: number; pending: number; walked: number; movedMs: number; blocks: number; records: number; rechecks: number; staleFixed: number; culled: number; pump: { cells: number; measured: number; placed: number; measureMaxMs: number; nextMs: number; ms: number } } } {
  const [w, h] = size
  const [xmin, , , ymax] = bbox
  const radius = opts.radius && opts.radius > 0 ? opts.radius : Infinity
  const capacity = Math.max(1, Math.round(budget))
  const sample =
    opts.canopyAt ??
    ((x: number, y: number) => {
      const c = Math.min(w - 1, Math.max(0, Math.floor((x - xmin) / res)))
      const r = Math.min(h - 1, Math.max(0, Math.floor((ymax - y) / res)))
      return chm[r * w + c]
    })
  const crownGeo = new THREE.IcosahedronGeometry(1, 1)
  const trunkGeo = new THREE.CylinderGeometry(0.12, 0.22, 1, 5)
  trunkGeo.translate(0, 0.5, 0) // base at origin
  const crownMat = new THREE.MeshStandardMaterial({ roughness: 0.9, flatShading: true })
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4a3a2a, roughness: 1 })
  // trunk only: the crown is a canopy and reaches over the road, which is what a tree is for
  installRoadClip(trunkMat)
  const crowns = new THREE.InstancedMesh(crownGeo, crownMat, capacity)
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, capacity)
  const m = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const col = new THREE.Color()
  const hash = cellHash
  /** how far out this planter's trees are drawn, and the ring past it that it keeps ready: less of both where the far woods stand beyond (farworld.ts) */
  const ringM = () => opts.near?.()?.radius ?? T.TREE_PLANT_RADIUS_M
  const spareRing = () => Math.max(0, opts.near?.()?.spare ?? T.TREE_SPARE_M)
  // the tree list: measured position and height, kept so the near-field LOD can pick from it.
  // A hole (x = NaN) is a freed slot waiting to be reused, so a tree that stays keeps its index.
  type Rec = TreeRecord & { rad: number; hue: number; ci: number; cj: number; spare: boolean }
  const records: Rec[] = []
  const free: number[] = []
  /*
   * THE RECORDS, BY BLOCK. A replant used to walk every record to ask two distances of each —
   * out of the context ring? past the draw radius? — 2 ms over the Beltway's 60k, on every
   * replant, and a streamed world replants far more often than every TREE_REPLANT_M: every branch
   * cell that arrives asks for one (`adoptArriving`), 86 in forty seconds at 78 m/s on
   * crofton-triangle (2026-10-10). The two answers are the same for every tree in a block of
   * `BLOCK_M` metres, give or take the block's half-diagonal at the rim, so the records are
   * kept per world-aligned block and a replant decides per BLOCK: a block that stays where it
   * was is not visited, a block that left the ring is emptied, a block that crossed the draw
   * radius has its trees' spare flag flipped. The draw rim is therefore blocky by ±70 m at
   * 1,400 m out, where a tree is a pixel and the far cards carry the woods anyway; the context
   * rim keeps a tree until its whole block is outside, never sooner. The slot a tree holds, the
   * near set, the collision grid and the impostor slots are all exactly as before.
   */
  const BLOCK_M = 100
  const BLOCK_R = BLOCK_M * Math.SQRT1_2
  type Block = { slots: number[]; spare: boolean; cx: number; cy: number }
  const blocks = new Map<string, Block>()
  /** the block a cell belongs to, made on first use with its spare flag decided for `(cx, cy)` */
  const blockFor = (ci: number, cj: number, cellM: number, cx: number, cy: number, drawR: number): Block => {
    const bi = Math.floor(((ci + 0.5) * cellM) / BLOCK_M), bj = Math.floor(((cj + 0.5) * cellM) / BLOCK_M)
    const key = `${bi},${bj}`
    let b = blocks.get(key)
    if (!b) {
      const bx = (bi + 0.5) * BLOCK_M, by = (bj + 0.5) * BLOCK_M
      b = { slots: [], spare: Math.hypot(bx - cx, by - cy) > drawR, cx: bx, cy: by }
      blocks.set(key, b)
    }
    return b
  }
  /** a freed slot leaves its block; the last one out deletes the block */
  const unblock = (r: Rec, i: number, cellM: number) => {
    const bi = Math.floor(((r.ci + 0.5) * cellM) / BLOCK_M), bj = Math.floor(((r.cj + 0.5) * cellM) / BLOCK_M)
    const key = `${bi},${bj}`
    const b = blocks.get(key)
    if (!b) return
    const at = b.slots.indexOf(i)
    if (at >= 0) {
      b.slots[at] = b.slots[b.slots.length - 1]
      b.slots.pop()
    }
    if (!b.slots.length) blocks.delete(key)
  }
  /** the whole index from the records, each tree's spare flag taken from its block */
  const rebuildBlocks = (cellM: number, cx: number, cy: number, drawR: number) => {
    blocks.clear()
    for (let i = 0; i < records.length; i++) {
      const r = records[i]
      if (!Number.isFinite(r.x) || !Number.isFinite(r.ci)) continue
      const b = blockFor(r.ci, r.cj, cellM, cx, cy, drawR)
      b.slots.push(i)
      r.spare = b.spare
    }
  }
  /** what the last plantMoved visited: records walked, so a probe can hold it against the total */
  let lastWalked = 0
  /** every live record carries its cell (`ci`, `cj`): true after a patch plant, false after the old whole-disc one */
  let cellsKnown = false
  /** what the last plantMoved took, ms — the replant's own walk, apart from whatever shares its frame */
  let lastMovedMs = 0
  /** what a cell grew, and why when it grew nothing: 'tree', 'low' (canopy under TREE_MIN_H), 'thinned', 'outside', or the exclude reason */
  type Cached = { x: number; y: number; rec: Rec | null; why: string }
  const cellCache = new Map<string, Cached>()
  let cacheStamp = ''
  let centre: [number, number] = opts.centre ?? [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2]
  /** the cell and radius are read live at every plant, so F6 → trees → planting just replants */
  let capped = false
  let liveCount = 0
  let spareCount = 0
  let lastChanged = 0
  let lastEvicted = 0
  let patchNote: TreePatch = { rebuilt: true, changed: [], removed: [], removedAt: [], shown: [], hidden: [] }
  /** cells planted (or known empty) out to this centre. The next plant only queues the crescent past it. */
  let settled: [number, number] | null = null
  let settledR = 0
  const liveKeys = new Set<string>()
  /** one interval of a crescent row: its cell range and which way `nextCell` walks it (inward out) */
  type ScanSpan = { lo: number; hi: number; dir: number }
  /**
   * The crescent still to measure. A capped wood can leave a thick unplanted ring, so this is a
   * cursor, not a list: `pump` walks a few rows a frame instead of allocating every cell at once.
   *
   * It walks NEAREST-FIRST and DRAWN BEFORE SPARE (see `nextCell`). The rows are precomputed once
   * per plant, nearest the eye's row first, so a budget that runs out is spent on the ground the
   * driver can see rather than on the far, hidden `spare` ring.
   */
  let scan: {
    cx: number
    cy: number
    contextR: number
    context2: number
    cellM: number
    ox: number
    oy: number
    settled2: number
    /** drawR squared, from the plant. Pass 0 fills inside it, pass 1 the spare ring beyond. */
    drawR2: number
    /** 0 = the drawn disc, 1 = the hidden spare ring; spare cells never take a slot ahead of drawn */
    phase: number
    /** the crescent's rows in index space, nearest the eye's row first (ahead-of-travel breaks ties) */
    rows: number[]
    rowPos: number
    row: number
    y0: number
    spans: ScanSpan[]
    span: number
    i: number
  } | null = null
  /**
   * Slots freed OUTSIDE a plant — a road arrived (`invalidateRegion`), a footprint arrived
   * (`cull`) — reported with the next plant's patch, so the collision grid and the near set drop
   * them too instead of keeping a trunk nobody can see. `pendingRebuild`: everything went.
   */
  const pendingRemoved: number[] = []
  const pendingRemovedAt: number[] = []
  let pendingRebuild = false
  /**
   * CELLS TO ASK AGAIN. A cell measured while only a coarse canopy tile answered there is cached
   * as bare ('low'), and the cache is only dropped when the level under the EYE changes — so a
   * finer tile arriving beside the eye left a swath of 'low' cells under real woods until the car
   * drove onto it (Rich, 2026-10-10: "you drive one tile over and the trees are there"). A canopy
   * tile arriving queues its box here; `pump` walks it and re-measures each 'low' cell whose
   * canopy now reaches TREE_MIN_H.
   */
  const redo: { i0: number; i1: number; j0: number; j1: number; i: number; j: number }[] = []
  let rechecks = 0
  let staleFixed = 0
  let culled = 0
  /** a tree cell that did not fit in the budget; tried again before the cursor moves on */
  let hold: { i: number; j: number; x0: number; y0: number } | null = null
  /** what the last `pump` did: cells walked, cells measured, trees placed, the slowest measure, ms */
  const pumpStats = { cells: 0, measured: 0, placed: 0, measureMaxMs: 0, nextMs: 0, ms: 0 }
  const tally = () => {
    liveCount = 0
    spareCount = 0
    for (const r of records) if (Number.isFinite(r.x)) { liveCount++; if (r.spare) spareCount++ }
  }
  /** the tree a cell grows, or null. Cached while patching so the next ring does not resample the woods already seen. */
  /** the canopy height a cell must reach to grow a tree */
  const threshold = () => Math.max(0.2, T.TREE_MIN_H || minH)
  const measure = (i: number, j: number, cellM: number, x0: number, y0: number, useCache: boolean): Rec | null => {
    if (x0 < bbox[0] || x0 > bbox[2] || y0 < bbox[1] || y0 > bbox[3]) return null
    const key = `${i},${j}`
    if (useCache) {
      const hit = cellCache.get(key)
      if (hit) return hit.rec
    }
    const set = opts.mapped?.at(i, j, cellM, sample)
    const hgt = set ? 0 : sample(x0, y0)
    let rec: Rec | null = null
    let why = 'low'
    if (set) {
      why = opts.mapped!.refuse(set.x, set.y) || 'tree'
      if (why === 'tree') rec = { x: set.x, z: -set.y, y: groundAt(set.x, set.y), h: set.h, rad: Math.min(7, Math.max(1.2, set.h * 0.28)), hue: 0.27, kind: set.kind, ci: i, cj: j, spare: false }
    } else if (hgt >= threshold()) {
      if (thinned(i, j, T.TREE_DENSITY)) why = 'thinned'
      else {
        const x = treeX(i, j, x0, cellM), y = treeY(i, j, y0, cellM), H = treeH(i, j, hgt, T.TREE_HEIGHT_SCALE)
        const rad = Math.min(7, Math.max(1.2, H * 0.28 * (0.8 + hash(i, j, 4) * 0.4)))
        const ex = opts.mapped?.near(x, y) ? 'mapped' : exclude(x, y)
        if (ex) why = typeof ex === 'string' ? ex : 'excluded'
        else {
          why = 'tree'
          const sp = speciesAt?.(x, y) ?? undefined
          rec = { x, z: -y, y: groundAt(x, y), h: H, rad, hue: 0.27 + (hash(i, j, 5) - 0.5) * 0.05, species: sp as TreeRecord['species'], ci: i, cj: j, spare: false }
        }
      }
    }
    if (useCache) cellCache.set(key, { x: x0, y: y0, rec, why })
    return rec
  }
  const adopt = (cx: number, cy: number, cellM: number, contextR: number, drawR: number) => {
    liveKeys.clear()
    rebuildBlocks(cellM, cx, cy, drawR)
    tally()
    let max2 = 0
    for (const r of records) {
      if (!Number.isFinite(r.x) || !Number.isFinite(r.ci)) continue
      liveKeys.add(`${r.ci},${r.cj}`)
      if (!capped) continue
      const dx = (r.ci + 0.5) * cellM - cx, dy = (r.cj + 0.5) * cellM - cy
      const d2 = dx * dx + dy * dy
      if (d2 > max2) max2 = d2
    }
    scan = null
    hold = null
    settled = [cx, cy]
    // a capped plant kept the nearest trees only. Cells past the farthest one kept were not
    // planted, so the next move has to be allowed to queue them. An uncapped plant covered the disk.
    settledR = capped && max2 > 0 ? Math.sqrt(max2) : contextR
  }
  /**
   * The cache trim, a few thousand entries a call. It used to walk all 350k entries the moment the
   * scan finished — 13 ms on the frame the crescent completed (2026-10-08). A Map may be iterated
   * while entries are deleted from it, so the walk is resumed across pump calls and the eye's
   * position is read fresh each time.
   */
  let trimIter: Iterator<[string, Cached]> | null = null
  const trimCache = (cx: number, cy: number, contextR: number, cellM: number) => {
    if (!trimIter && cellCache.size <= 350000) return
    const lim = contextR + Math.max(50, T.TREE_REPLANT_M) + cellM
    const lim2 = lim * lim
    trimIter ??= cellCache.entries()
    for (let n = 0; n < 4000; n++) {
      const r = trimIter.next()
      if (r.done) { trimIter = null; return }
      const [k, v] = r.value
      const dx = v.x - cx, dy = v.y - cy
      if (dx * dx + dy * dy > lim2) cellCache.delete(k)
    }
  }
  /**
   * The eye moved. Trees already in a slot stay there. Cells that fell out of the ring are freed,
   * spare flags follow the draw radius, and only the crescent that was not planted yet is queued.
   * Measuring it happens in `pump`, a few milliseconds a frame.
   */
  const plantMoved = (cx: number, cy: number, cellM: number, drawR: number, contextR: number): number => {
    const removed: number[] = pendingRemoved.splice(0)
    const removedAt: number[] = pendingRemovedAt.splice(0)
    const rebuilt = pendingRebuild
    pendingRebuild = false
    const shown: number[] = []
    const hidden: number[] = []
    const ox = settled![0], oy = settled![1]
    const settled2 = settledR * settledR
    const context2 = contextR * contextR
    let walked = 0
    for (const [key, b] of blocks) {
      const d = Math.hypot(b.cx - cx, b.cy - cy)
      if (d - BLOCK_R > contextR) {
        // the whole block is outside the context ring: every tree in it leaves
        for (const i of b.slots) {
          const r = records[i]
          walked++
          if (!Number.isFinite(r.x)) continue
          if (r.spare) spareCount--
          liveCount--
          liveKeys.delete(`${r.ci},${r.cj}`)
          removedAt.push(r.x, r.z)
          r.x = NaN
          free.push(i)
          removed.push(i)
        }
        blocks.delete(key)
        continue
      }
      const spare = d > drawR
      if (spare === b.spare) continue
      // the block crossed the draw radius: its trees change between drawn and spare together
      b.spare = spare
      for (const i of b.slots) {
        const r = records[i]
        walked++
        if (!Number.isFinite(r.x) || r.spare === spare) continue
        spareCount += spare ? 1 : -1
        r.spare = spare
        if (spare) hidden.push(i)
        else shown.push(i)
      }
    }
    lastWalked = walked
    // restart the cursor at the new centre. Cells already planted are in liveKeys; ones measured
    // empty are in the cache. Either way the walk does not rebuild the list it has already passed.
    const j0 = Math.floor((cy - contextR) / cellM)
    const j1 = Math.ceil((cy + contextR) / cellM)
    const dj = cy - oy
    // NEAREST-FIRST, AND DRAWN BEFORE SPARE. The crescent is the new context disc minus the old
    // one, so every cell in it sits at or just beyond the old boundary; measuring outward from the
    // eye fills the ground the driver is about to reach before the ground behind. The old cursor
    // started at the context edge and walked in, so a budget that ran out was spent on the far,
    // mostly `spare` (hidden) ring while the near annulus was never reached until a replant freed
    // those slots (Rich, 2026-10-11: "drive up and the missing near trees get planted"). Rows are
    // ordered by distance from the eye's row and cells by distance from its column; the direction
    // of travel only breaks ties, so the woods ahead still fill first. Two passes keep `spare`
    // cells from taking a slot ahead of a drawn one.
    const rows: number[] = []
    for (let j = j0; j <= j1; j++) rows.push(j)
    rows.sort((a, b) => {
      const da = Math.abs((a + 0.5) * cellM - cy)
      const db = Math.abs((b + 0.5) * cellM - cy)
      if (da !== db) return da - db
      return (b - a) * dj || a - b // equally near: the row ahead of travel first
    })
    scan = {
      cx, cy, contextR, context2, cellM, ox, oy, settled2,
      drawR2: drawR * drawR, phase: 0,
      rows, rowPos: 0,
      row: 0, y0: 0, spans: [], span: 0, i: 0,
    }
    hold = null
    patchNote = { rebuilt, changed: [], removed, removedAt, shown, hidden }
    lastChanged = 0
    lastEvicted = removed.length
    return liveCount
  }
  /** the next unmeasured cell of the crescent, or null when the cursor is finished */
  const nextCell = (): { i: number; j: number; x0: number; y0: number } | null => {
    const s = scan
    if (!s) return null
    for (;;) {
      if (s.span < s.spans.length) {
        const sp = s.spans[s.span]
        if (s.i < sp.lo || s.i > sp.hi) {
          s.span++
          if (s.span < s.spans.length) {
            const nx = s.spans[s.span]
            s.i = nx.dir > 0 ? nx.lo : nx.hi
          }
          continue
        }
        const i = s.i
        s.i += sp.dir
        const x0 = (i + 0.5) * s.cellM
        const d2 = (x0 - s.cx) * (x0 - s.cx) + (s.y0 - s.cy) * (s.y0 - s.cy)
        // pass 0 is the drawn disc, pass 1 the hidden spare ring beyond it. Never yield a spare
        // cell while a drawn one is still queued, so a capped budget always lands on what is seen.
        if (s.phase === 0 ? d2 > s.drawR2 : d2 <= s.drawR2) continue
        return { i, j: s.row, x0, y0: s.y0 }
      }
      if (s.rowPos >= s.rows.length) {
        if (s.phase === 0) {
          s.phase = 1
          s.rowPos = 0
          s.span = 0
          s.spans = []
          continue
        }
        scan = null
        return null
      }
      const j = s.rows[s.rowPos++]
      const y0 = (j + 0.5) * s.cellM
      const dy = y0 - s.cy
      const dy2 = dy * dy
      s.row = j
      s.y0 = y0
      s.spans = []
      s.span = 0
      s.i = 0
      if (dy2 > s.context2) continue
      if (s.phase === 0 && dy2 > s.drawR2) continue // no drawn cells on this row
      const half = Math.sqrt(s.context2 - dy2)
      const iLo = Math.floor((s.cx - half) / s.cellM - 0.5) - 1
      const iHi = Math.ceil((s.cx + half) / s.cellM - 0.5) + 1
      const old2 = s.settled2 - (y0 - s.oy) * (y0 - s.oy)
      const raw: [number, number][] = []
      if (!(old2 > 0)) raw.push([iLo, iHi])
      else {
        const oh = Math.sqrt(old2)
        // shrink the skipped span by a cell so the boundary is decided by the distance test
        const oLo = Math.ceil((s.ox - oh) / s.cellM - 0.5) + 1
        const oHi = Math.floor((s.ox + oh) / s.cellM - 0.5) - 1
        const leftHi = Math.min(iHi, oLo - 1)
        const rightLo = Math.max(iLo, oHi + 1)
        if (iLo <= leftHi) raw.push([iLo, leftHi])
        if (rightLo <= iHi) raw.push([rightLo, iHi])
      }
      if (!raw.length) continue
      // nearest the eye's column first, each interval walked from its inner edge outward; the
      // direction of travel only breaks a tie, so the woods ahead still fill first
      const c = s.cx / s.cellM - 0.5
      const di = s.cx - s.ox
      const spans = raw.map(([lo, hi]): ScanSpan => (Math.abs(lo - c) <= Math.abs(hi - c) ? { lo, hi, dir: 1 } : { lo, hi, dir: -1 }))
      const near = (sp: ScanSpan) => Math.min(Math.abs(sp.lo - c), Math.abs(sp.hi - c))
      spans.sort((a, b) => {
        const da = near(a), db = near(b)
        if (da !== db) return da - db
        return ((b.dir > 0 ? b.lo : b.hi) - (a.dir > 0 ? a.lo : a.hi)) * di || a.lo - b.lo
      })
      s.spans = spans
      s.i = spans[0].dir > 0 ? spans[0].lo : spans[0].hi
    }
  }
  /**
   * Measure crescent cells until the time budget runs out, and never more than 480 trees:
   * the seat uploads a partial range only up to 600 slots, and a full-buffer upload every frame
   * while the ring fills would be its own hitch. A cell that does not fit stays on the cursor
   * until a slot is freed, rather than sorting every tree in the disk.
   */
  /**
   * The next queued cell whose cached 'low' answer the canopy now contradicts, with its cache
   * entry dropped so `measure` asks again. Walks at most `limit` cells; `undefined` means it
   * stopped there with more to walk, `null` that the queue is empty.
   */
  const nextRedo = (cellM: number, cx: number, cy: number, context2: number, limit: number): { i: number; j: number; x0: number; y0: number } | null | undefined => {
    const th = threshold()
    for (let n = 0; n < limit; n++) {
      const b = redo[0]
      if (!b) return null
      if (b.j > b.j1) { redo.shift(); continue }
      const i = b.i, j = b.j
      if (++b.i > b.i1) { b.i = b.i0; b.j++ }
      const key = `${i},${j}`
      if (liveKeys.has(key)) continue
      const hit = cellCache.get(key)
      if (!hit || hit.why !== 'low') continue
      const dx = hit.x - cx, dy = hit.y - cy
      if (dx * dx + dy * dy > context2) continue
      if (!(sample(hit.x, hit.y) >= th)) continue
      cellCache.delete(key)
      staleFixed++
      return { i, j, x0: (i + 0.5) * cellM, y0: (j + 0.5) * cellM }
    }
    return redo.length ? undefined : null
  }
  /** the draw radius and the ring trees are kept out to, from the live knobs */
  const rings = () => {
    const cellM = Math.max(1, T.TREE_CELL_M || opts.cellM || 6)
    const drawR = ringM() > 0 ? ringM() : Number.isFinite(radius) ? radius : Math.max(bbox[2] - bbox[0], bbox[3] - bbox[1])
    const contextR = drawR + (T.TREE_PATCH > 0.5 ? spareRing() : 0)
    return { cellM, drawR, contextR }
  }
  const pump = (budgetMs: number): boolean => {
    if ((!scan && !hold && !redo.length) || !settled) return false
    const drawR = ringM() > 0 ? ringM() : Number.isFinite(radius) ? radius : Math.max(bbox[2] - bbox[0], bbox[3] - bbox[1])
    const deadline = performance.now() + Math.max(0.25, budgetMs)
    // a call that only walked the recheck queue must not mark the disc settled: an
    // `invalidateRegion` may be waiting on the next plant to walk the whole disc again
    const walking = !!scan || !!hold
    const rg = rings()
    const cellM = scan ? scan.cellM : rg.cellM
    const scx = scan ? scan.cx : centre[0]
    const scy = scan ? scan.cy : centre[1]
    const context2 = scan ? scan.context2 : rg.contextR * rg.contextR
    const changed: number[] = []
    let n = 0
    let placed = 0
    let measured = 0
    let measureMax = 0
    let nextMs = 0
    const pumpT0 = performance.now()
    while ((hold || scan || redo.length) && placed < 480) {
      // every fourth cell, not every thirty-second: a cell asks the canopy, the road field, the
      // species raster and the ground, ~150 µs together, and thirty-two of them pushed a 0.75 ms
      // share to 6 ms (2026-10-08)
      if ((n & 3) === 0 && performance.now() >= deadline) break
      const c0 = performance.now()
      let c = hold
      if (!c && redo.length) {
        // the stale cells first: they are woods the driver can already see are missing
        const r = nextRedo(cellM, scx, scy, context2, 256)
        if (r === undefined) { n++; nextMs += performance.now() - c0; continue }
        c = r
      }
      c ??= nextCell()
      nextMs += performance.now() - c0
      hold = null
      n++
      if (!c) {
        if (redo.length) continue
        break
      }
      const key = `${c.i},${c.j}`
      if (liveKeys.has(key)) continue
      const dx = c.x0 - scx, dy = c.y0 - scy
      const d2 = dx * dx + dy * dy
      if (d2 > context2) continue
      const m0 = performance.now()
      const rec = measure(c.i, c.j, cellM, c.x0, c.y0, true)
      const mMs = performance.now() - m0
      measured++
      if (mMs > measureMax) measureMax = mMs
      if (!rec) continue
      if (free.length === 0 && records.length >= capacity) {
        // the rim waits for a slot freed by a tree that left the ring
        hold = c
        capped = true
        break
      }
      const b = blockFor(c.i, c.j, cellM, scx, scy, drawR)
      const spare = b.spare
      const copy = { ...rec, spare }
      let i = free.pop()
      if (i === undefined) {
        i = records.length
        records.push(copy)
      } else records[i] = copy
      b.slots.push(i)
      liveKeys.add(key)
      liveCount++
      if (spare) spareCount++
      changed.push(i)
      placed++
    }
    pumpStats.cells = n
    pumpStats.measured = measured
    pumpStats.placed = placed
    pumpStats.measureMaxMs = measureMax
    pumpStats.nextMs = nextMs
    pumpStats.ms = performance.now() - pumpT0
    if (walking && !scan && !hold && settled) {
      settled = [centre[0], centre[1]]
      const spareM = T.TREE_PATCH > 0.5 ? spareRing() : 0
      const contextR = drawR + spareM
      settledR = contextR
      capped = false
    }
    // the trim runs on every call while there is one in progress, and starts when the cache is big
    trimCache(centre[0], centre[1], (ringM() > 0 ? ringM() : drawR) + (T.TREE_PATCH > 0.5 ? spareRing() : 0), Math.max(1, T.TREE_CELL_M || opts.cellM || 6))
    if (!changed.length) return false
    patchNote = { rebuilt: false, changed, removed: [], removedAt: [], shown: [], hidden: [] }
    lastChanged = changed.length
    lastEvicted = 0
    return true
  }
  /** has the lattice cell at site (x, y) been decided: what grows there stands, or nothing does? For the lateness probe */
  const decided = (x: number, y: number): boolean => {
    const cellM = Math.max(1, T.TREE_CELL_M || opts.cellM || 6), i = Math.floor(x / cellM), j = Math.floor(y / cellM), key = `${i},${j}`
    if (liveKeys.has(key)) return true
    const hit = cellCache.get(key)
    return hit && hit.why !== 'low' ? !hit.rec : !(sample((i + 0.5) * cellM, (j + 0.5) * cellM) >= threshold())
  }
  /** the first cell of a box (site metres), from cell `from` on, that is not decided; -1 when all are */
  const undecided = (x0: number, y0: number, x1: number, y1: number, from: number): number => {
    const cellM = Math.max(1, T.TREE_CELL_M || opts.cellM || 6), n = Math.round((x1 - x0) / cellM), m = Math.round((y1 - y0) / cellM)
    for (let k = from; k < n * m; k++) if (!decided(x0 + ((k % n) + 0.5) * cellM, y0 + (Math.floor(k / n) + 0.5) * cellM)) return k
    return -1
  }
  const plant = (cx: number, cy: number): number => {
    centre = [cx, cy]
    const cellM = Math.max(1, T.TREE_CELL_M || opts.cellM || 6)
    const drawR = ringM() > 0 ? ringM() : Number.isFinite(radius) ? radius : Math.max(bbox[2] - bbox[0], bbox[3] - bbox[1])
    const patch = T.TREE_PATCH > 0.5
    const spareM = patch ? spareRing() : 0
    const contextR = drawR + spareM
    const stamp = `${cellM}|${T.TREE_MIN_H}|${T.TREE_DENSITY}|${T.TREE_HEIGHT_SCALE}|${T.TREE_ROAD_CLEAR_M}`
    if (stamp !== cacheStamp) {
      cellCache.clear()
    trimIter = null
      cacheStamp = stamp
      records.length = 0
      free.length = 0
      redo.length = 0
      blocks.clear()
      liveKeys.clear()
      scan = null
      hold = null
      settled = null
      settledR = 0
    }
    // `cellsKnown`, not a scan: `records.some(...)` here walked every record looking for one
    // without a cell on every replant that found none — the whole array, 0.5–1 ms over 42k,
    // after the block index had taken the walk itself to nothing (2026-10-10)
    if (patch && settled && records.length > 0 && cellsKnown) {
      const m0 = performance.now()
      const n = plantMoved(cx, cy, cellM, drawR, contextR)
      lastMovedMs = performance.now() - m0
      return n
    }
    // The first plant measures a seed disc. pump() already walks the crescent out to the draw
    // radius a few milliseconds at a time; doing the whole disc here is the startup hitch.
    // seedM 0, or a seed that covers the disc, is the old path.
    const seedM = opts.seedM && opts.seedM > 0 ? opts.seedM : 0
    const measureR = seedM > 0 && seedM < contextR ? seedM : contextR
    const i0 = Math.floor((cx - measureR) / cellM), i1 = Math.ceil((cx + measureR) / cellM)
    const j0 = Math.floor((cy - measureR) / cellM), j1 = Math.ceil((cy + measureR) / cellM)
    const draw2 = drawR * drawR
    const context2 = measureR * measureR
    const cand: { d2: number; rec: Rec; spare: boolean }[] = []
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const x0 = (i + 0.5) * cellM, y0 = (j + 0.5) * cellM
        const dx = x0 - cx, dy = y0 - cy
        const d2 = dx * dx + dy * dy
        if (d2 > context2) continue
        const rec = measure(i, j, cellM, x0, y0, patch)
        if (!rec) continue
        cand.push({ d2, rec, spare: d2 > draw2 })
      }
    }
    capped = cand.length > capacity
    if (capped) cand.sort((a, b) => a.d2 - b.d2)
    const take = Math.min(cand.length, capacity)
    if (!patch) {
      cellCache.clear()
    trimIter = null
      records.length = 0
      free.length = 0
      for (let k = 0; k < take; k++) records.push({ ...cand[k].rec, spare: false })
      patchNote = { rebuilt: true, changed: [], removed: [], removedAt: [], shown: [], hidden: [] }
      lastChanged = records.length
      lastEvicted = 0
      cellsKnown = false
      tally()
      adopt(cx, cy, cellM, contextR, Infinity)
      return liveCount
    }
    records.length = 0
    free.length = 0
    pendingRemoved.length = 0
    pendingRemovedAt.length = 0
    pendingRebuild = false
    for (let k = 0; k < take; k++) records.push({ ...cand[k].rec, spare: cand[k].spare })
    patchNote = { rebuilt: true, changed: [], removed: [], removedAt: [], shown: [], hidden: [] }
    lastChanged = records.length
    lastEvicted = 0
    cellsKnown = true
    tally()
    adopt(cx, cy, cellM, contextR, drawR)
    if (measureR < contextR) {
      settledR = measureR
      plantMoved(cx, cy, cellM, drawR, contextR)
    }
    return liveCount
  }
  const refresh = (skip: Set<number>) => {
    let k = 0
    for (let i = 0; i < records.length; i++) {
      if (skip.has(i)) continue
      const t = records[i]
      if (!Number.isFinite(t.x) || t.spare) continue
      // crown: a squashed icosahedron whose top is at the canopy height
      m.compose(new THREE.Vector3(t.x, t.y + t.h - t.rad * 0.95, t.z), q, new THREE.Vector3(t.rad, t.rad * 1.05, t.rad))
      crowns.setMatrixAt(k, m)
      const u = Math.min(1, t.h / 30)
      col.setHSL(t.hue, 0.42 - 0.12 * u, 0.34 - 0.14 * u)
      crowns.setColorAt(k, col)
      m.compose(new THREE.Vector3(t.x, t.y, t.z), q, new THREE.Vector3(1 + t.h / 20, Math.max(0.5, t.h - t.rad), 1 + t.h / 20))
      trunks.setMatrixAt(k, m)
      k++
    }
    crowns.count = k
    trunks.count = k
    crowns.instanceMatrix.needsUpdate = true
    trunks.instanceMatrix.needsUpdate = true
    if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true
  }
  plant(centre[0], centre[1])
  refresh(new Set())
  crowns.name = 'trees'
  trunks.name = 'trunks'
  /**
   * The canopy sample changed under cells already measured — a pyramid tile arrived after the first
   * pass recorded them as bare. Drop the empty answers and rescan the disk already planted, keeping
   * the trees that are standing. The next `plant` queues that disk instead of skipping it.
   */
  const forget = () => {
    cellCache.clear()
    trimIter = null
    settledR = 0
  }
  /**
   * The pavement under this ground changed — a lazy branch arrived, or a road-width knob moved.
   * Forget the cells and the standing trees the box touches, and let the next `plant` measure
   * them again.
   *
   * `pump` SKIPS any cell already in `liveKeys`, so a tree that was measured before the asphalt
   * existed is never re-asked and stays standing in the lane; the road mask then hides it and it
   * vanishes as the car reaches it (Rich, 2026-10-03). Freeing the slot and deleting the key puts
   * the cell back on the cursor, and `settledR = 0` makes the scan walk the whole disc instead of
   * the settled ring, so the re-measure is not skipped.
   */
  const invalidateRegion = (x0: number, z0: number, x1: number, z1: number) => {
    const cellM = Math.max(1, T.TREE_CELL_M || opts.cellM || 6)
    const m = Math.max(0, T.TREE_ROAD_CLEAR_M)
    const ax0 = Math.min(x0, x1) - m, ax1 = Math.max(x0, x1) + m
    const az0 = Math.min(z0, z1) - m, az1 = Math.max(z0, z1) + m
    // Cells are keyed on (i, j) in planter space, x east and y NORTH, so the box's z is -y. Visit
    // whichever is smaller: the box's cells by key, or the cache by its stored centres. This used
    // to split all ~350k cache keys on every arriving branch (11.8 % of the main thread on
    // dc-metro at Low, 2026-10-08), and it compared north against z, so it cleared the mirror
    // image of the box and left the cells under the new road cached.
    const i0 = Math.ceil(ax0 / cellM - 0.5), i1 = Math.floor(ax1 / cellM - 0.5)
    const j0 = Math.ceil(-az1 / cellM - 0.5), j1 = Math.floor(-az0 / cellM - 0.5)
    if (i1 >= i0 && j1 >= j0) {
      if ((i1 - i0 + 1) * (j1 - j0 + 1) <= cellCache.size) {
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) cellCache.delete(`${i},${j}`)
      } else {
        for (const [k, v] of cellCache) if (v.x >= ax0 && v.x <= ax1 && -v.y >= az0 && -v.y <= az1) cellCache.delete(k)
      }
    }
    for (let i = 0; i < records.length; i++) {
      const r = records[i]
      if (!Number.isFinite(r.x) || r.x < ax0 || r.x > ax1 || r.z < az0 || r.z > az1) continue
      cellCache.delete(`${r.ci},${r.cj}`)
      liveKeys.delete(`${r.ci},${r.cj}`)
      unblock(r, i, cellM)
      if (r.spare) spareCount--
      liveCount--
      pendingRemoved.push(i)
      pendingRemovedAt.push(r.x, r.z)
      r.x = NaN
      free.push(i)
    }
    settledR = 0
    scan = null
    hold = null
  }
  /** A width knob moved: re-measure every cell, not just one road's box. */
  const invalidateAll = () => {
    cellCache.clear()
    trimIter = null
    blocks.clear()
    redo.length = 0
    pendingRemoved.length = 0
    pendingRemovedAt.length = 0
    pendingRebuild = true
    for (let i = 0; i < records.length; i++) {
      const r = records[i]
      if (!Number.isFinite(r.x)) continue
      liveKeys.delete(`${r.ci},${r.cj}`)
      if (r.spare) spareCount--
      liveCount--
      r.x = NaN
      free.push(i)
    }
    settledR = 0
    scan = null
    hold = null
  }
  /** A canopy tile arrived over this box (site x, y north): ask its bare cells again, a few a frame. */
  const recheck = (x0: number, y0: number, x1: number, y1: number) => {
    const { cellM, contextR } = rings()
    const [cx, cy] = centre
    const ax0 = Math.max(Math.min(x0, x1), cx - contextR), ax1 = Math.min(Math.max(x0, x1), cx + contextR)
    const ay0 = Math.max(Math.min(y0, y1), cy - contextR), ay1 = Math.min(Math.max(y0, y1), cy + contextR)
    if (ax1 < ax0 || ay1 < ay0) return
    const i0 = Math.floor(ax0 / cellM), i1 = Math.floor(ax1 / cellM)
    const j0 = Math.floor(ay0 / cellM), j1 = Math.floor(ay1 / cellM)
    // a box already waiting that holds this one is enough
    for (const b of redo) if (b.i0 <= i0 && b.i1 >= i1 && b.j0 <= j0 && b.j1 >= j1 && b.j === b.j0 && b.i === b.i0) return
    redo.push({ i0, i1, j0, j1, i: i0, j: j0 })
    rechecks++
  }
  /**
   * Free the standing trees in this box (site x, y north) for which `pred` says no — a building
   * footprint that streamed in after the woods around it were planted. The cells are cached as
   * excluded so the cursor does not grow them again, and the slots go out with the next plant's
   * patch. Returns how many trees left.
   */
  const cull = (x0: number, y0: number, x1: number, y1: number, pred: (x: number, y: number) => boolean): number => {
    const cellM = Math.max(1, T.TREE_CELL_M || opts.cellM || 6)
    const bx0 = Math.floor(Math.min(x0, x1) / BLOCK_M) - 1, bx1 = Math.floor(Math.max(x0, x1) / BLOCK_M) + 1
    const by0 = Math.floor(Math.min(y0, y1) / BLOCK_M) - 1, by1 = Math.floor(Math.max(y0, y1) / BLOCK_M) + 1
    let n = 0
    for (let bj = by0; bj <= by1; bj++) for (let bi = bx0; bi <= bx1; bi++) {
      const b = blocks.get(`${bi},${bj}`)
      if (!b) continue
      for (const i of [...b.slots]) {
        const r = records[i]
        if (!Number.isFinite(r.x)) continue
        const y = -r.z
        if (r.x < x0 || r.x > x1 || y < y0 || y > y1 || !pred(r.x, y)) continue
        const key = `${r.ci},${r.cj}`
        cellCache.set(key, { x: (r.ci + 0.5) * cellM, y: (r.cj + 0.5) * cellM, rec: null, why: 'building' })
        liveKeys.delete(key)
        unblock(r, i, cellM)
        if (r.spare) spareCount--
        liveCount--
        pendingRemoved.push(i)
        pendingRemovedAt.push(r.x, r.z)
        r.x = NaN
        free.push(i)
        n++
      }
    }
    culled += n
    return n
  }
  /**
   * Why the ground within `r` of site (x, y north) has the trees it has, cell by cell — what the
   * perf panel prints. Read-only: it measures nothing new, it reads the cache and asks the canopy.
   */
  const diagnose = (x: number, y: number, r: number): TreeDiagnosis => {
    const cellM = Math.max(1, T.TREE_CELL_M || opts.cellM || 6)
    const th = threshold()
    const out: TreeDiagnosis = { r, cellM, minH: th, cells: 0, canopy: 0, planted: 0, why: {}, stale: 0, unmeasured: 0, unmeasuredCanopy: 0, redo: redo.length, rechecks, staleFixed, culled, capped, pending: !!scan || !!hold }
    const r2 = r * r
    for (let j = Math.floor((y - r) / cellM); j <= Math.floor((y + r) / cellM); j++) {
      for (let i = Math.floor((x - r) / cellM); i <= Math.floor((x + r) / cellM); i++) {
        const cx = (i + 0.5) * cellM, cy = (j + 0.5) * cellM
        if ((cx - x) ** 2 + (cy - y) ** 2 > r2) continue
        out.cells++
        const h = sample(cx, cy)
        const tall = h >= th
        if (tall) out.canopy++
        const key = `${i},${j}`
        if (liveKeys.has(key)) { out.planted++; continue }
        const hit = cellCache.get(key)
        if (!hit) {
          out.unmeasured++
          if (tall) out.unmeasuredCanopy++
          continue
        }
        // a cached 'low' under canopy that now reaches the threshold: measured before its tile arrived
        const why = hit.why === 'low' && tall ? 'stale' : hit.why === 'tree' ? 'unplanted' : hit.why
        if (why === 'stale') out.stale++
        out.why[why] = (out.why[why] ?? 0) + 1
      }
    }
    return out
  }
  return { crowns, trunks, count: liveCount, records, refresh, plant, pump, patch: () => patchNote, forget, invalidateRegion, invalidateAll, recheck, cull, diagnose, decided, undecided, stats: () => ({ count: liveCount, cellM: Math.max(1, T.TREE_CELL_M || opts.cellM || 6), radius: ringM(), centre, capped, spare: spareCount, drawn: liveCount - spareCount, changed: lastChanged, evicted: lastEvicted, pending: (scan ? scan.rows.length - scan.rowPos + (scan.phase === 0 ? scan.rows.length : 0) : 0) + (hold ? 1 : 0), walked: lastWalked, movedMs: +lastMovedMs.toFixed(2), blocks: blocks.size, records: records.length, rechecks, staleFixed, culled, pump: { ...pumpStats } }) }
}

/**
 * An overpass stand-in: a deck slab over our road on piers down to the measured ground.
 *
 * The parts a driver reads from below are the three thicknesses: the deck, the SOFFIT recessed
 * under it (so the edge overhangs and throws a line), and the girders under that. Above, the deck
 * carries concrete BARRIERS along the bridge road's own edges, and — where OSM records no support
 * and the carriageway below is wide enough to be divided — a COLUMN IN THE MEDIAN between the two
 * directions. Rich, 2026-10-06.
 */
export function overpassMesh(mid: Station, deckZ: number, deckLen: number, roadWidth: number, groundAt: (x: number, y: number) => number, colour = 0xb9b9b4, onRoad?: (x: number, z: number) => boolean): THREE.Group {
  const g = new THREE.Group()
  const side = mid.dir.clone().cross(UP)
  const span = roadWidth + 12 // deck reaches past both shoulders to where the piers stand
  const concrete = upkeep(new THREE.MeshStandardMaterial({ color: colour, roughness: 0.9 }), 'stone')
  // A little lift so the underside is readable in its own shadow: a concrete soffit lit only by the
  // sky's ground colour came out as a black lid (Rich, 2026-10-06).
  const soffitMat = new THREE.MeshStandardMaterial({ color: 0x9a978f, roughness: 0.95, emissive: 0x4a4844 })
  const depth = Math.max(2, deckLen)
  const deck = new THREE.Mesh(new THREE.BoxGeometry(span, 1.4, depth), concrete)
  deck.position.set(mid.pos.x, deckZ + 0.7, mid.pos.z)
  deck.rotation.y = Math.atan2(mid.dir.x, mid.dir.z)
  g.add(deck)
  /*
   * THE UNDERSIDE. The deck box already has a bottom, but a flat 17 m slab is a lid, not a bridge:
   * from the road below you read the structure by its SOFFIT — the recessed slab and the girders
   * running the span. One inset slab (so the edges overhang and cast a line) plus three girders is
   * enough at 40 m without pretending to be a box-girder section. Rich, 2026-10-06.
   */
  const soffit = new THREE.Mesh(new THREE.BoxGeometry(span - 1.6, 0.7, depth - 1.0), soffitMat)
  soffit.position.set(mid.pos.x, deckZ - 0.35, mid.pos.z)
  soffit.rotation.y = deck.rotation.y
  g.add(soffit)
  for (const gz of [-depth / 3, 0, depth / 3]) {
    const girder = new THREE.Mesh(new THREE.BoxGeometry(span - 2.0, 0.8, 0.6), soffitMat)
    girder.position.copy(soffit.position).add(new THREE.Vector3(0, -0.55, 0))
    girder.position.add(mid.dir.clone().multiplyScalar(gz))
    girder.rotation.y = deck.rotation.y
    g.add(girder)
  }
  // CONCRETE BARRIERS: one along each edge of the bridge road, sitting on the deck. The bridge
  // carries its own road across ours, so its parapets run the span and stand at the deck's
  // near/far edges (along `mid.dir`), not across the span.
  const barrier = new THREE.Mesh(new THREE.BoxGeometry(span, 1.15, 0.45), concrete)
  let supported = false
  for (const sgn of [-1, 1]) {
    const p = barrier.clone()
    p.position.copy(deck.position).add(mid.dir.clone().multiplyScalar((sgn * depth) / 2)).add(new THREE.Vector3(0, 1.28, 0))
    p.rotation.y = deck.rotation.y
    g.add(p)
    /*
     * A PIER DOES NOT STAND IN A ROADWAY. The pier sits at the edge of the span, which is where the
     * abutment is — but a crossing structure can land its base on a carriageway below (a ramp under
     * another ramp, a girder over a slip road), and a 1.6 m concrete post in a live lane reads as a
     * wall the car cannot see the reason for. If the call site can say what is a road, a pier whose
     * foot is on one is simply not built; the deck's own span carries it. Rich, 2026-10-06.
     */
    const px = mid.pos.x + side.x * sgn * (span / 2 - 1.2)
    const pz = mid.pos.z + side.z * sgn * (span / 2 - 1.2)
    if (onRoad?.(px, pz)) continue
    const gz = groundAt(px, -pz)
    const hgt = Math.max(1, deckZ - gz)
    const pier = new THREE.Mesh(new THREE.BoxGeometry(1.6, hgt, depth * 0.8), concrete)
    pier.position.set(px, gz + hgt / 2, pz)
    pier.rotation.y = deck.rotation.y
    g.add(pier)
    supported = true
  }
  /*
   * A SUPPORT IN THE MEDIAN. Where the structure has no OSM abutment it can use (both edge piers
   * landed on a live carriageway and were dropped), or the carriageway below is wide enough to be a
   * divided highway, the deck needs a column. It goes on the CENTRELINE — the middle of the two
   * lanes of traffic below — which is the one place a post is not in a driving lane. Generated only
   * where OSM left the structure unsupported, per Rich, 2026-10-06.
   */
  if (!supported || roadWidth >= 14) {
    const gz = groundAt(mid.pos.x, -mid.pos.z)
    const hgt = Math.max(1, deckZ - gz)
    const column = new THREE.Mesh(new THREE.BoxGeometry(2.0, hgt, Math.max(1.6, depth * 0.4)), concrete)
    column.position.set(mid.pos.x, gz + hgt / 2, mid.pos.z)
    column.rotation.y = deck.rotation.y
    g.add(column)
  }
  return g
}

/** Flat colours per surface class, for when the texture set has not been generated. */
export function fallbackMaterial(cls: string): THREE.Material {
  const colour: Record<string, number> = { asphalt_new: 0x26262a, asphalt_aged: 0x4a4a4c, asphalt_patched: 0x3a3a3d, concrete: 0x9a9890, chipseal: 0x6b665c, unknown: 0x444446 }
  const mat = new THREE.MeshStandardMaterial({ color: colour[cls] ?? colour.unknown, roughness: 0.95, metalness: 0, side: THREE.DoubleSide })
  return mat
}

interface SurfaceEntry { name: string; albedo: string; normal: string; roughness: string; macro?: string; macro_metres?: number; metres_per_tile: number; variants?: { albedo: string; normal: string; roughness: string }[] }

/**
 * The same catalog, from the ASSET SERVICE: every material it holds, with the variants and the
 * macro map found by listing its files. This is where a deployed copy gets its textures — the
 * shipped pack under /surfaces/ is generated, gitignored and not in the image (Rich,
 * 2026-09-30: "the deployed version ships with no textures") — and the library is what a world
 * chooses its own textures from (surfacesdoc.ts), so it has to be loadable as sets anyway.
 */
async function serviceSurfaceCatalog(): Promise<{ sets: SurfaceEntry[] }> {
  const sets: SurfaceEntry[] = []
  const r = await fetch('/assetsvc/materials', { cache: 'no-cache' })
  if (!r.ok) return { sets }
  const list = ((await r.json()) as { materials?: { id: string; category?: string; metres_per_tile?: number; albedo?: string; normal?: string; roughness?: string }[] }).materials ?? []
  await Promise.all(list.map(async (m) => {
    let files: string[] = []
    try {
      const f = await fetch(`/assetsvc/materials/${encodeURIComponent(m.id)}/files`, { cache: 'no-cache' })
      if (f.ok) files = ((await f.json()) as { files?: string[] }).files ?? []
    } catch { /* no listing: the three named maps only */ }
    const at = (n: string) => `assetsvc/materials/${encodeURIComponent(m.id)}/file/${n}`
    const base = (p: string | undefined, dflt: string) => (p ? p.split('/').pop()! : dflt)
    const albedo = base(m.albedo, 'albedo.jpg'), normal = base(m.normal, 'normal.png'), rough = base(m.roughness, 'roughness.jpg')
    if (files.length && !files.includes(albedo)) return
    const variants = [{ albedo: at(albedo), normal: at(normal), roughness: at(rough) }]
    for (let i = 1; i < 8; i++) {
      const a = albedo.replace(/(\.[a-z0-9]+)$/i, `_${i}$1`), nn = normal.replace(/(\.[a-z0-9]+)$/i, `_${i}$1`), rr = rough.replace(/(\.[a-z0-9]+)$/i, `_${i}$1`)
      if (!files.includes(a)) break
      variants.push({ albedo: at(a), normal: at(files.includes(nn) ? nn : normal), roughness: at(files.includes(rr) ? rr : rough) })
    }
    const macro = files.find((f) => /^macro\./i.test(f))
    sets.push({ name: m.id, albedo: at(albedo), normal: at(normal), roughness: at(rough), macro: macro ? at(macro) : undefined, macro_metres: 8, metres_per_tile: m.metres_per_tile ?? 1, variants: variants.length > 1 ? variants : undefined })
  }))
  return { sets }
}

/** Load pipelines/surfaces output: a library of variants per class, hex-tiled at real scale. */
export async function loadSurfaceSets(base = '/surfaces/'): Promise<Record<string, SurfaceSet>> {
  const out: Record<string, SurfaceSet> = {}
  // the road classes are described, not photographed (visuals/pavement.ts); a world that names a
  // library material for a class still gets it, because the library's sets are loaded below by id
  const described = T.ROAD_DESCRIBED >= 0.5 ? Object.keys(PAVE_CLASSES) : []
  for (const name of described) out[name] = { name, metresPerTile: 1, material: pavementMaterial(name), pave: name }
  let cat: { sets: SurfaceEntry[] } = { sets: [] }
  try {
    const r = await fetch(`${base}surfaces.json`, { cache: 'no-cache' })
    if (r.ok) cat = await r.json()
  } catch {
    /* no shipped pack */
  }
  // the shipped pack first (it is the same maps, without a round trip per material); the
  // library for whatever it does not have — in a deployed copy, everything
  try {
    const svc = await serviceSurfaceCatalog()
    const have = new Set(cat.sets.map((s) => s.name))
    cat = { sets: [...cat.sets, ...svc.sets.filter((s) => !have.has(s.name))] }
  } catch {
    /* no service */
  }
  if (!cat.sets.length) return out
  const loader = new THREE.TextureLoader()
  const tex = (path: string, srgb: boolean) => {
    const t = loader.load(`/${path}`)
    t.wrapS = t.wrapT = THREE.RepeatWrapping
    t.anisotropy = 8
    if (srgb) t.colorSpace = THREE.SRGBColorSpace
    return t
  }
  const { arrayTexture } = await import('../visuals/hextile')
  const normalChunk = THREE.ShaderChunk.normal_fragment_maps.replace('vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;', 'vec3 mapN = hexN;')
  for (const s of cat.sets) {
    if (out[s.name]) continue
    // variant 0 stays on the material so three enables USE_MAP / USE_NORMALMAP and the uv varyings
    const mat = new THREE.MeshStandardMaterial({ map: tex(s.albedo, true), normalMap: tex(s.normal, false), normalScale: new THREE.Vector2(1.25, 1.25), roughnessMap: tex(s.roughness, false), roughness: 1, metalness: 0, side: THREE.DoubleSide })
    const variants = s.variants && s.variants.length > 1 ? s.variants : null
    let hex: SurfaceSet['hex'] | null = null
    if (variants) {
      const [albedo, normal] = await Promise.all([arrayTexture(variants.map((v) => `/${v.albedo}`), true), arrayTexture(variants.map((v) => `/${v.normal}`), false)])
      const macro = s.macro ? tex(s.macro, true) : null
      if (macro) macro.wrapS = macro.wrapT = THREE.MirroredRepeatWrapping
      const ratio = (s.macro_metres ?? 8) / s.metres_per_tile
      hex = { albedo, normal, layers: variants.length, macro, macroMetres: s.macro_metres ?? 8 }
      mat.onBeforeCompile = (shader) => {
        shader.uniforms.hexAlbedo = { value: albedo }
        shader.uniforms.hexNormal = { value: normal }
        shader.uniforms.hexLayers = { value: variants.length }
        shader.uniforms.hexCell = { value: 1.6 }
        shader.uniforms.macroMap = { value: macro }
        shader.uniforms.macroRatio = { value: ratio }
        shader.uniforms.useMacro = { value: macro ? 1 : 0 }
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <map_pars_fragment>', '#include <map_pars_fragment>\n' + HEX_GLSL + '\nuniform sampler2D macroMap;\nuniform float macroRatio;\nuniform int useMacro;\nvec3 hexN = vec3(0.0, 0.0, 1.0);')
          .replace(
            '#include <map_fragment>',
            `
            #ifdef USE_MAP
              vec4 hexC = hexSample(vMapUv, hexN);
              if (useMacro == 1) {
                // the 8 m macro map (wheel tracks, patches, colour drift) modulates around mid grey
                vec3 mod3 = texture2D(macroMap, vMapUv / macroRatio).rgb * 2.0;
                hexC.rgb *= mix(vec3(1.0), mod3, 0.85);
              }
              diffuseColor *= hexC;
            #endif
            `,
          )
          .replace('#include <normal_fragment_maps>', normalChunk)
      }
      mat.customProgramCacheKey = () => `road-hex-${s.name}`
    }
    chainCompile(mat, (shader) => {
      injectRelief(shader)
      injectWetStreak(shader)
      injectPuddles(shader)
    }, 'relief-shade-wet-vert-puddles')
    out[s.name] = { name: s.name, metresPerTile: s.metres_per_tile, material: mat, hex: hex ?? undefined }
  }
  return out
}

/**
 * The verge: a ribbon of ground from the pavement edge out to `width` metres, following the road,
 * sitting a hair above the terrain so it carries a grass texture instead of the air photo's murk.
 * Two bands: the mown strip (0–8 m) and the rough beyond, each its own material. Blades stand on
 * top of this; from a car seat this ribbon is most of what "grass" is.
 */
export function vergeMesh(st: Station[], lanesAt: (s: number) => number, groundAt: (x: number, y: number) => number, mownMat: THREE.Material, roughMat: THREE.Material, otherEdge: (x: number, z: number) => number = () => Infinity, mownW = 8, roughW = 14, lift = 0.05): THREE.Group {
  const g = new THREE.Group()
  const bands: [number, number, THREE.Material][] = [[0, mownW, mownMat], [mownW, mownW + roughW, roughMat]]
  for (const [w0, w1, mat] of bands) {
    for (const sgn of [-1, 1]) {
      const pos: number[] = []
      const uv: number[] = []
      const idx: number[] = []
      for (let i = 0; i < st.length; i++) {
        const a = st[i]
        const half = pavedWidth(lanesAt(a.s)) / 2
        const side = a.dir.clone().cross(UP).multiplyScalar(sgn)
        // the ribbon stops 0.5 m short of any OTHER carriageway's pavement (the median side)
        let limit = half + w1
        for (let off = half; off <= half + w1; off += 1) {
          if (otherEdge(a.pos.x + side.x * off, a.pos.z + side.z * off) < 0.5) { limit = Math.max(half + w0 - 0.05, off - 1); break }
        }
        for (const off0 of [half + w0 - 0.05, half + w1]) {
          const off = Math.min(off0, limit)
          const x = a.pos.x + side.x * off, z = a.pos.z + side.z * off
          const y = groundAt(x, -z) + lift
          pos.push(x, y, z)
          uv.push(off / 2, a.s / 2)
        }
        if (i > 0) {
          const k = (i - 1) * 2
          if (sgn > 0) idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2)
          else idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3)
        }
      }
      const geo = new THREE.BufferGeometry()
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
      geo.setIndex(idx)
      geo.computeVertexNormals()
      const mesh = new THREE.Mesh(geo, mat)
      mesh.name = `verge:${w0 === 0 ? 'mown' : 'rough'}`
      g.add(mesh)
    }
  }
  return g
}
