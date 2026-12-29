// Is a lamp, a pole and a sign solid where it is drawn? Drives a car into each.
//
//   node probes/streetsolid.mjs <site> <x,z> [--url http://127.0.0.1:8060/]
//
// The nearest of each kind to the point, streamed in the ordinary way. For each: does a thin box at
// the drawn post overlap a collider, does the same box 1.5 m to either side NOT, and what is left of
// a car's 14 m/s after it is aimed at the post from 9 m off. A soft thing (a sign, a lantern, a letter
// box) is meant to break off and let the car through, so for those `broke` is the proof.
import { chromium } from 'playwright'

const args = process.argv.slice(2)
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d }
const [site, at] = args
const URL0 = opt('--url', 'http://127.0.0.1:8060/')
const [X, Z] = at.split(',').map(Number)
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] })
const page = await browser.newPage({ viewport: { width: 320, height: 200 } })
page.on('pageerror', (e) => console.log('pageerror', e.message.slice(0, 300)))
await page.goto(`${URL0}index.html#${site}?lite=1`, { waitUntil: 'load', timeout: 120000 })
await page.waitForFunction(() => !!window.piedmont?.site && !!window.piedmont.physics, null, { timeout: 600000 })
await page.evaluate(() => { const r = window.piedmont.renderer; r.render = () => {}; r.compileAsync = async () => {}; r.compile = () => new Set() })
await page.evaluate(([x, z]) => { window.piedmont.chrome.teleport(x, -z) }, [X, Z])
await page.waitForFunction(([x, z]) => { const S = window.piedmont.site, eye = window.piedmont.camera.position.clone().set(x, (S.groundAt(x, z) ?? 0) + 3, z); S.updateNear(eye, performance.now() / 1000); return S.graded().pendingNear === 0 }, [X, Z], { timeout: 300000, polling: 500 })
await page.waitForTimeout(3000)
const rows = await page.evaluate(([X, Z]) => {
  const p = window.piedmont, P = p.physics, S = p.site
  const KINDS = ['furniture:lamp', 'furniture:lamp:lot', 'furniture:car', 'furniture:utility', 'furniture:sign', 'furniture:signal', 'furniture:letterbox', 'furniture:kit:hydrant', 'furniture:kit:bin', 'power:tower']
  const best = {}
  let root = S.layers.road
  while (root.parent) root = root.parent
  const m = p.camera.matrixWorld.clone()
  root.traverse((o) => {
    if (!o.isInstancedMesh || /:(face|lens|lenses|paint)$/.test(o.name)) return
    const kind = KINDS.filter((k) => o.name === k || o.name.startsWith(`${k}:`)).sort((a, b) => b.length - a.length)[0]
    if (!kind) return
    for (let i = 0; i < o.count; i++) {
      o.getMatrixAt(i, m); m.premultiply(o.matrixWorld)
      const e = m.elements, d = Math.hypot(e[12] - X, e[14] - Z)
      if (d < (best[kind]?.d ?? 250)) best[kind] = { d, name: o.name, x: e[12], y: e[13], z: e[14] }
    }
  })
  const out = []
  for (const [kind, b] of Object.entries(best)) {
    const car = p.drive.car
    for (let k = 0; k < 120; k++) P.update({ x: b.x, y: b.y, z: b.z }, 1 / 120)
    const over = (dx, dz) => P.overlaps({ x: b.x + dx, y: b.y + 0.7, z: b.z + dz }, { x: 0.05, y: 0.3, z: 0.05 }, 0).filter((q) => q.kind.startsWith(kind.split(':').slice(0, 2).join(':'))).length
    // come at it from the side with the most open, level ground
    let from = null
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2, x = b.x - Math.cos(a) * 9, z = b.z - Math.sin(a) * 9
      const g = S.physGroundAt(x, z)
      let blocked = 0
      for (let s = 1.5; s < 9; s += 1) blocked += P.overlaps({ x: b.x - Math.cos(a) * s * 1.2, y: b.y + 1, z: b.z - Math.sin(a) * s * 1.2 }, { x: 0.6, y: 0.4, z: 0.9 }, a).length
      const cost = blocked * 10 + Math.abs((g ?? 99) - b.y)
      if (!from || cost < from.cost) from = { a, x, z, cost }
    }
    const box = P.overlaps({ x: b.x, y: b.y + 0.7, z: b.z }, { x: 0.05, y: 0.3, z: 0.05 }, 0)[0] ?? null
    const solidHere = over(0, 0), solidBeside = over(1.5, 0) + over(-1.5, 0) + over(0, 1.5) + over(0, -1.5)
    car.place(from.x, from.z, from.a)
    for (let k = 0; k < 60; k++) { car.tick(1 / 120, { throttle: 0, brake: 1, steer: 0, handbrake: true }); P.update(car.pos, 1 / 120) }
    const body = car.vehicle.body
    body.setLinvel({ x: Math.cos(from.a) * 14, y: 0, z: Math.sin(from.a) * 14 }, true)
    let near = 99, slow = 99
    const broken0 = P.stats().broken, impacts0 = P.stats().impacts
    for (let k = 0; k < 150; k++) {
      car.tick(1 / 120, { throttle: 0.4, brake: 0, steer: 0, handbrake: false }); P.update(car.pos, 1 / 120)
      const v = body.linvel()
      near = Math.min(near, Math.hypot(car.pos.x - b.x, car.pos.z - b.z)); slow = Math.min(slow, Math.hypot(v.x, v.z))
    }
    const past = (car.pos.x - b.x) * Math.cos(from.a) + (car.pos.z - b.z) * Math.sin(from.a)
    out.push({ thing: b.name, at: [+b.x.toFixed(1), +b.z.toFixed(1)], edge: +S.edgeInfo(b.x, b.z, -1, true).d.toFixed(2), solidHere, solidBeside, slowest: +slow.toFixed(1), nearest: +near.toFixed(2), past: +past.toFixed(1), openApproach: from.cost < 10, broke: P.stats().broken - broken0, impacts: P.stats().impacts - impacts0, soft: box?.soft ?? null, offM: box && +Math.hypot(box.x - b.x, box.z - b.z).toFixed(2) })
  }
  return out
}, [X, Z])
console.table(rows)
await browser.close()
