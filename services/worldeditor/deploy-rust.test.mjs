// The Rust game's deploy, against a bucket in memory, and its Worker as Cloudflare would call it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { FREE, HEADERS, back, check, checkFolder, checkName, down, live, up } from './deploy-rust.mjs'
import worker from './deploy/worker-rust.mjs'

const sum = (b, how = 'md5') => createHash(how).update(b).digest('hex')
const quiet = { every: 0, log() {}, look: async () => {} }

/** what rust/tools/site.py makes, with these files in one map */
async function folder(files = { 'manifest.json': '{}', 'pyr/1/1_1.pack': 'ground' }, more = {}) {
  const at = await mkdtemp(path.join(tmpdir(), 'piedmont-online-')), names = {}
  const put = async (f, b) => { await mkdir(path.dirname(path.join(at, f)), { recursive: true }); await writeFile(path.join(at, f), b) }
  for (const [f, b] of Object.entries(files)) { const h = sum(b, 'sha256').slice(0, 24); names[f] = h; await put(`by/${h.slice(0, 2)}/${h}${path.extname(f)}`, b) }
  const page = { 'index.html': '<p>', 'robots.txt': 'User-agent: *\nDisallow: /\n', 'version.json': '{"version":"v1"}', 'favicon.ico': 'x', 'LICENSE.txt': 'x', 'THIRD-PARTY.txt': 'x', 'sites/CREDITS.txt': 'x', 'sites/index.json': '{"sites":[]}', 'sites/town/web/index.json': JSON.stringify({ format: 'piedmont-files-1', map: 'town', files: names }), ...more }
  for (const [f, b] of Object.entries(page)) await put(`page/${f}`, b)
  return { at, names, put, end: () => rm(at, { recursive: true }) }
}

/** an account with a Worker and a name of somebody else's */
function account() {
  const c = {
    store: new Map(), made: new Set(), workers: new Map([['piedmont-other', []]]), hosts: [{ id: 'd1', hostname: 'other.example.com', service: 'somebody' }], calls: [],
    async buckets() { return [...c.made].map((name) => ({ name })) },
    async createBucket(_a, n) { c.made.add(n) },
    async deleteBucket(_a, n) { assert.equal(c.store.size, 0); c.made.delete(n) },
    async workerBindings(_a, n) { return c.workers.get(n) ?? null },
    async deleteWorker(_a, n) { c.workers.delete(n) },
    async zones() { return [{ id: 'z', name: 'example.com' }] },
    async domains() { return c.hosts },
    async attachDomain(_a, o) { c.calls.push(`attach ${o.hostname}`); c.hosts = [...c.hosts, { id: 'd2', hostname: o.hostname, service: o.service }] },
    async detachDomain(_a, id) { c.hosts = c.hosts.filter((h) => h.id !== id) },
    async listObjects(_a, _b, p) { return [...c.store].filter(([k]) => k.startsWith(p)).map(([key, b]) => ({ key, size: b.size ?? b.length, etag: b.size ? '' : sum(b) })) },
    async putObject(_a, _b, k, b) { c.calls.push(`put ${k}`); c.store.set(k, b) },
    async deleteObject(_a, _b, k) { c.store.delete(k) },
    async deployWorker(_a, n, o) { c.calls.push('worker'); c.workers.set(n, o.bindings); c.last = o; c.versions.unshift({ at: String(c.versions.length), version: `id${c.versions.length + 1}` }) },
    versions: [],
    async deployments() { return c.versions },
    async deployVersion(_a, n, v) { c.calls.push(`version ${v}`); c.versions.unshift({ at: String(c.versions.length), version: v }) },
    async enableSubdomain(_a, _n, on) { c.calls.push(`test address ${on}`) },
    async workersSubdomain() { return 'me' },
  }
  return c
}
const o = (cf, f, more = {}) => ({ cf, accountId: 'a', name: 'piedmont-game', folder: f?.at, ...quiet, ...more })

test('the maps are static files, named and kept for good; there is no bucket, and the version before comes back', async () => {
  const f = await folder(), cf = account()
  try {
    const r = await up(o(cf, f, { host: 'play.example.com' }))
    assert.deepEqual([r.urls, r.sent, r.version, r.before, cf.made.size], [['https://play.example.com'], 0, 'v1', null, 0])
    const h = f.names['pyr/1/1_1.pack'], a = cf.last.assets.find((a) => a.path === `/sites/town/web/by/${h.slice(0, 2)}/${h}.pack`)
    assert.deepEqual([a.bytes, a.contentType, a.body], [6, 'application/octet-stream', undefined], 'it is read when it is its turn')
    assert.ok(!cf.last.bindings.some((b) => b.type === 'r2_bucket'))
    assert.match(HEADERS, /^\/sites\/:map\/web\/by\/\*\n  Cache-Control: public, max-age=31536000, immutable$/m)
    assert.equal(HEADERS.match(/Cache-Control/g).length, 1, 'two rules for one header would be joined')
    await assert.rejects(back(o(cf)), /no version before/)
    assert.equal((await up(o(cf, f))).before, 'id1')
    assert.equal(await back(o(cf)), 'id1')
    assert.equal(cf.versions[0].version, 'id1')
    await assert.rejects(back(o(cf, null, { version: 'id1' })), /online already/)
    await assert.rejects(back(o(cf, null, { version: 'x' })), /never online/)
    await assert.rejects(back(o(cf, null, { name: 'piedmont-other' })), /not this game's/)
  } finally { await f.end() }
})

test('a bucket that is there stays bound and whole: whoever has the old page open still gets its files', async () => {
  const f = await folder(), cf = account()
  try {
    await up(o(cf, f, { r2: 'all' }))
    const had = [...cf.store.keys()]
    await up(o(cf, f))
    assert.deepEqual([...cf.store.keys()], had)
    assert.ok(cf.last.bindings.some((b) => b.type === 'r2_bucket'))
    assert.ok(cf.last.assets.some((a) => a.path.includes('/by/')))
  } finally { await f.end() }
})

test('what is online is looked at: the version, the files, and that the script had no part in them', async () => {
  const f = await folder(), { assets } = await checkFolder(f.at)
  const { readFile } = await import('node:fs/promises')
  const site = (more = {}, version = 'v1', change = (b) => b) => async (u) => {
    const p = new URL(u).pathname
    if (p === '/version.json') return new Response(JSON.stringify({ version }))
    const a = assets.find((a) => a.path === (p === '/' ? '/index.html' : p))
    return a ? new Response(change(a.body ?? await readFile(a.file)), { headers: { ...(a.map ? { 'cache-control': 'public, max-age=31536000, immutable' } : {}), ...more } }) : new Response('', { status: 404 })
  }
  const ask = (fetch) => live({ url: 'https://x.example', assets, version: 'v1', log() {}, wait: 0, tries: 3, fetch })
  try {
    await ask(site())
    await assert.rejects(ask(site({}, 'v0')), /version v0, and not v1.*--back/)
    await assert.rejects(ask(site({ 'x-answered-by': 'script' })), /answered by the script/)
    await assert.rejects(ask(site({ 'cache-control': 'no-store' })), /not kept/)
    await assert.rejects(ask(site({}, 'v1', () => 'other')), /another file/)
    await assert.rejects(ask(async () => { throw new Error('no line') }), /version null/)
  } finally { await f.end() }
})

test('a file that is the old one still, or not there yet, though the version is new, is asked for again; one that stays wrong is said', async () => {
  const f = await folder(undefined, { 'main.js': 'new' }), { assets } = await checkFolder(f.at), { readFile } = await import('node:fs/promises')
  /** `late`: how often each of these is answered as before the deploy */
  const site = (late, asked = {}) => [asked, async (u) => {
    const p = new URL(u).pathname, a = assets.find((a) => a.path === (p === '/' ? '/index.html' : p)), n = asked[p] = (asked[p] ?? 0) + 1
    if (n <= (late[p] ?? 0)) return p === '/main.js' ? new Response('old') : p === '/' ? Promise.reject(new Error('no line')) : new Response('', { status: 404, headers: { 'x-answered-by': 'script' } })
    return new Response(a.body ?? await readFile(a.file), { headers: a.map ? { 'cache-control': 'public, max-age=31536000, immutable' } : {} })
  }]
  const said = [], ask = (fetch) => live({ url: 'https://x.example', assets, version: 'v1', log: (l) => said.push(l), wait: 0, tries: 4, fetch })
  try {
    const [asked, some] = site({ '/favicon.ico': 1, '/main.js': 3, '/': 2 })
    await ask(some)
    assert.deepEqual([asked['/version.json'], asked['/favicon.ico'], asked['/main.js'], asked['/']], [1, 2, 4, 3], 'each on its own, and no oftener than it needs')
    assert.match(said[0], /3 files were there only when asked again/)
    const [often, never] = site({ '/main.js': 4 })
    await assert.rejects(ask(never), (e) => /main\.js is another file there/.test(e.message) && !/favicon/.test(e.message))
    assert.equal(often['/main.js'], 4)
  } finally { await f.end() }
})

test('with a bucket: the first time everything goes up, the page last; the second time only what is new', async () => {
  const f = await folder(), cf = account(), o = (cf, f, more = {}) => ({ cf, accountId: 'a', name: 'piedmont-game', folder: f?.at, ...quiet, r2: 'town', ...more })
  try {
    const r = await up(o(cf, f, { host: 'play.example.com' }))
    assert.deepEqual([r.urls, r.sent], [['https://play.example.com'], 2])
    assert.deepEqual(cf.calls.slice(2), ['worker', 'test address false', 'attach play.example.com'])
    assert.equal(cf.last.assetConfig.not_found_handling, 'none')
    assert.equal(cf.last.assetConfig._headers, HEADERS)
    assert.match(HEADERS, /X-Robots-Tag: noindex/)
    cf.calls.length = 0
    const index = (files) => f.put('page/sites/town/web/index.json', JSON.stringify({ format: 'piedmont-files-1', map: 'town', files }))
    await f.put('by/ab/abababababababababababab.pack', 'new'); await index({ ...f.names, 'pyr/1/1_2.pack': 'ab'.repeat(12) })
    assert.equal((await up(o(cf, f, { host: 'play.example.com' }))).sent, 1)
    assert.deepEqual(cf.calls, ['put maps/by/ab/abababababababababababab.pack', 'worker', 'test address false'])
    await index(f.names)
    // what no map names stays, until somebody says otherwise
    await rm(path.join(f.at, 'by/ab'), { recursive: true })
    await up(o(cf, f)); assert.equal(cf.store.size, 3)
    await up(o(cf, f, { prune: true })); assert.equal(cf.store.size, 2)
    assert.equal((await check(o(cf))).objects.length, 2)
    await down(o(cf))
    assert.deepEqual([cf.store.size, cf.made.size, [...cf.workers.keys()], cf.hosts.map((h) => h.hostname)], [0, 0, ['piedmont-other'], ['other.example.com']])
  } finally { await f.end() }
})

test('what is somebody else\'s is not touched', async () => {
  const f = await folder(), cf = account()
  try {
    await assert.rejects(up(o(cf, f, { name: 'piedmont-other' })), /not this game's/)
    await assert.rejects(down(o(cf, f, { name: 'piedmont-other' })), /not this game's/)
    await assert.rejects(up(o(cf, f, { host: 'other.example.com' })), /another Worker's/)
    await assert.rejects(up(o(cf, f, { host: 'play.example.org' })), /no domain/)
    assert.throws(() => checkName('drivin'), /must begin/)
    assert.deepEqual([cf.calls, cf.made.size], [[], 0])
  } finally { await f.end() }
})

test('it stops at what must not go online, at a map that is not whole, and at what would cost money', async () => {
  for (const [more, why] of [[{ 'main.js.map': '{}' }, /main\.js\.map/], [{ 'sites/town/web/logos.webp': 'x' }, /logos/], [{ 'robots.txt': 'User-agent: *\n' }, /search engines/]]) {
    const f = await folder(undefined, more)
    try { await assert.rejects(up(o(account(), f)), why) } finally { await f.end() }
  }
  const f = await folder(), cf = account()
  try {
    cf.made.add('piedmont-game'); cf.store.set('maps/by/old', { size: FREE })
    await assert.rejects(up(o(cf, f, { r2: 'town' })), /for nothing/)
    await assert.rejects(up(o(cf, f, { r2: 'twon' })), /names twon, which is not here/)
    await rm(path.join(f.at, 'by', f.names['manifest.json'].slice(0, 2)), { recursive: true })
    await assert.rejects(up(o(account(), f)), /names manifest\.json/)
  } finally { await f.end() }
})

test('a file that is too large, or too many of them: it says what to do, and a bucket takes them', async () => {
  const big = { 'manifest.json': '{}', 'pyr/1/1_1.pack': Buffer.alloc(25 * 2 ** 20 + 1) }, f = await folder(big)
  try {
    await assert.rejects(up(o(account(), f)), /PIEDMONT_R2=town/)
    const cf = account()
    assert.equal((await up(o(cf, f, { r2: 'town' }))).sent, 2)
  } finally { await f.end() }
})

test('a file that came to the bucket wrong keeps the page from going up', async () => {
  const f = await folder(), cf = account(), put = cf.putObject
  cf.putObject = (a, b, k, body) => put(a, b, k, k.endsWith('.pack') ? Buffer.from('gr0und') : body)
  try { await assert.rejects(up(o(cf, f, { r2: 'all' })), /not in the bucket as they are here/); assert.ok(!cf.calls.includes('worker')) } finally { await f.end() }
})

test('the Worker: a file of a map, kept for good; nothing beside the map; and what is not there', async () => {
  assert.equal((await worker.fetch(new Request(`https://x.example/sites/town/web/by/ab/${'ab'.repeat(12)}.pack`), { PREFIX: 'maps' }, {})).status, 404, 'where there is no bucket')
  const key = `by/ab/${'ab'.repeat(12)}.pack`, kept = new Map(), later = []
  let read = 0
  globalThis.caches = { default: { match: async (r) => kept.get(r.url)?.clone(), put: async (r, a) => { kept.set(r.url, a) } } }
  const env = { PREFIX: 'maps', DATA: { get: async (k) => { read++; return k === `maps/${key}` ? { body: 'ground', httpEtag: '"e"', writeHttpMetadata: (h) => h.set('content-type', 'application/octet-stream') } : null } } }
  const ask = async (p, how) => { const r = await worker.fetch(new Request(`https://x.example${p}`, how), env, { waitUntil: (p) => later.push(p) }); await Promise.all(later); return r }
  const a = await ask(`/sites/town/web/${key}`)
  assert.deepEqual([a.status, await a.text(), a.headers.get('cache-control'), a.headers.get('content-type'), a.headers.get('x-robots-tag')], [200, 'ground', 'public, max-age=31536000, immutable', 'application/octet-stream', 'noindex, nofollow'])
  assert.equal(await (await ask(`/sites/other/web/${key}?x=1`)).text(), 'ground')
  assert.equal(read, 1, 'the bucket is read once')
  assert.equal((await ask('/sites/town/courses.json')).status, 204)
  for (const p of ['/nothing', '/sites/town/web/manifest.json', `/sites/town/web/by/cd/${'cd'.repeat(12)}.pack`, '/sites/town/web/by/../../../x', '/maps/by/ab']) { const r = await ask(p); assert.deepEqual([r.status, r.headers.get('x-robots-tag')], [404, 'noindex, nofollow'], p) }
  assert.equal(read, 2, 'only a name that could be a file\'s is looked for')
  assert.equal((await ask(`/sites/town/web/${key}`, { method: 'PUT', body: 'x' })).status, 405)
  assert.equal(await (await ask(`/sites/town/web/${key}`, { method: 'HEAD' })).text(), '')
})

/* ---- the page's own part in it: what does not come is asked for again (rust/web/again.ts) ---- */

test('a file that fails in any way is asked for until it is whole, and one that is not there is not', async (t) => {
  const { createServer } = await import('node:http'), { Missing, file, tries, words } = await import('../../rust/web/again.ts')
  t.mock.method(globalThis, 'setTimeout', ((real) => (f, _ms, ...a) => real(f, 0, ...a))(setTimeout))
  const whole = 'a whole file '.repeat(5000)
  let asked = 0
  const srv = createServer((q, r) => {
    asked++
    if (q.url === '/none') return r.writeHead(404).end()
    if (q.url === '/front') return r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<p>')
    if (q.url === '/never' || asked === 1) return r.writeHead(503).end('busy')
    if (asked === 2) return q.socket.destroy()
    // (twice in a row: half of it)
    if (asked < 5) { r.writeHead(200, { 'content-length': whole.length }); return r.write(whole.slice(0, 30000), () => setImmediate(() => q.socket.destroy())) }
    r.writeHead(200, { 'content-length': whole.length }).end(whole)
  })
  await new Promise((y) => srv.listen(0, '127.0.0.1', y))
  const at = `http://127.0.0.1:${srv.address().port}`
  try {
    assert.equal(words(await file(`${at}/some`, 'some')), whole)
    assert.equal(asked, 5)
    for (const f of ['none', 'front']) { asked = 0; await assert.rejects(file(`${at}/${f}`, f), Missing); assert.equal(asked, 1) }
    asked = 0
    await assert.rejects(file(`${at}/never`, 'never'), /never: 503/)
    assert.equal(asked, 7)
    // what is not wanted any more is let go
    const stop = new AbortController()
    let n = 0
    await assert.rejects(tries(async () => { n++; stop.abort(new Error('left')); throw new Error('broke') }, stop.signal), /broke/)
    assert.equal(n, 1)
  } finally { srv.closeAllConnections(); srv.close() }
})
