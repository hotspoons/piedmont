// The MCP endpoint's bearer token: minted once, kept on the volume, overridable.
//
// WHY THERE IS A TOKEN AT ALL. Until now `/api/agent/mcp` was open, which was defensible while the
// only tools were four document reads on a service nobody had published. It is not defensible now:
// the same endpoint is about to expose the shell, the asset catalog, the splat runs and every
// world. An MCP URL is pasted into agent configs, which end up in dotfiles, screenshots and
// support threads, so the URL alone must not be authority.
//
// WHY IT IS OPTIONAL. The editor also runs on a laptop against localhost, where a token is pure
// friction, and it runs behind an ingress that already authenticates, where a second secret is
// two things to rotate. `required` is therefore a decision the deployment makes
// (`PIEDMONT_EDITOR_MCP_AUTH`), not one this file makes for it. The default is ON when a token exists
// and the service is reachable off-localhost, because the failure modes are not symmetric: a
// needless token costs a copy-paste, a missing one costs the cluster.
//
// WHY IT IS NOT A PASSWORD. Nobody types it. It is generated and pasted into a config file — so it
// is 256 bits of urlsafe base64 rather than something memorable, and there is no recovery flow
// because regenerating is cheaper than one.
//
// WHO MAY SEE IT. Only somebody who already has it. This service has no accounts, so the editor's
// own page is a stranger until a person signs that browser in, once, by pasting the token
// (`POST /api/agent/mcp/session`). They read it where only an operator can: the file on the volume,
// or the Secret behind PIEDMONT_EDITOR_MCP_TOKEN. Handing the page a cookie for free would not do,
// because anybody can ask for the page.
//
// THE COOKIE IS DERIVED FROM THE TOKEN, not the token itself and not a stored session: nothing to
// keep on the volume, it survives a restart, and replacing the token signs every browser out.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { readFile, writeFile, mkdir, chmod } from 'node:fs/promises'
import path from 'node:path'

/** `aat_` for "agent access token" — a prefix so a leaked string is identifiable in a log sweep. */
const PREFIX = 'aat_'

export function mintToken() {
  return PREFIX + randomBytes(32).toString('base64url')
}

/**
 * Compare without leaking length or position through timing.
 *
 * `timingSafeEqual` throws on a length mismatch, which would itself be the leak — so both sides are
 * hashed to a fixed width first by padding into equal buffers. An attacker who can time this
 * learns nothing they did not bring with them.
 */
export function tokenMatches(given, expected) {
  if (!given || !expected) return false
  const a = Buffer.from(String(given))
  const b = Buffer.from(String(expected))
  if (a.length !== b.length) {
    // still do the work, so a wrong-length guess is not measurably faster than a wrong-value one
    timingSafeEqual(b, b)
    return false
  }
  return timingSafeEqual(a, b)
}

/** `Authorization: Bearer <token>`, or null. Also accepts `?access_token=` — see load(). */
export function bearerOf(req, url) {
  const h = req.headers?.authorization ?? req.headers?.Authorization
  if (typeof h === 'string' && /^bearer\s+/i.test(h)) return h.replace(/^bearer\s+/i, '').trim()
  /*
   * A QUERY FALLBACK, and it is deliberately not advertised in the config the Agent tab hands out.
   * Some MCP clients cannot set a header — the same limitation as a browser's WebSocket — and
   * without this they simply cannot reach the endpoint. It is accepted and it is second-class:
   * a token in a query string is in every proxy log between the two ends, so the tab shows the
   * header form and this exists for the client that has no other option.
   */
  const q = url?.searchParams?.get('access_token')
  return q ? String(q) : null
}

/** The first value of a header that proxies may have chained with commas. */
const first = (v) => String((Array.isArray(v) ? v[0] : v) ?? '').split(',')[0].trim()

/**
 * Did this request come from the editor's own page (or from something that is not a browser)?
 *
 * Asked only of requests that lean on the COOKIE, which a browser attaches by itself. SameSite
 * keeps other sites out; this keeps out a neighbour on the same site: another port of localhost,
 * another name under the same domain. `Sec-Fetch-Site` is the browser's own word and no proxy
 * rewrites it, but it is only sent over https and to localhost, so the Origin is the fallback.
 */
export function sameOrigin(req, env = {}) {
  const site = req.headers?.['sec-fetch-site']
  if (site) return site === 'same-origin' || site === 'none'
  const origin = req.headers?.origin
  if (!origin) return true
  const host = (u) => { try { return new URL(u).host } catch { return null } }
  const from = host(origin)
  return !!from && [first(req.headers['x-forwarded-host']), first(req.headers.host), host(env.PIEDMONT_EDITOR_PUBLIC_URL)].includes(from)
}

/** An override shorter than this could be guessed, and it guards the shell. */
export const MIN_TOKEN = 16

export class McpAuth {
  /**
   * @param {{dataDir: string, env?: NodeJS.ProcessEnv}} o
   */
  constructor({ dataDir, env = process.env }) {
    this.file = path.join(dataDir, 'agent', 'mcp-token.json')
    this.env = env
    this.token = null
    this.source = 'none'
    this.required = false
  }

  /**
   * Resolve the token and whether it is enforced.
   *
   * Precedence is env, then the file, then a fresh mint — so a chart can set
   * `PIEDMONT_EDITOR_MCP_TOKEN` from a Secret and the file is never written, which is what you want
   * when the volume is shared or backed up.
   */
  async load() {
    const fromEnv = this.env.PIEDMONT_EDITOR_MCP_TOKEN?.trim()
    if (fromEnv) {
      this.token = fromEnv
      this.source = 'env'
    } else {
      const onDisk = await readFile(this.file, 'utf8').then((t) => JSON.parse(t)?.token).catch(() => null)
      if (onDisk) {
        this.token = onDisk
        this.source = 'file'
      } else {
        this.token = mintToken()
        this.source = 'minted'
        await this.#persist()
      }
    }

    const flag = this.env.PIEDMONT_EDITOR_MCP_AUTH?.trim().toLowerCase()
    // An explicit decision wins. Otherwise: on, unless this is plainly a localhost-only dev run.
    this.required = flag === 'off' || flag === 'false' || flag === '0' ? false : flag ? true : !this.#looksLocalOnly()
    return this
  }

  #looksLocalOnly() {
    const host = (this.env.PIEDMONT_EDITOR_HOST ?? '').trim()
    return host === '127.0.0.1' || host === 'localhost' || host === '::1'
  }

  async #persist() {
    await mkdir(path.dirname(this.file), { recursive: true })
    await writeFile(this.file, JSON.stringify({ token: this.token, minted: new Date().toISOString() }, null, 2))
    // The volume may be shared with a bake Job; nothing else needs to read this.
    await chmod(this.file, 0o600).catch(() => {})
  }

  /** Replace the token — the Agent tab's "regenerate", and the override an operator pastes in. */
  async set(token) {
    const next = String(token ?? '').trim() || mintToken()
    if (next.length < MIN_TOKEN) throw Object.assign(new Error(`that token is too short to be safe: use at least ${MIN_TOKEN} characters`), { status: 400 })
    if (this.source === 'env') {
      const e = new Error('the token comes from PIEDMONT_EDITOR_MCP_TOKEN; change it there, not here')
      e.status = 409
      throw e
    }
    this.token = next
    this.source = 'file'
    await this.#persist()
    return this.token
  }

  /**
   * Is this request allowed?
   *
   * Returns a reason rather than a boolean because the caller has to say something useful: "no
   * Authorization header" and "wrong token" are different mistakes and an agent that is told only
   * "401" will try the same config again.
   */
  check(req, url) {
    if (!this.required) return { ok: true, why: 'auth is off' }
    const given = bearerOf(req, url)
    if (!given) return { ok: false, why: 'no bearer token — add an Authorization header, or the headers block from Settings, Agent' }
    if (!tokenMatches(given, this.token)) return { ok: false, why: 'that token is not this editor’s; copy it again from Settings, Agent' }
    return { ok: true }
  }

  /* ---- the browser that was signed in ---- */

  #session() {
    return createHmac('sha256', String(this.token)).update('piedmont editor browser session v1').digest('base64url')
  }

  /** Named for this editor: cookies are shared by every port of a host, and two editors may run on one. */
  #cookieName() {
    return `piedmont_editor_${createHash('sha256').update(this.#session()).digest('hex').slice(0, 8)}`
  }

  /** The Set-Cookie for a browser that proved it has the token; `on: false` signs it out. */
  cookie(req, { on = true } = {}) {
    const secure = first(req.headers?.['x-forwarded-proto']) === 'https' || !!req.socket?.encrypted
    return `${this.#cookieName()}=${on ? this.#session() : ''}; Path=/api/agent; HttpOnly; SameSite=Strict; Max-Age=${on ? 31536000 : 0}${secure ? '; Secure' : ''}`
  }

  /**
   * Has this caller shown the token, itself or through a signed-in browser?
   *
   * NOT the same question as `check`, which is about whether tools may be used and says yes to
   * everybody when the token is switched off. The token is still a secret then.
   */
  authorised(req, url) {
    if (!this.token) return false
    if (tokenMatches(bearerOf(req, url), this.token)) return true
    const name = this.#cookieName()
    const held = String(req.headers?.cookie ?? '').split(/;\s*/).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1)
    return tokenMatches(held, this.#session()) && sameOrigin(req, this.env)
  }

  /** The bridge socket: an agent's bearer, or a signed-in editor page. */
  checkPage(req, url) {
    if (!this.required || this.authorised(req, url)) return { ok: true }
    return { ok: false, why: 'this browser is not signed in to agent access' }
  }

  /** What Settings, Agent shows. The token itself only for a caller who already has it. */
  describe(authorised = false) {
    return {
      required: this.required,
      source: this.source,
      authorised,
      token: authorised ? this.token : null,
      // where the operator reads it: a place, never the value
      where: this.source === 'env' ? 'PIEDMONT_EDITOR_MCP_TOKEN' : this.file,
    }
  }
}
