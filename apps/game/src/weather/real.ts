// The weather there really was, is, or is forecast, at the world clock's own date and time.
//
// To this minute it is what the nearest airport weather stations reported, with the storms where the radar saw them;
// after it, the forecast of the US National Weather Service, a week ahead. Between reports, before the first answer,
// without a network, abroad and beyond the forecast it is the simulation: nothing here ever waits. The services see the
// player's network address, so nothing is asked until this weather is chosen.
import { airOf, looksHigh, readGrid, readStations, skyFrom, type Report } from './reports'
import { join, readEcho, tilesFor, towers } from './radar'
import { Simulated, REGION, type Place } from './simulated'
import { mixAir, windAt, type Air, type Cell, type WeatherProvider } from './state'
import type { Ask } from './quiet'

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR
const POINTS = 'https://api.weather.gov/points', ARCHIVE = 'https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py', RADAR = 'https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/ridge::USCOMP-N0Q-'
const FIELDS = 'tmpf,dwpf,drct,sknt,mslp,vsby,skyc1,skyc2,skyc3,skyc4,skyl1,skyl2,skyl3,skyl4,wxcodes'
/** the archive answers one question at a time and turns away whoever asks quickly */
const GAP = 5000
/** metres: farther off than this, another station's sky is another sky */
const SAME_SKY = 70_000
/** a report stands for this long when none follows it */
const STALE = 2.5 * HOUR
/** radar pictures: how old one may be, and the first year they are kept */
const SCAN = 5 * MINUTE, SCAN_STALE = 25 * MINUTE, FIRST_SCAN = Date.UTC(2013, 0, 1)

interface Job { key: string; run(): Promise<boolean> }

export interface RealOptions {
  ask: Ask
  /** new air has arrived: turn to it, do not jump */
  changed(): void
  /** a radar tile's pixels */
  pixels(png: ArrayBuffer): Promise<ArrayLike<number> | null>
  now?(): number
  wait?(ms: number): Promise<void>
}

export class Real implements WeatherProvider {
  /** for the person: where the weather comes from at this moment */
  status = 'asking'
  private about: Simulated
  private stations: string[] | null = null
  private readonly off = new Map<string, number>()
  private grid = ''
  private readonly days = new Map<number, { asked: number; station: string; list: Report[] }>()
  private forecast: { asked: number; list: Report[] } | null = null
  private scan: { ms: number; cells: Cell[] } | null = null
  private job: Job | null = null
  private wanted: Job | null = null
  /** what was turned away: when to ask again, and how often it was */
  private readonly refused = new Map<string, { until: number; times: number }>()
  private readonly lat: number
  private readonly lon: number

  private readonly o: RealOptions

  constructor(place: Place, o: RealOptions) {
    this.o = o
    this.about = new Simulated(place)
    // nobody needs to know the place to better than a few kilometres
    this.lat = Math.round(place.lat * 20) / 20
    this.lon = Math.round(place.lon * 20) / 20
    this.place = place
  }

  private place: Place
  /** the same place with its climate known; false when it is another place */
  settle(place: Place): boolean {
    if (place.lat !== this.place.lat || place.lon !== this.place.lon) return false
    this.place = place
    this.about = new Simulated(place)
    return true
  }

  private wait(ms: number): Promise<void> { return this.o.wait?.(ms) ?? new Promise<void>((r) => { setTimeout(r, ms) }) }
  private now(): number { return this.o.now?.() ?? Date.now() }

  at(x: number, z: number, ms: number): Air {
    const about = this.about.at(x, z, ms), pair = this.around(ms)
    if (!pair) return about
    const [a, b] = pair, make = (r: Report): Air => {
      const air = airOf(r, about)
      // what the towers rain is theirs
      return r.showers && (this.scanned(ms) || r.thunder) ? { ...air, rain: air.rain * 0.25 } : air
    }
    return b && b.ms > a.ms ? mixAir(make(a), make(b), (ms - a.ms) / (b.ms - a.ms)) : make(a)
  }

  cells(x: number, z: number, ms: number): Cell[] {
    const pair = this.around(ms)
    if (!pair) return this.about.cells(x, z, ms)
    const [r] = pair, about = this.about.at(0, 0, ms), [vx, vz] = windAt(about, 4500)
    const stormy = r.thunder !== null || r.showers || about.cape > 300
    if (stormy && ms <= this.now() && ms > FIRST_SCAN) this.wantScan(ms, airOf(r, about).heaps.base)
    const near = (c: Cell) => Math.abs(c.x - x) < REGION && Math.abs(c.z - z) < REGION
    const scan = this.scanned(ms)
    if (scan) return scan.cells.map((c) => ({ ...c, x: c.x + (vx * 0.85 * (ms - scan.ms)) / 1000, z: c.z + (vz * 0.85 * (ms - scan.ms)) / 1000 })).filter(near)
    if (!r.thunder) return []
    // thunder with no picture of it: one storm, crossing with the wind while the report stands
    const s = (ms - r.ms - 25 * MINUTE) / 1000, speed = Math.hypot(vx, vz) || 1, aside = r.thunder === 'near' ? 15_000 : 1500
    const base = airOf(r, about).heaps.base
    return [{ x: vx * 0.85 * s - (vz / speed) * aside, z: vz * 0.85 * s + (vx / speed) * aside, radius: 4800, base, top: 12_000, tower: 1, anvil: 0.9, rain: 40, flashes: 4 }].filter(near)
  }

  private scanned(ms: number) { return this.scan && Math.abs(ms - this.scan.ms) < SCAN_STALE ? this.scan : null }

  /** the reports on either side of a moment, asking for them where they are not there */
  private around(ms: number): [Report, Report | null] | null {
    const now = this.now()
    let list: Report[] | undefined, from = ''
    if (ms <= now + 20 * MINUTE) {
      const day = Math.floor(ms / DAY), held = this.days.get(day)
      // a day that was not over when it was asked for has more to say
      if (!held || (held.asked < (day + 1) * DAY + HOUR && now - held.asked > 10 * MINUTE && ms > held.asked - 20 * MINUTE)) this.want({ key: `day ${day}`, run: () => this.askDay(day) })
      list = held?.list
      from = held ? `station ${held.station}` : ''
    } else if (ms < now + 8 * DAY) {
      if (!this.forecast || now - this.forecast.asked > HOUR) this.want({ key: 'forecast', run: () => this.askForecast() })
      list = this.forecast?.list
      from = 'forecast, National Weather Service'
    }
    let i = -1
    if (list) while (i + 1 < list.length && list[i + 1].ms <= ms) i++
    const a = list?.[i], b = list?.[i + 1]
    if (a && b && b.ms - a.ms < 3 * HOUR) { this.status = from; return [a, b] }
    const one = a && ms - a.ms < STALE ? a : b && b.ms - ms < HOUR ? b : null
    this.status = one ? from : this.job ? 'asking' : 'simulated: nothing is known for this time and place'
    return one ? [one, null] : null
  }

  private wantScan(ms: number, base: number): void {
    // the newest picture takes a few minutes to be put together
    const at = Math.floor(Math.min(ms, this.now() - SCAN) / SCAN) * SCAN
    if (this.scan && Math.abs(this.scan.ms - at) < SCAN) return
    this.want({ key: `scan ${at}`, run: () => this.askScan(at, base) })
  }

  /** One question at a time. A clock that runs fast passes moments nobody will look at again: only the latest wish is kept. */
  private want(job: Job): void {
    if (this.job) { if (job.key !== this.job.key) this.wanted = job; return }
    const no = this.refused.get(job.key)
    if (no && no.until > this.now()) return
    this.job = job
    void job.run().catch(() => false).then(async (ok) => {
      if (ok) { this.refused.delete(job.key); this.o.changed() } else {
        const times = (no?.times ?? 0) + 1
        this.refused.set(job.key, { times, until: this.now() + Math.min(30, 0.5 * 4 ** (times - 1)) * MINUTE })
      }
      await this.wait(GAP)
      this.job = null
      const next = this.wanted
      this.wanted = null
      if (next) this.want(next)
    })
  }

  private async locate(): Promise<boolean> {
    if (this.stations) return this.stations.length > 0
    const p = await this.o.ask(`${POINTS}/${this.lat},${this.lon}`, 'text')
    // no such point: not in the United States
    if (p.status === 404) { this.stations = []; return false }
    if (p.status !== 200) return false
    const { forecastGridData, observationStations } = (JSON.parse(p.body) as { properties: { forecastGridData: string; observationStations: string } }).properties
    // only ever back to the service that was asked
    if (![forecastGridData, observationStations].every((u) => new URL(u).origin === 'https://api.weather.gov')) return false
    const s = await this.o.ask(observationStations, 'text')
    if (s.status !== 200) return false
    this.grid = forecastGridData
    const ids = (JSON.parse(s.body) as { features: { properties: { stationIdentifier: string; distance?: { value?: number } } }[] }).features.map((f) => { this.off.set(f.properties.stationIdentifier.replace(/^K(?=...$)/, ''), f.properties.distance?.value ?? 0); return f.properties.stationIdentifier })
    // the archive drops the K of the lower states; five and more letters are private stations, not airports
    this.stations = ids.filter((id) => /^[A-Z][A-Z0-9]{3}$/.test(id)).slice(0, 8).map((id) => (id[0] === 'K' ? id.slice(1) : id))
    return this.stations.length > 0
  }

  private async askDay(day: number): Promise<boolean> {
    if (!(await this.locate())) return false
    const iso = (t: number) => `${new Date(t).toISOString().slice(0, 16)}Z`, asked = this.now()
    const q = `${this.stations!.map((s) => `station=${s}`).join('&')}&data=${FIELDS}&sts=${iso(day * DAY - 90 * MINUTE)}&ets=${iso(Math.min(asked, (day + 1) * DAY + 90 * MINUTE))}&tz=Etc/UTC&format=onlycomma&missing=empty&trace=0.0001&report_type=3&report_type=4`
    const a = await this.o.ask(`${ARCHIVE}?${q}`, 'text')
    if (a.status !== 200) return false
    const all = readStations(a.body), looked = (l: Report[]) => l.filter((r) => r.decks && r.temperature !== undefined)
    const most = Math.max(0, ...[...all.values()].map((l) => looked(l).length))
    // the nearest that kept watching; many small fields go home at night or see no sky
    const station = this.stations!.find((s) => { const n = looked(all.get(s) ?? []).length; return n > 0 && n >= Math.min(20, most * 0.6) })
    if (!station) return false
    this.days.delete(day)
    const list = looked(all.get(station)!)
    // and the nearest where somebody looks up, for what is above a machine's reach
    const seer = looksHigh(list) ? undefined : this.stations!.find((s) => s !== station && (this.off.get(s) ?? 0) < SAME_SKY && looksHigh(all.get(s) ?? []))
    this.days.set(day, { asked, station: seer ? `${station}, the high cloud from ${seer}` : station, list: seer ? skyFrom(list, all.get(seer)!) : list })
    if (this.days.size > 40) this.days.delete(this.days.keys().next().value!)
    return true
  }

  private async askForecast(): Promise<boolean> {
    if (!(await this.locate())) return false
    const a = await this.o.ask(this.grid, 'text')
    const list = a.status === 200 ? readGrid(a.body) : []
    if (!list.length) return false
    this.forecast = { asked: this.now(), list }
    return true
  }

  private async askScan(at: number, base: number): Promise<boolean> {
    const where = tilesFor(this.lat, this.lon, REGION), stamp = new Date(at).toISOString().replace(/\D/g, '').slice(0, 12), tiles: (Uint8Array | null)[] = []
    for (const path of where.paths) {
      const url = `${RADAR}${stamp}/${path}.png`
      let t = await this.o.ask(url, 'bytes')
      // it fails now and then while it draws an old picture, and has it a moment later
      if (t.status >= 500) { await this.wait(3000); t = await this.o.ask(url, 'bytes') }
      // turned away: the rest would be too. A tile that is lost is a hole, and half the picture is better than none
      if (t.status === 429) return false
      const px = t.status === 200 ? await this.o.pixels(t.body) : null
      tiles.push(px ? readEcho(px) : null)
    }
    if (tiles.filter(Boolean).length * 2 < tiles.length) return false
    this.scan = { ms: at, cells: towers(join(tiles, where, this.place.lat, this.place.lon), REGION, base) }
    return true
  }
}

/** in the browser: a PNG as RGBA */
export async function pixels(png: ArrayBuffer): Promise<ArrayLike<number> | null> {
  try {
    const picture = await createImageBitmap(new Blob([png], { type: 'image/png' }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
    const c = new OffscreenCanvas(picture.width, picture.height), g = c.getContext('2d')!
    g.drawImage(picture, 0, 0)
    return g.getImageData(0, 0, c.width, c.height).data
  } catch { return null }
}
