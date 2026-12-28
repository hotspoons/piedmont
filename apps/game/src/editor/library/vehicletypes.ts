// The Vehicle types screen: every kind of vehicle there is, to look at, copy, change and drive.
//
// A vehicle type is a definition in the public format (docs/guide/vehicles.md), and this screen knows nothing of its
// own about them: the form is drawn from the same field table that checks them (game/vehicles/schema.json), so a field
// added there is here too. What is being written sits in the registry as the page's own draft, in front of whatever has
// that name, which is what gives it its messages, its worked-out numbers and its picture. The game's own types can be
// opened and copied; saving goes to the world or to the library.
import type * as THREE from 'three'
import { assetsvc, type AssetItem } from '../../assets/assetsvc'
import { modeState } from '../../game/modes/motion'
import { SCHEMA, packVehicles, unpackVehicles } from '../../game/vehicles/check.mjs'
import { carBody } from '../../game/vehicles/cars'
import type { VehicleDef } from '../../game/vehicles/def'
import { drawVehicle, figureFor, looksOf } from '../../game/vehicles/figure'
import { GLB_LIMITS, lookAtGlb } from '../../game/vehicles/glb'
import { VEHICLES } from '../../game/vehicles/library'
import type { Vehicle } from '../../game/vehicles/registry'
import { openLibraryVehicles, openWorldVehicles, readWorldVehicles, saveWorldVehicles } from '../../game/vehicles/store'
import { offerTryout } from '../../game/vehicles/tryout'
import type { FieldInfo } from '../../game/vehicles/types'
import { bodyOf, callout, empty, group, select, setFieldError, textArea, textField } from '../../ui/controls'
import { modeIcon } from '../../ui/gamepics'
import { icon } from '../../ui/icons'
import { ask, button, confirm, el, toast } from '../../ui/shell'
import { format as gameHash } from '../../url'
import type { AssetExtension } from './assets'
import { slugify } from './buildscreen'
import { Fields, redrawer, showReport } from './formkit'
import { MeshView } from './meshview'
import { type Source, itemName, looksLikeVehicle, makeVehicle, sourceFrom, sourceOf } from './makevehicle'
import './vehicletypes.css'

type Data = Record<string, unknown>
const DRAFT = 'draft'
const plain = (v: unknown): v is Data => !!v && typeof v === 'object' && !Array.isArray(v)
/** a name in the format as somebody reads it: `cgHeight` is "Cg height" */
const words = (k: string) => { const s = k.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase(); return s.charAt(0).toUpperCase() + s.slice(1) }
const show = (v: unknown) => (v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v))
const reason = (e: unknown) => (e instanceof Error ? e.message : String(e))

export interface VehicleTypesOpts { /** the world in hand, whose own vehicles can be written */ world: () => string | null }

/** one of the game's own figures, as it is with somebody on it and nothing moving */
function atRest(id: string): { root: THREE.Object3D; ready: Promise<void> } {
  const f = figureFor(id), s = modeState({ x: 0, y: 0, z: 0 }, 0)
  s.grounded = true
  for (let i = 0; i < 20; i++) f.pose(s, 0.1, i / 10)
  return { root: f.root, ready: Promise.resolve() }
}

function mount(host: HTMLElement, o: VehicleTypesOpts): { shown: () => void; left: () => void; begin: (def: VehicleDef) => Promise<void> } {
  const bar = el('div', 'bld-bar'), body = el('div', 'bld-scroll')
  host.classList.add('bld-screen')
  host.append(bar, body)
  let search = '', draft: VehicleDef | null = null, saved = '', view: MeshView | null = null, faults: string[] = [], drawnFor = 0
  const leaveDraft = () => { VEHICLES.remove('program', { owner: DRAFT }); view?.dispose(); view = null }

  async function reload(): Promise<void> {
    if (draft) return
    const slug = o.world()
    if (slug) faults = [...await openWorldVehicles(slug), ...await openLibraryVehicles(true)]
    else { VEHICLES.remove('world'); faults = await openLibraryVehicles(true) }
    if (!draft) list()
  }

  /* ---- the list ---- */

  function list(): void {
    leaveDraft()
    draft = null
    bar.replaceChildren(
      textField({ label: 'Search', value: search, placeholder: 'name or id', onChange: () => {}, onInput: (v) => { search = v; cards() } }),
      el('div', 'bld-spacer'),
      button({ label: 'From a model', icon: 'cube', title: 'A 3D model with wheels: they are found, and it is made to drive', onClick: pickModelFile }),
      button({ label: 'Import', icon: 'folder', title: 'Vehicles from a file somebody made', onClick: pickFile }),
      button({ label: 'New vehicle', icon: 'plus', variant: 'primary', onClick: () => void startFrom(VEHICLES.use('everyday-car')) }),
    )
    cards()
  }
  function cards(): void {
    body.replaceChildren()
    if (faults.length) body.append(callout(faults.join('\n'), 'warn'))
    const q = search.trim().toLowerCase(), all = VEHICLES.list().filter((v) => !q || `${v.id} ${v.def.name} ${v.def.class}`.toLowerCase().includes(q))
    if (!all.length) body.append(empty(`Nothing matches “${search.trim()}”.`))
    const part = (title: string, of: Vehicle[], none?: string) => {
      if (!of.length && !none) return
      body.append(el('h3', 'vt-head', title))
      if (!of.length) { body.append(empty(none!)); return }
      const grid = el('div', 'bld-grid vt-grid')
      for (const v of of) {
        const card = el('button', 'bld-card vt-card'), meta = el('div', 'bld-meta'), tags = el('div', 'bld-tags')
        card.type = 'button'
        card.onclick = () => open(v)
        const tag = (t: string, cls = '') => tags.append(el('span', `bld-tag ${cls}`, t))
        tag(v.def.class)
        tag(words(v.def.movement.model))
        if (v.problems.length) tag('broken', 'warn')
        meta.append(el('div', 'bld-name', v.def.name), el('div', 'bld-sub', v.problems[0] ?? (v.def.note || v.id)), tags)
        card.append(icon(modeIcon(v.id, v.row), 30), meta)
        grid.append(card)
      }
      body.append(grid)
    }
    const slug = o.world()
    if (slug && !q) part(`Of ${slug}`, all.filter((v) => v.layer === 'world'), 'This world has none of its own yet. Open any vehicle below and copy it.')
    else part('Of this world', all.filter((v) => v.layer === 'world'))
    part('In the library', all.filter((v) => v.layer === 'library'))
    part('The game’s own: examples to copy', all.filter((v) => v.layer === 'builtin'))
  }

  /* ---- opening, copying ---- */

  function open(v: Vehicle): void {
    // one of the game's own cannot be written over, so what is opened is already a copy that starts from it
    if (v.layer === 'builtin') { void startFrom(v); return }
    draft = structuredClone(v.raw)
    saved = JSON.stringify(draft)
    form(v.layer === 'world' ? 'world' : 'library')
  }
  async function startFrom(v: Vehicle): Promise<void> {
    const name = await ask({ title: 'A new vehicle', label: `Name. It starts out as ${v.def.name}`, value: v.def.abstract ? '' : `My ${v.def.name.toLowerCase()}`, ok: 'Start' })
    if (!name?.trim()) return
    let id = slugify(name).replace(/^[^a-z]+/, '') || 'vehicle'
    for (let n = 2, base = id; VEHICLES.has(id); n++) id = `${base}-${n}`
    draft = { vehicle: 1, id, name: name.trim(), extends: v.id } as VehicleDef
    saved = ''
    form(o.world() ? 'world' : 'library')
  }
  async function bringIn(text: string): Promise<void> {
    const { vehicles, error } = unpackVehicles(text)
    if (error || !vehicles.length) { toast(error ?? 'There is no vehicle in this file', 'danger', 6000); return }
    // all of them at once, since they may extend one another
    const got = VEHICLES.defineAll(packVehicles(vehicles), 'program', DRAFT), bad = got.filter((g) => !g.ok)
    leaveDraft()
    if (bad.length) { toast(`${bad[0].id || 'A vehicle'}: ${bad[0].errors[0]}`, 'danger', 9000); return }
    const slug = o.world(), there = vehicles.filter((v) => VEHICLES.get(v.id) && VEHICLES.get(v.id)!.layer !== 'builtin')
    if (there.length && !(await confirm({ title: 'Write over what is there?', message: `${there.map((v) => v.name).join(', ')}: there is one of that name already.`, ok: 'Write over', danger: true }))) return
    try {
      if (slug) await keepInWorld(slug, vehicles)
      else for (const v of vehicles) await assetsvc.saveBuild('vehicletypes', v.id, { name: v.name, doc: v })
      toast(`${vehicles.length === 1 ? vehicles[0].name : `${vehicles.length} vehicles`} added to ${slug ?? 'the library'}`, 'ok')
      await reload()
    } catch (e) { toast(`Not saved: ${reason(e)}`, 'danger', 6000) }
  }
  /** a vehicle made elsewhere on this page goes on in the form */
  async function begin(def: VehicleDef): Promise<void> {
    if (draft && JSON.stringify(draft) !== saved && !(await confirm({ title: 'Leave without saving?', message: `What you changed on ${draft.name} is lost.`, ok: 'Leave it' }))) return
    leaveDraft()
    draft = def
    saved = ''
    form(o.world() ? 'world' : 'library')
  }
  function pickModelFile(): void {
    const i = el('input')
    i.type = 'file'
    i.accept = '.glb,.obj,.stl,.ply'
    i.onchange = () => { const f = i.files?.[0]; if (f) void start(() => sourceFrom(f), (def) => void begin(def)) }
    i.click()
  }
  function pickFile(): void {
    const i = el('input')
    i.type = 'file'
    i.accept = '.json,application/json'
    i.onchange = () => { const f = i.files?.[0]; if (f) void f.text().then(bringIn) }
    i.click()
  }
  async function keepInWorld(slug: string, add: VehicleDef[], drop?: string): Promise<void> {
    const had = unpackVehicles(await readWorldVehicles(slug)), ids = new Set([...add.map((v) => v.id), drop])
    // a file nobody can read is not written over with one that has a single vehicle in it
    if (had.error) throw new Error(had.error)
    await saveWorldVehicles(slug, [...had.vehicles.filter((v) => !ids.has(v.id)), ...add])
  }

  /* ---- the form ---- */

  function form(where: 'world' | 'library'): void {
    const d = draft!, left = el('div', 'vt-view'), right = el('div', 'vt-form'), problems = el('div'), fieldsAt = el('div'), facts = el('div', 'vt-facts')
    bar.replaceChildren(
      button({ label: 'All vehicles', icon: 'chevron-left', variant: 'ghost', onClick: () => void (async () => {
        if (JSON.stringify(draft) !== saved && !(await confirm({ title: 'Leave without saving?', message: `What you changed on ${draft!.name} is lost.`, ok: 'Leave', danger: true }))) return
        leaveDraft(); draft = null
        await reload()
      })() }),
      el('strong', 'vt-title', d.name),
      el('div', 'bld-spacer'),
      button({ label: 'Try it', icon: 'play', title: 'Drive it in the game now. What you change here changes there', onClick: tryIt }),
      button({ label: 'Export', icon: 'arrow-down-tray', title: 'One file, to keep or to give away', onClick: exportIt }),
      ...(saved ? [button({ label: 'Copy', icon: 'document-duplicate', onClick: () => void startFrom(VEHICLES.use(d.id)) }), button({ label: 'Delete', icon: 'trash', variant: 'danger', onClick: () => void remove(where) })] : []),
      ...(o.world() ? [button({ label: `Save in ${o.world()}`, variant: where === 'world' ? 'primary' : 'default', onClick: () => void save('world') })] : []),
      button({ label: 'Save in the library', title: 'For every world', variant: where === 'library' ? 'primary' : 'default', onClick: () => void save('library') }),
    )
    view?.dispose()
    view = new MeshView({ remember: 'vehicle-type', spin: false })
    left.append(view.root, facts)
    right.append(problems, fieldsAt)
    const split = el('div', 'vt-split')
    split.append(left, right)
    body.replaceChildren(split)
    const closed = new Set(['seen', 'seat', 'heard', 'arms', 'found', 'text'])
    const redraw = redrawer(fieldsAt, render)

    /** after every change: check it, draw it, and hand it to the game if one is open to try it */
    function changed(again = true): void {
      // one that changes the vehicle whose name it has takes its own saved place, or it would start from itself
      const r = VEHICLES.define(draft!, draft!.extends === draft!.id ? where : 'program', DRAFT)
      if (r.ok && triedId === draft!.id) offerTryout([draft!])
      picture()
      if (again) redraw(); else report()
    }
    let fields = new Fields()
    function report(): void {
      const v = VEHICLES.use(draft!.id)
      showReport(problems, { errors: v.problems, warnings: [...v.warnings, ...looksOf(v.id)] }, fields, () => {})
      const w = v.def, s = w.size
      facts.textContent = v.problems.length ? 'Until that is put right the game shows a striped cart in its place.' : `${s.length} × ${s.width} × ${s.height} m · ${w.mass} kg · ${words(w.movement.model)}`
    }
    function render(): void {
      const v = VEHICLES.use(draft!.id), whole = v.def as unknown as Data
      fields = new Fields()
      fieldsAt.replaceChildren()
      for (const [key, title] of Object.entries(SCHEMA.groups)) {
        const g = group(title, { collapsed: closed.has(key) }), b = bodyOf(g)
        g.querySelector('.group-head')?.addEventListener('click', () => { if (closed.has(key)) closed.delete(key); else closed.add(key) })
        for (const [k, f] of Object.entries(SCHEMA.fields)) {
          if (f.group !== key || k === 'vehicle') continue
          if (k === 'id' && saved) continue
          if (k === 'movement') movement(b, whole)
          else field(b, f, [k], whole[k])
        }
        fieldsAt.append(g)
      }
      const t = group('All of it as text', { collapsed: closed.has('text'), note: 'the definition as it is saved. Everything can be written here, shapes and comments too' })
      t.querySelector('.group-head')?.addEventListener('click', () => { if (closed.has('text')) closed.delete('text'); else closed.add('text') })
      const area = textArea({ label: 'Definition', value: JSON.stringify(draft, null, 2), rows: 16, mono: true, onChange: (text) => {
        try {
          const next = JSON.parse(text) as VehicleDef
          if (!plain(next)) throw new Error('a vehicle is a group in { }')
          // its id is its name in the files, and does not change under a saved one
          draft = { ...next, id: saved ? draft!.id : next.id ?? draft!.id }
          changed()
        } catch (e) { setFieldError(area, `This is not finished: ${reason(e)}`) }
      } })
      bodyOf(t).append(area)
      fieldsAt.append(t)
      report()
    }
    const at = (path: string[]) => path.reduce<unknown>((x, k) => (plain(x) ? x[k] : undefined), draft)
    /** write one field, or with undefined take it out again, and the groups that leaves empty */
    function put(path: string[], v: unknown): void {
      const chain: Data[] = [draft as unknown as Data]
      for (const k of path.slice(0, -1)) { const up = chain[chain.length - 1]; if (!plain(up[k])) { if (v === undefined) return; up[k] = {} } chain.push(up[k] as Data) }
      const last = path[path.length - 1]
      if (v === undefined) delete chain[chain.length - 1][last]
      else chain[chain.length - 1][last] = v
      for (let i = chain.length - 1; i > 0; i--) if (!Object.keys(chain[i]).length) delete chain[i - 1][path[i - 1]]
      if (path[0] === 'name') bar.querySelector('.vt-title')!.textContent = draft!.name
      changed()
    }
    function movement(b: HTMLElement, whole: Data): void {
      const models = VEHICLES.movements(), now = (whole.movement as Data).model as string
      b.append(fields.add('movement.model', 'Movement model', select({
        label: 'Movement model', value: now, note: models[now]?.says, stack: true, options: Object.keys(models).map((m) => ({ value: m, label: words(m) })),
        // another model has other numbers
        onChange: (m) => put(['movement'], { model: m }),
      })))
      for (const [k, f] of Object.entries(models[now]?.fields ?? {})) field(b, f, ['movement', k], (whole.movement as Data)[k])
    }
    function field(b: HTMLElement, f: FieldInfo, path: string[], now: unknown): void {
      const name = path.join('.'), own = at(path), label = `${words(path[path.length - 1])}${f.unit ? ` (${f.unit})` : ''}`
      const add = (n: HTMLElement) => { if (own !== undefined) n.classList.add('vt-own'); b.append(fields.add(name, label, n)) }
      // what is not said here comes from what it extends, and is shown where the value would be
      const placeholder = own === undefined ? show(now) : '', note = f.says
      if (f.type === 'object') {
        const box = el('div', 'vt-sub')
        box.append(el('div', 'vt-sub-head', label), el('div', 'field-note', f.says ?? ''))
        for (const [k, x] of Object.entries(f.fields ?? {})) field(box, x, [...path, k], plain(now) ? now[k] : undefined)
        if (name === 'model') box.append(button({ label: 'Put a .glb file in', icon: 'arrow-up-tray', small: true, title: `Up to ${Math.round(GLB_LIMITS.inside / 1048576)} MB travels inside the vehicle; a bigger one goes in the asset library`, onClick: pickModel }))
        b.append(box)
        return
      }
      if (f.type === 'flag' || f.type === 'choice') {
        const options = f.type === 'flag' ? ['true', 'false'] : f.options ?? []
        add(select({ label, stack: true, note, value: own === undefined ? '' : String(own), options: [{ value: '', label: now === undefined ? 'Not set' : `As it was: ${f.type === 'flag' ? (now ? 'yes' : 'no') : show(now)}` }, ...options.map((x) => ({ value: x, label: f.type === 'flag' ? (x === 'true' ? 'Yes' : 'No') : x }))], onChange: (v) => put(path, v === '' ? undefined : f.type === 'flag' ? v === 'true' : v) }))
        return
      }
      if (f.type === 'number' || f.type === 'integer') {
        // not a number box: what is typed wrong should be seen, and said
        add(textField({ label, value: show(own), placeholder, note, onChange: (v) => put(path, v.trim() === '' ? undefined : Number.isFinite(Number(v)) ? Number(v) : v) }))
        return
      }
      if (f.type === 'text' || f.type === 'id') {
        const long = typeof own === 'string' && own.length > 300
        add(textField({ label, value: long ? `${(own as string).slice(0, 40)}… (${Math.round((own as string).length / 1024)} kB)` : show(own), placeholder: placeholder.slice(0, 120), note, stack: true, onChange: (v) => { if (path[0] === 'id') VEHICLES.remove('program', { owner: DRAFT }); if (!long || !v.includes('…')) put(path, v.trim() === '' && !f.required ? undefined : v) } }))
        return
      }
      const area = textArea({ label, mono: true, rows: 2, value: own === undefined ? '' : JSON.stringify(own), placeholder: placeholder.slice(0, 300), note, onChange: (v) => {
        if (v.trim() === '') { put(path, undefined); return }
        try { put(path, JSON.parse(v)) } catch { setFieldError(area, `Write it as in the example${f.example !== undefined ? `: ${JSON.stringify(f.example)}` : ', with [ ] and quotes'}`) }
      } })
      add(area)
    }
    function pickModel(): void {
      const i = el('input')
      i.type = 'file'
      i.accept = '.glb'
      i.onchange = () => void (async () => {
        const f = i.files?.[0]
        if (!f) return
        const bytes = new Uint8Array(await f.arrayBuffer())
        if (bytes.length > GLB_LIMITS.inside) { toast(`${f.name} is ${(bytes.length / 1048576).toFixed(1)} MB. Put it in the asset library and write asset:<its id> as the model`, 'warn', 8000); return }
        const look = lookAtGlb(bytes)
        if (look.errors.length) { toast(look.errors[0], 'danger', 8000); return }
        let s = ''
        for (let k = 0; k < bytes.length; k += 32768) s += String.fromCharCode(...bytes.subarray(k, k + 32768))
        put(['model'], { ...(plain(draft!.model) && draft!.model.nodes ? { nodes: draft!.model.nodes } : {}), gltf: `data:model/gltf-binary;base64,${btoa(s)}` })
      })()
      i.click()
    }
    function picture(): void {
      const v = VEHICLES.use(draft!.id), n = ++drawnFor, car = v.doc ? carBody(v) : null, drawn = car?.object ? { root: car.object, ready: car.ready } : v.row.figure && v.row.figure === v.def.model?.figure ? atRest(v.id) : drawVehicle(v)
      void drawn.ready.then(() => { if (n === drawnFor) { view?.show(drawn.root); report() } })
    }
    changed(false)
    render()
  }

  /* ---- what can be done with one ---- */

  let triedId = ''
  function tryIt(): void {
    const v = VEHICLES.use(draft!.id), slug = o.world()
    if (v.problems.length) { toast(v.problems[0], 'danger', 6000); return }
    if (!slug) { toast('Choose a world first: it is tried there', 'warn'); return }
    if (!offerTryout([draft!])) { toast('Its model is too big to hand over like this. Save it first, then try it', 'warn', 7000); if (JSON.stringify(draft) !== saved) return }
    triedId = draft!.id
    window.open(`/index.html${gameHash({ slug, params: { ride: draft!.id } })}`, 'piedmont-tryout')
  }
  function exportIt(): void {
    const a = el('a'), url = URL.createObjectURL(new Blob([JSON.stringify(packVehicles([draft!]), null, 2)], { type: 'application/json' }))
    a.href = url
    a.download = `${draft!.id}.vehicle.json`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
    const up = draft!.extends && VEHICLES.get(draft!.extends)
    if (up && up.layer !== 'builtin') toast(`It starts from ${up.def.name}, which is not in the file: whoever gets it needs that one too`, 'warn', 7000)
  }
  async function save(where: 'world' | 'library'): Promise<void> {
    const d = draft!, v = VEHICLES.use(d.id), slug = o.world()
    if (v.problems.length) { toast(v.problems[0], 'danger', 6000); return }
    try {
      if (where === 'world' && slug) await keepInWorld(slug, [d])
      else await assetsvc.saveBuild('vehicletypes', d.id, { name: d.name, doc: d })
      saved = JSON.stringify(d)
      toast(`${d.name} is saved in ${where === 'world' ? slug : 'the library'}`, 'ok')
      form(where)
    } catch (e) { toast(`Not saved: ${reason(e)}`, 'danger', 6000) }
  }
  async function remove(where: 'world' | 'library'): Promise<void> {
    const d = draft!, slug = o.world()
    if (!(await confirm({ title: `Delete ${d.name}?`, message: 'Where a level or a point names it, a striped cart stands in for it.', ok: 'Delete', danger: true }))) return
    try {
      if (where === 'world' && slug) await keepInWorld(slug, [], d.id)
      else await assetsvc.deleteBuild('vehicletypes', d.id)
      leaveDraft()
      draft = null
      await reload()
    } catch (e) { toast(`Not deleted: ${reason(e)}`, 'danger', 6000) }
  }

  list()
  void reload()
  return { shown: () => { view?.start(); void reload() }, left: () => { view?.stop() }, begin }
}

/** open a model and its window, and say so when it cannot be read */
async function start(from: () => Promise<Source>, done: (def: VehicleDef) => void): Promise<void> {
  try { await makeVehicle(await from(), done) } catch (e) { toast(reason(e), 'danger', 9000) }
}

/** for the asset library: the tab, and what a model in the library offers */
export function vehicleTypesExtension(o: VehicleTypesOpts): Pick<AssetExtension, 'tabs' | 'detail' | 'imported'> {
  let on: ReturnType<typeof mount> | null = null
  const make = (item: AssetItem, open: (tab: string) => void) => void start(() => sourceOf(item), (def) => { open('vehicletypes'); void on?.begin(def) })
  return {
    tabs: [{ id: 'vehicletypes', label: 'Vehicle types', icon: 'cube', build: (host) => { on = mount(host, o) }, shown: () => on?.shown(), left: () => on?.left() }],
    detail: (item, host, ctx) => {
      if (!item.mesh && !item.finished) return
      const g = group('Drive it')
      bodyOf(g).append(el('p', 'dim', 'If it has wheels they can be found, put on springs and steered.'), button({ label: 'Make it a vehicle', icon: 'play', onClick: () => make(item, ctx.open) }))
      host.append(g)
    },
    imported: (item, open) => void (async () => {
      const found = await sourceOf(item).then((s) => looksLikeVehicle(s.bytes)).catch(() => null)
      if (found && await confirm({ title: 'Make it a vehicle?', message: `${itemName(item)} seems to have ${found.wheels.length} wheels. It can be put on springs, steered and driven. You see what was found before anything is made.`, ok: 'Make it a vehicle' })) make(item, open)
    })(),
  }
}
