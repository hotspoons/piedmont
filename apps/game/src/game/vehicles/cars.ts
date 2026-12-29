// A vehicle on the car model as something to drive, park or put in the traffic: its document, its body and its lamps.
import * as THREE from 'three'
import type { LampPlace } from '../modes/registry'
import { streetCarOf } from '../traffic/streetcar'
import { carKind } from '../../world/parkedcars'
import type { VehicleDoc } from '../vehicle/vehicles'
import { DEFAULT_PAINT, drawVehicle, inPaint, type Moved } from './figure'
import type { Vehicle } from './registry'

export interface CarBody {
  doc: VehicleDoc
  /** the body, or null: the car the engine draws when there is no other */
  object: THREE.Object3D | null
  /** it has lamps of its own drawn on it, and does not want the engine's */
  ownLamps: boolean
  lamps: LampPlace | null
  /** turns its wheels, once a frame; absent for what turns them itself */
  move?: (s: Moved, dt: number) => void
  ready: Promise<void>
}

/** where in KINDS each of the street's bodies is (world/parkedcars.ts), as the share that finds it */
const LOFT = { sedan: 0.2, suv: 0.7, coupe: 0.97, pickup: 1.5, van: 2.5 } as const

/** `n`: which of its paints, 0 the one it has by itself */
export function carBody(one: Vehicle, n = 0): CarBody {
  const v = inPaint(one, n), paint = v.def.paints?.[0], doc = structuredClone(v.doc!), d = v.def, m = d.model, { length: l, width: w } = d.size
  const base = { doc, ready: Promise.resolve() }
  const own = d.lamps?.head && d.lamps.tail ? { head: d.lamps.head, tail: d.lamps.tail, noRed: d.lamps.noRed } : null
  const lamps = own ?? { head: [l / 2 - 0.12, 0.45 + d.size.height * 0.17, w * 0.33] as const, tail: [-l / 2 + 0.05, 0.5 + d.size.height * 0.17, w * 0.33] as const }
  const loft = m?.loft ?? (m?.parts || m?.gltf || d.class !== 'car' ? null : 'sedan')
  if (loft === 'hero') return { ...base, object: null, ownLamps: false, lamps: own }
  if (loft) {
    // one of the street's bodies, stretched to the size this one says it has
    const { kind, spec } = carKind(LOFT[loft], 0), s = streetCarOf(kind, parseInt((paint ?? DEFAULT_PAINT).slice(1), 16), spec)
    const object = s.object.clone(true), x = l / (spec.halfL * 2), y = d.size.height / spec.roofY, z = w / (spec.halfW * 2)
    // piece by piece: a wheel that is stretched is no longer round
    const round = (doc.spec.wheelRadius ?? spec.wheelR * y) / spec.wheelR
    for (const o of object.children) if (/:(front|rear)$/.test(o.name)) { o.scale.set(round, round, z); o.position.set(o.position.x * x, spec.wheelR * round, 0) } else o.scale.set(x, y, z)
    Object.assign(object.userData, { vehicle: v.id, paint: n })
    return { ...base, object, ownLamps: true, lamps }
  }
  const drawn = drawVehicle(v)
  Object.assign(drawn.root.userData, { vehicle: v.id, paint: n })
  return { ...base, object: drawn.root, ownLamps: true, lamps, move: (s, dt) => drawn.move(s, dt), ready: drawn.ready }
}
