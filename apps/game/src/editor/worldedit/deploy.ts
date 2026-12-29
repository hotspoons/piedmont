// The Deploy screen: one or more baked worlds, put on the internet as a game anyone can open.
//
// Rich, 2026-09-30: "think through a form where you select one or more world, it queries
// cloudflare, you give a URL for the worker, then it copies the assets up to R2 and bakes and
// deploys the worker."
//
// What a person comes back for is on top: the site that is up, with Update beside it. Under it a new
// one: connect Cloudflare (once), choose the worlds, choose the address. Where the files are kept has
// good defaults and is closed. The deploy itself is a run: its log is the progress.
//
// IT IS PUBLIC. So starting one asks, and the question names the address.

import { api, type DeployCloudflare, type DeployPlan, type DeployRecord, type DeployStatus } from './api'
import { button, confirm, el, toast } from '../../ui/shell'
import { badge, bodyOf, callout, emptyState, focusField, group, keepScroll, progress, readout, select, setFieldError, setGroupError, textField, toggle } from '../../ui/controls'
import type { LogView } from './runs'

export interface DeployOpts {
  host: HTMLElement
  logs: LogView
  /** the world chosen in the editor: what a first deploy is of */
  world: () => string | null
}

const size = (n: number) => (n >= 2 ** 30 ? `${(n / 2 ** 30).toFixed(1)} GB` : `${(n / 2 ** 20).toFixed(1)} MB`)
const day = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const and = (all: string[]) => (all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`)

/**
 * SHIP THE BAKE SOURCES TOO? Off by default: a game deploy carries what the game reads, and the raw
 * OSM, branches and spine files a bake works from — ~520 MB on dc-metro — stay on the volume (Rich,
 * 2026-10-08: "keep my free R2 bucket size down"). Remembered per browser, so whoever deploys a full
 * copy for the editor keeps getting one.
 */
const SOURCES_KEY = 'piedmont.deploy.sources'
function storedSources(): boolean {
  try {
    return localStorage.getItem(SOURCES_KEY) === '1'
  } catch {
    return false
  }
}
function storeSources(on: boolean): void {
  try {
    localStorage.setItem(SOURCES_KEY, on ? '1' : '0')
  } catch {
    /* private window: it just will not stick */
  }
}

/** What was typed for a host name, as the whole name in that domain. `play` and `play.example.com` are the same. */
export function fullHost(typed: string, domain: string): string {
  const host = typed.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/.]+$/, '')
  return !host || host === domain || host.endsWith(`.${domain}`) ? host || domain : `${host}.${domain}`
}

/** What a site may be called: it is the first part of an address. */
export function siteNameProblem(name: string): string | null {
  if (!name) return 'Give the site a name'
  return /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(name) ? null : 'Use lower-case letters, digits and dashes'
}

/** The newest finished deploy of each site: what that address serves now. */
export function liveSites(history: DeployRecord[]): DeployRecord[] {
  const seen = new Set<string>()
  return history.filter((d) => d.state === 'done' && !seen.has(`${d.account}/${d.worker.name}`) && seen.add(`${d.account}/${d.worker.name}`))
}

const addressOf = (d: DeployRecord) => d.worker.hostname ?? d.urls?.[0]?.replace(/^https?:\/\//, '').replace(/\/$/, '') ?? d.worker.name

export class DeployPanel {
  private o: DeployOpts
  private status: DeployStatus | null = null
  private cf: DeployCloudflare | null = null
  private cfFailed = ''
  private plan: DeployPlan | null = null
  private history: DeployRecord[] = []
  private kept: string[] | null = null
  private asking = false
  private planning = false
  private busy = false
  private timer = 0
  private form = {
    worlds: new Set<string>(),
    account: '',
    bucket: '',
    newBucket: '',
    prefix: '',
    prefixTouched: false,
    worker: '',
    workerTouched: false,
    workersDev: true,
    zoneId: '',
    host: '',
    prune: false,
    sources: storedSources(),
  }

  constructor(o: DeployOpts) {
    this.o = o
  }

  async load() {
    try {
      this.status = await api.deployStatus()
      this.history = (await api.deployHistory()).deploys
    } catch (e) {
      this.o.host.replaceChildren(callout(`What is deployed could not be read: ${(e as Error).message}`, 'danger', button({ label: 'Try again', small: true, onClick: () => void this.load() })))
      return
    }
    if (!this.form.worlds.size) {
      const all = this.status.worlds.map((w) => w.slug)
      const here = this.o.world()
      if (all.length === 1) this.form.worlds.add(all[0])
      else if (here && all.includes(here)) this.form.worlds.add(here)
    }
    this.render()
    this.watch()
    if (this.status.token.present && !this.cf && !this.asking) void this.query()
  }

  /** While a deploy is going and this screen is up, see whether it has finished. */
  private watch() {
    clearTimeout(this.timer)
    if (!this.history.some((d) => d.state === 'running')) return
    this.timer = window.setTimeout(async () => {
      if (this.o.host.offsetParent) {
        const next = await api.deployHistory().catch(() => null)
        const key = (all: DeployRecord[]) => all.map((d) => d.id + d.state).join()
        if (next && key(next.deploys) !== key(this.history)) {
          this.history = next.deploys
          this.render()
        }
      }
      this.watch()
    }, 5000)
  }

  private get worlds(): string[] {
    return (this.status?.worlds ?? []).map((w) => w.slug).filter((s) => this.form.worlds.has(s))
  }

  private nameOf(slug: string): string {
    return this.status?.worlds.find((w) => w.slug === slug)?.name || slug
  }

  private names(slugs: string[]): string {
    return and(slugs.map((s) => this.nameOf(s)))
  }

  /** the folder and the site's name follow the chosen worlds until somebody edits them */
  private defaults() {
    const w = this.worlds
    if (!this.form.prefixTouched) {
      const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z').replace('T', '-')
      this.form.prefix = w.length ? `piedmont/${w.length === 1 ? w[0] : `${w[0]}+${w.length - 1}`}-${stamp}` : ''
    }
    if (!this.form.workerTouched) this.form.worker = w.length ? `piedmont-${w.length === 1 ? w[0] : 'worlds'}` : 'piedmont'
  }

  /** the address the form asks for, as far as it is known */
  private address(): string {
    const f = this.form
    const zone = this.cf?.zones.find((z) => z.id === f.zoneId)
    if (zone) return fullHost(f.host, zone.name)
    return f.workersDev ? `${f.worker}.${this.cf?.subdomain ?? '…'}.workers.dev` : ''
  }

  private async query() {
    this.asking = true
    this.cfFailed = ''
    this.render()
    try {
      this.cf = await api.deployCloudflare(this.form.account || null)
      this.form.account = this.cf.account ?? ''
      const names = this.cf.buckets.map((b) => b.name)
      if (this.form.bucket && !names.includes(this.form.bucket)) this.form.bucket = ''
      if (!this.form.bucket && !this.form.newBucket) {
        if (names.length) this.form.bucket = names[0]
        else this.form.newBucket = 'piedmont-games'
      }
    } catch (e) {
      this.cfFailed = (e as Error).message
    } finally {
      this.asking = false
      this.render()
    }
  }

  private async makePlan() {
    this.planning = true
    this.render()
    try {
      this.plan = await api.deployPlan(this.worlds, this.form.sources)
    } catch (e) {
      toast(`Not checked: ${(e as Error).message}`, 'danger', 8000)
    } finally {
      this.planning = false
      this.render()
    }
  }

  /** `replacePrefix`: the copy this one takes over from; the service removes it once the new one is live */
  private async start(replacePrefix: string | null = null) {
    const f = this.form
    this.busy = true
    this.render()
    try {
      // THE TOKEN IS IN THE SERVICE'S MEMORY, and the service restarts on every deploy of the editor
      // itself. Ask again before starting, so "no Cloudflare token" arrives as "connect again"
      // with the field on screen rather than as a bare error after the button (Rich, 2026-09-30).
      const st = await api.deployStatus()
      if (!st.token.present) {
        this.status = st
        this.cf = null
        return toast('The editor has restarted since you connected Cloudflare. Enter the token again.', 'warn', 9000)
      }
      const zone = this.cf?.zones.find((z) => z.id === f.zoneId)
      // a past deploy names its whole host; the zone may not be in the list this token can see
      const hostname = zone ? fullHost(f.host, zone.name) : f.zoneId && f.host ? f.host : null
      const { run } = await api.deployStart({
        worlds: this.worlds,
        account: f.account,
        bucket: f.newBucket.trim() || f.bucket,
        createBucket: true,
        prefix: f.prefix,
        worker: { name: f.worker, workersDev: f.workersDev, hostname, zoneId: hostname ? f.zoneId : null },
        prune: f.prune,
        replacePrefix,
        sources: f.sources,
      })
      f.prefixTouched = false
      void this.o.logs.open(run.id)
      this.history = (await api.deployHistory().catch(() => ({ deploys: this.history }))).deploys
      this.watch()
    } catch (e) {
      toast(`Not started: ${(e as Error).message}`, 'danger', 9000)
    } finally {
      this.busy = false
      this.render()
    }
  }

  /** The form's own Deploy: every missing thing on its field, then one question that names the address. */
  private async deploy(fields: { worlds: HTMLElement; name: HTMLElement; address: HTMLElement; bucket: HTMLElement }) {
    const f = this.form
    setGroupError(fields.worlds, this.worlds.length ? null : 'Choose at least one world')
    setFieldError(fields.name, siteNameProblem(f.worker))
    setGroupError(fields.address, f.workersDev || f.zoneId ? null : 'Choose an address: the free one, or one in your own domain')
    const bucket = f.newBucket.trim() || f.bucket
    setFieldError(fields.bucket, bucket ? (/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket) ? null : 'Use 3 to 63 lower-case letters, digits and dashes') : 'Name a bucket')
    if (!this.worlds.length) return fields.worlds.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    if (siteNameProblem(f.worker)) return focusField(fields.name)
    if (!f.workersDev && !f.zoneId) return fields.address.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    if (fields.bucket.classList.contains('invalid')) {
      fields.bucket.closest('.group')?.classList.remove('collapsed')
      return focusField(fields.bucket)
    }
    const over = liveSites(this.history).find((d) => d.worker.name === f.worker && d.account === f.account)
    const ok = await confirm({
      title: `Put ${this.names(this.worlds)} online?`,
      message: `Anyone with the address ${this.address()} can play.${over ? ` It takes the place of what is there now: ${this.names(over.worlds)}.` : ''}${f.prune ? ' Older copies of these worlds in the bucket are deleted afterwards.' : ''}`,
      ok: 'Deploy',
      icon: 'cloud-arrow-up',
    })
    if (ok) await this.start()
  }

  /**
   * Send this deployment again: same site and address, current bake. The new copy goes up beside
   * the old one, the Worker moves to it, and only then is the old one deleted.
   */
  private async redeploy(d: DeployRecord) {
    const ok = await confirm({
      title: 'Update this site?',
      message: `${addressOf(d)} gets ${this.names(d.worlds)} as ${d.worlds.length === 1 ? 'it is' : 'they are'} baked now. Players keep the old copy until the new one is complete; then the old one is deleted.`,
      ok: 'Update site',
      icon: 'cloud-arrow-up',
    })
    if (!ok) return
    this.loadRecord(d)
    await this.start(d.prefix)
  }

  /**
   * Delete a past deployment: its objects in R2, its ledger line, and this record, after asking.
   * If it is the newest finished deploy of its Worker, that is what the Worker serves right now, and
   * the question says the site will stop working (Rich, 2026-10-08: "a trash icon and have a
   * confirmation dialog").
   */
  private async remove(d: DeployRecord) {
    const live = liveSites(this.history).some((x) => x.id === d.id)
    const ok = await confirm({
      title: live ? 'Take this site down?' : 'Delete this copy?',
      message: `The copy of ${this.names(d.worlds)} from ${day(d.at)}${d.bytes ? ` (${size(d.bytes)})` : ''} is deleted from the bucket ${d.bucket} and cannot be brought back.` +
        (live ? ` ${addressOf(d)} is serving it: the site stops working until you deploy again.` : ' No site is using it.'),
      ok: live ? 'Take it down' : 'Delete',
      danger: true,
      icon: 'trash',
    })
    if (!ok) return
    try {
      await api.deployDelete(d.id)
      this.history = this.history.filter((x) => x.id !== d.id)
      this.render()
      toast('Deleting it. World, under Runs, shows the log.', 'ok', 6000)
    } catch (e) {
      toast(`Not deleted: ${(e as Error).message}`, 'danger', 8000)
    }
  }

  /** Put a past deploy's choices back in the form: the worlds, the site, its address, the bucket, pruning. */
  private loadRecord(d: DeployRecord) {
    const f = this.form
    f.worlds = new Set(d.worlds)
    f.account = d.account
    f.bucket = d.bucket
    f.newBucket = ''
    f.worker = d.worker.name
    f.workerTouched = true
    f.workersDev = d.worker.workersDev !== false
    f.zoneId = d.worker.zoneId ?? ''
    f.host = d.worker.hostname ?? ''
    f.prune = d.prune
    f.prefixTouched = false // this starts a new copy. Update removes the old one once the new one is live.
    this.plan = null
    this.render()
  }

  render() {
    if (this.status) keepScroll(this.o.host, () => this.draw(this.status!))
  }

  private draw(st: DeployStatus) {
    const host = this.o.host
    if (!st.worlds.length) {
      host.replaceChildren(emptyState({ icon: 'cloud-arrow-up', title: 'Nothing to deploy yet', text: 'Bake a world first, under World. Then it can go online from here, for anyone with a browser.' }))
      return
    }
    this.defaults()
    const named = new Set(st.worlds.map((w) => w.slug))
    const usable = this.history.filter((d) => d.worlds.length > 0 && d.worlds.every((w) => named.has(w)))
    const sites = liveSites(usable)
    const running = usable.filter((d) => d.state === 'running')
    const copies = this.copies(usable.filter((d) => !sites.includes(d) && d.state !== 'running'), st)
    host.replaceChildren(
      ...running.map((d) => this.runningCard(d)),
      ...sites.map((d) => this.siteCard(d, st)),
      this.connect(st),
      ...(this.cf ? this.newSite(st, !!sites.length, copies) : copies),
    )
  }

  private runningCard(d: DeployRecord): HTMLElement {
    const card = el('div', 'card world-card')
    const head = el('div', 'world-card-head')
    head.append(el('span', 'card-title', addressOf(d)), badge('Going up', 'accent'))
    card.append(head, el('p', 'card-note', `${this.names(d.worlds)}, started ${day(d.at)}. The log is in World, under Runs.`), progress(null, 'Deploying'))
    return card
  }

  /** what is on the internet now */
  private siteCard(d: DeployRecord, st: DeployStatus): HTMLElement {
    const card = el('div', 'card world-card')
    const head = el('div', 'world-card-head')
    head.append(el('span', 'card-title', addressOf(d)), badge('Online', 'ok'))
    const acts = el('div', 'panel-actions')
    acts.append(
      button({ label: 'Update site', icon: 'cloud-arrow-up', variant: 'primary', disabled: this.busy || !st.token.present, title: st.token.present ? 'Send the worlds as they are baked now' : 'Connect Cloudflare first', onClick: () => void this.redeploy(d) }),
      ...(d.urls?.[0] ? [button({ label: 'Open', icon: 'arrow-top-right-on-square', onClick: () => window.open(d.urls![0], '_blank', 'noopener') })] : []),
      button({ icon: 'trash', variant: 'ghost', title: st.token.present ? 'Take it down' : 'Connect Cloudflare first', disabled: !st.token.present, onClick: () => void this.remove(d) }),
    )
    card.append(head, el('p', 'card-note', `${this.names(d.worlds)}, ${day(d.at)}${d.bytes ? `, ${size(d.bytes)}` : ''}`), acts)
    return card
  }

  private connect(st: DeployStatus): HTMLElement {
    const on = st.token.present && !!this.cf
    const g = group('Cloudflare', { collapsed: on, note: on ? undefined : 'The site runs in your own Cloudflare account. The free plan is enough for a few worlds.' })
    const b = bodyOf(g)
    if (!st.token.present) {
      let typed = ''
      const field = textField({ label: 'API token', value: '', stack: true, placeholder: 'Paste it here', secret: true, note: 'It is kept in the editor’s memory only, and forgotten when the editor restarts. To keep it, set CLOUDFLARE_API_TOKEN in the editor’s environment. How to make one is in docs/guide/cloudflare.md.', onChange: (v) => { typed = v.trim() }, onInput: (v) => { typed = v.trim() } })
      const acts = el('div', 'panel-actions')
      acts.append(button({ label: 'Connect', icon: 'lock-closed', variant: 'primary', onClick: async (ev) => {
        if (!typed) { setFieldError(field, 'Paste the token first'); return focusField(field) }
        const it = ev?.currentTarget as HTMLButtonElement | null
        if (it) it.disabled = true
        try {
          await api.deployToken(typed)
          await this.load()
        } catch (e) {
          if (it) it.disabled = false
          setFieldError(field, `Cloudflare did not take it: ${(e as Error).message}`)
        }
      } }))
      b.append(field, acts)
      return g
    }
    if (this.asking) b.append(progress(null, 'Asking Cloudflare'), el('p', 'panel-hint', 'Asking Cloudflare what is in the account'))
    if (this.cfFailed) b.append(callout(`Cloudflare did not answer: ${this.cfFailed}`, 'danger', button({ label: 'Try again', small: true, onClick: () => void this.query() })))
    if (this.cf) {
      if (this.cf.accounts.length > 1) b.append(select({ label: 'Account', value: this.form.account, stack: true, options: this.cf.accounts.map((a) => ({ value: a.id, label: a.name })), onChange: (v) => { this.form.account = v; this.form.zoneId = ''; this.form.bucket = ''; this.kept = null; void this.query() } }))
      else b.append(readout('Account', this.cf.accounts[0]?.name ?? this.cf.account ?? '', false))
    }
    b.append(readout('Token', st.token.source === 'env' ? 'From the editor’s environment' : 'Entered here, in memory only', false))
    const acts = el('div', 'panel-actions')
    if (this.cf) acts.append(button({ label: 'Read it again', icon: 'arrow-path', variant: 'ghost', disabled: this.asking, onClick: () => void this.query() }))
    if (st.token.source === 'entered') acts.append(button({ label: 'Forget the token', icon: 'trash', variant: 'ghost', onClick: async () => { await api.deployForgetToken().catch((e) => toast((e as Error).message, 'danger')); this.cf = null; await this.load() } }))
    b.append(acts)
    return g
  }

  private newSite(st: DeployStatus, again: boolean, copies: HTMLElement[]): HTMLElement[] {
    const f = this.form
    const cf = this.cf!
    const worlds = group(again ? 'Another site: its worlds' : 'Worlds to put online', { note: 'Several worlds share one address, and the player moves between them.' })
    for (const w of st.worlds) {
      bodyOf(worlds).append(toggle({ label: w.name || w.slug, value: f.worlds.has(w.slug), onChange: (on) => { if (on) f.worlds.add(w.slug); else f.worlds.delete(w.slug); this.plan = null; this.render() } }))
    }

    const where = group('Address')
    const xb = bodyOf(where)
    const line = el('p', 'panel-hint')
    const say = () => { line.textContent = this.address() ? `Players open ${this.address()}` : 'It has no address yet.' }
    const name = textField({ label: 'Site name', value: f.worker, stack: true, onInput: (v) => { f.worker = v.trim(); f.workerTouched = true; say() }, onChange: (v) => { f.worker = v.trim(); f.workerTouched = true; setFieldError(name, siteNameProblem(f.worker)); say() } })
    xb.append(name, toggle({ label: 'Free workers.dev address', value: f.workersDev, note: cf.subdomain ? undefined : 'This account has no workers.dev name yet. Set one in the Cloudflare dashboard, under Workers & Pages.', onChange: (v) => { f.workersDev = v; say() } }))
    if (cf.zones.length) {
      xb.append(select({ label: 'Your own domain', value: f.zoneId, stack: true, options: [{ value: '', label: 'Not used' }, ...cf.zones.map((z) => ({ value: z.id, label: z.name }))], onChange: (v) => { f.zoneId = v; f.host = ''; this.render() } }))
      const zone = cf.zones.find((z) => z.id === f.zoneId)
      if (zone) xb.append(textField({ label: 'Name in that domain', value: f.host, stack: true, placeholder: 'play', note: `Blank uses ${zone.name} itself. Cloudflare sets up the address for you.`, onInput: (v) => { f.host = v.trim(); say() }, onChange: (v) => { f.host = v.trim(); say() } }))
    }
    say()
    xb.append(line)

    const store = group('Where the files are kept', { collapsed: true, note: 'The defaults are good. The files go to an R2 bucket in your account.' })
    const sb = bodyOf(store)
    let bucket = select({ label: 'Bucket', value: f.newBucket ? '' : f.bucket, stack: true, options: [...cf.buckets.map((b) => ({ value: b.name, label: b.name })), { value: '', label: 'A new one' }], onChange: (v) => { f.bucket = v; f.newBucket = v ? '' : 'piedmont-games'; this.kept = null; this.render() } })
    sb.append(bucket)
    if (!f.bucket || f.newBucket) {
      bucket = textField({ label: 'New bucket', value: f.newBucket, stack: true, placeholder: 'piedmont-games', note: 'It is made when you deploy.', onInput: (v) => { f.newBucket = v.trim() }, onChange: (v) => { f.newBucket = v.trim() } })
      sb.append(bucket)
    }
    sb.append(
      textField({ label: 'Folder', value: f.prefix, stack: true, note: 'Each deploy has its own, so an old copy can be deleted whole.', onChange: (v) => { f.prefix = v.trim(); f.prefixTouched = true } }),
      toggle({ label: 'Delete older copies of these worlds', value: f.prune, note: 'After the new one is online.', onChange: (v) => { f.prune = v } }),
      toggle({ label: 'Send the map sources too', value: f.sources, note: 'What a bake works from. The game does not read it, and it can be half a gigabyte.', onChange: (v) => { f.sources = v; storeSources(v); this.plan = null; this.render() } }),
    )
    if (f.bucket && !f.newBucket) {
      if (this.kept) {
        const ul = el('ul', 'plain-list')
        ul.append(...this.kept.map((t) => el('li', '', t)))
        sb.append(this.kept.length ? ul : el('p', 'panel-hint', 'No deploys are recorded in that bucket.'))
      } else sb.append(button({ label: 'What is in the bucket', icon: 'queue-list', variant: 'ghost', onClick: async () => {
        try {
          const { deployments } = await api.deployRevisions(f.account, f.bucket)
          this.kept = deployments.map((d) => `${this.names(d.worlds)}, ${day(d.at)}, ${size(d.bytes)}, in ${d.prefix}`)
          this.render()
        } catch (e) {
          toast(`Not read: ${(e as Error).message}`, 'danger', 8000)
        }
      } }))
    }

    const p = this.plan
    const bad = !!p?.problems.length
    const go = el('div', 'panel-actions panel-save')
    go.append(
      button({ label: this.busy ? 'Starting' : 'Deploy', icon: 'cloud-arrow-up', variant: 'primary', disabled: this.busy || bad, onClick: () => void this.deploy({ worlds, name, address: where, bucket }) }),
      button({ label: this.planning ? 'Checking' : 'Check first', icon: 'beaker', disabled: this.planning || !this.worlds.length, title: 'See what would be sent, without sending it', onClick: () => void this.makePlan() }),
    )
    return [worlds, where, store, ...(p ? [this.planGroup(p)] : []), ...copies, go]
  }

  private planGroup(p: DeployPlan): HTMLElement {
    const g = group('What would be sent')
    const b = bodyOf(g)
    const lines = (all: string[]) => {
      if (all.length === 1) return all[0]
      const ul = el('ul', 'plain-list')
      ul.append(...all.map((t) => el('li', '', t)))
      return ul
    }
    if (p.problems.length) b.append(callout(lines(p.problems), 'danger'))
    if (p.warnings.length) b.append(callout(lines(p.warnings), 'warn'))
    if (!p.problems.length && !p.warnings.length) b.append(callout('Everything these worlds use was found.', 'ok'))
    const builds = Object.values(p.assets.builds).reduce((n, v) => n + v.length, 0)
    b.append(
      readout('In all', `${size(p.bytes)}, ${p.count.toLocaleString()} files`, false),
      ...Object.entries(p.byGroup).map(([k, v]) => readout(k.charAt(0).toUpperCase() + k.slice(1), `${size(v.bytes)}, ${v.objects.toLocaleString()} files`, false)),
      ...(p.app ? [readout('The game itself', `${size(p.app.bytes)}, ${p.app.files.toLocaleString()} files`, false)] : []),
      readout('Levels', p.levels.length ? p.levels.join(', ') : 'None: it opens as a world to explore', false),
      readout('From the library', `${p.assets.items.length} models${builds ? `, ${builds} builds` : ''}`, false),
    )
    // what the game still loads whole: each one is a monolith waiting to be cut into tiles
    if (p.largest?.length) b.append(readout('Largest', p.largest.slice(0, 4).map((o) => `${o.key.split('/').slice(2).join('/')} ${size(o.bytes)}`).join(', '), false))
    return g
  }

  /** copies in the bucket that no site uses, and deploys that failed */
  private copies(all: DeployRecord[], st: DeployStatus): HTMLElement[] {
    if (!all.length) return []
    const g = group(`Earlier deploys (${all.length})`, { collapsed: true, note: 'Copies that are not online. They take up space in the bucket until you delete them.' })
    const list = el('div', 'list')
    for (const d of all.slice(0, 20)) {
      const row = el('div', 'list-row')
      const main = el('div', 'list-main')
      main.append(el('span', '', `${this.names(d.worlds)} at ${addressOf(d)}`), el('span', 'list-sub', `${day(d.at)}${d.bytes ? `, ${size(d.bytes)}` : ''}`))
      row.append(main, ...(d.state === 'failed' ? [badge('Failed', 'danger')] : []),
        button({ icon: 'arrow-uturn-left', variant: 'ghost', small: true, title: 'Use its settings again', onClick: () => { this.loadRecord(d); toast('Its settings are in the form. Nothing is sent until you press Deploy.', 'info', 4000) } }),
        button({ icon: 'trash', variant: 'ghost', small: true, title: 'Delete this copy', disabled: !st.token.present, onClick: () => void this.remove(d) }))
      list.append(row)
    }
    bodyOf(g).append(list)
    return [g]
  }
}
