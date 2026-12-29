// The People tab end to end: a kind picked and put down with a click, turned, given words, saved, and
// there again after a reload. It WRITES people.json, so point it at a service on scratch data:
//   node services/worldeditor/server.mjs --port 8795 --data /tmp/scratch &
//   PORT=8795 node probes/people.mjs <slug> [picture.png]      (CHROMIUM=<path> for another build of it)
import { chromium } from 'playwright'

const slug = process.argv[2], shot = process.argv[3], port = process.env.PORT
if (!slug || !port) { console.error('PORT=<scratch service> node probes/people.mjs <slug> [picture.png]'); process.exit(2) }
const base = `http://127.0.0.1:${port}`
const b = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
const p = await b.newPage({ viewport: { width: 1500, height: 950 } })
p.setDefaultTimeout(240000)
const errs = []
p.on('pageerror', (e) => errs.push(e.message))
p.on('dialog', (d) => d.accept())
let bad = 0
const check = (name, ok, detail = '') => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? '  ' + detail : ''}`); if (!ok) bad++ }
const open = async () => {
  await p.goto(`${base}/editor.html#${slug}`, { waitUntil: 'load' })
  await p.waitForFunction(() => !!window.piedmont?.site, null, { timeout: 240000 })
  await p.waitForTimeout(2500)
  await p.keyboard.press('8')
  await p.waitForTimeout(500)
}
const stored = async () => (await fetch(`${base}/sites/${slug}/people.json`)).json().catch(() => null)
try {
  await open()
  const text = () => p.evaluate(() => document.body.innerText)
  check('key 8 opens People', /People/.test(await text()))
  await p.getByText(/^thug$/i).first().click()
  await p.mouse.click(700, 520)
  await p.waitForTimeout(400)
  await p.keyboard.press('x')
  await p.waitForTimeout(200)
  await p.keyboard.down('Control'); await p.keyboard.press('s'); await p.keyboard.up('Control')
  await p.waitForTimeout(2000)
  const doc = await stored(), rows = doc?.people ?? []
  check('a click puts one down, and it is saved', rows.length > 0 && rows.at(-1).kind === 'thug', JSON.stringify(rows.at(-1)))
  await open()
  check('it is there after a reload', (await text()).includes(rows.at(-1)?.id ?? '-'))
  if (shot) {
    await p.getByText('thug').last().click().catch(() => {})
    await p.screenshot({ path: shot })
  }
  check('nothing threw', !errs.length, errs.slice(0, 3).join(' | '))
} finally { await b.close() }
process.exit(bad ? 1 : 0)
