// The TypeScript twin, bundled for Node. `own` has every `**` as Math.pow, so that its arithmetic can be swapped.
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
