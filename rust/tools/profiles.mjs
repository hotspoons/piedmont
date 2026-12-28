// node rust/tools/profiles.mjs : the handling profiles (packages/engine/src/physics/profiles.ts) as numbers for crates/engine
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
const outfile = join(mkdtempSync(join(tmpdir(), 'piedmont-profiles-')), 'p.mjs')
await build({ stdin: { contents: "export * from '@apex/engine/physics/profiles'", resolveDir: new URL('.', import.meta.url).pathname, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error' })
const { PROFILES } = await import(pathToFileURL(outfile).href)
const out = Object.fromEntries(Object.entries(PROFILES).map(([id, p]) => [id, Object.fromEntries(Object.entries(p).filter(([k, v]) => typeof v === 'number' || k === 'drive'))]))
writeFileSync(new URL('../crates/engine/data/profiles.json', import.meta.url), `${JSON.stringify(out, null, 1)}\n`)
