// node rust/tools/build-script.mjs : the game's own modules for a script host, in $OUT/lib. A game imports `@apex/program` and
// `@apex/core` by name; what they share is in chunks, so there is one of everything.
import { cpSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { DIST, library } from './bundle.mjs'

const at = (p) => fileURLToPath(new URL(p, import.meta.url)), out = join(DIST, 'lib')
rmSync(out, { recursive: true, force: true })
await build({
  entryPoints: { '@apex/program': at('../../apps/game/src/game/session/program.ts'), '@apex/core': at('../script/core.ts'), play: at('../script/play.ts'), native: at('../script/native.ts') },
  bundle: true, splitting: true, format: 'esm', platform: 'neutral', mainFields: ['module', 'main'], outdir: out, entryNames: '[dir]/[name]', chunkNames: 'chunk-[hash]', logLevel: 'error', plugins: [library],
  alias: { '@apex/program': at('../../apps/game/src/game/session/program.ts') },
})
mkdirSync(join(DIST, 'games'), { recursive: true })
for (const g of ['lamplighters', 'scuffle', 'skeleton', 'springer']) cpSync(at(`../../apps/game/programs/${g}.ts`), join(DIST, `games/${g}.ts`))
cpSync(at('../script/sprint.ts'), join(DIST, 'games/sprint.ts'))
cpSync(at('../script/learners.ts'), join(DIST, 'games/learners.ts'))
// the same games with a player that is no person (`script/played.ts`), for the tests
for (const g of ['lamplighters', 'scuffle', 'sprint']) {
  const from = g === 'sprint' ? at('../script/sprint.ts') : at(`../../apps/game/programs/${g}.ts`)
  await build({ stdin: { contents: `import g from ${JSON.stringify(from)}\nimport { played } from ${JSON.stringify(at('../script/played.ts'))}\nexport default played(g)\n`, resolveDir: at('.'), loader: 'ts' }, bundle: true, format: 'esm', platform: 'neutral', external: ['@apex/*'], outfile: join(DIST, `played/${g}.ts`), allowOverwrite: true, logLevel: 'error' })
}
