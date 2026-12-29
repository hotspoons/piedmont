// The Captures screen: video of a real place in, a scene out.
//
// A list, then one capture: what it is, its footage, and the run that turns it into a scene.
//
// THE UPLOAD IS THE HARD PART AND IT IS RESUMABLE BY DESIGN. A GoPro Max 2 writes a 4 GB chapter
// every few minutes and a neighbourhood is tens of them, so:
//
//   * chunks are sized by the SERVER (`/api/uploads/limits`), because only it knows what ingress
//     sits in front of it: a chunk over the proxy's body limit is a 413 three hours in;
//   * nothing is read into memory whole. `File.slice()` gives a Blob the browser streams;
//   * a 409 is not an error. It is the server saying where the file actually ends, and the client
//     continues from there, which is also what makes re-adding a half-uploaded file resume rather
//     than start again.
//
// ORDER IS EXPLICIT. GoPro names a file `GS<chapter><recording>` (chapter FIRST), so sorting by
// name interleaves recordings, silently. The server carries an `order`; nothing here sorts anything.
//
// PROGRESS IS DRAWN IN PLACE. The form is not rebuilt for each chunk, or a name being typed while
// forty gigabytes go up would lose its cursor every few seconds.

import { Dialog, button, confirm, el, toast } from '../../ui/shell'
import { badge, bodyOf, callout, emptyState, focusField, group, keepScroll, progress, readout, select, setFieldError, textArea, textField } from '../../ui/controls'
import { icon } from '../../ui/icons'
import { api, type Capture, type CaptureManifest, type TrainingRun } from './api'
import { slugFromName } from './slug'

const size = (b: number) => (b >= 2 ** 30 ? `${(b / 2 ** 30).toFixed(1)} GB` : b >= 2 ** 20 ? `${(b / 2 ** 20).toFixed(0)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`)
const videos = (n: number) => `${n} video${n === 1 ? '' : 's'}`

export interface SplatsOpts {
  host: HTMLElement
  /** worlds on this volume, so a capture can be attached to one */
  worlds: () => string[]
  /** what a world is called */
  worldName: (slug: string) => string
  /** the world chosen in the editor: what a new capture is of */
  world: () => string | null
}

interface Sending {
  capture: string
  file: File
  camera: string
  sent: number
  state: 'waiting' | 'sending' | 'stopped' | 'failed'
  error?: string
  row?: HTMLElement
}

const RUN_STATE: Record<string, { word: string; kind: '' | 'ok' | 'warn' | 'danger' | 'accent' }> = {
  starting: { word: 'Starting', kind: 'accent' },
  running: { word: 'Running', kind: 'accent' },
  done: { word: 'Done', kind: 'ok' },
  failed: { word: 'Failed', kind: 'danger' },
}
const live = (r: TrainingRun) => r.state === 'starting' || r.state === 'running'

/** What a camera may be called: the service refuses anything else, after the upload has been chosen. */
export function cameraProblem(name: string): string | null {
  if (!name) return 'Give the camera a name'
  return /^[a-z0-9][a-z0-9-]{1,63}$/.test(name) ? null : 'Use lower-case letters, digits and dashes, at least two'
}

/** Why a file cannot be a chapter, in words, before any of it is sent. The rule is captures.mjs CHAPTER. */
export function fileProblem(name: string): string | null {
  if (!/\.(mp4|mov|insv|360|mkv|lrv)$/i.test(name)) return `${name} is not a video this can read (mp4, mov, 360, insv, mkv or lrv)`
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(name) ? null : `Rename ${name} first: letters, digits, dots and dashes only, no spaces`
}

export class SplatsPanel {
  private o: SplatsOpts
  private captures: Capture[] = []
  private open: { capture: Capture; manifest: CaptureManifest } | null = null
  private making = false
  private failed = ''
  private sending: Sending[] = []
  private pumping = false
  private chunkBytes = 32 * 2 ** 20
  private plan: { via: string; kind: string | null; available: boolean; featured?: boolean; why?: string } | null = null
  private gpus: { free: number; total: number; known?: boolean; why?: string } | null = null
  private runs: TrainingRun[] = []
  private runsFailed = ''
  private workers = 0
  private camera = ''
  private abort: AbortController | null = null
  private sendSlot = el('div', 'define-slot')
  private runSlot = el('div', 'define-slot')
  private timer = 0

  constructor(o: SplatsOpts) {
    this.o = o
    window.addEventListener('beforeunload', (e) => {
      if (this.sending.some((s) => s.state === 'sending' || s.state === 'waiting')) e.preventDefault()
    })
  }

  async load() {
    try {
      const [cs, limits, plan, gpus] = await Promise.all([
        api.captures(),
        api.uploadLimits().catch(() => null),
        api.trainingPlan().catch(() => null),
        api.trainingGpus().catch(() => null),
        this.loadRuns(),
      ])
      this.captures = cs.captures
      this.failed = ''
      if (limits) this.chunkBytes = limits.chunkBytes
      this.plan = plan
      this.gpus = gpus
      if (this.open) this.open = await api.capture(this.open.capture.id).catch(() => null)
    } catch (e) {
      this.failed = (e as Error).message
    }
    this.render()
    this.watch()
  }

  private async show(id: string) {
    try {
      this.open = await api.capture(id)
      this.making = false
      this.camera = this.open.capture.chapters.at(-1)?.camera ?? 'front'
    } catch (e) {
      toast(`Not opened: ${(e as Error).message}`, 'danger', 6000)
    }
    this.render()
  }

  /** Read the open capture again after something changed in it, and leave the reader where they are. */
  private async reread(id: string) {
    const next = await api.capture(id).catch(() => null)
    if (!next) return
    this.captures = this.captures.map((c) => (c.id === id ? next.capture : c))
    if (this.open?.capture.id !== id) return
    this.open = next
    this.render()
  }

  private async patch(body: Partial<Capture>) {
    const id = this.open!.capture.id
    try {
      await api.patchCapture(id, body)
      toast('Saved', 'ok', 1500)
    } catch (e) {
      toast(`Not saved: ${(e as Error).message}`, 'danger', 8000)
    }
    await this.reread(id)
  }

  /* ---- sending ---------------------------------------------------------------------------------- */

  private add(files: File[]) {
    const id = this.open!.capture.id
    // what was refused last time has been read
    this.sending = this.sending.filter((s) => s.capture !== id || !fileProblem(s.file.name))
    for (const file of files) {
      const why = fileProblem(file.name)
      if (why) {
        this.sending.push({ capture: id, file, camera: this.camera, sent: 0, state: 'failed', error: why })
        continue
      }
      // the same file again is "carry on with it", so the old line goes
      this.sending = this.sending.filter((s) => s.state === 'sending' || s.state === 'waiting' || s.capture !== id || s.camera !== this.camera || s.file.name !== file.name)
      if (!this.sending.some((s) => s.capture === id && s.camera === this.camera && s.file.name === file.name)) this.sending.push({ capture: id, file, camera: this.camera, sent: 0, state: 'waiting' })
    }
    this.drawSending()
    void this.pump()
  }

  /** One file at a time: a home connection is the bottleneck, and parallelism there buys nothing. */
  private async pump() {
    if (this.pumping) return
    this.pumping = true
    try {
      for (let s = this.next(); s; s = this.next()) await this.send(s)
    } finally {
      this.pumping = false
    }
  }

  private next() {
    return this.sending.find((s) => s.state === 'waiting')
  }

  private stopSending() {
    for (const s of this.sending) if (s.state === 'waiting') s.state = 'stopped'
    this.abort?.abort()
    this.drawSending()
  }

  /** Send one file, starting wherever the server says it already is. */
  private async send(s: Sending) {
    s.state = 'sending'
    const abort = (this.abort = new AbortController())
    this.drawSending()
    try {
      const begin = await api.beginChapter(s.capture, { camera: s.camera, name: s.file.name, bytes: s.file.size })
      let at = begin.offset
      let stuck = 0
      s.sent = at
      while (at < s.file.size) {
        if (abort.signal.aborted) throw new DOMException('stopped', 'AbortError')
        const before = at
        const r = await api.putChunk(begin.upload, at, s.file.slice(at, Math.min(at + this.chunkBytes, s.file.size)), s.file.size, abort.signal)
        // a 409 is the server telling us where it actually is: continue from there rather than fail
        at = 'resumeAt' in r ? r.resumeAt : r.offset
        /*
         * AND IF IT DOES NOT MOVE, STOP. A loop that re-sends the same slice for ever because the
         * server keeps answering with the same offset would look, from here, exactly like a slow
         * upload, and on a 40 GB file nobody would question a bar that is not moving for a while.
         */
        stuck = at > before ? 0 : stuck + 1
        if (stuck >= 3) throw new Error(`the server stopped taking it at ${size(at)}`)
        s.sent = at
        this.drawRow(s)
      }
      await api.finishChapter(begin.upload, s.capture)
      this.sending = this.sending.filter((x) => x !== s)
      toast(`${s.file.name} is uploaded`, 'ok', 2500)
    } catch (e) {
      s.state = abort.signal.aborted ? 'stopped' : 'failed'
      // a fetch that never got an answer says so in the browser's own words, which name nothing
      s.error = e instanceof TypeError ? 'the connection was lost' : (e as Error).message
    }
    this.drawSending()
    await this.reread(s.capture)
  }

  private drawSending() {
    const mine = this.sending.filter((s) => s.capture === this.open?.capture.id)
    this.sendSlot.replaceChildren(...mine.map((s) => this.drawRow(s)))
    if (mine.some((s) => s.state === 'sending' || s.state === 'waiting')) {
      const acts = el('div', 'panel-actions')
      acts.append(button({ label: 'Stop sending', icon: 'stop', onClick: () => this.stopSending() }))
      this.sendSlot.append(acts, el('p', 'panel-hint', 'Keep this tab open until it is done. You can use the rest of the editor.'))
    }
  }

  private drawRow(s: Sending): HTMLElement {
    const row = (s.row ??= el('div', 'upload-live'))
    const line = `${s.file.name}, ${size(s.sent)} of ${size(s.file.size)}`
    if (s.state === 'sending') {
      const bar = progress(s.file.size ? s.sent / s.file.size : null, `Sending ${s.file.name}`)
      row.replaceChildren(el('span', 'run-meta', line), bar)
    } else if (s.state === 'waiting') row.replaceChildren(el('span', 'run-meta', `${s.file.name}, waiting its turn`))
    else {
      const again = button({ label: 'Try again', small: true, onClick: () => { s.state = 'waiting'; s.error = undefined; this.drawSending(); void this.pump() } })
      row.replaceChildren(callout(s.state === 'stopped' ? `${line}. Stopped; what was sent is kept.` : (fileProblem(s.file.name) ?? `${s.file.name} was not sent: ${s.error}`), s.state === 'stopped' ? 'info' : 'danger', ...(fileProblem(s.file.name) ? [] : [again])))
    }
    return row
  }

  /* ---- runs --------------------------------------------------------------------------------------- */

  private async loadRuns() {
    try {
      this.runs = (await api.trainingRuns()).runs
      this.runsFailed = ''
    } catch (e) {
      this.runsFailed = (e as Error).message
    }
  }

  /** While a run is going and this screen is up, ask again every few seconds. */
  private watch() {
    clearTimeout(this.timer)
    if (!this.runs.some(live)) return
    this.timer = window.setTimeout(async () => {
      if (this.o.host.offsetParent) {
        await this.loadRuns()
        this.drawRuns()
      }
      this.watch()
    }, 8000)
  }

  private drawRuns() {
    const cap = this.open?.capture.id
    const runs = this.runs.filter((r) => !cap || r.capture === cap)
    if (this.runsFailed) return this.runSlot.replaceChildren(callout(`The runs could not be read: ${this.runsFailed}`, 'warn'))
    if (!runs.length) return this.runSlot.replaceChildren()
    const list = el('div', 'list')
    for (const r of runs) {
      const st = RUN_STATE[r.state ?? ''] ?? { word: 'Not known', kind: '' as const }
      const row = el('div', 'list-row')
      const main = el('div', 'list-main')
      const failed = r.steps?.find((x) => !x.ok && x.why)?.why
      main.append(el('span', '', r.name), el('span', 'list-sub', [cap ? '' : r.capture, r.phase, r.message ?? failed].filter(Boolean).join(', ') || (r.createdAt ?? '').slice(0, 16).replace('T', ' ')))
      row.append(badge(st.word, st.kind), main, button({
        icon: live(r) ? 'stop' : 'trash',
        variant: 'ghost',
        small: true,
        title: live(r) ? `Stop ${r.name}` : `Remove ${r.name} from the list`,
        onClick: async () => {
          if (!(await confirm(live(r)
            ? { title: `Stop ${r.name}?`, message: 'What it has already written is kept. The time it has spent on the rest is lost.', ok: 'Stop it', danger: true, icon: 'stop' }
            : { title: `Remove ${r.name}?`, message: 'Its logs go with it. What it made is kept.', ok: 'Remove', danger: true, icon: 'trash' }))) return
          await api.stopTraining(r.name).catch((e) => toast(`Not done: ${(e as Error).message}`, 'danger', 8000))
          await this.loadRuns()
          this.drawRuns()
        },
      }))
      list.append(row)
    }
    this.runSlot.replaceChildren(list)
  }

  /** Show the object before spending hours of several GPUs on it. */
  private async previewRun() {
    const cap = this.open!.capture
    try {
      const r = await api.trainingPreview({ capture: cap.id, world: cap.world, workers: this.workers })
      const d = new Dialog({ title: 'What would run', icon: 'eye', size: 'lg' })
      const pre = el('pre', 'run-log', JSON.stringify(r.manifest, null, 2))
      pre.tabIndex = 0
      d.body.append(el('p', 'panel-hint', `One ${r.kind}, as the cluster would be given it. Nothing has been started.`), pre)
      d.open()
    } catch (e) {
      toast(`Not shown: ${(e as Error).message}`, 'danger', 7000)
    }
  }

  /**
   * THE HELPER COUNT COMES FROM FREE GPUS, asked of the scheduler. Not from the length of the footage,
   * and never by counting pods by name. A worker that finds an empty queue exits and one that starts
   * before the chunks exist waits, so too many costs an idle pod rather than a wrong answer.
   *
   * AN UNKNOWN COUNT IS NOT ZERO. Listing nodes is cluster-scoped and the chart's Role is namespaced,
   * so unless it was installed with gpuVisibility the answer is "could not ask"; then the person's own
   * number stands and the question says why.
   */
  private async start() {
    const cap = this.open!.capture
    const m = this.open!.manifest
    const gpus = await api.trainingGpus().catch(() => ({ free: 0, total: 0, known: false, why: 'the cluster did not answer' }))
    const workers = gpus.known === false ? this.workers : Math.max(0, Math.min(this.workers, gpus.free - 1))
    const machines = `${workers + 1} GPU${workers ? 's' : ''}`
    const yes = await confirm({
      title: `Make a scene from ${cap.id}?`,
      message: [
        `It uses ${machines} for some hours.`,
        gpus.known === false ? `How many are free is not known: ${gpus.why}.` : `${gpus.free} of ${gpus.total} are free${workers < this.workers ? `, so it takes ${workers} helper${workers === 1 ? '' : 's'} and not ${this.workers}` : ''}.`,
        m.pending ? `${videos(m.pending)} not fully uploaded will be left out.` : '',
        cap.world ? '' : 'No world is chosen, so its height above the ground will be a guess.',
      ].filter(Boolean).join(' '),
      ok: 'Start',
      icon: 'play',
    })
    if (!yes) return
    try {
      const { run } = await api.startTraining({ capture: cap.id, world: cap.world, workers })
      toast(`${run.name} started`, 'ok', 5000)
      await this.loadRuns()
      this.render()
      this.watch()
    } catch (e) {
      toast(`Not started: ${(e as Error).message}`, 'danger', 9000)
    }
  }

  /* ---- drawing ------------------------------------------------------------------------------------ */

  render() {
    this.drawSending()
    this.drawRuns()
    keepScroll(this.o.host, () => (this.failed ? this.renderFailed() : this.open ? this.renderOne() : this.making ? this.renderNew() : this.renderList()))
  }

  private renderFailed() {
    this.o.host.replaceChildren(callout(`The captures could not be read: ${this.failed}`, 'danger', button({ label: 'Try again', small: true, onClick: () => void this.load() })))
  }

  private renderList() {
    const add = button({ label: 'New capture', icon: 'plus', variant: 'primary', onClick: () => { this.making = true; this.render() } })
    if (!this.captures.length) {
      this.o.host.replaceChildren(emptyState({ icon: 'camera', title: 'No captures yet', text: 'A capture is video of a real place. Upload it here, and the editor turns it into a scene you can walk or drive through.', actions: [add] }), this.runSlot)
      return
    }
    const list = el('div', 'list')
    for (const c of this.captures) {
      const done = c.chapters.filter((x) => x.complete)
      const row = el('button', 'list-row')
      row.type = 'button'
      const main = el('div', 'list-main')
      main.append(el('span', '', c.id), el('span', 'list-sub', [c.world ? this.o.worldName(c.world) : 'no world', done.length ? `${videos(done.length)}, ${size(done.reduce((n, x) => n + x.bytes, 0))}` : 'no footage'].join(', ')))
      row.append(icon('camera', 16), main)
      const run = this.runs.find((r) => r.capture === c.id)
      const st = run && RUN_STATE[run.state ?? '']
      if (this.sending.some((s) => s.capture === c.id && (s.state === 'sending' || s.state === 'waiting'))) row.append(badge('Uploading', 'accent'))
      else if (done.length < c.chapters.length) row.append(badge('Unfinished upload', 'warn'))
      else if (st) row.append(badge(st.word, st.kind))
      row.onclick = () => void this.show(c.id)
      list.append(row)
    }
    const top = el('div', 'panel-actions')
    top.append(add)
    this.o.host.replaceChildren(top, list, ...(this.runs.length || this.runsFailed ? [el('h3', 'field-label', 'Runs'), this.runSlot] : []))
  }

  private worldField(value: string, set: (v: string) => void): HTMLElement {
    const all = this.o.worlds()
    return select({
      label: 'World it is in',
      value,
      stack: true,
      options: [{ value: '', label: 'None yet' }, ...all.map((w) => ({ value: w, label: this.o.worldName(w) })), ...(value && !all.includes(value) ? [{ value, label: `${value} (not baked here)` }] : [])],
      note: 'The scene is set at the right height with that world’s ground.',
      onChange: set,
    })
  }

  private renderNew() {
    const here = this.o.world()
    const form = { name: '', world: here && this.o.worlds().includes(here) ? here : '', rig: '' }
    const g = group('New capture')
    const line = el('p', 'panel-hint', 'The name is also its address, so it does not change later.')
    const name = textField({ label: 'Name', value: '', stack: true, placeholder: 'River road, morning', onChange: () => {}, onInput: (v) => {
      form.name = v
      const id = slugFromName(v)
      line.textContent = id ? `It will be kept as ${id}. That does not change later.` : 'The name is also its address, so it does not change later.'
    } })
    bodyOf(g).append(name, line, this.worldField(form.world, (v) => { form.world = v }), textField({ label: 'Recorded with', value: '', stack: true, placeholder: 'GoPro Max 2', note: 'Optional.', onChange: (v) => { form.rig = v.trim() } }))
    const acts = el('div', 'panel-actions panel-save')
    acts.append(
      button({ label: 'Create capture', icon: 'check', variant: 'primary', onClick: async () => {
        const id = slugFromName(form.name)
        const wrong = id.length < 2 ? 'Give it a name, with at least two letters or digits' : this.captures.some((c) => c.id === id) ? `There is already a capture called ${id}` : null
        setFieldError(name, wrong)
        if (wrong) return focusField(name)
        try {
          const r = await api.createCapture({ id, world: form.world || null, rig: form.rig || null })
          this.captures = [r.capture, ...this.captures]
          await this.show(r.capture.id)
        } catch (e) {
          toast(`Not created: ${(e as Error).message}`, 'danger', 6000)
        }
      } }),
      button({ label: 'Cancel', variant: 'ghost', onClick: () => { this.making = false; this.render() } }),
    )
    this.o.host.replaceChildren(g, acts)
    focusField(name)
  }

  private renderOne() {
    const { capture: c, manifest: m } = this.open!
    const running = this.runs.some((r) => r.capture === c.id && live(r))
    const card = el('div', 'card world-card')
    const head = el('div', 'world-card-head')
    head.append(el('span', 'card-title', c.id), running ? badge('Running', 'accent') : m.pending ? badge('Unfinished upload', 'warn') : m.chapters ? badge('Ready', 'ok') : badge('No footage'))
    const acts = el('div', 'panel-actions')
    acts.append(button({ label: 'All captures', icon: 'arrow-left', variant: 'ghost', onClick: () => { this.open = null; this.render() } }))
    card.append(head, el('p', 'card-note', m.chapters ? `${videos(m.chapters)}, ${size(m.bytes)}` : 'Add video to start'), acts)

    const what = group('What it is')
    bodyOf(what).append(
      this.worldField(c.world ?? '', (v) => void this.patch({ world: v || null })),
      textField({ label: 'Recorded with', value: c.rig ?? '', stack: true, placeholder: 'GoPro Max 2', onChange: (v) => void this.patch({ rig: v.trim() || null }) }),
      textArea({ label: 'Notes to yourself', value: c.note ?? '', rows: 2, onChange: (v) => void this.patch({ note: v }) }),
    )
    this.o.host.replaceChildren(card, what, this.footage(c, m), this.train(c, m, running), this.deleteGroup(c, m, running))
  }

  private footage(c: Capture, m: CaptureManifest): HTMLElement {
    const g = group('Footage')
    const b = bodyOf(g)
    const row = (camera: string, name: string, sub: string, state?: HTMLElement) => {
      const r = el('div', 'list-row')
      const main = el('div', 'list-main')
      main.append(el('span', '', name), el('span', 'list-sub', sub))
      r.append(main, ...(state ? [state] : []), button({ icon: 'trash', variant: 'ghost', small: true, title: `Delete ${name}`, onClick: async () => {
        if (!(await confirm({ title: `Delete ${name}?`, message: 'The video is removed from the server. To use it again you have to upload it again.', ok: 'Delete video', danger: true, icon: 'trash' }))) return
        try {
          await api.deleteChapter(c.id, camera, name)
        } catch (e) {
          toast(`Not deleted: ${(e as Error).message}`, 'danger', 8000)
        }
        await this.reread(c.id)
      } }))
      return r
    }
    for (const [cam, list] of Object.entries(m.cameras ?? {})) {
      const box = el('div', 'list')
      // the order the training reads them in, which is not the order of the names
      box.append(...list.map((ch, i) => row(cam, ch.name, `${i + 1} of ${list.length}, ${size(ch.bytes)}`)))
      b.append(el('h3', 'field-label', `Camera “${cam}”`), box)
    }
    const going = new Set(this.sending.filter((s) => s.capture === c.id && s.state !== 'failed').map((s) => `${s.camera}/${s.file.name}`))
    const half = c.chapters.filter((x) => !x.complete && !going.has(`${x.camera}/${x.name}`))
    if (half.length) {
      const box = el('div', 'list')
      box.append(...half.map((x) => row(x.camera, x.name, `Camera “${x.camera}”. Add the same file again to carry on.`, badge('Unfinished', 'warn'))))
      b.append(box)
    }
    const cam = textField({ label: 'Camera', value: this.camera, stack: true, placeholder: 'front', note: 'Give each camera its own name when you filmed with more than one.', onInput: (v) => { this.camera = v.trim() }, onChange: (v) => { this.camera = v.trim() } })
    const take = (files: File[]) => {
      const wrong = cameraProblem(this.camera)
      setFieldError(cam, wrong)
      if (wrong) return focusField(cam)
      if (files.length) this.add(files)
    }
    const pick = el('input')
    pick.type = 'file'
    pick.multiple = true
    pick.accept = '.360,.mp4,.mov,.insv,.mkv,.lrv'
    pick.hidden = true
    pick.onchange = () => { take([...(pick.files ?? [])]); pick.value = '' }
    const drop = el('div', 'drop-zone')
    drop.append(button({ label: 'Choose videos', icon: 'arrow-up-tray', variant: m.chapters ? 'default' : 'primary', onClick: () => pick.click() }), el('span', 'panel-hint', 'or drop them here. A dropped connection carries on where it stopped.'), pick)
    drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over') }
    drop.ondragleave = () => drop.classList.remove('over')
    drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); take([...(e.dataTransfer?.files ?? [])]) }
    b.append(cam, drop, this.sendSlot)
    return g
  }

  private train(c: Capture, m: CaptureManifest, running: boolean): HTMLElement {
    const g = group('Make the scene', { note: 'A run on the cluster’s GPUs. It takes hours, and goes on when you close the editor.' })
    const b = bodyOf(g)
    b.append(this.runSlot)
    if (!this.plan?.available) {
      b.append(callout(`This editor has nowhere to run it${this.plan?.why ? `: ${this.plan.why}` : '.'}`, 'warn'))
      return g
    }
    if (this.gpus && this.gpus.known !== false) b.append(readout('Free GPUs', `${this.gpus.free} of ${this.gpus.total}`))
    b.append(textField({ label: 'Helpers', value: String(this.workers), type: 'number', step: 1, note: 'Extra GPUs that share the work. 0 is a complete run on one.', onChange: (v) => { this.workers = Math.max(0, Math.min(16, Math.round(Number(v)) || 0)) } }))
    if (!c.world) b.append(callout('Choose a world first if you can. Without one, how high the scene stands is a guess.', 'warn'))
    const acts = el('div', 'panel-actions')
    acts.append(
      button({ label: running ? 'Start another' : 'Start', icon: 'play', variant: m.chapters && !running ? 'primary' : 'default', disabled: !m.chapters, title: m.chapters ? undefined : 'Add footage first', onClick: () => void this.start() }),
      button({ label: 'What would run', icon: 'eye', variant: 'ghost', onClick: () => void this.previewRun() }),
    )
    b.append(acts)
    return g
  }

  private deleteGroup(c: Capture, m: CaptureManifest, running: boolean): HTMLElement {
    const g = group('Delete this capture', { collapsed: true, note: running ? 'Stop its run first.' : 'The footage goes with it. A scene already made from it stays.' })
    const acts = el('div', 'panel-actions')
    acts.append(button({ label: `Delete ${c.id}`, icon: 'trash', variant: 'danger', disabled: running, onClick: async () => {
      if (!(await confirm({ title: `Delete ${c.id}?`, message: m.chapters ? `${videos(m.chapters)} (${size(m.bytes)}) are removed from the server. It cannot be undone.` : 'It has no footage. It cannot be undone.', ok: 'Delete capture', danger: true, icon: 'trash' }))) return
      if (this.sending.some((s) => s.capture === c.id)) this.stopSending()
      try {
        await api.deleteCapture(c.id)
        this.captures = this.captures.filter((x) => x.id !== c.id)
        this.sending = this.sending.filter((s) => s.capture !== c.id)
        this.open = null
        toast(`${c.id} deleted`, 'ok')
        this.render()
      } catch (e) {
        toast(`Not deleted: ${(e as Error).message}`, 'danger', 8000)
      }
    } }))
    bodyOf(g).append(acts)
    return g
  }
}
