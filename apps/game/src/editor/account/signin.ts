// Who is signed in, the form that signs them in, and what an open editor does when the session ends.
//
// The rules are the service's (services/worldeditor/auth.mjs, access.mjs). The page is told no secret: the
// session is a cookie no script can read, and what is hidden here for a plain user is refused there as well.
import { callout, focusField, setFieldError, textField } from '../../ui/controls'
import { Dialog, button, el, toast } from '../../ui/shell'

export interface Person {
  id: string | null
  username: string
  role: 'admin' | 'user'
  provider: string | null
  disabled?: boolean
  lastLogin?: string | null
}
export interface Who {
  signedIn: boolean
  user: Person | null
  /** a developer's own machine, with signing in switched off */
  off: boolean
  /** nobody can sign in yet: the first administrator is still to be made */
  setup: boolean
  /** ways in besides a password: each is a link */
  providers: { id: string; label: string }[]
  /** how long a new password has to be (PIEDMONT_EDITOR_MIN_PASSWORD) */
  minPassword?: number
}

export const passwordHint = (min = 12): string => (min > 1 ? `At least ${min} characters. A few words in a row are easy to remember.` : 'Whatever you like.')

/** A refusal, with the field it is about when the service named one. */
export class Refused extends Error {
  field: string | null
  constructor(message: string, field: string | null = null) {
    super(message)
    this.field = field
  }
}

export async function accountCall<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(path, { method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const doc = (await r.json().catch(() => null)) as ({ error?: string; field?: string } & T) | null
  if (!r.ok || !doc) throw new Refused(doc?.error ?? 'The editor did not answer. Try again in a moment.', doc?.field ?? null)
  return doc
}
export const whoAmI = () => accountCall<Who>('GET', '/api/auth')

/** A page of this editor to go on to. Never another site, whatever the address says. */
export function pageAfter(next: string | null, hash = '', origin = location.origin): string {
  const home = '/world.html'
  if (!next?.startsWith('/')) return home
  try {
    const u = new URL(next, origin)
    if (u.origin !== origin || u.pathname.startsWith('//') || /^\/(api|assetsvc|login\.html)(\/|$)/.test(u.pathname)) return home
    return u.pathname + u.search + (u.hash || hash)
  } catch {
    return home
  }
}

/** A box for a password that the browser's own password manager knows. */
export function passwordField(label: string, use: 'current-password' | 'new-password', note?: string): { field: HTMLElement; input: HTMLInputElement } {
  const field = textField({ label, value: '', stack: true, note, onInput: () => setFieldError(field, null), onChange: () => {} })
  const input = field.querySelector('input')!
  input.type = 'password'
  input.autocomplete = use
  input.name = use === 'current-password' ? 'password' : 'new-password'
  return { field, input }
}

export function nameField(value = ''): { field: HTMLElement; input: HTMLInputElement } {
  const field = textField({ label: 'User name', value, stack: true, onInput: () => setFieldError(field, null), onChange: () => {} })
  const input = field.querySelector('input')!
  input.autocomplete = 'username'
  input.name = 'username'
  input.spellcheck = false
  input.autocapitalize = 'none'
  return { field, input }
}

/** A form with one button. While it is being answered the button waits; a refusal goes to its field. */
export function smallForm(o: { fields: { name: string; field: HTMLElement }[]; ok: string; send: () => Promise<void> }): HTMLFormElement {
  const form = el('form', 'account-form')
  const go = button({ label: o.ok, variant: 'primary' })
  go.type = 'submit'
  form.append(...o.fields.map((f) => f.field), go)
  form.onsubmit = async (e) => {
    e.preventDefault()
    if (go.disabled) return
    for (const f of o.fields) setFieldError(f.field, null)
    const empty = o.fields.find((f) => !f.field.querySelector('input')!.value)
    if (empty) {
      setFieldError(empty.field, 'Fill this in.')
      return focusField(empty.field)
    }
    go.disabled = true
    try {
      await o.send()
    } catch (err) {
      const at = o.fields.find((f) => err instanceof Refused && f.name === err.field) ?? o.fields[o.fields.length - 1]
      setFieldError(at.field, (err as Error).message)
      focusField(at.field)
    } finally {
      go.disabled = false
    }
  }
  return form
}

/** User name and password, and a button for each other way in. */
export function signInForm(o: { providers: Who['providers']; next: string; username?: string; done: (p: Person) => void }): HTMLElement {
  const name = nameField(o.username)
  const pass = passwordField('Password', 'current-password')
  const form = smallForm({
    fields: [{ name: 'username', field: name.field }, { name: 'password', field: pass.field }],
    ok: 'Sign in',
    send: async () => {
      try {
        o.done((await accountCall<{ user: Person }>('POST', '/api/auth/login', { username: name.input.value, password: pass.input.value })).user)
      } catch (e) {
        pass.input.value = ''
        throw e
      }
    },
  })
  const wrap = el('div', 'account-ways')
  wrap.append(form)
  if (o.providers.length) {
    const others = el('div', 'account-others')
    others.append(el('span', 'account-or', 'or'))
    for (const p of o.providers) others.append(button({ label: `Continue with ${p.label}`, onClick: () => location.assign(`/api/auth/${encodeURIComponent(p.id)}/start?next=${encodeURIComponent(o.next)}`) }))
    wrap.append(others)
  }
  return wrap
}

let watching = false
/**
 * The session can end under an open editor: it ran out, or somebody ended it. What is on screen may not be
 * saved yet, so the page stays, and the form comes to it.
 */
export function watchSession(): void {
  if (watching) return
  watching = true
  const plain = window.fetch.bind(window)
  let asking = false
  let last: string | undefined
  void whoAmI().then((w) => { last = w.user?.username }, () => {})
  const ask = async () => {
    if (asking) return
    asking = true
    const who = await whoAmI().catch(() => null)
    if (!who || who.signedIn) { asking = false; return }
    const d = new Dialog({ title: 'You are signed out', icon: 'lock-closed', size: 'sm', onClose: () => { asking = false } })
    d.body.append(
      callout('Your session has ended. Sign in here to go on: this page and what is on it stay as they are.'),
      signInForm({
        providers: who.providers,
        next: location.pathname + location.search + location.hash,
        username: last,
        done: (p) => {
          const other = last !== undefined && last !== p.username
          last = p.username
          d.close()
          toast(other ? `Signed in as ${p.username}. Reload the page to see what this user may do.` : 'Signed in again. Repeat what you did last.', 'ok', 6000)
        },
      }),
    )
    d.open()
    if (last) d.body.querySelector<HTMLInputElement>('input[type=password]')?.focus()
  }
  window.fetch = async (...args) => {
    const r = await plain(...args)
    if (r.status === 401 && r.headers.get('X-Piedmont-Sign-In')) void ask()
    return r
  }
}

export async function signOut(): Promise<void> {
  await accountCall('POST', '/api/auth/logout', {})
  location.assign('/login.html')
}
