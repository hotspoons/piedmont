// Spark's own player in a headless browser, with the font the engine has, at given times: what the Rust pictures are held to.
//   node page.mjs <manifest> <out dir> <scale> t...
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { readFileSync, mkdirSync } from 'node:fs'
const { chromium } = createRequire(process.env.NODE_FROM ?? new URL('../../../../package.json', import.meta.url))('playwright')
const [file, out, scale, ...times] = process.argv.slice(2)
mkdirSync(out, { recursive: true })
const m = JSON.parse(readFileSync(file, 'utf8'))
// only what the proof draws: the text, in our font, on the stage's colour
m.layers = m.layers.filter((l) => l.text != null)
m.assets = {}
for (const l of m.layers) { l.style = { ...l.style }; if (l.style.font) l.style.font = l.style.font.replace(/system-ui.*|ui-monospace.*/, 'Plex'); else l.style.fontFamily = 'Plex' }
const F = new URL('../../view/fonts/IBMPlexSans-', import.meta.url).pathname, files = { '/spark.js': [process.env.SPARK + '/dist/spark.min.js', 'text/javascript'], '/r.ttf': [F + 'Regular.ttf', 'font/ttf'], '/b.ttf': [F + 'SemiBold.ttf', 'font/ttf'] }
const html = `<!doctype html><meta charset=utf-8><style>@font-face{font-family:Plex;src:url(/r.ttf);font-weight:100 500}@font-face{font-family:Plex;src:url(/b.ttf);font-weight:600 900}body{margin:0}.spark-player{border-radius:0!important}</style><div id=h style="width:${m.size[0]}px;height:${m.size[1]}px"></div><script>SPARK_MANUAL=true</script><script src=/spark.js></script>`
const srv = createServer((q, r) => { const f = files[q.url]; r.writeHead(200, { 'content-type': f ? f[1] : 'text/html' }).end(f ? readFileSync(f[0]) : html) })
await new Promise((y) => srv.listen(0, '127.0.0.1', y))
const b = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {})
const p = await b.newPage({ viewport: { width: m.size[0], height: m.size[1] }, deviceScaleFactor: +scale })
await p.goto(`http://127.0.0.1:${srv.address().port}/`)
await p.evaluate(async (m) => { await Promise.all([document.fonts.load('400 20px Plex'), document.fonts.load('800 20px Plex')]); window.P = new Spark.Player(m, document.getElementById('h'), { ui: false }) }, m)
for (const t of times) {
  await p.evaluate((t) => { P.seek(+t); P.render(0) }, t)
  await p.waitForTimeout(120)
  await p.screenshot({ path: `${out}/${t}.png` })
}
await b.close(); srv.close()
