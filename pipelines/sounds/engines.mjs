// The engines, checked and recorded without a browser: the simulator the game runs, in Node.
//
//   node pipelines/sounds/engines.mjs check [name ...]   # every recipe in the vehicle library: is its note the right one?
//   node pipelines/sounds/engines.mjs bake               # the traffic's loops: .cache/engines/*.wav, which bank.py puts in the bank
//
// CHECK. An engine's sound repeats every time all its cylinders have fired: two turns of a four-stroke, one of a
// two-stroke. So all of it but the hiss stands at whole multiples of 1 / that time, and how strong each multiple is comes
// from when the cylinders fire. `off` is how far the measured pitch is from the rpm asked for, %, by looking for the
// spacing that catches most. `fire` is how far the multiples of the firing rate, rpm x cylinders / 2 a minute (x 1 for a
// two-stroke), stand over the others, dB: high for an engine that fires evenly, and it says that no cylinder is missing or
// fires twice. `order` is how well the multiples follow the ones the recipe's firing angles give, -1 to 1, for one that does not;
// `apart`, of two cylinders, is the angle between them that fits what is heard best.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { crank } from '../../apps/game/src/game/vehicle/crank.js'
import { engineScript, firingAt, recipeFaults, roundDeg } from '../../apps/game/src/game/vehicle/enginerecipe.ts'

const ROOT = path.resolve(import.meta.dirname, '../..'), LIB = path.join(ROOT, 'apps/game/src/game/vehicles/library'), OUT = path.join(import.meta.dirname, '.cache/engines')
const mod = await createRequire(import.meta.url)(path.join(ROOT, 'vendor/arcade/packages/enginesim/wasm/enginesim.cjs'))()
const w = (n, r, a) => mod.cwrap(n, r, a)
const es = { init: w('es_init', 'number', ['number']), load: w('es_load', 'number', ['string']), source: w('es_load_source', 'number', ['string']), error: w('es_error', 'string', []), render: w('es_render', 'number', ['number', 'number']), pedal: w('es_set_pedal', null, ['number']), follow: w('es_set_follow_rpm', null, ['number']), rpm: w('es_rpm', 'number', []), followRpm: w('es_set_follow_rpm', null, ['number']), setFree: w('es_set_free', null, ['number', 'number', 'number']), setStarter: w('es_set_starter', null, ['number']), param: w('es_set_audio_param', null, ['number', 'number']) }
const SR = 48000, Q = 128, buf = mod._malloc(Q * 4)
es.init(SR)
export function render(n) {
  const o = new Float32Array(Math.ceil(n / Q) * Q)
  for (let i = 0; i < o.length; i += Q) { es.render(buf, Q); o.set(mod.HEAPF32.subarray(buf >> 2, (buf >> 2) + Q), i) }
  return o.subarray(0, n)
}
export function build(source, alike = false) {
  if (typeof source !== 'string') { const bad = recipeFaults(source); if (bad.length) throw new Error(bad.join('; ')) }
  if ((typeof source === 'string' ? es.load(source) : es.source(engineScript(source, alike))) !== 1) throw new Error(es.error().slice(0, 400))
  crank(es, () => es.render(buf, Q))
  es.param(0, 0.25) // the volume the game runs it at
}
/** hold it at a speed, let it settle, and take `n` samples */
function take(rpm, pedal, n, settle = 1) { es.follow(rpm); es.pedal(pedal); render(SR * settle); const t = performance.now(), x = render(n); return { x, share: (performance.now() - t) / 1000 / (n / SR), rpm: es.rpm() } }
/** one sample in four, the four averaged: enough for what is looked at, and quicker */
const quarter = (x) => Float32Array.from({ length: x.length >> 2 }, (_, i) => (x[i * 4] + x[i * 4 + 1] + x[i * 4 + 2] + x[i * 4 + 3]) / 4)
/** how strong one frequency is */
function tone(x, hz) {
  const k = (2 * Math.PI * hz * 4) / SR
  let re = 0, im = 0
  for (let i = 0; i < x.length; i++) { const h = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / x.length); re += x[i] * h * Math.cos(k * i); im += x[i] * h * Math.sin(k * i) }
  return Math.hypot(re, im) / x.length
}
const recipes = () => Object.fromEntries(readdirSync(LIB).filter((f) => f.endsWith('.json')).map((f) => [f.slice(0, -5), JSON.parse(readFileSync(path.join(LIB, f), 'utf8')).sounds?.recipe]).filter(([, r]) => r))

function check(names) {
  const seen = new Set()
  for (const [id, r] of Object.entries(recipes())) {
    const key = JSON.stringify(r)
    if ((names.length && !names.includes(id)) || seen.has(key)) continue
    seen.add(key)
    // the crank first, with the same pipe for every cylinder: what is left is when they fire
    for (const alike of [true, false]) {
    build(r, alike)
    const at = firingAt(r), round = roundDeg(r), said = [], even = !r.firing_deg
    for (const [rpm, pedal] of [[r.idle_rpm, 0.05], [Math.sqrt(r.idle_rpm * r.redline_rpm), 1], [r.redline_rpm * 0.95, 1]]) {
      const { x: all, share, rpm: got } = take(rpm, pedal, SR * 2), x = quarter(all), base = (rpm / 60) * (360 / round), N = Math.min(48, Math.floor(3500 / base))
      const sum = (b) => { let s = 0; for (let k = 1; k <= N; k++) s += tone(x, k * b) ** 2; return s }
      let off = 0, most = 0
      for (let d = -30; d <= 30; d += 2) { const s = sum(base * (1 + d / 1000)); if (s > most) { most = s; off = d / 10 } }
      const amp = []
      for (let k = 1; k <= N; k++) amp.push(20 * Math.log10(tone(x, k * base) + 1e-9))
      const mean = (a) => a.reduce((p, q) => p + q, 0) / (a.length || 1)
      // against the few beside it: a pipe has a shape of its own, which is not the crank's
      const against = (a) => a.map((v, i) => v - mean(a.slice(Math.max(0, i - 4), i + 5)))
      const flat = against(amp)
      const match = (angles) => {
        const m = against(amp.map((_, i) => {
          let re = 0, im = 0
          for (const d of angles) { re += Math.cos((2 * Math.PI * (i + 1) * d) / round); im += Math.sin((2 * Math.PI * (i + 1) * d) / round) }
          return 20 * Math.log10(Math.hypot(re, im) / angles.length + 0.03)
        }))
        return flat.reduce((s, v, i) => s + v * m[i], 0) / (Math.sqrt(flat.reduce((s, v) => s + v * v, 0) * m.reduce((s, v) => s + v * v, 0)) || 1)
      }
      const dot = match(at)
      let apart = 0, best = -1
      if (r.cylinders === 2) for (let d = 180; d <= 360; d += 5) { const m = match([0, d]); if (m > best) { best = m; apart = d } }
      const on = flat.filter((_, i) => (i + 1) % r.cylinders === 0), others = flat.filter((_, i) => (i + 1) % r.cylinders !== 0)
      const fire = others.length ? mean(on) - mean(others) : NaN
      let rms = 0, peak = 0
      for (const v of all) { rms += v * v; peak = Math.max(peak, Math.abs(v)) }
      said.push({ rpm: Math.round(got), hz: +((rpm / 60) * (r.cylinders * 360) / round).toFixed(1), off, ...(even ? { fire: +fire.toFixed(1) } : {}), ...(r.cylinders > 1 ? { order: +dot.toFixed(2) } : {}), ...(apart ? { apart } : {}), rms: +(10 * Math.log10(rms / all.length)).toFixed(1), peak: +(20 * Math.log10(peak)).toFixed(1), core: `${Math.round(share * 100)}%` })
    }
    console.log(id, '-', r.name, alike ? '(pipes alike)' : '')
    for (const s of said) console.log('   ', JSON.stringify(s))
    }
  }
}
/**
 * A loop is a whole number of rounds of its cylinders, so what repeats, repeats; the hiss does not, and a hundredth
 * of a second of what comes after the end is faded over the head for it. The speed asked for is moved by under a thousandth to make a round a whole number of samples.
 */
function bake() {
  mkdirSync(OUT, { recursive: true })
  const slots = JSON.parse(readFileSync(path.join(import.meta.dirname, 'slots.json'), 'utf8')).slots, all = recipes()
  let was = null
  for (const [slot, s] of Object.entries(slots)) {
    if (!s.engine) continue
    const { of, rpm, pedal = 0.5 } = s.engine
    if (of !== was) { build(of.endsWith('.mr') ? of : all[of]); was = of }
    const round = Math.ceil((120 * SR) / rpm), n = round * Math.max(4, Math.round((s.length * SR) / round))
    const { x } = take((120 * SR) / round, pedal, n + round, 4), y = x.slice(0, n), fade = Math.round(0.01 * SR)
    for (let i = 0; i < fade; i++) { const t = i / fade; y[i] = x[i] * t + x[n + i] * (1 - t) }
    const b = Buffer.alloc(44 + n * 4)
    b.write('RIFF', 0); b.writeUInt32LE(36 + n * 4, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(3, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(32, 34); b.write('data', 36); b.writeUInt32LE(n * 4, 40)
    y.forEach((v, i) => b.writeFloatLE(v, 44 + i * 4))
    writeFileSync(path.join(OUT, `${slot}.wav`), b)
    console.log(slot, of, `${((120 * SR) / round).toFixed(1)} rpm`, `${(n / SR).toFixed(2)} s`)
  }
}
if (process.argv[2] === 'check') check(process.argv.slice(3))
else if (process.argv[2] === 'bake') bake()
