// The Rust game's deploy, against a bucket in memory, and its Worker as Cloudflare would call it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { FREE, HEADERS, check, checkName, down, up } from './deploy-rust.mjs'
import worker from './deploy/worker-rust.mjs'

const sum = (b, how = 'md5') => createHash(how).update(b).digest('hex')
const quiet = { every: 0, log() {} }

/** what rust/tools/site.py makes, with these files in one map */
async function folder(files = { 'manifest.json': '{}', 'pyr/1/1_1.pack': 'ground' }, more = {}) {
  const at = await mkdtemp(path.join(tmpdir(), 'piedmont-online-')), names = {}
  const put = async (f, b) => { await mkdir(path.dirname(path.join(at, f)), { recursive: true }); await writeFile(path.join(at, f), b) }
  for (const [f, b] of Object.entries(files)) { const h = sum(b, 'sha256').slice(0, 24); names[f] = h; await put(`by/${h.slice(0, 2)}/${h}${path.extname(f)}`, b) }
  const page = { 'index.html': '<p>', 'robots.txt': 'User-agent: *\nDisallow: /\n', 'LICENSE.txt': 'x', 'THIRD-PARTY.txt': 'x', 'sites/CREDITS.txt': 'x', 'sites/index.json': '{"sites":[]}', 'sites/town/web/index.json': JSON.stringify({ format: 'piedmont-files-1', map: 'town', files: names }), ...more }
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
    async deployWorker(_a, n, o) { c.calls.push('worker'); c.workers.set(n, o.bindings); c.last = o },
    async enableSubdomain(_a, _n, on) { c.calls.push(`test address ${on}`) },
    async workersSubdomain() { return 'me' },
  }
  return c
}
const o = (cf, f, more = {}) => ({ cf, accountId: 'a', name: 'piedmont-game', folder: f?.at, ...quiet, ...more })

test('the first time everything goes up, the page last; the second time only what is new', async () => {
  const f = await folder(), cf = account()
  try {
    const r = await up(o(cf, f, { host: 'play.example.com' }))
    assert.deepEqual([r.urls, r.sent], [['https://play.example.com'], 2])
    assert.deepEqual(cf.calls.slice(2), ['worker', 'test address false', 'attach play.example.com'])
    assert.equal(cf.last.assetConfig.not_found_handling, 'none')
    assert.equal(cf.last.assetConfig._headers, HEADERS)
    assert.match(HEADERS, /X-Robots-Tag: noindex/)
    cf.calls.length = 0
    await f.put('by/ab/abababababababababababab.pack', 'new')
    assert.equal((await up(o(cf, f, { host: 'play.example.com' }))).sent, 1)
    assert.deepEqual(cf.calls, ['put maps/by/ab/abababababababababababab.pack', 'worker', 'test address false'])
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
    await assert.rejects(up(o(cf, f)), /for nothing/)
    await rm(path.join(f.at, 'by', f.names['manifest.json'].slice(0, 2)), { recursive: true })
    await assert.rejects(up(o(account(), f)), /names manifest\.json/)
  } finally { await f.end() }
})

test('a file that came to the bucket wrong keeps the page from going up', async () => {
  const f = await folder(), cf = account(), put = cf.putObject
  cf.putObject = (a, b, k, body) => put(a, b, k, k.endsWith('.pack') ? Buffer.from('gr0und') : body)
  try { await assert.rejects(up(o(cf, f)), /not in the bucket as they are here/); assert.ok(!cf.calls.includes('worker')) } finally { await f.end() }
})

test('the Worker: a file of a map, kept for good; nothing beside the map; and what is not there', async () => {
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
