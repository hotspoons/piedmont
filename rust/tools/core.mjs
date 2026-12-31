// The page's own way to the core (apps/game/src/rust/wasm.ts), for Node.
import { mkdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { DIST } from './bundle.mjs'

const outfile = join(tmpdir(), 'piedmont-rust/wasm.mjs')
mkdirSync(join(tmpdir(), 'piedmont-rust'), { recursive: true })
await build({ entryPoints: [fileURLToPath(new URL('../../apps/game/src/rust/wasm.ts', import.meta.url))], bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error' })
const { RustCore } = await import(pathToFileURL(outfile).href)
export const load = async (name) => RustCore.start(await WebAssembly.compile(readFileSync(join(DIST, `piedmont-${name}.wasm`))))
