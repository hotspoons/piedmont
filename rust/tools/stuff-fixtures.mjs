// node rust/tools/stuff-fixtures.mjs : the stone and the wear of a pavement as the web game's own files paint them (crates/view/tests/fixtures/stuff.txt)
import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const src = new URL('../../apps/game/src/visuals/', import.meta.url).pathname, outfile = join(tmpdir(), 'piedmont-stuff.mjs')
await build({ stdin: { contents: `export { aggregateData, macroData } from './pavetex'`, resolveDir: src }, bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error' })
const T = await import(pathToFileURL(outfile).href)
const line = (name, d) => [name, ...Array.from({ length: 800 }, (_, i) => d[(i * 1301) % d.length])].join(' ')
writeFileSync(new URL('../crates/view/tests/fixtures/stuff.txt', import.meta.url), [line('stone', T.aggregateData()), line('wear', T.macroData())].join('\n') + '\n')
