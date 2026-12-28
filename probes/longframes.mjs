// What are the long frames after a jump across the map made of? In a headless Chromium with software WebGPU; `RECORD`
// (below) runs in any browser's console too, and there on the real card.
//
//   node probes/longframes.mjs <address of the build>/index.html <site> <name:x,y,z,tx,ty,tz> [...]
//
// Everything a frame can wait for is timed where it is called, and added up from one frame to the next:
//   queue      steps of the piece queue (budget.ts), with where each began and gave way
//   render     the renderer, and in it:  translate GLSL to WGSL, module, pipeline, buffer (made or filled), texture, mips, submit
//   compile    three making a program's text
//   collider   shapes handed to the physics; step: the physics' own step
//   gap less all that is what nobody here did: the garbage collector, the card's process, another tab
// Nothing is painted headless (the draws are left out), all else is. MIN=100 is the length asked about, SECONDS=20 the time
// after each jump, DIST=<dir> serves another build at the same address, PROF=<path> writes a .cpuprofile for each place.
import { existsSync, writeFileSync } from 'node:fs'
import { extname, join, normalize } from 'node:path'
import { chromium } from 'playwright'

const RECORD = async ({ eye, at, seconds, min }) => {
  const P = window.piedmont, S = P.site, gl = P.renderer.getContext(), undo = [], rows = []
  let row = { t: 0, ms: {}, n: {}, mb: 0, of: [] }
  const add = (k, ms, what) => { row.ms[k] = (row.ms[k] ?? 0) + ms; row.n[k] = (row.n[k] ?? 0) + 1; if (what && ms > 4) row.of.push([ms, `${k} ${what}`]) }
  const time = (o, name, k, what) => {
    if (typeof o?.[name] !== 'function') return
    const own = Object.hasOwn(o, name), f = o[name]
    o[name] = function (...a) { const t = performance.now(); try { return f.apply(this, a) } finally { add(k, performance.now() - t, what?.(a, this)) } }
    undo.push(() => { if (own) o[name] = f; else delete o[name] })
  }
  const proto = (o, name) => { let q = o; while (q && !Object.hasOwn(q, name)) q = Object.getPrototypeOf(q); return q }
  const size = (v, n) => { const b = typeof v === 'number' ? 0 : n ? n * (v.BYTES_PER_ELEMENT ?? 1) : v?.byteLength ?? 0; row.mb += b / 1e6; return `${(b / 1e6).toFixed(2)} MB` }
  time(P.renderer, 'render', 'render')
  time(P.renderer, 'compile', 'compile'); time(P.renderer, 'compileAsync', 'compile')
  for (const n of ['linkProgram']) time(gl, n, 'translate', ([p]) => p?.shaders?.map((s) => /#define SHADER_NAME (.*)/.exec(s.src)?.[1]).find(Boolean) ?? '')
  for (const n of ['bufferData', 'bufferSubData']) time(gl, n, 'buffer', (a) => (n === 'bufferData' ? size(a[1]) : size(a[2], a[4])))
  for (const n of ['texImage2D', 'texSubImage2D', 'texImage3D', 'texSubImage3D', 'compressedTexSubImage2D', 'compressedTexSubImage3D', 'compressedTexImage2D']) time(gl, n, 'texture', (a) => a.filter((q) => typeof q === 'number' && q > 1 && q < 9000).slice(0, 5).join('x'))
  time(gl, 'generateMipmap', 'mips')
  const D = window.GPUDevice?.prototype
  time(D, 'createRenderPipeline', 'pipeline', ([d]) => d.label ?? ''); time(D, 'createShaderModule', 'module', ([d]) => d.label ?? '')
  time(window.GPUQueue?.prototype, 'submit', 'submit')
  const w = P.physics?.phys?.world
  if (w) { const q = proto(w, 'createCollider'); time(q, 'createCollider', 'collider', ([d]) => `shape ${d?.shape?.type} ${d?.shape?.vertices?.length ?? d?.shape?.heights?.length ?? ''}`); time(proto(w, 'step'), 'step', 'step') }
  const where = (s) => s.split('\n').map((q) => q.trim().match(/^at (?:async )?(?:new )?([\w$.<>]+)/)?.[1]).filter((q) => q && !/^(_?Budget\d*\.|tick|book|paced)/.test(q)).slice(0, 3).join('<')
  if (S.sliceWatch) { S.sliceWatch.on = (ms, from, to) => { add('queue', ms, `${where(from)} -> ${where(to)}`) }; undo.push(() => { S.sliceWatch.on = null }) }
  const long = []
  const seen = new PerformanceObserver((l) => { for (const e of l.getEntries()) long.push([e.startTime, e.duration]) })
  try { seen.observe({ entryTypes: ['longtask'] }) } catch {}
  const [x, y, z] = eye, hold = () => { if (P.fly) P.fly.enabled = false; P.camera.position.set(x, z, -y); P.orbit.target.set(at[0], at[2] ?? z, -at[1]); P.orbit.update() }
  const t0 = performance.now()
  let was = t0
  hold()
  while (performance.now() - t0 < seconds * 1000) {
    await new Promise((r) => requestAnimationFrame(r))
    const now = performance.now()
    row.t = (now - t0) / 1000; row.gap = now - was; row.from = was; was = now
    rows.push(row)
    row = { t: 0, ms: {}, n: {}, mb: 0, of: [] }
    hold()
  }
  for (const f of undo.reverse()) f()
  seen.disconnect()
  const gone = S.graded().goneWorstMs
  const sum = {}
  for (const q of rows) for (const k in q.ms) { const s = (sum[k] ??= { ms: 0, n: 0, most: 0 }); s.ms += q.ms[k]; s.n += q.n[k]; s.most = Math.max(s.most, q.ms[k]) }
  const show = rows.filter((q) => q.gap >= min).map((q) => {
    const script = long.filter(([a, d]) => a + d > q.from && a < q.from + q.gap).reduce((s, [, d]) => s + d, 0)
    return `${q.t.toFixed(1)} s: ${Math.round(q.gap)} ms (long tasks ${Math.round(script)}): ${Object.entries(q.ms).filter(([, v]) => v > 1).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${Math.round(v)}${q.n[k] > 1 ? `/${q.n[k]}` : ''}`).join(', ')}, ${q.mb.toFixed(1)} MB of vertices${q.of.length ? `\n        ${q.of.sort((a, b) => b[0] - a[0]).slice(0, 6).map(([v, k]) => `${Math.round(v)} ${k}`).join('\n        ')}` : ''}`
  })
  const gaps = rows.map((q) => q.gap).sort((a, b) => b - a)
  return { frames: rows.length, over: show.length, worst: Math.round(gaps[0]), gone, sum: Object.entries(sum).sort((a, b) => b[1].ms - a[1].ms).map(([k, s]) => `${k} ${Math.round(s.ms)} ms in ${s.n}, most in a frame ${Math.round(s.most)}`), show }
}

const [page, site, ...places] = process.argv.slice(2), seconds = Number(process.env.SECONDS ?? 20), min = Number(process.env.MIN ?? 100)
const TYPES = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm' }
const b = await chromium.launch({ executablePath: process.env.CHROME, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-dev-shm-usage', '--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', '--enable-features=Vulkan'] })
const p = await b.newPage({ viewport: { width: 960, height: 540 } })
p.on('pageerror', (e) => console.log('PAGEERROR', e.message.slice(0, 300)))
await p.addInitScript(() => { for (const o of [window.GPURenderPassEncoder, window.GPURenderBundleEncoder]) for (const n of ['draw', 'drawIndexed']) if (o?.prototype?.[n]) o.prototype[n] = () => {} })
if (process.env.DIST) {
  const at = new URL(page).pathname.replace(/index\.html$/, '')
  await p.route(`**${at}**`, (r) => { const rel = new URL(r.request().url()).pathname.split(at)[1] ?? '', f = join(process.env.DIST, normalize(rel).replace(/^(\.\.[/\\])+/, '')); return rel && existsSync(f) ? r.fulfill({ path: f, contentType: TYPES[extname(f)] }) : r.continue() })
}
await p.goto(`${page}?ui=dev#${site}?fresh&phys=1&gpu=blind`, { timeout: 120000 })
await p.waitForFunction(() => !!window.piedmont?.site, null, { timeout: 900000 })
for (let i = 0, idle = 0; i < 90 && idle < 3; i++) { await p.waitForTimeout(1000); idle = (await p.evaluate(() => { const g = window.piedmont.site.graded(); return g.pendingNear + g.unfinishedHere })) ? 0 : idle + 1 }
const cdp = process.env.PROF ? await p.context().newCDPSession(p) : null
for (const s of places) {
  const [name, where] = s.split(':'), v = where.split(',').map(Number)
  if (cdp) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 500 }); await cdp.send('Profiler.start') }
  const g = await p.evaluate(RECORD, { eye: v.slice(0, 3), at: [v[3], v[4], v[5] ?? v[2]], seconds, min })
  if (cdp) writeFileSync(`${process.env.PROF}-${name}.cpuprofile`, JSON.stringify((await cdp.send('Profiler.stop')).profile))
  console.log(`${name}: ${g.frames} frames, ${g.over} over ${min} ms, worst ${g.worst} ms${g.gone !== undefined ? `, let go worst ${g.gone}` : ''}\n   ${g.sum.join('\n   ')}\n   the long ones:\n     ${g.show.join('\n     ')}`)
}
await b.close()
