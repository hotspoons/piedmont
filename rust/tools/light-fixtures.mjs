// node rust/tools/light-fixtures.mjs : the sky, the sun and the moon as the web game's own files have them (crates/view/tests/fixtures/light.txt)
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const src = new URL('../../apps/game/src/visuals/', import.meta.url).pathname, outfile = join(tmpdir(), 'piedmont-light.mjs')
await build({ stdin: { contents: `export * from './atmosphere'; export * from './sun'; export * from './celestial'`, resolveDir: src }, bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error' })
const T = await import(pathToFileURL(outfile).href), out = []
for (const [when, lat, lon] of [['2026-06-21T17:00Z', 39, -76.7], ['2026-10-15T21:40Z', 39, -76.7], ['2026-12-28T12:20Z', 44.3, -68.2], ['2027-03-03T04:00Z', 36.4, -121.9]]) {
  const ms = Date.parse(when), s = T.sunPosition(ms, lat, lon), jd = T.julianDate(ms), m = T.moonPosition(jd), v = T.radecToVec(m.ra, m.dec).applyMatrix4(T.celestialToWorld(lat, lon, jd))
  out.push(['sun', ms, lat, lon, s.elevation, s.azimuth, v.x, v.y, v.z, m.phase].join(' '))
}
for (const [el, mie] of [[60, 3.6], [12, 3.6], [1.5, 3.6], [-5, 3.6], [35, 5.2]]) {
  const m = T.computeSky(el, mie)
  out.push(['sky', el, mie, ...m.sun, ...m.sky, ...m.zenith, ...m.horizonSun, ...m.horizonAway, m.table.reduce((a, b) => a + b, 0)].join(' '))
}
const dir = new URL('../crates/view/tests/fixtures/', import.meta.url)
mkdirSync(dir, { recursive: true })
writeFileSync(new URL('light.txt', dir), out.join('\n') + '\n')
