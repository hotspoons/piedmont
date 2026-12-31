// node rust/tools/car-fixtures.mjs : what the TypeScript makes of every vehicle file, and where its cars drive, for
// crates/engine/tests. As in fixtures.mjs its sin, cos and the rest are the Rust build's.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { DIST, library } from './bundle.mjs'

const w = (await WebAssembly.instantiate(readFileSync(join(DIST, 'piedmont-plain.wasm')), { host: { hook: () => 0, each: () => 0 } })).instance.exports
const here = fileURLToPath(new URL('.', import.meta.url)), outfile = join(mkdtempSync(join(tmpdir(), 'piedmont-car-')), 'car.mjs')
await build({ entryPoints: [join(here, 'car-twin.ts')], bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error', supported: { 'exponent-operator': false }, banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url)" }, plugins: [library] })
const T = await import(pathToFileURL(outfile).href)
await T.loadRapier()
Object.assign(Math, { sin: w.pm_sin, cos: w.pm_cos, atan2: w.pm_atan2, pow: w.pm_pow, exp: w.pm_exp, asin: w.pm_asin })

const lib = join(here, '../../apps/game/src/game/vehicles/library'), raw = new Map()
for (const f of readdirSync(lib)) if (f.endsWith('.json')) { const d = JSON.parse(readFileSync(join(lib, f), 'utf8')); raw.set(d.id, d) }
const bits = (n) => { const v = new DataView(new ArrayBuffer(8)); v.setFloat64(0, n); return v.getBigUint64(0).toString(16).padStart(16, '0') }
/** the same text for the same data, whatever order it was written in */
const flat = (v) => (Array.isArray(v) ? `[${v.map(flat).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${k}:${flat(v[k])}`).join(',')}}` : typeof v === 'number' ? bits(v) : JSON.stringify(v))
const hash = (s) => { let h = 0xcbf29ce484222325n; for (const b of new TextEncoder().encode(s)) h = ((h ^ BigInt(b)) * 0x100000001b3n) & 0xffffffffffffffffn; return h.toString(16).padStart(16, '0') }
const defs = new Map(), out = []
for (const id of [...raw.keys()].sort()) {
  const r = T.resolveVehicle(raw.get(id), { get: (i) => raw.get(i) ?? null, ids: () => [...raw.keys()] })
  if (r.error) throw new Error(`${id}: ${r.error}`)
  // (undefined is nothing, as it is once it is written down)
  const def = JSON.parse(JSON.stringify(r.def))
  defs.set(id, def)
  if (process.env.SHOW === id) console.log(flat(def))
  out.push(`def ${id} ${hash(flat(def))}`)
  const doc = T.docOf(def)
  if (!doc) continue
  const p = T.toDriveProfile(doc), s = T.toVehicleSpec(doc, p)
  out.push(`profile ${id} ${p.drive} ${Object.keys(p).filter((k) => typeof p[k] === 'number').sort().map((k) => `${k}=${bits(p[k])}`).join(' ')}`)
  out.push(`vmax ${id} ${bits(T.estimateVmax(doc))}`)
  out.push(`spec ${id} ${['massKg', 'halfLength', 'halfHeight', 'halfWidth', 'comX', 'comY', 'wheelbase', 'track', 'wheelRadius', 'axleY'].map((k) => bits(s[k])).join(' ')}`)
}
const dir = new URL('../crates/engine/tests/fixtures/', import.meta.url)
mkdirSync(dir, { recursive: true })
writeFileSync(new URL('vehicles.txt', dir), `${out.join('\n')}\n`)
const cars = []
for (const [id, way, wall] of [['drive', 1, false], ['drive', -1, true], ['hot-hatch', -1, false], ['taxi', 1, false], ['kei', -1, true], ['sports-saloon', 1, false]]) {
  cars.push(`car ${id} ${way} ${wall ? 1 : 0}`, ...T.drive(defs.get(id), way, 24, wall).map((r) => r.join(' ')))
}
writeFileSync(new URL('drives.txt', dir), `${cars.join('\n')}\n`)
console.log(`${defs.size} vehicles, ${cars.length} lines of driving`)
