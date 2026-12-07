#!/usr/bin/env node
// Boot the game in headless Chromium (SwiftShader), let it draw, and photograph the world by day
// and by night — the check that a shader change actually compiles and draws, which boot-check
// cannot see (a shader error is a console error on the first frame that draws it, after the site
// is up). Writes shots/<slug>-day.png and shots/<slug>-night.png and prints every console error.
//
//   node scripts/look-check.mjs [url]       default http://localhost:5185/#dc-downtown
//   LOOK_SETTLE_S=20 node scripts/look-check.mjs
//   LOOK_TUNE='{"WATER_LEVEL":-50}' node scripts/look-check.mjs   knobs to set before shooting
//   LOOK_AT=0.3 node scripts/look-check.mjs                        teleport this far along the spine first
//   LOOK_TIMES='dusk=16:00' node scripts/look-check.mjs            which frames: name=local time, comma-separated
//
// SwiftShader has no EXT_clip_control, so the renderer falls back to log depth and the puddle
// reflections stand down; add `?depth=standard` to the url to see them under a forward buffer.
//
// Exit 0 when the site came up and no shader or page error was seen; 1 otherwise.
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'

const url = process.argv[2] ?? 'http://localhost:5185/#dc-downtown'
const settle = Number(process.env.LOOK_SETTLE_S ?? 12) * 1000
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
const errors = []
page.on('pageerror', (e) => errors.push(`page: ${e.message}`))
page.on('console', (m) => { if (m.type() === 'error' && !/^Failed to load resource/.test(m.text())) errors.push(m.text().slice(0, 400)) })
// the world's own boot and street lines, so a shot comes with what the loader said it built
const notes = []
page.on('console', (m) => { if (/^\[(boot|street|pump|grade)\]/.test(m.text())) notes.push(m.text().slice(0, 300)) })
mkdirSync('shots', { recursive: true })

let slug = null
try {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 120_000 })
  await page.waitForFunction(() => !!globalThis.piedmont?.site?.manifest?.slug, null, { timeout: 300_000, polling: 500 })
  slug = await page.evaluate(() => globalThis.piedmont.site.manifest.slug)
  const tune = process.env.LOOK_TUNE ? JSON.parse(process.env.LOOK_TUNE) : {}
  const at = process.env.LOOK_AT ? Number(process.env.LOOK_AT) : null
  await page.evaluate(({ tune, at }) => {
    const p = globalThis.piedmont
    for (const [k, v] of Object.entries(tune)) if (!p.tune.set(k, v)) console.warn(`look-check: no knob ${k}`)
    if (at !== null) {
      const c = p.site.manifest.spine?.coords ?? []
      const q = c[Math.min(c.length - 1, Math.max(0, Math.floor(c.length * at)))]
      const tp = p.chrome?.teleport ?? p.teleport
      if (q && tp) console.log(`look-check: teleport ${q[0].toFixed(0)},${q[1].toFixed(0)} -> ${tp(q[0], q[1])}`)
    }
  }, { tune, at })
  const shoot = async (name, time) => {
    await page.evaluate((t) => globalThis.piedmont.time.setLocal(undefined, t, 'America/New_York'), time)
    // LOOK_EVAL='piedmont.scene.environmentIntensity = 0': run this in the page before the frame
    if (process.env.LOOK_EVAL) await page.evaluate((src) => new Function('piedmont', src)(globalThis.piedmont), process.env.LOOK_EVAL)
    // LOOK_HIDE='strip,buildings': hide every object whose name matches, to see what a frame is made of
    if (process.env.LOOK_HIDE) {
      await page.evaluate((pats) => {
        const res = pats.split(',').map((s) => new RegExp(s.trim(), 'i'))
        let n = 0
        globalThis.piedmont.scene.traverse((o) => { if (res.some((r) => r.test(o.name || ''))) { o.visible = false; n++ } })
        console.log(`[boot] look-check hid ${n} objects matching ${pats}`)
      }, process.env.LOOK_HIDE)
    }
    await page.waitForTimeout(settle)
    const info = await page.evaluate(() => {
      const p = globalThis.piedmont
      const g = p.site.graded?.()
      // the biggest meshes drawn in this frame, so a shot says what it is a picture OF
      const meshes = []
      p.scene?.traverse?.((o) => { if (o.visible && o.geometry?.attributes?.position) meshes.push([o.name || '(unnamed)', o.geometry.attributes.position.count]) })
      meshes.sort((a, b) => b[1] - a[1])
      // what is under a few fixed pixels of the frame, so a shot says what it is a picture OF
      const hits = {}
      const T3 = p.THREE
      if (T3 && p.camera) {
        const rc = new T3.Raycaster()
        rc.layers.enableAll()
        for (const [nm, px, py] of [['topRight', 1000, 160], ['midRight', 900, 300], ['midLeft', 300, 300], ['centre', 640, 360]]) {
          rc.setFromCamera(new T3.Vector2((px / 1280) * 2 - 1, -(py / 720) * 2 + 1), p.camera)
          const h = rc.intersectObjects(p.scene.children, true)[0]
          hits[nm] = h ? `${h.object.name || h.object.type}@${h.distance.toFixed(0)}m` : null
        }
      }
      // the first massing mesh's vertex colours and material, so a white block can be blamed on the right thing
      let massing = null
      p.scene?.traverse?.((o) => {
        if (massing || o.name !== 'buildings:massing') return
        const c = o.geometry.attributes.color?.array
        const step = c ? Math.max(3, Math.floor(c.length / 8 / 3) * 3) : 3
        const samples = []
        if (c) for (let i = 0; i < c.length && samples.length < 8; i += step) samples.push([c[i], c[i + 1], c[i + 2]].map((v) => +v.toFixed(2)).join(','))
        massing = { n: o.geometry.attributes.position.count, samples, vertexColors: o.material.vertexColors, key: o.material.customProgramCacheKey?.(), color: o.material.color?.getHexString?.() }
      })
      return { sun: p.time.sun?.(), cone: g?.cone, composer: !!p.composer, passes: p.composer?.passes?.map((x) => x.constructor.name), meshes: meshes.length, biggest: meshes.slice(0, 8).map((m) => `${m[0]}:${m[1]}`), buildings: p.site.buildingStats, hits, massing }
    })
    console.log(`${name}: ${JSON.stringify(info)}`)
    await page.screenshot({ path: `shots/${slug}-${name}.png` })
  }
  // LOOK_TIMES='day=12:00,night=22:00' — or 'dusk=16:00' for one low-sun frame against the light
  const times = (process.env.LOOK_TIMES ?? 'day=12:00,night=22:00').split(',').map((s) => s.split('='))
  for (const [name, t] of times) await shoot(name, t)
} catch (e) {
  errors.push(`look-check: ${e.message.split('\n')[0]}`)
}
await browser.close()
for (const n of notes) console.log(`NOTE   ${n}`)
for (const e of errors) console.log(`ERROR  ${e}`)
if (slug && errors.length === 0) {
  console.log(`look-check: OK — shots/${slug}-day.png and shots/${slug}-night.png`)
  process.exit(0)
}
console.log(`look-check: FAILED — ${errors.length} error(s)`)
process.exit(1)
