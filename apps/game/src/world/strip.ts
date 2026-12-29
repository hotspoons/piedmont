// The road band as its own fine terrain: a strip swept along the spine, wide enough to take
// in every carriageway and the median plus 40 m of verge each side, sampled 1 m across by 2 m
// along. Under any pavement it sits at that carriageway's road height; from the pavement edge it
// blends back to the DEM over 7 m. So there is no coarse triangle to interpolate across the road,
// cut faces beside the shoulder are resolved at 1 m, and the grass ground is one material:
// imagery everywhere, mown turf inside the mow line, rough grass beyond, blended by the same
// edge distance the blades use. The coarse terrain is sunk beneath it.
import * as THREE from 'three'
import type { Budget } from './budget'
import { ACCUM_PARS, accumUniforms } from '../visuals/weather'
import { injectWetStreak } from '../visuals/shading'
import { installRoadClip } from '../visuals/roadcover'
import { FLOOR_PARS, floorUniforms, GROUND_PASS } from '../flora/undergrowth'
import * as T from '../tuning'
import { dropTriangles, sheetNormals } from './sheettiles'
import { MOUTH_CUT_PARS, mouthUniform } from './tunnels'

/** how far a city street's paving stands over its asphalt (m): the kerb */
export const CITY_LIP_M = 0.15
/** and how soon behind the kerb it does (m): paving is level with its kerb, and a median two metres wide has no room to climb */
export const CITY_LIP_RUN = 0.3

/** how far over the drawn land a strip's lifted rim ends (m), and the most it is lifted: more is a wall */
const RIM_OVER = 0.05, RIM_RISE_MAX = 5
/** how far from the asphalt the ground drops to a channel that comes up to the road (m) */
const SKIRT_OUT = 0.5
/** `aPaved` at the foot of that drop: far over 1, so that all of its face is over it */
const WALL = 40

export interface Edge {
  /** whose edge it is: 0 up a road, below 0 a drive or a lot */
  who?: number
  d: number // signed distance to the nearest pavement edge (negative on the pavement)
  y: number // road surface height at that station
  /** the nearest carriageway (a driveway is not one), -1 when there is none */
  near?: number
}

export async function buildStrip(
  spineAt: (s: number) => { pos: THREE.Vector3; dir: THREE.Vector3 },
  length: number,
  left: number,
  right: number,
  edgeAt: (x: number, z: number) => Edge,
  demAt: (x: number, y: number) => number,
  imagery: THREE.Texture | null,
  bbox: [number, number, number, number],
  along = 2,
  across = 1,
  offsetAt: ((x: number, y: number) => number) | null = null,
  /** network branches: stations where another road's strip already covers the ground are left out (no triangles, heightAt → null) */
  skipAt: ((s: number) => boolean) | null = null,
  /**
   * How far past the PAVEMENT EDGE the strip may reach at this station, in metres (Infinity for
   * no limit). On a bridge the verge has to stop at the parapet: out there the strip is still at
   * DECK height while the DEM is the valley floor 5–12 m below, and the blend to the DEM cannot
   * reach that far, so the verge hangs over the valley as a shelf with grass and trees standing
   * on it. Measured from the pavement edge rather than from the spine because a divided highway
   * carries its carriageways on two separate decks: a spine-relative half-width would keep the
   * median, which is open air, and cut the sibling's deck away. Vertices past the limit emit no
   * triangles and heightAt returns null for them.
   */
  edgeLimitAt: ((s: number) => number) | null = null,
  /** when set, the station fill yields once the slice is spent so a chunk cannot own the frame */
  budget?: Budget,
  /**
   * THE BAKED GROUND (world x, z → height). On a graded bake the pyramid raster already holds
   * what the blend below computes — the bake ran the same formula into every fine tile — so a
   * vertex reads it instead. Except on a DECK: there the raster is the earth (the physics ground
   * under an overpass is the road below), while this strip is the deck's own verge, held at deck
   * height to the parapet; those vertices keep the formula. Null on an older bake, and null FROM
   * the function where the raster cannot answer — a cell that spans a step between two roads.
   */
  rasterAt: ((x: number, z: number) => number | null) | null = null,
  /**
   * A CITY STREET (W1, streetsection.ts): the ground past the kerb at world x, z — 1 paved
   * (concrete flags, no blades, a kerb-height lip), 0 a lawn (inside a green landuse polygon).
   * Null on a suburban or rural road: turf as ever.
   */
  pavedAt: ((x: number, z: number) => number) | null = null,
  /**
   * WHOSE GROUND IS THIS? Where two roads run close, each strip draws the cells nearest its own
   * road and no others. The rule used to be per station, "leave out what another road's strip
   * covers", asked of BOTH roads: between the halves of a divided road, and all round every
   * junction, each left the ground to the other and there was no fine ground at all — a 2.4 m
   * terrain triangle stood there instead, cutting the kerb into a saw. A cell is drawn when any
   * corner is ours, so two neighbours overlap by one cell of the same surface and leave no gap.
   */
  mineAt: ((x: number, z: number, e: Edge) => boolean) | null = null,
  /** the bench beside the pavement and where the earth takes over (roadsurface.gradeRules) */
  verge: { lo: number; hi: number } = { lo: 0.6, hi: 7 },
  /**
   * THE LAND AS IT IS DRAWN, at the strip's rim. The terrain is a 12 m lattice and on the lip of a
   * cutting its chords stand metres over the measured ground this strip lies on; it is cut away over the
   * strip, and a ledge was left at the rim with the sky under it, down both sides of a road through a
   * wood. The rim is lifted to the land there, so the two cross instead of parting.
   */
  rimAt: ((x: number, z: number) => number | null) | null = null,
  /**
   * HOW LOW IS THE GROUND WHERE A STREAM'S CHANNEL IS CUT INTO IT? Null where none is. That ground is the
   * stream's to draw: its own mesh follows the bank, and a cell of this one, three metres wide, hung from
   * the road's edge to the bed as a sheet. Only the drop at the road's edge is ours, and it is steep.
   */
  carvedAt: ((x: number, z: number) => number | null) | null = null,
): Promise<{
  mesh: THREE.Mesh
  heightAt: (x: number, z: number) => number | null
  /** where a coarse-terrain vertex goes under the strip's rim; null outside the strip */
  sinkAt: (x: number, z: number) => number | null
  /** metres inside the strip, ≤ 0 outside: how sinkUnderStrip knows which triangles to drop */
  coverAt: (x: number, z: number) => number
  /** the strip's own extent in world metres, [minX, minZ, maxX, maxZ] — sinkUnderStrip's fast path */
  bounds: [number, number, number, number]
  setImageryDesat: (v: number) => void
  weatherUniforms: Record<string, THREE.IUniform>
  setTint: (ground: THREE.Color) => void
}> {
  // The stations share the length out evenly, so the last one IS the end. At a fixed step the sheet
  // stopped up to a step short, and every seam between two chunks of a road was a slot of missing
  // ground across the verge, up to three metres wide.
  const nS = Math.max(2, Math.ceil(length / along - 1e-6) + 1)
  along = length / (nS - 1)
  const skipped = new Uint8Array(nS)
  const offs: number[] = []
  for (let o = -left; o <= right + 1e-6; o += across) offs.push(o)
  const nL = offs.length
  // the lift ramps from zero at the pavement edge to full over this run, so the strip itself never
  // pokes up through the asphalt (its own triangles are not edge-aligned); the fringe below owns the
  // crisp face and the raised top over this same run
  const liftRamp = pavedAt ? CITY_LIP_RUN : Math.max(0.6, across + 0.2)
  // THE LIP SCALES WITH THE GRASS. grassLipM() is GRASS_LIFT_M at the reference grass height, scaled
  // by the grass-height dials; the blade roots in scene.ts's gradedHeight use the same value, so the
  // mesh top and the blades stay together at any height. Read once, the strip is thousands of verts.
  // on a city street the lip is the KERB (150 mm), not a grass lip that tracks the blade height
  const lipM = pavedAt ? CITY_LIP_M : T.grassLipM()
  const pos = new Float32Array(nS * nL * 3)
  const uv = new Float32Array(nS * nL * 2)
  const edge = new Float32Array(nS * nL)
  /** the same for the look of the ground: a road has bare dirt along it, a house's drive has lawn */
  const roadside = new Float32Array(nS * nL)
  const paved = new Float32Array(nS * nL)
  /** the un-lifted ground before it dips under the asphalt */
  const flat = new Float32Array(nS * nL)
  /** the un-lifted ground height: the pavement edge face (below) starts from this */
  const baseY = new Float32Array(nS * nL)
  const up = new THREE.Vector3(0, 1, 0)
  const [bx0, by0, bx1, by1] = bbox
  let k = 0
  // a lookup grid for heightAt(): station index by along-track, lateral by offset
  const heights = new Float32Array(nS * nL)
  /** vertices outside this station's width limit: no triangles touch them, heightAt ignores them */
  const dead = new Uint8Array(nS * nL)
  /** 1 where a stream's channel is; 2 where that is next to the road, and the vertex was drawn in to its edge */
  const carved = new Uint8Array(nS * nL)
  /** 1 where the ground is this strip's to draw (see mineAt) */
  const mine = new Uint8Array(nS * nL).fill(1)
  const origins: THREE.Vector3[] = []
  const sides: THREE.Vector3[] = []
  for (let i = 0; i < nS; i++) {
    const sHere = Math.min(length, i * along)
    const st = spineAt(sHere)
    const side = st.dir.clone().setY(0).normalize().cross(up) // right of travel
    origins.push(st.pos)
    sides.push(side)
    if (skipAt && skipAt(sHere)) skipped[i] = 1
    const edgeLimit = edgeLimitAt ? edgeLimitAt(sHere) : Infinity
    for (let j = 0; j < nL; j++) {
      const o = offs[j]
      const x = st.pos.x + side.x * o, z = st.pos.z + side.z * o
      const e = edgeAt(x, z)
      const dem = demAt(x, -z)
      // road height under and just beside the pavement, DEM beyond; the road wins where it is
      // higher than the DEM under it (a fill) AND where it is lower (a cut)
      const t = THREE.MathUtils.smoothstep(e.d, verge.lo, verge.hi)
      // the editor's ground_offset_m raises or lowers the verge, never the pavement, fading in
      // over the same 0.6–7 m band the DEM blend uses
      const off = offsetAt ? offsetAt(x, -z) * t : 0
      let base = (e.d < verge.lo ? e.y - 0.02 : (e.y - 0.02) * (1 - t) + dem * t) + off
      // ON THE BENCH THE ROAD IS THE GROUND, to the millimetre. The raster's pixels are over two metres,
      // so where a bank starts at the kerb its height leaks in over the asphalt's edge, and the bank
      // cut the road in teeth the size of this mesh's cells.
      if (rasterAt && e.d >= verge.lo) { const r = rasterAt(x, z); if (r !== null) base = r }
      // UNDER THE ASPHALT IT DIPS OUT OF THE WAY. Two metres between vertices is too coarse to follow a
      // side road ramping to a through road's edge, and the chord came up through the lane by a hand's
      // breadth. Nobody sees this ground; from the kerb out it is where it was.
      flat[k] = base
      base -= 0.2 * THREE.MathUtils.smoothstep(-e.d, 0.2, 1.5)
      baseY[k] = base
      // GRASS LIP. The mown/rough turf stands proud of the pavement: real mown grass beside asphalt
      // forms a lip, and raising the whole band (not a thin skirt) makes the ground itself the slab.
      // A ground-plane shader cannot draw above its own pixel, so this real step plus the face built
      // below is what gives low-cut grass thickness. A hard step at the pavement edge, so the strip
      // is already at full lift by its first grass vertex and the face (below) covers the seam.
      // BUILD-TIME, and the height is grassLipM() so the step tracks the grass-height dials.
      const y = base + lipM * Math.max(0, Math.min(1, e.d / liftRamp))
      pos[k * 3] = x
      // paving is drawn at the kerb's full height right up to its edge: the cut cells below end there
      pos[k * 3 + 1] = pavedAt && e.d > 0 ? base + lipM : y
      pos[k * 3 + 2] = z
      if (e.d > edgeLimit) dead[k] = 1
      else if (carvedAt && e.d > verge.lo && carvedAt(x, z) !== null) { dead[k] = 1; carved[k] = 1 }
      if (mineAt && !mineAt(x, z, e)) mine[k] = 0
      heights[k] = skipped[i] || dead[k] ? NaN : y
      // imagery uv from world position inside the site bbox (site y = -world z)
      uv[k * 2] = (x - bx0) / (bx1 - bx0)
      uv[k * 2 + 1] = (-z - by0) / (by1 - by0)
      edge[k] = e.d
      roadside[k] = (e.who ?? 0) < 0 ? Math.max(e.d, 2) : e.d
      paved[k] = pavedAt ? pavedAt(x, z) : 0
      k++
      // a wide row is itself the hitch: one station of a primary strip is ~80 edgeDistance probes
      if (budget && (k & 7) === 0) await budget.tick()
    }
    if (carvedAt) for (let j = 0, r = i * nL; j < nL; j++) {
      if (!carved[r + j]) continue
      for (const n of [j - 1, j + 1]) {
        if (n < 0 || n >= nL || dead[r + n] || edge[r + n] > verge.lo) continue
        const a = r + n, b = r + j, t = Math.max(0.05, Math.min(1, (SKIRT_OUT - edge[a]) / (edge[b] - edge[a])))
        const x = pos[a * 3] + (pos[b * 3] - pos[a * 3]) * t, z = pos[a * 3 + 2] + (pos[b * 3 + 2] - pos[a * 3 + 2]) * t
        pos[b * 3] = x
        pos[b * 3 + 1] = Math.min(baseY[a], carvedAt(x, z) ?? baseY[a]) - 0.2
        pos[b * 3 + 2] = z
        uv[b * 2] = (x - bx0) / (bx1 - bx0)
        uv[b * 2 + 1] = (-z - by0) / (by1 - by0)
        dead[b] = 0
        carved[b] = 2
        paved[b] = WALL
        break
      }
    }
    if (budget) await budget.tick()
  }
  /** from the vertex drawn in to the road's edge nothing goes further out */
  const beyondSkirt = (a: number, b: number): boolean => (carved[a] === 2 && edge[b] >= edge[a]) || (carved[b] === 2 && edge[a] >= edge[b])
  const drawn = mineAt ? new Uint8Array(nS * nL) : null
  /** a city street's cells that the kerb runs through (or may), to be cut along it */
  const kerbCells: number[] = []
  const idxAll = new Uint32Array((nS - 1) * (nL - 1) * 6)
  let n = 0
  for (let i = 0; i < nS - 1; i++) {
    if (skipped[i] || skipped[i + 1]) continue
    for (let j = 0; j < nL - 1; j++) {
      const a = i * nL + j, b = a + 1, c = a + nL, d = c + 1
      if (dead[a] || dead[b] || dead[c] || dead[d]) continue
      const skirt = carved[a] || carved[b] || carved[c] || carved[d]
      if (skirt && (beyondSkirt(a, b) || beyondSkirt(c, d))) continue
      if (mineAt) {
        if (!(mine[a] || mine[b] || mine[c] || mine[d])) continue
        drawn![a] = drawn![b] = drawn![c] = drawn![d] = 1
      }
      if (pavedAt && !skirt) {
        const lo = Math.min(edge[a], edge[b], edge[c], edge[d]), hi = Math.max(edge[a], edge[b], edge[c], edge[d])
        // a median narrower than a cell has every corner in the road
        if (lo < 0.12 && hi > -1.5) { kerbCells.push(i, j); continue }
      }
      // WINDING. b is one step along `side` (= dir × up) and c is one step along `dir`, so
      // (a, c, b) has normal dir × side = −up: the sheet's front faces pointed DOWN. The material
      // is FrontSide, so the strip was back-face culled from above and drew nothing at all — the
      // ground under the verge was the coarse terrain, which sinkUnderStrip puts 2.5 m BELOW the
      // strip. That 2.5 m is the gap between the landscape and the imagery: grass, trees and the
      // car stand on the strip's heights, and the imagery you see is the sunk terrain.
      idxAll[n++] = a; idxAll[n++] = b; idxAll[n++] = c
      idxAll[n++] = b; idxAll[n++] = d; idxAll[n++] = c
    }
    if (budget && (i & 7) === 7) await budget.tick()
  }
  if (rimAt) for (const [rim, step] of [[0, 1], [nL - 1, -1]]) {
    for (let i = 0; i < nS; i++) {
      const q = i * nL + rim
      if (skipped[i] || dead[q] || (drawn && !drawn[q])) continue
      const land = rimAt(pos[q * 3], pos[q * 3 + 2])
      const rise = land === null ? 0 : Math.min(RIM_RISE_MAX, land + RIM_OVER - pos[q * 3 + 1])
      if (rise <= 0) continue
      // the bank eases in over the last cells, and never beside another road's asphalt
      for (const [c, share] of [[0, 1], [1, 0.4], [2, 0.1]]) {
        const v = q + step * c, up = rise * share * THREE.MathUtils.smoothstep(edge[v], 1.5, 4)
        pos[v * 3 + 1] += up
        heights[v] += up
      }
    }
    if (budget) await budget.tick()
  }
  // what is not drawn has no height and hides no terrain
  if (drawn) for (let q = 0; q < drawn.length; q++) if (!drawn[q]) heights[q] = NaN
  const idx = n === idxAll.length ? idxAll : idxAll.slice(0, n)
  if (budget) await budget.tick()
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  geo.setAttribute('aEdge', new THREE.BufferAttribute(roadside, 1))
  geo.setAttribute('aPaved', new THREE.BufferAttribute(paved, 1))
  geo.setIndex(new THREE.BufferAttribute(idx, 1))
  geo.computeVertexNormals()

  const mat = new THREE.MeshStandardMaterial({ map: imagery, color: 0xffffff, roughness: 1, metalness: 0 })
  mat.userData.soaks = 1
  const uniforms = {
    ...accumUniforms(),
    /** a style's hold on the photo: 0 as shot, 1 greyscale under the ground tint */
    imageryDesat: { value: 0 },
    /** 1 on an URBAN branch (streetsection.ts): the verge is kept turf to its edge, never rough */
    kept: { value: 0 },
  }
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, floorUniforms, { uMouth: mouthUniform })
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aEdge;\nattribute float aPaved;\nvarying float vPaved;\nvarying float vEdge;\nvarying vec3 vWorldXZ;\nvarying vec3 vWorldN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvEdge = aEdge;\nvPaved = aPaved;\nvWorldXZ = (modelMatrix * vec4(position, 1.0)).xyz;\nvWorldN = normalize(mat3(modelMatrix) * objectNormal);')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <map_pars_fragment>', `#include <map_pars_fragment>
        uniform float imageryDesat;
        uniform float kept;
        varying float vEdge;
        varying float vPaved;
        varying vec3 vWorldXZ;
        varying vec3 vWorldN;
        ${MOUTH_CUT_PARS}
        ${ACCUM_PARS}
        ${FLOOR_PARS}`)
      .replace('#include <clipping_planes_fragment>', 'mouthCut(vWorldXZ);\n#include <clipping_planes_fragment>')
      .replace(
        '#include <map_fragment>',
        `
        // what grows here, by the terrain's own rule: mown for the first metres, and kept on a city street
        vec4 spot = swardSpot(vWorldXZ, normalize(vWorldN), max(vEdge, 0.0), kept);
        if (vPaved > 0.5) spot = vec4(0.0, 0.0, 0.0, 1.0);
        ${GROUND_PASS('vWorldXZ')}
        {
          // with no photo under it, plain earth of a middling green
          vec4 img = vec4(0.11, 0.115, 0.075, 1.0);
          #ifdef USE_MAP
          img = texture2D(map, vMapUv);
          #endif
          img.rgb = mix(img.rgb, vec3(dot(img.rgb, vec3(0.3, 0.5, 0.2))), imageryDesat);
          vec4 ground = vec4(groundCover(min(img.rgb * 1.7, vec3(0.75)), vWorldXZ, spot), 1.0);
          ground.rgb = roadsideDirt(ground.rgb, vWorldXZ, max(vEdge, 0.0));
          {
            // A CITY STREET'S PAVING (W1, streetsection.ts): past the kerb the ground is concrete
            // flags, not turf — 5 ft (1.524 m) flags with tooled joints, a tone per flag, the air
            // photo's brightness kept as a large-scale stain. The sidewalk meshes draw over this
            // where OSM has a walk; this is the ground between and behind them. W6 owns slop's
            // full recipe (gum, cracks, replacement flags); this is the plain version.
            if (vPaved > 1.05) {
              // the drop to a stream right at the road's edge is held by a wall: boards' marks, runs of damp, and wet at its foot
              float up_ = vWorldXZ.y, on_ = vWorldXZ.x + vWorldXZ.z;
              vec3 wall = vec3(0.33, 0.32, 0.3) * (0.9 + 0.2 * upNoise(vec2(on_ * 0.5, up_ * 0.5)));
              wall *= 1.0 - 0.16 * smoothstep(0.4, 0.8, upNoise(vec2(on_ * 2.3, up_ * 0.25)));
              ground = vec4(wall, 1.0);
            } else if (vPaved > 0.5) {
              vec2 fp = vWorldXZ.xz / 1.524;
              vec2 cellId = floor(fp);
              vec2 inFlag = fract(fp);
              float tone = 0.9 + 0.2 * fract(sin(dot(cellId, vec2(12.9898, 78.233))) * 43758.5453);
              vec2 fw = fwidth(fp) + 1e-4;
              vec2 jd = min(inFlag, 1.0 - inFlag) / fw; // distance to the nearest joint, in pixels
              float joint = 1.0 - smoothstep(0.0, 1.5, min(jd.x, jd.y));
              float lumP = clamp(dot(img.rgb, vec3(0.3, 0.5, 0.2)) * 1.6, 0.82, 1.12);
              vec3 flag = vec3(0.315, 0.305, 0.284) * tone * lumP; // aged concrete, the walks' own (visuals/flags.ts)
              flag = mix(flag, flag * 0.72, joint * 0.6);
              // and how it is kept (world/upkeep.ts), as the walks' own flags are
              float spill = upAmt(uUpB.z, swPlace), grit = upAmt(uUpB.x, swPlace), sprout = upAmt(uUpA.w, swPlace);
              if (spill + grit + sprout > 0.0) {
                vec2 w = vWorldXZ.xz;
                float px = max(fw.x, fw.y) * 1.524, near = 1.0 - smoothstep(0.03, 0.15, px);
                float cloud = upNoise(w * 0.45) * 0.5 + upNoise(w * 1.9 + 7.0) * 0.32 + mix(0.5, upNoise(w * 8.0), near) * 0.18;
                flag = mix(flag, flag * vec3(0.42, 0.41, 0.355), smoothstep(0.62 - 0.22 * spill, 0.9 - 0.2 * spill, cloud) * (0.3 + 0.6 * spill));
                flag *= mix(vec3(1.0), vec3(0.76, 0.74, 0.68), spill) * (1.0 + 0.25 * spill * (upHash(cellId + 3.0) - 0.5));
                if (px < 0.05) {
                  // gum, trodden black
                  vec2 g = w * 3.3, id = floor(g);
                  float r = length((fract(g) - 0.5 - 0.6 * (vec2(upHash(id + 7.0), upHash(id + 9.0)) - 0.5)) / 3.3);
                  flag = mix(flag, vec3(0.05, 0.048, 0.046), 0.8 * step(upHash(id + 31.0), (0.1 + 0.35 * spill) * min(1.0, spill * 3.0)) * (1.0 - smoothstep(0.009, 0.013 + 0.5 * px, r)) * (1.0 - smoothstep(0.008, 0.035, px)));
                }
                // sand and leaf crumbs lie where feet do not carry them off, along the joints first
                float jm = min(min(inFlag.x, 1.0 - inFlag.x), min(inFlag.y, 1.0 - inFlag.y)) * 1.524, by = 1.0 - smoothstep(0.02, 0.22, jm);
                float lie = smoothstep(0.86 - 0.3 * grit, 1.05 - 0.28 * grit, upNoise(w * 0.8 + 20.0) * 0.6 + upNoise(w * 5.0) * 0.3 + 0.2 * by);
                flag = mix(flag, vec3(0.135, 0.108, 0.076) * (0.7 + 0.6 * upNoise(w * 17.0)), lie * grit * 0.7);
                float root_ = (1.0 - smoothstep(0.012, 0.02 + 0.04 * sprout * upNoise(w * 14.0) + px, jm)) * smoothstep(0.72 - 0.3 * sprout, 0.84 - 0.26 * sprout, upNoise(w * 0.6 + 50.0) * 0.6 + upNoise(w * 3.1) * 0.4);
                flag = mix(flag, mix(vec3(0.034, 0.06, 0.015), vec3(0.1, 0.12, 0.04), upNoise(w * 30.0)), root_ * min(1.0, sprout * 2.0) * 0.85);
              }
              ground = vec4(flag, 1.0);
            }
          }
          // the wet last, over whatever the ground turned out to be
          ground = vec4(applyWet(ground.rgb), 1.0);
          #ifdef USE_MAP
          diffuseColor *= ground;
          #else
          diffuseColor.rgb = ground.rgb;
          #endif
        }
        `,
      )
    injectWetStreak(shader)
    // OPTIMIZED PATH (FAKE lamps): the analytic flood also lights the verge. car.ts turns the real
    // headlight spots off while they are fake, so the two never double up.
  }
  // the verge gives way to the asphalt and the kerb that were drawn: on a steep ramp its lattice cuts
  // the corner the road goes round, and grass rose through the gutter
  installRoadClip(mat, 0.4, 'verge')
  mat.userData.sward = true // it says what grows on it (flora/groundmap.ts)
  mat.customProgramCacheKey = () => 'piedmont-strip-shade-wet-vert'
  const mesh = new THREE.Mesh(geo, mat)
  mesh.name = 'strip'
  // GRASS EDGE FACE. The lift above put the turf proud of the pavement; on its own that shows only
  // as the strip's own 1 m triangle, which spreads a 7.5 cm rise into a 4° bevel nobody can see.
  // This walks the pavement edges and drops a short, near-vertical face from each plus a shelf out
  // to the next strip column, so the strip's own ramp is hidden underneath. It shares the strip's
  // material, so it is the same turf texture, tint, weather and light. Emitted with both windings:
  // the face is thin and the material is FrontSide, so this avoids a per-side winding guess.
  if (kerbCells.length) {
    const cut = await cutAtKerb(kerbCells)
    if (cut) mesh.add(cut)
  }
  if (lipM > 0 && !pavedAt) {
    const fp: number[] = []
    const fuv: number[] = []
    const fn: number[] = []
    const fe: number[] = []
    const fpv: number[] = [] // aPaved: a city street has no turf lip, it is cut at its kerb
    const fi: number[] = []
    const lift0 = lipM
    // The face is the crisp lip: a near-vertical run from the pavement edge up to the turf. Keep it
    // steep — GRASS_EDGE_M is the horizontal run, so smaller is a sharper lip.
    const run = Math.max(0.02, Math.min(T.GRASS_EDGE_M, across * 0.5))
    // The shelf is the turf top. It runs from the face out past the strip's FIRST grass column — the
    // mesh only reaches full lift at a vertex, not at e.d = liftRamp, so a shelf that stops at
    // liftRamp leaves the strip's own 1 m ramp poking through. It floats 4 mm above the strip so the
    // two surfaces cannot z-fight where they meet.
    const shelfOut = across + 0.3
    const shelfUp = 0.004
    const hash2 = (a: number, b: number): number => {
      const s = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453
      return s - Math.floor(s)
    }
    const cross = (i: number, j: number): { x: number; y: number; z: number; ox: number; oz: number; h: number; out: number } | null => {
      const k0 = i * nL + (j - 1), k1 = i * nL + j
      if (dead[k0] || dead[k1] || carved[k0] || carved[k1]) return null
      const d0 = edge[k0], d1 = edge[k1]
      let sgn: number
      if (d0 < 0 && d1 >= 0) sgn = 1 // pavement -> grass, outward is +side
      else if (d0 >= 0 && d1 < 0) sgn = -1 // grass -> pavement, outward is -side
      else return null
      const f = d0 / (d0 - d1)
      const o = offs[j - 1] + f * (offs[j] - offs[j - 1])
      const o0 = origins[i], sd = sides[i]
      // a per-crossing height jitter so the lip is TORN, not ruled: the last row of turf reads as
      // blades defining the edge. 1.0…1.35, never below 1, so the shelf can never sink under the strip.
      const h = 1.0 + 0.35 * hash2(i * 1.37 + (sgn > 0 ? 0.0 : 51.7), j * 2.11)
      // THE SHELF STOPS AT THE NEXT KERB. On a median's tip the other carriageway is closer than the
      // shelf is wide, and it lay across that road's lane.
      const cx = o0.x + sd.x * o, cz = o0.z + sd.z * o
      let out = shelfOut
      while (out > run && edgeAt(cx + sd.x * sgn * out, cz + sd.z * sgn * out).d < 0.05) out -= 0.4
      return {
        out: Math.max(run, out),
        x: o0.x + sd.x * o,
        y: baseY[k0] * (1 - f) + baseY[k1] * f,
        z: o0.z + sd.z * o,
        ox: sd.x * sgn,
        oz: sd.z * sgn,
        h,
      }
    }
    const push = (x: number, y: number, z: number, nx: number, ny: number, nz: number): number => {
      const vi = fp.length / 3
      fp.push(x, y, z)
      // WORLD imagery uv, the same mapping the strip itself uses. This used to be (0, y), which
      // sampled a single column of the aerial photo down the whole fringe — the teal stripe and the
      // crosshatch along the kerb.
      fuv.push((x - bx0) / (bx1 - bx0), (-z - by0) / (by1 - by0))
      // Fringe vertices carry their OWN normals; see the note where the geometry is finished for why
      // computeVertexNormals() cannot work here.
      fn.push(nx, ny, nz)
      fe.push(0)
      fpv.push(0)
      return vi
    }
    // The lip's normal is kept CLOSE TO UP on purpose. The ground shader is triplanar: it blends the
    // x/z world planes by pow(abs(normal), 4), so a normal with any real horizontal component makes
    // the wall cross-fade two projections and beat into the crosshatch woven band along the kerb, and
    // shades it like a separate surface. Near-vertical normals (true for this wall) are the worst case.
    // Very nearly up keeps the xz sample dominant, so the lip is the same turf as the ground under it,
    // while the slight outward tilt still lets the sun and headlights rake it.
    const faceN = (c: { ox: number; oz: number }): [number, number, number] => {
      const k = 0.35
      const nx = -c.ox * k, ny = 1.0, nz = -c.oz * k
      const s = 1 / Math.hypot(nx, ny, nz)
      return [nx * s, ny * s, nz * s]
    }
    for (let j = 1; j < nL; j++) {
      for (let i = 0; i < nS - 1; i++) {
        const c0 = cross(i, j), c1 = cross(i + 1, j)
        if (!c0 || !c1) continue
        const l0 = lift0 * c0.h, l1 = lift0 * c1.h
        const n0 = faceN(c0), n1 = faceN(c1)
        const a = push(c0.x, c0.y, c0.z, n0[0], n0[1], n0[2])
        const b = push(c0.x + c0.ox * run, c0.y + l0, c0.z + c0.oz * run, 0, 1, 0)
        const e = push(c1.x, c1.y, c1.z, n1[0], n1[1], n1[2])
        const f = push(c1.x + c1.ox * run, c1.y + l1, c1.z + c1.oz * run, 0, 1, 0)
        const g = push(c0.x + c0.ox * c0.out, c0.y + l0 + shelfUp, c0.z + c0.oz * c0.out, 0, 1, 0)
        const h = push(c1.x + c1.ox * c1.out, c1.y + l1 + shelfUp, c1.z + c1.oz * c1.out, 0, 1, 0)
        // BOTH WINDINGS. The material is FrontSide and which way the face looks depends on which side
        // of the carriageway the edge is on, so picking one winding culled the lip on one side of
        // every divided highway. The extra triangles are hidden back-faces.
        fi.push(a, e, f, a, f, b, a, b, f, a, f, e)
        fi.push(b, f, h, b, h, g, b, g, h, b, h, f)
      }
    }
    if (fi.length) {
      const fgeo = new THREE.BufferGeometry()
      fgeo.setAttribute('position', new THREE.Float32BufferAttribute(fp, 3))
      fgeo.setAttribute('normal', new THREE.Float32BufferAttribute(fn, 3))
      fgeo.setAttribute('uv', new THREE.Float32BufferAttribute(fuv, 2))
      fgeo.setAttribute('aEdge', new THREE.Float32BufferAttribute(fe, 1))
      fgeo.setAttribute('aPaved', new THREE.Float32BufferAttribute(fpv, 1))
      fgeo.setIndex(fi)
      // NO computeVertexNormals. Every quad below is emitted twice with opposite windings (so the
      // thin single-sided face is visible from either side of a divided highway). computeVertexNormals
      // sums each face's area-weighted normal into its vertices, so the two copies of a quad cancel
      // each other and every fringe normal collapses toward zero: the shader then triplanar-samples
      // all three planes at random and the surface lights from nowhere. That is the black shard and
      // the teal crosshatch in the lip. Normals are supplied per-vertex by push instead.
      const fmesh = new THREE.Mesh(fgeo, mat)
      fmesh.name = 'strip:edge'
      fmesh.receiveShadow = true
      mesh.add(fmesh)
    }
  }
  mesh.receiveShadow = true
  // the blend uniforms are merged into the compiled shader and otherwise unreachable from outside;
  // a probe that wants to switch the forest floor or the turf off to see what is under it (the
  // bisection in probes/stanceshot.mjs) finds them here
  mesh.userData.uniforms = uniforms
  // CULL IT. This was off, which is right for one 5 km road-band strip whose bounding sphere covers
  // the site anyway, and wrong the moment a network gave every branch its own: 428 of them were
  // submitted in full from anywhere on crofton-triangle. The primary's sphere is still site-sized
  // and still always passes, so this costs nothing there and removes the branches when they are
  // behind you.
  mesh.frustumCulled = true
  geo.computeBoundingSphere()

  /**
   * THE PAVING ENDS AT THE KERB, not near it. A cell the pavement's edge runs through is split finer,
   * asked again how far each point is from the asphalt, and cut along the zero: flat paving on one side,
   * nothing on the other. Whole cells hung from the kerb's height down over the gutter, and the shelves
   * that hid it lay over one another in steps wherever a median drew to a point.
   */
  async function cutAtKerb(cells: number[]): Promise<THREE.Mesh | null> {
    /** under the kerb's top, which reaches from 2 to 20 cm out: the two are level, and paving that ran to the edge fought it */
    const UNDER = 0.12
    const fp: number[] = [], fuv: number[] = [], fn: number[] = [], fe: number[] = [], fpv: number[] = [], fi: number[] = []
    /** x, z, un-lifted height, distance past the edge, paved */
    type P = [number, number, number, number, number]
    const put = (q: P, y: number, n: THREE.Vector3Tuple): number => {
      fp.push(q[0], y, q[1]); fn.push(...n)
      fuv.push((q[0] - bx0) / (bx1 - bx0), (-q[1] - by0) / (by1 - by0))
      fe.push(Math.max(0, q[3])); fpv.push(q[4])
      return fp.length / 3 - 1
    }
    const mix = (a: P, b: P, t: number): P => a.map((v, i) => v + (b[i] - v) * t) as P
    for (let m = 0; m < cells.length; m += 2) {
      const i = cells[m], j = cells[m + 1]
      const ks = [i * nL + j, i * nL + j + 1, (i + 1) * nL + j, (i + 1) * nL + j + 1]
      const corner = ks.map((q): P => [pos[q * 3], pos[q * 3 + 2], flat[q], edge[q] - UNDER, paved[q]])
      /** a side whose two corners both stand clear of the road is shared with a whole cell: stay on its line */
      const whole = (p: number, q: number) => edge[ks[p]] >= UNDER && edge[ks[q]] >= UNDER
      // Along a straight kerb the distance is a plane, and the corners alone say where to cut. One
      // reading in the middle tells: only a bend, a corner or a median's tip is worth asking more.
      const mid = edgeAt((corner[0][0] + corner[3][0]) / 2, (corner[0][1] + corner[3][1]) / 2).d - UNDER
      const N = Math.abs(mid - (corner[0][3] + corner[1][3] + corner[2][3] + corner[3][3]) / 4) < 0.05 ? 1 : 3
      const g: P[] = []
      for (let u = 0; u <= N; u++) for (let v = 0; v <= N; v++) {
        const q = mix(mix(corner[0], corner[1], v / N), mix(corner[2], corner[3], v / N), u / N)
        const isCorner = (u === 0 || u === N) && (v === 0 || v === N)
        const shared = (u === 0 && whole(0, 1)) || (u === N && whole(2, 3)) || (v === 0 && whole(0, 2)) || (v === N && whole(1, 3))
        if (!isCorner) {
          const e = edgeAt(q[0], q[1])
          q[3] = e.d - UNDER
          if (e.d < verge.lo && !shared) q[2] = e.y - 0.02
        }
        g.push(q)
      }
      const tri = (a: P, b: P, c: P) => {
        const poly: P[] = [], rim: P[] = []
        const t = [a, b, c]
        for (let w = 0; w < 3; w++) {
          const p = t[w], q = t[(w + 1) % 3]
          if (p[3] >= 0) poly.push(p)
          if (p[3] >= 0 !== q[3] >= 0) { const x = mix(p, q, p[3] / (p[3] - q[3])); poly.push(x); rim.push(x) }
        }
        if (poly.length < 3) return
        const v = poly.map((q) => put(q, q[2] + lipM, [0, 1, 0]))
        for (let w = 1; w + 1 < v.length; w++) fi.push(v[0], v[w], v[w + 1])
        if (rim.length < 2) return
        // the face under the rim, both ways round (as the turf lip is)
        const f = [put(rim[0], rim[0][2], [0, 1, 0]), put(rim[0], rim[0][2] + lipM, [0, 1, 0]), put(rim[1], rim[1][2], [0, 1, 0]), put(rim[1], rim[1][2] + lipM, [0, 1, 0])]
        fi.push(f[0], f[2], f[3], f[0], f[3], f[1], f[0], f[1], f[3], f[0], f[3], f[2])
      }
      for (let u = 0; u < N; u++) for (let v = 0; v < N; v++) {
        const a = g[u * (N + 1) + v], b = g[u * (N + 1) + v + 1], c = g[(u + 1) * (N + 1) + v], d = g[(u + 1) * (N + 1) + v + 1]
        tri(a, b, c); tri(b, d, c)
      }
      // and a floor under the whole cell: where two lengths of road meet a few centimetres apart in
      // height, the slot between them looked out on the sky
      const f = corner.map((q) => put(q, q[2] - 0.1, [0, 1, 0]))
      fi.push(f[0], f[1], f[2], f[1], f[3], f[2])
      if (budget) await budget.tick()
    }
    if (!fi.length) return null
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(fp, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(fn, 3))
    g.setAttribute('uv', new THREE.Float32BufferAttribute(fuv, 2))
    g.setAttribute('aEdge', new THREE.Float32BufferAttribute(fe, 1))
    g.setAttribute('aPaved', new THREE.Float32BufferAttribute(fpv, 1))
    g.setIndex(fi)
    const out = new THREE.Mesh(g, mat)
    out.name = 'strip:edge'
    out.receiveShadow = true
    return out
  }

  // height lookup: nearest station by projecting onto the spine polyline (origins every `along`).
  // `lat` comes back too, because the sink taper below needs to know how near the rim we are.
  const probe = (x: number, z: number): { y: number; lat: number } | null => {
    // coarse search: nearest origin
    let best = Infinity, bi = -1
    for (let i = 0; i < nS; i += 8) {
      const d = (origins[i].x - x) ** 2 + (origins[i].z - z) ** 2
      if (d < best) { best = d; bi = i }
    }
    for (let i = Math.max(0, bi - 8); i <= Math.min(nS - 1, bi + 8); i++) {
      const d = (origins[i].x - x) ** 2 + (origins[i].z - z) ** 2
      if (d < best) { best = d; bi = i }
    }
    if (bi < 0) return null
    // bilinear: along-track between this station and the next toward the point, across between
    // the two lateral columns — a nearest-vertex lookup stepped the car 25 cm every 2 m
    const o = origins[bi], sd = sides[bi]
    const fwd = { x: sd.z, z: -sd.x } // side = dir × up = (-dz, 0, dx), so dir = (side.z, 0, -side.x)
    const alongM = (x - o.x) * fwd.x + (z - o.z) * fwd.z
    // PAST THE END the strip does not exist. Without this the nearest station to a point a
    // kilometre beyond the last one is still that last station, `lat` is measured in its frame,
    // and every point inside |lat| < left reads as "on the strip" — an 80 m band running off the
    // end of every road for ever. `sinkUnderStrip` then DROPPED the terrain triangles in those
    // bands, which is the sky showing through past each cul-de-sac (Rich, 2026-09-21): ten roads,
    // twenty wedges. Half a station of tolerance keeps the end cap itself intact.
    if ((bi === 0 && alongM < -along * 0.5) || (bi === nS - 1 && alongM > along * 0.5)) return null
    const bj = alongM >= 0 ? Math.min(nS - 1, bi + 1) : Math.max(0, bi - 1)
    const fa = Math.min(1, Math.abs(alongM) / along)
    const lat = (x - o.x) * sd.x + (z - o.z) * sd.z
    const jf = (lat + left) / across
    const j0 = Math.floor(jf), j1 = Math.min(nL - 1, j0 + 1)
    if (j0 < 0 || j0 >= nL) return null
    const fj = jf - j0
    const h = (i: number) => heights[i * nL + j0] * (1 - fj) + heights[i * nL + j1] * fj
    const y = h(bi) * (1 - fa) + h(bj) * fa
    if (Number.isNaN(y)) return null // a skipped station: another road's strip owns this ground
    return { y, lat }
  }
  const heightAt = (x: number, z: number): number | null => probe(x, z)?.y ?? null

  /**
   * Where to put a coarse-terrain vertex that the strip covers.
   *
   * Deep inside the strip the terrain can go a long way down: it is a 2 m lattice under a 1 m
   * sheet and would otherwise poke through, and nobody can see it. At the RIM the two have to
   * meet — out there the strip's own height is the DEM, the same DEM the terrain is built from —
   * so the sink tapers to a few centimetres over the last `margin` metres.
   *
   * Without the taper (sinkUnderStrip took a `margin` argument and then `void`ed it) the terrain
   * arrived at the rim still 0.5–1.1 m low, and since the strip stops there, nothing covered it:
   * a trench about three metres wide ran down both sides of the road band for the length of the
   * site. Measured on Bowie at s = 1000 and s = 3219 with probes/float.mjs.
   */
  const sinkAt = (x: number, z: number, deep = 2.2, band = 3.5): number | null => {
    const r = probe(x, z)
    if (!r) return null
    // zero at the rim, so the two surfaces MEET where the strip stops and the terrain carries on,
    // growing inward to clear the chord error of a 4 m lattice under a 1 m sheet (0.64 m at the
    // worst place on Bowie). Past `margin` in sinkUnderStrip there is no terrain left to clear.
    const rim = Math.min(r.lat + left, right - r.lat)
    return r.y - deep * THREE.MathUtils.smoothstep(rim, 0, band)
  }
  /** how far inside the strip a point is, in metres; ≤ 0 outside it */
  const coverAt = (x: number, z: number): number => {
    const r = probe(x, z)
    return r === null ? -1 : Math.min(r.lat + left, right - r.lat)
  }
  geo.computeBoundingBox()
  const bb = geo.boundingBox!
  return {
    mesh,
    heightAt,
    sinkAt,
    coverAt,
    bounds: [bb.min.x, bb.min.z, bb.max.x, bb.max.z] as [number, number, number, number],
    setTint: (ground: THREE.Color) => {
      mat.color.copy(ground)
    },
    /** how much of the photo a style leaves: 0 realistic, toward 1 for a palette that is not this place */
    setImageryDesat: (v: number) => { uniforms.imageryDesat.value = v },
    /** hand these to Precipitation.follow so the settled layer and the wet look drive them */
    weatherUniforms: uniforms as unknown as Record<string, THREE.IUniform>,
  }
}

/** Sink coarse-terrain vertices that lie under the strip so nothing pokes through it. */
/**
 * Get the coarse terrain out of the strip's way.
 *
 * It used to be pushed down a flat 2.5 m wherever the strip covered it. That leaves two faults.
 * Deep inside, sinking VERTICES does not stop the surface BETWEEN them from rising back through
 * the strip: the terrain is a 4 m lattice (stride 2 over the 2 m DEM) under a 1 m sheet, and over
 * a crest the chord between two sunk vertices crossed above the strip by up to 0.55 m, measured
 * on Bowie. At the rim the 2.5 m step had nothing over it at all, because that is exactly where
 * the strip stops — a trench a few metres wide down both sides of the site for its whole length.
 *
 * So: drop the terrain triangles the strip fully covers — they can never be seen and cannot tear
 * through what they cannot reach — and keep the ring that straddles the rim, nudged down by
 * `strip.sinkAt`'s few centimetres so the strip wins the seam. Out there the strip's height IS
 * the DEM the terrain is built from, so the two meet.
 */
export interface StripCover {
  sinkAt: (x: number, z: number) => number | null
  coverAt: (x: number, z: number) => number
  bounds: [number, number, number, number]
}

/**
 * A coarse grid over anything that carries `bounds`, so a point asks the two or three whose extent
 * actually reaches it rather than all of them.
 *
 * `sinkUnderStrips` already had this grid inline — it is what took the sink from 84 s to 0.7 s on
 * crofton-triangle's 427 branches. `stripHeight` in scene.ts did NOT have it, and that turned out
 * to be the single largest cost in the whole load: every ground query that was not on the primary
 * road walked all 427 branch strips before falling through to the DEM. Measured on Rich's machine
 * through the dev bridge, 2026-09-21: 0.4 µs for a point on the primary strip (first try, no scan)
 * against 45.3 µs for a point off every strip. Buildings alone make 68 347 of those queries — 3.2 s
 * of the build, against 9 ms for all the geometry they actually assemble.
 *
 * Everything that stands on the ground goes through that lookup: buildings, grass (once a blade),
 * crops, placements, power, furniture, parking, barriers, sidewalks, rocks, water and bridges. So
 * it lives here now, shared, instead of being re-derived at each call site.
 */
export class BoundsIndex<T extends { bounds: [number, number, number, number] }> {
  private grid = new Map<number, T[]>()
  private cell: number
  private pad: number

  constructor(items: readonly T[], cell = 250, pad = 1) {
    this.cell = cell
    this.pad = pad
    for (const it of items) {
      const [x0, z0, x1, z1] = it.bounds
      if (!Number.isFinite(x0)) continue
      for (let cx = Math.floor((x0 - pad) / cell); cx <= Math.floor((x1 + pad) / cell); cx++) {
        for (let cz = Math.floor((z0 - pad) / cell); cz <= Math.floor((z1 + pad) / cell); cz++) {
          const k = cx * 100003 + cz
          const arr = this.grid.get(k)
          if (arr) arr.push(it)
          else this.grid.set(k, [it])
        }
      }
    }
  }

  /**
   * The first non-null `hit` among the items whose bounds contain (x, z). Allocation-free: this
   * runs hundreds of thousands of times a load, so it takes a callback rather than returning a
   * filtered array.
   */
  firstAt<R>(x: number, z: number, hit: (item: T) => R | null): R | null {
    const near = this.grid.get(Math.floor(x / this.cell) * 100003 + Math.floor(z / this.cell))
    if (!near) return null
    const pad = this.pad
    for (let i = 0; i < near.length; i++) {
      const it = near[i]
      const [x0, z0, x1, z1] = it.bounds
      if (x < x0 - pad || x > x1 + pad || z < z0 - pad || z > z1 + pad) continue
      const r = hit(it)
      if (r !== null) return r
    }
    return null
  }
}

/**
 * Get the coarse terrain out of the way of EVERY strip, in one pass.
 *
 * It used to be one call per strip. That is fine for a road band with one carriageway and quadratic
 * for a network: crofton-triangle has 427 branch strips, and each call allocated a fresh cover
 * array over 580 000 terrain vertices AND rebuilt the whole 1.7-million-entry index. 427 of those
 * was **84 of the 125 second build**, with the browser frozen for all of it. A bounding-box
 * fast-path in front of the expensive probe took it to 60 s; the rest was the per-call allocation
 * and index rebuild, which only one pass can remove.
 *
 * So: one cover array, one index rebuild, and the strips bucketed into a coarse grid so a vertex
 * only asks the two or three strips whose extent actually reaches it rather than all 427.
 *
 * The sink itself is unchanged. A vertex covered by several strips takes the LOWEST of their
 * targets, and keeps the deepest cover for the triangle test — a triangle buried under any strip
 * is dropped, which is what dropping it per strip used to achieve one strip at a time.
 */
export async function sinkUnderStrips(geo: THREE.BufferGeometry, strips: StripCover[], margin = 9, maxLift = 3.5, budget?: Budget) {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute
  if (!strips.length || !pos) return
  const cover = new Float32Array(pos.count).fill(-1)
  const pad = margin + 1

  // bucket the strips by a grid over their extents, so a vertex asks only the strips near it
  const CELL = 250
  const grid = new Map<number, number[]>()
  const key = (cx: number, cz: number) => cx * 100003 + cz
  for (let i = 0; i < strips.length; i++) {
    const [x0, z0, x1, z1] = strips[i].bounds
    if (!Number.isFinite(x0)) continue
    for (let cx = Math.floor((x0 - pad) / CELL); cx <= Math.floor((x1 + pad) / CELL); cx++) {
      for (let cz = Math.floor((z0 - pad) / CELL); cz <= Math.floor((z1 + pad) / CELL); cz++) {
        const k = key(cx, cz)
        const arr = grid.get(k)
        if (arr) arr.push(i)
        else grid.set(k, [i])
      }
    }
  }

  let touched = false
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i)
    const near = grid.get(key(Math.floor(x / CELL), Math.floor(z / CELL)))
    if (!near) continue
    const y0 = pos.getY(i)
    let bestCover = -1
    let lowest = Infinity
    for (let k = 0; k < near.length; k++) {
      const st = strips[near[k]]
      const [x0, z0, x1, z1] = st.bounds
      if (x < x0 - pad || x > x1 + pad || z < z0 - pad || z > z1 + pad) continue
      const c = st.coverAt(x, z)
      if (c <= 0) continue
      const y = st.sinkAt(x, z)
      if (y === null) continue
      // A DECK IS NOT A COVER. Being laterally inside the strip is not the same as having it over
      // your head: on a bridge the strip is the deck, five to twelve metres up, and the valley
      // floor below is in full view. Dropping those triangles punched a hole through the world.
      // A fill embankment never reaches maxLift — its blend is back on the DEM within seven metres.
      if (y - y0 > maxLift) continue
      if (c > bestCover) bestCover = c
      if (y < lowest) lowest = y
    }
    cover[i] = bestCover
    if (lowest < y0) { pos.setY(i, lowest); touched = true }
    if (bestCover > margin) touched = true
    if (budget && (i & 63) === 63) await budget.tick()
  }

  // a strip near a tile is not always over it: nothing sunk is nothing to send
  if (!touched) return
  dropTriangles(geo, (v) => cover[v] > margin)
  pos.needsUpdate = true
  sheetNormals(geo)
}

/**
 * The same normal pass as `BufferGeometry.computeVertexNormals`, yielding on a budget.
 *
 * One call on the site overview is about 100 ms. Sliced, it spreads across frames instead of
 * stopping the one that turned the mesh back on.
 */
export async function refreshNormals(geo: THREE.BufferGeometry, budget?: Budget, stop?: () => boolean): Promise<boolean> {
  const posAttr = geo.getAttribute('position') as THREE.BufferAttribute | undefined
  if (!posAttr) return false
  let normalAttr = geo.getAttribute('normal') as THREE.BufferAttribute | undefined
  if (!normalAttr || normalAttr.count !== posAttr.count) {
    normalAttr = new THREE.BufferAttribute(new Float32Array(posAttr.count * 3), 3)
    geo.setAttribute('normal', normalAttr)
  }
  const pos = posAttr.array as ArrayLike<number>
  const nor = normalAttr.array as Float32Array
  const pause = async () => {
    if (stop?.()) return true
    if (budget) await budget.tick()
    return stop?.() ?? false
  }
  for (let i = 0; i < nor.length; i++) {
    nor[i] = 0
    if (budget && (i & 65535) === 65535 && await pause()) return false
  }
  const index = geo.getIndex()
  const add = (ia: number, ib: number, ic: number) => {
    const abx = pos[ia] - pos[ib], aby = pos[ia + 1] - pos[ib + 1], abz = pos[ia + 2] - pos[ib + 2]
    const cbx = pos[ic] - pos[ib], cby = pos[ic + 1] - pos[ib + 1], cbz = pos[ic + 2] - pos[ib + 2]
    const nx = cby * abz - cbz * aby
    const ny = cbz * abx - cbx * abz
    const nz = cbx * aby - cby * abx
    nor[ia] += nx; nor[ia + 1] += ny; nor[ia + 2] += nz
    nor[ib] += nx; nor[ib + 1] += ny; nor[ib + 2] += nz
    nor[ic] += nx; nor[ic + 1] += ny; nor[ic + 2] += nz
  }
  if (index) {
    const idx = index.array
    for (let t = 0, n = 0; t < idx.length; t += 3, n++) {
      add(idx[t] * 3, idx[t + 1] * 3, idx[t + 2] * 3)
      if ((n & 4095) === 4095 && await pause()) return false
    }
  } else {
    for (let i = 0, n = 0; i < posAttr.count; i += 3, n++) {
      add(i * 3, (i + 1) * 3, (i + 2) * 3)
      if ((n & 4095) === 4095 && await pause()) return false
    }
  }
  for (let i = 0; i < nor.length; i += 3) {
    const x = nor[i], y = nor[i + 1], z = nor[i + 2]
    const len = Math.hypot(x, y, z)
    if (len > 0) { nor[i] = x / len; nor[i + 1] = y / len; nor[i + 2] = z / len }
    if (budget && (i & 65535) === 65535 && await pause()) return false
  }
  if (stop?.()) return false
  normalAttr.needsUpdate = true
  return true
}

/** One strip's worth of the above, for callers that have only one. */
export function sinkUnderStrip(
  geo: THREE.BufferGeometry,
  sinkTo: (x: number, z: number) => number | null,
  coverAt: (x: number, z: number) => number,
  margin = 9,
  maxLift = 3.5,
  bounds: [number, number, number, number] = [-Infinity, -Infinity, Infinity, Infinity],
) {
  void sinkUnderStrips(geo, [{ sinkAt: sinkTo, coverAt, bounds }], margin, maxLift)
}
