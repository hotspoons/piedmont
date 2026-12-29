// The air traffic over the map: none, simulated, or what is really there. main.ts ticks it and visuals/flights.ts draws
// `shown`. Live traffic is the traffic of this moment; at any other date the simulation flies (see `live`).
import { Anchor } from '@apex/engine/geo/wgs84'
import { fieldHeight, type Airport } from './airports'
import { askService, Live, type AskFlights } from './live'
import { Simulated } from './simulated'
import type { Craft } from './track'

export type FlightsChoice = 'off' | 'simulated' | 'live'
/** in the order the FLIGHTS knob counts them: saved worlds hold the number, so new ones go last */
export const FLIGHTS: FlightsChoice[] = ['off', 'simulated', 'live']
export const flightsLabel = (c: FlightsChoice): string => c[0].toUpperCase() + c.slice(1)
/** the same on every picker */
export const FLIGHTS_NOTE = 'Live shows the aircraft that are there now, where this server offers it; otherwise they are simulated'

/** one aircraft as it is to be drawn; the scene's metres, x east, y up, z south, at the map's own anchor */
export interface Shown {
  id: string
  craft: Craft
  x: number; y: number; z: number
  /** metres a second in the scene */
  vx: number; vy: number; vz: number
  /** its nose, its back (what is up for it), unit vectors in the scene; `up` is the sky's up where it is */
  nose: [number, number, number]
  back: [number, number, number]
  speed: number
  climb: number
  /** metres over the nearest field */
  above: number
  ground: boolean
  bank: number
  pitch: number
  gear: number
  flaps: number
  /** 0 to 1: it comes and goes softly */
  show: number
  /** which of the two providers it is from */
  live: boolean
  /** seconds since it was worked out in full; below zero, never */
  age: number
}

const DEG = Math.PI / 180
/** metres from the eye within which an aircraft is worked out every frame; the others take turns */
const NEAR = 25_000, TURNS = 10
const FIXED_GEAR = new Set(['c172', 'p28a', 'c208'])
const ease = (a: number, b: number, dt: number, s: number) => a + (b - a) * (1 - Math.exp(-dt / s))

export class FlightSystem {
  choice: FlightsChoice = 'off'
  readonly shown = new Map<string, Shown>()
  /** metres the ground is stretched by: heights over the lowest of it are too */
  relief: { by: number; from: number } = { by: 1, from: 0 }
  private anchor: Anchor | null = null
  private at = { lat: 0, lon: 0 }
  private airports: Airport[] = []
  /** metres over the sea of the map's own ground */
  base = 0
  private live: Live | null = null
  private sim: Simulated | null = null
  private frame = 0
  private last = NaN
  private wind = 270 * DEG
  private amount = 1
  private readonly ask: AskFlights
  private readonly o: number[] = [0, 0, 0]
  private readonly q: number[] = [0, 0, 0]

  constructor(ask: AskFlights = askService) { this.ask = ask }

  /** for the person: where the traffic comes from at this moment */
  get source(): string { return this.choice === 'off' ? '' : this.choice === 'live' ? this.live?.status ?? 'simulated: live flights are of this moment only' : this.sim?.status ?? '' }
  /** who is to be credited for what is on the screen; empty when it is made up */
  get credit(): string { return this.live && this.live.crafts.size ? this.live.source : '' }

  /** a map: its anchor, the height of its ground, and the fields round it (they may come later) */
  setPlace(at: { lon: number; lat: number; h?: number }, ground: number, airports: Airport[]): void {
    const same = this.anchor && this.at.lat === at.lat && this.at.lon === at.lon
    this.at = { lat: at.lat, lon: at.lon }
    this.anchor = new Anchor(at.lon, at.lat, at.h ?? 0)
    this.airports = airports
    this.base = ground
    this.sim = null
    if (!same) { this.live = null; this.shown.clear() }
  }

  choose(c: FlightsChoice): void {
    if (c === this.choice) return
    this.choice = c
    if (c !== 'live') this.live = null
    if (c === 'off') this.sim = null
  }

  /** how much is simulated, and the wind the runways are used against */
  set(amount: number, windFrom: number): void { this.amount = amount; this.wind = windFrom * DEG }

  /**
   * `now` is real time, `ms` the moment whose traffic is wanted. Live traffic is shown while the two are within ten
   * minutes; `dt` is real seconds, `eye` the camera.
   */
  tick(now: number, ms: number, dt: number, eye: { x: number; y: number; z: number }): void {
    if (!this.anchor) return
    this.frame++
    const wantsLive = this.choice === 'live' && Math.abs(ms - now) < 600_000
    if (wantsLive) {
      this.live ??= new Live(this.at, (lon, lat) => fieldHeight(this.airports, lon, lat, this.base), this.ask)
      this.live.tick(now)
    } else this.live = null
    const isLive = !!this.live && this.live.crafts.size > 0 && this.live.fresh(now)
    const wantsSim = this.choice !== 'off' && !isLive
    if (wantsSim) (this.sim ??= new Simulated(this.at, this.airports, this.base, () => this.wind, () => this.amount)).tick(ms)
    const from = isLive ? this.live! : wantsSim ? this.sim! : null, moment = isLive ? this.live!.moment(now) : ms
    // simulated aircraft go by the world's clock, which can stand still, run or jump
    const gone = isLive ? dt : Number.isFinite(this.last) ? (ms - this.last) / 1000 : 0, step = gone >= 0 && gone < 60 ? gone : 0
    this.last = ms
    const seen = new Set<string>()
    let i = 0
    if (from) for (const [id, craft] of from.crafts) {
      if (craft.from !== undefined && moment < craft.from) continue
      const key = (isLive ? 'l' : 's') + id
      seen.add(key)
      let s = this.shown.get(key)
      if (!s) this.shown.set(key, (s = blank(key, craft, isLive)))
      s.craft = craft
      s.show = Math.min(1, s.show + dt / 3)
      const near = Math.abs(s.x - eye.x) < NEAR && Math.abs(s.z - eye.z) < NEAR
      if (s.age >= 0) s.age += step
      if (near || s.age < 0 || step !== gone || (i++ + this.frame) % TURNS === 0) { this.work(s, craft, moment, s.age); s.age = 0 } else { s.x += s.vx * step; s.y += s.vy * step; s.z += s.vz * step }
    }
    // what is no longer there goes on as it went, and fades
    for (const [key, s] of this.shown) {
      if (seen.has(key)) continue
      s.show -= dt / 3
      s.x += s.vx * step; s.y += s.vy * step; s.z += s.vz * step
      if (s.show <= 0) this.shown.delete(key)
    }
  }

  /** where it is, how it lies, and what hangs out of it */
  private work(s: Shown, craft: Craft, moment: number, dt: number): void {
    const p = craft.track.at(moment), k = craft.kind, A = this.anchor!, o = this.o, q = this.q
    const field = fieldHeight(this.airports, p.lon, p.lat, this.base), first = s.age < 0
    s.ground = p.ground
    s.above = p.alt - field
    s.speed = p.speed
    s.climb = p.climb
    const alt = this.relief.from + (p.alt - this.relief.from) * (s.above < 3000 ? this.relief.by : 1)
    A.toLocal(p.lon, p.lat, alt, o)
    // the ways east, north and up, where it is: the earth is round, and two hundred miles off they lean
    const up = local(A, p.lon, p.lat, alt, 0, 1, q, o), north = unit(cross(up, local(A, p.lon, p.lat, alt, 1, 0, q, o))), east = cross(north, up)
    s.x = o[0]; s.y = o[2]; s.z = -o[1]
    const se = Math.sin(p.track), cn = Math.cos(p.track)
    const way = [0, 1, 2].map((i) => east[i] * se + north[i] * cn) as [number, number, number]
    s.vx = way[0] * p.speed + up[0] * p.climb; s.vy = way[1] * p.speed + up[1] * p.climb; s.vz = way[2] * p.speed + up[2] * p.climb
    // the lean a level turn needs, and the nose above the way it goes: more, the slower it flies
    const flies = !p.ground, bank = flies ? Math.max(-0.56, Math.min(0.56, Math.atan((p.speed * p.turn) / 9.81))) : 0
    const slow = Math.min(1, Math.max(0, (k.vref * 1.7 - p.speed) / (k.vref * 0.7)))
    const pitch = k.rotor ? (-4 * DEG * p.speed) / k.cruise : flies && p.speed > 5 ? Math.max(-0.12, Math.min(0.3, Math.atan2(p.climb, Math.max(20, p.speed)) + (1.5 + 4.5 * slow) * DEG)) : 0
    s.bank = first ? bank : ease(s.bank, bank, dt, 1.4)
    s.pitch = first ? pitch : ease(s.pitch, pitch, dt, 1.1)
    const low = p.climb < 1 ? s.above < 620 : s.above < 70
    const gear = k.rotor || FIXED_GEAR.has(k.id) || p.ground || (low && p.speed < k.vref * 1.9) ? 1 : 0
    const flaps = k.rotor || k.sort === 'fighter' ? 0 : p.ground ? (p.speed > 20 ? 0.6 : 0) : p.climb < 1 ? (s.above < 900 && p.speed < k.vref * 1.9 ? 1 : s.above < 1600 ? 0.4 : 0) : s.above < 500 ? 0.35 : 0
    s.gear = first ? gear : ease(s.gear, gear, dt, 2.5)
    s.flaps = first ? flaps : ease(s.flaps, flaps, dt, 4)
    const cp = Math.cos(s.pitch), sp = Math.sin(s.pitch), right = cross(way, up), sb = Math.sin(s.bank), cb = Math.cos(s.bank)
    for (let i = 0; i < 3; i++) {
      s.nose[i] = way[i] * cp + up[i] * sp
      s.back[i] = (up[i] * cp - way[i] * sp) * cb + right[i] * sb
    }
  }
}

const blank = (id: string, craft: Craft, live: boolean): Shown => ({ id, craft, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, nose: [1, 0, 0], back: [0, 1, 0], speed: 0, climb: 0, above: 0, ground: false, bank: 0, pitch: 0, gear: 0, flaps: 0, show: 0, live, age: -1 })
type V = [number, number, number]
const unit = (a: V): V => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l] }
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]

/** a step east or up at a place, as a unit vector of the scene; `o` is the place itself, east/north/up of the anchor */
function local(A: Anchor, lon: number, lat: number, h: number, e: number, u: number, q: number[], o: number[]): V {
  if (u) A.toLocal(lon, lat, h + 1000, q)
  else A.toLocal(lon + e * 0.01, lat, h, q)
  const x = q[0] - o[0], y = q[2] - o[2], z = -(q[1] - o[1]), l = Math.hypot(x, y, z) || 1
  return [x / l, y / l, z / l]
}
