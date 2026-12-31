// node rust/tools/speed-fixtures.mjs : what the TypeScript's SpeedFeel makes of a flight, picture by picture, for the tests of
// crates/engine/src/speed.rs. A line: m/s (-1: nobody is followed), burner, m over the ground; then wide, back, tremble, the
// lens, and where a camera at the origin that looks north looks then, and its up.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const here = fileURLToPath(new URL('.', import.meta.url)), outfile = join(mkdtempSync(join(tmpdir(), 'piedmont-speed-')), 'speed.mjs')
await build({
  stdin: { contents: `export { SpeedFeel } from '${join(here, '../../apps/game/src/game/move/speedfeel')}'\nexport { PerspectiveCamera, Vector3 } from 'three'`, resolveDir: join(here, '../../apps/game'), loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile,
  // (Vite's own way to list files; which vehicles there are is no matter here)
  define: { 'import.meta.glob': 'noFiles' }, banner: { js: 'const noFiles = () => ({})' }, logLevel: 'error',
})
const { SpeedFeel, PerspectiveCamera, Vector3 } = await import(pathToFileURL(outfile).href)
const f = new SpeedFeel(), out = []
let v = 20
for (let i = 0; i < 1500; i++) {
  const t = i / 60
  // off the ground and faster, lit and faster still, low over the ground, braked hard, let go of, and then in something else
  v += (t < 6 ? 14 : t < 12 ? 26 : t < 15 ? 0 : t < 18 ? -40 : 0) / 60
  const g = t > 19 && t < 21 ? null : { speed: t >= 21 ? 95 : v, boost: t > 5 && t < 14, height: t < 9 ? t * 40 : t < 15 ? 30 : 200 }
  f.step(1 / 60, g)
  const c = new PerspectiveCamera(60)
  f.base = null
  f.apply(c)
  const d = new Vector3(0, 0, -1).applyQuaternion(c.quaternion), u = new Vector3(0, 1, 0).applyQuaternion(c.quaternion)
  // (the engine keeps the up of before the turn to the side, which is the same picture)
  out.push([g ? g.speed : -1, g?.boost ? 1 : 0, g?.height ?? 0, f.wide, f.back, f.tremble, c.fov, d.x, d.y, d.z, u.x, u.y, u.z].join(' '))
}
writeFileSync(new URL('../crates/engine/tests/fixtures/speed.txt', import.meta.url), out.join('\n') + '\n')
console.log(`${out.length} pictures`)
