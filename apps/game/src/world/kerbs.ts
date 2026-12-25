// The street's edge: a gutter pan, a kerb you can see the face of, and the places it lets you through.
//
// The kerb used to belong to the sidewalk, so it stood where the walk did, a verge's width from the
// asphalt, and a street with no walk had none. It belongs to the ROAD. This sweeps one along both
// pavement edges and asks, just outside each edge, whose ground that is:
//
//   nobody's           a kerb
//   a driveway's       the kerb drops to a lip, and the pan runs on across the apron
//   a walk crossing    the same drop: a ramp
//   another street's   nothing; that street's own kerb takes over at the corner
import * as THREE from 'three'
import { FLAG } from '../visuals/flags'
import { hash01 } from '../visuals/pavement'
import { Pour } from './pour'
import type { Budget } from './budget'
import * as T from '../tuning'

/** what the ground just outside an edge says */
export type KerbSay = 'kerb' | 'drop' | 'none'

/**
 * `d`/`who` come from the pavement field at a point `out` metres outside our edge, so with nothing
 * else about, d is `out`. Something nearer than that is another pavement's: a driveway's (who < 0)
 * or a street's.
 */
export function kerbSay(d: number, who: number, out: number, ramp: boolean): KerbSay {
  if (d < out - 0.15) return who < 0 ? 'drop' : 'none'
  return ramp ? 'drop' : 'kerb'
}

export interface KerbOpts {
  /** the pavement field: signed distance to the nearest edge, and whose */
  probe: (x: number, z: number) => { d: number; who: number }
  /** a walk or a crossing goes over this kerb here */
  ramp: (outX: number, outZ: number, inX: number, inZ: number) => boolean
  /** a stretch with no kerb at all: a bridge deck, a ribbon that is not drawn */
  skip?: (s: number) => boolean
  /** the kerb's height above the gutter */
  height: number
  /** the ground behind is lawn: bank it up to the kerb, whose back otherwise stands bare like a plank */
  lawn: boolean
  id: string
}

const OUT = 0.4
export const KERB_STEP = 1.5
const PAN = () => T.KERB_GUTTER + 0.1

/** `at(s)` gives the centreline; `half` and `off` place the edges as the pavement's do. */
export async function kerbRun(pour: Pour, at: (s: number) => { pos: THREE.Vector3; dir: THREE.Vector3 }, s0: number, s1: number, half: number, off: number, o: KerbOpts, budget?: Budget): Promise<void> {
  const n = Math.max(1, Math.round((s1 - s0) / KERB_STEP))
  const rows = Array.from({ length: n + 1 }, (_, i) => {
    const s = s0 + ((s1 - s0) * i) / n
    const { pos, dir } = at(s)
    const l = Math.hypot(dir.x, dir.z) || 1
    return { s, x: pos.x, y: pos.y, z: pos.z, rx: -dir.z / l, rz: dir.x / l }
  })
  for (const side of [-1, 1]) {
    const edge = side * half + off
    let prev: number[][] | null = null
    for (const r of rows) {
      const p = (out: number, y: number) => [r.x + r.rx * (edge + side * out), r.y + y, r.z + r.rz * (edge + side * out)]
      const q = p(OUT, 0), inn = p(-1, 0)
      const e = o.probe(q[0], q[2])
      const say: KerbSay = o.skip?.(r.s) ? 'none' : kerbSay(e.d, e.who, OUT, o.ramp(q[0], q[2], inn[0], inn[2]))
      if (say === 'none') { prev = null; continue }
      const h = say === 'drop' ? 0.035 : o.height
      const row = [p(-PAN(), 0.029), p(0, 0.024), p(0.02, h), p(0.17, h), p(0.2, h - 0.012), p(0.75, -0.03)]
      if (prev) {
        const a = prev, w = [0, PAN(), PAN() + h, PAN() + h + 0.15, PAN() + h + 0.18, PAN() + h + 0.75]
        for (let k = 0; k < (o.lawn && say === 'kerb' ? 5 : 4); k++) {
          const f = k === 4 ? FLAG.turf : FLAG.kerb
          pour.face([a[k], row[k], row[k + 1], a[k + 1]], [[w[k], r.s - KERB_STEP, f], [w[k], r.s, f], [w[k + 1], r.s, f], [w[k + 1], r.s - KERB_STEP, f]])
        }
        // a storm drain now and then on a full kerb: a grate in the pan and a throat in the face
        const cell = Math.floor(r.s / 58)
        if (say === 'kerb' && Math.floor((r.s - KERB_STEP) / 58) !== cell && hash01(`${o.id}:${side}:${cell}`) < 0.55) {
          pour.pad([a[0], row[0], row[1], a[1]], KERB_STEP, PAN(), FLAG.grate)
          const lift = (v: number[], f: number[], t: number) => [v[0] + (f[0] - v[0]) * t - r.rx * side * 0.006, v[1] + (f[1] - v[1]) * t, v[2] + (f[2] - v[2]) * t - r.rz * side * 0.006]
          pour.face([lift(a[1], a[2], 0.1), lift(row[1], row[2], 0.1), lift(row[1], row[2], 0.85), lift(a[1], a[2], 0.85)], Array(4).fill([0, 0, FLAG.throat]))
        }
      }
      prev = row
      if (budget) await budget.tick()
    }
  }
}

/** the kerb round a cul-de-sac's bulb: the same run, along a circle, broken where the street comes in */
export async function kerbRing(pour: Pour, x: number, y: number, z: number, radius: number, o: KerbOpts): Promise<void> {
  // the centreline is a circle of radius/2 with its outer edge on the bulb's rim; the inner side is
  // well inside the pavement, so the probe says "not mine" there and nothing is drawn
  const at = (s: number) => {
    const a = s / radius
    return { pos: new THREE.Vector3(x + (Math.cos(a) * radius) / 2, y, z + (Math.sin(a) * radius) / 2), dir: new THREE.Vector3(-Math.sin(a), 0, Math.cos(a)) }
  }
  await kerbRun(pour, at, 0, Math.PI * 2 * radius, radius / 2, 0, o)
}
