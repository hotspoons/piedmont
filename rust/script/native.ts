// A game of ours in the native engine: the game's own `GameRun`, unchanged, with the Rust world behind it where a page
// has three.js behind it. This file is the whole of what differs, and `crates/host/src/live.rs` is its other side.
//
// Rust brings `__now` (numbers both sides write, places in `N`), `__num` (a question with a number for an answer,
// `Q`) and `__ask` (everything rarer, as JSON). Site metres here: x east, y north, z up. What the native engine has not
// got is said once and does nothing, as in a dry run.
import '../../apps/game/src/game/vehicles/library'
import { ActorWorld } from '../../apps/game/src/game/actors/actorworld'
import { weaponPresetDoc } from '../../apps/game/src/game/combat/weaponpresets'
import { ModeEvents, type ModesApi } from '../../apps/game/src/game/modes/api'
import { modeState, STILL } from '../../apps/game/src/game/modes/motion'
import type { ModeId } from '../../apps/game/src/game/modes/registry'
import { Crowd, type NpcEvent } from '../../apps/game/src/game/npc/crowd'
import { Pickups } from '../../apps/game/src/game/powers/pickups'
import { Powers, type PowerEvent } from '../../apps/game/src/game/powers/powers'
import type { PlaceRoad, PlaceRoof, PlacesHost } from '../../apps/game/src/game/session/places'
import type { PickupTaken } from '../../apps/game/src/game/session/powersapi'
import { type GameDef, GameRun, type ProgramHost, type TrafficCar } from '../../apps/game/src/game/session/program'
import { hooksOf, Ridden } from '../../apps/game/src/game/vehicles/hooks'
import { VEHICLES } from '../../apps/game/src/game/vehicles/registry'
import { urbanIndex } from '../../apps/game/src/world/streetsection'

declare const __now: Float64Array, __num: (q: number, a?: number, b?: number, c?: number, d?: number, e?: number) => number, __ask: (what: string, json: string) => string

/** goes up when a number in `N` or `Q`, or an answer of `ask`, changes its meaning; new ones go at the end */
export const ABI = 1
const N = { x: 0, y: 1, z: 2, heading: 3, speed: 4, slide: 5, slip: 6, wheelslip: 7, grounded: 8, damage: 9, yaw: 10, pitch: 11, roll: 12, vx: 13, vy: 14, vz: 15, throttle: 16, brake: 17, steer: 18, hand: 19, wallX: 20, wallY: 21, car: 22 } as const
const Q = { ground: 0, edge: 1, inside: 2, wall: 3, push: 4 } as const

const n = __now, num = (v: number) => (Number.isNaN(v) ? null : v)
const ask = <T>(what: string, v: unknown = null): T => JSON.parse(__ask(what, JSON.stringify(v))) as T
const ground = (x: number, y: number) => num(__num(Q.ground, x, y))
const inside = (x: number, y: number, pad: number) => __num(Q.inside, x, y, pad) === 1

const told = new Set<string>()
/** once for each thing */
const missing = (what: string) => { if (!told.has(what)) { told.add(what); console.warn(`${what}: not in the native engine yet`) } }

/* ---- the map ---- */

interface Baked { coords?: number[][]; name?: string | null; ref?: string | null; ident?: string; lanes?: number | null }
interface House { ring: number[][]; area_m2?: number; height_m?: number; roof?: string; rect?: { yaw_deg: number } }
interface Manifest { bbox: [number, number, number, number]; spine?: Baked; branches?: Baked[]; buildings?: House[] }

/** `siteplaces.ts`, on the Rust map. Water is not in it: the native engine has none yet */
function placesOf(): PlacesHost {
  let made: Manifest | null = null, roads: PlaceRoad[] | null = null, roofs: PlaceRoof[] | null = null
  const map = () => (made ??= ask<Manifest>('map'))
  const road = (b: Baked, urban: boolean): PlaceRoad => {
    const c = b.coords!, along = [0]
    for (let i = 1; i < c.length; i++) along.push(along[i - 1] + Math.hypot(c[i][0] - c[i - 1][0], c[i][1] - c[i - 1][1]))
    const lanes = b.lanes ?? 2, length = along[along.length - 1]
    return {
      name: b.name ?? b.ref ?? b.ident ?? '', length, half: lanes * 1.8, lanes, urban,
      at: (s) => {
        let lo = 0, hi = c.length - 2
        while (lo < hi) { const m = (lo + hi + 1) >> 1; if (along[m] <= s) lo = m; else hi = m - 1 }
        const l = Math.max(1e-6, along[lo + 1] - along[lo]), dx = (c[lo + 1][0] - c[lo][0]) / l, dy = (c[lo + 1][1] - c[lo][1]) / l, t = Math.max(0, Math.min(l, s - along[lo]))
        const x = c[lo][0] + dx * t, y = c[lo][1] + dy * t
        return { x, y, z: ground(x, y) ?? c[lo][2] ?? 0, dx, dy }
      },
    }
  }
  return {
    bounds: () => map().bbox,
    roads: () => {
      if (roads) return roads
      const m = map(), ix = urbanIndex(m.buildings as Parameters<typeof urbanIndex>[0])
      return (roads = [m.spine, ...(m.branches ?? [])].filter((b): b is Baked => (b?.coords?.length ?? 0) > 1).map((b) => road(b, ix.branch(b.coords as Parameters<typeof ix.branch>[0]))).filter((r) => r.length > 1))
    },
    roofs: () => (roofs ??= (map().buildings ?? []).filter((b) => b.roof === 'flat' && (b.area_m2 ?? 0) > 90).flatMap((b) => {
      const x = b.ring.reduce((s, p) => s + p[0], 0) / b.ring.length, y = b.ring.reduce((s, p) => s + p[1], 0) / b.ring.length, g = ground(x, y), up = Math.max(2.5, b.height_m ?? 6)
      return g !== null && inside(x, y, 0.01) ? [{ x, y, z: g + up, up, yaw_deg: b.rect?.yaw_deg ?? 0 }] : []
    })),
    ground, edge: (x, y) => __num(Q.edge, x, y), shut: inside,
  }
}

/* ---- the session ---- */

class Session {
  readonly run: GameRun
  private readonly actors = new ActorWorld()
  private readonly places = placesOf()
  private readonly modes = new ModeEvents()
  private id = ask<string>('vehicle')
  private ridden: Ridden | null = null
  private crowd: Crowd | null = null
  private readonly lying = new Pickups(ground)
  private was: { x: number; y: number; z: number } | null = null
  private rise: number | null = 4
  private outFor = 0
  private readonly heard = new Set<(e: NpcEvent) => void>()
  private readonly cast = new Set<(e: PowerEvent) => void>()
  private readonly took = new Set<(e: PickupTaken) => void>()
  private shown = ''

  constructor(def: GameDef) { this.run = new GameRun(this.host(), def) }

  private people(): Crowd {
    if (this.crowd) return this.crowd
    this.crowd = new Crowd(this.actors, {
      floor: (x, y) => ground(x, y),
      wall: (x, y, z, dx, dy) => { const t = num(__num(Q.wall, x, y, z, dx, dy)); return t === null ? null : { t, nx: n[N.wallX], ny: n[N.wallY] } },
      open: (x, y) => this.places.edge(x, y) > 0.6 && !inside(x, y, 0.6) && ground(x, y) !== null,
      // round and round, a little further out each time
      room: (x, y) => { for (let i = 0; i < 60; i++) { const r = i * 0.42, a = i * 2.4, u = x + Math.cos(a) * r, v = y + Math.sin(a) * r, z = ground(u, v); if (z !== null && !inside(u, v, 0.4)) return { x: u, y: v, z } } return null },
    })
    new Powers(this.crowd)
    return this.crowd
  }

  /** gets into a car of the library or of the game's own; anything that is not a car is said to be missing */
  private ride(id: string, at?: { x: number; y: number; yaw_deg?: number }): boolean {
    const v = VEHICLES.get(id)
    if (!v) return false
    if (v.def.movement.model !== 'car') { missing(`getting about by ${v.def.name} (${v.def.movement.model})`); return false }
    const no = ask<string | null>('ride', { id, def: v.def, at: at ? [at.x, at.y, at.yaw_deg ?? null] : null })
    if (no) { console.warn(no); return false }
    const was = this.id
    this.ridden?.leave()
    this.ridden = null
    this.id = id
    if (was !== id) this.modes.tell('change', { mode: id as ModeId, was: was as ModeId, x: n[N.x], y: n[N.y] })
    return true
  }

  private host(): ProgramHost {
    const cars = () => VEHICLES.list().filter((v) => v.def.movement.model === 'car').map((v) => v.id as ModeId)
    const modes: ModesApi = {
      current: () => this.id as ModeId, offered: cars, set: (id, at) => (id === null ? (missing('the free camera'), false) : this.ride(id, at)),
      offer: () => {}, lock: () => {}, keys: () => {}, enter: () => false, exit: () => { missing('getting out'); return false },
      place: (id) => { missing(`leaving a vehicle standing (${id})`); return 0 }, remove: () => {}, on: (k, fn) => this.modes.on(k, fn),
    }
    return {
      actors: this.actors, places: this.places, modes, ground,
      hide: (what) => missing(`hiding ${what}`), preset: () => missing('looks (api.preset)'), setTime: () => missing('the time of day'), setWeather: () => missing('weather'),
      transport: (m) => { if (m !== this.id) this.ride(m) },
      say: (t) => { ask('say', t) },
      waypoint: (at, text) => { ask('waypoint', at && { at: [at.x, at.y], text: text ?? '' }) },
      playerAt: () => ({ x: n[N.x], y: n[N.y], z: n[N.z] }), playerSpeed: () => Math.abs(n[N.speed]), playerHeading: () => n[N.heading],
      objectives: { show: (items) => { ask('todo', items.map((i) => [i.title, !!i.done])) } },
      onFinish: (_o, r) => { ask('end', r ? [r.title, r.text, ...(r.winnings ? [`${r.winnings.currency}${r.winnings.total}`] : []), ...r.stats.map((s) => `${s.label}: ${s.value}`)].filter(Boolean).join('  ') : _o) },
      physics: {
        car: () => ({ speed: n[N.speed], slide: n[N.slide], slip: n[N.slip], wheelslip: n[N.wheelslip], grounded: n[N.grounded], airborne: !n[N.grounded], damage: n[N.damage] }),
        setProfile: (id, over) => { const no = ask<string | null>('handling', { id, over: over ?? {} }); if (no) console.warn(no) },
      },
      layers: { trafficCars: (near, radius, max) => ask<TrafficCar[]>('cars', { x: near?.x ?? n[N.x], y: near?.y ?? n[N.y], radius, max }) },
      people: {
        crowd: () => this.people(), peek: () => this.crowd, placed: () => [], place: () => [], allow: () => {}, rise: (s) => { this.rise = s }, weapon: weaponPresetDoc,
        listen: (fn) => { this.heard.add(fn); return () => this.heard.delete(fn) }, reset: () => { this.crowd?.clear(); this.crowd?.restore() },
      },
      powers: {
        pickups: () => this.lying, placed: () => [], place: () => null,
        listen: (fn) => { this.cast.add(fn); return () => this.cast.delete(fn) }, taken: (fn) => { this.took.add(fn); return () => this.took.delete(fn) },
      },
    }
  }

  /** what the vehicle's hooks make of the keys: `carHooks` in main.ts */
  before(dt: number): void {
    if (!n[N.car] || (!this.ridden && !hooksOf(this.id))) return
    const s = modeState({ x: n[N.x], y: n[N.z], z: -n[N.y] }, n[N.yaw] + Math.PI / 2)
    Object.assign(s, { vel: { x: n[N.vx], y: n[N.vy], z: n[N.vz] }, speed: n[N.speed], slide: n[N.slide], steer: n[N.steer] * 0.45, effort: n[N.throttle], pitch: n[N.pitch], roll: n[N.roll], grounded: n[N.grounded] > 0 })
    const asked = { ...STILL, fwd: n[N.throttle] - n[N.brake], side: n[N.steer], jump: n[N.hand] > 0 }
    this.ridden ??= new Ridden(this.id, s, asked, null, (x, y, z) => { __num(Q.push, x, y, z) })
    const c = this.ridden.before(s, asked, dt), keep = (v: number, was: number) => (Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : was)
    if (c.fwd !== asked.fwd) { const f = keep(c.fwd, asked.fwd); n[N.throttle] = Math.max(0, f); n[N.brake] = Math.max(0, -f) }
    n[N.steer] = keep(c.side, asked.side)
    n[N.hand] = c.jump ? 1 : 0
  }

  /** time passes for everybody, and then the program has its frame */
  frame(dt: number): void {
    const c = this.crowd, r = this.run, at = { x: n[N.x], y: n[N.y], z: n[N.z] }
    if (n[N.car]) this.ridden?.after(dt)
    if (c?.powers) {
      const { me } = c
      Object.assign(me, at, { vx: n[N.vx], vy: -n[N.vz], yaw: -n[N.yaw], afoot: !n[N.car] })
      c.step(dt, n[N.car] ? [{ ...at, vx: me.vx, vy: me.vy, r: 1.3, mine: true }] : [])
      this.outFor = me.f.act === 'out' ? this.outFor + dt : 0
      if (this.rise !== null && this.outFor > this.rise) c.revive(me.e)
      for (const e of c.drain()) for (const fn of this.heard) fn(e)
      c.powers.step(dt)
      for (const e of c.powers.drain()) for (const fn of this.cast) fn(e)
      for (const p of this.lying.step(dt, { ...at, girth: me.afoot ? 0.35 : 1.6, afoot: me.afoot }, this.was, (x) => c.powers!.take(me.e, x, weaponPresetDoc))) {
        if (p.name) ask('say', p.name)
        for (const fn of this.took) fn({ id: p.id, name: p.name, gives: p.gives, item: p.item, x: p.x, y: p.y, z: p.z })
      }
    }
    this.was = at
    r.tick(dt)
    // things and people as blocks: middle, half sizes, turn, colour
    const marks: number[][] = []
    for (const p of this.lying.list) if (!p.backAt) {
      const ink = [(p.colour >> 16) & 255, (p.colour >> 8) & 255, p.colour & 255]
      marks.push([p.x, p.y, p.z + 0.9, 0.35, 0.35, 0.35, r.facts().time * 2, ...ink])
      if (p.beam) marks.push([p.x, p.y, p.z + 30, 0.12, 0.12, 28, 0, ...ink])
    }
    for (const s of c?.list ?? []) if (s.f.act !== 'out') { const foe = s.team === 'hush' || s.foe === c!.me.e; marks.push([s.x, s.y, s.z + 0.75, 0.16, 0.24, 0.75, s.yaw, ...(foe ? [92, 70, 120] : [205, 150, 60])], [s.x, s.y, s.z + 1.62, 0.12, 0.11, 0.13, s.yaw, 205, 160, 130]) }
    const gauges = this.ridden?.gauges().map((g) => `${g.label} ${g.value}`) ?? []
    const board = [r.goalText, [r.score ? `${r.currency ?? ''}${Math.round(r.score)}` : '', ...gauges].filter(Boolean).join(' | ')]
    ask('marks', marks)
    if (board.join('\n') !== this.shown) { this.shown = board.join('\n'); ask('board', board) }
  }
}

let session: Session | null = null
/** what Rust calls. `begin` comes back at once; a game whose `setup` waits for something goes on when it has it */
const live = {
  abi: ABI,
  begin(def: GameDef): void {
    if (!def || typeof def !== 'object') throw new Error('the program has no default export: it should end with `export default defineGame({ ... })`')
    session = new Session(def)
    ask('title', def.title ?? '')
    void session.run.start().then((ok) => { if (!ok) ask('failed', session!.run.error) })
  },
  before(dt: number): void { session?.before(dt) },
  frame(dt: number): void { session?.frame(dt) },
  stop(): void { session?.run.stop(); session = null },
  /** for tests and whoever asks from outside */
  state(): string { const r = session?.run; return JSON.stringify(r ? { outcome: r.outcome, error: r.error, score: r.score, goal: r.goalText, said: r.messages.map((m) => m.text) } : null) },
}
export default live
