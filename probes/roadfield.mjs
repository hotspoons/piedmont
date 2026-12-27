// The nearest road asks only the cells that can matter (scene.ts edgeDistance, stationgrid.ts). Is that the same answer as asking them all?
//
//   node probes/roadfield.mjs <address of the build>/index.html crofton-world dc-core ...
//
// 57,600 points round each site's roads, in little sweeps as a mesh asks them: every way the field is asked, the surface
// streets share at a corner and how a ribbon lies on it. Not one number may differ. CHROME names the browser.
import { chromium } from 'playwright'
const [page, ...sites] = process.argv.slice(2)
let bad = 0
for (const site of sites) {
  const b = await chromium.launch({ executablePath: process.env.CHROME, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
  const p = await b.newPage({ viewport: { width: 320, height: 180 } })
  await p.addInitScript(() => { const G = WebGL2RenderingContext.prototype; for (const k of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced', 'drawRangeElements']) G[k] = () => {} })
  await p.goto(`${page}#${site}?fresh`, { timeout: 120000 })
  await p.waitForFunction(() => window.piedmont?.site?.plants?.(), null, { timeout: 400000 })
  const r = await p.evaluate(() => {
    const S = piedmont.site, c = S.manifest.spine.coords, B = (S.manifest.branches ?? []).filter((q) => q.coords?.length > 1), out = { points: 0, numbers: 0, differ: 0, eg: [], whole_ms: 0, bounded_ms: 0 }
    let seed = 11
    const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647, pts = []
    for (let k = 0; k < 400; k++) {
      const L = k % 3 && B.length ? B[Math.floor(rnd() * B.length)].coords : c
      // two in five at a road's end, which is where streets meet
      const q = L[k % 5 < 2 ? (k % 2 ? 0 : L.length - 1) : Math.floor(rnd() * L.length)], w = k % 5 < 2 ? 24 : 90, x = q[0] + (rnd() - 0.5) * w, z = -q[1] + (rnd() - 0.5) * w
      const who = Math.max(0, S.edgeInfo?.(x, z)?.who ?? 0)
      for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++) pts.push([x + i * 1.3, z + j * 1.1, who])
    }
    let t = performance.now()
    const all = pts.map((q) => S.roadField(...q, true))
    out.whole_ms = Math.round(performance.now() - t)
    t = performance.now()
    const few = pts.map((q) => S.roadField(...q, false))
    out.bounded_ms = Math.round(performance.now() - t)
    pts.forEach((q, i) => { out.points++; all[i].forEach((v, k) => { out.numbers++; if (!Object.is(v, few[i][k])) { out.differ++; if (out.eg.length < 5) out.eg.push([q, k, v, few[i][k]]) } }) })
    return out
  })
  bad += r.differ
  console.log(site, JSON.stringify(r))
  await b.close()
}
process.exit(bad ? 1 : 0)
