// node rust/tools/weather-fixtures.mjs : the weather as the web game's own files have it (crates/engine/tests/fixtures/weather.txt)
import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const src = new URL('../../apps/game/src/weather/', import.meta.url).pathname, outfile = join(tmpdir(), 'piedmont-weather.mjs')
await build({ stdin: { contents: `export * from './presets'; export * from './simulated'; export * from './relations'; export * from './state'`, resolveDir: src }, bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error' })
const T = await import(pathToFileURL(outfile).href), out = [], KINDS = ['rain', 'sleet', 'snow', 'ice']
const of = (a) => [a.temperature, a.dewPoint, a.pressure, a.rain, a.visibility, a.cape, KINDS.indexOf(a.rainKind), ...a.winds.flatMap((w) => [w.height, w.speed, w.from]), ...[a.heaps, a.low, a.mid, a.high].flatMap((l) => [l.cover, l.base, l.top, l.extinction, l.broken])]
for (const [name, a] of Object.entries(T.PRESETS)) out.push(['preset', name, ...of(a), T.overcast(a), ...T.windAt(a, 1200)])
for (const t of [0.2, 0.7]) out.push(['mix', 'clear-snow', t, ...of(T.mixAir(T.PRESETS.clear, T.PRESETS.snow, t))])
let stormy = 0
for (const [lon, lat] of [[-76.7, 39], [100, 5], [-68.2, 44.3], [151.2, -33.9]]) for (const [when, x, z] of [['2026-07-14T20:30Z', 300, -900], ['2026-01-09T13:00Z', 0, 0], ['2026-10-02T03:15Z', -2500, 4000], ['2027-05-20T21:00Z', 0, 0]]) {
  const s = new T.Simulated({ lat, lon }), ms = Date.parse(when), c = s.cells(x, z, ms)
  stormy += c.length
  out.push(['simulated', when, lon, lat, x, z, ms, ...of(s.at(x, z, ms)), c.length, ...['x', 'z', 'radius', 'base', 'top', 'tower', 'anvil', 'rain', 'flashes'].map((k) => c.reduce((a, v) => a + v[k], 0))])
}
writeFileSync(new URL('../crates/engine/tests/fixtures/weather.txt', import.meta.url), out.map((l) => l.join(' ')).join('\n') + '\n')
console.log(out.length, 'lines,', stormy, 'cells')
