// The asset manager's Fixtures tab: what the world wears for each class of built-in thing.
//
// Rich, 2026-09-30: *"we need to be able to add to and manage these types of assets, and use
// different variants in our levels … if there are any settings that we'd want per placed asset,
// put them in this new asset manager area."* Each class here is a row: the built-in or a catalog
// asset of that class as the variant, and the class's settings under it. Saving writes the
// world's fixtures.json; the viewer applies it live, the editor on its next preview.

import { el, button, toast, type Tab } from '../../ui/shell'
import { bodyOf, callout, group, select, slider, toggle } from '../../ui/controls'
import type { AssetExtension } from './assets'
import { assetsvc, type AssetItem } from '../../assets/assetsvc'
import { FIXTURES, settingsOf, type FixtureChoice, type FixtureDoc } from '../../game/world/fixtures'

export interface FixturesExtensionOpts {
  /** the world whose fixtures are being edited, or null when none is open */
  slug: () => string | null
  /** the document as it stands (the viewer's live one, or the file) */
  current: () => Promise<FixtureDoc>
  /** write it, and apply it where that is possible */
  save: (doc: FixtureDoc) => Promise<void>
}

export function fixturesExtension(o: FixturesExtensionOpts): AssetExtension {
  let panel: HTMLElement | null = null
  let form: Form = { slug: null, dirty: false }
  const open = async () => { form = { slug: o.slug(), dirty: false }; await build(panel!, o, form, () => void open()) }
  const tab: Tab = {
    id: 'fixtures',
    label: 'Fixtures',
    icon: 'rectangle-group',
    build: (host) => { panel = host; void open() },
    // another world may have been chosen since; the form on screen is only good for its own
    shown: () => { if (panel && (o.slug() !== form.slug || !form.dirty)) void open() },
  }
  return { tabs: [tab] }
}

/** what is on screen: whose it is, and whether it has something to lose */
interface Form { slug: string | null; dirty: boolean }

async function build(panel: HTMLElement, o: FixturesExtensionOpts, form: Form, again: () => void) {
  /*
   * THE TAB SCROLLS, and Save stays put under it. Rich, 2026-10-10: "Materials and fixtures don't
   * scroll." Eleven classes of groups is three screens, and in the world editor's pane the panel
   * clips rather than scrolls — so the groups go in a scroller of their own and Save sits in the
   * foot, reachable without scrolling to the end (buildscreen.css, `.lib-screen`).
   */
  panel.replaceChildren()
  panel.classList.add('lib-screen')
  const host = el('div', 'lib-scroll')
  panel.append(host)
  const slug = form.slug
  if (!slug) {
    host.append(el('p', 'dim', 'Open a world first: fixtures are what a world wears.'))
    return
  }
  let doc: FixtureDoc
  try {
    doc = await o.current()
  } catch (e) {
    host.append(callout(`${slug}: ${(e as Error).message}. Nothing can be changed until it can be read.`, 'danger', button({ label: 'Try again', icon: 'arrow-path', onClick: again })))
    return
  }
  let items: AssetItem[] = []
  try {
    items = await assetsvc.list()
  } catch {
    host.append(el('p', 'dim', 'The asset service is not answering, so only the built-ins are on offer.'))
  }
  host.append(el('p', 'dim', `${slug}: the built-in for each class, or a catalog asset of that class as the variant. Catalog assets need a finished mesh; describe and draw one under the class and it appears here.`))
  const save = button({
    label: 'Save fixtures', icon: 'document-arrow-down', variant: 'primary',
    onClick: () => {
      if (o.slug() !== slug) return void toast(`These are ${slug}'s fixtures and another world is open now. Open ${slug} to save them.`, 'warn', 6000)
      save.disabled = true
      void o.save(draft)
        .then(() => { form.dirty = false; foot.hidden = true; toast(`Fixtures saved for ${slug}. The game shows them the next time the world is loaded.`, 'ok') })
        .catch((e) => toast(`Fixtures were not saved: ${(e as Error).message}`, 'danger', 6000))
        .finally(() => { save.disabled = false })
    },
  })
  const foot = el('div', 'lib-foot')
  foot.hidden = true
  foot.append(save, button({ label: 'Undo changes', icon: 'arrow-uturn-left', variant: 'ghost', onClick: again }))
  const changed = () => { form.dirty = true; foot.hidden = false }
  const draft: FixtureDoc = { version: 1, choices: { ...doc.choices } }
  for (const cls of FIXTURES) {
    const choice: FixtureChoice = { ...(draft.choices[cls.id] ?? {}) }
    draft.choices[cls.id] = choice
    const variants = items.filter((it) => it.kind === cls.id && it.state === 'finished')
    // chosen once and not on offer now: said, where a list without it was simply blank
    const gone = choice.asset && !variants.some((v) => v.id === choice.asset) ? [{ value: choice.asset, label: `${choice.asset} (not in the library now)` }] : []
    const g = group(cls.label, { note: cls.note })
    const body = bodyOf(g)
    body.append(select<string>({
      label: 'Variant',
      value: choice.asset ?? '',
      options: [{ value: '', label: `Built-in — ${cls.builtin}` }, ...variants.map((v) => ({ value: v.id, label: v.subject ?? v.id })), ...gone],
      note: variants.length ? `${variants.length} in the catalog` : 'no finished catalog asset of this class yet',
      onChange: (v) => { choice.asset = v || null; changed() },
    }))
    const settings = settingsOf(draft, cls.id)
    choice.settings = { ...settings }
    for (const s of cls.settings) {
      if (s.kind === 'number') {
        body.append(slider({ label: s.label, value: Number(settings[s.key]), min: s.min ?? 0, max: s.max ?? 10, step: s.step ?? 0.1, neutral: Number(s.default), note: s.note, onInput: (v) => { choice.settings![s.key] = v; changed() } }))
      } else if (s.kind === 'bool') {
        body.append(toggle({ label: s.label, value: Boolean(settings[s.key]), note: s.note, onChange: (v) => { choice.settings![s.key] = v; changed() } }))
      } else {
        const row = el('label', 'field')
        const input = document.createElement('input')
        input.type = 'color'
        input.value = String(settings[s.key])
        input.oninput = () => { choice.settings![s.key] = input.value; changed() }
        row.append(el('span', '', s.label), input)
        body.append(row)
      }
    }
    host.append(g)
  }
  panel.append(foot)
}
