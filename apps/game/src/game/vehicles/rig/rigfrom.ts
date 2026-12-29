// From the wheels of a model to a vehicle that drives: an ordinary vehicle file, every number of which can be changed
// afterwards. Nothing in it is measured but the places and sizes of the wheels and the body; the rest is what a
// vehicle of that sort and size usually has, and `why` says so.
//
// Arithmetic only: the editor and the world editor service call the same function with the same file.
import type { VehicleDef } from '../def.ts'
import { type Rig, type RigAxle, armsFor } from './arms.ts'
import type { Found, FoundWheel, Layout } from './findwheels.ts'
import { type V3, clamp } from './model.ts'

export interface RigOpts {
  id: string
  name: string
  /** `asset:<id>`, or the file itself as a data: address */
  gltf: string
  layout?: Layout
  /** 0 soft and high, 1 stiff and low; 0.5 is an everyday one */
  firm?: number
  mass?: number
  mesh?: 'finished' | 'raw'
}
export interface RigResult { def: VehicleDef; /** what was assumed, in words */ why: string[] }

const r = (n: number, k = 1000) => Math.round(n * k) / k + 0
const at = (v: V3): V3 => [r(v[0]), r(v[1]), r(v[2])]

/** kilograms for a cubic metre of its box, the least and the most, and watts for a kilogram */
const SORTS: Record<Layout, { dense: number; least: number; most: number; watts: number; word: string }> = {
  car: { dense: 124, least: 350, most: 4500, watts: 73, word: 'a car' },
  truck: { dense: 105, least: 1800, most: 60000, watts: 24, word: 'a truck' },
  atv: { dense: 160, least: 120, most: 1200, watts: 90, word: 'an ATV' },
  trike: { dense: 115, least: 60, most: 1200, watts: 60, word: 'a three-wheeler' },
  motorcycle: { dense: 200, least: 130, most: 500, watts: 200, word: 'a motorcycle' },
  bicycle: { dense: 0, least: 90, most: 90, watts: 3, word: 'a bicycle' },
}

/** the axles, with what usually holds the wheels of such a vehicle */
export function axlesOf(wheels: FoundWheel[], layout: Layout, firm: number, low: number): RigAxle[] {
  const n = Math.max(...wheels.map((w) => w.axle)) + 1, groups = Array.from({ length: n }, (_, a) => wheels.filter((w) => w.axle === a).sort((a, b) => a.at[2] - b.at[2])).filter((g) => g.length)
  const long = groups[0][0].at[0] - groups[groups.length - 1][0].at[0], x = (g: FoundWheel[]) => g.reduce((s, w) => s + w.at[0], 0) / g.length
  // a long lorry steers with every axle in its front third
  const steered = groups.map((g, i) => i === 0 || (groups.length > 3 && x(groups[0]) - x(g) < long * 0.34)), still = groups.filter((_, i) => !steered[i]), line = still.reduce((s, g) => s + x(g), 0) / (still.length || 1)
  return groups.map((g, i): RigAxle => {
    const radius = Math.max(...g.map((w) => w.radius)), room = Math.min(...g.map((w) => w.room ?? Infinity)), pair = g.length > 1, front = i === 0
    const hang: RigAxle['hang'] = layout === 'bicycle' ? 'fixed' : layout === 'motorcycle' ? (front ? 'fork' : 'swingarm') : layout === 'truck' ? 'beam' : !pair ? (front ? 'fork' : 'swingarm') : layout === 'atv' && !front ? 'swingarm' : layout === 'trike' && !front ? 'beam' : 'arms'
    const usual = hang === 'fixed' ? 0 : layout === 'motorcycle' ? 0.12 : layout === 'atv' ? 0.16 : layout === 'truck' ? 0.11 : layout === 'trike' ? 0.08 : radius * 0.28
    // no further than the wing over it, nor the road under the body
    const bump = hang === 'fixed' ? 0 : clamp(Math.min(usual * (1.45 - firm * 0.9), room > 0.02 ? room * 0.95 : Infinity, low > 0.03 ? Math.max(0.03, low * 0.85) : Infinity), 0.02, 0.4)
    const out = pair ? (Math.abs(g[0].at[2]) + Math.abs(g[g.length - 1].at[2])) / 2 : 0, w = g[0]
    const share = !steered[i] ? 0 : front || !still.length ? 1 : r(clamp((x(g) - line) / (x(groups[0]) - line), 0.1, 1), 100)
    return {
      ...(share ? { steer: share } : {}), hang, bump: r(bump),
      ...(hang === 'arms' ? { camber_deg: layout === 'car' ? -0.5 - Math.round(firm * 10) / 10 : 0, ...(front ? { caster_deg: layout === 'car' ? 6 : 4 } : {}), ...armsFor(out, radius, Math.min(...g.map((q) => q.width)), out * (3.8 - firm)) } : {}),
      ...(hang === 'fork' ? { caster_deg: layout === 'trike' ? 20 : 25 } : layout === 'bicycle' && front ? { caster_deg: 18 } : hang === 'beam' && share ? { caster_deg: 4 } : {}),
      ...(hang === 'swingarm' ? { pivot: [r(w.at[0] + (front ? -1 : 1) * Math.min(radius * 1.75, long * 0.42)), r(w.at[1] + radius * 0.22)] as [number, number] } : {}),
      wheels: g.map((q) => ({ at: at(q.at), radius: r(q.radius), width: r(q.width), ...(q.axis ? { axis: q.axis } : {}), ...(q.nodes.length ? { nodes: q.nodes } : {}), ...(q.still.length ? { still: q.still } : {}), ...(q.cut ? { cut: q.cut } : {}) })),
    }
  })
}

/** the whole vehicle. The wheels in `found` are those a person has agreed to; there must be two axles of them */
export function rigFrom(found: Found, o: RigOpts): RigResult {
  const why: string[] = [], layout = o.layout ?? found.layout ?? 'car', sort = SORTS[layout], firm = clamp(o.firm ?? 0.5, 0, 1), { length, width, height } = found.size
  const axles = axlesOf(found.wheels, layout, firm, found.clearance), first = axles[0].wheels, last = axles[axles.length - 1].wheels
  const mean = (l: number[]) => l.reduce((a, b) => a + b, 0) / l.length, all = axles.flatMap((a) => a.wheels), radius = mean(all.map((w) => w.radius))
  const base = mean(first.map((w) => w.at[0])) - mean(last.map((w) => w.at[0])), pairs = axles.filter((a) => a.wheels.length > 1), track = pairs.length ? mean(pairs.map((a) => a.wheels[a.wheels.length - 1].at[2] - a.wheels[0].at[2])) : 0.2
  const handlebars = layout === 'motorcycle' || layout === 'bicycle' || layout === 'atv' || layout === 'trike'
  const box = length * (handlebars ? Math.min(width, layout === 'motorcycle' ? 0.62 : 1.15) : width) * height
  const mass = Math.round(o.mass ?? clamp(box * sort.dense, sort.least, sort.most))
  why.push(`It is set up as ${sort.word}.`)
  if (o.mass === undefined) why.push(`Its weight is a guess from its size: ${mass} kg.`)
  // low and wide is quick
  const quick = layout === 'car' ? (height < 1.25 ? 2.5 : height < 1.38 ? 1.5 : 1) : 1
  const rig: Rig & { layout: Layout } = { layout, ...(layout === 'car' || layout === 'atv' ? { ackermann: 0.6 } : layout === 'truck' ? { ackermann: 0.9 } : {}), ...(Math.abs(found.ahead) > 0.04 ? { ahead: found.ahead } : {}), ...(found.bars.length && handlebars ? { bars: found.bars } : {}), axles }
  const model: NonNullable<VehicleDef['model']> = {
    gltf: o.gltf, turn: found.fit.turn, scale: Number(found.fit.scale.toPrecision(8)), middle: [r(found.fit.middle[0], 1e4), r(found.fit.middle[1], 1e4), r(found.fit.middle[2], 1e4)],
    ...(found.fit.up !== 'y' ? { up: found.fit.up } : {}), ...(found.leave.length ? { leave_out: found.leave.slice(0, 400) } : {}), ...(o.mesh ? { mesh: o.mesh } : {}),
  }
  const seat: V3 = found.seat && found.seat[1] > radius && found.seat[1] < height * 1.02 ? [found.seat[0], Math.min(found.seat[1], 1.1), 0] : [r(-base * 0.1), r(Math.min(0.85, height * 0.75)), 0]
  const common = { vehicle: 1, id: o.id, name: o.name, tab: false, mass, size: { length: r(length, 100), width: r(width, 100), height: r(height, 100) }, model, rig } as const
  const lamps = { head: [r(length / 2 - 0.1, 100), r(clamp(height * 0.62, radius, 1.1), 100), r(layout === 'motorcycle' || layout === 'bicycle' ? 0.03 : width * 0.3, 100)] as V3, tail: [r(-length / 2 + 0.08, 100), r(clamp(height * 0.58, radius, 1.1), 100), r(layout === 'motorcycle' || layout === 'bicycle' ? 0.03 : width * 0.3, 100)] as V3 }

  if (layout === 'motorcycle' || layout === 'bicycle' || layout === 'trike') {
    const slow = layout === 'bicycle', trike = layout === 'trike'
    const def: VehicleDef = {
      ...common, extends: slow ? 'bicycle' : trike ? 'tricycle' : 'motorcycle', class: 'bike', paints: null as unknown as undefined, lamps, seats: [{ at: seat, pose: 'astride' }],
      movement: { base: r(base), wheel: r(radius), ...(trike ? { lean: 0, top: 24, cruise: 15, accel: 5, brake: 8, roll: 0.3, grip: 7.5, reverse: 2.5, steer: 0.6 } : {}) },
    }
    why.push('It moves by the light vehicles\' model, which cannot fall over and has no springs: its fork and its rear arm are drawn moving, and do not change how it drives.')
    return { def, why }
  }

  /* ---- four wheels and more: the car model ---- */
  const truck = layout === 'truck', atv = layout === 'atv'
  let cg = height * (truck ? 0.37 : atv ? 0.5 : 0.38)
  const safe = track / 2 / (atv ? 1.02 : 1.2)
  if (cg > safe) { cg = safe; why.push('Its weight is put lower than usual for its height, so that it does not fall over in a bend.') }
  const bump = Math.max(...axles.map((a) => a.bump ?? 0)), sag = clamp(bump / 1.6, 0.02, 0.12), stiff = 9.81 / (4 * sag), travel = bump + sag
  // the springs are given by how far they are to sink under the weight, and the dampers follow them. The body may roll:
  // the springs hold it, and not a rule that says it does not
  const overrides: Record<string, number> = { suspensionTravel: r(travel), suspensionRest: r(Math.max(0.28, travel + 0.08)), suspensionStiffness: r(stiff, 10), compression: r(Math.sqrt(stiff) * 0.32, 100), relaxation: r(Math.sqrt(stiff) * 0.4, 100), rollResist: truck ? 0.12 : atv ? 0.2 : 0.06 }
  if (mass > 3000) overrides.maxSuspensionForce = Math.round(mass * 9.81 * 1.5)
  const wide = (a: RigAxle) => Math.round(mean(a.wheels.map((w) => w.width)) * 1000), tyres = [clamp(wide(axles[0]), 40, 800), clamp(wide(axles[axles.length - 1]), 40, 800)]
  const drive = atv ? 'awd' : truck || quick > 2 || tyres[1] > tyres[0] * 1.08 ? 'rwd' : 'fwd'
  const power = Math.max(3, Math.round((mass * sort.watts * quick * (truck && mass < 4500 ? 1.8 : 1)) / 1000))
  // where the weight is, along it: as much on every wheel, as near as that can be had with one place for it
  const middle = mean(axles.map((a) => mean(a.wheels.map((w) => w.at[0])))), share = clamp(0.5 + (middle - (mean(first.map((w) => w.at[0])) + mean(last.map((w) => w.at[0]))) / 2) / base, 0.25, 0.75)
  const engine = truck ? { power_kw: power, final_drive: r(clamp((4.3 * radius) / 0.52, 1.5, 12), 100), brake_torque_nm: Math.round((6.5 * mass * radius) / 3) }
    : atv ? { power_kw: power, redline_rpm: 8000, idle_rpm: 1300, gears: [3.2, 2.1, 1.5, 1.15, 0.92], final_drive: r(clamp((9.4 * radius) / 0.28, 1.5, 12), 100), brake_torque_nm: Math.round((9 * mass * radius) / 3) }
      : { power_kw: power, ...(quick > 2 ? { redline_rpm: 7800, idle_rpm: 850 } : {}), final_drive: r(clamp((4.05 * radius) / 0.33, 1.5, 12), 100), brake_torque_nm: Math.round((11.5 * mass * radius) / 3) }
  const def: VehicleDef = {
    ...common, extends: truck ? 'plain-truck' : 'everyday-car', class: truck ? 'truck' : 'car', paints: null as unknown as undefined,
    ...(atv ? { icon: 'm-atv', enter: 'Get on', seats: [{ at: seat, pose: 'astride' as const }], camera: { back: 4.6, up: 1.6, look: 1, eye: [r(seat[0] + 0.12, 100), r(seat[1] + 0.75, 100)] as [number, number] } } : {}),
    movement: {
      wheelbase: r(base), track: r(track), wheelRadius: r(radius), cgHeight: r(cg), rideHeight: r(clamp(found.clearance, 0.05, height * 0.35)), weightFront: r(share, 100), drive, steer_deg: truck ? 38 : atv ? 36 : quick > 2 ? 32 : 35,
      tyreFront_mm: tyres[0], tyreRear_mm: tyres[1], engine, handling: { overrides },
    },
  }
  why.push(`Engine, brakes and springs are what ${sort.word} of this size and weight usually has.`)
  return { def, why }
}
