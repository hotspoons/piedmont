// A game of ours in the native engine: the game's own `GameRun`, unchanged, with the Rust world behind it where a page
// has three.js behind it. This file is the whole of what differs, and `crates/host/src/live.rs` is its other side.
//
// Rust brings `__now` (numbers both sides write, places in `N`), `__num` (a question with a number for an answer,
// `Q`) and `__ask` (everything rarer, as JSON). Site metres here: x east, y north, z up. What the native engine has not
// got is said once and does nothing, as in a dry run.
import '../../apps/game/src/game/vehicles/library'
import { ActorWorld } from '../../apps/game/src/game/actors/actorworld'
import { weaponPresetDoc } from '../../apps/game/src/game/combat/weaponpresets'
import { ModeEvents, type ModePlace, type ModesApi } from '../../apps/game/src/game/modes/api'
import { modeState, STILL, type Around, type Intent, type ModeState } from '../../apps/game/src/game/modes/motion'
import type { ModeId } from '../../apps/game/src/game/modes/registry'
import { Crowd, type Mover, type NpcEvent } from '../../apps/game/src/game/npc/crowd'
import { Fists } from '../../apps/game/src/game/npc/hands'
import { heldOf } from '../../apps/game/src/game/npc/held'
import { Pickups } from '../../apps/game/src/game/powers/pickups'
import { Powers, type PowerEvent } from '../../apps/game/src/game/powers/powers'
import type { Lying, PlaceRoad, PlaceRoof, PlacesHost } from '../../apps/game/src/game/session/places'
import { unanswered, type Answer, type Question } from '../../apps/game/src/game/session/questions'
import type { PickupTaken } from '../../apps/game/src/game/session/powersapi'
import { type GameDef, GameRun, type ProgramHost, type TrafficCar, type TrafficHitInfo } from '../../apps/game/src/game/session/program'
import { hooksOf, Ridden } from '../../apps/game/src/game/vehicles/hooks'
import { VEHICLES } from '../../apps/game/src/game/vehicles/registry'
import { urbanIndex } from '../../apps/game/src/world/streetsection'

declare const __now: Float64Array, __num: (q: number, a?: number, b?: number, c?: number, d?: number, e?: number) => number, __ask: (what: string, json: string) => string

/** goes up when a number in `N` or `Q`, or an answer of `ask`, changes its meaning; new ones go at the end */
export const ABI = 1
const N = { x: 0, y: 1, z: 2, heading: 3, speed: 4, slide: 5, slip: 6, wheelslip: 7, grounded: 8, damage: 9, yaw: 10, pitch: 11, roll: 12, vx: 13, vy: 14, vz: 15, throttle: 16, brake: 17, steer: 18, hand: 19, wallX: 20, wallY: 21, car: 22, rider: 23, foot: 24, first: 25, lookYaw: 26, lookPitch: 27, facing: 28, want: 29, quick: 38, taps: 39, hands: 40, /* 41 was `fight` */ eye: 42, way: 45, girth: 48, skip: 49, told: 50, at: 51, phase: 54, effort: 55, turned: 56, path: 57, lever: 58, off: 59, cross: 60, mouth: 61 } as const
const Q = { ground: 0, edge: 1, inside: 2, wall: 3, push: 4, support: 5, sweep: 6, block: 7, room: 8, soft: 11, wet: 12 } as const
/** the controls that are presses, by their bit in `N.taps` */
const TAP = { strike: 1, heavy: 2, guard: 4, dodge: 8, cast: 16, nextSpell: 32, nextWeapon: 64, fire: 128, objPrev: 256, objNext: 512, seat: 1024, out: 2048, pull: 4096 } as const
/** what a game may put something on, by its bit in `N.cross` */
const CROSS = ['up', 'down', 'left', 'right', 'confirm', 'back'] as const

const n = __now, num = (v: number) => (Number.isNaN(v) ? null : v)
const ask = <T>(what: string, v: unknown = null): T => JSON.parse(__ask(what, JSON.stringify(v))) as T
const ground = (x: number, y: number) => num(__num(Q.ground, x, y))
const inside = (x: number, y: number, pad: number) => __num(Q.inside, x, y, pad) === 1

/** the world as a vehicle's hooks ask it; three's frame */
const around: Around = {
  support: (x, z, y) => num(__num(Q.support, x, y, z)),
  sweep: (at, d, body, lift) => {
    n[N.at] = d.x; n[N.at + 1] = d.y; n[N.at + 2] = d.z
    const t = num(__num(Q.sweep, at.x, at.y + lift, at.z, body.radius, body.height - lift))
    return t === null ? null : { t, nx: n[N.at], ny: n[N.at + 1], nz: n[N.at + 2] }
  },
  soft: (x, z) => __num(Q.soft, x, z),
  water: (x, z) => { const depth = num(__num(Q.wet, x, z)); return depth === null ? null : { y: n[N.at], depth } },
}
/** `nameOf` in powerslayer.ts */
const named = (id: string) => id.replace(/[-_]/g, ' ').replace(/^./, (c) => c.toUpperCase())
const told = new Set<string>()
/** once for each thing */
const missing = (what: string, where = 'the native engine') => { if (!told.has(what)) { told.add(what); console.warn(`${what}: not in ${where} yet`) } }
/** `markers.ts` */
const PIN: Record<string, string> = { home: '#ffd54f', start: '#4fc3f7', finish: '#ff8a65', checkpoint: '#b39ddb', pickup: '#81c784', dropoff: '#ffb74d', goal: '#fff176', spot: '#a5d6a7' }

/* ---- what the program round the engine lets one set: `rays.on`, `rays.bounces` ... ---- */

export interface Setting { name: string; help: string; least: number; most: number; step: number; now: number }
/** For a game in the native engine: `globalThis.engine?.settings()`, `globalThis.engine?.set('rays.bounces', 3)`, or a number of the tuning panel, for as long as the game goes on: `engine.set('stunts.large', 0)`, `engine.set('fists.on', false)`; false: there is none of that name. `engine.menu('atlas')`: how the menu looks while it goes on. A page has none. */
const engine = { settings: () => ask<Record<string, Setting>>('settings'), set: (key: string, v: number | boolean) => ask<boolean>('setting', [key, Number(v)]), menu: (theme: unknown) => ask<string[]>('theme', theme ?? null) }
;(globalThis as { engine?: typeof engine }).engine = engine

/* ---- the map ---- */

interface Baked { key?: string; coords?: number[][]; name?: string | null; ref?: string | null; ident?: string; lanes?: number | null }
interface House { ring: number[][]; area_m2?: number; height_m?: number; roof?: string; rect?: { yaw_deg: number } }
/** `n`: of a map in squares, of which this is what is here; `missing`: how many squares within `reach` m are not */
interface Manifest { n?: string; missing?: number; reach?: number; bbox: [number, number, number, number]; spine?: Baked; branches?: Baked[]; buildings?: House[] }

const road = (b: Baked, urban: boolean): PlaceRoad => {
  const c = b.coords!, along = [0]
  for (let i = 1; i < c.length; i++) along.push(along[i - 1] + Math.hypot(c[i][0] - c[i - 1][0], c[i][1] - c[i - 1][1]))
  const lanes = b.lanes ?? 2, length = along[along.length - 1]
  return {
    ...(b.key ? { key: b.key } : {}), name: b.name ?? b.ref ?? b.ident ?? '', length, half: lanes * 1.8, lanes, urban,
    at: (s) => {
      let lo = 0, hi = c.length - 2
      while (lo < hi) { const m = (lo + hi + 1) >> 1; if (along[m] <= s) lo = m; else hi = m - 1 }
      const l = Math.max(1e-6, along[lo + 1] - along[lo]), dx = (c[lo + 1][0] - c[lo][0]) / l, dy = (c[lo + 1][1] - c[lo][1]) / l, t = Math.max(0, Math.min(l, s - along[lo]))
      const x = c[lo][0] + dx * t, y = c[lo][1] + dy * t
      return { x, y, z: ground(x, y) ?? c[lo][2] ?? 0, dx, dy }
    },
  }
}
const roadsOf = (m: Manifest): PlaceRoad[] => {
  const ix = urbanIndex(m.buildings as Parameters<typeof urbanIndex>[0])
  return [m.spine, ...(m.branches ?? [])].filter((b): b is Baked => (b?.coords?.length ?? 0) > 1).map((b) => road(b, ix.branch(b.coords as Parameters<typeof ix.branch>[0]))).filter((r) => r.length > 1)
}
/** an L's middle is in its yard */
const holds = (ring: number[][], x: number, y: number) => ring.reduce((on, [ax, ay], i) => { const [bx, by] = ring[(i || ring.length) - 1]; return (ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax ? !on : on }, false)
/** `floor`: how high the ground is; null: no roof there */
const roofsOf = (m: Manifest, floor: (x: number, y: number) => number | null): PlaceRoof[] => (m.buildings ?? []).filter((b) => b.roof === 'flat' && (b.area_m2 ?? 0) > 90).flatMap((b) => {
  const x = b.ring.reduce((s, p) => s + p[0], 0) / b.ring.length, y = b.ring.reduce((s, p) => s + p[1], 0) / b.ring.length, g = floor(x, y), up = Math.max(2.5, b.height_m ?? 6)
  return g !== null && (m.n === undefined ? inside(x, y, 0.01) : holds(b.ring, x, y)) ? [{ x, y, z: g + up, up, yaw_deg: b.rect?.yaw_deg ?? 0 }] : []
})

/** `siteplaces.ts`, on the Rust map. */
function placesOf(): PlacesHost {
  let made: Manifest | null = null, roads: PlaceRoad[] | null = null, roofs: PlaceRoof[] | null = null
  // (a map in squares is asked again: null, and it is what it was)
  const map = (): Manifest => {
    if (made && !made.n) return made
    const m = ask<Manifest | null>('map', made?.n ?? null)
    if (m) { made = m; roads = roofs = null }
    return made!
  }
  return {
    bounds: () => map().bbox,
    grows: () => map().n !== undefined,
    roads: () => { const m = map(); return (roads ??= roadsOf(m)) },
    roofs: () => { const m = map(); return (roofs ??= roofsOf(m, ground)) },
    ground, edge: (x, y) => __num(Q.edge, x, y), shut: inside,
  }
}

type Lies = Pick<Manifest, 'branches' | 'buildings'> & { failed: boolean }
/** what was answered about the streets and houses round a place, which may be too far off for its ground to be known */
const lying = (m: Lies): Lying & { failed: boolean } => { const all: Manifest = { ...m, n: '', bbox: [0, 0, 0, 0] }; return { roads: roadsOf(all), roofs: roofsOf(all, () => 0), failed: m.failed } }

/* ---- the session ---- */

interface Changed { id: string; no?: string; n?: number; told: { kind: 'enter' | 'exit' | 'change'; mode: string; was: string; vehicle: string | null; traffic: boolean; x: number; y: number }[] }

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
  private felt = 'null'
  /** what is in the hand, as the engine was last told; a program's word on what a driver is lent; somebody is at a wheel; something was in the air */
  private grip = 'null'
  private lends: string | null | undefined = undefined
  private seated = false
  private flew = false
  private readonly struck = new Set<(e: TrafficHitInfo) => void>()
  private readonly fists = new Fists()
  /** a program's word on fighting on foot; null: whenever there is somebody there */
  private allowed: boolean | null = null
  private state: ModeState | null = null
  /** what a program asked and the engine has not answered yet, by the engine's number */
  private readonly asked = new Map<number, (a: Answer<unknown>) => void>()
  private readonly pins = new Map<string, [x: number, y: number, colour: string]>()

  constructor(def: GameDef) {
    this.run = new GameRun(this.host(), def)
    this.run.menus.changed = (v) => { ask('menu', v && { title: v.title, at: v.at, depth: v.depth, rows: v.items.map((i) => [i.label, i.detail ?? '', !!i.off]) }) }
    ask('rules', { cross: true })
    ask('gun', null)
  }

  private pin(): void { ask('pins', [...this.pins.values()]) }

  private people(): Crowd {
    if (this.crowd) return this.crowd
    this.crowd = new Crowd(this.actors, {
      floor: (x, y, z) => around.support(x, -y, z),
      wall: (x, y, z, dx, dy) => { const t = num(__num(Q.wall, x, y, z, dx, dy)); return t === null ? null : { t, nx: n[N.wallX], ny: n[N.wallY] } },
      open: (x, y) => this.places.edge(x, y) > 0.6 && !inside(x, y, 0.6) && ground(x, y) !== null,
      room: (x, y, z) => (__num(Q.room, x, y, z) === 1 ? { x: n[N.at], y: n[N.at + 1], z: n[N.at + 2] } : null),
    })
    // nobody jumps clear of a car, unless whoever runs the world asks for it (`People::dodge`)
    this.crowd.dodges = ask<number>('dodges')
    new Powers(this.crowd, {
      // `field` in main.ts
      knock: (at, way, force, harm) => { ask('knock', [at.x, at.y, at.z, way.x, way.y, way.z, force, harm]) },
      bang: (at, radius, force, harm) => { ask('bang', [at.x, at.y, at.z, radius, force, harm]) },
      shove: (at, way, range, radius, force) => { const k = Math.max(2, radius * 0.6); ask('bang', [at.x + way.x * k, at.y + way.y * k, at.z + way.z * k, range * 0.8, force * 0.8, 0.05, 0.25]) },
      block: (x, y, z, dx, dy, dz) => { n[N.at] = dx; n[N.at + 1] = dy; n[N.at + 2] = dz; return num(__num(Q.block, x, y, z)) },
    })
    return this.crowd
  }

  /** Rust says what the player is in now, and what they got into and out of on the way */
  private hear(a: Changed): boolean {
    if (a.no) console.warn(a.no)
    this.id = a.id
    for (const t of a.told) {
      this.ridden?.leave()
      this.ridden = this.state = null
      const e = { mode: (t.mode || null) as ModeId | null, was: (t.was || null) as ModeId | null, x: t.x, y: t.y, ...(t.vehicle ? { vehicle: t.vehicle as ModeId } : {}), ...(t.traffic ? { traffic: 'driven' as const } : {}) }
      this.modes.tell(t.kind, e)
    }
    return !a.no
  }
  /** a vehicle of the game's own is sent along with whatever is asked of it */
  private mode(op: string, id: string | null = null, at?: ModePlace): Changed {
    const v = id ? VEHICLES.get(id) : null
    return ask<Changed>('mode', { op, id, def: v?.def ?? null, at: at ? [at.x, at.y, at.yaw_deg ?? null] : null })
  }
  private ride(id: string, at?: ModePlace): boolean { return !!VEHICLES.get(id) && this.hear(this.mode('set', id, at)) && this.id === id }

  private query(q: Question): Promise<Answer<unknown>> { return new Promise((tell) => { const k = ask<number | null>('query', q); if (k) this.asked.set(k, tell); else tell(unanswered('not-known')) }) }
  private hearAnswers(): void { if (this.asked.size) for (const [k, a] of ask<[number, Answer<unknown>][]>('answers')) { this.asked.get(k)?.(a); this.asked.delete(k) } }

  /** Has `setup` run, or begun to? */
  begun = false
  /** `api.places` answers at once, so a game begins when what it may ask of is here, and no sooner than now. Then every start at a place is the same */
  async begin(early: boolean): Promise<boolean> {
    const m = early ? null : ask<{ missing?: number; reach?: number }>('map')
    if (m?.missing) {
      ask('board', ['Getting ready...', ''])
      await this.query({ what: 'around', near: { x: n[N.x], y: n[N.y] }, within: m.reach! })
      ask('board', ['', ''])
    }
    this.begun = true
    return this.run.start()
  }

  private host(): ProgramHost {
    const modes: ModesApi = {
      current: () => (this.id || null) as ModeId | null, offered: () => ask<ModeId[]>('offered'), set: (id, at) => (id === null ? this.hear(this.mode('fly')) : this.ride(id, at)),
      offer: (ids) => { ask('rules', { offer: ids }) }, lock: (on) => { ask('rules', { lock: on }) }, keys: (on) => { ask('rules', { keys: on }) },
      enter: () => this.hear(this.mode('enter')), exit: () => this.hear(this.mode('exit')),
      // (more than the web's: a new vehicle on the nearest road, of this kind or the one there is, and the player in it)
      // (and the ground a level shuts: [west, south, east, north] in metres; null, as at first: the world has no edge)
      ...{ bounds: (b: [number, number, number, number] | null) => { ask('rules', { bounds: b }) } },
      ...{ fresh: (id?: ModeId) => this.hear(this.mode('fresh', id ?? null)) },
      place: (id, at) => { const a = this.mode('place', id, at); this.hear(a); return a.n ?? 0 }, remove: (k) => { ask('unplace', k) }, on: (k, fn) => this.modes.on(k, fn),
    }
    return {
      actors: this.actors, places: this.places, modes, ground,
      questions: { ask: async (q: Question) => { const a = await this.query(q); return q.what === 'around' && a.is === 'yes' ? { is: 'yes', found: lying(a.found as Lies) } : a } },
      hide: (what, hidden) => { ask('hide', [what, hidden]) },
      preset: (to, o) => { if (!ask<boolean>('preset', { to, over: o?.over ?? 0, ease: (o as { ease?: string } | undefined)?.ease ?? 'inOut' }) && typeof to === 'string') missing(`a look called ${to}`, 'this world') },
      setTime: (when) => { ask('time', when) }, setWeather: (w) => { ask('weather', w) },
      upkeep: () => { missing('how well the place is kept (api.upkeep)'); return { id: 'idyllic', level: 0 } },
      mark: (id, at, kind) => { this.pins.set(id, [at.x, at.y, PIN[kind ?? 'start'] ?? PIN.spot]); this.pin() }, unmark: (id) => { if (this.pins.delete(id)) this.pin() },
      transport: (m) => { if (m === 'fly') this.hear(this.mode('fly')); else if (m !== this.id) this.ride(m) },
      say: (t) => { ask('say', t) },
      waypoint: (at, text) => { if (at) this.pins.set('waypoint', [at.x, at.y, PIN.goal]); else this.pins.delete('waypoint'); this.pin(); ask('waypoint', at && { at: [at.x, at.y], text: text ?? '' }) },
      playerAt: () => ({ x: n[N.x], y: n[N.y], z: n[N.z] }), playerSpeed: () => Math.abs(n[N.speed]), playerHeading: () => n[N.heading],
      objectives: { show: (items, picked) => { for (const k of [...this.pins.keys()]) if (k.startsWith('obj:')) this.pins.delete(k); for (const i of items) if (i.at && !i.done) this.pins.set(`obj:${i.id}`, [i.at.x, i.at.y, PIN.dropoff]); this.pin(); const pick = items.findIndex((i) => i.id === picked); ask('todo', { items: items.map((i) => [i.title, !!i.done, i.detail ?? '']), pick: pick < 0 ? null : pick }) } },
      onFinish: (_o, r) => { ask('end', r ? [r.title, r.text, ...(r.winnings ? [`${r.winnings.currency}${r.winnings.total}`] : []), ...r.stats.map((s) => `${s.label}: ${s.value}`)].filter(Boolean).join('  ') : _o) },
      physics: {
        explode: (at, o) => ask<number>('explode', { ...at, ...o }), weapons: (set) => ask('weapons', set),
        car: () => ({ speed: n[N.speed], slide: n[N.slide], slip: n[N.slip], wheelslip: n[N.wheelslip], grounded: n[N.grounded], airborne: !n[N.grounded], damage: n[N.damage] }),
        setProfile: (id, over) => { const no = ask<string | null>('handling', { id, over: over ?? {} }); if (no) console.warn(no) },
      },
      layers: {
        trafficHit: (entity, h) => ask('hit', { entity, ...h }),
        onTrafficHit: (fn) => { if (!this.struck.size) ask('hits', true); this.struck.add(fn); return () => { this.struck.delete(fn); if (!this.struck.size) ask('hits', false) } },
        raceIds: () => ask<string[]>('races'), race: (id) => ask('race', { op: 'get', id }), startRace: (id) => ask<boolean>('race', { op: 'start', id }), abandonRace: () => { ask('race', { op: 'abandon' }) }, raceState: () => ask('race', { op: 'state' }),
        stuntIds: () => ask<{ id: string }[]>('stunts').map((s) => s.id), showStunt: () => false, stuntVisible: (id) => (ask<{ id: string }[]>('stunts').some((s) => s.id === id) ? true : null),
        stuntAt: (id) => { const s = ask<{ id: string; x: number; y: number }[]>('stunts').find((s) => s.id === id); return s ? { x: s.x, y: s.y, z: 0 } : null },
        trafficCars: (near, radius, max) => ask<TrafficCar[]>('cars', { x: near?.x ?? n[N.x], y: near?.y ?? n[N.y], radius, max }) },
      people: {
        crowd: () => this.people(), peek: () => this.crowd, placed: () => [], place: () => [], allow: (on) => { this.allowed = on }, rise: (s) => { this.rise = s }, weapon: weaponPresetDoc,
        listen: (fn) => { this.heard.add(fn); return () => this.heard.delete(fn) }, reset: () => { this.allowed = null; this.crowd?.clear(); this.crowd?.restore() },
      },
      powers: {
        pickups: () => this.lying, placed: () => [], place: () => null,
        sidearm: (id) => { this.lends = id; const d = id ? weaponPresetDoc(id) : null; return !id || (!!d && d.kind !== 'melee') }, aircraft: (on) => { ask('aircraft', on ?? null) },
        listen: (fn) => { this.cast.add(fn); return () => this.cast.delete(fn) }, taken: (fn) => { this.took.add(fn); return () => this.took.delete(fn) },
      },
    }
  }

  /** `fighting` in npclayer.ts: the fists mean something */
  private get fighting(): boolean {
    const c = this.crowd
    if (!c) return false
    return this.allowed ?? (c.me.f.since < 12 || c.me.f.hp < c.me.f.max || c.list.some((p) => !p.extra || p.foe === c.me.e || p.gap < 5))
  }
  /** `hands` in powerslayer.ts */
  private spells(taps: number): void {
    this.driver(taps)
    const c = this.crowd, p = c?.powers
    if (!c || !p) return
    const h = p.peek(c.me.e)
    if (!h || !(h.spells.length || h.arms.length)) return
    if (taps & TAP.nextSpell) { const s = p.next(c.me.e); if (s) ask('say', s.name) }
    if (taps & TAP.nextWeapon) { const id = p.swap(c.me.e); if (h.arms.length) ask('say', id ? named(id) : 'Bare hands') }
    const fire = (taps & TAP.fire) !== 0 && n[N.foot] > 0 && !!p.gun(c.me.e)
    if (!(taps & TAP.cast) && !fire) return
    const to = this.aim(p)
    if (taps & TAP.cast && h.spells[h.picked]) p.cast(c.me.e, h.spells[h.picked].id, to.at, to.target)
    if (fire) p.fire(c.me.e, to.at, to.target)
  }
  /** A gun held out of a car or in a rider's hand (`driversGun`, `fireFrom` in powerslayer.ts): the engine has the arm, and here is what is in it. */
  private driver(taps: number): void {
    const now = this.crowd?.powers
    if (!(taps & TAP.seat)) { if (this.seated) { this.seated = false; now?.putBack(this.crowd!.me.e) } return }
    this.seated = true
    if (!(taps & TAP.out)) return
    const lent = this.lends === undefined ? ask<string | null>('lent') : this.lends, doc = lent ? weaponPresetDoc(lent) : null
    const p = now ?? (doc ? this.people().powers : null)
    if (!p) return
    const e = p.crowd.me.e
    if (!p.gun(e)) {
      const own = p.peek(e)?.arms.find((a) => a.doc.kind !== 'melee')
      if (own) p.hold(e, own.id)
      else if (lent && doc && doc.kind !== 'melee') p.lend(e, lent, doc)
    }
    const a = p.gun(e)
    if (!a || !(taps & TAP.pull)) return
    const to = this.aim(p)
    if (p.fire(e, to.at, to.target, { x: n[N.mouth], y: -n[N.mouth + 2], z: n[N.mouth + 1] }) === 'ok') ask('fired', a.doc.recoil ?? 0.3)
  }
  /** what is in the hand and what is in the air, for the engine to draw */
  private arms(): void {
    const c = this.crowd, p = c?.powers
    if (!c || !p) return
    const h = p.peek(c.me.e), held = heldOf(h?.arms[h.held]?.doc ?? null), grip = held && [held, c.me.f.aim > 0], said = JSON.stringify(grip)
    if (said !== this.grip) { this.grip = said; ask('gun', grip) }
    if (!p.shots.length && !this.flew) return
    this.flew = p.shots.length > 0
    ask('glows', p.shots.map((s) => {
      // (the streak is no longer than the way it has come)
      const v = Math.hypot(s.vx, s.vy, s.vz) || 1, k = Math.min(s.gone, s.round ? 5 : 1.2) / v
      return [s.x, s.y, s.z, s.x - s.vx * k, s.y - s.vy * k, s.z - s.vz * k, s.colour, s.round ? 0.03 : Math.max(0.12, s.thick), s.round]
    }))
  }
  /** `aim` in powerslayer.ts: where the middle of the picture meets the world, and the foe nearest to it */
  private aim(p: Powers): { at: { x: number; y: number; z: number }; target: number } {
    const { me } = p.crowd, way = { x: n[N.way], y: -n[N.way + 2], z: n[N.way + 1] }, from = { x: n[N.eye], y: -n[N.eye + 2], z: n[N.eye + 1] }
    const past = Math.max(0, (me.x - from.x) * way.x + (me.y - from.y) * way.y + (me.z + 1.2 - from.z) * way.z)
    const s = { x: from.x + way.x * past, y: from.y + way.y * past, z: from.z + way.z * past }
    const foe = p.aimed({ ...me, x: s.x, y: s.y, z: s.z - 0.6 }, way, 120, 0.16)
    if (foe) return { at: { x: foe.x, y: foe.y, z: foe.z + 1.1 }, target: foe.e }
    n[N.at] = way.x * 150; n[N.at + 1] = way.y * 150; n[N.at + 2] = way.z * 150
    const far = Math.max(14, 150 * (num(__num(Q.block, s.x, s.y, s.z)) ?? 1))
    return { at: { x: s.x + way.x * far, y: s.y + way.y * far, z: way.z > -0.35 ? Math.max(s.z + way.z * far, me.z + 0.6) : s.z + way.z * far }, target: 0 }
  }

  /** Before anything moves: the fists, the spells, and what the vehicle's hooks make of the keys. */
  before(dt: number): void {
    if (n[N.told]) this.hear(this.mode('told'))
    let taps = n[N.taps]
    const { menus } = this.run
    if (!menus.open && taps & (TAP.objPrev | TAP.objNext)) this.run.cycleObjective(taps & TAP.objNext ? 1 : -1)
    for (const [i, b] of CROSS.entries()) {
      if (!(n[N.cross] & (1 << i)) || menus.press(b)) continue
      // down is the next spell for whoever has several, and what nobody wanted is the engine's again
      const c = this.crowd
      if (b === 'down' && n[N.foot] && c?.powers && (c.powers.peek(c.me.e)?.spells.length ?? 0) > 1) taps |= TAP.nextSpell
      else if (i < 4) ask('spare', i)
    }
    this.spells(taps)
    if (n[N.rider]) this.body(dt, taps)
    else this.car(dt)
  }
  /** on foot and in all that is no car: `ModePlayer.update`, with the step itself left to Rust */
  private body(dt: number, taps: number): void {
    const c = this.crowd, w = N.want
    const s = (this.state ??= modeState({ x: 0, y: 0, z: 0 }, 0))
    Object.assign(s, { at: { x: n[N.x], y: n[N.z], z: -n[N.y] }, vel: { x: n[N.vx], y: n[N.vy], z: n[N.vz] }, yaw: n[N.facing], pitch: n[N.pitch], roll: n[N.roll], look: { yaw: n[N.lookYaw], pitch: n[N.lookPitch] }, speed: n[N.speed], slide: n[N.slide], steer: n[N.turned], grounded: n[N.grounded] > 0, phase: n[N.phase], effort: n[N.effort], path: n[N.path], lever: n[N.lever] })
    let want: Intent = { fwd: n[w], side: n[w + 1], strafe: n[w + 2], turn: n[w + 3], lift: n[w + 4], nose: n[w + 5], boost: n[w + 6] > 0, jump: n[w + 7] > 0 }
    if (c && n[N.foot]) {
      want.quick = c.me.f.quick
      if (this.fighting) {
        // with a weapon that shoots, the same key is its trigger
        const by = this.fists.step(c, want, { strike: !!(taps & TAP.strike) && !c.powers?.gun(c.me.e), heavy: !!(taps & TAP.heavy), guard: !!(taps & TAP.guard), dodge: !!(taps & TAP.dodge) }, s.look.yaw, s.yaw)
        if (by.face !== null) {
          const off = Math.atan2(Math.sin(by.face - s.yaw), Math.cos(by.face - s.yaw))
          s.yaw += Math.max(-16 * dt, Math.min(16 * dt, off))
          if (n[N.first]) { if (Math.abs(off) < 0.7) s.look.yaw += off * Math.min(1, 5 * dt); s.yaw = s.look.yaw }
        }
        if (by.vel) { s.vel.x = by.vel.x; s.vel.z = by.vel.z }
      }
    }
    n[N.skip] = 0
    if (this.ridden || hooksOf(this.id)) {
      this.ridden ??= new Ridden(this.id, s, want, around)
      want = this.ridden.before(s, want, dt)
      if (this.ridden.step(dt)) n[N.skip] = 1
    }
    const good = (i: number, v: number) => { if (Number.isFinite(v)) n[i] = v }
    good(N.x, s.at.x); good(N.y, -s.at.z); good(N.z, s.at.y); good(N.vx, s.vel.x); good(N.vy, s.vel.y); good(N.vz, s.vel.z)
    good(N.facing, s.yaw); good(N.pitch, s.pitch); good(N.roll, s.roll); good(N.lookYaw, s.look.yaw); good(N.lookPitch, s.look.pitch); good(N.speed, s.speed)
    for (const [i, v] of [want.fwd, want.side, want.strafe, want.turn, want.lift, want.nose, +want.boost, +want.jump, 0].entries()) good(w + i, Math.max(-1, Math.min(1, v)))
    n[N.quick] = want.quick ?? NaN
  }
  /** `carHooks` in main.ts */
  private car(dt: number): void {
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

  /** what might run somebody over: the player's car or bike, and the traffic near anybody */
  private passing(own: Mover, rolls: boolean): Mover[] {
    const out = rolls ? [own] : []
    if (this.crowd!.list.length) for (const v of ask<TrafficCar[]>('cars', { x: n[N.eye], y: -n[N.eye + 2], radius: 90, max: 30 })) {
      const a = ((90 - v.heading_deg) * Math.PI) / 180
      if (v.speed > 2.5) out.push({ x: v.x, y: v.y, z: v.z, vx: Math.cos(a) * v.speed, vy: Math.sin(a) * v.speed, r: 2.2, mine: false })
    }
    return out
  }
  /** health, breath, the spells and what is in the hand: `health` and `danger` in npclayer.ts, `hud` in powerslayer.ts */
  private person() {
    const c = this.crowd
    if (!c) return null
    const { me } = c, p = c.powers, h = p?.peek(me.e), a = h?.arms[h.held], part = (v: number) => Math.round(v * 100) / 100
    const trouble = me.f.since < 12 || me.f.hp < me.f.max || c.list.some((o) => !o.extra || o.foe === me.e)
    return {
      health: this.allowed ?? trouble ? part(me.f.hp / me.f.max) : null, danger: me.f.since < 8 || c.list.some((o) => o.foe === me.e && o.gap < 40),
      breath: h?.spells.length ? part(h.breath / h.max) : null, spells: h?.spells.map((s, i) => [s.name, part(p!.cooling(me.e, s.id)), i === h.picked, h.breath < s.cost, s.id, s.does]) ?? [],
      weapon: a ? [named(a.id), a.doc.kind === 'melee' || a.doc.magazine <= 0 ? '' : a.reloadAt ? 'reloading' : a.spare === Infinity ? `${a.rounds}` : `${a.rounds} / ${a.spare}`, a.id, a.doc.kind] : null,
    }
  }

  /** time passes for everybody, and then the program has its frame */
  frame(dt: number): void {
    if (!this.begun) { this.hearAnswers(); return }
    const c = this.crowd, r = this.run, at = { x: n[N.x], y: n[N.y], z: n[N.z] }
    this.ridden?.after(dt)
    if (c?.powers) {
      const { me } = c, foot = n[N.foot] > 0, riding = n[N.rider] > 0
      Object.assign(me, at, { vx: n[N.vx], vy: -n[N.vz], yaw: riding ? Math.PI / 2 - n[N.facing] : -n[N.yaw], afoot: foot })
      c.eye = { x: n[N.eye], y: -n[N.eye + 2] }
      c.step(dt, this.passing({ ...at, vx: me.vx, vy: me.vy, r: riding ? n[N.girth] : 2.2, mine: true }, !foot && (!riding || n[N.grounded] > 0)))
      this.outFor = me.f.act === 'out' ? this.outFor + dt : 0
      if (this.rise !== null && this.outFor > this.rise) c.revive(me.e)
      for (const e of c.drain()) for (const fn of this.heard) fn(e)
      c.powers.step(dt)
      for (const e of c.powers.drain()) {
        if (e.kind === 'fired') ask('shot', this.seated && e.who === me.e ? [n[N.mouth], -n[N.mouth + 2], n[N.mouth + 1]] : [e.x, e.y, e.z + 1.35])
        for (const fn of this.cast) fn(e)
      }
      this.arms()
      for (const p of this.lying.step(dt, { ...at, girth: me.afoot ? 0.35 : 1.6, afoot: me.afoot }, this.was, (x) => c.powers!.take(me.e, x, weaponPresetDoc))) {
        if (p.name) ask('say', p.name)
        for (const fn of this.took) fn({ id: p.id, name: p.name, gives: p.gives, item: p.item, x: p.x, y: p.y, z: p.z })
      }
    }
    n[N.hands] = c && (this.fighting || c.powers?.gun(c.me.e)) ? 1 : this.allowed === false ? -1 : 0
    this.was = at
    if (this.struck.size) for (const e of ask<TrafficHitInfo[]>('hits', true)) for (const fn of this.struck) fn(e)
    this.hearAnswers()
    r.tick(dt)
    // things and people as blocks: middle, half sizes, turn, colour, and what it is (`Kind`)
    const marks: number[][] = []
    for (const p of this.lying.list) if (!p.backAt) {
      const ink = [(p.colour >> 16) & 255, (p.colour >> 8) & 255, p.colour & 255]
      marks.push([p.x, p.y, p.z + 0.9, 0.35, 0.35, 0.35, r.facts().time * 2, ...ink, 1])
      if (p.beam) marks.push([p.x, p.y, p.z + 30, 0.12, 0.12, 28, 0, ...ink, 0])
    }
    for (const s of c?.list ?? []) if (s.f.act !== 'out') { const foe = s.team === 'hush' || s.foe === c!.me.e; marks.push([s.x, s.y, s.z + 0.75, 0.16, 0.24, 0.75, s.yaw, ...(foe ? [92, 70, 120, 3] : [205, 150, 60, 2])], [s.x, s.y, s.z + 1.62, 0.12, 0.11, 0.13, s.yaw, 205, 160, 130, 0]) }
    const gauges = this.ridden?.gauges().map((g) => `${g.label} ${g.value}`) ?? []
    const board = [r.goalText, [r.score ? `${r.currency ?? ''}${Math.round(r.score)}` : '', ...gauges].filter(Boolean).join(' | ')]
    ask('marks', marks)
    if (board.join('\n') !== this.shown) { this.shown = board.join('\n'); ask('board', board) }
    const me = this.person(), felt = JSON.stringify(me)
    if (felt !== this.felt) { this.felt = felt; ask('person', me) }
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
    const s = session
    void s.begin(!!def.early).then((ok) => { if (!ok && session === s) ask('failed', s.run.error) })
  },
  before(dt: number): void { session?.before(dt) },
  frame(dt: number): void { session?.frame(dt) },
  stop(): void { if (session?.begun) session.run.stop(); session = null },
  /** for tests and whoever asks from outside */
  state(): string { const r = session?.run; return JSON.stringify(r ? { outcome: r.outcome, error: r.error, score: r.score, goal: r.goalText, said: r.messages.map((m) => m.text) } : null) },
}
export default live
