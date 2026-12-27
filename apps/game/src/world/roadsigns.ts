// The signs a road carries along itself: its limit, its number, what the next signal's street is
// called, and in the city which way it runs and where not to stop.
//
// Placed from the road's own centreline like the lamps (roadside.ts), on the right of whoever has to
// read them, facing them, clear of every pavement. All the art of a chunk is one mesh; the posts are
// instances with a collider the width of the post.
import * as THREE from 'three'
import { SignArt, signMaterial, signMetal } from '../visuals/signface'
import { hash01 } from '../visuals/pavement'
import { drain } from './budget'
import type { RoadsideEnv, RoadsideRoad } from './roadside'
import { routeRefs, signName, speedLimit } from './streetfacts'
import * as S from './signs'

export interface SignedRoad extends RoadsideRoad {
  name: string | null
  ref: string | null
  twoWay: boolean
  /** signalised junctions along it: where, and the name of the street that crosses */
  signals: { s: number; cross: string }[]
}
const ARTERIAL = new Set(['trunk', 'primary', 'secondary', 'tertiary'])
const NUMBERED = new Set(['motorway', 'trunk', 'primary', 'secondary'])

export type SignSpec =
  | { kind: 'speed'; mph: number }
  | { kind: 'route'; refs: ReturnType<typeof routeRefs> }
  | { kind: 'guide'; name: string }
  | { kind: 'oneway' }
  | { kind: 'nopark' }
export interface SignPlan { s: number; /** +1 for traffic running up the stations, −1 down */ way: 1 | -1; spec: SignSpec }

/** what a whole road is due, by station: pure, so chunks agree and a test can read it */
export function planSigns(r: Pick<SignedRoad, 'id' | 'len' | 'highway' | 'urban' | 'twoWay' | 'fact' | 'ref' | 'signals' | 'junctions'>): SignPlan[] {
  const out: SignPlan[] = []
  const hw = r.highway ?? ''
  if (/_link$|service|track/.test(hw)) return out
  const ways: (1 | -1)[] = r.twoWay ? [1, -1] : [1]
  const arterial = ARTERIAL.has(hw)
  const s = (way: 1 | -1, along: number) => (way > 0 ? along : r.len - along)
  const mph = speedLimit(r.fact, hw, r.urban)
  // a residential street posts its limit where you turn in, and only if it goes somewhere
  if (mph && r.len > (arterial ? 180 : 260)) for (const way of ways)
    for (let a = arterial ? 85 : 45; a < r.len - 40; a += r.urban ? 420 : arterial ? 650 : 1e9) out.push({ s: s(way, a), way, spec: { kind: 'speed', mph } })
  const refs = NUMBERED.has(hw) ? routeRefs(r.ref ?? r.fact?.ref) : []
  if (refs.length && r.len > 160) for (const way of ways)
    for (let a = 130; a < r.len - 40; a += 900) out.push({ s: s(way, a), way, spec: { kind: 'route', refs } })
  if (arterial && !r.urban) for (const x of r.signals) for (const way of ways) {
    const at = x.s - way * 125
    if (at > 20 && at < r.len - 20) out.push({ s: at, way, spec: { kind: 'guide', name: x.cross } })
  }
  if (r.urban && !r.twoWay) for (const j of r.junctions) if (j < r.len - 25) out.push({ s: j + 13, way: 1, spec: { kind: 'oneway' } })
  const banned = r.fact?.noParking?.length || (r.urban && /primary|secondary/.test(hw))
  if (banned) for (let a = 30 + 20 * hash01(r.id); a < r.len - 20; a += 58) for (const way of ways) out.push({ s: s(way, a), way, spec: { kind: 'nopark' } })
  return out
}

const CARDINAL = ['NORTH', 'EAST', 'SOUTH', 'WEST']
/** which way a route is signed: the compass quarter the traffic is running to */
export const cardinal = (dx: number, dz: number): string => CARDINAL[Math.round(((Math.atan2(dx, -dz) / (Math.PI / 2)) + 4)) % 4]

export const buildRoadSigns = (...a: Parameters<typeof buildRoadSignsSteps>): { group: THREE.Group; count: number } => drain(buildRoadSignsSteps(...a))
/** the same, giving way between one post and the next */
export function* buildRoadSignsSteps(r: SignedRoad, env: RoadsideEnv, s0: number, s1: number, taken: { near: (x: number, z: number, r: number) => boolean; add: (x: number, z: number) => void }): Generator<void, { group: THREE.Group; count: number }> {
  const group = new THREE.Group()
  group.name = 'roadsigns'
  const art = new SignArt()
  const posts: { x: number; y: number; z: number; ry: number; h: number }[] = []
  const low = r.urban ? 2.15 : 1.6 // the bottom of the lowest sign: a walk needs seven feet
  let count = 0
  for (const p of planSigns(r)) {
    if (p.s < s0 || p.s >= s1) continue
    yield
    for (const ds of [0, 4, -4, 8, -8, 13, -13]) {
      const t = p.s + ds
      if (t < 2 || t > r.len - 2 || env.skip?.(t)) continue
      const { pos, dir } = r.at(t)
      const l = Math.hypot(dir.x, dir.z) || 1
      const tx = (dir.x / l) * p.way, tz = (dir.z / l) * p.way // the way the reader is travelling
      const rx = -tz, rz = tx // the reader's right
      const o = r.off(t) * p.way + r.half(t) + (p.spec.kind === 'guide' ? 1.9 : r.kerbed ? 0.75 : 1.9)
      const x = pos.x + rx * o, z = pos.z + rz * o
      if (env.edge(x, z) < 0.5 || taken.near(x, z, 6) || env.lampNear(x, z, 1.5)) continue
      const y = env.ground(x, z)
      if (y === null || Math.abs(y - pos.y) > 3) continue
      let ry = Math.atan2(tx, tz) // −Z turned to face back down the traffic
      let top = low
      const stack = (draw: (v: number) => number, h: number) => { draw(top + h / 2); top += h + 0.03 }
      art.at(x, y, z, ry)
      const spec = p.spec
      if (spec.kind === 'speed') { const k = r.urban ? 1 : ARTERIAL.has(r.highway ?? '') ? 1.25 : 1; stack((v) => S.drawSpeed(art, v, spec.mph, k), 0.76 * k) }
      else if (spec.kind === 'route') {
        // two routes on one post: each its cardinal over its shield, the second above the first
        for (const ref of [...spec.refs].reverse()) {
          stack((v) => S.drawShield(art, v, ref, 1), 0.61)
          stack((v) => S.drawCardinal(art, v, cardinal(tx, tz), ref, 1), 0.3)
        }
      } else if (spec.kind === 'guide') {
        const name = signName(spec.name), w = S.guideWidth(name, 1)
        stack((v) => S.drawGuide(art, v, name, 1), 0.76)
        // a wide panel stands on two posts, a quarter in from each end
        for (const u of [-w * 0.3, w * 0.3]) posts.push({ x: x - Math.cos(ry) * u, y, z: z + Math.sin(ry) * u, ry, h: top - 0.1 })
      } else if (spec.kind === 'oneway') {
        // read from the cross street: the plate lies along this one, an arrow on each face
        ry += Math.PI / 2
        art.at(x, y, z, ry); const h = S.drawOneWay(art, top + 0.15, true, 1)
        art.at(x + Math.sin(ry) * 0.07, y, z + Math.cos(ry) * 0.07, ry + Math.PI); S.drawOneWay(art, top + 0.15, false, 1)
        top += h
      } else stack((v) => S.drawNoParking(art, v, 1), 0.46)
      if (spec.kind !== 'guide') posts.push({ x, y, z, ry, h: top })
      taken.add(x, z)
      count++
      break
    }
  }
  if (art.empty) return { group, count }
  yield
  const face = new THREE.Mesh(art.faceGeometry(), signMaterial())
  face.name = 'roadsigns:face'
  const plates = new THREE.Mesh(art.metalGeometry(), signMetal())
  plates.name = 'roadsigns:plates'
  plates.castShadow = true
  face.receiveShadow = plates.receiveShadow = true
  const im = new THREE.InstancedMesh(postGeometry(), signMetal(), posts.length)
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0)
  posts.forEach((p, i) => im.setMatrixAt(i, m.compose(new THREE.Vector3(p.x, p.y, p.z), q.setFromAxisAngle(up, p.ry), new THREE.Vector3(1, p.h, 1))))
  im.computeBoundingSphere()
  im.name = 'furniture:sign:post'
  im.castShadow = true
  group.add(face, plates, im)
  return { group, count }
}
let postGeo: THREE.BufferGeometry | null = null
/** a metre of square tube; an instance stretches it */
function postGeometry(): THREE.BufferGeometry { return (postGeo ??= new SignArt().post(0, 0, 1, 0.05).metalGeometry()) }
