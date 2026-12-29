// Running a bake, watching it, and publishing what comes out.
//
// THE LOG TAIL IS A setTimeout LOOP READING BYTE OFFSETS, and everything about that is deliberate.
// `GET /api/runs/<id>/log?offset=N` returns the bytes after N and the file's size; the poll asks
// again from wherever it got to. No EventSource (it needs proxy buffering off at the ingress and
// dies on a rolling update), and no `requestAnimationFrame` anywhere near it — rAF does not fire
// in a background tab, which is exactly the tab a person leaves a forty-minute bake in. A
// background `setTimeout` is clamped to about 1 Hz, which for a log tail is fine and is the
// difference between "slower" and "stopped".
//
// The poll also survives a reload and a pod restart: the log is a file on the volume, so the tail
// picks up from byte 0 of whatever is there.
import { Dialog, button, confirm, el, toast } from '../../ui/shell'
import { badge, bodyOf, callout, emptyState, group, progress, readout, select } from '../../ui/controls'
import { buildSettingsGroup } from './settingspanel'
import { buildLogos } from './logospanel'
import { api, type Run, type World } from './api'
import { downloadBakeGroup } from './transfer'
import { format as gameHash } from '../../url'
import { worldBadge, worldName, worldSize } from './frame'

const STATE: Record<Run['state'], { word: string; kind: '' | 'ok' | 'warn' | 'danger' | 'accent' }> = {
  starting: { word: 'Starting', kind: 'accent' },
  queued: { word: 'Waiting', kind: 'accent' },
  running: { word: 'Running', kind: 'accent' },
  done: { word: 'Done', kind: 'ok' },
  failed: { word: 'Failed', kind: 'danger' },
}
const chip = (state: Run['state']) => badge(STATE[state].word, STATE[state].kind)
const over = (r: Run) => r.state === 'done' || r.state === 'failed'

/** What a run is doing, in words. The label the service gives is a command's name. */
function runTitle(r: Run, worlds: World[]): string {
  const w = worlds.find((x) => x.slug === r.slug)
  const name = w ? worldName(w) : r.slug
  if (r.kind === 'bake') return `Bake ${name}`
  if (r.kind === 'refresh') return `Update climate and sky, ${name}`
  if (r.kind === 'logos') return `Update shop logos, ${name}`
  if (r.kind === 'publish') return r.slug && r.slug !== 'all' ? `Upload ${name}` : 'Upload all worlds'
  return r.label.charAt(0).toUpperCase() + r.label.slice(1)
}

/** Stopping a run throws away what it has done so far, so it asks. */
async function stopRun(r: Run): Promise<boolean> {
  if (!(await confirm({ title: 'Stop this run?', message: `${r.label} has been going for ${when(r).replace(' so far', '')}. What it has not finished is lost.`, ok: 'Stop it', danger: true, icon: 'stop' }))) return false
  try {
    await api.cancel(r.id)
    return true
  } catch (e) {
    toast(`Not stopped: ${(e as Error).message}`, 'danger', 8000)
    return false
  }
}

/** A live tail of one run's log, in a dialog. One at a time; opening another replaces it. */
export class LogView {
  dialog: Dialog
  private pre = el('pre', 'run-log')
  private head = el('div', 'run-head')
  private bar = progress(null, 'Running')
  private shown = ''
  private offset = 0
  private timer = 0
  private id: string | null = null
  private stick = true

  constructor() {
    this.dialog = new Dialog({ title: 'Log', icon: 'queue-list', size: 'lg', onClose: () => this.stop() })
    this.pre.tabIndex = 0
    this.pre.setAttribute('aria-label', 'Log')
    this.dialog.body.append(this.head, this.bar, this.pre)
    this.dialog.body.classList.add('run-body')
    // "follow the tail unless the reader has scrolled up" — the one behaviour every log viewer
    // needs and the one that is always missing.
    this.pre.addEventListener('scroll', () => {
      this.stick = this.pre.scrollTop + this.pre.clientHeight >= this.pre.scrollHeight - 24
    })
  }

  async open(id: string) {
    this.stop()
    this.id = id
    this.offset = 0
    this.stick = true
    this.pre.textContent = ''
    this.shown = ''
    this.dialog.open()
    await this.tick()
  }

  stop() {
    clearTimeout(this.timer)
    this.timer = 0
    this.id = null
  }

  /** The run whose log is on screen, if the viewer is open. */
  showing(): string | null {
    return this.id
  }

  /** Close the viewer when the run it is showing has been removed from the history. */
  closeIf(id: string) {
    if (this.id === id) this.dialog.close()
  }

  private async tick() {
    const id = this.id
    if (!id) return
    try {
      const [{ run }, chunk] = await Promise.all([api.run(id), api.log(id, this.offset)])
      this.offset = chunk.offset
      if (chunk.text) {
        this.pre.append(document.createTextNode(chunk.text))
        if (this.stick) this.pre.scrollTop = this.pre.scrollHeight
      }
      // only when the state moves: this runs every two seconds, and a button rebuilt under the
      // pointer is a button that does not press
      if (this.shown !== run.state) {
        this.shown = run.state
        this.head.replaceChildren(chip(run.state), el('span', 'run-title', run.label), liveMeta(run))
        this.bar.hidden = over(run)
        this.dialog.footer(
          button({ label: 'Copy the log', icon: 'document-duplicate', variant: 'ghost', onClick: () => void navigator.clipboard.writeText(this.pre.textContent ?? '').then(() => toast('Copied', 'ok'), () => toast('The browser would not copy it', 'warn')) }),
          over(run)
            ? button({ label: 'Close', onClick: () => this.dialog.close() })
            : button({ label: 'Stop this run', icon: 'stop', variant: 'danger', onClick: () => void stopRun(run) }),
        )
      }
      if (over(run)) {
        // one last read, so the final lines written between the two calls above are not lost
        const last = await api.log(id, this.offset)
        if (last.text) this.pre.append(document.createTextNode(last.text))
        if (this.stick) this.pre.scrollTop = this.pre.scrollHeight
        this.stop()
        return
      }
    } catch (e) {
      this.pre.append(document.createTextNode(`\n(the log could not be read: ${(e as Error).message}; trying again)\n`))
    }
    if (this.id) this.timer = window.setTimeout(() => void this.tick(), 2000)
  }
}

export interface RunsOpts {
  host: HTMLElement
  logs: LogView
  worlds: () => World[]
  selected: () => string | null
  /** a run finished — the world list's "baked" state has moved and wants re-reading */
  onFinished: () => void
  /** re-read the world list, after an uploaded archive brought a new baked world with it */
  refreshWorlds: () => Promise<void>
  /** open the baked world in the Place screen */
  onPlace: () => void
  /** go and draw this world's area */
  onDefine: () => void
}

/**
 * The live run's line: where it is running, and how long it has been.
 *
 * TICKING, because the panel itself only re-renders on the four-second poll and a duration that
 * jumps in four-second steps reads as a stuck number. One `setInterval` per row, stopped when the
 * row leaves the DOM, so a closed panel is not running a clock.
 */
function liveMeta(run: Run): HTMLElement {
  const meta = el('span', 'run-meta')
  meta.title = [startedAt(run), `on ${run.runner === 'local' ? 'this server' : 'the cluster'}`, run.job, run.pod].filter(Boolean).join(', ')
  const say = () => { meta.textContent = when(run) }
  say()
  if (over(run)) return meta
  // not on the page yet on the first turn: it stops once it has been there and gone
  let seen = false
  const timer = setInterval(() => {
    if (meta.isConnected) seen = true
    else if (seen) return clearInterval(timer)
    say()
  }, 1000)
  return meta
}

/** The Bake panel: what exists, what has been baked, what is running. */
export class RunsPanel {
  /** Set once config arrives; null means publishing is off and the panel says why. */
  bucket: { bucket: string; endpoint: string; prefix: string } | null = null
  runner = 'local'
  /** The runner's shard thresholds, from /api/config (`runs.shard`). 0 = it shards nothing. */
  shard = { aboveM: 0, sideM: 0, maxShards: 0 }

  private o: RunsOpts
  private runs: Run[] = []
  /** the run list could not be read: said on the panel, since "nothing has run" would be a guess */
  private down: string | null = null
  /** what the panel was last drawn from; an unchanged answer does not redraw it under the pointer */
  private drawn = ''
  /** off screen, a poll that was already in flight must not draw over whatever replaced this */
  private on = false
  private live = new Set<string>()
  private timer = 0
  /** 0 = automatic (the runner's own plan), 1 = one Job, N = at most N blocks. */
  private blocks = 0
  /** the world `blocks` was chosen for, so picking another world starts back at automatic */
  private blocksFor = ''
  /** how far the ground goes on past the edge, km; '' is the bake's own reach */
  private outerKm = ''

  constructor(o: RunsOpts) {
    this.o = o
  }

  /** Poll the run list while this panel is on screen. A timer, for the same reason as the tail. */
  start() {
    this.on = true
    void this.refresh()
    clearTimeout(this.timer)
    const loop = async () => {
      await this.refresh()
      if (!this.on) return
      this.timer = window.setTimeout(loop, this.runs.some((r) => !over(r)) ? 4000 : 15000)
    }
    this.timer = window.setTimeout(loop, 4000)
  }

  stop() {
    this.on = false
    clearTimeout(this.timer)
    this.timer = 0
  }

  async refresh() {
    try {
      this.runs = (await api.runs()).runs
      this.down = null
    } catch (e) {
      this.down = (e as Error).message
    }
    // A run that was live and is not any more changed something on the volume: a bake wrote a
    // site, a publish wrote the bucket's index. Tell the page so "baked" stops lying.
    const nowLive = new Set(this.runs.filter((r) => r.state === 'running' || r.state === 'queued' || r.state === 'starting').map((r) => r.id))
    let finished = false
    for (const id of this.live) if (!nowLive.has(id)) finished = true
    this.live = nowLive
    if (finished) this.o.onFinished()
    if (this.on && this.drawn !== this.state()) this.render()
  }

  private state(): string {
    const w = this.o.worlds().find((x) => x.slug === this.o.selected())
    return JSON.stringify([this.runs.map((r) => [r.id, r.state]), this.down, w, this.bucket, this.blocks])
  }

  render() {
    this.on = true
    this.drawn = this.state()
    const host = this.o.host
    // the sections a person opened stay open across a redraw
    const open = new Set([...host.querySelectorAll('.group:not(.collapsed) > .group-head')].map((n) => n.textContent))
    const scroll = host.scrollTop
    const slug = this.o.selected()
    const world = this.o.worlds().find((w) => w.slug === slug) ?? null
    const parts: HTMLElement[] = []
    if (this.down) parts.push(callout(`The list of runs could not be read. ${this.down}`, 'danger', button({ label: 'Try again', small: true, onClick: () => void this.refresh() })))

    if (!world) {
      parts.push(emptyState({ icon: 'map', title: 'No world chosen', text: 'Choose one in the bar above, or draw a new one.', actions: [button({ label: 'Draw a new world', icon: 'plus', variant: 'primary', onClick: () => this.o.onDefine() })] }))
    } else {
      parts.push(this.bakeCard(world), ...this.bakeWarnings(world), this.details(world))
      if (world.baked) parts.push(downloadBakeGroup({ selected: () => world.slug, worlds: () => this.o.worlds(), reload: () => this.o.refreshWorlds() }), this.publishGroup(world))
    }
    // kept as it is between renders: a half-typed key would go with it
    if (!this.logos) { this.logos = el('div', 'settings-section'); buildSettingsGroup(this.logos, 'logos') }
    const signs = group('Shop signs', { collapsed: true, note: 'Real logos on shops, and where they come from.' })
    signs.classList.add('signs')
    if (world?.baked) {
      const list = el('div', 'logo-list')
      bodyOf(signs).append(list)
      void buildLogos(list, world.slug, () => void this.begin(() => api.updateLogos(world.slug)))
    }
    bodyOf(signs).append(this.logos)
    parts.push(signs, this.history())

    host.replaceChildren(...parts)
    for (const h of host.querySelectorAll<HTMLElement>('.group.collapsed > .group-head')) if (open.has(h.textContent)) h.click()
    host.scrollTop = scroll
  }

  /** The world, what state it is in, and the one thing to do next. */
  private bakeCard(world: World): HTMLElement {
    const card = el('div', 'card world-card')
    const head = el('div', 'world-card-head')
    head.append(el('span', 'card-title', worldName(world)), worldBadge(world))
    const mine = this.runs.filter((r) => r.slug === world.slug && (r.kind === 'bake' || r.kind === 'refresh' || r.kind === 'logos'))
    const live = mine.find((r) => !over(r))
    const last = mine[0]
    card.append(head)

    if (live) {
      const line = el('div', 'run-live')
      line.append(chip(live.state), el('span', 'list-main', live.kind === 'bake' ? 'Baking' : live.kind === 'logos' ? 'Updating shop logos' : 'Updating climate and sky'), liveMeta(live))
      card.append(line, progress(null, 'Baking'), el('p', 'card-note', 'It runs on the server. You can close this page and come back.'))
      const acts = el('div', 'panel-actions')
      acts.append(
        button({ label: 'Watch the log', icon: 'queue-list', onClick: () => void this.o.logs.open(live.id) }),
        button({ label: 'Stop', icon: 'stop', variant: 'ghost', onClick: () => void stopRun(live).then((ok) => { if (ok) void this.refresh() }) }),
      )
      card.append(acts)
      return card
    }

    const b = world.baked
    card.append(el('p', 'card-note', b
      ? `Baked ${b.fetched ? day(b.fetched) : 'at an unknown date'}${b.seconds ? `, in ${elapsed(b.seconds)}` : ''}. ${world.source === 'bake-only' ? 'It came here already baked, without its area, so it cannot be baked again.' : 'Bake it again after you change its area. The second time is quicker, because the source data is kept.'}`
      : 'Baking collects the terrain, imagery and roads inside the area and builds the world from them. A small one takes minutes, a big one hours.'))
    if (last?.state === 'failed') {
      card.append(callout(`The last ${last.kind === 'bake' ? 'bake' : 'update'} failed after ${when(last)}.`, 'danger', button({ label: 'See why', small: true, onClick: () => void this.o.logs.open(last.id) })))
    }
    const acts = el('div', 'panel-actions')
    if (b) {
      acts.append(
        button({ label: 'Drive it', icon: 'play', variant: 'primary', onClick: () => window.open(`/index.html${gameHash({ slug: world.slug })}`, '_blank') }),
        button({ label: 'Edit what is in it', icon: 'cube', onClick: () => this.o.onPlace() }),
      )
    }
    // it came as a bake and nothing else: there is no area on file to bake
    if (world.source !== 'bake-only') acts.append(button({
      label: b ? 'Bake again' : 'Bake this world',
      icon: b ? 'arrow-path' : 'play',
      variant: b ? 'default' : 'primary',
      onClick: () => void this.begin(() => api.bake(world.slug, this.bakeOpts(world))),
    }))
    if (b) {
      acts.append(button({
        label: 'Update climate and sky',
        icon: 'sun',
        variant: 'ghost',
        title: 'Measure again when the grass and trees are green and how dark the nights are. No bake needed.',
        onClick: () => void this.begin(() => api.refresh(world.slug)),
      }), button({
        label: 'Update far ground',
        icon: 'globe-alt',
        variant: 'ghost',
        title: 'Make the terrain and satellite pictures past the edge again, as far as “Far ground” in Details says. No bake needed.',
        onClick: () => void this.begin(() => api.bake(world.slug, { only: 'outer', ...this.outerOpts() })),
      }))
    }
    card.append(acts)
    return card
  }

  /** Start a run and show its log. */
  private async begin(start: () => Promise<{ run: Run }>) {
    try {
      const { run } = await start()
      await this.refresh()
      void this.o.logs.open(run.id)
    } catch (e) {
      toast(`Not started: ${(e as Error).message}`, 'danger', 10000)
    }
  }

  /**
   * `frame.kind` is the ONLY thing that says which metres a bake holds, and the absence of it is
   * not evidence of either: it means this bake predates the stamp, which is worth saying out loud.
   */
  private bakeWarnings(world: World): HTMLElement[] {
    const frame = world.baked?.frame
    if (!frame || frame.kind === 'enu') return []
    return [callout(frame.kind
      ? 'This bake uses an old way of measuring. Bake it again before you place anything in it.'
      : 'This bake is too old to say how it was measured. Bake it again before you place anything in it.', 'warn')]
  }

  /*
   * A WORLD FOUND FROM A BAKE HAS NO DEFINITION. The store makes one up for every bake it finds on
   * the volume, so it has a slug and a bake and need not have a centre, a radius or a road list.
   */
  private details(world: World): HTMLElement {
    const g = group('Details', { collapsed: true })
    const b = bodyOf(g)
    const placed = Number.isFinite(world.lat) && Number.isFinite(world.lon)
    const n = world.roads?.length || world.refs?.length || 0
    b.append(
      readout('Size', worldSize(world) || 'Unknown', false),
      readout('Centre', placed ? `${world.lat.toFixed(5)}, ${world.lon.toFixed(5)}` : 'Unknown'),
      readout('Roads', world.all_streets ? 'Every street' : n ? `${n} chosen` : 'Unknown', false),
      readout('Main road', world.primary ?? 'None', false),
      readout('Closed roads', world.closed_roads === 'as_mapped' ? 'Left out' : 'Drawn open', false),
      readout('Runs on', this.runner === 'local' ? 'This server' : 'The cluster', false),
    )
    const anchor = world.baked?.frame?.anchor
    if (anchor && Number.isFinite(anchor.lat)) b.append(readout('Measured from', `${anchor.lat.toFixed(5)}, ${anchor.lon.toFixed(5)}`))
    // sharding only bites on a runner that submits Jobs; a local subprocess ignores it
    if (this.blocksFor !== world.slug) { this.blocksFor = world.slug; this.blocks = 0 }
    if (this.runner !== 'local' && this.shard.sideM > 0) b.append(this.shardRow(world))
    b.append(this.outerRow())
    return g
  }

  private publishGroup(world: World): HTMLElement {
    const g = group('Upload to storage', { collapsed: true, note: 'Copies the baked files to a storage bucket. To put a playable game on the web, use Deploy.' })
    const b = bodyOf(g)
    if (!this.bucket) {
      b.append(callout('No bucket is set up. Add one in Settings, under Services.', 'info'))
      return g
    }
    const to = `${this.bucket.bucket}/${this.bucket.prefix}`
    b.append(readout('Bucket', to), readout('Server', this.bucket.endpoint))
    const acts = el('div', 'panel-actions')
    acts.append(
      button({
        label: 'Upload',
        icon: 'cloud-arrow-up',
        onClick: async () => {
          if (!(await confirm({ title: `Upload ${worldName(world)}?`, message: `Its files go to ${to}. Anyone who can read that bucket can read them. Files that have not changed are skipped.`, ok: 'Upload', icon: 'cloud-arrow-up' }))) return
          void this.begin(() => api.publish(world.slug))
        },
      }),
      button({ label: 'List what would go', variant: 'ghost', onClick: () => void this.begin(() => api.publish(world.slug, { dryRun: true })) }),
    )
    b.append(acts)
    return g
  }

  private history(): HTMLElement {
    const clear = button({ label: 'Clear', variant: 'ghost', small: true, title: 'Remove every finished run from this list', onClick: () => void this.clearHistory() })
    const g = group('Recent runs', { actions: this.runs.some(over) ? [clear] : [] })
    const b = bodyOf(g)
    if (!this.runs.length) b.append(el('p', 'panel-hint', this.down ? 'Unknown' : 'Nothing has run yet.'))
    const rows = el('div', 'run-list')
    for (const r of this.runs.slice(0, 20)) {
      const row = el('div', 'run-row')
      const open = el('button', 'list-row')
      open.type = 'button'
      open.title = 'Open its log'
      const main = el('span', 'list-main')
      const sub = el('span', 'list-sub')
      if (over(r)) sub.textContent = `${ago(r.started)} · took ${when(r)}`
      else sub.append(liveMeta(r))
      sub.title = startedAt(r)
      main.append(el('span', 'list-title', runTitle(r, this.o.worlds())), sub)
      open.append(main, chip(r.state))
      open.onclick = () => void this.o.logs.open(r.id)
      row.append(open)
      if (over(r)) row.append(button({ icon: 'x-mark', variant: 'ghost', small: true, title: 'Remove from this list', onClick: () => void this.drop(r) }))
      rows.append(row)
    }
    b.append(rows)
    return g
  }

  /**
   * Sharding: what the bake becomes, and a cap.
   *
   * A world past the runner's `shardAboveM` is baked by the sharded runner automatically — a plan
   * Job, then blocks in parallel, then a finalizer. `world.shard` is the plan the server already
   * worked out (`worlds.shardPlan`, mirroring the bake's own `partition`). The control overrides
   * it: **One Job** turns sharding off, **N** asks for at most N blocks — naming both the cap and a
   * matching block size, because the count is the side and the cap together. Fewer, bigger blocks
   * ask for more memory per Job; more, smaller ones fan out wider. A local subprocess ignores it.
   */
  private shardRow(world: World): HTMLElement {
    const plan = world.shard ?? null
    const auto = Number.isFinite(world.radius_m) && this.shard.aboveM > 0 && world.radius_m > this.shard.aboveM
    const km = plan ? Math.max(1, Math.round(plan.sideM / 1000)) : 0
    const what =
      this.blocks === 1
        ? 'One piece (your choice)'
        : this.blocks >= 2
          ? `Up to ${this.blocks} pieces (your choice)`
          : auto && plan
            ? `${plan.count} piece${plan.count === 1 ? '' : 's'}, up to ${km} km each`
            : 'One piece'
    const wrap = el('div', 'run-shard')
    wrap.append(readout('Baked in', what, false))
    wrap.append(
      select({
        label: 'Split into',
        value: String(this.blocks),
        options: [
          { value: '0', label: auto && plan ? `Automatic (${plan.count})` : 'Automatic' },
          { value: '1', label: 'One piece' },
          { value: '4', label: '4' },
          { value: '9', label: '9' },
          { value: '16', label: '16' },
          { value: '36', label: '36' },
        ],
        note: auto
          ? 'Fewer pieces need more memory each. More pieces bake side by side.'
          : 'Small enough to bake in one go.',
        onChange: (v) => { this.blocks = Number(v); this.render() },
      }),
    )
    return wrap
  }

  /** How far the coarse ground past the area goes: it is what a pilot sees out to the horizon. */
  private outerRow(): HTMLElement {
    return select({
      label: 'Far ground',
      value: this.outerKm,
      options: [
        { value: '', label: 'To the horizon (400 km)' },
        { value: '120', label: '120 km' },
        { value: '40', label: '40 km' },
        { value: '0', label: 'None' },
      ],
      note: 'Terrain and satellite pictures past the edge of the area, for flying. No roads or buildings. To the horizon takes about 110 MB.',
      onChange: (v) => { this.outerKm = v; this.render() },
    })
  }
  private outerOpts(): { outerKm?: number } { return this.outerKm === '' ? {} : { outerKm: Number(this.outerKm) } }

  private logos: HTMLElement | null = null
  /** What a bake request carries from the controls above (empty = the runner decides). */
  private bakeOpts(world: World): { sharded?: boolean; maxShards?: number; maxSide?: number; outerKm?: number } {
    return { ...this.outerOpts(), ...this.shardOpts(world) }
  }
  private shardOpts(world: World): { sharded?: boolean; maxShards?: number; maxSide?: number } {
    if (this.runner === 'local' || this.blocks === 0) return {}
    if (this.blocks === 1) return { sharded: false }
    const span = 2 * (Number.isFinite(world.radius_m) ? world.radius_m : 0)
    const side = span > 0 ? span / Math.ceil(Math.sqrt(this.blocks)) : 0
    return { sharded: true, maxShards: this.blocks, ...(side > 0 ? { maxSide: Math.round(side) } : {}) }
  }

  private async drop(run: Run) {
    try {
      await api.deleteRun(run.id)
      this.o.logs.closeIf(run.id)
      await this.refresh()
    } catch (e) {
      toast((e as Error).message, 'danger', 6000)
    }
  }

  private async clearHistory() {
    const live = this.runs.filter((r) => !over(r)).length
    const ok = await confirm({
      title: 'Clear the list of runs?',
      message: live
        ? `Every finished run and its log is removed. ${live} still going will stay.`
        : 'Every finished run and its log is removed. The worlds stay.',
      ok: 'Clear',
      danger: true,
      icon: 'trash',
    })
    if (!ok) return
    const open = this.o.logs.showing()
    try {
      const r = await api.clearRuns()
      await this.refresh()
      if (open && !this.runs.some((run) => run.id === open)) this.o.logs.closeIf(open)
      toast(r.kept ? `Cleared ${r.deleted}. ${r.kept} still running.` : `Cleared ${r.deleted}.`, 'ok')
    } catch (e) {
      toast((e as Error).message, 'danger', 6000)
    }
  }
}

/**
 * A duration, in the largest unit that still says something.
 *
 * `1h 12m`, not `72m` and not `4320s`: a bake runs for hours and the question a person has is
 * whether it has been going for ten minutes or all afternoon.
 */
export function elapsed(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`
  const h = Math.floor(s / 3600)
  return `${h}h ${Math.floor((s % 3600) / 60)}m`
}

/**
 * How long a run has been going, or how long it took.
 *
 * ELAPSED, NOT THE START TIME. Rich, 2026-09-28: "would be helpful to show how many seconds or
 * minutes or hours the bake is running, not just start time." A clock time makes the reader do the
 * subtraction, and they have to know what time it is now to do it. The start time is still there,
 * in the tooltip, because it is the thing you need when correlating with a log.
 */
function when(r: Run, now = Date.now()): string {
  if (!r.finished) return `${elapsed((now - Date.parse(r.started)) / 1000)} so far`
  return elapsed((Date.parse(r.finished) - Date.parse(r.started)) / 1000)
}

/** The start time, for the tooltip — the thing you want when reading a log beside this. */
function startedAt(r: Run): string {
  const d = new Date(r.started)
  return `started ${d.toLocaleTimeString()} on ${d.toLocaleDateString()}`
}

/** "today", "yesterday", or the date. */
function day(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86400000)
  return days === 0 ? 'today' : days === 1 ? 'yesterday' : `on ${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`
}

function ago(iso: string): string {
  const s = (Date.now() - Date.parse(iso)) / 1000
  if (s < 90) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  return day(iso).replace(/^on /, '')
}
