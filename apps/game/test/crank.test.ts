// Every engine there is runs forwards: the simulator's own and those written from recipes, on the real simulator.
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { ENGINES } from '@apex/enginesim'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { crank } from '../src/game/vehicle/crank.js'
import { engineScript, type EngineRecipe } from '../src/game/vehicle/enginerecipe'
import { VEHICLES } from '../src/game/vehicles/library'

const RAD = (2 * Math.PI) / 60
type Fn = (...a: (number | string)[]) => number
interface Mod { cwrap(n: string, r: string | null, a: string[]): Fn; _malloc(n: number): number }
let es: Record<'load' | 'source' | 'render' | 'setFree' | 'setStarter' | 'rpm' | 'followRpm' | 'pedal' | 'manifold' | 'torque' | 'redline', Fn>, one: () => void

beforeAll(async () => {
  const at = fileURLToPath(new URL('../../../node_modules/@apex/enginesim/wasm/enginesim.cjs', import.meta.url))
  const mod = (await (createRequire(import.meta.url)(at) as () => Promise<Mod>)()), n = 'number', w = (f: string, r: string | null, a: string[]) => mod.cwrap(f, r, a)
  es = {
    load: w('es_load', n, ['string']), source: w('es_load_source', n, ['string']), render: w('es_render', n, [n, n]), setFree: w('es_set_free', null, [n, n, n]), setStarter: w('es_set_starter', null, [n]),
    rpm: w('es_rpm', n, []), followRpm: w('es_set_follow_rpm', null, [n]), pedal: w('es_set_pedal', null, [n]), manifold: w('es_manifold_pressure', n, []), torque: w('es_torque', n, []), redline: w('es_redline', n, []),
  }
  w('es_init', n, [n])(48_000)
  const buf = mod._malloc(128 * 4)
  one = () => { es.render(buf, 128) }
})

/** the mean of a reading over a fifth of a second, once the engine has settled at that throttle */
function at(rpm: number, pedal: number, read: () => number): number {
  es.followRpm(rpm); es.pedal(pedal)
  for (let i = 0; i < 190; i++) one()
  let sum = 0
  for (let i = 0; i < 70; i++) { one(); sum += read() }
  return sum / 70
}
const recipes = new Map<string, [string, EngineRecipe]>()
for (const v of VEHICLES.list()) { const r = v.def.sounds?.recipe as EngineRecipe | undefined; if (r && !recipes.has(JSON.stringify(r))) recipes.set(JSON.stringify(r), [v.id, r]) }
const all: [string, () => number, number | null][] = [
  ...ENGINES.map((e): [string, () => number, null] => [e.path, () => es.load(e.path), null]),
  ...[...recipes.values()].map(([id, r]): [string, () => number, number] => [id, () => es.source(engineScript(r)), Math.sqrt(r.idle_rpm * r.redline_rpm)]),
]

describe('an engine that has just been loaded', () => {
  it('there are both kinds', () => { expect(ENGINES.length).toBeGreaterThan(15); expect(recipes.size).toBeGreaterThan(5) })
  for (const [name, load, mid] of all) it(`draws air with the throttle shut and pulls with it open: ${name}`, () => {
    expect(load()).toBe(1)
    crank(es as never, one)
    const rpm = mid ?? Math.min(3500, (es.redline() / RAD) * 0.5)
    // the other way round it is far over the air outside; a small bike's intake is only a little under it
    const shut = at(rpm, 0, es.manifold), pull = at(rpm, 1, es.torque), open = at(rpm, 1, es.manifold)
    expect({ shut: shut < 96_000, open: open < 130_000 && open > shut, pull: pull > 0 }, `${Math.round(shut)} Pa shut, ${Math.round(open)} Pa open, ${Math.round(pull)} Nm at ${Math.round(rpm)}`).toEqual({ shut: true, open: true, pull: true })
  }, 60_000)
})

describe('in the audio thread', () => {
  it('goes on the starter after every load, before anything is heard, and leaves other processors be', async () => {
    const taken: Record<string, new () => { onMessage(m: { type: string }): unknown }> = {}, said: string[] = []
    vi.stubGlobal('registerProcessor', (name: string, P: never) => { taken[name] = P })
    vi.resetModules()
    await import('../src/game/vehicle/crank.js')
    const api = { setFree: () => said.push('free'), setStarter: (on: number) => said.push(`starter ${on}`), rpm: () => 212, followRpm: (r: number) => said.push(`follow ${r}`), render: () => 0 }
    class Sim { ready = true; api = api; buffer = 0; onMessage(m: { type: string }) { said.push(m.type) } }
    class Other {}
    const reg = (globalThis as unknown as { registerProcessor(n: string, p: unknown): void }).registerProcessor
    reg('apex-enginesim', Sim)
    reg('other', Other)
    expect(taken.other).toBe(Other)
    const s = new taken['apex-enginesim']()
    s.onMessage({ type: 'load' })
    s.onMessage({ type: 'mute' })
    expect(said).toEqual(['load', 'free', 'starter 1', 'starter 0', 'follow 212', 'mute'])
    vi.unstubAllGlobals()
  })
})
