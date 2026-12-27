// node rust/tools/build-script.mjs : the game's own modules for a script host, in $OUT/lib. A game imports `@apex/program` and
// `@apex/core` by name; what they share is in chunks, so there is one of everything.
import { cpSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { DIST } from './bundle.mjs'

const at = (p) => fileURLToPath(new URL(p, import.meta.url)), out = join(DIST, 'lib')
rmSync(out, { recursive: true, force: true })
await build({
  entryPoints: { '@apex/program': at('../../apps/game/src/game/session/program.ts'), '@apex/core': at('../script/core.ts'), play: at('../script/play.ts') },
  bundle: true, splitting: true, format: 'esm', platform: 'neutral', mainFields: ['module', 'main'], outdir: out, entryNames: '[dir]/[name]', chunkNames: 'chunk-[hash]', logLevel: 'error',
  alias: { '@apex/program': at('../../apps/game/src/game/session/program.ts') },
})
mkdirSync(join(DIST, 'games'), { recursive: true })
cpSync(at('../../apps/game/programs/lamplighters.ts'), join(DIST, 'games/lamplighters.ts'))
cpSync(at('../script/learners.ts'), join(DIST, 'games/learners.ts'))
