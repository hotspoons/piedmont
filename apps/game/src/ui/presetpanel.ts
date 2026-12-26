// The presets manager: a world's named look snapshots, in the tuning panel where its knobs live.
//
// It is a tab of the tuning panel rather than a mode of its own because a preset IS the tuning
// panel's state, filtered to the world-scope knobs. Putting it somewhere else would mean two
// surfaces that show the same numbers and a person guessing which one is in force.
//
// WHAT EACH ROW OFFERS, and why those and not more. Apply is the common case. Apply-over is the
// one that matters — a preset is a keyframe, and "it becomes night over eight seconds" is the
// thing this exists for, so the duration is on the row rather than behind a menu. Update replaces
// a snapshot with what is on screen now, which is how authoring actually goes: drag knobs until
// it looks right, then press the row you were working on.
//
// AND WHAT IT SAYS ABOUT WHAT IT CANNOT DO. A preset that carries WEATHER cannot be interpolated
// through sleet-and-a-half, so the row names the knobs that will snap. An author finds that out
// here, while authoring, instead of in a cutscene.
import type { Preset, Presets } from '../game/session/presets'
import { bodyOf, emptyState, group, readout, textField } from './controls'
import { ask, button, confirm, el, toast } from './shell'

export interface PresetPanelOpts {
  presets: () => Presets | null
  /** the world on screen, for the file the library is written to */
  slug: () => string | null
  /** write the library back beside the bake */
  save: () => Promise<void>
  /** hand the library to the file picker / downloader */
  exportDoc: () => void
  importDoc: () => Promise<void>
  /** re-derive whatever reads the knobs; the same hook a slider drag uses */
  onChange: () => void
  /** redraw the tab, after the library changed */
  refresh: () => void
}

/** how long a tween takes, in real seconds. Remembered across rows, because authoring repeats it. */
let overSeconds = 6

export function buildPresetPanel(host: HTMLElement, o: PresetPanelOpts): void {
  const p = o.presets()
  const slug = o.slug()
  if (!p || !slug) {
    host.append(emptyState({ icon: 'camera', title: 'No world is open', text: 'A preset belongs to a world. Open one first.' }))
    return
  }

  /* ---- the change that is running ----------------------------------------------------------- */
  if (p.active) {
    const g = group('Changing now', {
      actions: [button({ label: 'Stop here', icon: 'x-mark', title: 'Leave the look where the change has got to', onClick: () => { p.active?.cancel(); o.refresh() } })],
    })
    const line = readout('Progress', '')
    const value = line.querySelector<HTMLElement>('.field-value')!
    bodyOf(g).append(line)
    host.append(g)
    // LIVE, because a percentage frozen at whatever it was when the tab was built is worse than
    // no percentage. Self-terminating: it stops when the transition ends or the row leaves the
    // DOM, so a closed panel is not running a loop.
    const step = () => {
      const t = p.active
      if (!t || !line.isConnected) { if (line.isConnected) o.refresh(); return }
      value.textContent = `${Math.round(t.t * 100)}% of ${t.over} s`
      requestAnimationFrame(step)
    }
    step()
  }

  /* ---- the library ------------------------------------------------------------------------ */
  const list = p.list()
  const lib = group(list.length ? `Saved looks (${list.length})` : 'Saved looks', { collapsed: false })
  const body = bodyOf(lib)
  body.append(el('p', 'note', 'A preset keeps every knob that belongs to this world: weather, light, season. A level or a program can call it up by its id.'))
  if (!list.length) body.append(emptyState({ icon: 'camera', title: 'No presets yet', text: 'Set the look you want with the other tabs, then save it here.' }))
  const rows = list.map((preset) => row(preset, p, o))
  body.append(...rows.map((r) => r.el))
  if (list.length) {
    body.append(textField({
      label: 'Fade over (seconds)',
      value: String(overSeconds),
      type: 'number',
      step: 1,
      note: 'How long Fade to takes, in real seconds.',
      onChange: (v) => {
        const n = Number(v)
        if (v.trim() === '' || !Number.isFinite(n) || n < 0) return
        overSeconds = n
        for (const r of rows) r.over()
      },
    }))
  }
  const tools = el('div', 'preset-acts')
  tools.append(
    button({ label: 'Save this look', icon: 'camera', variant: list.length ? 'default' : 'primary', title: 'Keep what is on screen now as a new preset', onClick: () => void snapshot(p, o) }),
    button({ label: 'Import', icon: 'arrow-up-tray', variant: 'ghost', title: 'Read a presets file', onClick: () => void o.importDoc().then(o.refresh) }),
    button({ label: 'Export', icon: 'arrow-down-tray', variant: 'ghost', title: 'Download these presets', onClick: () => o.exportDoc() }),
  )
  body.append(tools)
  host.append(lib)

  /* ---- keeping them, and going back -------------------------------------------------------- */
  const keep = group('Keep them with the world', { collapsed: false })
  bodyOf(keep).append(
    el('p', 'note', 'Until you save, new and changed presets are only in this window.'),
    button({ label: 'Save presets to this world', icon: 'document-arrow-down', variant: list.length ? 'primary' : 'default', title: `Writes sites/${slug}/presets.json`, onClick: () => void o.save() }),
  )
  host.append(keep)

  const start = group('The look this world starts with', { collapsed: false })
  bodyOf(start).append(
    el('p', 'note', `Puts ${Object.keys(p.ground).length} knobs back to what they were when the world loaded.`),
    button({ label: 'Go back to it', icon: 'arrow-uturn-left', onClick: () => { p.apply(p.ground); o.onChange(); toast('Back to the look this world starts with', 'ok') } }),
  )
  host.append(start)
}

function row(preset: Preset, p: Presets, o: PresetPanelOpts): { el: HTMLElement; over: () => void } {
  const stepped = p.stepped(preset.id)
  const n = Object.keys(preset.values).length
  const r = el('div', 'preset-row')

  const head = el('div', 'preset-head')
  head.append(el('span', 'preset-name', preset.name || preset.id))
  head.append(el('span', 'preset-count', `${n} knob${n === 1 ? '' : 's'}`))
  r.append(head)

  if (preset.note) r.append(el('p', 'note', preset.note))
  if (stepped.length) {
    // named, not hidden: a knob that snaps in a cutscene is something to know while authoring
    r.append(el('p', 'note warn', `These change at once instead of fading: ${stepped.join(', ')}`))
  }

  const acts = el('div', 'preset-acts')
  acts.append(button({
    label: 'Apply',
    icon: 'play',
    onClick: () => { p.apply(preset.id); o.onChange(); toast(`${preset.name || preset.id} applied`, 'ok') },
  }))
  const fade = button({
    label: `Fade to, ${overSeconds} s`,
    icon: 'clock',
    onClick: () => {
      p.apply(preset.id, { over: overSeconds, done: () => toast(`${preset.name || preset.id} arrived`, 'ok') })
      o.refresh()
    },
  })
  acts.append(fade)
  acts.append(button({
    label: 'Update',
    icon: 'arrow-path',
    title: 'Replace this preset with what is on screen now',
    onClick: () => {
      p.snapshot(preset.id, { name: preset.name, note: preset.note })
      toast(`${preset.name || preset.id} updated from the current look`, 'ok')
      o.refresh()
    },
  }))
  acts.append(button({
    label: 'Rename',
    icon: 'pencil-square',
    variant: 'ghost',
    onClick: () => void rename(preset, p, o),
  }))
  acts.append(button({
    label: 'Delete',
    icon: 'trash',
    variant: 'ghost',
    onClick: () => void remove(preset, p, o),
  }))
  r.append(acts)
  return { el: r, over: () => { fade.querySelector('.btn-label')!.textContent = `Fade to, ${overSeconds} s`; fade.title = '' } }
}

async function snapshot(p: Presets, o: PresetPanelOpts) {
  const name = await ask({
    title: 'Save this look',
    label: 'Name',
    placeholder: 'Dusk in the rain',
    icon: 'camera',
    validate: (v) => (v.trim() ? null : 'Give it a name'),
  })
  if (name === null) return
  const id = slugify(name)
  if (p.get(id) && !(await confirm({ title: 'Replace it?', message: `There is already a preset called "${id}". Replace what it holds with the current look?`, ok: 'Replace' }))) return
  const snap = p.snapshot(id, { name: name.trim() })
  toast(`${name.trim()}: ${Object.keys(snap.values).length} knobs kept`, 'ok')
  o.refresh()
}

async function rename(preset: Preset, p: Presets, o: PresetPanelOpts) {
  const name = await ask({
    title: 'Rename',
    label: 'Name',
    value: preset.name || preset.id,
    icon: 'pencil-square',
    validate: (v) => (v.trim() ? null : 'Give it a name'),
  })
  if (name === null) return
  // the ID is what a level and a program refer to, so renaming leaves it alone: a level that
  // names `dusk-rain` must not break because somebody fixed the capitalisation of its label
  p.put({ ...preset, name: name.trim() })
  o.refresh()
}

async function remove(preset: Preset, p: Presets, o: PresetPanelOpts) {
  const ok = await confirm({
    title: `Delete ${preset.name || preset.id}?`,
    message: 'Any level or program that names it will stop finding it. The world’s file keeps it until you press Save presets to this world.',
    ok: 'Delete',
    danger: true,
  })
  if (!ok) return
  p.remove(preset.id)
  o.refresh()
}

/** A name to an id: what a level and a program refer to, so it has to be stable and typeable. */
export function slugify(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'preset'
}
