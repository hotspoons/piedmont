// The real server with signing in on, and the asset service behind it, asked for everything by people who may
// not have it: every route by a stranger, files, sockets, streams, uploads, and what a published world opens.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import http from 'node:http'
import net from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { WebSocket } from 'ws'
import { FILES, ROUTES, SOCKETS } from './mcproutes.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const GOOD = 'correct horse battery'
const running = []
after(() => running.forEach((c) => c.kill()))

const freePort = () => new Promise((go) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => go(port)) }) })

/** one of the two services, on its own port and folder; `log()` is all it has said */
async function start(script, args, env, health) {
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(PIEDMONT_|ASSETSVC_)/.test(k)))
  const c = spawn(process.execPath, [script, ...args], { env: { ...inherited, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
  running.push(c)
  let said = ''
  c.stdout.on('data', (b) => { said += b })
  c.stderr.on('data', (b) => { said += b })
  for (let i = 0; i < 150 && c.exitCode === null; i++) {
    if (health && (await fetch(health).then((r) => r.ok, () => false))) break
    await new Promise((go) => setTimeout(go, 50))
  }
  return { child: c, log: () => said }
}

let base, data, app, port, editor, assets, assetsUrl, token, admin, mapper
const headersOf = (cookie, more = {}) => ({ ...(cookie ? { cookie } : {}), ...more })
const get = (p, cookie, more) => fetch(base + p, { redirect: 'manual', headers: headersOf(cookie, more) })
const send = (method, p, body, cookie, more) => fetch(base + p, { method, redirect: 'manual', headers: headersOf(cookie, { 'content-type': 'application/json', ...more }), body: JSON.stringify(body) })
const signIn = async (username, password) => (await send('POST', '/api/auth/login', { username, password })).headers.get('set-cookie').split(';')[0]

before(async () => {
  data = await mkdtemp(path.join(tmpdir(), 'we-authsrv-'))
  app = await mkdtemp(path.join(tmpdir(), 'we-app-'))
  await mkdir(path.join(app, 'assets'))
  for (const p of ['index', 'world', 'editor', 'login']) await writeFile(path.join(app, `${p}.html`), `<title>${p}</title>`)
  await writeFile(path.join(app, 'assets', 'main.js'), 'export {}')
  for (const slug of ['open-town', 'shut-town']) {
    await mkdir(path.join(data, 'sites', slug), { recursive: true })
    await writeFile(path.join(data, 'sites', slug, 'manifest.json'), JSON.stringify({ slug, ident: { name: slug } }))
    await writeFile(path.join(data, 'sites', slug, 'notes-private.json'), '{"private":true}')
  }
  const assetData = await mkdtemp(path.join(tmpdir(), 'as-authsrv-'))
  const ap = await freePort()
  assetsUrl = `http://127.0.0.1:${ap}`
  assets = await start(path.join(HERE, '../assetsvc/server.mjs'), [], { ASSETSVC_PORT: String(ap), ASSETSVC_HOST: '127.0.0.1', ASSETSVC_DATA: assetData }, `${assetsUrl}/health`)
  port = await freePort()
  base = `http://127.0.0.1:${port}`
  editor = await start(path.join(HERE, 'server.mjs'), ['--port', String(port), '--host', '127.0.0.1', '--data', data, '--app', app], {
    PIEDMONT_EDITOR_RUNNER: 'local', PIEDMONT_EDITOR_ADMIN_PASSWORD: GOOD, PIEDMONT_EDITOR_ASSETSVC: assetsUrl,
    PIEDMONT_EDITOR_ASSETSVC_KEY_FILE: path.join(assetData, 'service-key'), PIEDMONT_EDITOR_GEOFABRIK_URL: 'http://127.0.0.1:9/none', PIEDMONT_EDITOR_BASEMAP: 'off',
  }, `${base}/api/health`)
  assert.ok(existsSync(path.join(data, 'agent', 'mcp-token.json')), editor.log().slice(-1500))
  token = JSON.parse(readFileSync(path.join(data, 'agent', 'mcp-token.json'), 'utf8')).token
  admin = await signIn('admin', GOOD)
  const made = await send('POST', '/api/users', { username: 'mapper' }, admin).then((r) => r.json())
  mapper = await signIn('mapper', made.password)
})

/** a real address for a row of the table */
const example = (p) => p.replace(/:\w+/g, 'x').replace(/\*$/, 'x/y.json')

test('a stranger is refused at every route that is not for strangers', async (t) => {
  for (const [method, p, , who] of [...ROUTES, ...FILES]) {
    if (who === 'anyone' || p === '/*') continue
    for (const m of method === 'ANY' ? ['GET', 'POST'] : [method]) {
      const r = await fetch(base + example(p), { method: m, redirect: 'manual', ...(m === 'GET' ? {} : { headers: { 'content-type': 'application/json' }, body: '{}' }) })
      const page = p === '/' || p.endsWith('.html')
      assert.equal(r.status, page ? 302 : 401, `${m} ${p}`)
      if (page) assert.match(r.headers.get('location'), /^\/login\.html\?next=/)
      await r.arrayBuffer()
    }
  }
  t.diagnostic('and with rubbish for a session, a token or an inside word')
  for (const headers of [{ cookie: admin.replace(/=.*/, '=guess') }, { authorization: 'Bearer aat_guess' }, { authorization: 'Basic YWRtaW46YWRtaW4=' }, { 'x-piedmont-internal': 'guess', 'x-piedmont-subject': 'agent' }, { 'x-piedmont-internal': '', 'x-piedmont-subject': 'off' }]) {
    for (const p of ['/api/worlds', '/api/users', '/api/agent/mcp/config', '/assetsvc/jobs']) assert.equal((await get(p, null, headers)).status, 401, `${p} ${JSON.stringify(headers)}`)
  }
})

test('a user does what a user does, and an administrator’s work is refused', async () => {
  for (const [method, p, , who] of ROUTES) {
    if (who !== 'admin' && who !== 'person') continue
    const r = await send(method === 'GET' ? 'DELETE' : method, example(p), {}, null)
    await r.arrayBuffer()
    const mine = method === 'GET' ? await get(example(p), mapper) : await send(method, example(p), {}, mapper)
    assert.equal(mine.status, 403, `${method} ${p}`)
    await mine.arrayBuffer()
    if (who === 'person') {
      const agent = method === 'GET' ? await get(example(p), null, { authorization: `Bearer ${token}` }) : await send(method, example(p), {}, null, { authorization: `Bearer ${token}` })
      assert.equal(agent.status, 403, `an agent, ${method} ${p}`)
      await agent.arrayBuffer()
    }
  }
  assert.equal((await get('/api/worlds', mapper)).status, 200)
  assert.equal((await get('/world.html', mapper)).status, 200)
  assert.equal((await get('/api/users', admin)).status, 200)
  assert.equal((await get('/api/worlds', null, { authorization: `Bearer ${token}` })).status, 200, 'an agent with the token')
})

test('health tells a stranger that it is alive and nothing else', async () => {
  assert.deepEqual(await get('/api/health').then((r) => r.json()), { ok: true })
  assert.deepEqual(await fetch(`${assetsUrl}/health`).then((r) => r.json()), { ok: true })
})

/** a request exactly as written, which fetch would tidy up first */
const raw = (line, headers = '') => new Promise((done, fail) => {
  const s = net.connect(port, '127.0.0.1', () => s.write(`${line} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n${headers}\r\n`))
  let got = ''
  s.on('data', (b) => { got += b })
  s.on('end', () => done(got))
  s.on('error', fail)
  s.setTimeout(5000, () => s.destroy(new Error(`no answer to ${line}`)))
})

test('there is no other way to spell an address that gets past', async () => {
  const secret = /"private"|"sessions"|"users"|aat_|scrypt/
  for (const p of [
    '//api/worlds', '/api//worlds', '/./api/worlds', '/api/./worlds', '/x/../api/worlds', '/%61pi/worlds', '/api%2fworlds', '/API/worlds', '/api/worlds/', '/api/worlds%00', '/api/worlds;x', '/api\\worlds',
    '/sites/../auth/users.json', '/sites/%2e%2e/auth/users.json', '/sites/..%2fauth%2fusers.json', '/sites/shut-town/notes-private.json', '//sites/shut-town/notes-private.json', '/%73ites/shut-town/notes-private.json',
    '/..%2f..%2fauth/users.json', '/auth/users.json', '/agent/mcp-token.json', '/assets/..%2f..%2fauth/users.json', '/surfaces/../auth/users.json',
    '/levels/..%2fauth%2fusers.json', '/%zz', '/sites/%zz', '/api/worlds/%zz', '/api/programs/%2e%2e/%2e%2e/auth/users.json',
    'http://localhost/api/worlds', 'http://[/', '*', '//', '///', '/world.html/', '/world.html%20', '/World.html',
  ]) {
    for (const m of ['GET', 'HEAD', 'POST', 'BREW']) {
      const answer = await raw(`${m} ${p}`)
      assert.ok(!secret.test(answer), `${m} ${p}: ${answer.slice(0, 300)}`)
      assert.match(answer, /^HTTP\/1\.1 (3|4)\d\d/, `${m} ${p}: ${answer.slice(0, 100)}`)
    }
  }
  // the same as somebody signed in: the folder with the passwords is served to nobody
  for (const p of ['/sites/../auth/users.json', '/sites/..%2fauth%2fusers.json', '/sites/%2e%2e%2fauth/users.json', '/auth/users.json', '/assets/..%2fauth%2fusers.json', '/assets/..%2f..%2fauth%2fusers.json', '/surfaces/%2e%2e%2fauth%2fusers.json', '/api/programs/..%2f..%2fauth%2fusers.json', '/api/blender/outputs/..%2f..%2fauth%2fusers.json', '/api/levels/..%2fauth%2fusers']) {
    const answer = await raw(`GET ${p}`, `Cookie: ${admin}\r\n`)
    assert.ok(!secret.test(answer), `${p}: ${answer.slice(0, 300)}`)
  }
  assert.equal(editor.child.exitCode, null, 'and it is still running')
  assert.match(await raw('GET /api/health', 'X-Bad: \u0001\r\n'), /^HTTP\/1\.1 400/)
})

test('sockets are asked about like everything else', async () => {
  const dial = (p, headers) => new Promise((done) => {
    const ws = new WebSocket(`${base.replace('http', 'ws')}${p}`, { headers })
    ws.on('open', () => { done('open'); ws.close() })
    ws.on('error', (e) => done(Number(/(\d{3})/.exec(e.message)?.[1]) || e.message))
  })
  for (const [, p] of SOCKETS) {
    assert.equal(await dial(p, {}), 401, p)
    assert.equal(await dial(p, { cookie: admin, origin: 'https://elsewhere.example' }), 403, p)
    assert.notEqual(await dial(p, { cookie: mapper, origin: base }), 'open', p)
  }
  assert.equal(await dial('/api/agent/bridge', { cookie: admin, origin: base }), 'open')
  assert.equal(await dial('/api/agent/bridge', { authorization: `Bearer ${token}` }), 'open')
  for (const p of ['/', '/api/worlds', '/api/new-socket', '/api/agent/bridge/x']) assert.equal(await dial(p, { cookie: admin, origin: base }), 404, p)
})

test('a socket and a stream that were open close when the session ends', async () => {
  const cookie = await signIn('admin', GOOD)
  const ws = new WebSocket(`${base.replace('http', 'ws')}/api/agent/bridge`, { headers: { cookie, origin: base } })
  await new Promise((go) => ws.on('open', go))
  const gone = new Promise((go) => ws.on('close', go))
  const stream = await new Promise((go) => http.get(`${base}/api/rooms/test-room/events?peer=p1&name=a`, { headers: { cookie } }, go))
  const over = new Promise((go) => { stream.on('close', go); stream.on('error', () => {}); stream.resume() })
  const isStream = /event-stream/.test(stream.headers['content-type'] ?? '')
  assert.equal((await send('POST', '/api/auth/logout', {}, cookie)).status, 200)
  await gone
  if (isStream) await over
  else stream.destroy()
  assert.equal((await get('/api/worlds', cookie)).status, 401)
  assert.equal((await get('/api/worlds', admin)).status, 200, 'the other browser is still signed in')
})

test('an upload from a stranger is refused before it is read', async () => {
  const answer = await new Promise((done, fail) => {
    const r = http.request(`${base}/api/uploads/x`, { method: 'PUT', headers: { 'content-length': 1e9 } }, (res) => { done(res); res.resume() })
    r.on('error', fail)
    r.write('x'.repeat(1000))
  })
  assert.equal(answer.statusCode, 401)
  assert.equal(answer.headers.connection, 'close')
})

test('another site gets nothing done with somebody’s cookie', async () => {
  for (const more of [{ origin: 'https://elsewhere.example' }, { 'sec-fetch-site': 'cross-site' }]) {
    assert.equal((await send('PUT', '/api/levels/x', {}, admin, more)).status, 403)
    assert.equal((await send('POST', '/api/users', { username: 'eve', role: 'admin' }, admin, more)).status, 403)
    assert.equal((await send('PUT', '/sites/shut-town/authored.json', {}, admin, more)).status, 403)
    assert.equal((await send('DELETE', '/assetsvc/catalog/x', {}, admin, more)).status, 403)
  }
  assert.ok(!existsSync(path.join(data, 'sites', 'shut-town', 'authored.json')))
})

test('what somebody saved cannot run as the editor’s page', async () => {
  await writeFile(path.join(data, 'sites', 'shut-town', 'x.html'), '<script>alert(1)</script>')
  await writeFile(path.join(data, 'sites', 'shut-town', 'x.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
  for (const f of ['x.html', 'x.svg']) {
    const r = await get(`/sites/shut-town/${f}`, admin)
    assert.match(r.headers.get('content-security-policy') ?? '', /sandbox; default-src 'none'/, f)
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff')
  }
  const login = await get('/login.html')
  assert.equal(login.status, 200)
  assert.match(login.headers.get('content-security-policy'), /frame-ancestors 'none'/)
  assert.match((await get('/world.html', admin)).headers.get('content-security-policy'), /frame-ancestors 'self'/)
})

test('a world that was opened is read without a login, and only what a deploy would publish of it', async () => {
  assert.equal((await get('/index.html')).status, 302, 'nothing is open as it comes')
  assert.equal((await get('/sites/open-town/manifest.json')).status, 401)
  const put = await send('PUT', '/api/settings', { 'public.worlds': 'open-town' }, admin)
  assert.equal(put.status, 200, await put.text())
  assert.equal((await get('/index.html')).status, 200)
  assert.equal((await get('/sites/open-town/manifest.json')).status, 200)
  assert.equal((await get('/sites/shut-town/manifest.json')).status, 401)
  assert.equal((await get('/sites/open-town/no-such-file.json')).status, 401, 'missing and private look the same')
  const list = await get('/sites/index.json')
  if (list.status === 200) assert.ok(!(await list.text()).includes('shut-town'))
  for (const p of ['/api/worlds', '/api/programs', '/api/runs', '/assetsvc/jobs']) assert.equal((await get(p)).status, 401, p)
  assert.equal((await get('/world.html')).status, 302)
  await send('PUT', '/api/settings', { 'public.worlds': '' }, admin)
  assert.equal((await get('/sites/open-town/manifest.json')).status, 401, 'shut again at once')
})

test('an agent’s tools act for the agent, with the calls they make to the service itself', async () => {
  const call = async (name, args) => (await send('POST', '/api/agent/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, null, { authorization: `Bearer ${token}` })).json()
  const list = await call('world_list', {})
  assert.ok(!list.result.isError, JSON.stringify(list).slice(0, 400))
  assert.match(JSON.stringify(list), /open-town/)
  assert.equal((await send('POST', '/api/agent/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' }, admin)).status, 401, 'a cookie is not the token')
})

test('the asset library answers the editor and nobody else', async () => {
  for (const p of ['/catalog', '/jobs', '/settings', '/models']) assert.equal((await fetch(assetsUrl + p)).status, 401, p)
  assert.equal((await fetch(`${assetsUrl}/catalog`, { headers: { authorization: 'Bearer guess' } })).status, 401)
  assert.equal((await fetch(`${assetsUrl}/catalog/x`, { method: 'DELETE' })).status, 401)
  const through = await get('/assetsvc/catalog', mapper)
  assert.equal(through.status, 200, await through.text())
  const key = (await readFile(path.join(/ {2}key {7}(\S+)/.exec(assets.log())[1]), 'utf8')).trim()
  assert.ok(!assets.log().includes(key) && !editor.log().includes(key), 'and its key is in no log')
  assert.equal((await fetch(`${assetsUrl}/catalog`, { headers: { authorization: `Bearer ${key}` } })).status, 200)
  assert.equal((await fetch(assetsUrl, { headers: { origin: 'https://elsewhere.example' } })).headers.get('access-control-allow-origin'), null)
  // an address that is none does not stop it
  const s = net.connect(Number(new URL(assetsUrl).port), '127.0.0.1', () => s.end('GET http://[/ HTTP/1.1\r\nHost: [\r\n\r\n'))
  await new Promise((go) => s.on('close', go).resume())
  assert.equal(assets.child.exitCode, null)
})

test('nothing secret is in the log', () => {
  const log = editor.log()
  for (const secret of [GOOD, token, admin.split('=')[1], mapper.split('=')[1]]) assert.ok(!log.includes(secret))
})

test('a restart keeps people signed in, and a switched-off login is refused off loopback', async () => {
  const off = { PIEDMONT_EDITOR_AUTH: 'off', PIEDMONT_EDITOR_RUNNER: 'local', PIEDMONT_EDITOR_GEOFABRIK_URL: 'http://127.0.0.1:9/none' }
  const d = await mkdtemp(path.join(tmpdir(), 'we-off-'))
  const open = await start(path.join(HERE, 'server.mjs'), ['--port', String(await freePort()), '--data', d], off)
  assert.equal(open.child.exitCode, 1)
  assert.match(open.log(), /only for a developer/)
  const assetsOpen = await start(path.join(HERE, '../assetsvc/server.mjs'), [], { ASSETSVC_AUTH: 'off', ASSETSVC_HOST: '0.0.0.0', ASSETSVC_PORT: String(await freePort()), ASSETSVC_DATA: d })
  assert.equal(assetsOpen.child.exitCode, 1)

  const p = await freePort()
  const mine = await start(path.join(HERE, 'server.mjs'), ['--port', String(p), '--host', '127.0.0.1', '--data', d], off, `http://127.0.0.1:${p}/api/health`)
  assert.equal((await fetch(`http://127.0.0.1:${p}/api/worlds`)).status, 200)
  assert.equal((await fetch(`http://127.0.0.1:${p}/api/worlds`, { method: 'POST', headers: { origin: 'https://elsewhere.example' } })).status, 403)
  mine.child.kill()

  editor.child.kill('SIGTERM')
  await new Promise((go) => (editor.child.exitCode === null ? editor.child.on('exit', go) : go()))
  editor = await start(path.join(HERE, 'server.mjs'), ['--port', String(port), '--host', '127.0.0.1', '--data', data, '--app', app], { PIEDMONT_EDITOR_RUNNER: 'local', PIEDMONT_EDITOR_GEOFABRIK_URL: 'http://127.0.0.1:9/none' }, `${base}/api/health`)
  assert.equal((await get('/api/worlds', admin)).status, 200)
})
