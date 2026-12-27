// node rust/tools/bench.mjs <site> [parts: n noise, t tiles, c traffic] : builds the bench page, serves it and runs it in headless
// Chromium ($CHROMIUM, or Playwright's own)
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { DIST } from './bundle.mjs'

const [site, parts = 'ntc'] = process.argv.slice(2), at = (p) => fileURLToPath(new URL(p, import.meta.url)), out = join(DIST, 'bench'), port = process.env.PORT ?? '18795'
mkdirSync(out, { recursive: true })
await build({
  entryPoints: { bench: at('../bench/bench.ts'), 'io.worker': at('../../apps/game/src/rust/io.worker.ts'), 'tiledecode.worker': at('../../apps/game/src/lod/tiledecode.worker.ts') },
  bundle: true, format: 'esm', outdir: out, logLevel: 'error', define: { 'import.meta.env.BASE_URL': '"/"' }, alias: { '@apex/core': at('../script/core.ts') },
})
writeFileSync(join(out, 'index.html'), '<!doctype html><meta charset="utf-8"><title>bench</title><script type="module" src="bench.js"></script>')
const server = spawn(process.execPath, [at('serve.mjs'), port], { stdio: 'inherit' })
server.on('exit', (code) => { if (code) process.exit(code) })
const { chromium } = createRequire(at('../../package.json'))('playwright'), b = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {})
try {
  await new Promise((r) => setTimeout(r, 500))
  const p = await b.newPage()
  p.on('console', (m) => { const t = m.text(); if (t.startsWith('# ')) console.log(t.slice(2)); else if (m.type() === 'error') console.log('ERROR', t) })
  p.on('pageerror', (e) => console.log('ERROR', e.message))
  await p.goto(`http://127.0.0.1:${port}/`)
  await p.waitForFunction(() => 'run' in globalThis)
  console.log(b.version(), await p.evaluate(([s, w]) => globalThis.run(s, w), [site, parts]))
} finally { await b.close(); server.kill() }
