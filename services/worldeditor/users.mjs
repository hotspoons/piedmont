// Who may use this editor: one file on the volume, `<data>/auth/users.json`.
//
// A record is keyed by PROVIDER AND SUBJECT. For a password account the provider is `local` and the
// subject is the record's own id; for one that came through an identity provider they are that
// provider's id and its name for the person. A user name is for people to read and type. It is never
// what decides who somebody is, or an identity provider that lets people choose a name would let them
// choose an account here.
//
// THE FILE HAS TWO WRITERS: the service, and the command an operator runs beside it (usercli.mjs).
// So every change takes a lock, reads the file again, and renames a new one into place; and every
// read looks whether the file has moved on. A damaged or missing file refuses everybody. It must
// never read as "there are no users yet", because that is the state in which a stranger with the
// setup link becomes the administrator.
//
// `epoch` ENDS SESSIONS. A session remembers the epoch it began in; a new password, or an account
// switched off, raises it, and every older session is over, whichever process made the change.
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { chmod, mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'

const derive = promisify(scrypt)

export const ROLES = ['admin', 'user']
/** how long a password has to be. `PIEDMONT_EDITOR_MIN_PASSWORD` says otherwise; at 1 anything will do: whose editor it is decides */
export const minPassword = (env = process.env) => Math.max(1, Math.min(64, Math.round(Number(env.PIEDMONT_EDITOR_MIN_PASSWORD)) || 12))
export const MAX_PASSWORD = 256
const NAME = /^[a-z0-9][a-z0-9._@-]{0,63}$/
/** 32 MiB and about 80 ms a guess. Kept with each hash, so it can be raised for new ones. */
const COST = { N: 32768, r: 8, p: 1 }

const bad = (message, status = 400) => Object.assign(new Error(message), { status })
export const nameOf = (s) => String(s ?? '').normalize('NFKC').trim().toLowerCase()

/** what is wrong with a password, or null. Length and nothing else: rules about digits make worse ones */
export function weak(password, username = '', min = minPassword()) {
  if (typeof password !== 'string' || !password) return 'Type a password.'
  if (password.length < min) return `Use at least ${min} characters. A few words in a row are easy to remember.`
  if (password.length > MAX_PASSWORD) return `Use at most ${MAX_PASSWORD} characters.`
  if (min < 8) return null
  if (new Set(password).size < 5) return 'That is too easy to guess: it repeats a few characters.'
  if (username && password.toLowerCase() === nameOf(username)) return 'The password cannot be the user name.'
  return null
}

/** four groups that can be read out: 95 bits */
export const makePassword = () => Array.from({ length: 4 }, () => Array.from(randomBytes(5), (b) => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('')).join('-')

export async function hashPassword(password) {
  const salt = randomBytes(16)
  const key = await derive(password.normalize('NFKC'), salt, 32, { ...COST, maxmem: 128 * 1024 * 1024 })
  return { alg: 'scrypt', ...COST, salt: salt.toString('base64'), hash: key.toString('base64') }
}

/** The same work for a user who does not exist as for one who does, so the time says nothing. */
const NOBODY = { alg: 'scrypt', ...COST, salt: Buffer.alloc(16).toString('base64'), hash: Buffer.alloc(32).toString('base64') }
export async function passwordMatches(password, record) {
  const r = record?.alg === 'scrypt' ? record : NOBODY
  const want = Buffer.from(r.hash, 'base64')
  const got = await derive(String(password).normalize('NFKC'), Buffer.from(r.salt, 'base64'), want.length, { N: r.N, r: r.r, p: r.p, maxmem: 128 * 1024 * 1024 })
  return timingSafeEqual(got, want) && r === record
}

/** a record as anybody may see it: never the hash */
export const shown = (u) => ({ id: u.id, username: u.username, role: u.role, provider: u.provider, disabled: !!u.disabled, created: u.created, lastLogin: u.lastLogin ?? null })

export class Users {
  constructor(dataDir) {
    this.dir = path.join(dataDir, 'auth')
    this.file = path.join(this.dir, 'users.json')
    this.lockFile = path.join(this.dir, 'users.lock')
    this.mark = null
    this.doc = null
  }

  /** Make the folder and, on a volume that has never had one, the empty file. */
  async init() {
    await mkdir(this.dir, { recursive: true, mode: 0o700 })
    await chmod(this.dir, 0o700).catch(() => {})
    // the volume can be a git repository with an ignore file older than this folder
    await writeFile(path.join(this.dir, '.gitignore'), '*\n')
    if (!existsSync(this.file)) await this.#locked(async () => { if (!existsSync(this.file)) await this.#write({ version: 1, instance: randomBytes(4).toString('hex'), users: [] }) })
    this.#fresh()
    return this
  }

  /** the document as it is now on the volume; throws rather than guess */
  #fresh() {
    try {
      const st = statSync(this.file)
      const mark = `${st.ino}:${st.mtimeMs}:${st.size}`
      if (mark !== this.mark) {
        this.doc = this.#parse(readFileSync(this.file, 'utf8'))
        this.mark = mark
      }
      return this.doc
    } catch (e) {
      this.mark = null
      // where it is and what is wrong with it is for the log, not for whoever is asking
      throw Object.assign(bad('The list of users cannot be read, so nobody can be let in. The editor’s log says why.', 503), { detail: `${this.file}: ${e.code ?? e.message}` })
    }
  }

  #parse(text) {
    const doc = JSON.parse(text)
    if (!Array.isArray(doc?.users) || typeof doc.instance !== 'string') throw new Error('not a list of users')
    return doc
  }

  async #write(doc) {
    const tmp = `${this.file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
    await writeFile(tmp, `${JSON.stringify(doc, null, 1)}\n`, { mode: 0o600 })
    await rename(tmp, this.file)
  }

  async #locked(work) {
    for (let tries = 0; ; tries++) {
      try {
        await (await open(this.lockFile, 'wx', 0o600)).close()
        break
      } catch (e) {
        if (e.code !== 'EEXIST') throw e
        // left by a process that died: a change takes milliseconds
        const age = await stat(this.lockFile).then((s) => Date.now() - s.mtimeMs).catch(() => 0)
        if (age > 10_000) await rm(this.lockFile, { force: true })
        else if (tries > 200) throw bad('the list of users is being changed by something else; try again', 503)
        await new Promise((go) => setTimeout(go, 25))
      }
    }
    try {
      return await work()
    } finally {
      await rm(this.lockFile, { force: true })
    }
  }

  /** One change: the file as it is, `fn` over it, and back. Refused if it would leave no administrator. */
  async #change(fn) {
    return this.#locked(async () => {
      const doc = this.#parse(await readFile(this.file, 'utf8'))
      const could = doc.users.some((u) => u.role === 'admin' && !u.disabled)
      const out = await fn(doc)
      if (could && !doc.users.some((u) => u.role === 'admin' && !u.disabled)) throw bad('That is the last administrator. Make somebody else one first.', 409)
      await this.#write(doc)
      this.mark = null
      return out
    })
  }

  get instance() { return this.#fresh().instance }
  get empty() { return this.#fresh().users.length === 0 }
  list() { return this.#fresh().users.map(shown) }
  byId(id) { return this.#fresh().users.find((u) => u.id === id) ?? null }
  byName(name) { return this.#fresh().users.find((u) => u.username === nameOf(name)) ?? null }
  byIdentity(provider, subject) { return this.#fresh().users.find((u) => u.provider === provider && u.subject === subject) ?? null }

  /** `only: true` makes the first user and nobody else: two people with one setup link get one account. */
  async add({ username, password, role = 'user' }, { only = false } = {}) {
    const name = nameOf(username)
    if (!NAME.test(name)) throw bad('A user name is letters, digits, dots, dashes or an e-mail address, up to 64 characters.')
    if (!ROLES.includes(role)) throw bad(`A role is ${ROLES.join(' or ')}.`)
    const why = weak(password, name)
    if (why) throw bad(why)
    const hash = await hashPassword(password)
    return this.#change((doc) => {
      if (only && doc.users.length) throw bad('This editor is already set up. Sign in instead.', 409)
      if (doc.users.some((u) => u.username === name)) throw bad(`There is already a user called ${name}.`, 409)
      const id = `u_${randomBytes(8).toString('hex')}`
      const u = { id, provider: 'local', subject: id, username: name, role, password: hash, epoch: 1, disabled: false, created: new Date().toISOString() }
      doc.users.push(u)
      return u
    })
  }

  /**
   * Somebody an identity provider vouched for: found by provider and subject, made on the first
   * visit. An existing account of the same NAME is somebody else until an administrator says so,
   * so the newcomer's name gets a number and nothing is joined.
   */
  async fromIdentity(provider, { subject, username, role }) {
    if (!subject || typeof subject !== 'string' || provider === 'local') throw bad('the identity provider did not say who this is', 502)
    return this.#change((doc) => {
      let u = doc.users.find((x) => x.provider === provider && x.subject === subject)
      if (u) {
        if (u.role !== role) { u.role = role; u.epoch++ }
      } else {
        const base = nameOf(username).replace(/[^a-z0-9._@-]+/g, '-').replace(/^[^a-z0-9]+/, '').slice(0, 58) || 'user'
        let name = base
        for (let n = 2; doc.users.some((x) => x.username === name); n++) name = `${base}-${n}`
        u = { id: `u_${randomBytes(8).toString('hex')}`, provider, subject, username: name, role, epoch: 1, disabled: false, created: new Date().toISOString() }
        doc.users.push(u)
      }
      return u
    })
  }

  async setPassword(id, password) {
    const u = this.byId(id)
    if (!u) throw bad('There is no such user.', 404)
    if (u.provider !== 'local') throw bad('This person signs in somewhere else and has no password here.', 409)
    const why = weak(password, u.username)
    if (why) throw bad(why)
    const hash = await hashPassword(password)
    return this.#patch(id, (x) => { x.password = hash; x.epoch++ })
  }

  async update(id, { role, disabled }) {
    if (role !== undefined && !ROLES.includes(role)) throw bad(`A role is ${ROLES.join(' or ')}.`)
    return this.#patch(id, (u) => {
      if (role !== undefined && role !== u.role) { u.role = role; u.epoch++ }
      if (disabled !== undefined && !!disabled !== !!u.disabled) { u.disabled = !!disabled; u.epoch++ }
    })
  }

  signedIn(id) { return this.#patch(id, (u) => { u.lastLogin = new Date().toISOString() }) }

  #patch(id, fn) {
    return this.#change((doc) => {
      const u = doc.users.find((x) => x.id === id)
      if (!u) throw bad('There is no such user.', 404)
      fn(u)
      return u
    })
  }

  async remove(id) {
    return this.#change((doc) => {
      const at = doc.users.findIndex((x) => x.id === id)
      if (at < 0) throw bad('There is no such user.', 404)
      return doc.users.splice(at, 1)[0]
    })
  }
}
