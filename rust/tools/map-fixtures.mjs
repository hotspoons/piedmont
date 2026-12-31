// node rust/tools/map-fixtures.mjs <address of a dev server> [map] : the web game on a real map, as the measure of
// crates/engine/tests/map.rs. The page loads the map as a player's does; its own ground, roads, houses and water are
// asked at some thousands of places, and its own car and its own ways of getting about are driven over that ground.
// It only reads. CHROME is the browser to use, if Playwright's own is not there.
import { mkdirSync, writeFileSync } from 'node:fs'
import { chromium } from 'playwright'

const [base = 'http://127.0.0.1:5399', map = 'crofton-md'] = process.argv.slice(2), t0 = Date.now()
const log = (...a) => console.log(`${((Date.now() - t0) / 1000).toFixed(0)} s`, ...a)
const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] })
const page = await browser.newPage({ viewport: { width: 480, height: 300 } })
page.setDefaultTimeout(1_200_000)
page.on('pageerror', (e) => log('pageerror', e.message.slice(0, 300)))
await page.route('**/*', (r) => { const u = r.request().url(); return (u.startsWith(base)) || /^(data|blob):/.test(u) ? r.continue() : r.abort() })
await page.goto(`${base}/#${map}`, { waitUntil: 'load' })
await page.waitForFunction(() => !!window.piedmont?.site)
log('the map is there')
// Finer tiles than so small a picture needs, and no pictures: without a graphics card each takes seconds.
await page.evaluate(() => { window.piedmont.tune.set('PYR_ERROR_PX', 0.4); window.piedmont.renderer.render = () => {} })

// Stand over the place until the finest ground of the map is under all of it.
const REACH = 420
const centre = await page.evaluate(() => { const s = window.piedmont.site, p = s.spineAt(s.manifest.spine.length_m / 3).pos; return [p.x, p.y, p.z] })
const held = () => page.evaluate(([[x, y, z], R]) => {
  const { camera, orbit, site } = window.piedmont, top = site.manifest.layers.pyramid.zmax
  camera.position.set(x, y + 160, z + 1)
  orbit.target.set(x, y, z)
  let coarse = 0, n = 0
  if (site.graded().pendingNear) coarse++
  for (let a = -R; a <= R; a += 60) for (let b = -R; b <= R; b += 60) { n++; if (!site.terrainCut(top - 1, x + a, z + b)) coarse++ }
  return { coarse, n }
}, [centre, REACH])
for (let i = 0, h; ; i++) {
  h = await held()
  if (i % 10 === 0) log('coarse still:', JSON.stringify(h))
  if (!h.coarse) break
  if (i > 400) { log('gave up waiting: what is not fine is left out'); break }
  await page.waitForTimeout(1000)
}
const out = await page.evaluate(async ([[cx, , cz], R]) => {
  const load = (f) => import(/* @vite-ignore */ f)
  const T = await load('/@fs/workspace/wt/rust/rust/tools/map-twin.ts'), site = window.piedmont.site, fine = site.manifest.layers.pyramid.zmax - 1
  return T.measure(site, cx, cz, R, (x, z) => site.terrainCut(fine, x, z))
}, [centre, REACH])
mkdirSync(new URL('../crates/engine/tests/fixtures/', import.meta.url), { recursive: true })
writeFileSync(new URL('../crates/engine/tests/fixtures/map.txt', import.meta.url), `map ${map} ${centre[0]} ${centre[2]}\n${out.join('\n')}\n`)
log(`${out.length} lines`)
const from = out.find((l) => l.startsWith('ride jetski '))?.split(' ').slice(3).map(Number)
if (from) {
  mkdirSync(new URL('../target/', import.meta.url), { recursive: true })
  writeFileSync(new URL('../target/ski.txt', import.meta.url), await page.evaluate(async (a) => (await import(/* @vite-ignore */ '/@fs/workspace/wt/rust/rust/tools/map-twin.ts')).ski(window.piedmont.site, ...a), from))
}
await browser.close()
