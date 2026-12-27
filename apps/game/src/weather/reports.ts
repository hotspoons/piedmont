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
    high = r.decks.some((d) => d.base > 3700) ? none(high) : { ...high, cover: high.cover * 0.5 }
    for (const d of r.decks) {
      const base = Number.isFinite(d.base) ? d.base : heapBase
      if (base > 6000) { if (d.cover > high.cover) high = { cover: d.cover, base, top: base + 900, extinction: 0.0009, broken: d.cover > 0.9 ? 0.25 : 1 } }
      else if (base > 2300) { if (d.cover > mid.cover) mid = { cover: d.cover, base, top: base + (rain > 0.3 ? 1500 : 380), extinction: 0.008, broken: d.cover > 0.9 ? 0.1 : 1 } }
      // separate cloud, about where air off this ground would turn to cloud, is cumulus
      else if (d.cover < 0.6 && about.heaps.cover > 0.02 && Math.abs(base - heapBase) < 700) { if (d.cover > heaps.cover) heaps = { cover: d.cover, base, top: base + 450 + 1700 * smooth(50, 1500, cape), extinction: 0.034, broken: 1 } }
      else if (d.cover > low.cover) low = { cover: d.cover, base: Math.max(60, base), top: Math.max(60, base) + mix(380, 1500, smooth(0.1, 1.5, r.showers ? 0 : rain)), extinction: 0.028, broken: d.cover > 0.9 ? 0.12 : 1 }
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
