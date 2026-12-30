// The page as it goes online, tried in a browser before it does: a server here answers as Cloudflare would, what is a file of
// site.py's folder by itself, and all else by the Worker's own script, and counts the two.
//   node rust/tools/online-check.mjs <folder> <pictures>            a first start: it must end with a picture, no error, and no
//                                                                   request that counts
//   FULL=1 …    also the box of numbers, a second visit, a phone's size, and a browser without WebGPU
//   FAIL=5 …    every 5th request but that for the page itself fails, by turns with no answer, "busy" and half a file: in the end
//               every file of the map that was asked for must have come whole, but for those the game itself let go
//   MAP=<map>, and what browser.mjs takes (CORES, MB, SECONDS)
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { open } from './browser.mjs'
import { HEADERS, checkFolder } from '../../services/worldeditor/deploy-rust.mjs'
import worker from '../../services/worldeditor/deploy/worker-rust.mjs'

const [folder, out] = process.argv.slice(2)
if (!out) { console.error('node rust/tools/online-check.mjs <folder> <pictures>'); process.exit(2) }
mkdirSync(out, { recursive: true })
const KINDS = { html: 'text/html', js: 'text/javascript', wasm: 'application/wasm', json: 'application/json', ico: 'image/x-icon' }
const { assets } = await checkFolder(folder), at = new Map(assets.map((a) => [a.path, a])), asks = new Set(), came = new Set()
let fail = +(process.env.FAIL ?? 0)
const common = Object.fromEntries(HEADERS.split('\n/sites')[0].split('\n').slice(1).filter(Boolean).map((l) => l.trim().split(': ')))
let count, files = 0
const fresh = () => { count = { static: 0, script: [], maps: 0, twice: 0, bytes: 0, failed: 0 } }
fresh()
const srv = createServer(async (q, r) => {
  const p = new URL(q.url, 'http://x').pathname, a = at.get(p === '/' ? '/index.html' : p)
  if (!a) {
    const w = await worker.fetch(new Request(`http://x${q.url}`), {}, {})
    count.script.push(`${w.status} ${p}`)
    return r.writeHead(w.status, Object.fromEntries(w.headers)).end(Buffer.from(await w.arrayBuffer()))
  }
  const b = a.body ?? readFileSync(a.file), n = p === '/' ? 0 : ++files
  count.static++
  if (a.map) { count.maps++; asks.add(p); if (came.has(p)) count.twice++ }
  if (fail && n && n % fail === 0) {
    const how = (count.failed++) % 3
    if (how === 0) return q.socket.destroy()
    if (how === 1) return r.writeHead(503).end('busy')
    r.writeHead(200, { ...common, 'content-length': b.length })
    return r.write(b.subarray(0, b.length >> 1), () => setTimeout(() => q.socket.destroy(), 50))
  }
  count.bytes += b.length
  if (a.map) r.on('finish', () => came.add(p))
  r.writeHead(200, { ...common, 'content-type': KINDS[p === '/' ? 'html' : p.split('.').pop()] ?? 'application/octet-stream', 'content-length': b.length, 'cache-control': a.map ? 'public, max-age=31536000, immutable' : 'public, max-age=0, must-revalidate' }).end(b)
})
await new Promise((y) => srv.listen(0, '127.0.0.1', y))
const url = `http://127.0.0.1:${srv.address().port}/`, hash = process.env.MAP ? `#${process.env.MAP}` : '', wrong = []
const must = (is, what) => { console.log(is ? '  ok  ' : '  NO  ', what); if (!is) wrong.push(what) }
const boxed = (page) => page.evaluate(() => { const c = document.getElementById('cost'); return !c.hidden && c.textContent })
/** until nothing is on its way; `making`: ms of work a picture, for a software card draws too few of them */
const settled = async (page, most = 900) => { let still = 0; for (const from = Date.now(); still < 3 && Date.now() - from < most * 1000;) { await page.waitForTimeout(3000); still = (await page.evaluate(() => piedmont.state().waiting)) ? 0 : still + 1 } return still >= 3 }

const whole = !!(process.env.FULL || fail), profile = mkdtempSync(join(tmpdir(), 'piedmont-browser-'))
process.on('exit', () => rmSync(profile, { recursive: true, force: true }))
const b = await open({ profile, address: `${url}?mute${whole ? '&making=2000' : ''}${hash}`, size: [960, 540], seconds: +(process.env.SECONDS ?? (whole ? 2400 : 600)) })
await b.ready()
await b.page.waitForTimeout(3000)
must(!(await boxed(b.page)), 'the box of numbers is not there')
await b.shot(join(out, 'first.png'))
if (whole) {
  must(await settled(b.page), 'all round the first place came')
  must(!(await b.page.evaluate(() => piedmont.state().broken.length)), 'no piece is broken')
  await b.shot(join(out, 'settled.png'))
}
console.log('first visit', JSON.stringify({ ...count, script: count.script.length }))
if (fail) {
  must(count.failed > 3, `${count.failed} of ${files} requests failed on their way`)
  // (while the finer ground is late the game asks for coarser, and lets that go when the finer comes)
  const told = await b.page.evaluate(() => { const s = piedmont.state(); return { left: s.left, lost: s.lost } }), missing = [...asks].filter((p) => !came.has(p)), lost = missing.filter((p) => !told.left.includes(p))
  must(!lost.length && !told.lost.length, `each of the ${asks.size} files of the map that were asked for came whole, but for ${missing.length} the game itself let go ${[...new Set([...lost, ...told.lost])].slice(0, 5).join(', ')}`)
  fail = 0
}
must(!count.script.length, `no request is the script's ${count.script.slice(0, 8).join(', ')}`)
must((await (await fetch(`${url}favicon.ico`)).arrayBuffer()).byteLength > 100, 'there is an icon')
if (process.env.FULL) {
  await b.page.keyboard.press('Backquote')
  // (a software card may take a minute for the picture that writes it)
  must(await b.page.waitForFunction(() => { const c = document.getElementById('cost'); return !c.hidden && /frames per second/.test(c.textContent) }, null, { polling: 500, timeout: 180_000 }).then(() => true, () => false), 'the key above Tab shows it')
  await b.page.keyboard.press('Backquote'); await b.page.waitForTimeout(3000)
  must(!(await boxed(b.page)), 'and takes it away')
  fresh()
  await b.page.goto('about:blank'); await b.page.goto(`${url}?mute&numbers${hash}`, { waitUntil: 'domcontentloaded' }); await b.ready(); await b.page.waitForTimeout(8000)
  console.log('second visit', JSON.stringify({ ...count, script: count.script.length }))
  must(!count.twice, `a second visit asks for no file of the map again (${count.twice} of ${count.maps})`)
  must(await b.page.waitForFunction(() => document.getElementById('cost').textContent, null, { polling: 500, timeout: 180_000 }).then(() => true, () => false), '?numbers has it from the start')
  await b.page.goto('about:blank'); await b.page.setViewportSize({ width: 844, height: 390 }); await b.page.goto(`${url}?mute${hash}`, { waitUntil: 'domcontentloaded' }); await b.ready(); await b.page.waitForTimeout(5000); await b.shot(join(out, 'phone.png'))
  await b.page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'gpu', { value: undefined }))
  await b.page.goto('about:blank'); await b.page.goto(url, { waitUntil: 'domcontentloaded' }); await b.page.waitForTimeout(2000); await b.shot(join(out, 'no-webgpu.png'))
  must(/needs WebGPU/.test(await b.page.evaluate(() => document.getElementById('say').textContent)), 'a browser without WebGPU is told so')
}
const errors = await b.end()
must(!errors.length, `no errors ${errors.slice(0, 3).join(' | ').slice(0, 400)}`)
srv.close(); srv.closeAllConnections()
console.log(wrong.length ? `NOT GOOD: ${wrong.length}` : 'good')
process.exit(wrong.length ? 1 : 0)
