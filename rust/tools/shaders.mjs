// Every shader through the browser's own compiler, which refuses what naga lets pass: a derivative or a sample in a branch
// that not all dots of a square take.
//   node rust/tools/shaders.mjs <dir>     <dir> has the texts, as the test every_variant_is_good writes them to $SHADERS
// It ends with 1 if one is refused, and with 3 where there is no browser to ask.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { open } from './browser.mjs'

const dir = process.argv[2]
const all = dir ? readdirSync(dir).filter((f) => f.endsWith('.wgsl')).sort() : []
if (!all.length) { console.error('node rust/tools/shaders.mjs <dir with .wgsl>'); process.exit(2) }
writeFileSync(join(dir, 'index.html'), '<!doctype html><title>shaders</title>')
let b
try { b = await open({ dist: dir, data: dir, address: 'index.html', quiet: true }) } catch (e) {
  if (!/no Chromium|Cannot find module/.test(e.message)) throw e
  console.log(`the shaders were not shown to a browser: ${e.message.split('\n')[0]}`); process.exit(3)
}
const bad = await b.page.evaluate(async (names) => {
  const d = await (await navigator.gpu?.requestAdapter())?.requestDevice()
  if (!d) return [['', 'the browser has no WebGPU']]
  const out = []
  // (a refusal is also an error of the device, and it is said here once)
  d.addEventListener('uncapturederror', (e) => e.preventDefault())
  for (const n of names) {
    const m = d.createShaderModule({ code: await (await fetch(n)).text() })
    const e = (await m.getCompilationInfo()).messages.find((m) => m.type === 'error')
    if (e) out.push([n, e.message, e.lineNum])
  }
  return out
}, all)
await b.end()
// one mistake is in many variants: each is said once, with the line it is on
const said = new Map()
for (const [n, why, line] of bad) { const text = line ? readFileSync(join(dir, n), 'utf8').split('\n')[line - 1].trim().slice(0, 200) : ''; const k = `${why.split('\n')[0]}\n    ${text}`; said.set(k, [...(said.get(k) ?? []), n]) }
for (const [k, n] of said) console.log(`REFUSED ${n[0]}${n.length > 1 ? ` and ${n.length - 1} more` : ''}: ${k}`)
console.log(`${all.length} shaders shown to the browser, ${bad.length} refused`)
process.exit(bad.length ? 1 : 0)
