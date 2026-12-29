// Reading what the weather services write: the reports of airport weather stations (METAR, from the Iowa
// Environmental Mesonet's archive, 1940s to a few minutes ago) and the forecast grid of the US National Weather
// Service. Both are public domain. A `Report` keeps to what was said; `airOf` makes the four decks of it.
import { clamp, condensationHeight, humidity, lift, mix, rainKind, sight, smooth } from './relations'
import type { Air, CloudLayer, RainKind } from './state'

/** one deck as a station names it: share of the sky up to and with it, and its base in metres above the ground */
export interface Deck { cover: number; base: number }
export interface Report {
  /** ms since the epoch */
  ms: number
  temperature?: number
  dewPoint?: number
  pressure?: number
  /** m/s, and the bearing it blows from (absent: calm, or no steady direction) */
  wind?: number
  from?: number
  /** metres; a station stops counting at ten miles */
  visibility?: number
  /** lowest first; absent: nobody looked, empty: a clear sky */
  decks?: Deck[]
  /** mm of water an hour */
  rain: number
  kind?: RainKind
  /** it falls from showers, not a sheet */
  showers: boolean
  /** a storm: overhead, or near */
  thunder: 'here' | 'near' | null
}

const FOOT = 0.3048, KNOT = 0.514444, MILE = 1609.344
const COVER: Record<string, number> = { FEW: 0.19, SCT: 0.44, BKN: 0.75, OVC: 1, VV: 1 }
/** mm of water an hour for what a station calls moderate */
const RATE: Record<string, number> = { DZ: 0.4, RA: 4, SN: 1.4, SG: 0.4, PL: 2, IC: 0.1, GS: 1.5, GR: 12, UP: 1 }

/** `-SN BR`, `+TSRA`, `VCTS`, `FZDZ`: what falls, how hard, and whether it thunders */
export function readWx(codes: string): Pick<Report, 'rain' | 'kind' | 'showers' | 'thunder'> {
  const out: Pick<Report, 'rain' | 'kind' | 'showers' | 'thunder'> = { rain: 0, showers: false, thunder: null }
  for (const word of codes.trim().split(/\s+/)) {
    if (!word) continue
    const near = word.includes('VC'), bare = word.replace(/^[+-]/, '').replace('VC', '')
    if (bare.includes('TS')) { if (out.thunder !== 'here') out.thunder = near ? 'near' : 'here' }
    // in the vicinity is not here
    if (near) continue
    // two letters a thing: what it does, then what it is. Blown about is not falling
    const falls = /^(BL|DR)/.test(bare) ? [] : (bare.match(/../g) ?? []).filter((k) => k in RATE)
    if (!falls.length) continue
    out.rain += Math.max(...falls.map((k) => RATE[k])) * (word[0] === '-' ? 0.25 : word[0] === '+' ? 3 : 1)
    if (/SH|TS/.test(bare)) out.showers = true
    // UP is a machine that knows something falls and not what: the temperature says (airOf)
    out.kind = falls.every((k) => k === 'UP') ? out.kind : bare.includes('FZ') ? 'ice' : falls.includes('PL') || (falls.includes('SN') && falls.includes('RA')) ? 'sleet' : falls.some((k) => k === 'SN' || k === 'SG' || k === 'IC') ? 'snow' : 'rain'
  }
  return out
}

/** the archive's table, many stations in one: reports by station, in time's order */
export function readStations(csv: string): Map<string, Report[]> {
  const lines = csv.trim().split('\n'), head = lines[0]?.split(',') ?? [], out = new Map<string, Report[]>()
  if (head[0] !== 'station') return out
  for (const line of lines.slice(1)) {
    const cells = line.split(','), get = (k: string) => cells[head.indexOf(k)]?.trim() ?? ''
    const num = (k: string) => { const s = get(k), v = Number(s); return s === '' || !Number.isFinite(v) ? undefined : v }
    const ms = Date.parse(`${get('valid').replace(' ', 'T')}:00Z`)
    if (!Number.isFinite(ms)) continue
    const f = num('tmpf'), d = num('dwpf'), kt = num('sknt'), vis = num('vsby')
    const names = [1, 2, 3, 4].map((i) => get(`skyc${i}`))
    const decks = names.flatMap((n, i) => {
      if (!(n in COVER)) return []
      // the sky cannot be seen at all: fog or snow down to the ground
      const base = num(`skyl${i + 1}`) ?? (n === 'VV' ? 100 : undefined)
      return base === undefined ? [] : [{ cover: COVER[n], base: base * FOOT }]
    })
    const report: Report = {
      ms, ...readWx(get('wxcodes')),
      temperature: f === undefined ? undefined : (f - 32) / 1.8, dewPoint: d === undefined ? undefined : (d - 32) / 1.8,
      pressure: num('mslp'), wind: kt === undefined ? undefined : kt * KNOT, from: num('drct'), visibility: vis === undefined ? undefined : vis * MILE,
      decks: names.some(Boolean) ? decks : undefined,
    }
    const id = get('station')
    const list = out.get(id)
    if (list) list.push(report)
    else out.set(id, [report])
  }
  for (const list of out.values()) list.sort((a, b) => a.ms - b.ms)
  return out
}

/** `2026-12-27T12:00:00+00:00/P1DT6H` in ms */
export function readSpan(s: string): [from: number, to: number] {
  const [at, span = ''] = s.split('/'), m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/.exec(span), n = (i: number) => Number(m?.[i] ?? 0)
  const from = Date.parse(at)
  return [from, from + ((n(1) * 24 + n(2)) * 60 + n(3)) * 60_000]
}

interface Series { values?: { validTime: string; value: unknown }[] }
interface GridWeather { coverage: string | null; weather: string | null; intensity: string | null }

/** the forecast grid, an hour at a time */
export function readGrid(json: string): Report[] {
  let p: Record<string, Series> | undefined
  try { p = (JSON.parse(json) as { properties?: Record<string, Series> }).properties } catch { return [] }
  if (!p) return []
  const series = (name: string) => (p[name]?.values ?? []).map((v) => { const [from, to] = readSpan(v.validTime); return { from, to, value: v.value } }).filter((v) => Number.isFinite(v.from))
  const names = ['temperature', 'dewpoint', 'skyCover', 'windSpeed', 'windDirection', 'visibility', 'ceilingHeight', 'quantitativePrecipitation', 'weather', 'probabilityOfThunder'] as const
  const all = Object.fromEntries(names.map((n) => [n, series(n)])) as Record<(typeof names)[number], ReturnType<typeof series>>
  const temps = all.temperature
  if (!temps.length) return []
  const out: Report[] = []
  for (let ms = temps[0].from; ms < temps[temps.length - 1].to; ms += 3_600_000) {
    const slot = (n: (typeof names)[number]) => all[n].find((v) => ms >= v.from && ms < v.to)
    const num = (n: (typeof names)[number]) => { const v = slot(n)?.value; return typeof v === 'number' ? v : undefined }
    const wind = num('windSpeed'), sky = num('skyCover'), ceiling = num('ceilingHeight'), thunder = num('probabilityOfThunder') ?? 0
    const water = slot('quantitativePrecipitation'), amount = typeof water?.value === 'number' ? water.value / Math.max(1, (water.to - water.from) / 3_600_000) : 0
    const said = (slot('weather')?.value as GridWeather[] | undefined ?? []).filter((w) => w?.weather)
    const words = said.map((w) => w.weather).join(' '), showers = /showers|thunder/.test(words)
    // "a slight chance of" is not weather one should stand in
    const sure = said.some((w) => !/slight|chance|isolated/.test(w.coverage ?? '') && !/fog|haze|smoke|dust/.test(w.weather ?? ''))
    const kind: RainKind = /freezing/.test(words) ? 'ice' : /sleet|pellets/.test(words) || (/snow/.test(words) && /rain/.test(words)) ? 'sleet' : /snow|flurr/.test(words) ? 'snow' : 'rain'
    out.push({
      ms, temperature: num('temperature'), dewPoint: num('dewpoint'), wind: wind === undefined ? undefined : wind / 3.6, from: num('windDirection'), visibility: num('visibility'),
      // one number for the whole sky: its cloud at the ceiling where a ceiling is given, or higher up
      decks: sky === undefined ? undefined : sky < 6 ? [] : [{ cover: sky / 100, base: ceiling ?? (sky > 60 ? 6500 : NaN) }],
      rain: amount > 0.02 && (sure || amount > 0.3) ? Math.max(0.2, amount) : 0, kind, showers, thunder: thunder >= 50 ? 'here' : thunder >= 25 ? 'near' : null,
    })
  }
  return out
}

/** machines at airports look no higher than 12,000 feet (3,658 m) */
const MACHINE = 3700
/** does this station name cloud a machine cannot see? Then somebody looks */
export const looksHigh = (list: Report[]): boolean => list.some((r) => r.decks?.some((d) => d.base > MACHINE))

/**
 * One station's reports with the sky somebody saw from another. The nearest field is often a machine, which calls a sky
 * shut by high cloud a fair one (Annapolis, 2026-12-27: "scattered", under what Baltimore, a kilometre farther off, had
 * as overcast). What hangs low is the near one's to say, it differs from field to field; what is higher lies over both.
 */
export function skyFrom(near: Report[], seer: Report[]): Report[] {
  const LOW = 2000
  return near.map((r) => {
    let s: Report | null = null
    for (const q of seer) if (q.decks && Math.abs(q.ms - r.ms) < 75 * 60_000 && (!s || Math.abs(q.ms - r.ms) < Math.abs(s.ms - r.ms))) s = q
    const over = s?.decks?.filter((d) => d.base >= LOW)
    return over?.length ? { ...r, decks: [...(r.decks ?? []).filter((d) => d.base < LOW), ...over] } : r
  })
}

/**
 * How deep a deck is, metres: a station says where cloud begins and never where it ends. So it is what such a deck
 * mostly is: deeper the more of the sky it has and the damper the air, filled up by steady rain, thin where it stands in
 * pieces; drifting by a quarter over some hours, the same for everybody at the same time. It ends short of the next
 * deck a station names, for that one was seen as another.
 */
export function depthOf(d: Deck, ms: number, rh: number, wet: number, next = Infinity): number {
  const damp = smooth(0.45, 0.95, rh), whole = smooth(0.6, 1, d.cover), hours = ms / 3_600_000
  const drift = 1 + 0.16 * Math.sin(hours * 0.9 + d.base * 0.004) + 0.1 * Math.sin(hours * 2.3 + d.base * 0.011)
  const usual = d.base > 6000 ? mix(500, 1500, whole) : d.base > 2300 ? mix(280, 520, d.cover) + whole * mix(500, 1500, damp) : mix(260, 420, d.cover) + 260 * damp * whole
  const rained = d.base > 6000 ? 0 : d.base > 2300 ? 1800 : 1500, deep = Math.max(usual * drift, rained * smooth(0.1, 1.5, wet))
  return Math.max(150, wet > 0.3 ? deep : Math.min(deep, next - d.base - 150))
}

/** The report as air. `about` is the simulation at the same place and time: the winds aloft and whatever nobody measured. */
export function airOf(r: Report, about: Air): Air {
  const temperature = r.temperature ?? about.temperature, dewPoint = Math.min(temperature, r.dewPoint ?? temperature - (about.temperature - about.dewPoint))
  const heapBase = Math.max(250, condensationHeight(temperature, dewPoint)), rh = humidity(temperature, dewPoint)
  const cape = r.thunder ? Math.max(1500, about.cape) : lift(temperature, dewPoint, 6.6, 12_000).cape * smooth(100, 900, about.cape)
  const rain = r.rain, kind = r.kind ?? rainKind(temperature, temperature + 1)
  const none = (l: CloudLayer): CloudLayer => ({ ...l, cover: 0 })
  let heaps = about.heaps, low = about.low, mid = about.mid, high = about.high
  if (r.decks) {
    heaps = none(heaps); low = none(low); mid = none(mid)
    // a machine at an airport sees no higher than 3,700 m: thin cloud above that is a guess, and stays a faint one
    high = looksHigh([r]) ? none(high) : { ...high, cover: high.cover * 0.5 }
    const depth = (d: Deck, base = d.base) => depthOf({ cover: d.cover, base }, r.ms, rh, r.showers ? 0 : rain, r.decks!.reduce((a, q) => (q.base > base + 300 ? Math.min(a, q.base) : a), Infinity))
    // Several decks in the middle are two at most, a kilometre or more apart: the upper is the one that shuts the
    // sky (a station counts what is below in with it), and goes where the ice would, as thick as it is
    const middle = r.decks.filter((d) => d.base > 2300 && d.base <= 6000), upper = middle.reduce<Deck | null>((a, d) => (!a || d.cover >= a.cover ? d : a), null)
    const under = upper && middle.some((d) => d.base < upper.base - 1000)
    if (under) high = { cover: upper.cover, base: upper.base, top: upper.base + depth(upper), extinction: 0.004, broken: upper.cover > 0.9 ? 0.1 : 0.6 }
    for (const d of r.decks) {
      if (under && d.base >= upper.base - 1000 && d.base <= 6000) continue
      const base = Number.isFinite(d.base) ? d.base : heapBase
      if (base > 6000) { if (d.cover > high.cover + (under ? 0.1 : 0)) high = { cover: d.cover, base, top: base + depth(d, base), extinction: 0.0009, broken: d.cover > 0.9 ? 0.25 : 1 } }
      else if (base > 2300) { if (d.cover > mid.cover) mid = { cover: d.cover, base, top: base + depth(d, base), extinction: 0.008, broken: d.cover > 0.9 ? 0.1 : 1 } }
      // separate cloud, about where air off this ground would turn to cloud, is cumulus
      else if (d.cover < 0.6 && about.heaps.cover > 0.02 && Math.abs(base - heapBase) < 700) { if (d.cover > heaps.cover) heaps = { cover: d.cover, base, top: base + 450 + 1700 * smooth(50, 1500, cape), extinction: 0.034, broken: 1 } }
      else if (d.cover > low.cover) low = { cover: d.cover, base: Math.max(60, base), top: Math.max(60, base) + depth(d, Math.max(60, base)), extinction: 0.028, broken: d.cover > 0.9 ? 0.12 : 1 }
    }
  }
  const clear = sight(rh, rain, kind)
  return {
    temperature, dewPoint, pressure: r.pressure ?? about.pressure, cape, rain, rainKind: kind,
    // ten miles means ten or more; how much more, the damp says
    visibility: r.visibility === undefined ? clear : r.visibility >= 15_900 ? Math.max(16_000, clear) : clamp(r.visibility, 80, 16_000),
    winds: about.winds.map((w, i) => (i ? w : { height: 10, speed: r.wind ?? w.speed, from: r.from ?? w.from })),
    heaps, low, mid, high,
  }
}
