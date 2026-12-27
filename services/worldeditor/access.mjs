// May this caller take this route? The one place that says so.
//
// Every row of mcproutes.mjs ends in one of the words below, and the server asks `decide()` before any
// handler, file or socket sees a request. CLOSED BY DEFAULT: a route with no row, or a row with no word
// or a word that is not here, is refused for everybody.
import { sameOrigin } from './mcpauth.mjs'

export const WHO = {
  anyone: 'no sign-in: it tells a stranger nothing, or it is how one signs in',
  player: 'anybody, but a caller who is not signed in gets only what a published world is made of (published.mjs)',
  user: 'anybody signed in, and an agent with the MCP token',
  admin: 'an administrator, and an agent with the MCP token',
  person: 'an administrator in a browser. Never an agent: these hold passwords and keys',
  self: 'anybody signed in, in a browser: their own password',
  agent: 'the MCP token itself, as a bearer',
  window: 'an editor window that agents may use: an administrator’s, or one that has been given the MCP token',
}

/** what a refusal is: the status, and words for whoever reads it */
const signIn = { ok: false, status: 401, error: 'Sign in first.', signIn: true }
const refuse = (error, status = 403) => ({ ok: false, status, error })

const LOOPBACK = /^(localhost|127(\.\d{1,3}){3}|\[?::1\]?)$/i
export const isLoopback = (host) => LOOPBACK.test(String(host ?? '').trim())
/** the name in a Host header, without its port */
const hostName = (h) => String(h ?? '').replace(/:\d+$/, '')

/**
 * @param {string|undefined} who  the row's word
 * @param {object|null} caller    from Auth.caller(): { kind: 'user'|'agent'|'off', role, ambient }
 * @param {object} req
 * @param {{ env: object, upgrade?: boolean, mcp?: { check: Function, checkPage: Function }, url: URL }} o
 */
export function decide(who, caller, req, { env, upgrade = false, mcp = null, url }) {
  if (!Object.hasOwn(WHO, who ?? '')) return refuse('Nobody has said who may do this, so nobody may.')

  /*
   * WITH SIGNING IN SWITCHED OFF the browser itself is the way in: any page on the web can send a
   * request to localhost, and one whose own name is made to point here can read the answer too. So the
   * address asked for has to be this machine's, and nothing may have been passed on by a proxy.
   */
  if (caller?.kind === 'off') {
    if (!isLoopback(hostName(req.headers.host))) return refuse('Signing in is switched off, so this editor answers only at localhost.')
    if (req.headers['x-forwarded-for'] || req.headers['x-forwarded-host'] || req.headers.forwarded) return refuse('Signing in is switched off, so this editor does not answer through a proxy.')
  }

  /*
   * ANOTHER SITE MAY NOT ACT AS THE PERSON WHOSE BROWSER THIS IS. A cookie travels by itself, so a
   * request that rests on one and changes something, or opens a socket, has to come from the editor's
   * own page. The routes for signing in are held to it too, or a page could sign a visitor in as
   * somebody else. A bearer token is put there on purpose by whoever sends it and needs no such proof.
   */
  const changes = upgrade || !['GET', 'HEAD', 'OPTIONS'].includes(req.method)
  if (changes && (!caller || caller.ambient) && !sameOrigin(req, env)) return refuse('That came from another site. Use the editor’s own page.')

  const admin = caller?.role === 'admin'
  switch (who) {
    case 'anyone':
      return { ok: true }
    case 'player':
      return { ok: true, published: !caller }
    case 'user':
      return caller ? { ok: true } : signIn
    case 'admin':
      return !caller ? signIn : admin ? { ok: true } : refuse('Only an administrator can do this.')
    case 'person':
      if (!caller) return signIn
      if (caller.kind === 'agent') return refuse('A person does this in the editor, signed in. An agent cannot.')
      return admin ? { ok: true } : refuse('Only an administrator can do this.')
    case 'self':
      return caller?.kind === 'user' ? { ok: true } : caller ? refuse('There is no password to change here.') : signIn
    case 'agent': {
      const v = mcp?.check(req, url)
      return v?.ok ? { ok: true } : refuse(v?.why ?? 'agents are switched off', 401)
    }
    case 'window': {
      if (admin) return { ok: true }
      const v = mcp?.checkPage(req, url)
      return v?.ok ? { ok: true } : refuse(v?.why ?? 'agents are switched off', 401)
    }
    default:
      return refuse('Nobody has said who may do this, so nobody may.')
  }
}
