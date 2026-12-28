// Signing in, below the server: the users, the rules, the limits, and a false identity provider sent through
// the seam where OIDC will go. The server itself is in auth-server.test.mjs.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import http from 'node:http'
import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { WHO, decide, isLoopback } from './access.mjs'
import { Auth, IDLE_MS, LONGEST_MS, Tries, safeNext } from './auth.mjs'
import { readRoleMap, roleFor } from './identity.mjs'
import { ruleFor } from './mcproutes.mjs'
import { Published } from './published.mjs'
import { Users, makePassword, passwordMatches, weak } from './users.mjs'

const dir = () => mkdtemp(path.join(tmpdir(), 'we-auth-'))
const GOOD = 'correct horse battery'
const OTHER = 'staple battery horse'
const silent = () => {}

/* ---- users ---- */

test('a password is kept as a salted hash that only this user can read', async () => {
  const d = await dir()
  const users = await new Users(d).init()
  const a = await users.add({ username: ' Rich ', password: GOOD, role: 'admin' })
  const b = await users.add({ username: 'mapper', password: GOOD })
  assert.equal(a.username, 'rich')
  const text = await readFile(users.file, 'utf8')
  assert.ok(!text.includes(GOOD))
  assert.notEqual(a.password.hash, b.password.hash, 'the same password, salted apart')
  assert.equal((await stat(users.file)).mode & 0o777, 0o600)
  assert.equal((await stat(users.dir)).mode & 0o777, 0o700)
  assert.equal(await readFile(path.join(users.dir, '.gitignore'), 'utf8'), '*\n')
  assert.ok(await passwordMatches(GOOD, a.password))
  assert.ok(!(await passwordMatches(OTHER, a.password)))
  assert.ok(!(await passwordMatches('', undefined)), 'nobody has no password')
  assert.ok(!JSON.stringify(users.list()).includes(a.password.hash), 'nor does a list show it')
})

test('a weak password, a bad name and a second of a name are refused', async () => {
  const users = await new Users(await dir()).init()
  for (const p of ['', 'short', 'aaaaaaaaaaaaaaaa', 'x'.repeat(300), undefined, 7]) assert.ok(weak(p), String(p))
  assert.ok(weak('administrator', 'administrator'))
  assert.equal(weak(makePassword()), null)
  assert.equal(weak('admin', 'admin', 1), null)
  assert.ok(weak('', 'admin', 1))
  for (const username of ['', '../x', 'a b', '<script>', '__proto__', 'x'.repeat(65)]) await assert.rejects(users.add({ username, password: GOOD }), /user name/, username)
  await users.add({ username: 'one', password: GOOD })
  await assert.rejects(users.add({ username: 'ONE', password: GOOD }), /already/)
  await assert.rejects(users.add({ username: 'two', password: GOOD, role: 'owner' }), /role/)
})

test('the last administrator cannot be removed, demoted or switched off', async () => {
  const users = await new Users(await dir()).init()
  const a = await users.add({ username: 'a', password: GOOD, role: 'admin' })
  await users.add({ username: 'b', password: GOOD })
  for (const go of [() => users.remove(a.id), () => users.update(a.id, { role: 'user' }), () => users.update(a.id, { disabled: true })]) await assert.rejects(go(), /last administrator/)
  assert.equal(users.byId(a.id).role, 'admin')
})

test('two people with one setup link make one account', async () => {
  const d = await dir()
  const [x, y] = [await new Users(d).init(), await new Users(d).init()]
  const made = await Promise.allSettled([x.add({ username: 'x', password: GOOD, role: 'admin' }, { only: true }), y.add({ username: 'y', password: GOOD, role: 'admin' }, { only: true })])
  assert.equal(made.filter((r) => r.status === 'fulfilled').length, 1)
  assert.equal(x.list().length, 1)
})

test('many changes at once from two processes’ worth of stores lose nothing', async () => {
  const d = await dir()
  const [x, y] = [await new Users(d).init(), await new Users(d).init()]
  await Promise.all(Array.from({ length: 8 }, (_, i) => (i % 2 ? x : y).add({ username: `u${i}`, password: GOOD })))
  assert.equal(x.list().length, 8)
  assert.equal(y.list().length, 8)
})

test('a list of users that cannot be read lets nobody in, and is never taken for an empty one', async () => {
  const d = await dir()
  const users = await new Users(d).init()
  await users.add({ username: 'a', password: GOOD, role: 'admin' })
  await writeFile(users.file, '{ "users": ')
  assert.throws(() => users.empty, { status: 503 })
  assert.throws(() => users.byName('a'), { status: 503 })
  await assert.rejects(new Users(d).init(), (e) => e.detail.includes(users.file) && !e.message.includes(d))
})

test('the command makes the first administrator, takes the password from its input, and never prints it', async () => {
  const d = await dir()
  const cli = (args, input) => new Promise((done) => {
    const c = execFile(process.execPath, [fileURLToPath(new URL('./usercli.mjs', import.meta.url)), ...args, '--data', d], (e, out, err) => done({ code: e?.code ?? 0, out, err }))
    c.stdin.end(input ?? '')
  })
  const added = await cli(['add', 'rich'], `${GOOD}\n`)
  assert.equal(added.code, 0, added.err)
  assert.match(added.out, /rich, admin/, 'the first one is an administrator, or nobody could be')
  assert.ok(!added.out.includes(GOOD))
  const made = await cli(['add', 'mapper', '--make'])
  const password = /password: (\S+)/.exec(made.out)[1]
  const users = await new Users(d).init()
  assert.equal(users.byName('mapper').role, 'user')
  assert.ok(await passwordMatches(password, users.byName('mapper').password))
  assert.equal((await cli(['add', 'weak'], 'short\n')).code, 1)
  assert.match((await cli(['remove', 'rich'])).err, /last administrator/)
  assert.match((await cli(['list', '--data', path.join(d, 'nowhere')])).err, /no data directory/)
})

/* ---- the rules ---- */

const req = (method = 'GET', headers = {}) => ({ method, headers: { host: 'editor.example', ...headers }, socket: {} })
const url = new URL('http://localhost/api/x')
const ADMIN = { kind: 'user', role: 'admin', ambient: true }
const USER = { kind: 'user', role: 'user', ambient: true }
const AGENT = { kind: 'agent', role: 'admin', ambient: false }

test('what each word lets in', () => {
  const said = (who, caller, r = req()) => { const d = decide(who, caller, r, { env: {}, url, mcp: { check: () => ({ ok: false, why: 'no' }), checkPage: () => ({ ok: false, why: 'no' }) } }); return d.ok ? (d.published ? 'published' : 'yes') : d.status }
  const table = {
    //        stranger     user    admin   agent
    anyone: ['yes', 'yes', 'yes', 'yes'],
    player: ['published', 'yes', 'yes', 'yes'],
    user: [401, 'yes', 'yes', 'yes'],
    admin: [401, 403, 'yes', 'yes'],
    person: [401, 403, 'yes', 403],
    self: [401, 'yes', 'yes', 403],
    agent: [401, 401, 401, 401],
    window: [401, 401, 'yes', 'yes'],
  }
  assert.deepEqual(Object.keys(table).sort(), Object.keys(WHO).sort())
  for (const [who, want] of Object.entries(table)) assert.deepEqual([null, USER, ADMIN, AGENT].map((c) => said(who, c)), want, who)
  // closed by default, for the administrator too
  for (const who of [undefined, '', 'anybody', 'constructor', '__proto__', 'toString']) assert.equal(said(who, ADMIN), 403, String(who))
})

test('another site cannot act with somebody’s cookie', () => {
  const ask = (caller, r, upgrade = false) => decide('user', caller, r, { env: {}, url, upgrade }).ok
  for (const headers of [{ origin: 'https://elsewhere.example' }, { origin: 'null' }, { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site', origin: 'http://editor.example' }, { origin: 'http://editor.example:81' }]) {
    for (const m of ['POST', 'PUT', 'PATCH', 'DELETE']) assert.equal(ask(USER, req(m, headers)), false, `${m} ${JSON.stringify(headers)}`)
    assert.equal(ask(USER, req('GET', headers), true), false, 'nor open a socket')
    assert.equal(ask(AGENT, req('POST', headers)), true, 'a bearer is no cookie')
    assert.equal(decide('anyone', null, req('POST', headers), { env: {}, url }).ok, false, 'nor sign a visitor in')
  }
  assert.equal(ask(USER, req('POST', { origin: 'http://editor.example' })), true)
  assert.equal(ask(USER, req('POST', { origin: 'https://maps.example', 'x-forwarded-host': 'maps.example' })), true, 'behind a proxy')
})

test('signing in can be switched off on loopback and nowhere else', () => {
  const make = (host, v = 'off') => new Auth({ dataDir: '/nowhere', env: { PIEDMONT_EDITOR_AUTH: v }, host })
  for (const h of ['0.0.0.0', '::', '', '10.0.0.4', 'editor.example', '127.0.0.1.example.com', undefined]) assert.throws(() => make(h), /only for a developer/, String(h))
  for (const h of ['127.0.0.1', 'localhost', '::1']) assert.equal(make(h).off, true)
  assert.throws(() => make('127.0.0.1', 'no'), /on or off/, 'a typing mistake is not an answer')
  assert.equal(make('0.0.0.0', 'on').off, false)
  assert.ok(!isLoopback('localhost.example.com'))
  // and a page elsewhere, or a name made to point here, does not get in through the developer's browser
  const caller = make('127.0.0.1').caller(req(), null)
  const ask = (r) => decide('admin', caller, r, { env: {}, url }).ok
  assert.equal(ask(req('GET', { host: 'localhost:8780' })), true)
  assert.equal(ask(req('GET', { host: '[::1]:8780' })), true)
  assert.equal(ask(req('GET', { host: 'rebound.example:8780' })), false)
  assert.equal(ask(req('GET', { host: 'localhost:8780', 'x-forwarded-for': '10.0.0.9' })), false)
  assert.equal(ask(req('POST', { host: 'localhost:8780', origin: 'https://elsewhere.example' })), false)
})

test('where to go afterwards is a page of this editor', () => {
  for (const ok of ['/world.html', '/editor.html?site=x#a', '/']) assert.equal(safeNext(ok), ok)
  for (const no of ['https://elsewhere.example', '//elsewhere.example', '/\\elsewhere.example', '/\t/elsewhere.example', '/.//elsewhere.example', 'javascript:alert(1)', '/api/auth/logout', '/x/../api/runs', '/assetsvc/jobs', null, 5, `/${'x'.repeat(3000)}`]) assert.equal(safeNext(no), '/world.html', String(no).slice(0, 40))
})

test('tries run out, double, and are forgotten', () => {
  let now = 1e6
  const t = new Tries(() => now)
  const limit = { free: 3, longest: 60_000 }
  assert.deepEqual([1, 2, 3].map(() => t.take('k', limit)), [0, 0, 0])
  assert.equal(t.take('k', limit), 1)
  now += 1000
  assert.equal(t.take('k', limit), 0)
  assert.equal(t.take('k', limit), 2)
  assert.equal(t.take('other', limit), 0)
  for (let i = 0; i < 12; i++) { now += 60_000; t.take('k', limit) }
  assert.equal(t.take('k', limit), 60, 'and never longer than the longest')
  now += 3600e3 + 60_001
  assert.equal(t.take('k', limit), 0)
})

test('what claims are worth is configuration, and a mistake in it stops the service', () => {
  const map = readRoleMap('{"corp":{"claim":"realm.roles","admin":["boss"],"user":["maps"]}}').corp
  assert.equal(roleFor(map, { realm: { roles: ['maps', 'boss'] } }), 'admin')
  assert.equal(roleFor(map, { realm: { roles: 'maps' } }), 'user')
  for (const claims of [{ realm: { roles: ['other'] } }, {}, null, undefined, { realm: { roles: [['boss']] } }, { realm: 'boss' }]) assert.equal(roleFor(map, claims), null)
  assert.equal(roleFor(undefined, { realm: { roles: ['boss'] } }), null, 'a provider nobody mapped lets nobody in')
  assert.equal(roleFor({ claim: 'x', default: 'user' }, {}), 'user')
  for (const no of ['{', '{"c":{}}', '{"c":{"claim":"x","admin":"boss"}}', '{"c":{"claim":"x","admin":["*"]}}', '{"c":{"claim":"x","default":"admin"}}', '{"c":{"claim":"x","admins":["a"]}}']) assert.throws(() => readRoleMap(no), /AUTH_ROLES/, no)
})

/* ---- published worlds ---- */

test('a stranger reads what is on the list of a deploy for the open worlds, and no more', async () => {
  let setting = ''
  const asked = []
  const p = new Published({ setting: () => setting, baked: async () => ['one', 'two'], log: silent, plan: async (w) => { asked.push(w); return { problems: [], objects: w.map((s) => ({ key: `sites/${s}/manifest.json`, file: s })) } } })
  assert.equal(await p.find('/sites/one/manifest.json'), null, 'none until one is named')
  setting = 'one, three'
  p.forget()
  assert.equal((await p.find('/sites/one/manifest.json')).file, 'one')
  assert.equal(await p.find('/sites/two/manifest.json'), null)
  assert.equal(await p.find('/sites/one/authored.json'), null)
  for (const odd of ['/sites/one/../two/manifest.json', '/sites/one%2f..%2ftwo/manifest.json', '/sites/%zz']) assert.equal(await p.find(odd), null)
  assert.deepEqual(asked, [['one']], 'a world that is not baked is not asked about')
  setting = ''
  p.forget()
  assert.equal(await p.find('/sites/one/manifest.json'), null, 'closed again at once')
})

/* ---- a small server around it, with a false provider elsewhere ---- */

const servers = []
after(() => servers.forEach((s) => s.close()))

/** Everything server.mjs does with a request before a handler sees it, and nothing behind it. */
async function editor({ ways = [], env = {}, host = '0.0.0.0', now, dataDir } = {}) {
  const log = []
  const auth = new Auth({ dataDir: dataDir ?? (await dir()), env, host, ways, log: (l) => log.push(l), now })
  const notes = await auth.init()
  const server = http.createServer(async (rq, res) => {
    const u = new URL(rq.url, 'http://localhost')
    const seg = u.pathname.split('/').filter(Boolean).slice(1)
    const rule = ruleFor(rq.method, u.pathname)
    const caller = auth.caller(rq, null)
    const may = decide(rule?.who, caller, rq, { env, url: u })
    if (may.ok && ['auth', 'users'].includes(seg[0])) return auth.handle(rq, res, seg, u, caller)
    res.writeHead(may.ok ? 200 : may.status).end('{}')
  })
  servers.push(server)
  await new Promise((go) => server.listen(0, '127.0.0.1', go))
  const base = `http://127.0.0.1:${server.address().port}`
  /** a browser: it keeps its cookies and follows nothing by itself */
  const browser = (extra = {}) => {
    const jar = new Map()
    const call = async (method, p, body, headers = {}) => {
      const r = await fetch(base + p, { method, redirect: 'manual', headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...extra, ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) })
      for (const c of r.headers.getSetCookie()) {
        const [, k, v, rest] = /^([^=]+)=([^;]*)(.*)$/.exec(c)
        if (/Max-Age=0(;|$)/.test(rest)) jar.delete(k)
        else jar.set(k, v)
      }
      const text = await r.text()
      return { status: r.status, headers: r.headers, body: text ? JSON.parse(text) : null, set: r.headers.getSetCookie() }
    }
    return { jar, call, get: (p, h) => call('GET', p, undefined, h), post: (p, b = {}, h) => call('POST', p, b, h) }
  }
  return { auth, base, log, notes, browser }
}

/** Another site that knows people. It answers as OIDC would, without the network or the keys. */
function falseProvider(people) {
  const codes = new Map()
  return {
    id: 'corp',
    kind: 'redirect',
    label: 'Corporate account',
    async start({ callbackUrl, state, nonce, challenge }) {
      this.last = { callbackUrl, state, nonce, challenge }
      return `https://id.example/authorize?${new URLSearchParams({ redirect_uri: callbackUrl, state })}`
    },
    /** the person signs in there: what the provider then sends the browser back with */
    approve(who) {
      const code = `code-${codes.size}`
      codes.set(code, { who, ...this.last })
      return `/api/auth/corp/callback?${new URLSearchParams({ code, state: this.last.state })}`
    },
    async finish({ callbackUrl, params, nonce, verifier }) {
      const { createHash } = await import('node:crypto')
      const c = codes.get(params.get('code'))
      codes.delete(params.get('code'))
      if (!c) throw new Error('no such code')
      if (c.callbackUrl !== callbackUrl || c.nonce !== nonce) throw new Error('another sign-in')
      if (createHash('sha256').update(verifier).digest('base64url') !== c.challenge) throw new Error('the verifier does not fit')
      return people[c.who]
    },
  }
}
const ROLES_ENV = JSON.stringify({ corp: { claim: 'groups', admin: ['map-admins'], user: ['map-makers'] } })

test('a provider elsewhere: out, back, a role from the claims, and the page that was asked for', async () => {
  const people = {
    ann: { subject: 'sub-ann', username: 'Ann Example', claims: { groups: ['map-makers'] } },
    eve: { subject: 'sub-eve', username: 'eve', claims: { groups: ['sales'] } },
  }
  const corp = falseProvider(people)
  const { auth, browser, log } = await editor({ ways: [corp], env: { PIEDMONT_EDITOR_AUTH_ROLES: ROLES_ENV } })
  const local = await auth.users.add({ username: 'ann-example', password: GOOD, role: 'admin' })
  const b = browser()
  assert.deepEqual((await b.get('/api/auth')).body.providers, [{ id: 'corp', label: 'Corporate account' }])

  const out = await b.get('/api/auth/corp/start?next=%2Feditor.html%3Fsite%3Dx')
  assert.equal(out.status, 302)
  assert.match(out.headers.get('location'), /^https:\/\/id\.example\/authorize/)
  assert.match(out.set[0], /HttpOnly; SameSite=Lax/)
  const way = corp.approve('ann')
  const back = await b.get(way, { 'sec-fetch-site': 'cross-site' })
  assert.equal(back.headers.get('location'), '/editor.html?site=x')
  const me = (await b.get('/api/auth')).body.user
  assert.equal(me.role, 'user')
  assert.equal(me.provider, 'corp')
  assert.equal(me.username, 'ann-example-2', 'a name that is taken stays whose it was')
  assert.notEqual(me.id, local.id)
  assert.equal(auth.users.byIdentity('corp', 'sub-ann').id, me.id)
  assert.equal((await b.post('/api/auth/password', { current: GOOD, password: OTHER })).status, 409, 'there is no password here to change')

  // the same answer a second time, and in a browser that did not ask
  assert.equal((await b.get(way)).headers.get('location'), '/login.html?error=again')
  const victim = browser()
  await b.get('/api/auth/corp/start')
  assert.equal((await victim.get(corp.approve('ann'))).headers.get('location'), '/login.html?error=again', 'nobody is signed in with a link somebody sends them')
  assert.equal((await victim.get('/api/auth')).body.signedIn, false)
  // a state of one's own, and none
  const c = browser()
  for (const q of ['code=x', 'code=x&state=guess', '']) {
    await c.get('/api/auth/corp/start')
    assert.equal((await c.get(`/api/auth/corp/callback?${q}`)).headers.get('location'), '/login.html?error=again')
  }
  // the provider said no, and its words are not repeated
  await c.get('/api/auth/corp/start')
  assert.equal((await c.get(`/api/auth/corp/callback?error=denied&error_description=%3Cscript%3E&state=${corp.last.state}`)).headers.get('location'), '/login.html?error=refused')
  await c.get('/api/auth/corp/start')
  assert.equal((await c.get(`/api/auth/corp/callback?code=nonsense&state=${corp.last.state}`)).headers.get('location'), '/login.html?error=refused')

  // somebody real with nothing to do here
  await c.get('/api/auth/corp/start')
  assert.equal((await c.get(corp.approve('eve'))).headers.get('location'), '/login.html?error=uninvited')
  assert.equal(auth.users.byIdentity('corp', 'sub-eve'), null)

  // a new role over there is a new role here at the next sign-in, and the older sessions end
  people.ann.claims.groups = ['map-admins']
  await c.get('/api/auth/corp/start')
  await c.get(corp.approve('ann'))
  assert.equal((await c.get('/api/auth')).body.user.role, 'admin')
  assert.equal((await b.get('/api/auth')).body.signedIn, false)
  // switched off here is off, whatever they say there
  await auth.users.update(me.id, { disabled: true })
  await c.get('/api/auth/corp/start')
  assert.equal((await c.get(corp.approve('ann'))).headers.get('location'), '/login.html?error=uninvited')
  assert.equal((await c.get('/api/auth/nobody/start')).status, 404)
  assert.ok(!log.join('\n').includes('sub-ann'))
})

test('an identity provider nobody gave a role to lets nobody in', async () => {
  const corp = falseProvider({ ann: { subject: 's', username: 'ann', claims: { groups: ['map-admins'] } } })
  const { browser } = await editor({ ways: [corp] })
  const b = browser()
  await b.get('/api/auth/corp/start')
  assert.equal((await b.get(corp.approve('ann'))).headers.get('location'), '/login.html?error=uninvited')
})

test('the setup link works once, and only with the link', async () => {
  const { auth, browser } = await editor()
  const token = auth.setupLink('').split('#setup=')[1]
  const b = browser()
  assert.equal((await b.get('/api/auth')).body.setup, true)
  assert.equal((await b.post('/api/auth/setup', { token: 'guess', username: 'eve', password: GOOD })).status, 403)
  assert.equal((await b.post('/api/auth/setup', { token, username: 'rich', password: 'short' })).status, 400)
  assert.equal((await b.post('/api/auth/setup', { token, username: 'rich', password: GOOD }, { origin: 'https://elsewhere.example' })).status, 403)
  const ok = await b.post('/api/auth/setup', { token, username: 'rich', password: GOOD })
  assert.equal(ok.status, 201)
  assert.equal(ok.body.user.role, 'admin')
  assert.equal((await b.get('/api/auth')).body.signedIn, true)
  assert.ok((await b.get('/api/users')).body.users[0].lastLogin, 'the list of users says that they were here')
  assert.equal((await browser().post('/api/auth/setup', { token, username: 'eve', password: GOOD })).status, 403)
  assert.equal(auth.setupLink(''), null)
})

test('the password in the environment makes the first administrator and never changes a later one', async () => {
  const d = await dir()
  const env = { PIEDMONT_EDITOR_ADMIN_PASSWORD: GOOD, PIEDMONT_EDITOR_ADMIN_USER: 'rich' }
  const one = await editor({ env, dataDir: d })
  assert.ok(!one.notes.join().includes(GOOD))
  assert.equal(one.auth.setupLink(''), null)
  const two = await editor({ env: { ...env, PIEDMONT_EDITOR_ADMIN_PASSWORD: OTHER }, dataDir: d })
  assert.equal((await two.browser().post('/api/auth/login', { username: 'rich', password: OTHER })).status, 401)
  assert.equal((await two.browser().post('/api/auth/login', { username: 'rich', password: GOOD })).status, 200)
  const weakOne = await editor({ env: { PIEDMONT_EDITOR_ADMIN_PASSWORD: 'admin' } })
  assert.match(weakOne.notes.join(), /was not used/)
  assert.ok(weakOne.auth.setupLink(''), 'and there is still a way in')
})

test('a session is a new secret each time, kept as a hash, and ends when it should', async () => {
  let now = Date.now()
  const { auth, browser } = await editor({ now: () => now })
  await auth.users.add({ username: 'rich', password: GOOD, role: 'admin' })
  const b = browser()
  const name = `piedmont_session_${auth.users.instance}`
  b.jar.set(name, 'planted')
  const r = await b.post('/api/auth/login', { username: 'Rich', password: GOOD })
  assert.equal(r.status, 200)
  assert.match(r.set[0], /; Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+$/)
  const id = b.jar.get(name)
  assert.notEqual(id, 'planted')
  assert.ok(id.length >= 43)
  await auth.flush()
  const kept = await readFile(auth.file, 'utf8')
  assert.ok(!kept.includes(id), 'a copy of the file signs nobody in')
  assert.equal((await stat(auth.file)).mode & 0o777, 0o600)

  // behind TLS the cookie is Secure and tied to this host
  const tls = await browser({ 'x-forwarded-proto': 'https' }).post('/api/auth/login', { username: 'rich', password: GOOD })
  assert.match(tls.set[0], /^__Host-piedmont_session_\w+=.*; Secure$/)

  // left alone it runs out; used, it lasts until the longest
  now += IDLE_MS - 1
  assert.equal((await b.get('/api/auth')).body.signedIn, true)
  now += IDLE_MS + 1
  assert.equal((await b.get('/api/auth')).body.signedIn, false)
  await b.post('/api/auth/login', { username: 'rich', password: GOOD })
  const began = now
  while (now + IDLE_MS / 2 < began + LONGEST_MS) {
    now += IDLE_MS / 2
    assert.equal((await b.get('/api/auth')).body.signedIn, true)
  }
  now += IDLE_MS / 2
  assert.equal((await b.get('/api/auth')).body.signedIn, false)

  // out is out, for a copy of the cookie as well
  await b.post('/api/auth/login', { username: 'rich', password: GOOD })
  const copy = browser()
  for (const [k, v] of b.jar) copy.jar.set(k, v)
  assert.equal((await copy.get('/api/auth')).body.signedIn, true)
  await b.post('/api/auth/logout')
  assert.equal((await copy.get('/api/auth')).body.signedIn, false)
})

test('a new password, a new role and being switched off end the sessions that were open', async () => {
  const { auth, browser } = await editor()
  const boss = browser()
  await auth.users.add({ username: 'boss', password: GOOD, role: 'admin' })
  await boss.post('/api/auth/login', { username: 'boss', password: GOOD })
  const made = await boss.post('/api/users', { username: 'ann' })
  assert.equal(made.status, 201)
  assert.equal(weak(made.body.password), null)
  assert.ok(!('password' in made.body.user))
  const one = browser()
  const two = browser()
  const signIn = (b, password) => b.post('/api/auth/login', { username: 'ann', password })
  await signIn(one, made.body.password)
  await signIn(two, made.body.password)
  assert.equal((await one.get('/api/users')).status, 403)
  assert.equal((await one.post('/api/users', { username: 'x', role: 'admin' })).status, 403)

  assert.equal((await one.post('/api/auth/password', { current: 'wrong wrong wrong', password: OTHER })).status, 403)
  assert.equal((await one.post('/api/auth/password', { password: OTHER })).status, 403)
  assert.equal((await one.post('/api/auth/password', { current: made.body.password, password: 'short' })).body.field, 'password')
  assert.equal((await one.post('/api/auth/password', { current: made.body.password, password: OTHER })).status, 200)
  assert.equal((await one.get('/api/auth')).body.signedIn, true, 'who changed it stays')
  assert.equal((await two.get('/api/auth')).body.signedIn, false, 'everybody else goes')

  const at = `/api/users/${made.body.user.id}`
  await boss.call('PUT', at, { role: 'admin' })
  assert.equal((await one.get('/api/auth')).body.signedIn, false)
  await signIn(one, OTHER)
  await boss.call('PUT', at, { disabled: true })
  assert.equal((await one.get('/api/auth')).body.signedIn, false)
  assert.equal((await signIn(one, OTHER)).status, 401, 'and it says no more than for a wrong password')
  await boss.call('PUT', at, { disabled: false })
  await signIn(one, OTHER)
  assert.equal((await boss.call('DELETE', at)).status, 200)
  assert.equal((await one.get('/api/auth')).body.signedIn, false)
})

test('guessing runs out, also when all the guesses come at once, and does not lock the owner out', async () => {
  const { auth, browser, log } = await editor({ env: { PIEDMONT_EDITOR_TRUST_PROXY: '1' } })
  await auth.users.add({ username: 'rich', password: GOOD, role: 'admin' })
  const from = (a) => browser({ 'x-forwarded-for': `1.1.1.1, ${a}` })
  const guesses = await Promise.all(Array.from({ length: 20 }, (_, i) => from('10.0.0.1').post('/api/auth/login', { username: 'rich', password: `guess number ${i}` })))
  assert.equal(guesses.filter((r) => r.status === 401).length, 5)
  const no = guesses.find((r) => r.status === 429)
  assert.ok(Number(no.headers.get('retry-after')) >= 1)
  assert.equal((await from('10.0.0.1').post('/api/auth/login', { username: 'rich', password: GOOD })).status, 429, 'the right one too, or the wait would tell')
  assert.equal((await from('10.0.0.2').post('/api/auth/login', { username: 'rich', password: GOOD })).status, 200)
  // an address made up in front of the real one is not believed
  assert.equal((await browser({ 'x-forwarded-for': '9.9.9.9, 10.0.0.1' }).post('/api/auth/login', { username: 'rich', password: GOOD })).status, 429)
  // the same for a name nobody has, so the limit does not say who exists
  const nobody = await Promise.all(Array.from({ length: 8 }, () => from('10.0.0.3').post('/api/auth/login', { username: 'nobody', password: GOOD })))
  assert.equal(nobody.filter((r) => r.status === 401).length, 5)
  assert.equal(nobody.find((r) => r.status === 401).body.error, guesses.find((r) => r.status === 401).body.error)
  // what was typed is in no log: people type a password where the name goes
  await from('10.0.0.4').post('/api/auth/login', { username: 'my secret typed in the wrong box', password: 'x' })
  assert.ok(!log.join('\n').includes('my secret') && !log.join('\n').includes('guess number') && !log.join('\n').includes(GOOD))
})

test('a body that is not what it should be is refused', async () => {
  const { auth, browser } = await editor()
  await auth.users.add({ username: 'rich', password: GOOD, role: 'admin' })
  const b = browser()
  const send = (body, type = 'application/json') => b.call('POST', '/api/auth/login', body, { 'content-type': type })
  assert.equal((await send('username=rich', 'application/x-www-form-urlencoded')).status, 415)
  assert.equal((await send(JSON.stringify({ username: 'rich', password: GOOD }), 'text/plain')).status, 415, 'a form on another site can send this type')
  for (const body of ['{', '[]', '"x"', 'null', '7']) assert.ok([400, 401].includes((await send(body)).status), body)
  assert.equal((await send(JSON.stringify({ username: 'x'.repeat(9000) }))).status, 413)
  for (const username of [null, 7, {}, ['rich'], '__proto__']) assert.equal((await send(JSON.stringify({ username, password: { length: 20 } }))).status, 401)
})

test('a call the service makes to itself carries who it is for, and nobody else can say so', async () => {
  const { auth } = await editor()
  const u = await auth.users.add({ username: 'ann', password: GOOD })
  const at = (headers, remoteAddress = '127.0.0.1') => auth.caller({ headers, socket: { remoteAddress } }, null)
  const headers = auth.internalHeaders({ kind: 'user', id: u.id })
  assert.equal(at(headers).username, 'ann')
  assert.equal(at(headers).role, 'user')
  assert.equal(at(headers, '10.0.0.7'), null)
  assert.equal(at({ ...headers, 'x-piedmont-internal': 'guess' }), null)
  assert.equal(at({ ...headers, 'x-piedmont-subject': 'off' }), null)
  assert.equal(at(auth.internalHeaders(null)), null)
  await auth.users.update(u.id, { role: 'admin' })
  assert.equal(at(headers).role, 'admin', 'as they are now, not as they were')
  await auth.users.add({ username: 'other', password: GOOD, role: 'admin' })
  await auth.users.update(u.id, { disabled: true })
  assert.equal(at(headers), null)
})
