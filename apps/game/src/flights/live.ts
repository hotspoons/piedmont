// The aircraft that are really there, from the editor service's `/api/flights` (services/worldeditor/flights.mjs), which
// asks a public receiver network and keeps the answer for everybody. The networks answer no web page directly.
//
// Nothing here waits: until the first answer, and when none comes, there is no live traffic and the system shows the
// simulation. What is shown is `behind` seconds old, so nearly always between two reports and not guessed after one.
import { kindOf } from './kinds'
import { Track, type Craft, type Report } from './track'

/** what the service sends; a row is [id, callsign, type, category, lat, lon, feet or "g", knots, track, feet a minute, seconds old, military] */
export interface Answer {
  v: 1
  /** ms, by the source's own clock */
  now: number
  /** seconds until there will be something new */
  next: number
  source: string
  /** hPa: what the aircraft below 10,000 ft have set, so their heights can be told from the sea */
  qnh: number | null
  list: [string, string, string, string, number, number, number | 'g', number, number | null, number, number, 0 | 1][]
}

/** the server's own answer, or why there is none */
export type AskFlights = (lat: number, lon: number) => Promise<{ status: number; body: Answer | null }>

const FT = 0.3048, KT = 0.514444, DEG = Math.PI / 180
/** seconds without a word after which it is gone; near an airport they go quiet when they park */
const LOST = 100

export const askService: AskFlights = async (lat, lon) => {
  try {
    const r = await fetch(`/api/flights?lat=${lat}&lon=${lon}`, { signal: AbortSignal.timeout(20_000) })
    // a server without this service answers with a page, or 404
    if (!r.ok || !(r.headers.get('content-type') ?? '').includes('json')) return { status: r.ok ? 404 : r.status, body: null }
    const body = (await r.json()) as Answer
    return body?.v === 1 && Array.isArray(body.list) ? { status: 200, body } : { status: 502, body: null }
  } catch { return { status: 0, body: null } }
}

export class Live {
  /** for the person: where this comes from, or why there is nothing */
  status = 'asking'
  /** the source to credit, once it has answered */
  source = ''
  readonly crafts = new Map<string, Craft>()
  private asking = false
  private due = 0
  private failures = 0
  private heard = -Infinity
  private pace = 30
  /** ms: the source's clock less this one's */
  private skew = 0
  private latest = 0

  private readonly lat: number
  private readonly lon: number
  private readonly ground: (lon: number, lat: number) => number
  private readonly ask: AskFlights

  /** `ground` is the height of the nearest field, for those that stand on it */
  constructor(at: { lat: number; lon: number }, ground: (lon: number, lat: number) => number, ask: AskFlights = askService) {
    // a quarter of a degree: nobody needs to know the place better, and neighbours share an answer
    this.lat = Math.round(at.lat * 4) / 4
    this.lon = Math.round(at.lon * 4) / 4
    this.ground = ground
    this.ask = ask
  }

  /** has anything been heard lately enough to show? */
  fresh(now: number): boolean { return now - this.heard < (LOST + this.pace) * 1000 }

  /** the moment that is shown */
  moment(now: number): number { return now + this.skew - (this.pace + 4) * 1000 }

  tick(now: number): void {
    this.latest = now
    if (!this.asking && now >= this.due) {
      this.asking = true
      void this.ask(this.lat, this.lon).then(({ status, body }) => {
        this.asking = false
        const t = this.latest
        if (body) {
          this.failures = 0
          this.pace = Math.max(5, Math.min(120, body.next))
          this.due = t + this.pace * 1000
          this.heard = t
          this.source = body.source
          this.status = `live from ${body.source}`
          this.take(body, t)
          return
        }
        this.failures++
        // half a minute, two, eight, then every half hour
        this.due = t + Math.min(1800, 30 * 4 ** (this.failures - 1)) * 1000
        this.status = status === 404 ? 'simulated: this server has no live flights' : status === 401 || status === 403 ? 'simulated: live flights need a sign-in' : status === 429 ? 'simulated: the source has no more for today' : 'simulated: the source does not answer'
      })
    }
    const at = this.moment(now)
    for (const [id, c] of this.crafts) if (at - c.track.last.ms > LOST * 1000) this.crafts.delete(id)
  }

  private take(a: Answer, now: number): void {
    const skew = a.now - now, shown = this.moment(now)
    // a clock that is set wrong must not put everybody in the past; small changes are only the way here
    if (Math.abs(skew - this.skew) > 3000) this.skew = skew
    const off = a.qnh ? (a.qnh - 1013.25) * 8.3 : 0
    for (const [id, callsign, type, category, lat, lon, feet, knots, track, fpm, old, mil] of a.list) {
      const as = kindOf(type, category)
      if (!as || !Number.isFinite(lat) || !Number.isFinite(lon)) continue
      const had = this.crafts.get(id), ground = feet === 'g'
      const r: Report = {
        ms: a.now - old * 1000, lat, lon, ground,
        // the transponder's height goes by standard air; the day's own pressure is put back
        alt: ground ? this.ground(lon, lat) : feet * FT + off,
        speed: knots * KT, track: track === null ? had?.track.last.track ?? 0 : track * DEG, climb: ground ? 0 : (fpm * FT) / 60,
      }
      if (had) { had.track.add(r, shown); if (callsign) had.callsign = callsign } else this.crafts.set(id, { id, callsign, type, kind: as.kind, sure: as.sure, airline: airlineOf(callsign), military: !!mil, track: new Track([r]) })
    }
  }
}

/** the three letters before a flight number; a private registration has none */
export const airlineOf = (callsign: string): string => /^([A-Z]{3})\d/.exec(callsign)?.[1] ?? ''
