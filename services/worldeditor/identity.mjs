// The seam: what a way of signing in has to be, and what the editor makes of its answer.
//
// AN IDENTITY PROVIDER is an object with an `id`, a `label` for its button, and a `kind`:
//
//   kind 'password'   check({ username, password }) → the user's record, or null
//   kind 'redirect'   start({ callbackUrl, state, nonce, challenge }) → the address to send the browser to
//                     finish({ callbackUrl, params, nonce, verifier }) → { subject, username, claims }
//
// Local passwords are the first of the one kind. OIDC will be the first of the other: a file beside this
// one, added to `providers()` when its settings are there. auth.mjs does what every redirect provider
// needs and must not each get right again: the state, bound to the browser and good for one use; the PKCE
// verifier (`challenge` is its S256); the nonce; where to return to. `finish` verifies the provider's own
// answer (the token's signature, issuer, audience, expiry and nonce) and throws when it does not hold.
//
// WHAT SOMEBODY MAY DO COMES FROM THEIR CLAIMS, by configuration, and an identity nobody mapped is
// refused: signing in at a big provider proves who you are, not that you were invited.
import { nameOf, passwordMatches } from './users.mjs'

/** Local passwords. The record of a switched-off user costs the same time and answers the same. */
export function localPasswords(users) {
  return {
    id: 'local',
    kind: 'password',
    label: 'Password',
    async check({ username, password }) {
      const u = users.byName(nameOf(username))
      const local = u?.provider === 'local' ? u : null
      return (await passwordMatches(password, local?.password)) && !local.disabled ? local : null
    },
  }
}

/** Every way in besides the password. OIDC goes here, from `env`; there is none yet. */
export function providers(_env) {
  return []
}

/**
 * PIEDMONT_EDITOR_AUTH_ROLES: what each provider's claims are worth, as JSON.
 *
 *   { "corp": { "claim": "realm_access.roles", "admin": ["map-admins"], "user": ["map-makers"], "default": "deny" } }
 *
 * Checked when the service starts, because a typing mistake here is found out by whoever it lets in.
 */
export function readRoleMap(text) {
  if (!text?.trim()) return {}
  let doc
  try { doc = JSON.parse(text) } catch (e) { throw new Error(`PIEDMONT_EDITOR_AUTH_ROLES is not JSON: ${e.message}`) }
  const list = (v) => v === undefined || (Array.isArray(v) && v.every((x) => typeof x === 'string' && x))
  for (const [id, m] of Object.entries(doc ?? {})) {
    if (!m || typeof m.claim !== 'string' || !m.claim) throw new Error(`PIEDMONT_EDITOR_AUTH_ROLES: ${id} has no "claim"`)
    if (!list(m.admin) || !list(m.user)) throw new Error(`PIEDMONT_EDITOR_AUTH_ROLES: "admin" and "user" of ${id} are lists of names`)
    if (m.admin?.includes('*')) throw new Error(`PIEDMONT_EDITOR_AUTH_ROLES: ${id} would make everybody an administrator`)
    if (!['deny', 'user', undefined].includes(m.default)) throw new Error(`PIEDMONT_EDITOR_AUTH_ROLES: "default" of ${id} is deny or user`)
    for (const k of Object.keys(m)) if (!['claim', 'admin', 'user', 'default'].includes(k)) throw new Error(`PIEDMONT_EDITOR_AUTH_ROLES: ${id} has "${k}", which means nothing here`)
  }
  return doc ?? {}
}

/** The role a set of claims is worth, or null for none. `claim` is a dotted path; its value a string or a list. */
export function roleFor(map, claims) {
  if (!map) return null
  let at = claims
  for (const k of map.claim.split('.')) at = at && typeof at === 'object' && Object.hasOwn(at, k) ? at[k] : undefined
  const has = (Array.isArray(at) ? at : [at]).filter((x) => typeof x === 'string')
  if (map.admin?.some((r) => has.includes(r))) return 'admin'
  if (map.user?.some((r) => r === '*' || has.includes(r))) return 'user'
  return map.default === 'user' ? 'user' : null
}
