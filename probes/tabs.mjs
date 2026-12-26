// Does choosing a tuning tab show that tab, and only that one?
//
// `hidden` on a panel is not enough: a class that sets `display` beats it, and until 2026-12-26 every
// tab that had been opened stayed on the screen under the new one, with the strip saying otherwise.
// So this measures what is drawn, not what is marked.
//
//   PORT=8791 PAGE=/index.html node probes/tabs.mjs [world]
import { chromium } from 'playwright'

const PORT = process.env.PORT ?? '5185'
const PAGE = process.env.PAGE ?? '/index.html'
const slug = process.argv[2] ?? 'chesterfield-rd'
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
const page = await browser.newPage({ viewport: { width: 1200, height: 800 } })
await page.goto(`http://localhost:${PORT}${PAGE}#${slug}?lite=1&fresh=1`, { waitUntil: 'domcontentloaded', timeout: 180000 })
await page.waitForFunction(() => !!window.piedmont?.site, null, { timeout: 300000 })
await page.keyboard.press('F6')
await page.waitForSelector('.tune-body .tab', { timeout: 60000 })

let bad = 0
const names = await page.$$eval('.tune-body .tab > span:first-child', (all) => all.map((n) => n.textContent.trim()))
if (names.length < 5) { console.log(`BAD  only ${names.length} tabs`); bad++ }
for (const want of names) {
  await page.evaluate((w) => [...document.querySelectorAll('.tune-body .tab')].find((b) => b.firstElementChild.textContent.trim() === w).click(), want)
  const seen = await page.evaluate(() => ({
    on: [...document.querySelectorAll('.tune-body .tab.on')].map((b) => b.firstElementChild.textContent.trim()),
    aria: [...document.querySelectorAll('.tune-body .tab[aria-selected="true"]')].map((b) => b.firstElementChild.textContent.trim()),
    drawn: [...document.querySelectorAll('.tune-body .tab-panel')].filter((p) => p.getBoundingClientRect().height > 0).map((p) => p.getAttribute('aria-label')),
  }))
  const ok = [seen.on, seen.aria, seen.drawn].every((l) => l.length === 1 && l[0] === want)
  if (!ok) bad++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${want.padEnd(12)} lit ${seen.on} · drawn ${seen.drawn}`)
}
console.log(bad ? `FAIL ${bad}` : 'PASS: each tab shows itself and nothing else')
await browser.close()
process.exit(bad ? 1 : 0)
