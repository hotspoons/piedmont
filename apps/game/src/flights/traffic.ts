// Air traffic in a running world: the state (system.ts), the drawing (visuals/flights.ts), and what they need of a map.
// main.ts calls `open` for each map and `frame` for each picture.
import type * as THREE from 'three'
import type { MapMark } from '../game/map/mapink'
import { FlightsDraw, type FlightView } from '../visuals/flights'
import { DATA_BASE } from '../world/site'
import { readAirports, type Airport } from './airports'
import { FLIGHTS, FlightSystem, type FlightsChoice, type Shown } from './system'

/** what a frame knows; `ground` is the scene's height of the ground at a place, null where there is none */
export interface TrafficFrame extends FlightView {
  /** the FLIGHTS knob */
  choice: number
  amount: number
  /** the moment whose traffic is wanted, in milliseconds */
  ms: number
  /** real seconds since the last frame */
  dt: number
  relief: { by: number; from: number }
  groundAt(x: number, z: number): number | null
}

/** the map's `web/airports.json` (bake/piedmont_bake/airports.py), if it was baked; without it there are only overflights */
async function loadAirports(slug: string): Promise<Airport[]> {
  try {
    const r = await fetch(`${DATA_BASE}/sites/${slug}/web/airports.json`, { cache: 'no-cache', signal: AbortSignal.timeout(30000) })
    if (!r.ok) return []
    const text = (await r.text()).trimStart() // a dev server answers a missing file with a page
    return text.startsWith('{') ? readAirports(JSON.parse(text)) : []
  } catch {
    return []
  }
}

export class AirTraffic {
  readonly system = new FlightSystem()
  readonly draw = new FlightsDraw()
  /** whom live data on the screen is owed to changed: `adsb.lol`, `adsb.fi`, or nobody */
  onCredit: (source: string) => void = () => {}
  private slug = ''
  private credit = ''

  constructor(scene: THREE.Scene) { scene.add(this.draw.group) }

  open(slug: string, at: { lon: number; lat: number; h?: number }): void {
    this.slug = slug
    this.system.setPlace(at, 0, [])
    void loadAirports(slug).then((airports) => { if (airports.length && this.slug === slug) this.system.setPlace(at, this.system.base, airports) })
  }

  frame(f: TrafficFrame): void {
    const s = this.system
    s.choose(FLIGHTS[Math.round(f.choice)] ?? 'off')
    s.base = f.ground
    s.relief = f.relief
    s.set(f.amount, f.air.winds[0]?.from ?? 270)
    s.tick(Date.now(), f.ms, f.dt, f.camera.position)
    // on this map's own ground an aircraft stands on what is drawn, not on the height a list gives its field
    for (const a of s.shown.values()) if (a.above < 60 && Math.abs(a.x) < 20_000 && Math.abs(a.z) < 20_000) {
      const g = f.groundAt(a.x, a.z)
      if (g !== null && (a.ground || a.y < g)) a.y = g
    }
    this.draw.update(s.shown.values(), f)
    if (s.credit !== this.credit) this.onCredit((this.credit = s.credit))
  }

  /** the nearest few for the map, with what they are */
  marks(x: number, z: number, within = 15_000, most = 12): MapMark[] {
    return [...this.system.shown.values()].map((s) => ({ s, d: Math.hypot(s.x - x, s.z - z) })).filter((q) => q.d < within).sort((a, b) => a.d - b.d).slice(0, most)
      .map(({ s }) => ({ id: `flight:${s.id}`, x: s.x, y: -s.z, kind: 'thing', icon: s.craft.kind.rotor ? 'm-helicopter' : s.craft.kind.engines.prop ? 'm-plane' : 'm-jet', label: flightLabel(s) }))
  }
}

/** `DAL1234 Airbus A321`; a type that was guessed from its size is not named as if it were known */
export const flightLabel = (s: Shown): string => [s.craft.callsign, s.craft.sure ? s.craft.kind.name : s.craft.type].filter(Boolean).join(' ') || s.craft.kind.name

export type { FlightsChoice }
