// What stands along a road's own edge: lamps on every lit street, and the timber poles of a suburb.
//
// Built with the road, one chunk at a time, from its own centreline, so a pole is always beside the
// asphalt that was drawn. The map comes first: a mapped lamp keeps the generated ones away, `lit=no`
// is believed, and a road in open country with no tag at all gets none.
//
//   a city street          a Washington globe every 20 m, sides taking turns, so 40 m apart on each; a wide one gets cobra heads
//   a suburban arterial    timber poles down one side with their wires, a sodium cobra on every other
//   a subdivision street   one lantern at each corner, a letter box where a drive comes out
//
// Every lamp is a drawn luminaire AND an entry in visuals/lightgrid.ts at the same point. The glass
// glows with the windows' night level, the light with the grid's; both follow the same night.
import { noSnow, rained } from '../visuals/settled'
import * as THREE from 'three'
import { steady, steadyLamp } from '../visuals/steadylamp'
import { upkeep } from '../visuals/upkeep'
import { windowUniforms } from '../visuals/windows'
import type { Lamp } from '../visuals/lightgrid'
import type { StreetFact } from './streetfacts'
import { kitShape } from './streetkit'
import { hash01 } from '../visuals/pavement'
import { drain } from './budget'

type LampKind = 'globe' | 'cobra' | 'lantern' | 'arm'
export interface RoadsideRoad {
  id: string
  at: (s: number) => { pos: THREE.Vector3; dir: THREE.Vector3 }
  len: number
  half: (s: number) => number
  off: (s: number) => number
  highway: string | null
  urban: boolean
  kerbed: boolean
  fact?: StreetFact
  /** metres along the road where it meets another */
  junctions: number[]
}
export interface RoadsideEnv {
  ground: (x: number, z: number) => number | null
  /** signed distance to the nearest pavement of any kind, driveways too */
  edge: (x: number, z: number) => number
  /** is this downtown, where the wires run under the street? */
  city: (x: number, z: number) => boolean
  /** do tall buildings stand about this point? The wires go under well before the last of them */
  downtown?: (x: number, z: number) => boolean
  /** is this ground part of a town (a built-up landuse polygon, or beside one)? */
  town: (x: number, z: number) => boolean
  /** a mapped or already standing lamp within r */
  lampNear: (x: number, z: number, r: number) => boolean
  addLamp: (x: number, z: number) => void
  /** a mapped power pole within r */
  poleNear: (x: number, z: number, r: number) => boolean
  /** a mapped bin, hydrant, rack, bench or stop within r */
  kitNear?: (x: number, z: number, r: number) => boolean
  /** a hydrant of our own went in here: no parking in front of it */
  addHydrant?: (x: number, z: number) => void
  skip?: (s: number) => boolean
}

const ARTERIAL = new Set(['trunk', 'primary', 'secondary', 'tertiary'])
const LOCAL = new Set(['residential', 'living_street', 'unclassified'])
export const LAMP_GAP = { globe: 20, cobra: 30, arterial: 45 } as const
const POLE_GAP = 42

/** which lamps a road is due, before anyone looks at the ground */
export function lampPlan(r: Pick<RoadsideRoad, 'highway' | 'urban' | 'fact'>, half: number): { kind: LampKind; gap: number } | 'corners' | null {
  const hw = r.highway ?? ''
  if (r.fact?.lit === false || /_link$|motorway|service|track/.test(hw)) return null
  if (r.urban) return half > 7.5 ? { kind: 'cobra', gap: LAMP_GAP.cobra } : { kind: 'globe', gap: LAMP_GAP.globe }
  if (ARTERIAL.has(hw)) return { kind: 'cobra', gap: LAMP_GAP.arterial }
  if (LOCAL.has(hw)) return 'corners'
  return null
}

// --- shapes: an arm reaches along +X, a post stands at the origin -------------------------------------
const paint = (g: THREE.BufferGeometry, c: readonly number[]): THREE.BufferGeometry => {
  const n = g.getAttribute('position').count
  g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: n * 3 }, (_, i) => c[i % 3]), 3))
  return g
}
export function join(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], col: number[] = [], idx: number[] = []
  for (const g of list) {
    const base = pos.length / 3
    pos.push(...(g.getAttribute('position').array as Float32Array)); nor.push(...(g.getAttribute('normal').array as Float32Array)); col.push(...(g.getAttribute('color').array as Float32Array))
    const ix = g.index
    if (ix) for (let i = 0; i < ix.count; i++) idx.push(base + ix.getX(i))
    else for (let i = 0; i < g.getAttribute('position').count; i++) idx.push(base + i)
  }
  const out = new THREE.BufferGeometry()
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  out.setIndex(idx)
  return out
}
export const cyl = (r0: number, r1: number, y0: number, y1: number, c: readonly number[], n = 10, x = 0, z = 0) => {
  const g = new THREE.CylinderGeometry(r1, r0, y1 - y0, n, 1)
  g.translate(x, (y0 + y1) / 2, z)
  return paint(g, c)
}
export const box = (w: number, h: number, d: number, x: number, y: number, z: number, c: readonly number[], tilt = 0) => {
  const g = new THREE.BoxGeometry(w, h, d)
  if (tilt) g.rotateZ(tilt)
  g.translate(x, y, z)
  return paint(g, c)
}
/** a pipe bent through a few points */
const pipe = (pts: [number, number][], r: number, c: readonly number[]) => {
  const curve = new THREE.CatmullRomCurve3(pts.map(([x, y]) => new THREE.Vector3(x, y, 0)))
  return paint(new THREE.TubeGeometry(curve, 8, r, 6, false), c)
}
const STEEL = [0.3, 0.305, 0.31], IRON = [0.02, 0.022, 0.022], WOOD = [0.115, 0.082, 0.056], WOOD_DARK = [0.075, 0.055, 0.04], PORCELAIN = [0.19, 0.17, 0.16], CAN = [0.27, 0.28, 0.285]
const LED = [1, 0.9, 0.74], SODIUM = [1, 0.56, 0.2], WARM = [1, 0.8, 0.52]

const COBRA_Y = 8.9, COBRA_X = 2.5, ARM_Y = 7.6, ARM_X = 2.3
/** the head: a flat housing with the glass under it */
const cobraHead = (x: number, y: number) => join([box(0.62, 0.1, 0.26, x + 0.2, y, 0, CAN, 0.05), box(0.2, 0.08, 0.14, x - 0.16, y - 0.01, 0, CAN, 0.05)])
const cobraGlass = (x: number, y: number, c: readonly number[]) => box(0.42, 0.03, 0.2, x + 0.26, y - 0.062, 0, c, 0.05)

interface Shape { solid: THREE.BufferGeometry; glass: THREE.BufferGeometry; lamp: Omit<Lamp, 'x' | 'y' | 'z'>; x: number; y: number }
let shapes: Record<LampKind, Shape> | null = null
function lampShapes(): Record<LampKind, Shape> {
  if (shapes) return shapes
  const down = { dx: 0, dy: -1, dz: 0, cosInner: 0.5, cosOuter: 0.13 }
  const globe = new THREE.SphereGeometry(0.22, 14, 10); globe.scale(1, 1.25, 1); globe.translate(0, 4.32, 0)
  shapes = {
    // the Washington globe: a fluted iron post on a stepped base, an opal acorn, a finial
    globe: {
      solid: join([cyl(0.23, 0.23, 0, 0.14, IRON, 12), cyl(0.19, 0.13, 0.14, 0.62, IRON, 12), cyl(0.088, 0.062, 0.62, 3.72, IRON, 10), cyl(0.1, 0.1, 3.3, 3.36, IRON), cyl(0.07, 0.17, 3.72, 4.0, IRON, 12), cyl(0.17, 0.17, 4.0, 4.05, IRON, 12), cyl(0.07, 0.015, 4.58, 4.76, IRON, 8)]),
      glass: paint(globe, WARM), lamp: { r: 72, g: 57, b: 38, range: 26 }, x: 0, y: 4.32,
    },
    cobra: {
      solid: join([cyl(0.2, 0.2, 0, 0.12, STEEL, 8), cyl(0.12, 0.07, 0.12, 8.3, STEEL), pipe([[0, 8.2], [0.25, 8.62], [1.1, 8.86], [COBRA_X, COBRA_Y]], 0.035, STEEL), cobraHead(COBRA_X, COBRA_Y)]),
      glass: cobraGlass(COBRA_X, COBRA_Y, LED), lamp: { r: 90, g: 80, b: 66, range: 26, ...down }, x: COBRA_X + 0.26, y: COBRA_Y - 0.12,
    },
    // a subdivision's post-top: a four-sided lantern under a hipped cap
    lantern: {
      solid: join([cyl(0.09, 0.09, 0, 0.5, IRON, 8), cyl(0.045, 0.04, 0.5, 3.2, IRON, 8), box(0.24, 0.03, 0.24, 0, 3.22, 0, IRON), cyl(0.24, 0.04, 3.6, 3.78, IRON, 4), ...[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => box(0.018, 0.38, 0.018, a * 0.125, 3.42, b * 0.125, IRON))]),
      glass: box(0.2, 0.34, 0.2, 0, 3.41, 0, WARM), lamp: { r: 34, g: 26, b: 16, range: 18 }, x: 0, y: 3.41,
    },
    // the utility's own cobra, on a bracket off a timber pole; the pole is drawn by polesOf
    arm: {
      solid: join([pipe([[0.12, ARM_Y - 0.75], [0.6, ARM_Y - 0.25], [1.4, ARM_Y - 0.02], [ARM_X, ARM_Y]], 0.028, STEEL), box(0.02, 0.5, 0.12, 0.14, ARM_Y - 0.72, 0, STEEL), cobraHead(ARM_X, ARM_Y)]),
      glass: cobraGlass(ARM_X, ARM_Y, SODIUM), lamp: { r: 120, g: 75, b: 35, range: 25, ...down }, x: ARM_X + 0.26, y: ARM_Y - 0.12,
    },
  }
  for (const s of Object.values(shapes)) steadyLamp(s.glass)
  return shapes
}

const POLE_H = 10.6, CROSS_Y = 9.9, PHASES = [-1.05, 0.35, 1.05]
let poleGeo: THREE.BufferGeometry | null = null, canGeo: THREE.BufferGeometry | null = null
/** a creosoted trunk, a crossarm on two braces, three insulators and the neutral's spool; the arm lies along X */
export function utilityPole(): THREE.BufferGeometry {
  if (poleGeo) return poleGeo
  const brace = (s: number) => { const g = new THREE.BoxGeometry(0.72, 0.035, 0.012); g.rotateZ(s * 0.72); g.translate(s * 0.33, CROSS_Y - 0.28, 0.11); return paint(g, STEEL) }
  poleGeo = join([
    cyl(0.17, 0.115, 0, POLE_H, WOOD, 9), box(2.44, 0.12, 0.1, 0, CROSS_Y, 0.15, WOOD_DARK), brace(1), brace(-1),
    ...PHASES.map((x) => cyl(0.045, 0.03, CROSS_Y + 0.06, CROSS_Y + 0.24, PORCELAIN, 7, x, 0.15)),
    cyl(0.04, 0.04, 8.55, 8.67, PORCELAIN, 7, 0.17, 0), box(0.05, 1.1, 0.03, 0.16, 0.9, 0, [0.5, 0.42, 0.02]),
  ])
  return poleGeo
}
function transformer(): THREE.BufferGeometry {
  return (canGeo ??= join([cyl(0.24, 0.24, 7.95, 8.85, CAN, 12, -0.42, 0), cyl(0.25, 0.12, 8.85, 8.95, CAN, 12, -0.42, 0), cyl(0.04, 0.03, 8.95, 9.2, PORCELAIN, 6, -0.5, 0), box(0.2, 0.5, 0.06, -0.18, 8.4, 0, STEEL)]))
}

let boxGeo: THREE.BufferGeometry | null = null
/** a kerbside letter box on its timber post, the door toward the road (+X), the flag down */
function letterBox(): THREE.BufferGeometry {
  if (boxGeo) return boxGeo
  const top = new THREE.CylinderGeometry(0.085, 0.085, 0.48, 12, 1, false, 0, Math.PI)
  top.rotateX(Math.PI / 2); top.rotateZ(Math.PI / 2); top.rotateY(Math.PI / 2)
  top.translate(0.1, 1.17, 0)
  boxGeo = join([
    box(0.09, 1.02, 0.09, 0, 0.51, 0, WOOD), box(0.42, 0.04, 0.14, 0.08, 1.03, 0, WOOD), box(0.48, 0.12, 0.17, 0.1, 1.11, 0, CAN), paint(top, CAN),
    box(0.012, 0.13, 0.13, 0.345, 1.12, 0, STEEL), box(0.03, 0.02, 0.05, 0.36, 1.18, 0, IRON), box(0.16, 0.025, 0.008, 0.02, 1.15, 0.09, [0.45, 0.03, 0.02]),
  ])
  return boxGeo
}
const NEWS_TINTS = [[0.75, 0.05, 0.04], [0.04, 0.12, 0.5], [0.85, 0.6, 0.03], [0.9, 0.9, 0.9], [0.05, 0.3, 0.12]]
const BOX_TINTS = [[1, 1, 1], [0.09, 0.09, 0.1], [0.09, 0.09, 0.1], [2.2, 2.2, 2.1]]

let solidMat: THREE.MeshStandardMaterial | null = null, glassMat: THREE.MeshStandardMaterial | null = null, wireMat: THREE.LineBasicMaterial | null = null
export const solidMaterial = () => (solidMat ??= upkeep(rained(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.15 })), 'thing'))
/** glass that is grey by day and burns in its own colour at night */
export function glassMaterial(): THREE.MeshStandardMaterial {
  if (glassMat) return glassMat
  glassMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0, emissive: 0xffffff, emissiveIntensity: 9 })
  glassMat.onBeforeCompile = (s) => {
    noSnow(s)
    steady(s)
    s.uniforms.uWindowNight = windowUniforms.uWindowNight
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uWindowNight;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= vColor.rgb * uWindowNight * vLampShare;')
  }
  glassMat.customProgramCacheKey = () => 'roadside-glass'
  return glassMat
}

/** the mapped lamps stand as the same globe (streetkit.ts) */
export const globeLamp = () => lampShapes().globe

interface Spot { x: number; y: number; z: number; ry: number; s: number }
export interface Roadside { group: THREE.Group; lamps: Lamp[]; counts: { lamps: number; poles: number; boxes: number } }

/** Everything due along [s0, s1) of a road. */
export const buildRoadside = (...a: Parameters<typeof buildRoadsideSteps>): Roadside => drain(buildRoadsideSteps(...a))
/** the same, giving way between one post, rack or few metres of verge and the next */
export function* buildRoadsideSteps(r: RoadsideRoad, env: RoadsideEnv, s0: number, s1: number): Generator<void, Roadside> {
  const group = new THREE.Group()
  group.name = 'roadside'
  const lamps: Lamp[] = []
  /** a place `back` metres off the pavement's edge on one side, its arm turned to the road; nudged along if a drive is in the way */
  const stand = (s: number, side: number, back: number, clear: number): Spot | null => {
    for (const ds of [0, 3, -3, 6, -6, 9, -9]) {
      const t = s + ds
      if (t < 1 || t > r.len - 1 || env.skip?.(t)) continue
      const { pos, dir } = r.at(t)
      const l = Math.hypot(dir.x, dir.z) || 1
      const rx = -dir.z / l, rz = dir.x / l
      const o = r.off(t) + side * (r.half(t) + back)
      const x = pos.x + rx * o, z = pos.z + rz * o
      if (env.edge(x, z) < clear) continue
      const y = env.ground(x, z)
      if (y === null || Math.abs(y - pos.y) > 3) continue
      return { x, y, z, s: t, ry: Math.atan2(rz * side, -rx * side) }
    }
    return null
  }
  const spots: Partial<Record<LampKind, Spot[]>> = {}
  const light = (kind: LampKind, p: Spot | null, apart: number): boolean => {
    if (!p || env.lampNear(p.x, p.z, apart)) return false
    env.addLamp(p.x, p.z)
    ;(spots[kind] ??= []).push(p)
    const h = lampShapes()[kind]
    lamps.push({ x: p.x + Math.cos(p.ry) * h.x, y: p.y + h.y, z: p.z - Math.sin(p.ry) * h.x, ...h.lamp })
    return true
  }
  const each = function* (gap: number, phase: number, f: (s: number, n: number) => void): Generator<void, void> {
    for (let n = Math.ceil((s0 - phase) / gap); n * gap + phase < s1; n++) { f(n * gap + phase, n); yield }
  }
  const mid = r.at(Math.min(r.len, Math.max(0, (s0 + s1) / 2))).pos
  const town = r.urban || r.fact?.lit === true || env.town(mid.x, mid.z)
  const plan = town ? lampPlan(r, r.half((s0 + s1) / 2)) : null
  const seed = hash01(r.id)
  const back = r.kerbed ? 0.65 : 2.2

  // --- timber poles, down one side of a suburban arterial, and their wires ---
  const poles: Spot[] = [], cans: Spot[] = []
  // a slip road, the leg of a traffic circle and the circle itself are strung by the road they belong to
  const wired = r.len > 2 * POLE_GAP && !r.urban && ARTERIAL.has(r.highway ?? '') && r.highway !== 'trunk' && !env.city(mid.x, mid.z)
    && ![-400, -200, 0, 200, 400].some((d) => { const p = r.at(Math.min(r.len, Math.max(0, (s0 + s1) / 2 + d))).pos; return env.downtown?.(p.x, p.z) })
    && ![[250, 0], [-250, 0], [0, 250], [0, -250]].some(([a, b]) => env.downtown?.(mid.x + a, mid.z + b))
  if (wired) {
    const side = seed < 0.5 ? -1 : 1
    const place = (n: number) => {
      const p = stand(n * POLE_GAP + 12, side, Math.max(back, 1.6), 1.1)
      return p && !env.poleNear(p.x, p.z, 12) ? p : null
    }
    const wire: number[] = []
    yield* each(POLE_GAP, 12, (_s, n) => {
      const p = place(n)
      if (!p) return
      poles.push(p)
      if (hash01(`${r.id}:can:${n}`) < 0.22) cans.push(p)
      if (plan && n % 2 === 0) light('arm', p, 30)
      const q = place(n + 1)
      if (!q) return
      // three phases on the crossarm, the neutral on its spool, and the thick telephone cable below
      const span = Math.hypot(q.x - p.x, q.z - p.z)
      const run = (x: number, zOff: number, h: number, sag: number) => {
        const end = (e: Spot) => [e.x + Math.cos(e.ry) * x + Math.sin(e.ry) * zOff, e.y + h, e.z - Math.sin(e.ry) * x + Math.cos(e.ry) * zOff]
        const a = end(p), b = end(q), N = 10
        for (let i = 0; i < N; i++) for (const t of [i / N, (i + 1) / N]) wire.push(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - 4 * sag * t * (1 - t), a[2] + (b[2] - a[2]) * t)
      }
      for (const x of PHASES) run(x, 0.15, CROSS_Y + 0.24, span * 0.014)
      run(0.2, 0, 8.61, span * 0.02)
      for (const d of [0, 0.03, 0.06]) run(0.17, 0, 6.2 + d, span * 0.028)
    })
    if (wire.length) {
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.Float32BufferAttribute(wire, 3))
      wireMat ??= new THREE.LineBasicMaterial({ color: 0x0b0c0e, transparent: true, opacity: 0.8 })
      const m = new THREE.LineSegments(g, wireMat)
      m.name = 'roadside:wires'
      group.add(m)
    }
  }

  // --- lamps of their own ---
  if (plan === 'corners') {
    for (const s of r.junctions) {
      if (s < s0 || s >= s1 && !(s1 >= r.len && s <= r.len)) continue
      // a street that ends here has its corner behind it; one that runs through, a little way on
      const at = s > r.len - 14 ? s - 12 : s + 12
      light('lantern', stand(at, hash01(`${r.id}:${Math.round(s)}`) < 0.5 ? -1 : 1, 0.75, 0.5), 32)
      yield
    }
  } else if (plan && !(wired && poles.length)) {
    yield* each(plan.gap, plan.gap * (0.3 + 0.4 * seed), (s, n) => light(plan.kind, stand(s, n % 2 ? 1 : -1, back, 0.45), plan.gap * 0.55))
  }

  // --- what a downtown kerb collects: a bin near each corner, hydrants, racks, newspaper boxes ---
  const kit = new Map<string, Spot[]>()
  if (r.urban && !/_link$|motorway|trunk|service/.test(r.highway ?? '')) {
    const put = (shape: string, s: number, side: number, apart: number) => {
      // the corner belongs to the signal masts, the ramps and the people waiting
      if (r.junctions.some((j) => Math.abs(j - s) < 18)) return
      const p = stand(s, side, 0.85, 0.6)
      if (!p || env.kitNear?.(p.x, p.z, apart) || env.lampNear(p.x, p.z, 1.6)) return
      // the kit faces -Z; a stand's own yaw points +X at the road
      if (shape === 'hydrant') env.addHydrant?.(p.x, p.z)
      ;(kit.get(shape) ?? kit.set(shape, []).get(shape)!).push({ ...p, ry: p.ry - Math.PI / 2 })
    }
    yield* each(38, 9 + 20 * seed, (s, n) => {
      const h = hash01(`${r.id}:kit:${n}`), side = n % 2 ? 1 : -1
      if (h < 0.34) put('bin', s, side, 14)
      else if (h < 0.52) put('hydrant', s, side, 60)
      else if (h < 0.74) for (const d of [0, 1.1, 2.2]) put('bike_rack', s + d, side, 10)
      else if (h < 0.9) for (const d of [0, 0.56, 1.12, 1.68].slice(0, 2 + Math.floor(h * 100) % 3)) put('newsbox', s + d, side, 8)
    })
  }

  // --- a letter box where a drive comes out onto a subdivision's street ---
  const boxes: Spot[] = []
  if (town && !r.urban && LOCAL.has(r.highway ?? '')) {
    for (const side of [-1, 1]) {
      let from = -1
      for (let s = Math.max(1, s0 - 9), k = 0; s < Math.min(r.len - 1, s1); s++) {
        if (k++ % 8 === 7) yield
        const { pos, dir } = r.at(s)
        const l = Math.hypot(dir.x, dir.z) || 1, o = r.off(s) + side * (r.half(s) + 2)
        const paved = env.edge(pos.x - (dir.z / l) * o, pos.z + (dir.x / l) * o) < 0
        if (paved && from < 0) from = s
        if (paved || from < 0) continue
        // a drive is two to eight metres of pavement across the verge; wider is a street
        const wide = s - from
        const drive = wide >= 2 && wide <= 8 && from > Math.max(1, s0 - 9) && s >= s0 && !r.junctions.some((j) => Math.abs(j - s) < 14)
        from = -1
        if (!drive || hash01(`${r.id}:box:${side}:${s}`) > 0.85) continue
        const p = stand(s + 0.8, side, 0.35, 0.3)
        if (p) boxes.push(p)
      }
    }
  }

  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1), v = new THREE.Vector3()
  const many = (geo: THREE.BufferGeometry, mat: THREE.Material, at: Spot[], name: string, shadow: boolean, tints?: number[][]) => {
    if (!at.length) return
    const im = new THREE.InstancedMesh(geo, mat, at.length)
    at.forEach((p, i) => im.setMatrixAt(i, m4.compose(v.set(p.x, p.y, p.z), q.setFromAxisAngle(up, p.ry), one)))
    if (tints) at.forEach((p, i) => { const c = tints[Math.floor(hash01(`${r.id}:${p.s}:tint`) * tints.length)]; im.setColorAt(i, new THREE.Color(c[0], c[1], c[2])) })
    im.instanceMatrix.needsUpdate = true
    im.computeBoundingSphere()
    im.name = name
    im.castShadow = shadow
    im.receiveShadow = shadow
    group.add(im)
  }
  for (const kind of Object.keys(spots) as LampKind[]) {
    yield
    const h = lampShapes()[kind]
    // an arm on a timber pole is no obstacle of its own; the pole under it is
    many(h.solid, solidMaterial(), spots[kind]!, kind === 'arm' ? 'roadside:arm:face' : `furniture:lamp:${kind}`, true)
    many(h.glass, glassMaterial(), spots[kind]!, `furniture:lamp:${kind}:lens`, false)
  }
  many(utilityPole(), solidMaterial(), poles, 'furniture:utility', true)
  many(transformer(), solidMaterial(), cans, 'roadside:can:face', true)
  for (const [shape, at] of kit) many(kitShape(shape), solidMaterial(), at, `furniture:kit:${shape}`, true, shape === 'newsbox' ? NEWS_TINTS : undefined)
  many(letterBox(), solidMaterial(), boxes, 'furniture:letterbox', true, BOX_TINTS)
  return { group, lamps, counts: { lamps: lamps.length, poles: poles.length, boxes: boxes.length } }
}
