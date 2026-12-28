// node rust/tools/engine-ab.mjs <dir> [final drive] : one drive (away from a stop, up through the gears, a lift, brakes)
// heard through the web game's own path in Chromium (the worklet, voice.ts), as <dir>/web.f32 beside <dir>/course.json,
// from which `cargo run --example course` in crates/speaker makes ours. 48 kHz, two channels, 32-bit floats.
// $CHROME: the browser. $SCRIPT: a file with an engine's script, in the place of the usual one.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { chromium } from 'playwright'

const [dir, final = '3.7'] = process.argv.slice(2), here = (p) => fileURLToPath(new URL(p, import.meta.url)), sim = here('../../node_modules/@apex/enginesim/')
mkdirSync(dir, { recursive: true })
const bundle = async (contents, format) => (await build({ stdin: { contents, resolveDir: here('.'), loader: 'ts' }, bundle: true, format, write: false, logLevel: 'error', define: format === 'iife' ? { 'import.meta.url': '"http://x/"' } : {} })).outputFiles[0].text
const { Drivetrain } = await import(`data:text/javascript,${encodeURIComponent(await bundle(`export { Drivetrain } from '${sim}src/Drivetrain.ts'`, 'esm'))}`)

const d = new Drivetrain({ gearRatios: [3.9, 2.35, 1.62, 1.24, 1.0, 0.82], finalDrive: +final, tyreRadius: 0.34, idleRpm: 850, redlineRpm: 7000, shiftUpRpm: 6500, shiftDownRpm: 2200, shiftSeconds: 0.18 })
const points = []
let v = 0
for (let i = 0; i < 26 * 60; i++) {
  const t = i / 60, pedal = t < 2 ? 0 : t < 14 ? 1 : t < 18 ? 0.25 : 0
  v = Math.max(0, v + (t < 2 ? 0 : t < 14 ? 6.5 * Math.max(0.12, 1 - (v / 62) ** 2) : t < 18 ? -0.3 : t < 21 ? -1.2 : -9) / 60)
  d.update(v, pedal, 1 / 60)
  points.push([d.rpm, d.pedal])
}
// (as the chase camera has it: behind and over the car)
const c = { engine: 'engines/atg-video-1/06_subaru_ej25.mr', script: process.env.SCRIPT ? readFileSync(process.env.SCRIPT, 'utf8') : undefined, ear: [0, 2.6, 7.5], ahead: [0, -0.2, -1], at: [0, 0.6, 0], loud: 0.72, points }
writeFileSync(`${dir}/course.json`, JSON.stringify(c))

const page = await bundle(`import { EngineSim, SpatialVoice } from '${sim}src/index.ts'
window.go = async (c) => {
  const ctx = new OfflineAudioContext(2, c.points.length / 60 * 48000, 48000)
  const e = await EngineSim.create(ctx, { workletUrl: '/worklet.js', wasmUrl: '/enginesim.wasm' }), voice = new SpatialVoice(ctx), out = ctx.createGain()
  const p = c.script ? await e.loadSource(c.script) : await e.load(c.engine)
  voice.connectFrom(e.output); voice.out.connect(out); out.connect(ctx.destination); out.gain.value = c.loud
  // site metres: x east, y north, z up
  const at = (a) => ({ x: a[0], y: -a[2], z: a[1] })
  voice.place(at(c.at), { position: at(c.ear), forward: at(c.ahead), up: { x: 0, y: 0, z: 1 } })
  const [rpm, pedal] = ['rpm', 'pedal'].map((k) => e.node.parameters.get(k))
  c.points.forEach(([r, q], i) => { rpm.setTargetAtTime(r, i / 60, 0.02); pedal.setTargetAtTime(q, i / 60, 0.02) })
  const b = await ctx.startRendering(), l = b.getChannelData(0), r = b.getChannelData(1), all = new Float32Array(l.length * 2)
  for (let i = 0; i < l.length; i++) { all[i * 2] = l[i]; all[i * 2 + 1] = r[i] }
  const u = new Uint8Array(all.buffer); let s = ''
  for (let i = 0; i < u.length; i += 30000) s += String.fromCharCode(...u.subarray(i, i + 30000))
  return { name: p.name, hz: p.simFrequency, params: p.params, data: btoa(s) }
}`, 'iife')
const files = { '/': ['text/html', '<!doctype html><script src="/page.js"></script>'], '/page.js': ['text/javascript', page], '/worklet.js': ['text/javascript', readFileSync(`${sim}wasm/worklet.js`)], '/enginesim.wasm': ['application/wasm', readFileSync(`${sim}wasm/enginesim.wasm`)] }
const s = createServer((q, r) => { const f = files[q.url]; r.statusCode = f ? 200 : 404; if (f) r.setHeader('content-type', f[0]); r.end(f?.[1]) }).listen(5397, '127.0.0.1')
const b = await chromium.launch({ executablePath: process.env.CHROME }), p = await b.newPage()
p.on('console', (m) => console.log(m.text())); p.on('pageerror', (e) => console.log(e.message))
await p.goto('http://127.0.0.1:5397/')
const { data, ...what } = await p.evaluate((c) => window.go(c), c)
writeFileSync(`${dir}/web.f32`, Buffer.from(data, 'base64'))
console.log(JSON.stringify(what))
await b.close(); s.close()
