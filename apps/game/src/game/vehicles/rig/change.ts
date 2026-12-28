// What a person does to what was found: the other end is the front, it is longer than that, this is a wheel too, that
// is none. Each gives a new finding and leaves the old one alone. The editor and the world editor service use the same.
import { type Found, type FoundWheel, dressWheels, layoutOf } from './findwheels.ts'
import { type RigModel, type V3, dot, fitMatrix, len, piecesOf, sub, unit } from './model.ts'
import { counted, roundThings, together } from './round.ts'
import type { Cylinder } from './split.ts'

/** the front is the back */
export function turned(f: Found): Found {
  const about = (v: V3): V3 => [-v[0] + 0, v[1], -v[2] + 0]
  const wheels = f.wheels.map((w): FoundWheel => ({ ...w, at: about(w.at), ...(w.axis ? { axis: [w.axis[0], -w.axis[1], w.axis[2]] as V3 } : {}) }))
  return { ...f, wheels: arranged(wheels), fit: { ...f.fit, turn: f.fit.turn > 0 ? f.fit.turn - 180 : f.fit.turn + 180, middle: about(f.fit.middle) }, ahead: -f.ahead + 0, ...(f.seat ? { seat: [f.wheels.length ? -f.seat[0] : 0, f.seat[1], 0] as V3 } : {}), notes: f.notes.filter((n) => !/front is where/.test(n)), doubts: f.doubts.filter((n) => !/is the front/.test(n)) }
}
/** it is this long, m, and everything else in proportion */
export function resized(f: Found, length: number): Found {
  const k = length / f.size.length, by = (v: V3): V3 => [v[0] * k, v[1] * k, v[2] * k]
  if (!(k > 0) || !Number.isFinite(k)) return f
  const wheels = f.wheels.map((w) => ({ ...w, at: by(w.at), radius: w.radius * k, width: w.width * k, ...(w.room === undefined ? {} : { room: w.room * k }) })), size = { length, width: f.size.width * k, height: f.size.height * k }
  return { ...f, wheels, size, fit: { ...f.fit, scale: f.fit.scale * k, middle: by(f.fit.middle) }, clearance: f.clearance * k, ahead: f.ahead * k, ...(f.seat ? { seat: by(f.seat) } : {}), doubts: f.doubts.filter((d) => !/how big/.test(d)), layout: layoutOf(standsOf(wheels), size).layout ?? f.layout }
}
const standsOf = (w: FoundWheel[]) => w.map((x) => ({ axle: x.axle, side: x.side, x: x.at[0], z: x.at[2], radius: x.radius, width: x.width }))

/** which axle each is on, counted from the front, and which side */
export function arranged<T extends Cylinder>(wheels: T[]): (T & Pick<FoundWheel, 'axle' | 'side'>)[] {
  const wide = Math.max(0, ...wheels.map((w) => Math.abs(w.at[2]))), list = [...wheels].sort((a, b) => b.at[0] - a.at[0])
  let axle = 0
  return list.map((w, i) => {
    if (i && list[i - 1].at[0] - w.at[0] > Math.max(w.radius, list[i - 1].radius) * 0.5) axle++
    return { ...w, axle, side: Math.abs(w.at[2]) <= Math.max(wide * 0.12, w.width * 0.45) ? 'middle' : w.at[2] < 0 ? 'left' : 'right' }
  })
}

/** these are the wheels, and no others: what each is made of is looked up again, and the middle of the vehicle with it */
export function withWheels(model: RigModel, f: Found, wheels: (Cylinder & { sure?: number; why?: string })[]): Found {
  if (!wheels.length) return { ...f, wheels: [], layout: null, sure: 0, doubts: ['There are no wheels. Mark them on the model.'] }
  // the middle on the ground is that of the wheels
  const xs = arranged(wheels), ends = [xs.filter((w) => w.axle === 0), xs.filter((w) => w.axle === xs[xs.length - 1].axle)].map((g) => g.reduce((n, w) => n + w.at[0], 0) / g.length), low = Math.min(...wheels.map((w) => w.at[1] - w.radius)), by: V3 = [(ends[0] + ends[1]) / 2, low, 0]
  const moved = xs.map((w) => ({ ...w, at: sub(w.at, by), sure: w.sure ?? 1, why: w.why ?? 'you put it there' })), fit = { ...f.fit, middle: [f.fit.middle[0] + by[0], f.fit.middle[1] + by[1], f.fit.middle[2]] as V3 }
  const d = dressWheels(model, fit, moved, f.wheels.some((w) => w.cut === 'faces') ? 'faces' : 'parts'), size = { ...f.size, height: f.size.height - low }, l = layoutOf(standsOf(d.wheels), size)
  const lone = d.wheels.filter((w) => w.side !== 'middle' && !d.wheels.some((x) => x.axle === w.axle && x.side !== w.side && x.side !== 'middle'))
  return {
    ...f, fit, size, wheels: d.wheels, clearance: d.clearance, seat: d.seat, ahead: f.ahead - by[0], layout: l.layout, sure: Math.min(...d.wheels.map((w) => w.sure), l.layout ? 1 : 0.3),
    doubts: [...f.doubts.filter((x) => !/opposite it|one axle|not enough|may not be wheels|in line|three axles|no vehicle|No wheels|no wheels|Some parts/.test(x)), ...(l.layout ? [] : [l.why]), ...lone.map((w) => `The ${w.side} wheel of axle ${w.axle + 1} has none opposite it. One may be missing.`)],
  }
}

/** the wheel at a place somebody points to, in the vehicle's space: the round thing that is there, or one like the others */
export function wheelAt(model: RigModel, f: Found, p: V3): Cylinder {
  const m = fitMatrix(f.fit), k = f.fit.scale, pieces = piecesOf(model), use = counted(model, pieces), box = Math.max(f.size.length, f.size.height, 0.5) / k
  const to = (v: V3): V3 => [0, 1, 2].map((r) => m[r] * v[0] + m[4 + r] * v[1] + m[8 + r] * v[2] + m[12 + r]) as V3, way = (v: V3): V3 => unit([0, 1, 2].map((r) => m[r] * v[0] + m[4 + r] * v[1] + m[8 + r] * v[2]) as V3)
  let best: Cylinder | null = null
  for (const r of together(roundThings(model, pieces, use, box))) {
    let axis = way(r.axis)
    if (Math.abs(axis[2]) < 0.7) continue
    if (axis[2] < 0) axis = [-axis[0], -axis[1], -axis[2]]
    const at = to(r.at), d = sub(p, at), along = dot(d, axis), off = len(sub(d, [axis[0] * along, axis[1] * along, axis[2] * along])), radius = r.radius * k, width = Math.max(r.width * k, radius * 0.04)
    if (off < radius * 1.08 && Math.abs(along) < width * 0.65 + radius * 0.05 && (!best || radius > best.radius)) best = { at, radius, width, ...(Math.abs(axis[2]) < 0.9999 ? { axis } : {}) }
  }
  if (best) return best
  const like = f.wheels[0], radius = like?.radius ?? Math.max(0.05, p[1]), width = like?.width ?? radius * 0.6
  return { at: [p[0], radius, p[2] - Math.sign(p[2]) * width * 0.5], radius, width }
}
/** the same wheel on the other side */
export const opposite = (c: Cylinder): Cylinder => ({ at: [c.at[0], c.at[1], -c.at[2]], radius: c.radius, width: c.width, ...(c.axis ? { axis: [-c.axis[0], -c.axis[1], c.axis[2]] as V3 } : {}) })
