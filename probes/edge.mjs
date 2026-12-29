// Does the world have an edge? In a headless Chromium: a jet taken 30 km past each side of the map, up, down low and back,
// then a car set down out there. Whoever is put back anywhere is an edge, unless the level has `bounds`.
//
//   node probes/edge.mjs <address of the build>/index.html <site>        CHROME names the browser
import { chromium } from 'playwright'
const [page, site] = process.argv.slice(2)
const b = await chromium.launch({ executablePath: process.env.CHROME, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-dev-shm-usage'] })
const p = await b.newPage({ viewport: { width: 320, height: 200 } })
const errors = []
p.on('pageerror', (e) => errors.push(e.message.slice(0, 200)))
await p.addInitScript(() => { for (const k of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced', 'drawRangeElements']) WebGL2RenderingContext.prototype[k] = () => {} })
await p.goto(`${page}?ui=dev&phys=1#${site}`, { timeout: 120000 })
await p.waitForFunction(() => window.piedmont?.site?.graded, null, { timeout: 400000 })
console.log('loaded')
const got = await p.evaluate(async () => {
  const P = window.piedmont, [x0, y0, x1, y1] = P.site.manifest.bbox, frame = () => new Promise((r) => requestAnimationFrame(r)), out = []
  const mx = (x0 + x1) / 2, mz = -(y0 + y1) / 2
  P.mode('jet')
  for (let i = 0; !P.physics && i < 600; i++) await frame()
  if (!P.physics) throw new Error('no physics: nothing would be put back')
  for (let i = 0; i < 20; i++) await frame()
  for (const [name, x, z] of [['east', x1 + 30000, mz], ['west', x0 - 30000, mz], ['north', mx, -y1 - 30000], ['south', mx, -y0 + 30000]]) {
    const leg = { side: name, back: 0, ground: null, lowest: Infinity }
    // out and up, down to 80 m over what ground there is, and home: 40 steps of a few frames each
    for (let i = 0; i <= 40; i++) {
      const k = i <= 30 ? i / 30 : 1 - (i - 30) / 10, at = { x: mx + (x - mx) * k, z: mz + (z - mz) * k }, g = P.site.groundAt(at.x, at.z)
      const y = (g ?? 0) + (i < 15 ? 500 + i * 300 : i <= 32 ? 80 : 500), s = P.me.state
      Object.assign(s.at, { ...at, y }); s.grounded = false
      Object.assign(s.vel, { x: Math.sin(s.yaw) * 200, y: 0, z: -Math.cos(s.yaw) * 200 })
      for (let f = 0; f < 4; f++) await frame()
      if (P.me.id !== 'jet' || Math.hypot(P.me.state.at.x - at.x, P.me.state.at.z - at.z) > 400) leg.back++
      if (i === 30) leg.ground = g
      leg.lowest = Math.min(leg.lowest, P.me.state.at.y - (g ?? 0))
    }
    out.push(leg)
  }
  const fly = P.fly
  P.mode(null)
  if (fly) { P.camera.position.set(x1 + 30000, 3000, mz); P.orbit.target.set(x1 + 30040, 2990, mz); for (let i = 0; i < 20; i++) await frame(); out.push({ side: 'free camera, east', back: P.camera.position.x < x1 + 29000 ? 1 : 0 }) }
  P.setDrive(true)
  for (let i = 0; i < 20; i++) await frame()
  P.car.place(x1 + 5000, mz, 0)
  for (let i = 0; i < 60; i++) await frame()
  out.push({ side: 'car, 5 km east', back: P.car.pos.x < x1 + 4000 ? 1 : 0, ground: P.site.groundAt(x1 + 5000, mz), lowest: P.car.mesh.position.y })
  return out
})
await b.close()
console.table(got)
if (errors.length) console.log('page errors', [...new Set(errors)])
process.exit(got.some((l) => l.back) || errors.length ? 1 : 0)
