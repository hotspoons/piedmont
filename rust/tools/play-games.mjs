// node rust/tools/play-games.mjs [game] : plays lamplighters, scuffle and sprint to the end with the web game's own modules and
// no picture, by the hand in script/played.ts, and prints what each said and when, as the test `played_to_the_end` does for the engine.
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { library } from './bundle.mjs'

const at = (p) => fileURLToPath(new URL(p, import.meta.url)), dir = join(tmpdir(), 'piedmont-play')
mkdirSync(dir, { recursive: true })
for (const g of process.argv[2] ? [process.argv[2]] : ['lamplighters', 'scuffle', 'sprint']) {
  const outfile = join(dir, `${g}.mjs`), from = g === 'sprint' ? '../script/sprint.ts' : `../../apps/game/programs/${g}.ts`
  await build({
    stdin: { contents: `import '../../apps/game/src/game/vehicles/library'\nexport { ActorWorld } from '../../apps/game/src/game/actors/actorworld'\nexport { GameRun } from '../../apps/game/src/game/session/program'\nimport g from '${from}'\nimport { played } from '../script/played.ts'\nexport default played(g)\n`, resolveDir: at('.'), loader: 'ts' },
    bundle: true, format: 'esm', platform: 'node', outfile, plugins: [library], logLevel: 'error', alias: { '@apex/program': at('../../apps/game/src/game/session/program.ts') },
  })
  const { ActorWorld, GameRun, default: def } = await import(pathToFileURL(outfile).href)
  const here = { x: 0, y: 0, z: 0 }
  const r = new GameRun({ actors: new ActorWorld(), hide: () => {}, transport: () => {}, preset: () => {}, say: () => {}, playerAt: () => here, playerSpeed: () => 0, ground: () => 0 }, def)
  await r.start()
  let i = 0
  for (; i < 900 * 60 && !r.outcome && !r.error; i++) {
    const t = i / 60, next = r.api.pickups.list().find((p) => p.gives === 'token' && p.beam !== false), wick = r.api.npcs.get('wick')
    if (g === 'scuffle') { if (i === 120 && wick) Object.assign(here, { x: wick.x + 2, y: wick.y }) }
    else if (next && t % 12 > 6) Object.assign(here, { x: next.x, y: next.y, z: next.z ?? 0 })
    r.tick(1 / 60)
  }
  console.log(`WEB ${g} ${(i / 60).toFixed(1)} s, ${r.outcome ?? r.error}`)
}
