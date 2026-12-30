// One headless Chromium on a software card, for whoever wants to see a page of ours run: the flags that work, the files
// served, a limit of memory over the browser and all its processes, a limit of time, and an end that leaves nothing behind.
//   node rust/tools/browser.mjs <dist> <data> '<address>' [out.png]     opens it once, says what it said, and takes a picture
//   node rust/tools/browser.mjs dist/web data '?weather=rain#dc-core' /tmp/a.png
// <data> has the maps in sites/. From a script of your own:
//   import { open } from '<...>/rust/tools/browser.mjs'
//   const b = await open({ dist, data, address: '?mute#dc-core' })
//   await b.ready(); await b.page.keyboard.press('F6'); await b.shot('/tmp/a.png'); await b.end()
// $MB is the most memory (24000), $SECONDS the longest it may take (900), $CORES the cores it may have (as taskset has
// them, 50-61; without it: all), $CHROME another browser. Over a limit everything is ended and this exits with 1.
import { execFileSync } from 'node:child_process'
import { createReadStream, existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'

// Without --use-vulkan the browser itself has no Vulkan, cannot put a WebGPU picture on the page, and takes the device away
// ("Device was destroyed") at the first one, whatever the page draws.
const FLAGS = ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', '--enable-features=Vulkan', '--use-vulkan=swiftshader', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-dev-shm-usage', '--mute-audio']
const KINDS = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml' }

/** this process and all that came of it, with the MB each has; a browser starts a session of its own, so its group is not enough */
function family() {
  const all = new Map()
  for (const d of readdirSync('/proc')) {
    if (!/^\d+$/.test(d)) continue
    try { const f = readFileSync(`/proc/${d}/stat`, 'utf8').split(') ').pop().split(' '); all.set(+d, { of: +f[1], mb: +/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${d}/status`, 'utf8'))?.[1] / 1024 || 0 }) } catch { /* it is gone */ }
  }
  const mine = new Map([[process.pid, all.get(process.pid)?.mb ?? 0]])
  for (let n = 0; n !== mine.size;) { n = mine.size; for (const [p, x] of all) if (mine.has(x.of)) mine.set(p, x.mb) }
  return mine
}

export async function open({ dist = '.', data = '.', address = '', size = [960, 540], scale = 1, mb = +(process.env.MB ?? 24000), seconds = +(process.env.SECONDS ?? 900), flags = [], before, quiet = false, profile }) {
  const t0 = Date.now(), linux = existsSync('/proc/self/stat'), said = []
  const log = (...a) => { said.push(a.join(' ')); if (!quiet) console.log(((Date.now() - t0) / 1000).toFixed(1).padStart(6), ...a) }
  if (process.env.CORES) execFileSync('taskset', ['-apc', process.env.CORES, String(process.pid)], { stdio: 'ignore' })
  const srv = createServer((q, r) => {
    const p = normalize(decodeURIComponent(new URL(q.url, 'http://x').pathname)), own = join(dist, p === '/' ? 'index.html' : p)
    const f = [own, join(data, p)].find((f) => existsSync(f) && statSync(f).isFile())
    if (!f) return r.writeHead(404).end()
    r.writeHead(200, { 'content-type': KINDS[extname(f)] ?? 'application/octet-stream', 'content-length': statSync(f).size, 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp' })
    createReadStream(f).pipe(r)
  })
  await new Promise((y) => srv.listen(0, '127.0.0.1', y))
  let most = 0, browser
  const stop = (why) => {
    log(`ended: ${why}`)
    if (linux) for (const p of family().keys()) if (p !== process.pid) try { process.kill(p, 'SIGKILL') } catch { /* it is gone */ }
    process.exit(1)
  }
  const watch = setInterval(() => {
    if ((Date.now() - t0) / 1000 > seconds) return stop(`it took more than ${seconds} s`)
    if (!linux) return
    const now = Math.round([...family().values()].reduce((a, b) => a + b, 0))
    most = Math.max(most, now)
    if (now > mb) stop(`it had ${now} MB, and may have ${mb}`)
  }, 1000)
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(s, () => stop(s))
  const { chromium } = createRequire(new URL('../../package.json', import.meta.url))('playwright')
  // the whole browser and not headless_shell, which Playwright takes by itself; another version than this Playwright's will do
  const has = chromium.executablePath(), [, root, rest] = /^(.*)[/\\]chromium-\d+[/\\](.*)$/.exec(has) ?? []
  const other = root && existsSync(root) ? readdirSync(root).filter((d) => /^chromium-\d+$/.test(d)).map((d) => join(root, d, rest)) : []
  const chrome = process.env.CHROME ?? [has, ...other.reverse()].find((f) => existsSync(f))
  if (!chrome) throw new Error(`no Chromium at ${has}: npx playwright install chromium`)
  // (`profile`: a folder where it keeps what a browser at home keeps. Without one its cache is in memory, and some 50 MB)
  const how = { executablePath: chrome, args: [...FLAGS, ...flags] }, view = { viewport: { width: size[0], height: size[1] }, deviceScaleFactor: scale }
  browser = profile ? await chromium.launchPersistentContext(profile, { ...how, ...view }) : await chromium.launch(how)
  const page = profile ? browser.pages()[0] ?? await browser.newPage() : await browser.newPage(view)
  page.setDefaultTimeout(seconds * 1000)
  const errors = []
  page.on('pageerror', (e) => { errors.push(e.message); log('ERROR', e.message.slice(0, 1200)) })
  page.on('crash', () => { errors.push('the page crashed'); log('ERROR the page crashed') })
  page.on('response', (r) => { if (r.status() >= 400) log('http', r.status(), new URL(r.url()).pathname) })
  page.on('console', (m) => { const t = m.text(); if (t.startsWith('Failed to load resource')) return; if (m.type() === 'error') errors.push(t); if (['error', 'warning'].includes(m.type())) log(m.type(), t.slice(0, 1200)) })
  if (before) await page.addInitScript(before)
  // (an address that is whole is somebody else's to serve)
  const url = /^https?:/.test(address) ? address : `http://127.0.0.1:${srv.address().port}/${address}`
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  return {
    page, url, log, said, errors,
    /** the Rust page has its first picture; or says why not */
    ready: async () => {
      const r = await page.waitForFunction(() => { const s = document.getElementById('say'); if (s && !s.hidden && /stopped|could not start|needs WebGPU/.test(s.textContent)) return s.textContent; return globalThis.piedmont?.state?.()?.began?.seen !== undefined && 'on' }, null, { polling: 500 }).then((h) => h.jsonValue())
      if (r !== 'on') throw new Error(r)
      log('the first picture')
    },
    shot: (path) => page.screenshot({ path }),
    end: async () => { clearInterval(watch); await browser.close(); srv.close(); srv.closeAllConnections(); log(`done; at most ${most} MB`); return errors },
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [dist, data, address, out] = process.argv.slice(2)
  if (!data) { console.error("node rust/tools/browser.mjs <dist> <data> '<address>' [out.png]"); process.exit(2) }
  const b = await open({ dist, data, address })
  try { await b.ready(); await b.page.waitForTimeout(3000); if (out) await b.shot(out) } catch (e) { b.errors.push(e.message); b.log('ERROR', e.message.slice(0, 1200)) }
  process.exit((await b.end()).length ? 1 : 0)
}
