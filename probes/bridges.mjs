// Pictures and numbers of bridges, in a headless Chromium (software GL works).
//
//   node probes/bridges.mjs <address of the build>/index.html <site> <views.json> <out dir>
//
// `views.json`: [{ "name", "eye": [x, y, z], "at": [x, y, z], "wait": 40 }], in site metres (x east, y north, z up);
// a z written as "+2" is that far over the ground; `bare` takes the trees
// and the grass away, and `say` is what a person would say of single bridges (structures.json, `bridge_type`). Prints, for each, what is built, and what it costs. DATA=<dir> serves <dir>/<site>/<file> in place of the site's own file of that name (a staged
// bridges.json, a structures.json); DIST=<dir> serves another build at the same address; CHROME names the browser; COUNT=3 counts,
// with the bridges and without. GPU=1 draws with WebGPU (no picture) and says what the device refused.
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { extname, join, normalize } from 'node:path'
import { chromium } from 'playwright'
const [page, site, viewsFile, out] = process.argv.slice(2)
const views = JSON.parse(readFileSync(viewsFile, 'utf8')), only = process.env.ONLY?.split(',')
mkdirSync(out, { recursive: true })
const TYPES = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm' }
const b = await chromium.launch({ executablePath: process.env.CHROME, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-dev-shm-usage', ...(process.env.GPU ? ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', '--enable-features=Vulkan'] : [])] })
const p = await b.newPage({ viewport: { width: Number(process.env.W ?? 1120), height: Number(process.env.H ?? 630) } })
p.on('pageerror', (e) => console.log('PAGEERROR', e.message.slice(0, 300)))
p.on('console', (m) => { const t = m.text(); if ((m.type() === 'error' && !/Failed to load/.test(t)) || /^\[bridges\]/.test(t)) console.log(m.type(), t.slice(0, 400)) })
if (process.env.DATA) await p.route(`**/sites/${site}/**`, (r) => {
  const rel = new URL(r.request().url()).pathname.split(`/sites/${site}/`)[1], f = join(process.env.DATA, site, normalize(rel).replace(/^(\.\.[/\\])+/, ''))
  return existsSync(f) ? r.fulfill({ path: f, contentType: TYPES[extname(f)] }) : r.continue()
})
if (process.env.DIST) await p.route(`${page.replace(/index\.html$/, '')}**`, (r) => {
  const rel = new URL(r.request().url()).pathname.slice(new URL(page.replace(/index\.html$/, '')).pathname.length), f = join(process.env.DIST, normalize(rel))
  return existsSync(f) ? r.fulfill({ path: f, contentType: TYPES[extname(f)] }) : r.continue()
})
await p.goto(`${page}?ui=dev#${site}?fresh${process.env.GPU ? '&gpu=blind' : ''}${process.env.KNOBS ? '&knobs=' + process.env.KNOBS : ''}`, { timeout: 120000 })
await p.waitForFunction(() => !!window.piedmont?.site, null, { timeout: 900000 })
for (const v of views) {
  if (only && !only.includes(v.name)) continue
  await p.evaluate(({ v, time }) => {
    const P = window.piedmont
    P.time.setLocal('2026-06-18', time, 'America/New_York')
    if (P.fly) P.fly.enabled = false
    const to = ([x, y, z]) => [x, typeof z === 'string' ? (P.site.heightAt(x, y) ?? 0) + Number(z) : z, -y]
    window.holdView = () => { P.camera.position.set(...to(v.eye)); P.orbit.target.set(...to(v.at)); P.orbit.update() }
    if (v.say) P.site.bridges?.tell({ items: v.say.map((q, i) => ({ id: `bt-${i}`, name: '', kind: 'bridge_type', ...q })) })
    window.holdView()
    for (const k of ['trees', 'grass']) if (P.site.layers[k]) P.site.layers[k].visible = !v.bare
    const own = P.renderer.domElement
    for (const el of document.querySelectorAll('body *')) if (el !== own && !el.contains(own)) el.style.visibility = 'hidden'
  }, { v, time: v.time ?? '10:30' })
  // the world arrives round the eye, frame by frame: until the pump is empty near it, or the time is up
  const t0 = Date.now(), most = (v.wait ?? 60) * 1000
  let idle = 0
  while (Date.now() - t0 < most && idle < 4) {
    await p.waitForTimeout(1500)
    const left = await p.evaluate(() => { window.holdView(); const g = window.piedmont.site.graded?.(); return g ? (g.pendingNear + g.unfinishedHere) : 0 })
    idle = left === 0 ? idle + 1 : 0
  }
  // on, off, on, off, on: the world still moves a little, and that is taken out
  const n = await p.evaluate(async (rounds) => {
    const P = window.piedmont, R = P.renderer, frame = () => new Promise((r) => requestAnimationFrame(() => r()))
    const count = async () => { await frame(); R.info.autoReset = false; R.info.reset(); await frame(); await frame(); const c = [R.info.render.calls / 2, R.info.render.triangles / 2]; R.info.autoReset = true; return c }
    const layer = P.site.layers.structures.getObjectByName('madeBridges') ?? P.site.layers.structures, on = [], off = [], mid = (l, k) => l.map((v) => v[k]).sort((a, b) => a - b)[l.length >> 1]
    for (let i = 0; i < rounds; i++) { on.push(await count()); layer.visible = false; off.push(await count()); layer.visible = true }
    let meshes = 0, tris = 0; layer.traverse((o) => { if (o.isMesh) { meshes++; tris += ((o.geometry.index?.count ?? o.geometry.attributes.position.count) / 3) * (o.isInstancedMesh ? o.count : 1) } })
    return { ...(rounds ? { calls: mid(on, 0), tris: Math.round(mid(on, 1)), bridgeCalls: mid(on, 0) - mid(off, 0), bridgeTris: Math.round(mid(on, 1) - mid(off, 1)) } : {}), built: { meshes, tris: Math.round(tris) }, stats: P.site.bridges?.stats?.(), known: P.site.bridges?.list?.().length, left: P.site.graded?.()?.pendingNear, ...(R.getContext().errors ? { refused: R.getContext().errors.slice(0, 5).map(String) } : {}) }
  }, Number(process.env.COUNT ?? 0))
  await p.evaluate(() => window.holdView())
  await p.waitForTimeout(700)
  if (!process.env.GPU) await p.screenshot({ path: join(out, `${site}-${v.name}.png`), timeout: 600000 }).catch((e) => console.log(v.name, 'no picture:', e.message.split('\n')[0]))
  console.log(v.name, `${((Date.now() - t0) / 1000).toFixed(0)}s`, JSON.stringify(n))
  if (v.eval) console.log('  ', JSON.stringify(await p.evaluate(v.eval)))
}
await b.close()
