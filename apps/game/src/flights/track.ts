// One aircraft's way through the air, from reports some seconds apart: smooth between two of them, and carried on by its
// own speed and turn after the last. Degrees of longitude and latitude, metres above the sea, radians, seconds.
//
// No three.js in src/flights, as in src/weather: providers run in a test. visuals/flights.ts draws what they say.
import type { Kind } from './kinds'

export interface Report {
  /** ms since the epoch */
  ms: number
  lon: number
  lat: number
  /** metres above the sea */
  alt: number
  /** over the ground, m/s */
  speed: number
  /** the way it goes, clockwise from north */
  track: number
  /** m/s up */
  climb: number
  ground: boolean
}

/** where it is at a moment, and how it lies in the air */
export interface Pose extends Omit<Report, 'ms'> {
  /** clockwise turn, radians a second */
  turn: number
  /** seconds since the last report; negative between two */
  late: number
}

export interface Craft {
  id: string
  callsign: string
  /** ICAO designator, as reported */
  type: string
  kind: Kind
  /** false: a catch-all stands for it */
  sure: boolean
  /** the airline's three letters, or empty */
  airline: string
  military: boolean
  track: Track
  /** ms: not there before, nor after */
  from?: number
  until?: number
}

const LAT_M = 111_200, DEG = Math.PI / 180
/** seconds a turn is believed to go on after the last word of it, and a climb */
const TURN_ON = 14, CLIMB_ON = 40
const turnBy = (a: number, b: number) => { const d = (b - a) % (2 * Math.PI); return d > Math.PI ? d - 2 * Math.PI : d < -Math.PI ? d + 2 * Math.PI : d }

export class Track {
  readonly reports: Report[] = []
  private slip: { e: number; n: number; up: number; ms: number } | null = null
  constructor(reports: Report[] = []) { this.reports.push(...reports) }

  get last(): Report { return this.reports[this.reports.length - 1] }

  /** a new report; `shown` is the moment on the screen, whose picture must not jump */
  add(r: Report, shown: number): void {
    const l = this.last
    if (l && r.ms <= l.ms + 200) return
    const was = l && shown > l.ms ? this.at(shown) : null
    this.reports.push(r)
    while (this.reports.length > 3 && this.reports[1].ms < shown) this.reports.shift()
    this.slip = null
    if (!was) return
    const now = this.at(shown), k = Math.cos(now.lat * DEG)
    const e = (was.lon - now.lon) * LAT_M * k, n = (was.lat - now.lat) * LAT_M
    // farther off than an aircraft can have been carried wrongly: it is somewhere else, and goes there
    if (Math.hypot(e, n) < 4000) this.slip = { e, n, up: was.alt - now.alt, ms: shown }
  }

  at(ms: number): Pose {
    const p = this.pure(ms), s = this.slip
    if (s && ms >= s.ms) {
      const f = Math.exp(-(ms - s.ms) / 4000)
      if (f < 0.01) this.slip = null
      p.lon += (s.e * f) / (LAT_M * Math.cos(p.lat * DEG)); p.lat += (s.n * f) / LAT_M; p.alt += s.up * f
    }
    return p
  }

  private pure(ms: number): Pose {
    const R = this.reports, n = R.length
    let i = n - 1
    while (i > 0 && R[i].ms > ms) i--
    const a = R[i], b = R[i + 1]
    if (!b || ms <= a.ms) return this.carried(a, i > 0 ? R[i - 1] : null, (ms - a.ms) / 1000) // (before the first: back the way it came)
    const T = (b.ms - a.ms) / 1000, t = (ms - a.ms) / 1000 / T, k = LAT_M * Math.cos(((a.lat + b.lat) / 2) * DEG)
    const de = (b.lon - a.lon) * k, dn = (b.lat - a.lat) * LAT_M, gone = Math.hypot(de, dn), said = ((a.speed + b.speed) / 2) * T
    // speeds that do not fit the way it made: a straight line at the pace it must have had
    const fits = gone > 1 && said > 0 && gone / said > 0.45 && gone / said < 1.6
    const ve = (r: Report) => (fits ? r.speed * T * Math.sin(r.track) : de), vn = (r: Report) => (fits ? r.speed * T * Math.cos(r.track) : dn)
    const e = cubic(de, ve(a), ve(b), t), q = cubic(dn, vn(a), vn(b), t), h = cubic(b.alt - a.alt, a.climb * T, b.climb * T, t)
    const vE = e[1] / T, vN = q[1] / T, v = Math.hypot(vE, vN), moving = v > 4 && gone > 5
    return {
      lon: a.lon + e[0] / k, lat: a.lat + q[0] / LAT_M,
      // a height that swings past both ends is a climb rate that did not last
      alt: a.alt + Math.min(Math.max(h[0], Math.min(0, b.alt - a.alt) - 30), Math.max(0, b.alt - a.alt) + 30),
      speed: v, track: moving ? Math.atan2(vE, vN) : a.track + turnBy(a.track, b.track) * t, climb: h[1] / T,
      ground: a.ground && b.ground, turn: moving ? ((e[2] * vN - vE * q[2]) / (T * T * v * v)) : 0, late: ms / 1000 - b.ms / 1000,
    }
  }

  private carried(a: Report, before: Report | null, s: number): Pose {
    const since = before ? (a.ms - before.ms) / 1000 : 0
    const w = before && since < 45 && !a.ground ? Math.max(-0.05, Math.min(0.05, turnBy(before.track, a.track) / Math.max(1, since))) : 0
    const bent = Math.min(s, TURN_ON), end = a.track + w * bent, on = s - bent
    let e: number, n: number
    if (Math.abs(w) > 1e-4) { e = (a.speed / w) * (Math.cos(a.track) - Math.cos(end)); n = (a.speed / w) * (Math.sin(end) - Math.sin(a.track)) } else { e = a.speed * bent * Math.sin(a.track); n = a.speed * bent * Math.cos(a.track) }
    e += a.speed * on * Math.sin(end); n += a.speed * on * Math.cos(end)
    return { lon: a.lon + e / (LAT_M * Math.cos(a.lat * DEG)), lat: a.lat + n / LAT_M, alt: a.alt + a.climb * Math.min(s, CLIMB_ON), speed: a.speed, track: end, climb: s < CLIMB_ON ? a.climb : 0, ground: a.ground, turn: s < TURN_ON ? w : 0, late: s }
  }
}

/** from 0 to `d` with these slopes at the ends: the value, its slope and its bend at t */
function cubic(d: number, m0: number, m1: number, t: number): [number, number, number] {
  const c = 3 * d - 2 * m0 - m1, k = m0 + m1 - 2 * d
  return [t * (m0 + t * (c + t * k)), m0 + t * (2 * c + 3 * t * k), 2 * c + 6 * k * t]
}
