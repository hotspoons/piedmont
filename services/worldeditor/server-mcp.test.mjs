// Does the service SURVIVE an MCP session?
//
// Everything else about MCP is tested against `mcp.mjs` directly, which is the right level for
// what a tool does — and it cannot see this class of bug at all, because the bug is in the
// contract between the route and the dispatcher that calls it.
//
// The dispatcher reads its handler's return value: `const r = await api(...); if (r !== undefined)
// return r`. A route that answers the request and then returns nothing therefore falls through to
// the static file server and the 404, both of which write to a response that has already ended —
// and Node does not make that recoverable. It throws ERR_HTTP_HEADERS_SENT out of a tick nobody
// is awaiting and the PROCESS EXITS.
//
// `notifications/initialized` is the second message of every MCP session and it is a notification,
// so it takes the one branch that answered with a bare `return`. The editor died on any client
// that got as far as saying hello.
//
// So this boots the real server and asserts it is still there afterwards. Nothing smaller would
// have caught it: the handler did exactly what it meant to do, and the damage was two frames up.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PORT = 8000 + Math.floor(Math.random() * 900)
const DATA = mkdtempSync(path.join(tmpdir(), 'we-mcp-'))

const child = spawn(process.execPath, [path.join(HERE, 'server.mjs')], {
  env: { ...process.env, PIEDMONT_EDITOR_DATA: DATA, PIEDMONT_EDITOR_PORT: String(PORT), PIEDMONT_EDITOR_RUNNER: 'local', PIEDMONT_EDITOR_ADMIN_PASSWORD: 'correct horse battery' },
  stdio: ['ignore', 'pipe', 'pipe'],
})
let stderr = ''
let stdout = ''
child.stdout.on('data', (b) => { stdout += b })
child.stderr.on('data', (b) => { stderr += b })
after(() => child.kill())

const base = `http://127.0.0.1:${PORT}`
async function up() {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`${base}/api/health`)).ok) return true
    } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 100))
  }
  return false
}

/** Read where an operator reads it: the volume. No route gives it to a stranger. */
const token = () => JSON.parse(readFileSync(path.join(DATA, 'agent', 'mcp-token.json'), 'utf8')).token

/** One JSON-RPC message. Returns the status, since a notification's 202 is the thing in question. */
async function rpc(msg, tok) {
  const r = await fetch(`${base}/api/agent/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) },
    body: JSON.stringify(msg),
  })
  const text = await r.text()
  return { status: r.status, body: text ? JSON.parse(text) : null }
}

test('the service survives the message every MCP client sends second', async () => {
  assert.ok(await up(), `the service did not start: ${stderr.slice(-400)}`)
  const tok = token()

  const hello = await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '0' } } }, tok)
  assert.equal(hello.status, 200)

  // THE MESSAGE THAT KILLED IT: no `id`, so no reply, so the 202 branch.
  const note = await rpc({ jsonrpc: '2.0', method: 'notifications/initialized' }, tok)
  assert.equal(note.status, 202, 'a notification is answered with 202 and no body')
  assert.equal(note.body, null, 'a notification has no reply')

  // AND THE POINT OF THE TEST: it is still running. Before the fix the process was already gone,
  // and this call failed to connect rather than returning anything at all.
  const list = await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, tok)
  assert.equal(list.status, 200, `the service died on the notification: ${stderr.slice(-400)}`)
  assert.ok(list.body.result.tools.length > 20, 'the tool list came back')
  assert.equal(child.exitCode, null, `the process exited with ${child.exitCode}: ${stderr.slice(-400)}`)
  assert.ok(!/ERR_HTTP_HEADERS_SENT/.test(stderr), `it wrote to a finished response:\n${stderr.slice(-600)}`)
})

test('a notification with no token is still refused, and does not take the service with it', async () => {
  assert.ok(await up())
  const bad = await rpc({ jsonrpc: '2.0', method: 'notifications/initialized' }, 'aat_wrong')
  assert.equal(bad.status, 401)
  assert.equal(child.exitCode, null)
})

/* ---- who may see the token, and who may replace it ---- */

const cfgUrl = `${base}/api/agent/mcp/config`
/** the person at the browser: a plain user, who is not shown the token, or the administrator */
let people = null
async function person(who) {
  people ??= (async () => {
    const login = async (username, password) => cookieOf(await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password }) }))
    const admin = await login('admin', 'correct horse battery')
    await fetch(`${base}/api/users`, { method: 'POST', headers: { cookie: admin, 'content-type': 'application/json' }, body: JSON.stringify({ username: 'mapper', password: 'staple battery horse' }) })
    return { admin, mapper: await login('mapper', 'staple battery horse') }
  })()
  return (await people)[who]
}
const signIn = async (tok, headers = {}) => fetch(`${base}/api/agent/mcp/session`, { method: 'POST', headers: { cookie: await person('mapper'), 'content-type': 'application/json', ...headers }, body: JSON.stringify({ token: tok }) })
const cookieOf = (r) => (r.headers.get('set-cookie') ?? '').split(';')[0]

test('a stranger never gets the token, by any route that knows it', async () => {
  assert.ok(await up())
  const tok = token()
  for (const headers of [{}, { Authorization: 'Bearer aat_wrong' }, { cookie: 'piedmont_editor_00000000=guess' }, { origin: base }, { 'sec-fetch-site': 'same-origin' }]) {
    const out = await fetch(cfgUrl, { headers })
    assert.equal(out.status, 401)
    assert.ok(!(await out.text()).includes(tok))
    // somebody who is signed in and is no administrator learns that there is one, and not what it is
    const r = await fetch(cfgUrl, { headers: { ...headers, cookie: `${await person('mapper')}; ${headers.cookie ?? ''}` } })
    const text = await r.text()
    assert.equal(r.status, 200)
    assert.ok(!text.includes(tok), `the token went to a caller with ${JSON.stringify(headers)}`)
    const { auth } = JSON.parse(text)
    assert.equal(auth.token, null)
    assert.equal(auth.authorised, false)
    assert.match(auth.where, /mcp-token\.json$/, 'it says where an operator reads it')
  }
  // and asking for the page earns nothing: no cookie is given out for free
  for (const p of ['/', '/world.html', '/api/agent/mcp/config']) assert.equal((await fetch(base + p)).headers.get('set-cookie'), null)
  const { url, servers } = await fetch(`${base}/api/agent/mcp`, { headers: { cookie: await person('mapper') } }).then((r) => r.json())
  assert.ok(!JSON.stringify({ url, servers }).includes(tok))
})

test('a stranger cannot replace the token or move the connection', async () => {
  const before = token()
  for (const body of ['{"token":""}', '{"token":"one-of-my-own-choosing"}', 'not json']) {
    const r = await fetch(cfgUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body })
    assert.equal(r.status, 401)
    assert.ok(!(await r.text()).includes(before))
  }
  assert.equal(token(), before, 'the file did not change')
  assert.equal((await fetch(`${base}/api/agent/mcp/claim`, { method: 'POST' })).status, 401)
})

test('a browser is signed in with the token, and only from the editor’s own page', async () => {
  const tok = token()
  const wrong = await signIn('aat_wrong')
  assert.equal(wrong.status, 401)
  assert.equal(wrong.headers.get('set-cookie'), null)
  assert.equal((await signIn(tok, { origin: 'https://elsewhere.example' })).status, 403)
  assert.equal((await signIn('')).status, 401)

  const ok = await signIn(tok, { origin: base })
  assert.equal(ok.status, 200)
  const set = ok.headers.get('set-cookie')
  assert.match(set, /HttpOnly/)
  assert.match(set, /SameSite=Strict/)
  assert.ok(!set.includes(tok), 'the cookie is not the token')
  const cookie = `${await person('mapper')}; ${cookieOf(ok)}`

  const mine = await fetch(cfgUrl, { headers: { cookie } }).then((r) => r.json())
  assert.equal(mine.auth.token, tok)
  // the same cookie, sent by a page on a neighbouring port or site
  for (const headers of [{ origin: 'http://127.0.0.1:1' }, { origin: 'null' }, { 'sec-fetch-site': 'same-site', origin: base }, { 'sec-fetch-site': 'cross-site' }]) {
    const c = await fetch(cfgUrl, { headers: { cookie, ...headers } }).then((r) => r.json())
    assert.equal(c.auth.token, null, JSON.stringify(headers))
  }
  // the cookie opens Settings and the bridge; the tools still take the bearer
  const tools = await fetch(`${base}/api/agent/mcp`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' })
  assert.equal(tools.status, 401)
  assert.equal((await fetch(cfgUrl, { headers: { Authorization: `Bearer ${tok}` } }).then((r) => r.json())).auth.token, tok)
})

test('the bridge socket takes a signed-in page and refuses the rest', async () => {
  const { WebSocket } = await import('ws')
  const dial = (headers) => new Promise((done) => {
    const ws = new WebSocket(`${base.replace('http', 'ws')}/api/agent/bridge`, { headers })
    ws.on('open', () => { ws.close(); done('open') })
    ws.on('error', (e) => done(String(e.message)))
  })
  const mapper = await person('mapper')
  const cookie = `${mapper}; ${cookieOf(await signIn(token()))}`
  assert.match(await dial({}), /401/)
  assert.match(await dial({ cookie: mapper, origin: base }), /401/, 'a user’s window is lent to agents only with the token')
  assert.match(await dial({ cookie, origin: 'https://elsewhere.example' }), /403/)
  assert.equal(await dial({ cookie: await person('admin'), origin: base }), 'open', 'an administrator’s needs nothing more')
  assert.equal(await dial({ cookie, origin: base }), 'open')
})

test('replacing the token signs in the browser that did it and signs out the others', async () => {
  const mapper = await person('mapper')
  const cookie = `${mapper}; ${cookieOf(await signIn(token()))}`
  const admin = await person('admin')
  const old = token()
  const { WebSocket } = await import('ws')
  const held = new WebSocket(`${base.replace('http', 'ws')}/api/agent/bridge`, { headers: { cookie } })
  await new Promise((go) => held.on('open', go))
  const dropped = new Promise((go) => held.on('close', go))
  const post = (c, tok) => fetch(cfgUrl, { method: 'POST', headers: { cookie: c, 'content-type': 'application/json' }, body: JSON.stringify({ token: tok }) })
  assert.equal((await post(cookie, '')).status, 403, 'a user cannot replace it, even one who has it')
  assert.equal((await post(admin, 'short')).status, 400, 'a token that could be guessed is refused')
  const r = await post(admin, '')
  assert.equal(r.status, 200)
  const next = (await r.json()).auth.token
  assert.equal(await dropped, 4401, 'a window attached with the old token is let go')
  assert.notEqual(next, old)
  assert.equal(token(), next)
  assert.equal((await fetch(cfgUrl, { headers: { cookie } }).then((x) => x.json())).auth.token, null)
  assert.equal((await fetch(cfgUrl, { headers: { cookie: `${mapper}; ${cookieOf(r)}` } }).then((x) => x.json())).auth.token, next)
  const out = await fetch(`${base}/api/agent/mcp/session`, { method: 'DELETE', headers: { cookie: mapper } })
  assert.match(out.headers.get('set-cookie'), /Max-Age=0/)
  assert.ok(!stderr.includes(next) && !stdout.includes(next) && !stdout.includes(old), 'nor is it in the log')
})

test('no other site may read the service', async () => {
  for (const p of ['/api/health', '/api/agent/mcp/config', '/api/worlds']) {
    const r = await fetch(base + p, { headers: { origin: 'https://elsewhere.example' } })
    assert.equal(r.headers.get('access-control-allow-origin'), null, p)
  }
  const pre = await fetch(`${base}/api/worlds`, { method: 'OPTIONS', headers: { origin: 'https://elsewhere.example', 'access-control-request-method': 'PUT' } })
  assert.equal(pre.headers.get('access-control-allow-origin'), null)
})
