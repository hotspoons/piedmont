// node diff.mjs <mine> <theirs> t... : how far apart two sets of pictures are (0 to 255), and a sheet of both and what differs
import { createRequire } from 'node:module'
import { readFileSync, writeFileSync } from 'node:fs'
const { chromium } = createRequire(process.env.NODE_FROM ?? new URL('../../../../package.json', import.meta.url))('playwright')
const [a, b, ...ts] = process.argv.slice(2)
const br = await chromium.launch(), p = await br.newPage()
const uri = (f) => 'data:image/png;base64,' + readFileSync(f).toString('base64')
const r = await p.evaluate(async (all) => {
  const load = async (u) => { const i = new Image(); i.src = u; await i.decode(); const c = new OffscreenCanvas(i.width, i.height).getContext('2d'); c.drawImage(i, 0, 0); return c.getImageData(0, 0, i.width, i.height) }
  const sheet = document.createElement('canvas'), out = []; let g
  for (const [n, [t, x, y]] of all.entries()) {
    const [A, B] = [await load(x), await load(y)], w = A.width, h = A.height, D = new ImageData(w, h)
    if (B.width !== w || B.height !== h) { out.push(`${t}: sizes ${w}x${h} ${B.width}x${B.height}`); continue }
    let sum = 0, over = 0, most = 0
    const box = (I) => { let q = [1e9, 1e9, 0, 0]; for (let i = 0; i < w * h; i++) if (I.data[i * 4] + I.data[i * 4 + 1] + I.data[i * 4 + 2] > 300) { const X = i % w, Y = (i / w) | 0; q = [Math.min(q[0], X), Math.min(q[1], Y), Math.max(q[2], X), Math.max(q[3], Y)] } return q.join(',') }
    for (let i = 0; i < w * h; i++) { const d = Math.max(...[0, 1, 2].map((c) => Math.abs(A.data[i * 4 + c] - B.data[i * 4 + c]))); sum += d; if (d > 32) over++; most = Math.max(most, d); D.data.set([d, d, d, 255], i * 4) }
    out.push(`${t}: ${w}x${h} mean ${(sum / w / h).toFixed(3)}, over 32: ${(100 * over / w / h).toFixed(3)} %, most ${most}; bright from-to: mine ${box(A)} theirs ${box(B)}`)
    const s = 640 / w, H = Math.round(h * s)
    if (!g) { sheet.width = 1920; sheet.height = H * all.length; g = sheet.getContext('2d') }
    for (const [j, I] of [A, B, D].entries()) { const c = new OffscreenCanvas(w, h); c.getContext('2d').putImageData(I, 0, 0); g.drawImage(c, 640 * j, H * n, 640, H) }
  }
  return [out, sheet.toDataURL('image/png')]
}, ts.map((t) => [t, uri(`${a}/${t}.png`), uri(`${b}/${t}.png`)]))
console.log(r[0].join('\n')); writeFileSync(`${a}/sheet.png`, Buffer.from(r[1].split(',')[1], 'base64')); await br.close()
