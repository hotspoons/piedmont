// node rust/tools/three-native.mjs <deno> <site>/web <network.txt> <out.png> [eye and look, six numbers] [weather] : see rust/script/three-native.ts.
// Deno stands in for a host of our own: V8, and WebGPU by wgpu. Its driver is whatever Vulkan, Metal or D3D12 finds.
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import sharp from 'sharp'
import { DIST } from './bundle.mjs'

const [deno, web, network, out, ...more] = process.argv.slice(2), at = (p) => fileURLToPath(new URL(p, import.meta.url)), dir = join(DIST, 'three-native')
mkdirSync(join(dir, 'photos'), { recursive: true })
// gpu/gl.ts takes GL's numbers from the page's WebGL2RenderingContext; TypeScript's typings have the same list
const dom = readFileSync(createRequire(at('../../package.json')).resolve('typescript/lib/lib.dom.d.ts'), 'utf8'), numbers = Object.fromEntries([...dom.matchAll(/^    readonly ([A-Z][A-Z0-9_]+): (0x[0-9A-F]+);/gm)].map((m) => [m[1], Number(m[2])]))
await build({
  entryPoints: [at('../script/three-native.ts')], bundle: true, format: 'esm', platform: 'neutral', mainFields: ['module', 'main'], conditions: ['import'], outfile: join(dir, 'main.js'), logLevel: 'error', banner: { js: `globalThis.WebGL2RenderingContext ??= ${JSON.stringify(numbers)};` }, define: { 'import.meta.env.BASE_URL': '"/"' },
  plugins: [{ name: 'core', setup(b) { b.onLoad({ filter: /src[\\/]rust[\\/]flag\.ts$/ }, () => ({ contents: 'export const rust = new Promise((r) => { globalThis.__coreIs = r })', loader: 'ts' })) } }],
})
cpSync(join(DIST, 'piedmont-simd.wasm'), join(dir, 'piedmont-simd.wasm'))
cpSync(at('../../apps/game/public/gpu/glsl2wgsl.wasm'), join(dir, 'glsl2wgsl.wasm'))
// Deno has no canvas to unpack a JPEG with; a host of our own would do it in Rust
const p = JSON.parse(readFileSync(join(web, 'manifest.json'), 'utf8')).layers.pyramid, photos = {}
await Promise.all(p.list.filter((e) => e.z === p.zmax && e.dem).map(async (e) => {
  const key = `${e.x}_${e.y}`, file = join(web, p.dir, String(e.z), `${key}.jpg`)
  if (!existsSync(file)) return
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  photos[key] = { w: info.width, h: info.height }
  writeFileSync(join(dir, 'photos', `${key}.rgba`), data)
}))
writeFileSync(join(dir, 'photos.json'), JSON.stringify(photos))
const raw = join(dir, 'out.rgba'), r = spawnSync(deno, ['run', '--no-config', '--no-remote', '--allow-read', '--allow-write', join(dir, 'main.js'), dir, web, network, raw, ...more], { stdio: 'inherit' })
if (r.status) process.exit(r.status ?? 1)
await sharp(readFileSync(raw), { raw: { width: 1280, height: 720, channels: 4 } }).png().toFile(out)
