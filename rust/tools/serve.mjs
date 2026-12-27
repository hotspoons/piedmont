// node rust/tools/serve.mjs [port] [game origin] : the wasm, the bench page and a map's data, with the two headers that
// allow shared memory (`/open/…` has them not). What is not here comes from `game origin`, a running server of the game, read only.
import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize } from 'node:path'
import { DIST } from './bundle.mjs'

const [port = '18795', game = ''] = process.argv.slice(2), DATA = process.env.PIEDMONT_DATA ?? 'data'
const type = { '.js': 'text/javascript', '.ts': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json', '.html': 'text/html', '.png': 'image/png' }
createServer(async (q, r) => {
  let path = decodeURIComponent(new URL(q.url, 'http://x').pathname)
  const open = path.startsWith('/open/')
  if (open) path = path.slice(5)
  const headers = open ? {} : { 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp' }
  if (q.method !== 'GET' || path.includes('..')) { r.writeHead(400).end(); return }
  const wasm = path.match(/\/(?:wasm|rust)\/([\w-]+\.wasm)$/)
  const file = wasm ? join(DIST, wasm[1]) : path.startsWith('/sites/') ? join(DATA, normalize(path)) : join(DIST, 'bench', path === '/' ? 'index.html' : normalize(path).replace(/\.ts$/, '.js'))
  if (existsSync(file) && statSync(file).isFile()) {
    r.writeHead(200, { ...headers, 'content-type': type[extname(file)] ?? 'application/octet-stream', 'content-length': statSync(file).size })
    createReadStream(file).pipe(r)
    return
  }
  if (!game) { r.writeHead(404, headers).end(); return }
  try {
    const a = await fetch(game + (open ? q.url.slice(5) : q.url)), b = Buffer.from(await a.arrayBuffer())
    r.writeHead(a.status, { ...headers, 'content-type': a.headers.get('content-type') ?? 'application/octet-stream', 'content-length': b.length }).end(b)
  } catch { r.writeHead(502, headers).end() }
}).listen(Number(port), '127.0.0.1')
