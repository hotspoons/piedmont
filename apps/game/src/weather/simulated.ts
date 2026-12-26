// Weather made up from a place's climate: seeded, the same for the same place and moment, and any moment can be
// asked for on its own, so the clock may jump or run a day a minute.
//
// THREE SIZES OF THING. Fronts cross every few days on the steering wind: warm and damp ahead, high cloud then
// middle then low, a band of rain, a turn of the wind and clear cold air behind. A day warms and cools, and its
// heat sends up cumulus. And where lifted air has the energy, cells grow into storms, rain out and die inside an
// hour or two, on a region several times the map: so a storm is seen coming.
import { guessClimate, monthly, monthlyBearing, type Climate } from './climate'
import { bump, clamp, condensationHeight, humidity, lift, mix, rainKind, sight, smooth, tropopause } from './relations'
import { windAt, type Air, type Cell, type WeatherProvider } from './state'

export interface Place { lat: number; lon: number; climate?: Climate | null; seed?: number }

const HOUR = 3_600_000
/** hours from one front to the next, on average */
const SLOT = 100
/** how fast they come, m/s, and which way: from the west and a little north */
const FRONT_X = 0.94, FRONT_Z = 0.34, FRONT_SPEED = 11
/** the lattice cells are born on: metres, and minutes */
const GRID = 21_000, BIRTH = 30
/** how far off cells are kept, metres */
export const REGION = 80_000

function hash(seed: number, a: number, b = 0, c = 0): number {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(c | 0, 0x9e3779b1) ^ Math.imul((seed | 0) + 1, 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d)
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39)
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296
}

export class Simulated implements WeatherProvider {
  readonly climate: Climate
  private readonly lat: number
  private readonly lon: number
  private readonly seed: number
  /** cells by the place and time they were born; the few hundred that could matter now */
  private readonly born = new Map<string, Birth | null>()

  constructor(place: Place) {
    this.lat = place.lat
    this.lon = place.lon
    this.climate = place.climate ?? guessClimate(place.lat)
    this.seed = place.seed ?? Math.round(place.lat * 20) * 7919 + Math.round(place.lon * 20)
  }

  /** wandering, -1 to 1, a new direction every `hours` */
  private wander(id: number, h: number, hours: number): number {
    const t = h / hours, i = Math.floor(t), f = t - i, s = f * f * (3 - 2 * f)
    return 2 * mix(hash(this.seed, i, id, 1), hash(this.seed, i + 1, id, 1), s) - 1
  }

  /** the last front and the next two: hours since each crossed here (negative: still to come), and how strong */
  private fronts(h: number): { since: number; strong: number; wet: number }[] {
    const k = Math.floor(h / SLOT)
    return [k - 1, k, k + 1].map((i) => ({
      since: h - (i + 0.25 + 0.5 * hash(this.seed, i, 0, 2)) * SLOT,
      strong: 0.35 + 0.65 * hash(this.seed, i, 1, 2),
      wet: 0.3 + 1.4 * hash(this.seed, i, 2, 2),
    }))
  }

  at(x: number, z: number, ms: number): Air {
    const c = this.climate, date = new Date(ms)
    const month = date.getUTCMonth() + (date.getUTCDate() - 1 + date.getUTCHours() / 24) / 30.5
    const M = (v: number[]) => monthly(v, month)
    // weather arrives: what is here now was upwind a while ago
    const h = ms / HOUR - (x * FRONT_X + z * FRONT_Z) / FRONT_SPEED / 3600
    const hour = (((ms / HOUR + this.lon / 15) % 24) + 24) % 24
    // 0 in the coldest month, 1 in the warmest, of this place
    const lowest = Math.min(...c.t), highest = Math.max(...c.t)
    const summer = highest - lowest > 3 ? clamp((M(c.t) - lowest) / (highest - lowest)) : 0.8
    // fronts belong to the westerlies, and are half asleep in summer
    const zone = smooth(18, 38, Math.abs(this.lat)) * mix(1, 0.55, summer)

    let pressure = 6 * this.wander(1, h, 60), warm = 1.6 * this.wander(2, h, 40), damp = 1.5 * this.wander(3, h, 30)
    let turn = 35 * this.wander(4, h, 30), gale = 0.25 * this.wander(5, h, 14)
    let low = 0, mid = 0, high = 0, steady = 0, behind = 0, near = 0
    for (const f of this.fronts(h)) {
      const s = f.since, a = f.strong * zone
      pressure += a * (-15 * bump(s, 0, 15) + 8 * bump(s, 40, 26))
      warm += a * (5 * bump(s, -12, 15) - 6.5 * bump(s, 22, 24))
      damp += a * (4 * bump(s, -8, 15) - 7.5 * bump(s, 24, 22))
      turn += a * (-75 * bump(s, -10, 14) + 65 * bump(s, 14, 18))
      gale += a * 1.3 * bump(s, 2, 12)
      high = Math.max(high, a * 1.5 * bump(s, -26, 12))
      mid = Math.max(mid, a * 1.6 * bump(s, -11, 9))
      low = Math.max(low, a * 1.9 * f.wet ** 0.4 * bump(s, 0, 9))
      behind = Math.max(behind, a * 1.3 * bump(s, 15, 9))
      steady += a * f.wet * bump(s, -1, 5)
      near = Math.max(near, a * bump(s, 0, 4))
    }
    // cloud that owes nothing to a front, about as much of it as the place has
    const cloudy = M(c.cloud)
    low = clamp(Math.max(low, smooth(1 - cloudy * 0.78, 1.12 - cloudy * 0.45, 0.5 + 0.5 * this.wander(6, h, 17))))
    mid = clamp(Math.max(mid, 0.8 * smooth(1 - cloudy * 0.7, 1.2 - cloudy * 0.3, 0.5 + 0.5 * this.wander(7, h, 11))))
    high = clamp(Math.max(high, 0.85 * smooth(0.95 - cloudy * 0.8, 1.2, 0.5 + 0.5 * this.wander(8, h, 13))))

    // the day: coldest at dawn, warmest at three; a grey one hardly moves
    const range = Math.max(2, M(c.hi) - M(c.lo)) * (1.15 - 0.75 * low)
    const day = hour < 6 ? -0.62 - 0.38 * Math.sin(((hour + 2) / 8) * Math.PI * 0.5) : hour < 15 ? -Math.cos(((hour - 6) / 9) * Math.PI) : Math.cos(((hour - 15) / 15) * Math.PI) * 0.81 + 0.19
    const temperature = M(c.t) + warm * mix(1.25, 0.6, summer) + (range / 2) * day
    const dewPoint = Math.min(temperature - 0.2, M(c.dew) + damp * mix(1.3, 0.55, summer) + 0.4 * day)
    const rh = humidity(temperature, dewPoint)

    // the sun has to have been at the ground for a while
    const heated = smooth(8.5, 12.5, hour) * (1 - smooth(17, 20.5, hour)) * (1 - 0.85 * low)
    const lapse = 6.35 + 0.45 * this.wander(9, h, 26) + 0.5 * near + 0.35 * behind
    const ceiling = tropopause(this.lat, summer)
    const up = lift(temperature, dewPoint, lapse, ceiling)

    const from = (monthlyBearing(c.from, month) + turn + 360) % 360
    const speed = Math.max(0.4, M(c.wind) * (1 + gale) * mix(0.75, 1.15, heated))
    // aloft it backs into the west and blows harder, most of all in winter
    const west = Math.abs(this.lat) > 25 ? 262 + 0.25 * turn : from
    const jet = mix(34, 13, summer) * smooth(12, 40, Math.abs(this.lat)) + 6
    const short = ((west - from + 540) % 360) - 180

    // the fronts' share of the rain that falls here, spread over the hours a front rains
    const front = M(c.rain) * (SLOT / 24) * mix(0.95, 0.4, summer * smooth(15, 30, M(c.t) + 8))
    const rain = smooth(0.4, 0.8, low) * (zone > 0.05 ? (steady / 8.9) * front * mix(1.7, 3.4, summer) : 0)
    const kind = rainKind(temperature, temperature + 1.5 - 5 * behind + 3.5 * near + 2 * this.wander(10, h, 20))

    const base = Math.max(250, condensationHeight(temperature, dewPoint))
    const lowBase = Math.max(120, Math.min(2200, base * 0.85 + 120) - 250 * smooth(0, 1.5, rain))
    return {
      temperature, dewPoint, pressure: M(c.p) + pressure, rain, rainKind: kind, cape: up.cape * mix(0.2, 1, heated),
      visibility: sight(rh, rain, kind),
      winds: [
        { height: 10, speed, from },
        { height: 1500, speed: speed * 1.7 + 1, from: (from + short * 0.25 + 360) % 360 },
        { height: 5500, speed: speed * 0.9 + jet * 0.5, from: (from + short * 0.75 + 360) % 360 },
        { height: ceiling - 500, speed: speed * 0.6 + jet, from: (from + short + 360) % 360 },
      ],
      heaps: {
        cover: clamp(0.62 * smooth(0.32, 0.8, rh) + 0.12 * behind) * heated,
        base, top: base + 450 + 1700 * smooth(50, 1500, up.cape), extinction: 0.034, broken: 1,
      },
      low: { cover: low, base: lowBase, top: lowBase + mix(380, 1500, smooth(0.1, 1.5, rain)), extinction: 0.028, broken: clamp(behind * 1.4 + heated * 0.5 + (1 - low) * 0.9 - 0.8 * near) },
      mid: { cover: mid, base: 3700, top: 3700 + mix(350, 1500, smooth(0.6, 1, mid) * smooth(0.1, 0.6, near)), extinction: 0.008, broken: 1 - smooth(0.5, 0.95, mid) },
      high: { cover: high, base: ceiling * 0.72, top: ceiling * 0.72 + 900, extinction: 0.0009, broken: 1 - 0.8 * smooth(0.55, 1, high) },
    }
  }

  cells(x: number, z: number, ms: number): Cell[] {
    const minute = ms / 60_000, k1 = Math.floor(minute / BIRTH), out: Cell[] = []
    if (this.born.size > 3000) this.born.clear()
    // a cell may have come some way since it was born, up to this far
    const reach = REGION + 60_000
    const i0 = Math.floor((x - reach) / GRID), i1 = Math.floor((x + reach) / GRID), j0 = Math.floor((z - reach) / GRID), j1 = Math.floor((z + reach) / GRID)
    for (let k = k1 - 4; k <= k1; k++) for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const key = `${k},${i},${j}`
      let b = this.born.get(key)
      if (b === undefined) this.born.set(key, (b = this.birth(k, i, j)))
      if (!b) continue
      const age = (minute - b.at) / b.life
      if (age <= 0 || age >= 1) continue
      const s = (minute - b.at) * 60, cx = b.x + b.vx * s, cz = b.z + b.vz * s
      if (Math.abs(cx - x) > REGION || Math.abs(cz - z) > REGION) continue
      // up in a third of its life, rains through the middle of it, and leaves its anvil behind
      const grown = smooth(0, 0.34, age), gone = smooth(0.68, 1, age)
      const tower = grown * (1 - gone), deep = smooth(5000, 9000, b.top)
      out.push({
        x: cx, z: cz, radius: b.radius * mix(0.45, 1, grown), base: b.base, top: mix(b.base + 900, b.top, smooth(0, 0.42, age)),
        tower, anvil: deep * smooth(0.3, 0.6, age) * (1 - smooth(0.9, 1, age)),
        rain: b.rain * smooth(0.24, 0.42, age) * (1 - smooth(0.62, 0.9, age)),
        flashes: deep * b.flashes * smooth(0.3, 0.45, age) * (1 - smooth(0.6, 0.85, age)),
      })
    }
    return out
  }

  private birth(k: number, i: number, j: number): Birth | null {
    const r = (n: number) => hash(this.seed + n, k, i, j)
    const at = (k + r(1)) * BIRTH, x = (i + r(2)) * GRID, z = (j + r(3)) * GRID
    const air = this.at(x, z, at * 60_000)
    if (air.cape < 200) return null
    // heat alone sends up a few; a front sends up a line of them
    const h = (at / 60) - (x * FRONT_X + z * FRONT_Z) / FRONT_SPEED / 3600
    const front = Math.max(...this.fronts(h).map((f) => f.strong * bump(f.since, -2, 2.6)))
    const chance = smooth(150, 1900, air.cape) * (0.085 + 0.85 * front * smooth(18, 38, Math.abs(this.lat))) * clamp(monthly(this.climate.rain, new Date(ms(at)).getUTCMonth() + 0.5) / 3, 0.15, 1.6)
    if (r(4) > chance) return null
    const up = lift(air.temperature, air.dewPoint, 6.6, tropopause(this.lat, 0.8))
    const strong = smooth(200, 2300, air.cape), size = 0.6 + 0.6 * r(5)
    const [vx, vz] = windAt(air, 4500)
    const top = Math.max(air.heaps.base + 2500, Math.min(up.top, tropopause(this.lat, 0.8)) * mix(0.55, 1, clamp(strong * 0.8 + 0.4 * r(6))))
    return { at, x, z, vx: vx * 0.85, vz: vz * 0.85, life: mix(55, 110, strong * r(7)), radius: mix(2200, 5600, strong) * size, base: air.heaps.base, top, rain: mix(10, 70, strong) * size, flashes: 6 * strong * size }
  }
}
const ms = (minutes: number) => minutes * 60_000

interface Birth { at: number; x: number; z: number; vx: number; vz: number; life: number; radius: number; base: number; top: number; rain: number; flashes: number }
