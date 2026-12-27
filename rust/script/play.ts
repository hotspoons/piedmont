// A real game, played to the end with nobody at the wheel: `lamplighters.ts` as a level would load it, run by the
// game's own `GameRun` as in apps/game/test/lamplighters.test.ts, with the core's traffic driving meanwhile.
import { ActorWorld } from '../../apps/game/src/game/actors/actorworld'
import { type GameDef, GameRun, type TrafficCar } from '../../apps/game/src/game/session/program'
import type { Traffic } from './core'

/** `api.traffic.cars` answered from the core */
export function carsNear(t: Traffic, x: number, y: number, radius: number, max: number): TrafficCar[] {
  const out: { d: number; c: TrafficCar }[] = []
  for (const c of t) {
    const d = Math.hypot(c.x - x, c.y - y)
    if (!c.out && d <= radius) out.push({ d, c: { entity: c.i, x: c.x, y: c.y, z: 0, heading_deg: (((90 - (c.yaw * 180) / Math.PI) % 360) + 360) % 360, speed: c.v, loose: c.held } })
  }
  return out.sort((a, b) => a.d - b.d).slice(0, max).map((o) => o.c)
}

export async function play(def: GameDef, t: Traffic) {
  const at = { x: 0, y: 0, z: 0 }, said: string[] = []
  const r = new GameRun({
    actors: new ActorWorld(), hide: () => {}, transport: () => {}, preset: () => {}, say: (s) => said.push(s), playerAt: () => at, playerSpeed: () => 0, ground: () => 0,
    layers: { trafficCars: (near, radius, max) => carsNear(t, near?.x ?? at.x, near?.y ?? at.y, radius, max) },
  } as ConstructorParameters<typeof GameRun>[0], def)
  await r.start()
  let s = 0, met = 0
  for (; s < 900 && !r.outcome && !r.error; s += 0.05) {
    const api = r.api
    t.step(0.05)
    if (Math.floor(s) !== Math.floor(s - 0.05)) met = Math.max(met, api.traffic.cars({ radius: 200 }).length)
    api.health.set(140)
    const next = api.pickups.list().find((p) => p.gives === 'token')
    if (next && s % 12 > 6) Object.assign(at, { x: next.x, y: next.y, z: next.z })
    const w = api.npcs.get('warden')
    if (w) { Object.assign(at, { x: w.x + 1.2, y: w.y, z: 0 }); api.health.hurt(2, 'warden') }
    r.tick(0.05)
  }
  return { outcome: r.outcome, error: r.error, title: r.result?.title, score: r.score, sparks: r.result?.stats.find((x) => x.label === 'Sparks')?.value, seconds: Math.round(s), said: said.length, carsMet: met }
}

/** one number for where everybody is: the same in every host, or something is not the same */
export function digest(t: Traffic): string {
  const w = new Uint32Array(Float64Array.from([...t].flatMap((c) => [c.x, c.y, c.v, c.pace])).buffer)
  let h = 0x811c9dc5
  for (const v of w) { h = Math.imul(h ^ v, 0x9e3779b1); h ^= h >>> 15 }
  return (h >>> 0).toString(16).padStart(8, '0')
}
const median = (a: number[]) => a.sort((x, y) => x - y)[a.length >> 1]
/** ms a step takes, the middle of nine goes, and the fastest and slowest */
export function pace(t: Traffic, steps = 40): string {
  const a = Array.from({ length: 9 }, () => { const from = performance.now(); t.step(1 / 30, steps); return (performance.now() - from) / steps })
  return `${median(a).toFixed(4)} ms (${a[0].toFixed(4)} to ${a[8].toFixed(4)})`
}
/** what a say in each car's step costs: nobody scripted, then everybody with a decider that agrees with the core */
export function cost(t: Traffic): Record<string, string> {
  const out: Record<string, string> = { 'no script': pace(t) }
  t.define('agrees', { decide: (_car, core) => core })
  t.define('reads', { decide: (car, core) => (car.v < 0 ? 0 : car.gap < -1e6 ? car.x : core) })
  for (const kind of ['agrees', 'reads']) { for (const c of t) t.assign(c, kind); out[`everybody '${kind}'`] = pace(t) }
  return out
}
