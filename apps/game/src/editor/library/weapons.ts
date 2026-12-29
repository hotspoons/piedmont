// The Weapons tab, and the Ballistics group on a weapon's detail pane.
//
// docs/dev/specs/PLAN-VEHICLES-ACTORS.md §3. Third of three, same shape as the other two, and the
// document with all of its arithmetic is in `src/weapons.ts`.
//
// WHAT THE FORM SHOWS THAT THE DOCUMENT DOES NOT SAY: a weapon is balanced against a target, not in
// isolation. `34 damage at 9 per second` means nothing until you know it drops an ordinary person
// in four hits over a third of a second, that the magazine lasts three and a third seconds, and
// that the cone is 2 m across at its own maximum range. All of those are derived, all of them are
// shown beside the fields they come from, and the raw spec is what you edit.
import { type AssetItem, type RigBinding } from '../../assets/assetsvc'
import {
  changeKind, defaultWeapon, describeWeapon, sustainedDps, validateWeapon, WEAPON_CLASS, WEAPON_KINDS,
  WEAPON_TEMPLATE_IDS, WITHOUT,
  type WeaponDoc, type WeaponKind,
} from '../../game/combat/weapons'
import { weaponPresetDoc, weaponPresetsFor } from '../../game/combat/weaponpresets'
import { CLASSES_BY_TYPE } from '../../assets/classes'
import type { AssetDetailCtx } from './assets'
import { buildTab, type BuildPreset, type BuildSpec } from './buildscreen'
import { clipField } from './soundpicker'
import { Fields, glanceCard, numberField, redrawer, showReport } from './formkit'
import { weaponGlance } from './formglance'
import { bodyOf, group, select, setGroupError, slider } from '../../ui/controls'
import { el, type Tab } from '../../ui/shell'

export function isWeapon(kind: string): boolean {
  return kind === WEAPON_CLASS
}

export interface WeaponFormOpts {
  /** bone roles the holder's rig binds, when anything knows them */
  rigRoles?: string[]
  onChange: (doc: WeaponDoc, live: boolean) => void
  onReport?: (errors: number) => void
  /** the catalog asset the build is on — where an uploaded clip is stored. Null: no model yet */
  assetId?: string | null
}

/**
 * The whole ballistics editor, rendered into `host`. Returns a `rebuild`.
 *
 * ONE of it, used by the Weapons screen and by the detail pane, for the same reason as the vehicle
 * and actor forms: two copies of a form over one document is two places for a field to go missing.
 */
export function weaponForm(host: HTMLElement, getDoc: () => WeaponDoc, opts: WeaponFormOpts): () => void {
  const roles = opts.rigRoles ?? []
  /** what the last gun had, so a look at another kind does not empty it */
  const kept = new Map<WeaponKind, Partial<WeaponDoc>>()
  const redraw = redrawer(host, render)

  function render() {
    const doc = getDoc()
    host.replaceChildren()
    const fields = new Fields()
    const glance = glanceCard()
    glance.set(weaponGlance(doc))
    const problems = el('div')
    host.append(glance.el, problems)

    const stage = () => { opts.onChange(doc, false); redraw() }
    const live = () => { opts.onChange(doc, true); glance.set(weaponGlance(doc)) }
    const num = (into: HTMLElement, path: string, label: string, value: number, step: number, set: (v: number) => void, note?: string) => {
      into.append(fields.add(path, label, numberField({ label, value, step, note, set: (v) => { set(v); stage() } })))
    }
    const kind = doc.kind
    /** what this kind does not have is not asked for; a number left in it stays in sight to be taken out */
    const has = (k: 'magazine' | 'reload_s' | 'muzzle_ms' | 'spread_deg') => doc[k] > 0 || !WITHOUT[kind].includes(k)

    const what = group('What it is')
    const wb = bodyOf(what)
    wb.append(fields.add('kind', 'Kind', select({
      label: 'Kind', value: kind,
      options: WEAPON_KINDS.map((k) => ({ value: k, label: KIND_WORDS[k] })),
      onChange: (v) => { changeKind(doc, v as WeaponKind, kept); stage() },
    })))
    num(wb, 'damage', 'Damage of a hit', doc.damage, 1, (v) => (doc.damage = v), 'an ordinary person has 100 health')
    num(wb, 'rate_per_s', kind === 'melee' ? 'Swings a second' : kind === 'thrown' ? 'Throws a second' : 'Shots a second', doc.rate_per_s, 0.1, (v) => (doc.rate_per_s = v))
    if (has('magazine')) num(wb, 'magazine', kind === 'thrown' ? 'Carried at a time' : 'Shots in a load', doc.magazine, 1, (v) => (doc.magazine = v), '0 never runs out')
    if (has('reload_s') && (doc.magazine > 0 || doc.reload_s > 0)) num(wb, 'reload_s', 'Time to reload (s)', doc.reload_s, 0.1, (v) => (doc.reload_s = v))
    host.append(what)

    const shot = group(kind === 'melee' ? 'The swing' : kind === 'thrown' ? 'The throw' : 'The shot')
    const sb = bodyOf(shot)
    num(sb, 'range_m', kind === 'melee' ? 'Reach (m)' : 'Range (m)', doc.range_m, kind === 'melee' ? 0.1 : 1, (v) => (doc.range_m = v), kind === 'melee' ? undefined : 'farther than this it does nothing')
    if (has('muzzle_ms')) num(sb, 'muzzle_ms', kind === 'thrown' ? 'Speed of the throw (m/s)' : 'Speed of the shot (m/s)', doc.muzzle_ms, kind === 'thrown' ? 1 : 10, (v) => (doc.muzzle_ms = v), '0 hits at once, without flying there')
    if (has('spread_deg')) num(sb, 'spread_deg', 'Spread (°)', doc.spread_deg, 0.1, (v) => (doc.spread_deg = v), 'how far off the aim a shot can go. 0 is exact')
    num(sb, 'impulse', 'Push on what it hits (N·s)', doc.impulse, 10, (v) => (doc.impulse = v), 'a shove from a person is about 100, a small car at walking pace 1500')
    sb.append(fields.add('recoil', 'Kick', slider({ label: 'Kick', value: doc.recoil, min: 0, max: 1, step: 0.01, percent: true, explain: true, note: 'how much it throws the aim up', onInput: (v) => { doc.recoil = v; live() } })))
    host.append(shot)

    // its sounds: a bank clip, a URL or an upload, heard before it is saved (soundpicker.ts)
    const sounds = group('Sounds')
    const ab = bodyOf(sounds)
    ab.append(clipField({ label: kind === 'melee' ? 'Swing' : kind === 'thrown' ? 'Throw' : 'Shot', value: doc.audio.fire, assetId: opts.assetId ?? null, slot: 'gun.fire', onChange: (v) => { doc.audio.fire = v; stage() } }))
    if (doc.magazine > 0 || doc.audio.reload) ab.append(clipField({ label: 'Reload', value: doc.audio.reload, assetId: opts.assetId ?? null, slot: 'crash.light', onChange: (v) => { doc.audio.reload = v; stage() } }))
    host.append(sounds)

    const hold = group('How it is held', { collapsed: true })
    const hb = bodyOf(hold)
    const choices = [...new Set([doc.attach, ...(roles.length ? roles : ['hand_r', 'hand_l'])])].filter(Boolean)
    hb.append(fields.add('attach', 'Held in', select({
      label: 'Held in', value: doc.attach,
      options: choices.map((r) => ({ value: r, label: HAND_WORDS[r] ?? r })),
      onChange: (v) => { doc.attach = v; stage() },
    })))
    host.append(hold)

    const report = validateWeapon(doc, { rigRoles: roles.length ? roles : undefined })
    opts.onReport?.(report.errors.length)
    showReport(problems, report, fields, () => {})
  }

  render()
  return render
}

const KIND_WORDS: Record<WeaponKind, string> = { ballistic: 'Gun', melee: 'Swung by hand', thrown: 'Thrown', beam: 'Beam' }
const HAND_WORDS: Record<string, string> = { hand_r: 'Right hand', hand_l: 'Left hand' }

/* ---- the detail pane: the same form, staged through the pane's own draft --------------------- */

/** The Ballistics group. Renders nothing for anything that is not a weapon. */
export function weaponDetail(item: AssetItem, host: HTMLElement, ctx: AssetDetailCtx): void {
  if (!isWeapon(ctx.kind)) return

  const stored = item.weapon as WeaponDoc | null | undefined
  let doc: WeaponDoc = stored ? structuredClone(stored) : defaultWeapon()

  const g = group('Ballistics', {
    note: stored ? describeWeapon(doc) : 'no ballistics saved yet — these are pistol defaults, and nothing is stored until you save',
  })
  const body = bodyOf(g)
  host.append(g)

  const roles = Object.keys((item.rig as RigBinding | null | undefined)?.roles ?? {})
  const form = el('div')
  body.append(form)
  const rebuild = weaponForm(form, () => doc, {
    rigRoles: roles,
    onChange: (d) => ctx.edit({ weapon: structuredClone(d) }),
    onReport: (n) => setGroupError(g, n ? `${n} problem${n === 1 ? '' : 's'}` : null),
  })

  const foot = el('div', 'panel-actions')
  foot.append(select({
    label: 'Start from', value: '',
    options: [{ value: '', label: 'a template…' }, ...WEAPON_TEMPLATE_IDS.map((t) => ({ value: t, label: t }))],
    onChange: (v) => { if (v) { doc = defaultWeapon(v); ctx.edit({ weapon: structuredClone(doc) }); rebuild() } },
  }))
  body.append(foot)
}

/* ================================================================================================
 * The armoury
 * ============================================================================================= */

/** What the Weapons screen needs to know about a weapon, and nothing else. */
export const WEAPON_BUILD: BuildSpec<WeaponDoc> = {
  kind: 'weapons',
  noun: 'weapon',
  assetType: 'weapon',
  classes: CLASSES_BY_TYPE.weapon,
  icon: 'bolt',
  emptyTitle: 'No weapons yet',
  emptyBlurb: 'A weapon is a model from the library plus what it does — damage, rate, magazine, '
    + 'muzzle speed, spread and the impulse it delivers into the physics world. Actors carry these '
    + 'and vehicles mount them, so nothing can be armed until one exists.',
  presets: (kind) => weaponPresetsFor(kind).map((p): BuildPreset<WeaponDoc> => ({ id: p.id, name: p.name, note: p.note, doc: weaponPresetDoc(p.id) ?? p.doc })),
  defaultDoc: () => defaultWeapon(),
  describe: describeWeapon,
  summary: (d) => `${d.damage} dmg · ${sustainedDps(d).toFixed(0)} dps · ${d.range_m} m`,
  tags: (d) => {
    const out: { text: string; cls?: string }[] = [{ text: d.kind }]
    out.push(d.muzzle_ms > 0 ? { text: `${d.muzzle_ms} m/s` } : { text: 'hitscan', cls: 'none' })
    if (d.magazine > 0) out.push({ text: `${d.magazine} rounds` })
    if (d.impulse > 0) out.push({ text: `${d.impulse} N·s`, cls: 'ok' })
    return out
  },
  form: (host, getDoc, onChange, asset) => void weaponForm(host, getDoc, { onChange: (doc) => onChange(doc), assetId: asset?.id ?? null }),
  errors: (d) => validateWeapon(d).errors,
}

/** The extension object to hand `AssetCatalog`. */
export function weaponExtension(): { tabs: Tab[]; detail: (item: AssetItem, host: HTMLElement, ctx: AssetDetailCtx) => void } {
  return {
    tabs: [buildTab({ id: 'weapons', label: 'Weapons', icon: 'bolt' }, WEAPON_BUILD)],
    detail: weaponDetail,
  }
}
