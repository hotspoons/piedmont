// The web game's air traffic written down for the Rust one: the table of kinds (without anybody's name), and what its
// tracks and its generator of shapes make, which the tests hold ours to.
//   node rust/tools/flight-fixtures.mjs <a checkout of main>
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { registerHooks } from 'node:module'

// (the sources leave out the ending)
registerHooks({ resolve(s, c, next) { try { return next(s, c) } catch (e) { if (s.startsWith('.')) return next(`${s}.ts`, c); throw e } } })
const from = resolve(process.argv[2] ?? '.'), rust = join(dirname(fileURLToPath(import.meta.url)), '..')
const load = (f) => import(pathToFileURL(join(from, 'apps/game/src', f)).href)
const { KINDS } = await load('flights/kinds.ts')
const { arrival, departure } = await load('flights/simulated.ts')
const { Track } = await load('flights/track.ts')
const { build } = await load('visuals/aircraft.ts')

const rows = KINDS.map(({ name, ...k }) => k)
writeFileSync(join(rust, 'crates/engine/src/flights/kinds.json'), `[\n${rows.map((k) => JSON.stringify(k)).join(',\n')}\n]\n`)

const end = { lon: -76.67, lat: 39.17, alt: 40, way: 1.9, length: 2900 }, at = 1_792_000_000_000
const ways = ['a320', 'b77w', 'c172', 'ec35'].flatMap((id) => {
  const craft = { kind: KINDS.find((k) => k.id === id) }
  return [arrival, departure].map((f) => {
    const reports = f({ end, at, bearing: 0.7, craft }), t = new Track(reports), a = reports[0].ms, b = reports[reports.length - 1].ms
    const poses = Array.from({ length: 24 }, (_, i) => { const ms = a + ((b - a) * (i + 0.37)) / 24, p = t.at(ms); return [ms, p.lon, p.lat, p.alt, p.speed, p.track, p.climb, p.turn, p.ground ? 1 : 0] })
    return { kind: id, arrives: f === arrival, reports: reports.length, poses }
  })
})
const shapes = KINDS.map((k) => { const { shape: s, lamps } = build(k); const box = [0, 1, 2].map((i) => { let lo = 1e9, hi = -1e9; for (let j = i; j < s.pos.length; j += 3) { lo = Math.min(lo, s.pos[j]); hi = Math.max(hi, s.pos[j]) } return [lo, hi] }); return { id: k.id, triangles: s.index.length / 3, corners: s.pos.length / 3, lamps: lamps.length, box } })
const out = join(rust, 'crates/engine/tests/fixtures/flights.json')
mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, `${JSON.stringify({ end, at, ways, shapes })}\n`)
console.log(`${rows.length} kinds, ${ways.length} ways, ${shapes.reduce((n, s) => n + s.triangles, 0)} triangles in all, the largest ${Math.max(...shapes.map((s) => s.triangles))}, ${shapes.reduce((n, s) => n + s.corners, 0)} corners`)
