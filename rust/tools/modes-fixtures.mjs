// node rust/tools/modes-fixtures.mjs [model]... : where the game's own walkers, wheels, aircraft and boats go, for
// crates/engine/tests/modes.rs. As in car-fixtures.mjs its sin, cos and the rest are the Rust build's (build-wasm.sh).
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { DIST, library } from './bundle.mjs'

const w = (await WebAssembly.instantiate(readFileSync(join(DIST, 'piedmont-plain.wasm')), { host: { hook: () => 0, each: () => 0 } })).instance.exports
const here = fileURLToPath(new URL('.', import.meta.url)), outfile = join(mkdtempSync(join(tmpdir(), 'piedmont-modes-')), 'modes.mjs')
await build({ entryPoints: [join(here, 'modes-twin.ts')], bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error', supported: { 'exponent-operator': false }, banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url)" }, plugins: [library] })
// before the bundle is loaded: it keeps the Math.pow it finds then
for (const f of ['sin', 'cos', 'tan', 'atan2', 'atan', 'asin', 'acos', 'tanh', 'exp', 'pow']) Math[f] = w[`pm_${f}`]
const T = await import(pathToFileURL(outfile).href)
await T.loadRapier()

/** x, y, z, yaw, m/s to begin with */
const GROUND = [0, 0, 0, 1, 0], POND = [-26, 0.1, 45, 1.2, 0], SKY = [0, 90, 0, 0.7, 60], LOW = [0, 0, 0, 0.7, 0]
const RUNS = {
  legs: [['walk-third', 1, GROUND], ['walk-third', 2, POND], ['walk', 3, GROUND, true], ['horse', 4, GROUND], ['deer', 5, GROUND]],
  wheels: [['motorcycle', 1, GROUND], ['motorcycle', 2, GROUND], ['atv', 3, GROUND], ['atv', 4, [-4, 0, 30, -1.6, 0]], ['bicycle', 5, GROUND], ['skateboard', 6, GROUND], ['tricycle', 7, GROUND]],
  air: [['plane', 1, SKY], ['plane', 2, LOW], ['jet', 3, [0, 400, 0, 0.7, 150]], ['jet', 4, [0, 900, 0, 2, 220]], ['helicopter', 5, LOW], ['helicopter', 6, SKY], ['omnicopter', 7, LOW], ['ornithopter', 8, SKY], ['bird', 9, SKY], ['bird', 10, LOW], ['winged', 11, LOW], ['ufo', 12, LOW]],
  boats: [['motorboat', 1, POND], ['jetski', 2, POND], ['kayak', 3, POND], ['rowboat', 4, POND], ['motorboat', 5, [-12, 0.1, 40, 2.2, 0]], ['jetski', 6, [-44, 0.1, 66, -1, 0]]],
}
for (const what of process.argv.length > 2 ? process.argv.slice(2) : Object.keys(RUNS)) {
  const out = RUNS[what].flatMap(([id, seed, from, first]) => [`ride ${id} ${seed} ${from.join(' ')} ${first ? 1 : 0}`, ...T.ride(id, seed, from, 40, !!first).map((r) => r.join(' '))])
  writeFileSync(new URL(`../crates/engine/tests/fixtures/${what}.txt`, import.meta.url), `${out.join('\n')}\n`)
  console.log(`${what}: ${RUNS[what].length} rides, ${out.length} lines`)
}
