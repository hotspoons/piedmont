// The Rust page on a port, with the baked maps beside it.
//   node rust/tools/dev.mjs              :5185, maps from $PIEDMONT_DATA (data/)
//   PIEDMONT_PORT=5186 node rust/tools/dev.mjs
// The page is rust/dist/web, or $OUT. Maps are asked for at /sites/<map>/web/.
import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const dist = resolve(process.env.OUT ?? join(root, 'rust/dist/web'))
const data = resolve(root, process.env.PIEDMONT_DATA ?? 'data')
const port = Number(process.env.PIEDMONT_PORT ?? 5185)
const kinds = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
}
const headers = {
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-embedder-policy': 'require-corp',
  'cross-origin-resource-policy': 'same-origin',
}

if (!existsSync(join(dist, 'index.html'))) {
  console.error(`the page is not built: ${dist}/index.html`)
  process.exit(1)
}

function fileOf(urlPath) {
  const path = normalize(decodeURIComponent(urlPath)).replace(/^\/+/, '')
  if (!path || path === '.') return join(dist, 'index.html')
  if (path.split(/[/\\]/).includes('..')) return null
  const own = join(dist, path)
  if (existsSync(own) && statSync(own).isFile()) return own
  if (path === 'sites' || path.startsWith('sites/')) {
    const mapped = join(data, path)
    if (existsSync(mapped) && statSync(mapped).isFile()) return mapped
  }
  return null
}

createServer((q, r) => {
  if (q.method !== 'GET' && q.method !== 'HEAD') {
    r.writeHead(405, headers).end()
    return
  }
  let urlPath
  try { urlPath = new URL(q.url, 'http://x').pathname } catch { r.writeHead(400, headers).end(); return }
  const file = fileOf(urlPath)
  if (!file) { r.writeHead(404, headers).end(); return }
  const type = kinds[extname(file)] ?? 'application/octet-stream'
  const size = statSync(file).size
  r.writeHead(200, { ...headers, 'content-type': type, 'content-length': size })
  if (q.method === 'HEAD') { r.end(); return }
  createReadStream(file).pipe(r)
}).listen(port, '0.0.0.0', () => {
  console.log(`Piedmont (Rust)  http://localhost:${port}/#crofton-bowie-md`)
  console.log(`maps from ${join(data, 'sites')}`)
})
