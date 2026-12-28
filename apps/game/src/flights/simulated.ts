// Air traffic nobody has seen, but that could be: arrivals and departures on the real runways round the map, airliners
// crossing high up, light aircraft and helicopters low. A function of the place and the moment alone, so the clock may
// jump and two players see the same. It is not a timetable, and no flight number in it is a real flight.
//
// Every flight is worked out once as a row of reports, like the ones a transponder sends, and flown by the same Track.
import { fieldHeight, metres, type Airport, type Runway } from './airports'
import { kind, type Kind } from './kinds'
import { Track, type Craft, type Report } from './track'

const HOUR = 3_600_000, DEG = Math.PI / 180, LAT_M = 111_200
/** metres: arrivals begin and departures end this far from their field, crossings from the map */
const REACH = 150_000, ACROSS = 330_000
/** an airport farther off than this is over the horizon for anybody on the map */
const FIELDS = 170_000

/** small, quick and the same everywhere */
function dice(...seed: (number | string)[]): () => number {
  let h = 2166136261
  for (const c of seed.join('|')) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  return () => { h = Math.imul(h ^ (h >>> 15), 2246822507) + 0x9e3779b9 | 0; const x = Math.imul(h ^ (h >>> 13), 3266489909); return ((x ^ (x >>> 16)) >>> 0) / 4294967296 }
}
type Rnd = () => number
const pick = <T>(r: Rnd, of: [T, number][]): T => { let n = r() * of.reduce((s, [, w]) => s + w, 0); for (const [v, w] of of) if ((n -= w) < 0) return v; return of[0][0] }

// who flies what, roughly, by the part of the world; the shares are those of the traffic over the American east coast
// one evening in December 2026, and for the rest of the world a guess
type Fleet = { airlines: [string, number][]; types: Record<string, [string, number][]> }
const NARROW: [string, number][] = [['b38m', 5], ['a320', 5], ['a21n', 4], ['a223', 4], ['b738', 5], ['a321', 4], ['a319', 3], ['b739', 3], ['b39m', 2], ['b737', 2], ['a20n', 2]]
const AMERICA: Fleet = {
  airlines: [['SWA', 6], ['AAL', 5], ['DAL', 5], ['UAL', 5], ['JBU', 2], ['NKS', 1], ['FFT', 1], ['ASA', 1], ['RPA', 4], ['JIA', 3], ['EDV', 3], ['FDX', 1], ['UPS', 1]],
  types: {
    SWA: [['b38m', 5], ['b737', 4], ['b738', 4]], AAL: [['a321', 5], ['b738', 4], ['a319', 2], ['a320', 1], ['b38m', 2], ['a21n', 1]], DAL: [['a321', 3], ['a21n', 2], ['b739', 4], ['a320', 2], ['a319', 2], ['a223', 2], ['a221', 1], ['b752', 2], ['b712', 2]],
    UAL: [['b739', 3], ['b738', 3], ['b39m', 3], ['b38m', 2], ['a319', 2], ['a320', 2], ['a21n', 1], ['b752', 1]], JBU: [['a320', 4], ['a223', 3], ['a321', 2], ['a21n', 1]], NKS: [['a320n', 3], ['a320', 2], ['a321n', 1]], FFT: [['a320n', 4], ['a321n', 2]], ASA: [['b39m', 2], ['b739', 2]],
    RPA: [['e75', 4], ['e170', 1]], JIA: [['crj9', 2], ['crj7', 3]], EDV: [['crj9', 4], ['crj7', 1]], FDX: [['b763', 3], ['b752', 2], ['md11', 1], ['b772', 1]], UPS: [['b763', 3], ['b752', 3], ['a306', 2], ['b748', 1]],
  },
}
const EUROPE: Fleet = {
  airlines: [['RYR', 6], ['EZY', 4], ['DLH', 4], ['BAW', 3], ['AFR', 3], ['KLM', 2], ['WZZ', 3], ['SAS', 2], ['IBE', 1], ['SWR', 2], ['THY', 1]],
  types: { RYR: [['b738', 4], ['b38m', 3]], EZY: [['a320', 3], ['a319', 2], ['a320n', 2], ['a321n', 1]], WZZ: [['a321n', 4], ['a320', 2]], KLM: [['b738', 3], ['e190', 3], ['e295', 2], ['b737', 1]], SWR: [['a223', 3], ['a221', 1], ['a320', 2]] },
}
const LONG: [string, [string, number][]][] = [['BAW', [['b77w', 2], ['b789', 2], ['a35k', 2], ['a388', 1]]], ['DLH', [['a359', 2], ['a343', 1], ['b748', 2]]], ['AFR', [['b77w', 2], ['a359', 2]]], ['UAL', [['b772', 3], ['b789', 2], ['b78x', 1], ['b763', 2]]], ['DAL', [['a339', 2], ['a333', 2], ['a359', 1], ['b764', 2]]], ['AAL', [['b772', 2], ['b788', 2], ['b789', 2]]], ['UAE', [['a388', 2], ['b77w', 3]]], ['QTR', [['a35k', 2], ['b77w', 1]]], ['KAL', [['b77w', 1], ['b748', 1]]], ['ICE', [['b38m', 1], ['b752', 1]]], ['ETH', [['b788', 1], ['a359', 1]]]]
const rename: Record<string, string> = { a20n: 'a320n', a21n: 'a321n' }
const shape = (id: string): Kind => kind(rename[id] ?? id)

/** share of a busy hour's movements at an hour of the day */
const DAY = [0.12, 0.06, 0.04, 0.04, 0.08, 0.3, 0.75, 0.95, 1, 0.95, 0.9, 0.9, 0.9, 0.92, 0.95, 1, 1, 1, 0.98, 0.92, 0.8, 0.65, 0.45, 0.25]

interface End { lon: number; lat: number; alt: number; /** clockwise from north */ way: number; length: number }
interface Plan { id: string; craft: Omit<Craft, 'track' | 'id'>; end: End; /** ms: over the threshold, or the first roll */ at: number; bearing: number; arrives: boolean }

export class Simulated {
  status = 'simulated'
  readonly crafts = new Map<string, Craft>()
  private readonly fields: Airport[]
  private readonly at: { lat: number; lon: number }
  private readonly ground: number
  /** where the wind at the ground comes from, clockwise from north; runways are used against it */
  private readonly wind: () => number
  private readonly done = new Set<string>()
  private slot = NaN
  private readonly amount: () => number

  constructor(at: { lat: number; lon: number }, airports: Airport[], ground: number, wind: () => number, amount: () => number = () => 1) {
    this.amount = amount
    this.at = at
    this.ground = ground
    this.wind = wind
    this.fields = airports.filter((a) => metres(at.lon, at.lat, a.lon, a.lat) < FIELDS)
  }

  moment(ms: number): number { return ms }

  /** what flies at a moment; new flights are looked for every ten seconds of the clock */
  tick(ms: number): void {
    const slot = Math.floor(ms / 10_000) + this.amount() * 0.001
    if (slot === this.slot) return
    // the clock has jumped: what was up is somewhere else
    if (Math.abs(slot - this.slot) > 60) { this.crafts.clear(); this.done.clear() }
    this.slot = slot
    for (const [id, c] of this.crafts) if (ms > c.until!) { this.crafts.delete(id); this.done.delete(id) }
    for (let h = Math.floor(ms / HOUR) - 1; h <= Math.floor(ms / HOUR) + 1; h++) this.hour(h, ms)
  }

  private keep(id: string, ms: number, from: number, until: number, make: () => Craft | null): void {
    if (this.done.has(id) || ms < from - 15_000 || ms > until) return
    this.done.add(id)
    const c = make()
    if (c) this.crafts.set(id, { ...c, id, from, until: Math.min(until, c.track.last.ms) })
  }

  private hour(h: number, ms: number): void {
    const local = (((h + Math.round(this.at.lon / 15)) % 24) + 24) % 24, busy = DAY[local], much = this.amount()
    for (const f of this.fields) this.movements(f, h, busy * much, ms)
    // high up, on the way from somewhere to somewhere
    const n = Math.round(46 * busy * much + 6 * much)
    for (let i = 0; i < n; i++) {
      const r = dice('over', this.at.lat.toFixed(1), this.at.lon.toFixed(1), h, i), mid = (h + (i + r()) / n) * HOUR, half = (ACROSS / 230) * 1000
      this.keep(`x${h}.${i}`, ms, mid - half, mid + half, () => this.crossing(r, mid))
    }
  }

  private movements(f: Airport, h: number, busy: number, ms: number): void {
    const per = f.size === 'heliport' ? 0.25 : f.airline ? (f.size === 'large' ? 26 : 5) : f.military ? 1.6 : f.size === 'small' ? 1.2 : 2.5
    const r0 = dice(f.id, h), want = per * busy, n = Math.floor(want) + (r0() < want % 1 ? 1 : 0)
    if (!n || (f.size !== 'heliport' && !f.runways.length)) return
    // landings and starts take turns, so that nobody meets on the runway
    for (let i = 0; i < n * 2; i++) {
      const arrives = i % 2 === 0, r = dice(f.id, h, i), at = (h + (i + 0.2 + r() * 0.35) / (n * 2)) * HOUR
      const before = arrives ? 1700_000 : 25_000, after = arrives ? 60_000 : 1500_000
      this.keep(`${f.id}.${h}.${i}`, ms, at - before, at + after, () => this.movement(f, r, at, arrives))
    }
  }

  private movement(f: Airport, r: Rnd, at: number, arrives: boolean): Craft | null {
    const craft = f.size === 'heliport' ? local(r, 'heli') : f.military ? military(r) : f.airline ? (r() < 0.93 ? this.airliner(f, r) : local(r, 'business')) : local(r, f.size === 'small' ? 'light' : 'any')
    const end = craft.kind.rotor ? { lon: f.lon, lat: f.lat, alt: f.elev, way: r() * 2 * Math.PI, length: 60 } : this.runway(f, craft.kind, arrives)
    if (!end) return null
    // from and to one of eight corners, as the routes round a big field go
    const bearing = (Math.floor(r() * 8) * 45 + 12 + r() * 14) * DEG
    const plan: Plan = { id: '', craft, end, at, bearing, arrives }
    return { ...craft, id: '', track: new Track(arrives ? arrival(plan) : departure(plan)) }
  }

  private airliner(f: Airport, r: Rnd): Omit<Craft, 'track' | 'id'> {
    const far = f.size === 'large' && r() < 0.06 && f.runways.some((w) => w.length > 2700)
    const [airline, types] = far ? LONG[Math.floor(r() * LONG.length)] : (() => { const fleet = /^(US|CA|MX)$/.test(f.country) || !f.country ? AMERICA : EUROPE, a = pick(r, fleet.airlines); return [a, fleet.types[a] ?? NARROW] as [string, [string, number][]] })()
    return named(r, airline, shape(pick(r, types)))
  }

  /** the end to land on or start from: against the wind, long enough, and starts beside the landings where there is a second */
  private runway(f: Airport, k: Kind, arrives: boolean): End | null {
    const need = k.sort === 'airliner' || k.sort === 'military' ? 1700 : k.sort === 'light' ? 400 : 1300, from = this.wind(), ends: (End & { good: number; of: Runway })[] = []
    for (const w of f.runways) for (const [p, q] of [[w.a, w.b], [w.b, w.a]] as const) {
      if (w.length < need) continue
      const way = Math.atan2((q[0] - p[0]) * Math.cos(p[1] * DEG), q[1] - p[1])
      // the threshold stands in from the end for those that land
      const inset = arrives ? p[3] / LAT_M : 0
      ends.push({ lon: p[0] + (inset * Math.sin(way)) / Math.cos(p[1] * DEG), lat: p[1] + inset * Math.cos(way), alt: p[2], way, length: w.length, of: w, good: Math.cos(way - from) + Math.min(1, w.length / 3000) * 0.5 })
    }
    if (!ends.length) return null
    ends.sort((x, y) => y.good - x.good)
    if (arrives) return ends[0]
    return ends.find((e) => e.of !== ends[0].of && e.good > ends[0].good - 0.8) ?? ends[0]
  }

  private crossing(r: Rnd, mid: number): Craft {
    const america = this.at.lon < -30, fleet = america ? AMERICA : EUROPE
    const a = r() < 0.2 ? LONG[Math.floor(r() * LONG.length)] : null, airline = a ? a[0] : pick(r, fleet.airlines)
    const craft = r() < 0.12 ? local(r, 'business') : named(r, airline, shape(pick(r, a ? a[1] : (fleet.types[airline] ?? NARROW))))
    // most ways lie along a few directions
    const way = (pick(r, [[45, 3], [225, 3], [80, 1], [260, 1], [10, 1], [190, 1]] as [number, number][]) + (r() - 0.5) * 24) * DEG, aside = (r() - 0.5) * 2 * 210_000
    // east on odd thousands of feet, west on even ones
    const east = Math.sin(way) > 0, level = Math.floor((Math.min(craft.kind.ceiling, 12_500) / 0.3048 / 1000 - r() * 5) / 2) * 2 + (east ? 1 : 0)
    const v = craft.kind.cruise * (0.97 + r() * 0.06), alt = level * 304.8, k = Math.cos(this.at.lat * DEG)
    const reports: Report[] = []
    for (let s = -ACROSS / v - 60; s <= ACROSS / v + 60; s += 60) {
      const e = Math.sin(way) * v * s + Math.cos(way) * aside, n = Math.cos(way) * v * s - Math.sin(way) * aside
      reports.push({ ms: mid + s * 1000, lon: this.at.lon + e / (LAT_M * k), lat: this.at.lat + n / LAT_M, alt, speed: v, track: way, climb: 0, ground: false })
    }
    return { ...craft, id: '', track: new Track(reports) }
  }

  height(lon: number, lat: number): number { return fieldHeight(this.fields, lon, lat, this.ground) }
}

const named = (r: Rnd, airline: string, k: Kind): Omit<Craft, 'track' | 'id'> => ({ callsign: `${airline}${100 + Math.floor(r() * 5900)}`, type: k.id.toUpperCase(), kind: k, sure: true, airline, military: false })
const tailNumber = (r: Rnd): string => `N${100 + Math.floor(r() * 899)}${String.fromCharCode(65 + Math.floor(r() * 8))}${String.fromCharCode(74 + Math.floor(r() * 5))}`
function local(r: Rnd, what: 'heli' | 'light' | 'business' | 'any'): Omit<Craft, 'track' | 'id'> {
  const of: [string, number][] = what === 'heli' ? [['ec35', 3], ['b06', 2], ['r44', 2], ['a139', 1]] : what === 'light' ? [['c172', 6], ['p28a', 5], ['be58', 1], ['pc12', 0.5]] : what === 'business' ? [['c56x', 3], ['cl35', 3], ['glf6', 2], ['lj45', 2], ['hdjt', 0.5], ['b350', 1]] : [['c172', 3], ['p28a', 3], ['b350', 2], ['c56x', 2], ['cl35', 2], ['pc12', 2], ['be58', 1], ['r44', 1]]
  const k = kind(pick(r, of))
  return { callsign: tailNumber(r), type: k.id.toUpperCase(), kind: k, sure: true, airline: '', military: false }
}
function military(r: Rnd): Omit<Craft, 'track' | 'id'> {
  const k = kind(pick(r, [['c17', 2], ['c130', 2], ['h60', 3], ['k35r', 1], ['fighter', 1], ['glf6', 1]] as [string, number][]))
  return { callsign: `${pick(r, [['RCH', 2], ['PAT', 2], ['SAM', 1]] as [string, number][])}${100 + Math.floor(r() * 800)}`, type: k.id.toUpperCase(), kind: k, sure: true, airline: '', military: true }
}

const turnTo = (a: number, b: number) => { const d = (b - a) % (2 * Math.PI); return d > Math.PI ? d - 2 * Math.PI : d < -Math.PI ? d + 2 * Math.PI : d }
/** radians a second in a turn at a speed: three degrees a second, or 25 degrees of bank, whichever is gentler */
const rate = (v: number) => Math.min(3 * DEG, (9.81 * Math.tan(25 * DEG)) / Math.max(20, v))
/** a speed for a height on the way up or down: no more than 250 knots under 10,000 ft */
function pace(k: Kind, above: number, home: number): number {
  const slow = k.vref * 1.05, low = Math.min(k.cruise, 129)
  const near = slow + (Math.min(low, k.vref * 1.75) - slow) * Math.min(1, Math.max(0, home - 7000) / 14_000)
  return above < 3000 ? Math.min(near + (low - near) * Math.min(1, above / 3000), low) : low + (k.cruise - low) * Math.min(1, (above - 3000) / Math.max(1000, k.ceiling - 3000))
}

/** down a three degree slope on the runway's own line, having come round to it from the side: worked out backwards from the threshold */
export function arrival(p: Pick<Plan, 'end' | 'at' | 'bearing'> & { craft: { kind: Kind } }): Report[] {
  const { end, at } = p, k = p.craft.kind, up = Math.cos(end.lat * DEG), rotor = !!k.rotor, small = k.sort === 'light' || k.sort === 'glider'
  const out: Report[] = [], slope = Math.tan((rotor ? 6 : 3) * DEG), line = rotor ? 900 : small ? 2600 : 17_000
  let e = 0, n = 0, alt = end.alt + (rotor ? 0 : 15), way = end.way, gone = 0
  const top = end.alt + k.ceiling * (small || rotor ? 0.7 : 0.55), dt = 5
  const put = (ms: number, speed: number, climb: number, ground = false) => out.push({ ms, lon: end.lon + e / (LAT_M * up), lat: end.lat + n / LAT_M, alt, speed, track: way, climb, ground })
  for (let s = 0; s <= 1700 && Math.hypot(e, n) < REACH; s += dt) {
    const v = rotor ? Math.min(k.cruise, 3 + gone * 0.04) : pace(k, alt - end.alt, gone), sink = Math.min(alt < top ? v * slope : 0, small ? 3.5 : 11)
    put(at - s * 1000, v, -sink)
    // backwards: the nose turns away from the runway's line toward where it came from
    if (gone > line) { const to = turnTo(way, p.bearing + Math.PI), most = rate(v) * dt; way += Math.max(-most, Math.min(most, to)) }
    e -= Math.sin(way) * v * dt; n -= Math.cos(way) * v * dt; gone += v * dt; alt = Math.min(top, alt + sink * dt)
  }
  out.reverse()
  if (rotor) { for (let s = 10; s <= 60; s += 10) out.push({ ...out[out.length - 1], ms: at + s * 1000, speed: 0, climb: 0, ground: true, alt: end.alt }); return out }
  // the flare, and the roll out
  way = end.way; e = n = 0
  let v = k.vref
  for (let s = 5; s <= 60; s += 5) {
    const was = v
    if (s > 5) v = Math.max(small ? 4 : 9, v - (small ? 1.6 : 1.9) * 5)
    const go = Math.min(((was + v) / 2) * 5, Math.max(0, end.length - 80 - Math.hypot(e, n)))
    e += Math.sin(way) * go; n += Math.cos(way) * go; alt = end.alt
    put(at + s * 1000, v, s === 5 ? -0.4 : 0, true)
  }
  return out
}

/** the roll, up along the runway's line, then round to the way out */
export function departure(p: Pick<Plan, 'end' | 'at' | 'bearing'> & { craft: { kind: Kind } }): Report[] {
  const { end, at } = p, k = p.craft.kind, up = Math.cos(end.lat * DEG), rotor = !!k.rotor, small = k.sort === 'light' || k.sort === 'glider'
  const out: Report[] = [], dt = 5, go = k.vref * 1.12, push = small ? 1.6 : k.sort === 'fighter' ? 5 : 2.1
  let e = 0, n = 0, alt = end.alt, way = end.way, v = 0
  const put = (ms: number, climb: number, ground: boolean) => out.push({ ms, lon: end.lon + e / (LAT_M * up), lat: end.lat + n / LAT_M, alt, speed: v, track: way, climb, ground })
  put(at - 25_000, 0, true)
  put(at, 0, true)
  for (let s = dt; s <= 1500 && Math.hypot(e, n) < REACH; s += dt) {
    const above = alt - end.alt, was = v, on = above <= 0 && v < go && !rotor
    v = on ? Math.min(go, v + push * dt) : Math.min(rotor ? k.cruise : Math.max(go, pace(k, above, 25_000)), v + (above < 450 ? 0.35 : 0.9) * dt)
    const rise = on ? 0 : rotor ? (above < k.ceiling ? 4 : 0) : above >= k.ceiling ? 0 : k.climb * (above < 30 ? 0.6 : 1 - 0.55 * Math.min(1, above / k.ceiling))
    if (above > (small ? 200 : rotor ? 40 : 480)) { const to = turnTo(way, p.bearing), most = rate(v) * dt; way += Math.max(-most, Math.min(most, to)) }
    const far = ((was + v) / 2) * dt
    e += Math.sin(way) * far; n += Math.cos(way) * far; alt += rise * dt
    put(at + s * 1000, rise, on)
  }
  return out
}
