// The car most people drive: the bodies that stand parked at the kerb (world/parkedcars.ts), on the move, for
// every road whose level names no cars of its own. Finer near the eye than a parked one, on wheels that turn,
// with lamps that say what the driver is doing.
import * as THREE from 'three'
import { steadyBulb, steadyLamp } from '../../visuals/steadylamp'
import { carGeometry, carKind, carLamps, carMaterial, carWheels, underneath } from '../../world/parkedcars'
import type { CarSpec } from '../../world/carloft'
import { defaultVehicle, type VehicleDoc } from '../vehicle/vehicles'

/** the detail of the body, and how far off it gives way to the next */
const LEVELS: [detail: number, m: number][] = [[0.65, 22], [0.35, 60], [0.2, 150], [0.05, Infinity]]
/** the levels that have their wheels apart, to turn */
const ROLLING = 2

const lamp = (r: number, g: number, b: number, k: number) => {
  const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(r * k, g * k, b * k), polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })
  m.name = 'traffic-lamp'
  steadyBulb(m)
  return m
}
const HEAD = lamp(1, 0.93, 0.78, 5), RUNNING = lamp(1, 0.02, 0.01, 0.7), BRAKE = lamp(1, 0.012, 0.006, 2.6), AMBER = lamp(1, 0.3, 0.01, 2.6)

interface Rig { body: THREE.Mesh; front: THREE.Mesh; rear: THREE.Mesh; shade: THREE.Mesh; head: THREE.Mesh; tail: THREE.Mesh; left: THREE.Mesh; right: THREE.Mesh }
interface Kind { levels: THREE.BufferGeometry[]; wheelR: number; spec: CarSpec }
const kinds = new Map<string, Kind>()
const made = new Map<string, { object: THREE.Object3D; doc: VehicleDoc }>()

/** one of them, as a model to clone: kind and paint as they are sold */
export function streetCar(rand: () => number): { object: THREE.Object3D; doc: VehicleDoc } {
  const { kind, paint, spec } = carKind(rand(), rand())
  return streetCarOf(kind, paint, spec)
}
/** the same for one that is known: a parked car that is driven, or thrown, out of its place */
export function streetCarOf(kind: number, paint: number, spec: CarSpec): { object: THREE.Object3D; doc: VehicleDoc } {
  const key = `${kind}|${paint}`
  let m = made.get(key)
  if (m) return m
  const levels = LEVELS.map(([d], i) => carGeometry(kind, d, paint, i >= ROLLING))
  kinds.set(key, { levels, wheelR: spec.wheelR, spec })
  const object = new THREE.Group()
  object.userData.streetCar = key
  const mat = carMaterial()
  const add = (name: string, g: THREE.BufferGeometry, mt: THREE.Material, solid: boolean) => {
    const o = new THREE.Mesh(g, mt)
    o.name = `traffic-car:${name}`
    o.castShadow = o.receiveShadow = solid
    if (!solid) o.userData.casts = false
    object.add(o)
    return o
  }
  add('body', levels[1], mat, true)
  const wheels = carWheels(kind)
  add('front', wheels, mat, true).position.set(spec.axleF, spec.wheelR, 0)
  add('rear', wheels, mat, true).position.set(spec.axleR, spec.wheelR, 0)
  const [plane, dark] = underneath()
  add('shade', plane, dark, false).renderOrder = 2
  const l = carLamps(kind)
  for (const g of Object.values(l)) steadyLamp(g)
  add('head', l.head, HEAD, false).visible = false
  add('tail', l.tail, RUNNING, false).visible = false
  add('left', l.left, AMBER, false).visible = false
  add('right', l.right, AMBER, false).visible = false
  const doc = defaultVehicle('traffic')
  doc.spec = { ...doc.spec, length: spec.halfL * 2, width: spec.halfW * 2, height: spec.roofY }
  made.set(key, (m = { object, doc }))
  return m
}

const rigs = new WeakMap<THREE.Object3D, Rig>()
export const isStreetCar = (o: THREE.Object3D): boolean => !!o.userData.streetCar
/** which everyday car a model is: its kind, paint and measures; null for any other model */
export function streetCarKey(o: THREE.Object3D): { kind: number; paint: number; spec: CarSpec } | null {
  const key = o.userData.streetCar as string | undefined, k = key ? kinds.get(key) : undefined
  if (!key || !k) return null
  const [kind, paint] = key.split('|').map(Number)
  return { kind, paint, spec: k.spec }
}

export interface Doing { dist2: number; speed: number; dt: number; braking: boolean; signal: -1 | 0 | 1; hazards: boolean; night: number; time: number; loose: boolean }

/** once a frame for a car in view */
export function driveStreetCar(o: THREE.Object3D, d: Doing): void {
  const kind = kinds.get(o.userData.streetCar as string)
  if (!kind) return
  let r = rigs.get(o)
  if (!r) {
    const by = (n: string) => o.children.find((c) => c.name === `traffic-car:${n}`) as THREE.Mesh
    rigs.set(o, (r = { body: by('body'), front: by('front'), rear: by('rear'), shade: by('shade'), head: by('head'), tail: by('tail'), left: by('left'), right: by('right') }))
  }
  const was = kind.levels.indexOf(r.body.geometry)
  // a dented body keeps its dents, at the detail it was hit in
  if (was >= 0) {
    const m = Math.sqrt(d.dist2)
    let l = 0
    // a level is kept a little past its end, so a car keeping pace does not flicker between two
    while (m > LEVELS[l][1] * (was <= l ? 1.12 : 1)) l++
    if (l !== was) r.body.geometry = kind.levels[l]
    r.front.visible = r.rear.visible = l < ROLLING
  }
  if (r.front.visible && !d.loose) r.front.rotation.z = r.rear.rotation.z = (r.rear.rotation.z - (d.speed * d.dt) / kind.wheelR) % (Math.PI * 2)
  r.shade.visible = !d.loose && d.dist2 < 150 * 150
  const seen = d.dist2 < 400 * 400
  r.head.visible = seen && !d.loose && d.night > 0.08
  r.tail.visible = seen && !d.loose && (d.braking || d.night > 0.08)
  r.tail.material = d.braking ? BRAKE : RUNNING
  // each on a flasher of its own
  const blink = seen && (d.time * 1.4 + (o.id % 7) / 7) % 1 < 0.5
  r.left.visible = blink && (d.hazards || (!d.loose && d.signal < 0))
  r.right.visible = blink && (d.hazards || (!d.loose && d.signal > 0))
}
