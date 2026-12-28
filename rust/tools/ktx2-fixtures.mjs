// node rust/tools/ktx2-fixtures.mjs <texture.ktx2>... : a sum over the dots of every size of a texture, as the page's own
// transcoder (three's copy of Basis Universal) has them, for crates/core/tests/ktx2.rs.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import vm from 'node:vm'
const require = createRequire(import.meta.url), dir = new URL('../../node_modules/three/examples/jsm/libs/basis/', import.meta.url).pathname
const m = { exports: {} }
vm.runInThisContext(`(function(module,exports,require,__dirname,__filename){${readFileSync(dir + 'basis_transcoder.js', 'utf8')};module.exports=BASIS})`)(m, m.exports, require, dir, dir + 'basis_transcoder.js')
const basis = await m.exports({ wasmBinary: readFileSync(dir + 'basis_transcoder.wasm') })
basis.initializeBasis()
const RGBA32 = 13
for (const f of process.argv.slice(2)) {
  const k = new basis.KTX2File(new Uint8Array(readFileSync(f)))
  if (!k.startTranscoding()) throw new Error(f)
  const out = []
  for (let l = 0; l < k.getLevels(); l++) {
    const i = k.getImageLevelInfo(l, 0, 0), a = new Uint8Array(k.getImageTranscodedSizeInBytes(l, 0, 0, RGBA32))
    if (!k.transcodeImage(a, l, 0, 0, RGBA32, 0, -1, -1)) throw new Error(f)
    let h = 0x811c9dc5
    for (const v of a) h = Math.imul(h ^ v, 0x01000193) >>> 0
    out.push(`${i.origWidth}x${i.origHeight}:${h.toString(16)}`)
  }
  console.log(f.split('/').slice(-3).join('/'), out.join(' '))
}
