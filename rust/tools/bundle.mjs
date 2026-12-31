// The TypeScript twin, bundled for Node. `own` has every `**` as Math.pow, so that its arithmetic can be swapped.
import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const here = fileURLToPath(new URL('.', import.meta.url))
export const DIST = process.env.OUT ?? join(here, '../dist')
export async function twin(own = false) {
  const dir = join(tmpdir(), 'piedmont-rust')
  mkdirSync(dir, { recursive: true })
  const outfile = join(dir, own ? 'twin-own.mjs' : 'twin.mjs')
  await build({ entryPoints: [join(here, 'twin.ts')], bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error', supported: own ? { 'exponent-operator': false } : {} })
  return import(pathToFileURL(outfile).href)
}

/** the vehicle library's list of its own files, which Vite makes for a page and esbuild does not know */
export const library = { name: 'library', setup(b) {
  b.onLoad({ filter: /vehicles[\\/]library\.ts$/ }, ({ path }) => {
    const names = readdirSync(join(dirname(path), 'library')).filter((f) => f.endsWith('.json')).sort()
    const text = readFileSync(path, 'utf8'), own = text.replace(/import\.meta\.glob<.*>\(.*\)/, `{ ${names.map((n, i) => `'./library/${n}': f${i}`).join(', ')} }`)
    if (own === text) throw new Error('library.ts no longer lists its files by import.meta.glob: tools/bundle.mjs has to follow')
    return { contents: names.map((n, i) => `import f${i} from './library/${n}'\n`).join('') + own, loader: 'ts' }
  })
} }
