// Settings, Account and Users: your own password, and for an administrator everybody else.
import { badge, bodyOf, callout, group, readout, select } from '../../ui/controls'
import { Dialog, button, confirm, contextMenu, el, toast } from '../../ui/shell'
import { Refused, accountCall, nameField, passwordField, signOut, smallForm, whoAmI, type Person, type Who } from './signin'

const ROLE: Record<Person['role'], string> = { admin: 'Administrator', user: 'User' }
const CAN = 'An administrator also publishes, imports, runs Blender, changes the settings and adds people. Both make and change worlds, levels and programs.'

export function buildAccount(host: HTMLElement): void {
  void whoAmI().then((w) => drawAccount(host, w), (e: Error) => host.replaceChildren(callout(e.message, 'danger')))
}

function drawAccount(host: HTMLElement, w: Who): void {
  if (w.off || !w.user) {
    host.replaceChildren(callout('Signing in is switched off on this editor (PIEDMONT_EDITOR_AUTH=off). It answers only on this machine, and whoever uses this machine is an administrator.', 'warn'))
    return
  }
  const u = w.user
  const me = group('You')
  const out = button({ label: 'Sign out', icon: 'lock-closed', onClick: () => void signOut().catch((e: Error) => toast(e.message, 'warn', 6000)) })
  out.classList.add('account-out')
  bodyOf(me).append(readout('Signed in as', u.username, false), readout('Role', ROLE[u.role], false), out)
  host.replaceChildren(me)
  if (u.provider !== 'local') return
  const pw = group('Password')
  const draw = () => {
    const was = passwordField('Present password', 'current-password')
    const one = passwordField('New password', 'new-password', 'At least 12 characters. A few words in a row are easy to remember.')
    const two = passwordField('The new one again', 'new-password')
    // for the browser's password manager, which files a password under a name
    const name = nameField(u.username)
    name.field.hidden = true
    const form = smallForm({
      fields: [{ name: 'current', field: was.field }, { name: 'password', field: one.field }, { name: 'again', field: two.field }],
      ok: 'Change the password',
      send: async () => {
        if (one.input.value !== two.input.value) throw new Refused('The two are not the same.', 'again')
        await accountCall('POST', '/api/auth/password', { current: was.input.value, password: one.input.value })
        draw()
        toast('Password changed. Your other browsers are signed out.', 'ok', 6000)
      },
    })
    form.prepend(name.field)
    bodyOf(pw).replaceChildren(form)
  }
  draw()
  host.append(pw)
}

/** A password somebody else has to be given: shown now and never again. */
function showOnce(name: string, password: string): void {
  const d = new Dialog({ title: `Password for ${name}`, icon: 'user', size: 'sm' })
  const code = el('code', 'account-once', password)
  d.body.append(callout('Shown once. Give it to them, and ask them to change it in Settings, Account.'), code)
  d.footer(
    button({ label: 'Copy', icon: 'link', onClick: () => void navigator.clipboard?.writeText(password).then(() => toast('Password copied', 'ok'), () => toast('The browser blocked the clipboard. Select it and copy.', 'warn')) }),
    button({ label: 'Done', variant: 'primary', onClick: () => d.close() }),
  ).open()
}

export function buildUsers(host: HTMLElement, meId: string | null): void {
  const list = el('div', 'account-list')
  const add = group('Add somebody')
  host.replaceChildren(el('p', 'panel-hint', CAN), list, add)

  const load = async () => {
    try {
      const { users } = await accountCall<{ users: Person[] }>('GET', '/api/users')
      list.replaceChildren(...users.map(row))
    } catch (e) {
      list.replaceChildren(callout((e as Error).message, 'danger'))
    }
  }
  const change = async (u: Person, patch: object, said: string) => {
    try {
      const r = await accountCall<{ password?: string }>('PUT', `/api/users/${encodeURIComponent(u.id!)}`, patch)
      if (r.password) showOnce(u.username, r.password)
      else toast(said, 'ok')
    } catch (e) {
      toast((e as Error).message, 'warn', 6000)
    }
    await load()
  }
  const row = (u: Person) => {
    const n = el('div', 'account-row')
    const name = el('div', 'account-name')
    name.append(el('strong', '', u.username), ...(u.id === meId ? [badge('you')] : []), ...(u.disabled ? [badge('switched off', 'warn')] : []), ...(u.provider === 'local' ? [] : [badge(u.provider ?? '')]))
    name.append(el('span', 'account-seen', u.lastLogin ? `Last signed in ${new Date(u.lastLogin).toLocaleString()}` : 'Has not signed in yet'))
    const role = select<Person['role']>({ value: u.role, options: [{ value: 'admin', label: ROLE.admin }, { value: 'user', label: ROLE.user }], onChange: (v) => void change(u, { role: v }, `${u.username} is ${v === 'admin' ? 'an administrator' : 'a user'} now`) })
    const pick = role.querySelector('select')!
    pick.setAttribute('aria-label', `Role of ${u.username}`)
    // from another service the role comes with the person, at every sign-in
    if (u.provider !== 'local') { pick.disabled = true; pick.title = 'Decided by the service they sign in with' }
    const more = button({
      icon: 'ellipsis-horizontal',
      title: `More for ${u.username}`,
      variant: 'ghost',
      onClick: (e) => {
        const at = (e.currentTarget as HTMLElement).getBoundingClientRect()
        contextMenu({ x: at.left, y: at.bottom + 4 }, [
          ...(u.provider === 'local' ? [{ label: 'Make a new password', icon: 'arrow-path' as const, onPick: () => void ask(`Make a new password for ${u.username}?`, 'The present one stops working and every browser signed in as this user is signed out.', 'Make a new password', () => change(u, { password: '' }, '')) }] : []),
          { label: u.disabled ? 'Switch on again' : 'Switch off', icon: 'lock-closed', onPick: () => void change(u, { disabled: !u.disabled }, u.disabled ? `${u.username} can sign in again` : `${u.username} is signed out and cannot sign in`) },
          'separator',
          { label: 'Remove', icon: 'trash', danger: true, onPick: () => void ask(`Remove ${u.username}?`, 'They are signed out at once. The worlds and everything else they made stay.', 'Remove', async () => {
            try { await accountCall('DELETE', `/api/users/${encodeURIComponent(u.id!)}`) } catch (e) { toast((e as Error).message, 'warn', 6000) }
            await load()
          }) },
        ])
      },
    })
    n.append(name, role, more)
    return n
  }
  const ask = async (title: string, message: string, ok: string, then: () => Promise<void>) => { if (await confirm({ title, message, ok, danger: true })) await then() }

  let role: Person['role'] = 'user'
  const drawAdd = () => {
    const name = nameField()
    name.input.autocomplete = 'off'
    role = 'user'
    const form = smallForm({
      fields: [{ name: 'username', field: name.field }],
      ok: 'Add, and make a password',
      send: async () => {
        const r = await accountCall<{ user: Person; password: string }>('POST', '/api/users', { username: name.input.value, role })
        showOnce(r.user.username, r.password)
        drawAdd()
        await load()
      },
    })
    form.insertBefore(select<Person['role']>({ label: 'Role', stack: true, value: 'user', options: [{ value: 'user', label: ROLE.user }, { value: 'admin', label: ROLE.admin }], onChange: (v) => { role = v } }), form.lastElementChild)
    bodyOf(add).replaceChildren(form)
  }
  drawAdd()
  void load()
}
