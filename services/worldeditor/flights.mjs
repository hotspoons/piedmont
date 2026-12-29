// The aircraft that are in the air round a place, for the game's live traffic: GET /api/flights?lat=..&lon=..
//
// The receiver networks that give this away send no CORS header, so a page cannot ask them. This is the smallest thing
// that can: it asks one of them, keeps the answer for everybody who wants the same place, and passes on only what the
// game draws. The network sees this server's address and never a player's.
//
//   adsb.lol   the default. ODbL 1.0: anybody, any use, with credit. 500 questions a day for an address without a key
//   adsb.fi    one a second, but for personal, non-commercial use only; to be chosen by whoever runs the server
//
// Nothing is asked unless somebody wants it now, one question at a time, and none once the day's share is used up.

/** the service's clock and network, replaced in a test */
const REAL = { now: () => Date.now(), fetch: (...a) => fetch(...a), wait: (ms) => new Promise((go) => setTimeout(go, ms)) }

const POINT = (v) => (Math.round(v * 4) / 4).toFixed(2)
/** every: seconds between two questions for one place; gap: between any two; rest: after "too many" without a time named */
export const SOURCES = {
  'adsb.lol': { url: (lat, lon) => `https://api.adsb.lol/v2/point/${lat}/${lon}/250`, every: 30, gap: 1, rest: 600 },
  'adsb.fi': { url: (lat, lon) => `https://opendata.adsb.fi/api/v3/lat/${lat}/lon/${lon}/dist/250`, every: 3, gap: 1.2, rest: 60 },
}
/** questions left for the day below which they are spread out, and below which nobody asks */
const LOW = 60, NONE = 5
/** places kept at once, and seconds after which a kept answer is no answer */
const PLACES = 40, OLD = 150

const num = (v, or = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : or)
const text = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n).replace(/[^\x20-\x7e]/g, '') : '')

/** only what the game draws, and small. Who asked not to be named (PIA, LADD) keeps the shape and loses the name */
export function compact(doc, source, next) {
  const now = num(doc.now, Date.now()), list = [], set = new Map()
  for (const a of Array.isArray(doc.ac) ? doc.ac : []) {
    if (typeof a.hex !== 'string' || typeof a.lat !== 'number' || typeof a.lon !== 'number') continue
    const old = num(a.seen_pos, 0), ground = a.alt_baro === 'ground'
    if (old > 60 || (!ground && typeof a.alt_baro !== 'number' && typeof a.alt_geom !== 'number')) continue
    const flags = num(a.dbFlags), quiet = (flags & 12) !== 0
    const track = typeof a.track === 'number' ? a.track : typeof a.true_heading === 'number' ? a.true_heading : null
    list.push([text(a.hex, 8), quiet ? '' : text(a.flight, 8), text(a.t, 4), text(a.category, 2), +a.lat.toFixed(5), +a.lon.toFixed(5), ground ? 'g' : Math.round(num(a.alt_baro, num(a.alt_geom))), Math.round(num(a.gs) * 10) / 10, track, Math.round(num(a.baro_rate, num(a.geom_rate))), Math.round(old * 10) / 10, flags & 1])
    // what the low ones have set their altimeters to; higher up everybody sets the same standard air
    if (!ground && num(a.alt_baro, 99999) < 9000 && num(a.nav_qnh) > 950 && num(a.nav_qnh) < 1060) { const q = Math.round(a.nav_qnh); set.set(q, (set.get(q) ?? 0) + 1) }
  }
  const said = [...set].flatMap(([q, n]) => Array(n).fill(q)).sort((x, y) => x - y)
  return { v: 1, now, next, source, qnh: said.length ? said[said.length >> 1] : null, list }
}

export class Flights {
  constructor({ source = 'adsb.lol', world = REAL } = {}) {
    this.source = source
    this.world = world
    this.kept = new Map()
    this.queue = Promise.resolve()
    /** null: not told yet */
    this.left = null
    this.until = 0
    this.last = 0
  }

  /** seconds between questions, from what is left of the day */
  get every() {
    const { every } = SOURCES[this.source]
    if (this.left === null || this.left > LOW) return every
    return Math.min(120, Math.max(every, (this.until - this.world.now()) / 1000 / Math.max(1, this.left - NONE)))
  }

  /** { status, body }: the aircraft within 250 nautical miles, at most `every` seconds old */
  async near(lat, lon) {
    if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) return { status: 400, body: { error: 'lat and lon are degrees' } }
    if (!SOURCES[this.source]) return { status: 404, body: { error: 'live flights are turned off on this server' } }
    const key = `${POINT(lat)},${POINT(lon)}`, now = this.world.now()
    const had = this.kept.get(key)
    if (had?.asking) return had.asking
    if (had?.answer && now < had.due) return { status: 200, body: { ...had.answer, next: Math.max(1, Math.ceil((had.due - now) / 1000)) } }
    if (now < this.until && this.left !== null && this.left <= NONE) return { status: 429, body: { error: `${this.source} has no more for today`, retry_s: Math.ceil((this.until - now) / 1000) } }
    const place = had ?? {}
    this.kept.delete(key)
    this.kept.set(key, place)
    if (this.kept.size > PLACES) this.kept.delete(this.kept.keys().next().value)
    place.asking = this.queue.then(() => this.#ask(place, key)).finally(() => { place.asking = null })
    this.queue = place.asking.then(() => {}, () => {})
    return place.asking
  }

  async #ask(place, key) {
    const from = this.source, old = () => (place.answer && this.world.now() - place.at < OLD * 1000 ? { status: 200, body: { ...place.answer, next: 30 } } : null)
    try {
      const early = this.last + SOURCES[from].gap * 1000 - this.world.now()
      if (early > 0) await this.world.wait(early)
      this.last = this.world.now()
      const r = await this.world.fetch(SOURCES[from].url(...key.split(',')), { headers: { 'User-Agent': 'map-bake', Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(15_000) })
      const left = Number(r.headers.get('x-ratelimit-remaining') ?? NaN), reset = Number(r.headers.get('x-ratelimit-reset') ?? NaN), after = Number(r.headers.get('retry-after') ?? NaN)
      if (Number.isFinite(left) && Number.isFinite(reset)) { this.left = left; this.until = this.world.now() + reset * 1000 }
      if (r.status === 429) { this.left = 0; this.until = this.world.now() + (Number.isFinite(after) ? after : SOURCES[from].rest) * 1000 }
      if (!r.ok) return old() ?? { status: r.status === 429 ? 429 : 502, body: { error: `${from}: HTTP ${r.status}` } }
      const next = Math.round(this.every)
      place.answer = compact(await r.json(), from, next)
      place.at = this.world.now()
      place.due = place.at + next * 1000
      return { status: 200, body: place.answer }
    } catch (e) {
      return old() ?? { status: 502, body: { error: `${from}: ${e.message}` } }
    }
  }

  describe() { return { source: this.source, left: this.left, every_s: SOURCES[this.source] ? Math.round(this.every) : null } }
}
