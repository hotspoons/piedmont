// Who may call the asset service: whoever has its key, which is the world editor.
//
// People sign in at the editor, and the editor decides what each may do (services/worldeditor/access.mjs)
// before it passes a request on. This service has no users. It has one key, sent as a bearer token, and
// without it answers nothing but "I am alive".
//
//   ASSETSVC_KEY        the key, from a Secret both services are given
//   ASSETSVC_KEY_FILE   or the file it is in
//   neither             <data>/service-key, made at the first start and readable by this user alone;
//                       an editor on the same machine is pointed at it (PIEDMONT_EDITOR_ASSETSVC_KEY_FILE)
//   ASSETSVC_AUTH=off   no key, for a developer's own machine; refused on any address but loopback
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

const LOOPBACK = /^(localhost|127(\.\d{1,3}){3}|\[?::1\]?)$/i
const digest = (s) => createHash('sha256').update(s).digest()
export const MIN_KEY = 16

export async function openKey({ dataDir, env = {}, host }) {
  const flag = String(env.ASSETSVC_AUTH ?? '').trim().toLowerCase()
  if (flag && !['on', 'off'].includes(flag)) throw new Error('ASSETSVC_AUTH is on or off')
  if (flag === 'off') {
    if (!LOOPBACK.test(host)) throw new Error(`ASSETSVC_AUTH=off is only for a developer's own machine, and this would listen on ${host}. Add --host 127.0.0.1, or leave the key on.`)
    return { from: 'OFF: anything on this machine may call it (ASSETSVC_AUTH=off)', check: local }
  }
  let key = env.ASSETSVC_KEY?.trim()
  let from = 'ASSETSVC_KEY'
  if (!key) {
    const file = env.ASSETSVC_KEY_FILE || path.join(dataDir, 'service-key')
    from = file
    key = (await readFile(file, 'utf8').catch((e) => { if (e.code === 'ENOENT' && !env.ASSETSVC_KEY_FILE) return ''; throw e })).trim()
    if (!key) {
      key = `ask_${randomBytes(32).toString('base64url')}`
      await mkdir(dataDir, { recursive: true })
      await writeFile(file, `${key}\n`, { mode: 0o600 })
    }
  }
  if (key.length < MIN_KEY) throw new Error(`the key in ${from} could be guessed: use at least ${MIN_KEY} characters`)
  const want = digest(key)
  return {
    from,
    check(req) {
      const given = /^bearer\s+(.+)$/i.exec(String(req.headers.authorization ?? ''))?.[1].trim()
      return !!given && timingSafeEqual(digest(given), want)
    },
  }
}

/**
 * With no key, the danger is a page in the developer's own browser. It says where it is from; a name made
 * to point at this machine gives itself away in Host; and nothing else on the web is this machine.
 */
function local(req) {
  const host = String(req.headers.host ?? '').replace(/:\d+$/, '')
  if (!LOOPBACK.test(host) || req.headers['x-forwarded-for'] || req.headers['x-forwarded-host']) return false
  const from = req.headers.origin
  if (from) {
    try { return LOOPBACK.test(new URL(from).hostname) } catch { return false }
  }
  return !['cross-site', 'same-site'].includes(req.headers['sec-fetch-site'] ?? '')
}
