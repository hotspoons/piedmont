// Is there a tool for everything? The table in mcproutes.mjs says so; this runs every tool in it.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { TOOLS, annotate } from './mcp.mjs'
import { asks, problems, refusal } from './mcpargs.mjs'
import { WHO } from './access.mjs'
import { FILES, ROUTES, SOCKETS, declared, ruleFor } from './mcproutes.mjs'
import { serverTools } from './mcptools.mjs'

const SETTINGS = [{ key: 'plain', kind: 'text', value: 'old', source: 'default' }, { key: 'hidden', kind: 'secret', set: true }]

/** a service that has one of everything called x, and remembers what it was asked */
function service() {
  const calls = []
  const apiFetch = async (method, path, body, opts = {}) => {
    const pathname = path.split('?')[0]
    calls.push({ method, path, pathname, body, bytes: opts.bytes })
    if (opts.raw) return { buffer: Buffer.from('picture'), contentType: 'image/png' }
    if (method === 'PUT' && pathname === '/api/levels/new') throw Object.assign(new Error('no level new'), { status: 404 })
    if (pathname.endsWith('/settings') && method === 'GET') return { settings: SETTINGS }
    if (pathname === '/assetsvc/vehicles') return { vehicles: [{ id: 'x' }, { id: 'v' }] }
    if (pathname === '/assetsvc/facades') return { facades: [{ id: 'house' }] }
    if (pathname.endsWith('/chapters')) return { upload: 'u', offset: 0 }
    if (pathname === '/api/uploads/limits') return { chunkBytes: 1024 }
    if (/^\/assetsvc\/catalog\/[^/]+$/.test(pathname)) return { id: 'x', views: ['a.png'], files: ['a.png'], chosen: 'a.png' }
    return {}
  }
  const tools = serverTools({ apiFetch, root: '/nowhere', siteDoc: { read: async () => null, write: async () => 'x' }, fetchBytes: async () => Buffer.from('bytes') })
  return { calls, tool: (n) => tools.find((t) => t.name === n), tools }
}

test('every route has a tool that really calls it, or a reason for having none', async (t) => {
  for (const [method, path, cover] of ROUTES) {
    await t.test(`${method} ${path}`, async () => {
      if (cover.why) return assert.ok(cover.why.length > 25, 'the reason is a sentence')
      const { calls, tool } = service()
      const found = tool(cover.tool)
      assert.ok(found, `there is no tool ${cover.tool}`)
      const args = { ...cover.args, ...(found.inputSchema.properties.confirm ? { confirm: true } : {}) }
      assert.equal(refusal(found, args), null)
      const error = await found.run(args).then(() => null, (e) => e)
      assert.ok(calls.some((c) => c.method === method && declared(method, c.pathname) === path), `${cover.tool} called ${calls.map((c) => `${c.method} ${c.path}`).join(', ') || 'nothing'}${error ? `, then: ${error.message}` : ''}`)
      for (const c of calls) assert.ok(declared(c.method, c.pathname), `${cover.tool} calls ${c.method} ${c.pathname}, which is not in the table`)
    })
  }
})

test('the tools that work without the HTTP call exist', () => {
  const names = new Set([...TOOLS, ...service().tools].map((t) => t.name))
  for (const [, path, cover] of FILES) assert.ok(cover.why || (names.has(cover.tool) && cover.inside), path)
})

test('no route is listed twice, and no tool name is used twice', () => {
  const rows = ROUTES.map(([m, p]) => `${m} ${p}`)
  assert.equal(new Set(rows).size, rows.length)
  const names = [...TOOLS, ...service().tools].map((t) => t.name)
  assert.equal(new Set(names).size, names.length)
})

test('a route that is not in the table is not there, so a new one cannot be added in silence', () => {
  assert.equal(declared('POST', '/api/brand/new'), null)
  assert.equal(declared('DELETE', '/api/health'), null)
  assert.equal(declared('HEAD', '/api/health'), '/api/health')
  assert.equal(declared('POST', '/api/levels/validate'), '/api/levels/validate')
  assert.equal(declared('GET', '/api/programs/a/b/c.ts'), '/api/programs/*')
  const server = readFileSync(new URL('./server.mjs', import.meta.url), 'utf8')
  assert.match(server, /ruleFor\(req\.method, url\.pathname\)/, 'the server asks before it answers')
})

test('every route, file and socket says who may take it', () => {
  for (const [method, path, , who] of [...ROUTES, ...FILES, ...SOCKETS]) assert.ok(Object.hasOwn(WHO, who ?? ''), `${method} ${path} says ${who}`)
  // what a stranger may do at all, spelled out: a word changed by accident is a door left open
  const open = [...ROUTES, ...FILES, ...SOCKETS].filter(([, , , who]) => who === 'anyone').map(([m, p]) => `${m} ${p}`)
  assert.deepEqual(open.sort(), ['GET /*', 'GET /api/auth', 'GET /api/auth/:provider/callback', 'GET /api/auth/:provider/start', 'GET /api/health', 'POST /api/auth/login', 'POST /api/auth/logout', 'POST /api/auth/setup'])
  for (const [method, path, , who] of [...ROUTES, ...FILES]) if (who === 'player') assert.equal(method, 'GET', `${path} lets a stranger do more than read`)
  assert.equal(ruleFor('GET', '/api/agent/bridge'), null, 'a socket is not a page')
  assert.equal(ruleFor('GET', '/api/worlds', { upgrade: true }), null, 'nor a page a socket')
})

test('a tool that says it only reads calls nothing that changes anything', async () => {
  const reads = new Set(ROUTES.filter(([m, , c]) => m === 'GET' || c.reads).map(([m, p]) => `${m} ${p}`))
  for (const [, , cover] of ROUTES) {
    if (!cover.tool) continue
    const { calls, tool } = service()
    const found = tool(cover.tool)
    if (!annotate(found).readOnlyHint) continue
    await found.run(cover.args).catch(() => {})
    for (const c of calls) assert.ok(reads.has(`${c.method} ${declared(c.method, c.pathname)}`), `${found.name} says it only reads, and calls ${c.method} ${c.path}`)
  }
})

test('nothing is destroyed or published before confirm', async () => {
  const { tools } = service()
  const asking = tools.filter((t) => t.destructive).map((t) => t.name)
  for (const t of tools) if (/_(delete|clear|cancel|push|pull)$/.test(t.name)) assert.ok(asking.includes(t.name), `${t.name} asks first`)
  for (const n of ['run_publish', 'deploy_start', 'asset_sync', 'settings_set']) assert.ok(asking.includes(n), `${n} asks first`)
  for (const [, , cover] of ROUTES) {
    if (!asking.includes(cover.tool)) continue
    const { calls, tool } = service()
    const r = await tool(cover.tool).run(cover.args)
    assert.equal(r.done, false, cover.tool)
    assert.ok(r.would.length > 10 && r.next.includes('confirm: true'))
    assert.deepEqual(calls.filter((c) => c.method !== 'GET'), [], `${cover.tool} changed something before it was confirmed`)
  }
})

test('a secret goes neither in nor out', async () => {
  const { tool, calls } = service()
  for (const n of ['settings_set', 'asset_settings_set']) {
    await assert.rejects(tool(n).run({ values: { hidden: 'k' }, confirm: true }), /hidden is a secret/)
    await assert.rejects(tool(n).run({ values: { nonsense: 'k' }, confirm: true }), /no setting nonsense/)
  }
  assert.deepEqual(calls.filter((c) => c.method === 'PUT'), [])
})

test('a file goes up as its bytes, from one source', async () => {
  const { tool, calls } = service()
  await tool('asset_import').run({ id: 'x', url: 'https://example.com/my%20car.glb' })
  assert.equal(calls.at(-1).path, '/assetsvc/catalog/x/model/my%20car.glb')
  assert.equal(String(calls.at(-1).bytes), 'bytes')
  await tool('asset_import').run({ id: 'x', blender_output: 'car.glb' })
  assert.equal(String(calls.at(-1).bytes), 'picture')
  await assert.rejects(tool('asset_import').run({ id: 'x' }), /one of url or blender_output/)
})

test('a wrong argument is named, with what was expected', () => {
  const t = { name: 'demo', inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'which' }, n: { type: 'number' }, how: { type: 'string', enum: ['a', 'b'] } }, required: ['id'], additionalProperties: false } }
  assert.equal(refusal(t, { id: 'x', n: 1.5, how: 'a' }), null)
  const said = refusal(t, { n: '1', how: 'c', idd: 'x' })
  assert.match(said, /id is required \(which\)/)
  assert.match(said, /n should be a number, not string/)
  assert.match(said, /how should be one of a, b, not "c"/)
  assert.match(said, /there is no argument "idd"/)
  assert.match(said, /It takes: id, n, how\./)
  assert.deepEqual(problems([1, 'x'], { type: 'array', items: { type: 'number' } }, 'points'), ['points[1] should be a number, not string'])
})

test('asks runs at once when there is nothing to ask about', async () => {
  const t = asks({ name: 'd', description: 'x', inputSchema: { type: 'object', properties: {} }, run: async (a) => ({ ran: a }) }, () => 'do a thing', { when: (a) => !a.dryRun })
  assert.deepEqual(await t.run({ dryRun: true }), { ran: { dryRun: true } })
  assert.equal((await t.run({})).done, false)
  assert.deepEqual(await t.run({ confirm: true }), { ran: {} })
})
