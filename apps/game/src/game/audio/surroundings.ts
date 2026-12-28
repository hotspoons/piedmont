// What a place sounds like, out of what the map, the clock, the season and the weather already say. No map has any
// work done for it: wherever there are trees there is wind in them, and wherever a line of water falls it is heard.
//
// Two halves. `Survey` looks about the ear, a few points at a time, and keeps what it finds: how many trees, how
// much is built and how tall, the nearest water of each kind, how far the nearest big road is. `mixSurroundings`
// turns that and the hour, the season and the air into a level for every loop and a rate for every call. It is
// pure and writes into arrays the caller keeps.

import type { SoundSlot } from './soundbank'

const clamp01 = (v: number) => (v > 0 ? (v < 1 ? v : 1) : 0)
export const smooth = (v: number, lo: number, hi: number) => { const t = clamp01((v - lo) / (hi - lo)); return t * t * (3 - 2 * t) }

/** all about, with no place of their own */
export const AMBIENT = [
  'wind.trees.loop', 'wind.bare.loop', 'wind.open.loop', 'rain.ground.loop', 'rain.leaves.loop', 'rain.roof.loop',
  'birds.day.loop', 'birds.dawn.loop', 'day.cicadas.loop', 'night.crickets.loop', 'night.frogs.loop',
  'city.hum.loop', 'highway.far.loop', 'people.murmur.loop',
] as const satisfies readonly SoundSlot[]
/** heard now and then, from somewhere near */
export const CALLS = ['bird.call', 'bird.crow', 'bird.gull', 'bird.owl', 'dog.far', 'construction', 'train.horn'] as const satisfies readonly SoundSlot[]
/** water, each kind from the nearest of it */
export const WATERS = ['stream.loop', 'rapids.loop', 'river.loop', 'shore.loop', 'surf.loop'] as const satisfies readonly SoundSlot[]
export type WaterKind = 0 | 1 | 2 | 3 | 4

export interface PlaceFacts {
  /** 0…24, and how high the sun is, degrees */
  hour: number
  sun: number
  season: 'winter' | 'spring' | 'summer' | 'autumn'
  /** °C, m/s, mm an hour of rain that is not snow */
  temperature: number
  wind: number
  rain: number
  /** the share of the leaves that are on the trees */
  leaf: number
  /** m the ear is above the ground */
  up: number
  /** 0…1 inside a car with the windows up */
  inside: number
  /** from the survey: 0…1 how wooded, how built up, how tall */
  trees: number
  built: number
  tall: number
  /** m to the nearest highway or main road, and to the nearest water that stands or runs slowly; Infinity for none */
  highway: number
  pond: number
  /** m to the nearest sea */
  sea: number
  /** people within earshot */
  people: number
  /** there are railways on this map */
  rails: boolean
}
export const placeFacts = (): PlaceFacts => ({ hour: 12, sun: 40, season: 'summer', temperature: 18, wind: 2, rain: 0, leaf: 1, up: 2, inside: 0, trees: 0, built: 0, tall: 0, highway: Infinity, pond: Infinity, sea: Infinity, people: 0, rails: false })

export interface PlaceMix {
  /** 0…1 for each of `AMBIENT`; and where between its lightest and its heaviest a slot with levels is */
  level: Float32Array
  strength: Float32Array
  /** a minute, for each of `CALLS` */
  rate: Float32Array
}
export const placeMix = (): PlaceMix => ({ level: new Float32Array(AMBIENT.length), strength: new Float32Array(AMBIENT.length), rate: new Float32Array(CALLS.length) })

/** how much of the day's traffic and noise is about at an hour */
export const bustle = (hour: number): number => 0.18 + 0.82 * smooth(hour, 4.5, 8) * (1 - 0.75 * smooth(hour, 19, 24))

const SONG = { winter: 0.25, spring: 1, summer: 0.7, autumn: 0.4 }

/** the season of a day of the year, turned round south of the equator */
export function seasonOf(day: number, south = false): PlaceFacts['season'] {
  const d = (day + (south ? 182 : 0)) % 365
  return d < 60 || d >= 335 ? 'winter' : d < 152 ? 'spring' : d < 244 ? 'summer' : 'autumn'
}

export function mixSurroundings(f: PlaceFacts, out: PlaceMix): PlaceMix {
  const { level: l, strength: s, rate: r } = out
  // what lives and works on the ground is left below; the wind is not
  const near = 1 - smooth(f.up, 25, 160)
  const wind = clamp01((f.wind - 0.8) / 17), blow = Math.sqrt(wind)
  const quiet = 1 - 0.8 * smooth(f.rain, 0.5, 6)
  const still = 1 - 0.6 * smooth(f.wind, 5, 14)
  const day = smooth(f.sun, -4, 6), night = 1 - smooth(f.sun, -9, -1)
  const wood = f.trees * near, open = 1 - 0.75 * f.trees * near
  const warm = f.season === 'summer' ? 1 : f.season === 'winter' ? 0 : 0.6

  l[0] = blow * wood * Math.sqrt(f.leaf)
  l[1] = blow * wood * Math.sqrt(1 - f.leaf)
  l[2] = blow * open * (0.55 + 0.45 * smooth(f.up, 10, 200)) * (1 - 0.5 * f.built * near)
  s[0] = s[1] = s[2] = wind

  const rain = clamp01(f.rain / 14), wet = f.rain > 0.05 ? 0.3 + 0.7 * Math.sqrt(rain) : 0
  l[3] = wet * near * (1 - 0.45 * f.trees * f.leaf)
  s[3] = s[5] = Math.sqrt(rain)
  l[4] = wet * wood * f.leaf * 0.9
  l[5] = wet * f.inside

  // birds want light, some warmth, somewhere to sit, and neither a downpour nor a gale
  const birds = SONG[f.season] * smooth(f.temperature, -4, 10) * quiet * still * near * (0.25 + 0.75 * f.trees) * (1 - 0.65 * f.built * f.tall)
  // a chorus at sunrise, in the half of the year they sing
  const dawn = f.hour < 11 ? smooth(f.sun, -7, -1) * (1 - smooth(f.sun, 4, 14)) : 0
  l[7] = birds * dawn * (f.season === 'spring' ? 1 : f.season === 'summer' ? 0.7 : 0)
  l[6] = birds * day * (1 - l[7])
  l[8] = warm * smooth(f.temperature, 23, 29) * day * quiet * still * near * f.trees * 0.8

  const green = 1 - 0.8 * f.built
  l[9] = warm * smooth(f.temperature, 9, 17) * night * quiet * still * near * green
  l[10] = (f.season === 'spring' ? 1 : f.season === 'summer' ? 0.8 : 0) * smooth(f.temperature, 7, 14) * night * still * near * green * (1 - smooth(f.pond, 30, 220))

  const busy = bustle(f.hour)
  l[11] = Math.sqrt(f.built) * (0.45 + 0.55 * f.tall) * busy * (1 - 0.7 * smooth(f.up, 120, 700))
  // near by, the road's own cars are heard instead of the hum of it
  l[12] = Number.isFinite(f.highway) ? smooth(f.highway, 20, 120) * (1 - smooth(f.highway, 150, 1500)) * (0.35 + 0.65 * busy) * (1 - 0.5 * f.built) * (1 - smooth(f.up, 200, 900)) : 0
  l[13] = smooth(f.people, 4, 26) * near * quiet

  const calm = near * quiet * still
  r[0] = birds * day * 7 + birds * dawn * 6
  r[1] = calm * day * (0.25 + 0.4 * f.trees) * (f.season === 'autumn' || f.season === 'winter' ? 1.3 : 0.6)
  r[2] = near * day * quiet * (1 - smooth(f.sea, 60, 700)) * 5
  r[3] = calm * night * f.trees * (1 - f.built) * 0.8
  r[4] = calm * smooth(f.built, 0.03, 0.15) * (1 - 0.7 * f.tall) * (0.25 + 0.5 * (1 - Math.abs(f.hour - 18) / 18))
  // a town is always building something, in working hours
  r[5] = near * smooth(f.built * f.tall, 0.12, 0.4) * smooth(f.hour, 7, 8) * (1 - smooth(f.hour, 17, 18)) * 1.2
  r[6] = f.rails ? 0.12 : 0
  return out
}

/** what the survey asks of the world; three's frame, x east and z south */
export interface Land {
  groundAt(x: number, z: number): number | null
  waterAt(x: number, z: number): { y: number; depth: number; waves?: { look?: string; size: number; flow?: { x: number; y: number } } } | null
  insideBuilding(x: number, z: number, pad?: number): boolean
  buildingTall(x: number, z: number): number
  treesNear(x: number, z: number, r: number): readonly unknown[]
}

export interface Heard { x: number; y: number; z: number; /** m from the ear; Infinity: none */ d: number }

/** Which kind of water it is: what runs is a brook, a river or, where it falls a metre in thirty, rapids; what stands is a shore, or the sea's */
export function waterKind(land: Land, x: number, z: number, w: NonNullable<ReturnType<Land['waterAt']>>): WaterKind {
  const f = w.waves?.flow
  if (f) {
    const a = land.waterAt(x - f.x * 7, z - f.y * 7), b = land.waterAt(x + f.x * 7, z + f.y * 7)
    if (a?.waves?.flow && b?.waves?.flow && Math.abs(a.y - b.y) > 14 / 30) return 1
    return w.depth > 0.75 ? 2 : 0
  }
  return (w.waves?.size ?? 0) > 0.5 ? 4 : 3
}

/** the points looked at: a sunflower's, thick near the ear and thin far off, out to `REACH` m. Each round is turned against the last, so a brook two metres wide is not missed for ever */
const POINTS = 96, REACH = 170
const PX = new Float32Array(POINTS), PZ = new Float32Array(POINTS)
for (let i = 0; i < POINTS; i++) { const r = REACH * ((i + 0.5) / POINTS) ** 1.1, a = i * 2.399963; PX[i] = r * Math.cos(a); PZ[i] = r * Math.sin(a) }

export class Survey {
  trees = 0
  built = 0
  tall = 0
  readonly water: Heard[] = WATERS.map(() => ({ x: 0, y: 0, z: 0, d: Infinity }))
  /** a roof of some size near by, for what hums on it */
  readonly roof: Heard = { x: 0, y: 0, z: 0, d: Infinity }
  private i = 0
  private cos = 1
  private sin = 0
  private n = 0
  private woods = 0
  private houses = 0
  private height = 0
  private readonly top: Heard = { x: 0, y: 0, z: 0, d: Infinity }
  /** how many times it has been all the way round */
  rounds = 0

  /** look at `n` more points about the ear. A whole round is `POINTS` of them; what was found stands until the next is done */
  look(land: Land, x: number, z: number, n: number): void {
    this.keep(land, x, z)
    for (; n > 0; n--) {
      const i = this.i, px = x + PX[i] * this.cos - PZ[i] * this.sin, pz = z + PX[i] * this.sin + PZ[i] * this.cos
      if (land.insideBuilding(px, pz, 2)) {
        this.houses++
        const h = land.buildingTall(px, pz)
        this.height += Math.min(60, h)
        const d = Math.hypot(PX[i], PZ[i])
        if (h > 5 && d < this.top.d) { this.top.x = px; this.top.z = pz; this.top.y = (land.groundAt(px, pz) ?? 0) + h; this.top.d = d }
      } else {
        const w = land.waterAt(px, pz)
        if (w) {
          this.wet(land, px, pz, w, Math.hypot(PX[i], PZ[i]))
        } else if (i % 12 === 5) this.woods += Math.min(1, land.treesNear(px, pz, 14).length / 9)
      }
      if (++this.i === POINTS) this.close()
    }
  }
  private wet(land: Land, px: number, pz: number, w: NonNullable<ReturnType<Land['waterAt']>>, d: number): void {
    const q = this.water[waterKind(land, px, pz, w)]
    if (d < q.d) { q.x = px; q.y = w.y; q.z = pz; q.d = d }
  }
  /** water once found stays found while it is in reach; and a try is made a little nearer than it, which walks in to the bank */
  private keep(land: Land, x: number, z: number): void {
    for (const q of this.water) {
      if (q.d === Infinity) continue
      q.d = Math.hypot(q.x - x, q.z - z)
      if (q.d > REACH * 1.15) { q.d = Infinity; continue }
      const a = (this.n = (this.n + 1) % 1024) * 2.399963, r = Math.min(12, 1 + q.d * 0.25), px = q.x + Math.cos(a) * r, pz = q.z + Math.sin(a) * r, d = Math.hypot(px - x, pz - z)
      if (d >= q.d) continue
      const w = land.waterAt(px, pz)
      if (w) this.wet(land, px, pz, w, d)
    }
  }
  /** a round is done: ease to what it found, at once the first time */
  private close(): void {
    const k = this.rounds++ ? 0.5 : 1
    this.trees += (clamp01((this.woods / (POINTS / 12)) * 1.4) - this.trees) * k
    this.built += (clamp01((this.houses / POINTS) * 3) - this.built) * k
    this.tall += (clamp01((this.houses ? this.height / this.houses : 0) / 25) - this.tall) * k
    copy(this.top, this.roof)
    this.top.d = Infinity
    this.i = this.woods = this.houses = this.height = 0
    this.cos = Math.cos(this.rounds * 1.7); this.sin = Math.sin(this.rounds * 1.7)
  }
  /** somewhere else altogether */
  reset(): void {
    this.i = this.woods = this.houses = this.height = this.rounds = this.trees = this.built = this.tall = 0
    for (const w of this.water) w.d = Infinity
    this.roof.d = this.top.d = Infinity
  }
}
function copy(a: Heard, b: Heard): void { b.x = a.x; b.y = a.y; b.z = a.z; b.d = a.d }
