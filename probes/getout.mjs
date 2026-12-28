// Getting out of a car and a boat beside a stream, in the running game: where the feet are, against the ground as it is
// drawn and the water.
//
//   node probes/getout.mjs <address of the build>/index.html <site> <places.json> <out dir>
//
// `places.json`: [{ "name", "car": [x, y, yaw_deg], "boat": [x, y, yaw_deg] }], in site metres (x east, y north).
// CHROME names the browser; PICTURES=0 takes none; BOAT names the boat (kayak).
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'
const [page, site, file, out] = process.argv.slice(2), places = JSON.parse(readFileSync(file, 'utf8')), BOAT = process.env.BOAT ?? 'kayak'
// low but for the pictures: without a graphics card most of the time goes into pixels (under 900 px wide it is the light build)
const SMALL = { width: 960, height: 120 }, LARGE = { width: 960, height: 540 }
mkdirSync(out, { recursive: true })
const b = await chromium.launch({ executablePath: process.env.CHROME, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-dev-shm-usage'] })
const p = await b.newPage({ viewport: SMALL })
p.on('pageerror', (e) => console.log('PAGEERROR', e.message.slice(0, 300)))
await p.goto(`${page}?ui=dev#${site}?fresh&phys=1`, { timeout: 120000 })
await p.waitForFunction(() => !!window.piedmont?.site, null, { timeout: 900000 })
await p.evaluate(() => {
  const P = window.piedmont, r = (v) => (v === null || v === undefined ? null : +v.toFixed(2))
  P.time.setLocal('2026-06-18', '10:30', 'America/New_York')
  // drawing is the slow part without a graphics card, and the world arrives without it
  const draw = P.renderer.render
  window.drawing = (on) => { P.renderer.render = on ? draw : () => {} }
  window.drawing(false)
  window.at = (x, z) => {
    const S = P.site, w = S.waterAt(x, z), k = P.physics?.stats()
    return { drawn: r(S.drawnAt(x, z)), walked: r(S.groundAt(x, z)), water: w ? r(w.y) : null, depth: w ? r(w.depth) : null, rocks: k?.rocks }
  }
})
/** until the ground along the streams is in: without a graphics card that takes minutes, frame by frame */
const settle = async (most, at) => {
  const t0 = Date.now()
  let idle = 0
  while (Date.now() - t0 < most && idle < 4) {
    await p.waitForTimeout(1000)
    idle = await p.evaluate((at) => { const s = window.__streams, S = window.piedmont.site; if (at) window.hold?.(); return s.ground.settled && !!s.beds.near(at[0], -at[1]) && Math.abs(S.drawnAt(at[0], -at[1]) - S.heightAt(...at)) < 0.05 }, at) ? idle + 1 : 0
  }
  if (idle < 4) console.log('  (the ground was not in after', most / 1000, 's)')
}
const picture = async (name) => {
  if (process.env.PICTURES === '0') return
  await p.setViewportSize(LARGE)
  await p.evaluate(async () => { window.drawing(true); for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r)) })
  await p.screenshot({ path: join(out, name), timeout: 600000 }).catch(() => console.log('no picture', name))
  await p.evaluate(() => window.drawing(false))
  await p.setViewportSize(SMALL)
}
const f = (v) => (v === null || v === undefined ? '-' : v.toFixed(2))
let bad = 0
for (const q of places) for (const [kind, id, where] of [['car', 'drive', q.car], ['boat', BOAT, q.boat]]) {
  if (!where) continue
  const [x, y, yaw_deg] = where
  await p.evaluate(({ x, y }) => { const P = window.piedmont; P.modes.set(null); if (P.fly) P.fly.enabled = false; window.hold = () => { if (P.modes.current()) return; const g = P.site.heightAt(x, y) ?? 0; P.camera.position.set(x, g + 6, -y); P.orbit.target.set(x + 5, g, -y); P.orbit.update() } }, { x, y })
  await settle(240000, q.boat)
  const on = await p.evaluate(({ id, x, y, yaw_deg }) => window.piedmont.modes.set(id, { x, y, yaw_deg }), { id, x, y, yaw_deg })
  if (!on && kind === 'boat') { console.log(`${site} ${q.name} boat: too little water here to float one`); continue }
  await p.waitForTimeout(5000)
  await settle(120000, q.boat)
  const seat = await p.evaluate((kind) => { const P = window.piedmont, a = kind === 'car' ? P.car.mesh.position : P.me.state.at; return { x: a.x, y: a.y, z: a.z, speed: kind === 'car' ? P.car.speed : P.me.state.speed, ...window.at(a.x, a.z) } }, kind)
  await picture(`${site}-${q.name}-${kind}-in.png`)
  const off = await p.evaluate(() => window.piedmont.modes.exit())
  if (!off) console.log('  (it said:', await p.evaluate(() => [...document.querySelectorAll('[class*=toast]')].map((e) => e.textContent).join(' | ').slice(0, 200)), ')')
  for (const wait of [0, 4000]) {
    await p.waitForTimeout(wait)
    const n = await p.evaluate(() => { const P = window.piedmont, a = P.me.state.at; return { mode: P.modes.current(), x: a.x, y: a.y, z: a.z, wet: P.me.state.wet, ...window.at(a.x, a.z) } })
    const over = n.y - (n.drawn ?? n.walked), swims = n.water !== null && n.water > n.walked + 0.2
    // out of sight: the drawn ground stands over the feet; deeper in the water than a swimmer is
    const wrong = !on || !off || /drive|kayak/.test(n.mode) || over < -0.25 || (swims ? n.water - n.y > 1.45 : false)
    if (wrong) bad++
    console.log(`${site} ${q.name} ${kind} ${wait ? 'later' : 'out'}: ${on ? '' : 'NOT IN '}${off ? '' : 'NOT OUT '}${n.mode} at ${n.x.toFixed(1)},${(-n.z).toFixed(1)} (${Math.hypot(n.x - seat.x, n.z - seat.z).toFixed(1)} m from the seat at ${f(seat.y)}) feet ${f(n.y)} drawn ${f(n.drawn)} walked ${f(n.walked)} water ${f(n.water)} | feet over drawn ${f(over)}${n.water === null ? '' : `, under the water ${f(Math.max(0, n.water - n.y))}`} rocks ${n.rocks} ${wrong ? 'WRONG' : 'ok'}`)
  }
  await picture(`${site}-${q.name}-${kind}-out.png`)
}
console.log(site, bad ? `${bad} WRONG` : 'all well', JSON.stringify(await p.evaluate(() => ({ stats: window.__streams.ground.stats, phys: window.piedmont.physics?.stats() }))))
await b.close()
process.exit(bad ? 1 : 0)
