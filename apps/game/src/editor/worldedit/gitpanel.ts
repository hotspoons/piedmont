// Settings, Git: a history of what people made, and a copy of it somewhere else.
//
// Rich, 2026-09-28: "being able to hook the games code base and assets up to a git lfs repo would
// be a nice touch. We'll need a way to manage git credentials to push to a remote repo."
//
// WHAT THIS SHOWS BEFORE IT DOES ANYTHING. The volume is 64 GB on the machine this was written on
// and 56 of that is re-fetchable cache. So the SCAN is here, what is actually there by format, and
// the question before a push says how much, because "this will push 4.2 GB of .ktx2" is something to
// find out before pressing a button rather than eleven minutes into it.
//
// THE SECRET IS WRITE-ONLY. It is sent once, stored server-side in a 0600 file git reads, and never
// comes back: the panel shows which host it is for and who it is for, and has no way to display it.
// A field that can show a token is a field that ends up in a screenshot.
import { api } from './api'
import type { GitScan, GitStatus } from './gittypes'
import { badge, bodyOf, callout, focusField, group, keepScroll, progress, readout, segmented, setFieldError, textArea, textField, toggle } from '../../ui/controls'
import { button, confirm, el, toast } from '../../ui/shell'

const size = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : n >= 1e3 ? `${(n / 1e3).toFixed(0)} KB` : `${n} bytes`)
const count = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? '' : 's'}`

/** Why an address cannot be pushed to, before the service says so. The rule is gitrepo.mjs. */
export function remoteProblem(url: string): string | null {
  if (!url) return 'Paste the address of an empty repository'
  if (/^https?:\/\/[^/]*@/.test(url)) return 'Leave the name and token out of the address. They go under Access'
  return /^(https:\/\/[\w.-]+(:\d+)?\/[\w./~-]+|git@[\w.-]+:[\w./~-]+)$/.test(url) ? null : 'It starts with https:// or git@'
}

export interface GitPanelOpts {
  host: HTMLElement
  refresh: () => void
}

export class GitPanel {
  private readonly o: GitPanelOpts
  private status: GitStatus | null = null
  private failed = ''
  private scan: GitScan | null = null
  private remote: string | null = null
  private bakes = false
  private busy = ''
  private message = ''
  private access: { kind: 'https-token' | 'ssh-key'; host: string | null; username: string | null; secret: string } = { kind: 'https-token', host: null, username: null, secret: '' }

  constructor(o: GitPanelOpts) {
    this.o = o
  }

  async load(): Promise<void> {
    try {
      this.status = await api.gitStatus()
      this.failed = ''
    } catch (e) {
      this.failed = (e as Error).message
    }
    this.render()
    // walks the whole volume, so it does not hold the rest of the panel up
    void api.gitScan().then((s) => { this.scan = s; this.render() }, () => {})
  }

  private async act(doing: string, failed: string, fn: () => Promise<unknown>): Promise<void> {
    if (this.busy) return
    this.busy = doing
    this.render()
    try {
      await fn()
    } catch (e) {
      toast(`${failed}: ${(e as Error).message}`, 'danger', 9000)
    } finally {
      this.busy = ''
      await this.load()
    }
  }

  render(): void {
    // a scan that lands while somebody is typing must not take the field from under them
    const at = document.activeElement
    if (at instanceof HTMLElement && this.o.host.contains(at) && /^(INPUT|TEXTAREA)$/.test(at.tagName) && !this.busy) {
      at.addEventListener('blur', () => setTimeout(() => this.render()), { once: true })
      return
    }
    keepScroll(this.o.host, () => this.draw())
  }

  private draw(): void {
    const st = this.status
    if (this.failed || !st) {
      this.o.host.replaceChildren(this.failed
        ? callout(`The history could not be read: ${this.failed}`, 'danger', button({ label: 'Try again', small: true, onClick: () => void this.load() }))
        : el('p', 'panel-hint', 'Reading'))
      return
    }
    this.o.host.replaceChildren(
      this.card(st),
      ...(st.repo ? [this.save(st)] : [this.address(st)]),
      this.accessGroup(st),
      ...(st.repo ? [this.address(st)] : []),
      ...(this.scan ? [this.contents(this.scan)] : []),
    )
  }

  private card(st: GitStatus): HTMLElement {
    const n = st.changed.length + st.untracked
    const card = el('div', 'card world-card')
    const head = el('div', 'world-card-head')
    head.append(
      el('span', 'card-title', st.repo ? (st.remote?.replace(/^https?:\/\//, '').replace(/\.git$/, '') ?? 'History on this machine') : 'No history yet'),
      !st.repo ? badge('Not set up') : n ? badge(count(n, 'change'), 'warn') : st.ahead ? badge('Not pushed', 'warn') : badge('Up to date', 'ok'),
    )
    card.append(head, el('p', 'card-note', st.repo
      ? [st.lastCommit ? `Last commit: ${st.lastCommit}` : 'Nothing is committed yet', st.ahead ? `${count(st.ahead, 'commit')} to push` : '', st.behind ? `${count(st.behind, 'commit')} to pull` : ''].filter(Boolean).join('. ')
      : 'Git keeps every version of your worlds, levels, programs and models, and a copy on a server such as GitHub.'))
    if (this.busy) card.append(progress(null, this.busy), el('p', 'panel-hint', this.busy))
    if (st.error) card.append(callout(st.error, 'danger'))
    if (!st.lfs) card.append(callout('git-lfs is not installed where the editor runs. Large files would be stored whole, and the repository would soon be too big to download.', 'warn'))
    return card
  }

  private save(st: GitStatus): HTMLElement {
    const n = st.changed.length + st.untracked
    const g = group('Save a version')
    const b = bodyOf(g)
    if (n) {
      const msg = textArea({ label: 'What changed', value: this.message, rows: 2, placeholder: 'Dusk look for Crofton, and the rooftop program', onChange: (v) => { this.message = v } })
      msg.querySelector('textarea')?.addEventListener('input', (e) => { this.message = (e.target as HTMLTextAreaElement).value })
      b.append(msg)
      if (st.changed.length) {
        const more = group(`Changed files (${st.changed.length})`, { collapsed: true })
        const ul = el('ul', 'plain-list')
        ul.append(...st.changed.slice(0, 200).map((c) => el('li', 'mono', c.file)))
        bodyOf(more).append(ul)
        b.append(more)
      }
      const acts = el('div', 'panel-actions')
      acts.append(button({ label: `Commit ${count(n, 'file')}`, icon: 'check', variant: 'primary', disabled: !!this.busy, onClick: () => {
        if (!this.message.trim()) { setFieldError(msg, 'Say what changed'); return focusField(msg) }
        void this.act('Committing', 'Not committed', async () => {
          const r = await api.gitCommit(this.message.trim())
          this.message = ''
          toast(r.committed ? `${count(r.files ?? n, 'file')} committed` : r.why ?? 'Nothing had changed', r.committed ? 'ok' : 'info')
        })
      } }))
      b.append(acts)
    } else b.append(el('p', 'panel-hint', 'Everything is committed.'))
    const acts = el('div', 'panel-actions')
    acts.append(button({
      label: st.ahead ? `Push ${count(st.ahead, 'commit')}` : 'Push',
      icon: 'cloud-arrow-up',
      variant: n ? 'default' : 'primary',
      disabled: !!this.busy || !st.remote || !st.lastCommit,
      title: !st.remote ? 'Give it an address first' : !st.lastCommit ? 'Commit something first' : undefined,
      onClick: async () => {
        const s = this.scan
        if (!(await confirm({ title: 'Push to the server?', message: `Your commits go to ${st.remote}. Anyone who can read that repository can read them.${s && !st.upstream ? ` The first push sends about ${size(s.bytes)}.` : ''}`, ok: 'Push', icon: 'cloud-arrow-up' }))) return
        void this.act('Pushing. Large files go one at a time, so the first push takes a while', 'Not pushed', async () => { await api.gitPush(); toast('Pushed', 'ok') })
      },
    }))
    if (st.behind) acts.append(button({ label: `Pull ${count(st.behind, 'commit')}`, icon: 'arrow-down-tray', disabled: !!this.busy, onClick: async () => {
      if (!(await confirm({ title: `Pull ${count(st.behind, 'commit')}?`, message: `Files that changed on the server replace the ones here.${n ? ' Commit your own changes first, or git may refuse.' : ''}`, ok: 'Pull', icon: 'arrow-down-tray' }))) return
      void this.act('Pulling', 'Not pulled', async () => { await api.gitPull(); toast('Pulled', 'ok') })
    } }))
    b.append(acts)
    return g
  }

  private address(st: GitStatus): HTMLElement {
    const g = group(st.repo ? 'Where it goes' : 'Set it up', { collapsed: st.repo && !!st.remote })
    const b = bodyOf(g)
    const value = () => (this.remote ?? st.remote ?? '').trim()
    const field = textField({ label: 'Repository address', value: value(), stack: true, placeholder: 'https://github.com/you/your-worlds.git', note: 'Make an empty private repository there first, then paste its address.', onInput: (v) => { this.remote = v }, onChange: (v) => { this.remote = v } })
    const acts = el('div', 'panel-actions')
    acts.append(button({ label: st.repo ? 'Save' : 'Set it up', icon: 'check', variant: st.repo ? 'default' : 'primary', disabled: !!this.busy, onClick: () => {
      const wrong = remoteProblem(value())
      setFieldError(field, wrong)
      if (wrong) return focusField(field)
      void this.act('Setting it up', 'Not set up', async () => { await api.gitInit({ remote: value(), bakes: this.bakes }); this.remote = null })
    } }))
    b.append(field, toggle({ label: 'Keep baked worlds too', value: this.bakes, note: 'Gigabytes for each world. A world can always be baked again from its definition, so this is off.', onChange: (v) => { this.bakes = v } }), acts)
    return g
  }

  private accessGroup(st: GitStatus): HTMLElement {
    const c = st.credential
    const a = this.access
    const g = group('Access', { collapsed: c.set, note: c.set ? undefined : 'What lets the editor write to that repository. It is stored where the editor runs, and nothing here can show it again.' })
    const b = bodyOf(g)
    if (c.set) b.append(readout('Stored', c.kind === 'ssh-key' ? 'An SSH key' : `A token for ${c.host}${c.username ? `, as ${c.username}` : ''}`, false))
    const kind = el('div', 'define-tool')
    kind.append(el('span', 'field-label', c.set ? 'Replace it with' : 'Sign in with'), segmented({ label: 'Sign in with', value: a.kind, options: [{ value: 'https-token', label: 'A token' }, { value: 'ssh-key', label: 'An SSH key' }], onChange: (v) => { a.kind = v; a.secret = ''; this.draw() } }))
    b.append(kind)
    const host = () => (a.host ?? c.host ?? (st.remote ?? this.remote ?? '').match(/^https:\/\/([^/]+)/)?.[1] ?? 'github.com').trim()
    const user = () => (a.username ?? c.username ?? '').trim()
    let need: [HTMLElement, () => string | null][]
    if (a.kind === 'https-token') {
      const h = textField({ label: 'Server', value: host(), stack: true, onInput: (v) => { a.host = v }, onChange: (v) => { a.host = v } })
      const u = textField({ label: 'User name', value: user(), stack: true, onInput: (v) => { a.username = v }, onChange: (v) => { a.username = v } })
      const t = textField({ label: 'Token', value: a.secret, stack: true, secret: true, note: 'A personal access token that may write to the repository.', onInput: (v) => { a.secret = v }, onChange: (v) => { a.secret = v } })
      need = [[h, () => (host() ? null : 'Which server is it for?')], [u, () => (user() ? null : 'Whose token is it?')], [t, () => (a.secret.trim() ? null : 'Paste the token')]]
    } else {
      const k = textArea({ label: 'Private key', value: '', rows: 4, placeholder: 'Paste the whole file, first and last line too', note: 'Use a key made for this, without a passphrase.', onChange: (v) => { a.secret = v } })
      k.querySelector('textarea')?.addEventListener('input', (e) => { a.secret = (e.target as HTMLTextAreaElement).value })
      need = [[k, () => (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(a.secret) ? null : 'That is not a private key')]]
    }
    const acts = el('div', 'panel-actions')
    acts.append(button({ label: c.set ? 'Replace' : 'Save access', icon: 'lock-closed', variant: c.set ? 'default' : 'primary', disabled: !!this.busy, onClick: () => {
      for (const [f, why] of need) setFieldError(f, why())
      const first = need.find(([, why]) => why())
      if (first) return focusField(first[0])
      void this.act('Saving', 'Not saved', async () => {
        await api.gitCredential(a.kind === 'ssh-key' ? { kind: 'ssh-key', secret: a.secret } : { kind: 'https-token', host: host(), username: user(), secret: a.secret.trim() })
        a.secret = ''
        toast('Access saved', 'ok')
      })
    } }))
    if (c.set) acts.append(button({ label: 'Forget it', icon: 'trash', variant: 'ghost', disabled: !!this.busy, onClick: async () => {
      if (await confirm({ title: 'Forget the access?', message: 'Pushing stops working until you give it another token or key.', ok: 'Forget it', danger: true })) void this.act('Forgetting', 'Not done', () => api.gitClearCredential())
    } }))
    b.append(...need.map(([f]) => f), acts)
    return g
  }

  private contents(s: GitScan): HTMLElement {
    const g = group(`What is kept (${count(s.files, 'file')}, ${size(s.bytes)})`, { collapsed: true, note: 'Worlds, levels, programs, places, models, and the looks of each world. Downloads and the working files of a bake are left out.' })
    const b = bodyOf(g)
    b.append(...s.exts.slice(0, 10).map((e) => readout(`.${e.ext}`, `${count(e.files, 'file')}, ${size(e.bytes)}${e.lfs ? ', as large files' : ''}`, false)))
    if (s.truncated) b.append(el('p', 'panel-hint', 'There are more than 200,000 files, so the true numbers are higher.'))
    return g
  }
}
