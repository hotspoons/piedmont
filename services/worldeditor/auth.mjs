// Signing in: who is asking, the sessions, and the routes under /api/auth and /api/users.
//
// What somebody MAY do is not decided here (access.mjs), nor who exists (users.mjs), nor how a provider
// vouches for a person (identity.mjs).
//
// THE SESSION IS A RANDOM NAME IN A COOKIE. The volume keeps only its SHA-256, so a copy of the file
// signs nobody in. A cookie, because the page's pictures, workers and sockets send one without being
// told; HttpOnly, so no script can read it; SameSite=Lax, so other sites cannot send it with anything but
// a plain link; Secure and `__Host-` behind TLS.
//
// GUESSING IS SLOWED THREE WAYS: by the name and address together, which stops one guesser and not the
// person he guesses at; by the address; and by the name, gently, because a hard limit there would let
// anybody lock anybody out. The try is counted BEFORE the password is looked at, or a hundred sent at once
// would all be first.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { isLoopback } from './access.mjs'
import { localPasswords, providers as configured, readRoleMap, roleFor } from './identity.mjs'
import { tokenMatches } from './mcpauth.mjs'
import { minPassword, Users, makePassword, nameOf, shown, weak } from './users.mjs'

export const IDLE_MS = 12 * 3600e3
export const LONGEST_MS = 30 * 24 * 3600e3
const FLOW_MS = 10 * 60e3
const MOST_FLOWS = 1000

const bad = (message, status = 400) => Object.assign(new Error(message), { status })
const sha = (s) => createHash('sha256').update(s).digest('base64url')
const same = (a, b) => timingSafeEqual(Buffer.from(sha(String(a ?? ''))), Buffer.from(sha(String(b ?? ''))))
const secret = () => randomBytes(32).toString('base64url')
const first = (v) => String((Array.isArray(v) ? v[0] : v) ?? '').split(',')[0].trim()

/** A path in this editor to go to afterwards, or its front page. Never another site, however it is spelled. */
export function safeNext(next) {
  const home = '/world.html'
  if (typeof next !== 'string' || !next.startsWith('/') || next.length > 2000) return home
  try {
    const u = new URL(next, 'http://editor.invalid')
    // an API address is not a page, and a GET there could be made to do something
    return u.origin === 'http://editor.invalid' && !u.pathname.startsWith('//') && !/^\/(api|assetsvc)(\/|$)/.test(u.pathname) ? u.pathname + u.search + u.hash : home
  } catch {
    return home
  }
}

/** Tries, counted; `free` of them cost nothing and then each doubles the wait. */
export class Tries {
  constructor(now = Date.now) {
    this.now = now
    this.seen = new Map()
  }

  /** Seconds to wait before this key may try, or 0 and the try is counted. */
  take(key, { free, longest }) {
    const now = this.now()
    let t = this.seen.get(key)
    if (t && now - t.last > 3600e3) t = null
    if (t && now < t.until) return Math.ceil((t.until - now) / 1000)
    t ??= { n: 0, until: 0, last: now }
    t.n++
    t.last = now
    t.until = t.n >= free ? now + Math.min(longest, 1000 * 2 ** Math.min(t.n - free, 20)) : 0
    this.seen.delete(key)
    this.seen.set(key, t) // the newest last, so what is dropped is the oldest
    if (this.seen.size > 20_000) this.seen.delete(this.seen.keys().next().value)
    return 0
  }

  /** It was the right password: the try does not count. `all` forgets the wrong ones before it too. */
  good(key, all = false) {
    const t = this.seen.get(key)
    if (!t) return
    if (all || t.n <= 1) this.seen.delete(key)
    else { t.n--; t.until = 0 }
  }
}

/** One guess holds 32 MiB for 80 ms. Two at a time, a short queue, and past that "come back later". */
class Turns {
  constructor(at, queue) { this.free = at; this.queue = queue; this.waiting = [] }
  async run(fn) {
    if (this.free > 0) this.free--
    else {
      if (this.waiting.length >= this.queue) throw bad('Too many people are signing in just now. Try again in a moment.', 503)
      await new Promise((go) => this.waiting.push(go))
    }
    try { return await fn() } finally {
      const next = this.waiting.shift()
      if (next) next()
      else this.free++
    }
  }
}

export class Auth {
  /**
   * @param {object} o
   * @param {string} o.dataDir
   * @param {object} o.env
   * @param {string} o.host        the address the server listens on
   * @param {object[]} [o.ways]    identity providers besides the password; the tests put a false one here
   * @param {(line: string) => void} [o.log]
   */
  constructor({ dataDir, env = {}, host = '0.0.0.0', ways = configured(env), log = console.log, now = Date.now }) {
    this.env = env
    this.log = log
    this.now = now
    this.users = new Users(dataDir)
    this.file = path.join(dataDir, 'auth', 'sessions.json')
    const flag = String(env.PIEDMONT_EDITOR_AUTH ?? '').trim().toLowerCase()
    if (flag && !['on', 'off'].includes(flag)) throw new Error('PIEDMONT_EDITOR_AUTH is on or off')
    this.off = flag === 'off'
    if (this.off && !isLoopback(host)) throw new Error(`PIEDMONT_EDITOR_AUTH=off is only for a developer's own machine, and this would listen on ${host}. Add --host 127.0.0.1, or leave signing in on.`)
    this.local = localPasswords(this.users)
    this.ways = new Map(ways.map((p) => [p.id, p]))
    for (const p of ways) if (p.kind !== 'redirect' || !/^[a-z][a-z0-9-]{0,31}$/.test(p.id) || p.id === 'local') throw new Error(`identity provider ${p.id}: a redirect provider with a plain id of its own`)
    this.roles = readRoleMap(env.PIEDMONT_EDITOR_AUTH_ROLES)
    this.sessions = new Map()
    this.flows = new Map()
    this.held = new Map()
    this.tries = new Tries(now)
    this.turns = new Turns(2, 20)
    this.internal = secret()
    this.setupToken = null
    this.hops = /^\d+$/.test(env.PIEDMONT_EDITOR_TRUST_PROXY ?? '') ? Number(env.PIEDMONT_EDITOR_TRUST_PROXY) : env.PIEDMONT_EDITOR_TRUST_PROXY === 'true' ? 1 : 0
  }

  /** Read the volume and see to the first administrator. Returns lines for the operator. */
  async init() {
    if (this.off) return ['sign-in   OFF: whoever uses this machine is an administrator (PIEDMONT_EDITOR_AUTH=off)']
    await this.users.init()
    const saved = await readFile(this.file, 'utf8').then(JSON.parse).catch(() => null)
    for (const [k, s] of Object.entries(saved?.sessions ?? {})) if (typeof s?.user === 'string' && Number.isFinite(s.created) && Number.isFinite(s.seen)) this.sessions.set(k, s)
    this.timer = setInterval(() => this.sweep(), 30_000)
    this.timer.unref()
    if (!this.users.empty) return [`sign-in   ${this.users.list().length} user(s), kept in ${this.users.file}`]
    const lines = []
    const given = this.env.PIEDMONT_EDITOR_ADMIN_PASSWORD
    const name = this.env.PIEDMONT_EDITOR_ADMIN_USER || 'admin'
    if (given) {
      try {
        await this.users.add({ username: name, password: given, role: 'admin' }, { only: true })
        return [`sign-in   made the first administrator, ${nameOf(name)}, with the password from PIEDMONT_EDITOR_ADMIN_PASSWORD`]
      } catch (e) {
        lines.push(`sign-in   PIEDMONT_EDITOR_ADMIN_PASSWORD was not used: ${e.message}`)
      }
    }
    this.setupToken = secret()
    return lines
  }

  /** The link that makes the first administrator, good once and until this process ends. Null when there is one. */
  setupLink(base) {
    // after the #, so that it is in no request and in no proxy's log
    return this.setupToken && this.users.empty ? `${base}/login.html#setup=${this.setupToken}` : null
  }

  /* ---- who is asking ---- */

  #tls(req) {
    if (req.socket?.encrypted || first(req.headers['x-forwarded-proto']) === 'https') return true
    try {
      const u = new URL(this.env.PIEDMONT_EDITOR_PUBLIC_URL)
      return u.protocol === 'https:' && [first(req.headers['x-forwarded-host']), first(req.headers.host)].includes(u.host)
    } catch { return false }
  }

  /** Named for this editor: every port of a host shares its cookies, and two editors may run on one. */
  #name(req, what) {
    return `${this.#tls(req) ? '__Host-' : ''}piedmont_${what}_${this.users.instance}`
  }

  #held(req, what) {
    const name = `${this.#name(req, what)}=`
    return String(req.headers.cookie ?? '').split(/;\s*/).find((c) => c.startsWith(name))?.slice(name.length) || null
  }

  #cookie(req, what, value, seconds) {
    return `${this.#name(req, what)}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${this.#tls(req) ? '; Secure' : ''}`
  }

  /** the session if it is still good: the user is there, not switched off, and in the same epoch */
  #live(key) {
    const s = this.sessions.get(key)
    if (!s) return null
    const now = this.now()
    const u = now - s.seen < IDLE_MS && now - s.created < LONGEST_MS ? this.users.byId(s.user) : null
    if (!u || u.disabled || u.epoch !== s.epoch) return this.#end(key)
    return { s, u }
  }

  /**
   * The caller, or null for a stranger. `mcp` knows the MCP token.
   * Throws a 503 when the list of users cannot be read: then nobody is anybody.
   */
  caller(req, mcp) {
    const inside = req.headers['x-piedmont-internal']
    if (inside !== undefined) {
      const a = req.socket?.remoteAddress ?? ''
      if (!/^(::ffff:)?127\.|^::1$/.test(a) || !same(inside, this.internal)) return null
      return this.#subject(String(req.headers['x-piedmont-subject'] ?? ''))
    }
    const bearer = /^bearer\s+(.+)$/i.exec(String(req.headers.authorization ?? ''))?.[1].trim()
    if (bearer && mcp?.token && tokenMatches(bearer, mcp.token)) return { ...AGENT }
    if (this.off) return { ...DEVELOPER }
    const id = req.headers.cookie ? this.#held(req, 'session') : null
    if (!id) return null
    const key = sha(id)
    const live = this.#live(key)
    if (!live) return null
    const now = this.now()
    if (now - live.s.seen > 60_000) { live.s.seen = now; this.#save(300_000) }
    return { kind: 'user', ambient: true, session: key, id: live.u.id, username: live.u.username, role: live.u.role, provider: live.u.provider }
  }

  /** What a call the service makes to itself says about who it is for; `caller` above reads it back. */
  internalHeaders(caller) {
    return { 'x-piedmont-internal': this.internal, 'x-piedmont-subject': caller?.kind === 'user' ? `user:${caller.id}` : caller?.kind ?? '' }
  }

  #subject(s) {
    if (s === 'agent') return { ...AGENT }
    if (s === 'off' && this.off) return { ...DEVELOPER, ambient: false }
    const u = s.startsWith('user:') ? this.users.byId(s.slice(5)) : null
    return u && !u.disabled ? { kind: 'user', ambient: false, id: u.id, username: u.username, role: u.role, provider: u.provider } : null
  }

  /* ---- sessions ---- */

  #begin(req, u) {
    const old = this.#held(req, 'session')
    if (old) this.#end(sha(old)) // a new name at every sign-in, so one planted beforehand is worth nothing
    const id = secret()
    const now = this.now()
    this.sessions.set(sha(id), { user: u.id, epoch: u.epoch, created: now, seen: now })
    const mine = [...this.sessions].filter(([, s]) => s.user === u.id).sort((a, b) => a[1].seen - b[1].seen)
    for (const [k] of mine.slice(0, -50)) this.#end(k)
    this.#save()
    return this.#cookie(req, 'session', id, LONGEST_MS / 1000)
  }

  #end(key) {
    if (this.sessions.delete(key)) this.#save()
    for (const s of this.held.get(key) ?? []) s.destroy()
    this.held.delete(key)
    return null
  }

  /** A socket or a stream outlives its request, so it is let go when the session it came with ends. */
  hold(caller, socket) {
    if (!caller?.session) return
    const all = this.held.get(caller.session) ?? new Set()
    this.held.set(caller.session, all.add(socket))
    socket.once('close', () => { all.delete(socket); if (!all.size && this.held.get(caller.session) === all) this.held.delete(caller.session) })
  }

  /** End what has run out, or was ended by the command beside this service. */
  sweep() {
    try { for (const k of [...this.sessions.keys()]) this.#live(k) } catch (e) {
      this.log(`sign-in: ${e.message} ${e.detail ?? ''}`)
      for (const all of this.held.values()) for (const s of all) s.destroy()
    }
    for (const [k, f] of this.flows) if (this.now() > f.until) this.flows.delete(k)
  }

  #save(within = 200) {
    const at = Date.now() + within
    if (this.saving && this.saveAt <= at) return
    clearTimeout(this.saving)
    this.saveAt = at
    this.saving = setTimeout(() => void this.flush(), within)
    this.saving.unref()
  }

  /** The sessions to the volume, one write at a time; the service calls it before it stops. */
  flush() {
    clearTimeout(this.saving)
    this.saving = null
    if (this.off) return Promise.resolve()
    this.writing = (this.writing ?? Promise.resolve()).then(async () => {
      const tmp = `${this.file}.tmp`
      await writeFile(tmp, JSON.stringify({ sessions: Object.fromEntries(this.sessions) }), { mode: 0o600 })
      await rename(tmp, this.file)
    }).catch((e) => this.log(`sign-in: the sessions were not saved (${e.code ?? e.message}); a restart will sign people out`))
    return this.writing
  }

  /* ---- a password, tried ---- */

  /** The address a request came from. A proxy's word is taken only for the hops the operator vouched for. */
  #from(req) {
    let a = req.socket?.remoteAddress ?? '?'
    if (this.hops) a = String(req.headers['x-forwarded-for'] ?? '').split(',').map((s) => s.trim()).filter(Boolean).at(-this.hops) ?? a
    a = a.replace(/^::ffff:/, '')
    return a.includes(':') ? a.split(':').slice(0, 4).join(':') : a // a home has a whole /64
  }

  async #tryPassword(req, username, password) {
    const from = this.#from(req)
    const name = sha(nameOf(username).slice(0, 200))
    const both = `b ${name} ${from}`
    const asked = [[both, { free: 5, longest: 300_000 }], [`a ${from}`, { free: 30, longest: 300_000 }], [`n ${name}`, { free: 100, longest: 10_000 }]]
    for (const [key, limit] of asked) {
      const wait = this.tries.take(key, limit)
      if (wait) throw Object.assign(bad(`Too many tries. Wait ${wait < 60 ? `${wait} seconds` : `${Math.ceil(wait / 60)} minutes`}, then try again.`, 429), { wait })
    }
    const tooLong = typeof password !== 'string' || password.length > 256
    const u = await this.turns.run(() => this.local.check({ username, password: tooLong ? '' : password }))
    // the address, and never the name that was typed: people type their password there
    if (!u) {
      this.log(`sign-in: a wrong user name or password from ${from}`)
      return null
    }
    this.tries.good(both, true)
    for (const [key] of asked.slice(1)) this.tries.good(key)
    return u
  }

  /* ---- the routes ---- */

  describe(caller) {
    return {
      signedIn: !!caller,
      user: caller ? { id: caller.id ?? null, username: caller.username, role: caller.role, provider: caller.provider ?? null } : null,
      off: this.off,
      setup: !this.off && this.users.empty,
      minPassword: minPassword(),
      providers: [...this.ways.values()].map((p) => ({ id: p.id, label: p.label })),
    }
  }

  /** `/api/auth/*` and `/api/users*`, already allowed by access.mjs. False when there is no such route. */
  async handle(req, res, seg, url, caller) {
    const send = (status, body, cookies = []) => {
      const text = JSON.stringify(body)
      res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text), 'Cache-Control': 'no-store', ...(cookies.length ? { 'Set-Cookie': cookies } : {}) })
      res.end(text)
      return true
    }
    const go = (to, cookies = []) => {
      res.writeHead(302, { Location: to, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', ...(cookies.length ? { 'Set-Cookie': cookies } : {}) })
      res.end()
      return true
    }
    try {
      const at = `${req.method} ${seg.join('/')}`
      if (at === 'GET auth') return send(200, this.describe(caller))
      if (this.off) return send(409, { error: 'Signing in is switched off on this editor.' })
      if (at === 'POST auth/login') {
        const b = await small(req)
        const u = await this.#tryPassword(req, b.username, b.password)
        if (!u) return send(401, { error: 'That user name and password do not go together.' })
        await this.users.signedIn(u.id)
        this.log(`sign-in: ${u.username} from ${this.#from(req)}`)
        return send(200, { user: shown(u) }, [this.#begin(req, u)])
      }
      if (at === 'POST auth/logout') {
        const id = this.#held(req, 'session')
        if (id) this.#end(sha(id))
        return send(200, { signedIn: false }, [this.#cookie(req, 'session', '', 0)])
      }
      if (at === 'POST auth/setup') {
        const b = await small(req)
        if (!this.setupToken || !this.users.empty || !same(b.token, this.setupToken)) return send(403, { error: 'This setup link is no longer good. It works once, until the editor is restarted; the newest one is in the editor’s log.' })
        const u = await this.turns.run(() => this.users.add({ username: b.username, password: b.password, role: 'admin' }, { only: true }))
        this.setupToken = null
        await this.users.signedIn(u.id)
        this.log(`sign-in: ${u.username} is the first administrator`)
        return send(201, { user: shown(u) }, [this.#begin(req, u)])
      }
      if (at === 'POST auth/password') {
        const b = await small(req)
        if (caller.provider !== 'local') return send(409, { error: 'You sign in somewhere else and have no password here.' })
        const why = weak(b.password, caller.username)
        if (why) return send(400, { error: why, field: 'password' })
        const u = await this.#tryPassword(req, caller.username, b.current)
        if (u?.id !== caller.id) return send(403, { error: 'That is not your present password.', field: 'current' })
        const now = await this.turns.run(() => this.users.setPassword(caller.id, b.password))
        const cookie = this.#begin(req, now)
        this.sweep()
        this.log(`sign-in: ${now.username} changed the password; the other sessions are ended`)
        return send(200, { user: shown(now) }, [cookie])
      }
      if (seg[0] === 'auth' && seg.length === 3 && req.method === 'GET') {
        const p = this.ways.get(seg[1])
        if (p && seg[2] === 'start') return await this.#start(p, req, url, go)
        if (p && seg[2] === 'callback') return await this.#callback(p, req, url, go)
      }
      if (seg[0] === 'users') return await this.#people(req, seg, caller, send)
      return send(404, { error: 'There is no such way to sign in.' })
    } catch (e) {
      const status = e.status ?? (e instanceof SyntaxError ? 400 : 500)
      if (status >= 500) this.log(`sign-in: ${req.method} /api/${seg[0]}: ${e.message} ${e.detail ?? ''}`)
      if (e.wait) res.setHeader('Retry-After', String(e.wait))
      if (status === 413) res.setHeader('Connection', 'close')
      return send(status, { error: status === 500 ? 'Something went wrong in the editor. Its log says what.' : e.message })
    }
  }

  async #people(req, seg, caller, send) {
    const by = caller.username
    if (seg.length === 1 && req.method === 'GET') return send(200, { users: this.users.list() })
    if (seg.length === 1 && req.method === 'POST') {
      const b = await small(req)
      const made = b.password ? null : makePassword()
      const u = await this.turns.run(() => this.users.add({ username: b.username, password: made ?? b.password, role: b.role ?? 'user' }))
      this.log(`users: ${by} added ${u.username}, ${u.role}`)
      return send(201, { user: shown(u), ...(made ? { password: made } : {}) })
    }
    if (seg.length === 2 && req.method === 'PUT') {
      const b = await small(req)
      let u = null
      let made = null
      if (b.role !== undefined || b.disabled !== undefined) u = await this.users.update(seg[1], { role: b.role, disabled: b.disabled })
      if (b.password !== undefined) {
        made = b.password ? null : makePassword()
        u = await this.turns.run(() => this.users.setPassword(seg[1], made ?? b.password))
      }
      if (!u) return send(400, { error: 'Say what to change: role, disabled or password.' })
      this.sweep()
      this.log(`users: ${by} changed ${u.username}: ${['role', 'disabled', 'password'].filter((k) => b[k] !== undefined).join(', ')}`)
      return send(200, { user: shown(u), ...(made ? { password: made } : {}) })
    }
    if (seg.length === 2 && req.method === 'DELETE') {
      const u = await this.users.remove(seg[1])
      this.sweep()
      this.log(`users: ${by} removed ${u.username}`)
      return send(200, { removed: u.id })
    }
    return send(404, { error: 'not found' })
  }

  /* ---- a provider somewhere else: out, and back ---- */

  #back(p, req) {
    let base = this.env.PIEDMONT_EDITOR_PUBLIC_URL?.replace(/\/$/, '')
    base ||= `${this.#tls(req) ? 'https' : 'http'}://${first(req.headers['x-forwarded-host']) || first(req.headers.host)}`
    return `${base}/api/auth/${p.id}/callback`
  }

  async #start(p, req, url, go) {
    const id = secret()
    const flow = { provider: p.id, state: secret(), nonce: secret(), verifier: secret(), next: safeNext(url.searchParams.get('next')), until: this.now() + FLOW_MS }
    this.flows.set(sha(id), flow)
    if (this.flows.size > MOST_FLOWS) this.flows.delete(this.flows.keys().next().value)
    const to = await p.start({ callbackUrl: this.#back(p, req), state: flow.state, nonce: flow.nonce, challenge: sha(flow.verifier) })
    if (!/^https?:\/\//.test(to)) throw new Error(`${p.id} gave no address to go to`)
    return go(to, [this.#cookie(req, 'flow', id, FLOW_MS / 1000)])
  }

  async #callback(p, req, url, go) {
    const id = this.#held(req, 'flow')
    const flow = id ? this.flows.get(sha(id)) : null
    if (id) this.flows.delete(sha(id)) // once, right or wrong
    const done = this.#cookie(req, 'flow', '', 0)
    // a word the page has a sentence for, never the provider's own text in an address
    const fail = (why) => go(`/login.html?error=${why}`, [done])
    if (!flow || flow.provider !== p.id || this.now() > flow.until || !same(url.searchParams.get('state'), flow.state)) return fail('again')
    if (url.searchParams.has('error')) return fail('refused')
    let who
    try {
      who = await p.finish({ callbackUrl: this.#back(p, req), params: url.searchParams, nonce: flow.nonce, verifier: flow.verifier })
    } catch (e) {
      this.log(`sign-in: ${p.id} did not vouch for somebody from ${this.#from(req)}: ${e.message}`)
      return fail('refused')
    }
    const role = roleFor(this.roles[p.id], who?.claims)
    if (!role) {
      this.log(`sign-in: ${p.id} vouched for somebody with no role here (PIEDMONT_EDITOR_AUTH_ROLES)`)
      return fail('uninvited')
    }
    const u = await this.users.fromIdentity(p.id, { subject: who.subject, username: who.username, role })
    if (u.disabled) return fail('uninvited')
    await this.users.signedIn(u.id)
    this.log(`sign-in: ${u.username} through ${p.id}`)
    return go(flow.next, [done, this.#begin(req, u)])
  }
}

const AGENT = { kind: 'agent', ambient: false, username: 'agent', role: 'admin' }
const DEVELOPER = { kind: 'off', ambient: true, username: 'developer', role: 'admin' }

/** A small JSON object. A form cannot send this type, so a form on another site cannot sign anybody in. */
async function small(req) {
  if (!/^application\/json\b/i.test(String(req.headers['content-type'] ?? ''))) throw bad('send JSON', 415)
  const parts = []
  let n = 0
  for await (const c of req) {
    n += c.length
    if (n > 4096) throw bad('that is too much', 413)
    parts.push(c)
  }
  const doc = JSON.parse(Buffer.concat(parts).toString('utf8') || '{}')
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw bad('send a JSON object')
  return doc
}
