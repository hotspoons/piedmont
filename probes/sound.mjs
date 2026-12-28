// What is heard, in a real browser: stands in a few places of a world, says which sounds are live there, what they
// cost the frame and hold in memory, and records what comes out of the speakers of each as a .wav to be measured
// (pipelines/sounds/mixcheck.py). Nobody has to be near a loudspeaker: the browser is headless.
//
//   PORT=5185 node probes/sound.mjs crofton-world [out-dir] [place ...]
//
// CHROME names the browser if Playwright's own is not installed.
// A place is found in the map itself: the thickest wood, the nearest brook, the most built-up street, the biggest road.
import { chromium } from 'playwright'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const [slug = 'crofton-world', out = 'shots/sound', ...only] = process.argv.slice(2)
const PORT = process.env.PORT ?? '5185', SECONDS = Number(process.env.SECONDS ?? 24)
mkdirSync(out, { recursive: true })
const b = await chromium.launch({ executablePath: process.env.CHROME, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] })
const p = await b.newPage({ viewport: { width: 480, height: 270 } })
const errors = [], missing = []
p.on('pageerror', (e) => errors.push(`page: ${e.message.slice(0, 300)}`))
p.on('console', (m) => { if (m.type() === 'error' && !/^Failed to load resource/.test(m.text())) errors.push(m.text().slice(0, 300)) })
p.on('response', (r) => { if (r.status() >= 400) missing.push(`${r.status()} ${new URL(r.url()).pathname}`) })
await p.route('**/@vite/client', (r) => r.fulfill({ contentType: 'text/javascript', body: 'export const createHotContext = () => ({ accept() {}, dispose() {}, prune() {}, on() {}, off() {}, send() {}, invalidate() {}, data: {} }); export const updateStyle = (id, css) => { const s = document.createElement("style"); s.textContent = css; document.head.append(s) }; export const removeStyle = () => {}; export const injectQuery = (u) => u' }))
// Everything that reaches a context's destination is copied to a recorder of its own. It is a worklet, on the audio
// thread: drawn in software the page may stop for half a second, and a recorder on its thread would leave holes.
await p.addInitScript(() => {
  // the game is silent while its window is not the one in front, and no window of a headless browser is
  document.hasFocus = () => true
  const code = `registerProcessor('tap', class extends AudioWorkletProcessor {
    constructor() { super(); this.on = false; this.parts = []; this.n = 0; this.buf = new Float32Array(48000)
      this.port.onmessage = (e) => { if (e.data === 'on') { this.parts = []; this.n = 0; this.on = true } else { this.on = false; this.parts.push(this.buf.slice(0, this.n)); this.port.postMessage(this.parts); this.parts = []; this.n = 0 } } }
    process([i]) {
      if (this.on) { const l = i[0], r = i[1] ?? l; for (let k = 0; k < 128; k++) { this.buf[this.n++] = l ? l[k] : 0; this.buf[this.n++] = r ? r[k] : 0 } if (this.n > 47744) { this.parts.push(this.buf.slice(0, this.n)); this.n = 0 } }
      return true
    } })`
  const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
  const taps = (window.__taps = []), join = AudioNode.prototype.connect
  AudioNode.prototype.connect = function (to, ...rest) {
    if (to instanceof AudioDestinationNode && this.context.audioWorklet) {
      const tap = { ctx: this.context, parts: [], node: null, stop: () => new Promise((ok) => { if (!tap.node) return ok(); tap.node.port.onmessage = (e) => { tap.parts = e.data; ok() }; tap.node.port.postMessage('off') }) }
      taps.push(tap)
      this.context.audioWorklet.addModule(url).then(() => { tap.node = new AudioWorkletNode(this.context, 'tap', { numberOfOutputs: 1, outputChannelCount: [1] }); join.call(this, tap.node); join.call(tap.node, to) })
    }
    return join.call(this, to, ...rest)
  }
})
await p.goto(`http://localhost:${PORT}/?${process.env.QUERY ?? 'fresh'}#${slug}`, { waitUntil: 'domcontentloaded', timeout: 120000 })
await p.waitForFunction(() => !!window.piedmont?.site?.manifest?.slug, null, { timeout: 600000, polling: 500 })
await p.keyboard.press('ShiftRight')
await p.evaluate(() => { const a = window.piedmont; a.chrome.settings.data.audio.muted = false; a.sfx.unlock() })
await p.waitForTimeout(4000)
// Nothing is drawn from here on. In software a frame takes a second or more; the game takes a page that slow for one
// in the background and falls silent, and a sound's volume would move in steps nobody has on a real machine.
await p.evaluate(() => {
  const gl = WebGL2RenderingContext.prototype
  for (const k of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced', 'drawRangeElements', 'clear', 'blitFramebuffer']) gl[k] = () => {}
  window.__frames = 0
  const count = () => { window.__frames++; requestAnimationFrame(count) }
  requestAnimationFrame(count)
})
// the first place is not listened to while the map is still coming in
for (let i = 0; i < 30; i++) {
  const n = await p.evaluate(() => window.__frames)
  await p.waitForTimeout(3000)
  if (await p.evaluate(() => window.__frames) - n > 120) break
}

const found = await p.evaluate(() => {
  const { site } = window.piedmont, out = {}
  const best = (name, v, x, z, y = 1.7) => { if (v > (out[name]?.v ?? 0)) out[name] = { v, x, z, y } }
  const roads = site.chains().filter((c) => c.length_m > 100)
  for (const c of roads) for (let s = 40; s < c.length_m - 40; s += Math.max(60, c.length_m / 40)) {
    const { pos, dir } = c.at(s), g = site.groundAt(pos.x, pos.z)
    if (g === null) continue
    const big = /motorway|trunk/.test(c.highway ?? '') ? 3 : /primary/.test(c.highway ?? '') ? 2 : 0
    if (big) best('motorway', big + 1 / (1 + Math.hypot(pos.x, pos.z) / 5000), pos.x - dir.z * 45, pos.z + dir.x * 45)
    let houses = 0
    for (let i = 0; i < 60; i++) { const a = i * 2.4, r = 8 + i * 1.6; if (site.insideBuilding(pos.x + Math.cos(a) * r, pos.z + Math.sin(a) * r)) houses++ }
    best('street', houses, pos.x - dir.z * (c.half + 1.5), pos.z + dir.x * (c.half + 1.5))
    if (c.length_m > 400) { best('road', c.half + (c.twoWay ? 0 : 1), pos.x, pos.z); if (out.road.x === pos.x) out.road.yaw = Math.atan2(dir.z, dir.x) }
    for (let i = 0; i < 10; i++) {
      const a = i * 2.4, r = 40 + i * 30, x = pos.x + Math.cos(a) * r, z = pos.z + Math.sin(a) * r
      if (site.insideBuilding(x, z, 5)) continue
      best('wood', site.treesNear(x, z, 25).length / (1 + houses), x, z)
      const w = site.waterAt(x, z)
      if (w && !w.under) best(w.waves?.flow ? 'brook' : 'pond', 1 / (1 + r), x + 3, z)
    }
  }
  return out
})
console.log(JSON.stringify({ slug, found }))
const at = (n) => found[n]
const stand = (q) => p.evaluate(({ x, z, y }) => {
  const a = window.piedmont
  a.mode(null); a.setDrive(false)
  const g = a.site.groundAt(x, z) ?? 0
  a.orbit.target.set(x + 5, g + y, z); a.camera.position.set(x, g + y, z); a.camera.lookAt(a.orbit.target); a.orbit.update()
}, q)
const sky = (time, weather = 0, date = '2026-06-20') => p.evaluate(({ time, weather, date }) => { window.piedmont.tune.set('WEATHER', weather); window.piedmont.time.setLocal(date, time, 'America/New_York') }, { time, weather, date })
const drive = async (inside) => {
  const r = { yaw: 0, ...(at('road') ?? at('street')) }
  await stand(r)
  await p.evaluate(({ x, z, yaw, inside }) => { const a = window.piedmont; a.setDrive(true); a.drive.car?.place(x, z, yaw); a.drive.cockpit = inside; a.drive.car?.setCockpit(inside) }, { ...r, inside })
}
/** to be something other than a car, at a place found; keys held while it is listened to */
const be = (id, place, keys, time = '12:00') => [at(place), async () => { await sky(time); await stand(at(place)); await p.evaluate((id) => { window.piedmont.mode(id) }, id) },
  async () => { for (const k of keys) await p.keyboard.down(k) }, async () => { for (const k of keys) await p.keyboard.up(k); await p.evaluate(() => { window.piedmont.mode(null) }) }]
const PLACES = {
  'wood-day': [at('wood'), async () => { await sky('10:00'); await stand(at('wood')) }],
  'wood-dawn': [at('wood'), async () => { await sky('05:45', 0, '2026-05-10'); await stand(at('wood')) }],
  'wood-night': [at('wood'), async () => { await sky('23:30'); await stand(at('wood')) }],
  'wood-winter': [at('wood'), async () => { await sky('13:00', 0, '2026-01-20'); await stand(at('wood')) }],
  brook: [at('brook') ?? at('pond'), async () => { await sky('11:00'); await stand(at('brook') ?? at('pond')) }],
  street: [at('street'), async () => { await sky('12:30'); await stand(at('street')) }],
  motorway: [at('motorway'), async () => { await sky('17:00'); await stand(at('motorway')) }],
  skid: [true, async () => { await sky('12:00'); await drive(false) }, async () => {
    // off down the road at 28 m/s, then round on the handbrake
    await p.evaluate(({ yaw }) => window.piedmont.drive.car.vehicle?.body.setLinvel({ x: Math.cos(yaw) * 28, y: 0, z: Math.sin(yaw) * 28 }, true), { yaw: 0, ...at('road') })
    await p.keyboard.down('KeyW')
    setTimeout(() => { void p.keyboard.up('KeyW'); void p.keyboard.down('KeyA'); void p.keyboard.down('ShiftLeft') }, 2500)
  }, async () => { for (const k of ['KeyW', 'KeyA', 'ShiftLeft']) await p.keyboard.up(k) }],
  storm: [at('wood'), async () => { await sky('16:00', 7); await stand(at('wood')) }],
  'rain-car': [true, async () => { await sky('15:00', 1); await drive(true) }],
  // along the road at 26 m/s, the horn at the start, and what breaks and blows up after it
  drive: [at('road'), async () => { await sky('12:00'); await drive(false) }, async () => {
    await p.keyboard.press('KeyF')
    await p.evaluate(({ yaw }) => {
      const go = () => window.piedmont.drive.car?.vehicle?.body.setLinvel({ x: Math.cos(yaw) * 26, y: window.piedmont.drive.car.vehicle.body.linvel().y, z: Math.sin(yaw) * 26 }, true)
      go(); window.__go = setInterval(go, 100); setTimeout(() => clearInterval(window.__go), 9000)
    }, { yaw: 0, ...at('road') })
  }, async () => {}],
  blast: [at('street'), async () => { await sky('12:00'); await stand(at('street')) }, async () => {
    for (const [ms, d] of [[2000, 30], [8000, 90], [14000, 400]]) setTimeout(() => { void p.evaluate(({ x, z, d }) => { const a = window.piedmont; a.boom({ x: x + d, y: (a.site.groundAt(x + d, z) ?? 0) + 1, z }, { radius: 12, impulse: 9000, breakAt: 1 }) }, { ...at('street'), d }) }, ms)
  }],
  bicycle: be('bicycle', 'road', ['KeyW']),
  motorcycle: be('motorcycle', 'road', ['KeyW']),
  truck: be('box-truck', 'road', ['KeyW']),
  kei: be('kei', 'road', ['KeyW']),
  quad: be('atv', 'road', ['KeyW']),
  jetski: be('jetski', 'pond', ['KeyW']),
  helicopter: be('helicopter', 'road', ['KeyR']),
  plane: be('plane', 'road', ['KeyW']),
  motorboat: be('motorboat', 'pond', ['KeyW']),
}
const wav = (chunks, rate) => {
  const n = chunks.reduce((a, c) => a + c.length / 2, 0), o = Buffer.alloc(44 + n * 4)
  o.write('RIFF', 0); o.writeUInt32LE(36 + n * 4, 4); o.write('WAVEfmt ', 8); o.writeUInt32LE(16, 16); o.writeUInt16LE(1, 20); o.writeUInt16LE(2, 22); o.writeUInt32LE(rate, 24); o.writeUInt32LE(rate * 4, 28); o.writeUInt16LE(4, 32); o.writeUInt16LE(16, 34); o.write('data', 36); o.writeUInt32LE(n * 4, 40)
  let at = 44
  for (const c of chunks) for (let i = 0; i < c.length; i++) { o.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(c[i] * 32767))), at); at += 2 }
  return o
}
for (const [name, [there, go, during, after]] of Object.entries(PLACES)) {
  if (only.length && !only.includes(name)) continue
  if (!there) { console.log(JSON.stringify({ place: name, skipped: 'no such place in this world' })); continue }
  try {
    await go()
    await p.waitForTimeout(Number(process.env.SETTLE ?? 12) * 1000)
    if (during) await during()
    await p.evaluate(() => { for (const t of window.__taps) t.node?.port.postMessage('on') })
    const live = new Map(), cost = [], f0 = await p.evaluate(() => [window.__frames, performance.now()])
    let top = 0
    const revs = []
    for (let i = 0; i < SECONDS * 2; i++) {
      await p.waitForTimeout(500)
      const s = await p.evaluate(() => ({ heard: window.piedmont.sfx.heard(), ms: window.__apexPerf?.sound ?? window.piedmont.framePerf.sound, mem: window.piedmont.sfx.stats().memory, revs: window.piedmont.engineSound.profile && `${window.piedmont.engineSound.profile.name} ${Math.round(window.piedmont.engineSound.telemetry?.rpm ?? 0)}` }))
      for (const h of s.heard) live.set(h.what, Math.max(live.get(h.what) ?? 0, h.loud))
      if (s.revs && i % 4 === 0) revs.push(s.revs)
      cost.push(s.ms); top = Math.max(top, s.mem)
    }
    const f1 = await p.evaluate(() => [window.__frames, performance.now()])
    await p.evaluate(() => Promise.all(window.__taps.map((t) => t.stop())))
    const said = await p.evaluate(() => {
      const a = window.piedmont, f = a.worldSounds.facts
      return { stats: a.sfx.stats(), engine: a.audio(), facts: Object.fromEntries(Object.entries(f).map(([k, v]) => [k, typeof v === 'number' ? +v.toFixed(2) : v])), rounds: a.worldSounds.survey.rounds, taps: window.__taps.map((t) => ({ rate: t.ctx.sampleRate, n: t.parts.length })) }
    })
    for (let t = 0; t < said.taps.length; t++) {
      const chunks = []
      for (let i = 0; i < said.taps[t].n; i++) {
        const got = await p.evaluate(({ t, i }) => {
          const u = new Uint8Array(window.__taps[t].parts[i].buffer); let s = ''
          for (let k = 0; k < u.length; k += 32768) s += String.fromCharCode(...u.subarray(k, k + 32768))
          return btoa(s)
        }, { t, i })
        const raw = Buffer.from(got, 'base64')
        chunks.push(new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length)))
      }
      if (chunks.length) writeFileSync(path.join(out, `${slug}-${name}-${t}.wav`), wav(chunks, said.taps[t].rate))
    }
    await p.evaluate(() => { for (const t of window.__taps) t.parts = [] })
    if (after) await after()
    cost.sort((a, b) => a - b)
    const fps = Math.round(1000 * (f1[0] - f0[0]) / (f1[1] - f0[1]))
    console.log(JSON.stringify({ place: name, fps, live: [...live].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v.toFixed(3)}`), ms: { mid: +cost[cost.length >> 1].toFixed(3), most: +cost.at(-1).toFixed(3) }, memory: top, revs, ...said }))
  } catch (e) { console.log(JSON.stringify({ place: name, failed: String(e).slice(0, 300) })) }
}
console.log(JSON.stringify({ errors: [...new Set(errors)], missing: [...new Set(missing)] }))
await b.close()
