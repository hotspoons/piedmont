// Opens the page with a TypeScript game, from its first second on, and waits until the game has shown a goal:
//   node rust/tools/game-page.mjs <dist> <data> <map> [game] [out.png] [what its goal must have]
//   node rust/tools/game-page.mjs rust/dist/web data crofton-bowie-md sprint /tmp/a.png '[1-9] of 5 lights left'
// The tests of crates/host play the same games in V8 and QuickJS, where what comes after an `await` runs inside the engine's
// call. In a browser it runs after it, and only here is that seen. Ends with 0 when the goal was there and nothing went wrong.
// $WAIT: seconds for it (480).
import { open } from './browser.mjs'

const [dist, data, map, game = 'sprint', out, goal = '.'] = process.argv.slice(2)
if (!map) { console.error('node rust/tools/game-page.mjs <dist> <data> <map> [game] [out.png] [what its goal must have]'); process.exit(2) }
const b = await open({ dist, data, address: `?mute=1&program=${game}#${map}`, seconds: 1200 }), wants = new RegExp(goal)
let good = false
try {
  const t0 = Date.now()
  let last = ''
  await b.ready()
  while (!good && Date.now() - t0 < +(process.env.WAIT ?? 480) * 1000) {
    const p = await b.page.evaluate(() => globalThis.piedmont.state().program), now = JSON.stringify(p)
    if (now !== last) b.log('game', (last = now).slice(0, 900))
    if (p?.error || b.errors.length) break
    good = !!p?.goal && wants.test(p.goal)
    if (!good) await b.page.waitForTimeout(1000)
  }
  if (good) await b.page.waitForTimeout(8000)
  if (out) await b.shot(out)
} catch (e) { b.errors.push(e.message); b.log('ERROR', e.message.slice(0, 1200)) }
const errors = await b.end()
console.log(good ? 'the game has begun' : 'THE GAME HAS NOT BEGUN', `errors: ${errors.length}`)
process.exit(good && !errors.length ? 0 : 1)
