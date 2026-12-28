// How long is there a hole after a jump across the map? In a headless Chromium; `JUMP` (below) runs in any browser's console too.
//
//   node probes/jump.mjs <address of the build>/index.html <site> <name:x,y,z,tx,ty> [...]
//
// The page is loaded, left until nothing near the start is open, and then put down at each place in turn (eye x east,
// y north, z up, in site metres, and the point it looks at), as the map's jump does. From that moment, ten times a second:
//   drawn     the road under the eye and 150 m ahead has asphalt of some kind all along
//   finished  ... its own, with kerbs, lines and the ground cut to it
//   carried   every bridge within 200 m whose road is drawn stands
//   bare      seconds in which a bridge or a tunnel stood there without the road in it
//   roads     no road unit is open within 350 m
//   all       nothing at all is
// Nothing is drawn (software GL takes seconds over a frame): what is timed is the building. SHOW=1 prints the units that took longest.
// DIST=<dir> serves another build at the same address; CHROME names the browser; LIMIT=60 gives up after so many seconds.
// PROF=<path> writes what the page's processor time went into, one .cpuprofile for each place.
import { existsSync, writeFileSync } from 'node:fs'
import { extname, join, normalize } from 'node:path'
import { chromium } from 'playwright'

const JUMP = async ({ eye, at, limit }) => {
  const P = window.piedmont, S = P.site, V = S.manifest.vt, wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const [x, y, z] = eye
  // the road one lands on, from the bake's own lines
  const lines = [S.manifest.spine.coords]
  if (V?.cells?.length) {
    for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) {
      const t = await fetch(`/sites/${S.manifest.slug}/web/${V.dir}/${Math.floor(x / V.size_m) + a}_${Math.floor(y / V.size_m) + b}.json`).then((r) => r.json()).catch(() => null)
      for (const r of t?.branches ?? []) lines.push(r.coords)
    }
  } else for (const r of S.manifest.branches ?? []) lines.push(r.coords)
  let best = Infinity, way = []
  const ux = at[0] - x, uy = at[1] - y
  for (const l of lines) {
    let run = [], d0 = Infinity, k0 = 0
    for (let i = 1; i < l.length; i++) { const w = Math.hypot(l[i][0] - l[i - 1][0], l[i][1] - l[i - 1][1]); for (let s = 0; s < w; s += 5) { const f = s / w; run.push([0, 1, 2].map((c) => l[i - 1][c] + (l[i][c] - l[i - 1][c]) * f)) } }
    run.forEach((p, i) => { const d = Math.hypot(p[0] - x, p[1] - y, (p[2] - z) * 2); if (d < d0) { d0 = d; k0 = i } })
    if (d0 >= best) continue
    best = d0
    const q = run[Math.min(run.length - 1, k0 + 3)], p = run[Math.max(0, k0 - 3)]
    if ((q[0] - p[0]) * ux + (q[1] - p[1]) * uy < 0) { run = run.reverse(); k0 = run.length - 1 - k0 }
    way = run.slice(k0, k0 + 31)
  }
  const near = (q, r) => Math.hypot(q.at[0] - x, -q.at[2] - y) < r + q.r
  const hold = () => { if (P.fly) P.fly.enabled = false; P.camera.position.set(x, z, -y); P.orbit.target.set(at[0], at[2] ?? z, -at[1]); P.orbit.update() }
  const t0 = performance.now(), now = () => +((performance.now() - t0) / 1000).toFixed(1), got = { drawn: null, finished: null, roads: null, all: null, bridges: 0, bare: 0, share: [] }
  let last = 0, frames = 0, worst = 0, lastFrame = t0, on = true
  const frame = () => { if (!on) return; frames++; worst = Math.max(worst, performance.now() - lastFrame); lastFrame = performance.now(); hold(); requestAnimationFrame(frame) }
  hold()
  requestAnimationFrame(frame)
  const seen = new Map(), steps = new Map()
  const where = (s) => s.split('\n').map((q) => q.trim().match(/^at (?:async )?(?:new )?([\w$.<>]+)/)?.[1]).filter((q) => q && !/^(Budget|_?Budget\d*\.|tick|book|paced)/.test(q)).slice(0, 4).join('<')
  if (S.sliceWatch) S.sliceWatch.on = (ms, from, to) => { if (ms < 60) return; const k = `${where(from)} -> ${where(to)}`, q = steps.get(k) ?? { n: 0, ms: 0 }; q.n++; q.ms = Math.max(q.ms, Math.round(ms)); steps.set(k, q) }
  while (now() < limit) {
    await wait(100)
    const g = S.graded(), state = way.map((p) => S.roadStands(p[0], -p[1], p[2])), t = now()
    for (const u of g.recent ?? []) if (u.at > t0) seen.set(`${u.key}@${u.at}`, u)
    const list = (S.bridges?.list?.() ?? []).filter((q) => near(q, 100))
    got.bridges = Math.max(got.bridges, list.length)
    const tube = S.tunnelNear?.(x, -y, 150) ?? 0
    if ((list.length || tube) && state.some((s) => s === 0)) got.bare += t - last
    last = t
    if (!got.drawn && state.every((s) => s > 0)) got.drawn = t
    if (!got.finished && state.every((s) => s > 1)) got.finished = t
    if (!got.roads && !(g.roadsNear ?? g.pendingNear)) got.roads = t
    if (got.all === null && g.pendingNear + g.unfinishedHere === 0 && t > 1) { got.all = t; if (got.finished) break }
    for (const [i, s] of [2, 5, 10, 20].entries()) if (t >= s && got.share[i] === undefined) got.share[i] = `${s}s: road ${Math.round((state.filter((q) => q > 0).length / state.length) * 100)}/${Math.round((state.filter((q) => q > 1).length / state.length) * 100)}% open ${g.pendingNear}${state.some((q) => q < 2) ? ` ${state.join('')}` : ''}`
  }
  on = false
  if (S.sliceWatch) S.sliceWatch.on = null
  got.steps = [...steps].sort((a, b) => b[1].ms - a[1].ms).slice(0, 14).map(([k, q]) => `${q.ms} ms, ${q.n} times: ${k}`)
  got.bare = +got.bare.toFixed(1)
  got.fps = Math.round(frames / now()); got.worstFrame = Math.round(worst)
  got.units = [...seen.values()].sort((a, b) => b.ms - a.ms).slice(0, 12).map((u) => `${u.key} ${u.ms}/${u.wall} ms at ${((u.at - t0) / 1000).toFixed(1)} s`)
  got.order = [...seen.values()].sort((a, b) => a.at - b.at).slice(0, 400).map((u) => `${((u.at - t0) / 1000).toFixed(1)} ${u.key} ${u.ms}/${u.wall}`)
  return got
}

const [page, site, ...places] = process.argv.slice(2), limit = Number(process.env.LIMIT ?? 60)
const TYPES = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm' }
const b = await chromium.launch({ executablePath: process.env.CHROME, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-dev-shm-usage'] })
const p = await b.newPage({ viewport: { width: 320, height: 200 } })
p.on('pageerror', (e) => console.log('PAGEERROR', e.message.slice(0, 300)))
if (process.env.DIST) {
  const at = new URL(page).pathname.replace(/index\.html$/, '')
  await p.route(`**${at}**`, (r) => { const rel = new URL(r.request().url()).pathname.split(at)[1] ?? '', f = join(process.env.DIST, normalize(rel).replace(/^(\.\.[/\\])+/, '')); return rel && existsSync(f) ? r.fulfill({ path: f, contentType: TYPES[extname(f)] }) : r.continue() })
}
await p.goto(`${page}?ui=dev#${site}?fresh`, { timeout: 120000 })
await p.waitForFunction(() => !!window.piedmont?.site, null, { timeout: 900000 })
await p.evaluate(() => { window.piedmont.renderer.render = () => {} })
for (let i = 0, idle = 0; i < 90 && idle < 3; i++) { await p.waitForTimeout(1000); idle = (await p.evaluate(() => { const g = window.piedmont.site.graded(); return g.pendingNear + g.unfinishedHere })) ? 0 : idle + 1 }
for (const s of places) {
  const [name, where] = s.split(':'), v = where.split(',').map(Number)
  const cdp = process.env.PROF ? await p.context().newCDPSession(p) : null
  if (cdp) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 1000 }); await cdp.send('Profiler.start') }
  const g = await p.evaluate(JUMP, { eye: v.slice(0, 3), at: [v[3], v[4], v[5] ?? v[2]], limit })
  if (cdp) writeFileSync(`${process.env.PROF}-${name}.cpuprofile`, JSON.stringify((await cdp.send('Profiler.stop')).profile))
  const say = (q) => (q === null ? `over ${limit}` : q.toFixed(1)).padStart(8)
  console.log(`${name.padEnd(12)} drawn ${say(g.drawn)}  finished ${say(g.finished)}  roads ${say(g.roads)}  all ${say(g.all)}  bare ${g.bare} s  bridges ${g.bridges}  ${g.fps} fps, worst frame ${g.worstFrame} ms   ${g.share.filter(Boolean).join('  ')}`)
  if (process.env.SHOW) { console.log('   longest:\n     ' + g.units.join('\n     ')); console.log('   single steps over 60 ms:\n     ' + g.steps.join('\n     ')); if (process.env.SHOW > 1) console.log('   in order:\n     ' + g.order.join('\n     ')) }
}
await b.close()
