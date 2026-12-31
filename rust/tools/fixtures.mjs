// node rust/tools/fixtures.mjs : what the TypeScript answers, for `cargo test` (crates/core/tests/fixtures).
// Its sin, cos, atan2 and pow are taken from the Rust build (rust/dist/piedmont-plain.wasm): every engine has its
// own, a bit apart in the last place, and what is being compared is the game's code and not two maths libraries.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DIST, twin } from './bundle.mjs'

const w = (await WebAssembly.instantiate(readFileSync(join(DIST, 'piedmont-plain.wasm')), { host: { hook: () => 0, each: () => 0 } })).instance.exports
Object.assign(Math, { sin: w.pm_sin, cos: w.pm_cos, atan2: w.pm_atan2, pow: w.pm_pow })
const T = await twin(true), out = [], dir = new URL('../crates/core/tests/fixtures/', import.meta.url)
mkdirSync(dir, { recursive: true })
const sum = (...a) => a.reduce((s, v) => s.add(v), new T.Sum()).hex

out.push(`shape ${sum(T.shapeNoise())}`, `detail ${sum(T.detailNoise())}`)
const { field, levels } = T.cloudField()
out.push(`field ${sum(field)}`, `levels ${sum(levels)}`)
for (const stride of [1, 3]) {
  const r = T.rng(9), h = Float32Array.from({ length: 80 * 64 }, () => 20 + r() * 60)
  const g = T.gridOf(h, [80, 64], [14, 9398, 4637], stride)
  out.push(`grid${stride} ${[g.pos, g.uv, g.idx, g.norm].map((a) => sum(a)).join(' ')}`)
}
const town = T.town()
writeFileSync(new URL('town.txt', dir), town)
for (const [seed, n, dressed] of [[1, 60, false], [2, 180, false], [3, 60, true], [4, 180, true], [5, 320, true]]) {
  const run = T.traffic(town, seed, n, dressed), s = new T.Sum()
  for (let k = 0; k < 30 * 180; k++) { run.step(); s.add(T.stateOf(run.cars)) }
  out.push(`traffic ${seed} ${n} ${dressed ? 1 : 0} ${s.hex}`)
}
writeFileSync(new URL('expected.txt', dir), out.join('\n') + '\n')
console.log(out.join('\n'))
