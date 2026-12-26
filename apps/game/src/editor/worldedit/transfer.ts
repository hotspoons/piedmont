// Moving worlds between machines: the definitions, and the baked result.
//
// Rich, 2026-09-27: "have the ability to import and export world configs for each area and game"
// — and, in the same breath, "I want to reset the image so it ships with zero built in configs
// and we can start by importing crofton or crownsville or arrowhead".
//
// Those two asks are one feature. An editor that ships empty is only usable if there is an
// obvious way to put something in it, and the obvious place is the world picker: on a fresh
// install it reads "no world · 0 defined", and it is the first thing anyone clicks. So the
// import lives at the bottom of that menu rather than inside a mode you would have to know to
// visit.
//
// TWO SIZES OF THING, deliberately separate:
//
//   a DEFINITION   a few hundred bytes of JSON — where, how big, which road is the spine, plus
//                  the levels set there. This is how you hand somebody a PLACE TO BAKE.
//   a BAKED WORLD  hundreds of megabytes of raster. This is how you hand them the RESULT without
//                  the eight hours.
//
// The backend has had both routes for a while (services/worldeditor/server.mjs) and nothing in the
// page had ever called them, which is a feature that exists only for whoever reads the source.

import { api, type World } from './api'
import { bodyOf, empty, group, progress, toggle } from '../../ui/controls'
import { button, confirm, el, toast } from '../../ui/shell'
import { icon } from '../../ui/icons'

/** Ask for a file without keeping an `<input>` in the DOM for the rest of the session. */
function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = el('input')
    input.type = 'file'
    input.accept = accept
    input.style.display = 'none'
    // `cancel` fires on modern browsers; without it a dismissed dialog leaves a pending promise
    // and the button looks stuck forever.
    input.oncancel = () => { input.remove(); resolve(null) }
    input.onchange = () => { const f = input.files?.[0] ?? null; input.remove(); resolve(f) }
    document.body.append(input)
    input.click()
  })
}

/** Start a download of a URL the service will answer with a content-disposition. */
function download(url: string): void {
  const a = el('a')
  a.href = url
  a.download = ''
  a.style.display = 'none'
  document.body.append(a)
  a.click()
  a.remove()
}

/** What the import returned, in a sentence rather than a JSON blob. */
function importSummary(r: { imported: string[]; levels: string[]; skipped: { slug?: string; level?: string; why: string }[] }): string {
  const bits: string[] = []
  if (r.imported.length) bits.push(`${r.imported.length} world${r.imported.length === 1 ? '' : 's'}`)
  if (r.levels.length) bits.push(`${r.levels.length} level${r.levels.length === 1 ? '' : 's'}`)
  if (!bits.length) return r.skipped.length ? `Nothing imported: ${r.skipped[0].why}` : 'There is nothing to import in that file'
  return `Imported ${bits.join(' and ')}${r.skipped.length ? `, skipped ${r.skipped.length}` : ''}`
}

export interface TransferOpts {
  /** the world the picker is pointing at, if any */
  selected: () => string | null
  worlds: () => World[]
  /** re-read the world list and redraw, after something arrived */
  reload: () => Promise<void>
}

/**
 * The rows that go at the bottom of the world menu.
 *
 * Import first and always enabled, because on an empty editor it is the only one that can do
 * anything — and an empty menu with nothing in it at all is the state this whole feature exists
 * to fix.
 */
export function worldMenuTransfer(o: TransferOpts, close: () => void): HTMLElement[] {
  const rows: HTMLElement[] = []
  const row = (label: string, note: string, onClick: () => void, pic: 'arrow-up-tray' | 'arrow-down-tray' = 'arrow-down-tray') => {
    const b = el('button', 'list-row transfer')
    b.type = 'button'
    const main = el('span', 'list-main')
    main.append(el('span', 'list-title', label), el('span', 'list-sub', note))
    b.append(icon(pic, 16), main)
    b.onclick = () => { close(); onClick() }
    rows.push(b)
    return b
  }

  row('Import a world file…', 'A .piedmont.json file: the area and its levels, not the bake', async () => {
    const file = await pickFile('.json,application/json')
    if (!file) return
    let bundle: unknown
    try {
      bundle = JSON.parse(await file.text())
    } catch (e) {
      // A person will hand this a zip sooner or later, because both things are called "a world".
      toast(file.name.endsWith('.zip')
        ? 'That is a baked world. Choose New world, then "Bring in a baked world".'
        : `${file.name} is not JSON: ${(e as Error).message}`, 'warn', 6000)
      return
    }
    try {
      let r = await api.importWorlds(bundle)
      // "already here" is the common case when you are moving a world between two editors, and
      // making someone find a checkbox to say "yes, that one" is a worse question than asking.
      const clashes = r.skipped.filter((s) => s.why.includes('already here'))
      if (clashes.length && await confirm({
        title: 'Already here',
        message: `${clashes.length} of these already exist on this volume. Overwrite them?`,
        ok: 'Overwrite',
        danger: true,
      })) {
        r = await api.importWorlds(bundle, true)
      }
      toast(importSummary(r), r.imported.length || r.levels.length ? 'ok' : 'warn', 6000)
      await o.reload()
    } catch (e) {
      toast(`Import failed: ${(e as Error).message}`, 'danger', 8000)
    }
  }, 'arrow-up-tray')

  const slug = o.selected()
  if (slug) {
    row(`Export ${slug}`, 'Its area and its levels, as one file', () => download(api.exportWorldsUrl([slug])))
  }
  const n = o.worlds().length
  if (n > 1) row('Export all worlds', `${n} worlds in one file`, () => download(api.exportWorldsUrl()))
  return rows
}

/**
 * Download a bake, for the Bake panel.
 *
 * Only the download. Importing one is part of MAKING a world — see `importBakeGroup` — and this
 * used to carry both under the heading "Move a baked world", which read as a third thing you
 * might do to a world you already had (Rich, 2026-09-28: "the 'move a baked world' should be on
 * the previous form as an import step, not move, this is confusing").
 */
export function downloadBakeGroup(o: TransferOpts): HTMLElement {
  const g = group('Download', { collapsed: true, note: 'The baked world as a .zip, to keep or to open in another editor.' })
  const body = bodyOf(g)
  const slug = o.selected()
  const world = o.worlds().find((w) => w.slug === slug)

  if (!world?.baked) {
    body.append(empty(slug ? 'Not baked yet' : 'No world selected'))
    return g
  }

  let webOnly = true
  body.append(toggle({
    label: 'Only what the game needs',
    value: webOnly,
    note: 'Leaves out the source terrain and imagery. Much smaller.',
    onChange: (v) => { webOnly = v },
  }))
  const bar = el('div', 'panel-actions')
  bar.append(button({
    label: `Download ${slug}`,
    icon: 'arrow-down-tray',
    onClick: () => download(api.archiveUrl(slug!, webOnly)),
  }))
  body.append(bar)
  return g
}

/**
 * Import a baked world, for the world form: the other way to get one, beside drawing an area.
 *
 * The archive names its own world from its top-level directory, so there is no slug to ask for —
 * and asking would let the two disagree.
 */
export function importBakeGroup(o: TransferOpts): HTMLElement {
  const g = group('Bring in a baked world', { collapsed: true, note: 'A .zip from another editor. There is nothing to draw and nothing to bake.' })
  const body = bodyOf(g)
  const line = el('p', 'panel-hint')
  const bar2 = progress(null, 'Upload')
  const live = el('div', 'upload-live')
  live.hidden = true
  live.append(bar2, line)
  const mb = (n: number) => `${(n / 2 ** 20).toFixed(1)} MiB`
  const setProgress = (sent: number, total: number) => {
    live.hidden = false
    bar2.set(total ? sent / total : null)
    line.textContent = sent >= total ? 'Uploaded. Unpacking on the server…' : `${mb(sent)} of ${mb(total)}`
  }

  const send = async (file: File, replace: boolean) => {
    const r = await api.importSite(file, replace, setProgress)
    toast(`${r.site}: ${r.files} files, ${mb(r.bytes)}`, 'ok', 6000)
    await o.reload()
  }

  const bar = el('div', 'panel-actions')
  bar.append(button({
    label: 'Choose a .zip…',
    icon: 'arrow-up-tray',
    onClick: async () => {
      const file = await pickFile('.zip,application/zip')
      if (!file) return
      try {
        await send(file, false)
      } catch (e) {
        const message = (e as Error).message
        if (message.includes('already baked') && await confirm({
          title: 'Already baked',
          message: `${message} Overwrite it?`,
          ok: 'Overwrite',
          danger: true,
        })) {
          try { await send(file, true) } catch (e2) { toast(`Import failed: ${(e2 as Error).message}`, 'danger', 9000) }
        } else {
          toast(`Import failed: ${message}`, 'danger', 9000)
        }
      } finally {
        live.hidden = true
      }
    },
  }))
  body.append(bar, live)
  return g
}
