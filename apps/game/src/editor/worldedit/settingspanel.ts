// Settings → Services: every external service this editor and the asset service reach, editable.
//
// Rich, 2026-09-29: "We need to make sure all services are configurable both from env vars and
// from within the editor's UI, so we should be able to configure trellis endpoint, image generator
// endpoint, and the splat pipeline."
//
// EVERY ROW SAYS WHERE ITS VALUE CAME FROM. "from the UI", "from the environment", or "default" —
// because when the image generator will not answer, the first question is whether that URL was
// typed by a person last week or rendered by the chart this morning, and a bare text box cannot
// say. A row saved from the UI also says what clearing it would fall back to, so "reset" is a
// decision somebody can make knowing what they get.
//
// SAVE IS PER SERVICE, and all-or-nothing. Both services refuse a patch with any invalid value in
// it rather than applying half, so the panel sends only the rows that changed and shows the
// refusal on the row it names. What is typed and not saved survives a reset of another row.
import { button, confirm, el, toast } from '../../ui/shell'
import { badge, bodyOf, callout, group, readout, select, setFieldError, textField, toggle } from '../../ui/controls'
import { api, type SettingRow } from './api'

const SOURCE: Record<SettingRow['source'], string> = {
  ui: 'Set here',
  env: 'From the environment',
  default: 'Default',
}

/** In the order a person meets them. `why` is what the group is for, in one line. */
const GROUPS: Record<string, { title: string; why?: string }> = {
  services: { title: 'Map data, search and the library' },
  public: { title: 'Open to everybody', why: 'What people who are not signed in may play.' },
  bake: { title: 'Bakes' },
  docker: { title: 'Bakes on one machine', why: 'Used when the editor runs its bakes in Docker.' },
  logos: { title: 'Where shop logos come from' },
  image: { title: 'Image generator' },
  mesh: { title: 'Model maker (TRELLIS)', why: 'Turns a picture into a 3D model.' },
  splat: { title: 'Making scenes from video' },
  blender: { title: 'Blender', why: 'Rigs and edits models.' },
}
const RUNNER: Record<string, string> = { auto: 'Choose for me', training: 'TrainingDeployment', jobset: 'JobSet', batch: 'Plain Jobs' }
const LOGOS: Record<string, string> = {
  'website,commons,logo.dev': 'Websites, Commons, then logo.dev',
  'commons,website,logo.dev': 'Commons, websites, then logo.dev',
  'website,commons': 'Websites and Commons only',
  'logo.dev': 'logo.dev only',
  none: 'No logos',
}
/** what a refusal is about: both services start the sentence with the setting's label */
export const refusedRow = (rows: Pick<SettingRow, 'key' | 'label'>[], message: string): string | null =>
  [...rows].sort((a, b) => b.label.length - a.label.length).find((r) => message.includes(r.label) || message.includes(r.key))?.key ?? null

interface Section {
  title: string
  load: () => Promise<{ settings: SettingRow[] }>
  save: (patch: Record<string, string | null>) => Promise<{ settings: SettingRow[] }>
}

/** one group of the editor's own settings, for the panel that uses it: the Bake tab shows its logos */
export function buildSettingsGroup(host: HTMLElement, name: string): void {
  const load = async () => ({ settings: (await api.settings()).settings.filter((r) => r.group === name) })
  void drawSection(host, { title: 'World editor', load, save: api.putSettings })
}

export function buildSettings(host: HTMLElement): void {
  const sections: Section[] = [
    { title: 'The editor', load: api.settings, save: api.putSettings },
    // the asset service owns the generator and TRELLIS endpoints, because it is what calls them
    { title: 'The asset service', load: api.assetSettings, save: api.putAssetSettings },
  ]
  host.replaceChildren(...sections.map((sec) => {
    const holder = el('div', 'settings-section')
    void drawSection(holder, sec)
    return holder
  }))
}

async function drawSection(host: HTMLElement, sec: Section, draft = new Map<string, string | null>()): Promise<void> {
  if (!host.childElementCount) host.append(el('p', 'panel-hint', 'Reading the settings'))
  let rows: SettingRow[]
  try {
    rows = (await sec.load()).settings
  } catch (e) {
    // the asset service is optional and may be down; that is a state to show, not a crash
    host.replaceChildren(callout(`${sec.title} did not answer, so its settings are not shown: ${(e as Error).message}`, 'warn', button({ label: 'Try again', small: true, onClick: () => { host.replaceChildren(); void drawSection(host, sec, draft) } })))
    return
  }

  const open = new Set([...host.querySelectorAll<HTMLElement>('.group:not(.collapsed)')].map((g) => g.dataset.group))
  const groups = new Map<string, SettingRow[]>()
  for (const r of rows) groups.set(r.group, [...(groups.get(r.group) ?? []), r])
  const fields = new Map<string, HTMLElement>()

  const save = button({
    label: 'Save',
    icon: 'check',
    variant: 'primary',
    onClick: async () => {
      const n = draft.size
      try {
        await sec.save(Object.fromEntries(draft))
        draft.clear()
        toast(n === 1 ? 'Saved' : `${n} settings saved`, 'ok')
        await drawSection(host, sec)
      } catch (e) {
        const message = (e as Error).message
        const key = refusedRow(rows.filter((r) => draft.has(r.key)), message)
        const field = key ? fields.get(key) : null
        if (!field) return toast(`Not saved: ${message}`, 'danger', 9000)
        field.closest('.group')?.classList.remove('collapsed')
        setFieldError(field, message)
        field.querySelector<HTMLElement>('input, select')?.focus()
      }
    },
  })
  const undo = button({ label: 'Undo changes', variant: 'ghost', onClick: () => { draft.clear(); void drawSection(host, sec) } })
  const acts = el('div', 'panel-actions panel-save')
  acts.append(save, undo)
  const touched = () => {
    acts.hidden = draft.size === 0
    save.querySelector('.btn-label')!.textContent = draft.size > 1 ? `Save ${draft.size} changes` : 'Save'
  }

  const order = Object.keys(GROUPS)
  const boxes = [...groups].sort(([a], [b]) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99)).map(([g, list]) => {
    const set = list.filter((r) => r.source === 'ui').length
    const box = group(`${GROUPS[g]?.title ?? g}${set && groups.size > 1 ? ` (${set} set here)` : ''}`, { collapsed: groups.size > 1 && !open.has(g) && !list.some((r) => draft.has(r.key)), note: GROUPS[g]?.why })
    box.dataset.group = g
    bodyOf(box).append(...list.map((r) => row(r, draft, touched, fields, () => void drawSection(host, sec, draft), sec)))
    return box
  })
  touched()
  host.replaceChildren(...boxes, acts)
}

function row(
  r: SettingRow,
  draft: Map<string, string | null>,
  touched: () => void,
  fields: Map<string, HTMLElement>,
  redraw: () => void,
  sec: Section,
): HTMLElement {
  const wrap = el('div', 'setting-row')
  const now = draft.get(r.key) ?? r.value
  const set = (v: string) => {
    if (v === r.value) draft.delete(r.key)
    else draft.set(r.key, v)
    touched()
  }

  let control: HTMLElement
  if (r.kind === 'enum' && r.options?.length) {
    control = select({ label: r.label, value: now, stack: true, note: r.note ?? undefined, options: r.options.map((o) => ({ value: o, label: (r.key === 'splat.runner' ? RUNNER[o] : r.key === 'logos.sources' ? LOGOS[o] : null) ?? o })), onChange: set })
  } else if (r.kind === 'bool') {
    control = toggle({ label: r.label, value: now === 'true', note: r.note ?? undefined, onChange: (v) => set(String(v)) })
  } else {
    control = textField({
      label: r.label,
      value: r.kind === 'secret' ? (draft.get(r.key) ?? '') : now,
      stack: true,
      type: r.kind === 'int' ? 'number' : 'text',
      placeholder: r.kind === 'secret' ? (r.set ? 'Saved. Type to replace it' : 'Paste it here') : r.kind === 'json' ? '["a", "b"]' : r.kind === 'url' ? 'http://' : '',
      secret: r.kind === 'secret',
      note: r.note ?? undefined,
      onInput: set,
      onChange: set,
    })
  }
  fields.set(r.key, control)
  wrap.append(control)

  const meta = el('div', 'setting-meta')
  meta.append(el('span', `setting-source source-${r.source}`, r.kind === 'secret' && !r.set ? 'Not set' : SOURCE[r.source]))
  if (r.env) meta.append(el('code', '', r.env))
  if (r.source === 'ui') {
    // RESET means "back to what the deployment said", named, so it is not a guess
    const back = r.fallback ? (r.fallback.length > 32 ? `${r.fallback.slice(0, 32)}…` : r.fallback) : 'the default'
    meta.append(button({
      label: r.kind === 'secret' ? 'Forget it' : `Reset to ${back}`,
      icon: 'arrow-path',
      variant: 'ghost',
      small: true,
      onClick: async () => {
        // a key cannot be read back, so forgetting it is final; a value can be typed again
        if (r.kind === 'secret' && !(await confirm({ title: `Forget the ${r.label}?`, message: 'The editor deletes its copy. To use it again you paste it again.', ok: 'Forget it', danger: true }))) return
        try {
          await sec.save({ [r.key]: null })
          draft.delete(r.key)
          redraw()
        } catch (e) {
          toast(`Not reset: ${(e as Error).message}`, 'danger', 8000)
        }
      },
    }))
  }
  wrap.append(meta)
  return wrap
}

/** For the Services tab: what answers now, before the settings that say where each thing is. */
export async function buildReach(host: HTMLElement, mapData: () => void): Promise<void> {
  const g = group('What works now', { actions: [button({ icon: 'arrow-path', variant: 'ghost', small: true, title: 'Check again', onClick: () => void buildReach(host, mapData) })] })
  const b = bodyOf(g)
  b.append(el('p', 'panel-hint', 'Asking each service'))
  host.replaceChildren(g)
  const [r, c, lib] = await Promise.all([api.ready().catch(() => null), api.config().catch(() => null), api.assetSettings().then(() => '', (e: Error) => e.message)])
  if (!r || !c) {
    b.replaceChildren(callout('The editor’s service did not answer.', 'danger', button({ label: 'Try again', small: true, onClick: () => void buildReach(host, mapData) })))
    return
  }
  const line = (name: string, state: 'ok' | 'down' | 'none', about: string) => {
    const row = el('div', 'list-row')
    const main = el('div', 'list-main')
    main.append(el('span', '', name), el('span', 'list-sub', about))
    row.append(main, state === 'ok' ? badge('Works', 'ok') : state === 'down' ? badge('Down', 'danger') : badge('Not set up'))
    return row
  }
  const k8s = c.runs.runner === 'kubernetes'
  const acts = el('div', 'panel-actions')
  acts.append(button({ label: 'Map data and regions', icon: 'globe-alt', title: 'Which regions each map server holds, and adding one', onClick: mapData }))
  b.replaceChildren(
    line('Map data', r.overpass.ok ? 'ok' : 'down', r.overpass.ok ? `Overpass answers in ${r.overpass.ms} ms` : `Overpass does not answer: ${r.overpass.detail?.slice(0, 100) ?? 'no reply'}. New worlds cannot be baked.`),
    line('Bakes', k8s && !r.kubernetes.ok ? 'down' : 'ok', k8s ? (r.kubernetes.ok ? `Run as Kubernetes jobs in ${c.runs.namespace}` : `Kubernetes does not answer: ${r.kubernetes.detail ?? 'no reply'}`) : c.runs.runner === 'docker' ? 'Run in Docker on this machine' : 'Run on this machine'),
    line('Library and generators', !r.assetsvc ? 'none' : lib ? 'down' : 'ok', !r.assetsvc ? 'Models, materials and signs need the asset service' : lib ? `The asset service does not answer: ${lib.slice(0, 100)}` : 'The asset service answers'),
    line('Bucket', c.bucket ? 'ok' : 'none', c.bucket ? `${c.bucket.bucket}/${c.bucket.prefix}` : 'Only needed to upload worlds from the Runs list'),
    readout('Everything is kept in', c.data),
    acts,
  )
}
