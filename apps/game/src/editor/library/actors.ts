// The Actors screen, and the Behaviour group on a character's detail pane.
//
// docs/dev/specs/PLAN-VEHICLES-ACTORS.md §2. The document, the defaults, the validation and the
// arithmetic live in `src/actorspecs.ts` where they can be tested without a browser; the workflow
// is `ui/buildscreen.ts`, shared with vehicles and weapons.
//
// WHAT AN ACTOR FORM HAS THAT A VEHICLE FORM DOES NOT: numbers that only mean something against
// another number. A jump velocity of 4 m/s tells nobody whether a character can reach a ledge, and
// 18 damage against 100 health is a fight whose length you have to work out in your head. So the
// derived readouts — jump height, jump distance, hits to kill, seconds to kill — are not decoration
// here; they are the fields somebody is actually designing against, and the raw velocities are the
// implementation.
//
// THE ROSTER IS GONE, and that is the point. It listed every catalog asset filed under an actor
// class and rendered `defaultActor(kind)` for the ones with no document — then SORTED THE CAST BY
// THE DAMAGE PER SECOND OF A DOCUMENT NONE OF THEM HAD. The same mistake as the Vehicles list, with
// the same fix: a cast is what somebody has built, and it starts empty.
import { assetsvc, type AssetItem, type Build, type RigBinding } from '../../assets/assetsvc'
import {
  ACTOR_CLASSES, ACTOR_TEMPLATE_IDS, defaultActor, describeActor, dps, hitsToKill, jumpDistance,
  jumpHeight, validateActor, type ActorDoc,
} from '../../game/actors/actorspecs'
import { actorPresetDoc, actorPresetsFor } from '../../game/actors/actorpresets'
import { CLASSES_BY_TYPE } from '../../assets/classes'
import type { AssetDetailCtx } from './assets'
import { buildTab, type BuildPreset, type BuildSpec } from './buildscreen'
import { soundsGroup } from './soundpicker'
import { Fields, glanceCard, numberField, redrawer, showReport } from './formkit'
import { actorGlance, MPH } from './formglance'
import { bodyOf, group, readout, select, setGroupError, slider, textField, toggle } from '../../ui/controls'
import { button, el, type Tab } from '../../ui/shell'

/** Is this the kind of thing that has an actor document at all? */
export function isActor(kind: string): boolean {
  return ACTOR_CLASSES.includes(kind)
}

/* ================================================================================================
 * The form. ONE of it, used by the Actors screen and by the detail pane.
 * ============================================================================================= */

export interface ActorFormOpts {
  /** which bone roles the asset's rig binds, for the weapon warning. Empty when nothing is known */
  rigRoles?: string[]
  /** called on every edit. `live` is true for a drag, where the form must NOT be rebuilt */
  onChange: (doc: ActorDoc, live: boolean) => void
  /** somewhere to put "N problems", when the caller has a group heading to put it on */
  onReport?: (errors: number) => void
  /** the catalog asset the build is on — where its own sound clips are uploaded. Null: no model yet */
  assetId?: string | null
}

/**
 * The whole behaviour editor, rendered into `host`. Returns a `rebuild`.
 *
 * The weapons it offers are BUILDS, not catalog rows: a weapon is a model plus ballistics, exactly
 * as a vehicle is a model plus dynamics, and carrying a bare catalog id would mean carrying
 * something with no damage, no rate of fire and no range. A weapon that has not been built yet is
 * not a weapon this actor can hold.
 */
export function actorForm(host: HTMLElement, getDoc: () => ActorDoc, opts: ActorFormOpts): () => void {
  /** built weapons, for the picker and for validation. Undefined until the fetch lands */
  let weapons: { value: string; label: string }[] | undefined
  let unread = false
  void assetsvc.builds<Build<unknown>>('weapons')
    .then((ws) => { weapons = ws.map((w) => ({ value: w.id, label: w.name || w.id })); redraw() })
    .catch(() => { unread = true; redraw() }) // no service: the picker falls back to a text field and validation skips
  const redraw = redrawer(host, render)

  function render() {
    const doc = getDoc()
    host.replaceChildren()
    const fields = new Fields()
    const glance = glanceCard()
    glance.set(actorGlance(doc))
    const problems = el('div')
    host.append(glance.el, problems)

    /** stage and rebuild: for anything that changes what the form SHOWS */
    const stage = () => { opts.onChange(doc, false); redraw() }
    /** stage WITHOUT rebuilding: a slider's control has to survive its own drag */
    const live = () => { opts.onChange(doc, true); glance.set(actorGlance(doc)) }
    const num = (into: HTMLElement, path: string, label: string, value: number, step: number, set: (v: number) => void, note?: string) => {
      into.append(fields.add(path, label, numberField({ label, value, step, note, set: (v) => { set(v); stage() } })))
    }
    const mph = (v: number) => `${(v * MPH).toFixed(v * MPH < 10 ? 1 : 0)} mph`
    const { move, body, combat } = doc

    const going = group('Moving')
    const mb = bodyOf(going)
    num(mb, 'move.walk_ms', 'Walking (m/s)', move.walk_ms, 0.1, (v) => (move.walk_ms = v), mph(move.walk_ms))
    num(mb, 'move.run_ms', 'Running (m/s)', move.run_ms, 0.1, (v) => (move.run_ms = v), mph(move.run_ms))
    num(mb, 'move.jump_ms', 'Jump (m/s)', move.jump_ms, 0.1, (v) => (move.jump_ms = v), move.jump_ms > 0 ? `${jumpHeight(doc).toFixed(2)} m high, ${jumpDistance(doc).toFixed(1)} m far` : 'it cannot jump')
    num(mb, 'move.turn_deg_s', 'Turning (° a second)', move.turn_deg_s, 10, (v) => (move.turn_deg_s = v), move.turn_deg_s > 0 ? `once round in ${(360 / move.turn_deg_s).toFixed(1)} s` : 'it cannot turn')
    host.append(going)

    const more = group('Climbing and flying', { collapsed: !(move.climb_ms > 0 || move.fly_ms > 0) })
    const cb = bodyOf(more)
    num(cb, 'move.climb_ms', 'Climbing (m/s)', move.climb_ms, 0.1, (v) => (move.climb_ms = v), '0 cannot climb')
    num(cb, 'move.fly_ms', 'Flying (m/s)', move.fly_ms, 0.5, (v) => (move.fly_ms = v), move.fly_ms > 0 ? mph(move.fly_ms) : '0 cannot fly')
    host.append(more)

    const bod = group('Body')
    const bb = bodyOf(bod)
    num(bb, 'body.height', 'Height (m)', body.height, 0.05, (v) => (body.height = v))
    num(bb, 'body.mass', 'Weight (kg)', body.mass, 1, (v) => (body.mass = v), 'how far a car throws it')
    num(bb, 'body.health', 'Health', body.health, 10, (v) => (body.health = v), 'an ordinary person has 100. The most is 65535')
    bb.append(fields.add('body.armour', 'Armour', slider({
      label: 'Armour', value: body.armour, min: 0, max: 1, step: 0.01, percent: true, explain: true,
      note: 'the share of every hit it does not feel',
      onInput: (v) => { body.armour = v; live() },
    })))
    bb.append(toggle({ label: 'Falls limp when knocked out', value: body.ragdoll, onChange: (v) => { body.ragdoll = v; stage() } }))
    host.append(bod)

    const fight = group('Fighting', { note: 'with bare hands, claws or teeth. A weapon it carries has numbers of its own' })
    const fb = bodyOf(fight)
    num(fb, 'combat.damage', 'Damage of a hit', combat.damage, 1, (v) => (combat.damage = v), '0 does not fight')
    num(fb, 'combat.attack_s', 'Time between hits (s)', combat.attack_s, 0.05, (v) => (combat.attack_s = v))
    num(fb, 'combat.reach_m', 'Reach (m)', combat.reach_m, 0.1, (v) => (combat.reach_m = v))
    // a fight in the terms somebody balancing one thinks in; against a person is on the card
    const own = hitsToKill(doc, doc)
    fb.append(readout('To knock out another of these', Number.isFinite(own.hits) ? `${own.hits} hit${own.hits === 1 ? '' : 's'}, ${own.seconds.toFixed(1)} s` : 'never', false))
    host.append(fight)

    const arms = group('Weapons it carries', {
      note: unread ? 'the list of weapons could not be read, so type the id of one' : weapons === undefined ? 'reading the weapons…'
        : weapons.length ? undefined : 'there are no weapons yet. Make one on the Weapons tab first',
    })
    const ab = bodyOf(arms)
    for (const [i, id] of combat.weapons.entries()) {
      const line = el('div', 'bld-arm')
      const label = `Weapon ${i + 1}`
      line.append(weapons?.length
        ? select({
            label, value: id,
            options: [...(weapons.some((w) => w.value === id) ? [] : [{ value: id, label: id ? `${id} (not here any more)` : 'Choose one' }]), ...weapons],
            onChange: (v) => { combat.weapons[i] = v; stage() },
          })
        : textField({ label, value: id, onChange: (v) => { combat.weapons[i] = v.trim(); stage() } }))
      line.append(button({ icon: 'trash', variant: 'ghost', title: `Remove ${label.toLowerCase()}`, onClick: () => { combat.weapons.splice(i, 1); stage() } }))
      ab.append(line)
    }
    // PULL FROM WHAT EXISTS, never invent: an empty one is reported, a made-up id silently does nothing
    const foot = el('div', 'panel-actions')
    foot.append(button({ label: 'Carry a weapon', icon: 'plus', onClick: () => { combat.weapons.push(weapons?.[0]?.value ?? ''); stage() } }))
    ab.append(foot)
    fields.add('combat.weapons', 'Weapons it carries', arms)
    host.append(arms)

    // only the slots an actor has a say in: the thud when a car meets it, and its weapon's
    host.append(soundsGroup({
      title: 'Sounds', note: 'everybody shares the usual sounds. Choose others for this one here',
      get: () => doc.sounds, set: (o) => { if (o) doc.sounds = o; else delete doc.sounds; stage() }, assetId: opts.assetId ?? null, slots: ['crash.soft', 'crash.light', 'gun.hit', 'gun.fire', 'explosion'],
    }))

    const report = validateActor(doc, { weapons: weapons?.map((w) => w.value), rigRoles: opts.rigRoles })
    opts.onReport?.(report.errors.length)
    showReport(problems, report, fields, () => {})
  }

  render()
  return render
}

/* ================================================================================================
 * The detail pane extension — the same form, staged through the pane's own draft
 * ============================================================================================= */

/** The Behaviour group, appended to an actor's detail pane. Renders nothing for anything else. */
export function actorDetail(item: AssetItem, host: HTMLElement, ctx: AssetDetailCtx): void {
  if (!isActor(ctx.kind)) return

  const stored = item.actor as ActorDoc | null | undefined
  let doc: ActorDoc = stored ? structuredClone(stored) : defaultActor(ctx.kind)
  const fresh = !stored

  const g = group('Behaviour', {
    note: fresh ? `no behaviour saved yet — these are ${ctx.kind} defaults, and nothing is stored until you save` : describeActor(doc),
  })
  const body = bodyOf(g)
  host.append(g)

  // Which bone roles the rig binds. An actor needs a hand for a weapon to hang off; unlike a
  // vehicle's wheels, the COUNT is not the question — the NAMES are, so only the stored binding can
  // answer and the preview's guess is no use here.
  const roles = Object.keys((item.rig as RigBinding | null | undefined)?.roles ?? {})

  const form = el('div')
  body.append(form)
  const rebuild = actorForm(form, () => doc, {
    rigRoles: roles,
    onChange: (d) => ctx.edit({ actor: structuredClone(d) }),
    onReport: (n) => setGroupError(g, n ? `${n} problem${n === 1 ? '' : 's'}` : null),
  })

  const foot = el('div', 'panel-actions')
  foot.append(select({
    label: 'Start from',
    value: '',
    options: [{ value: '', label: 'a template…' }, ...ACTOR_TEMPLATE_IDS.map((t) => ({ value: t, label: t }))],
    onChange: (v) => { if (v) { doc = defaultActor(v); ctx.edit({ actor: structuredClone(doc) }); rebuild() } },
  }))
  body.append(foot)
}

/* ================================================================================================
 * The cast
 * ============================================================================================= */

/** What the Actors screen needs to know about an actor, and nothing else. */
export const ACTOR_BUILD: BuildSpec<ActorDoc> = {
  kind: 'actors',
  noun: 'actor',
  assetType: 'actor',
  classes: CLASSES_BY_TYPE.actor,
  icon: 'flag',
  emptyTitle: 'No actors yet',
  emptyBlurb: 'An actor is a model from the library plus how it moves, what it is made of and what '
    + 'it can do to you — speeds, health, mass for the ragdoll, reach and the weapons it carries. '
    + 'The library’s people and animals are visuals; this is where one becomes somebody.',
  presets: (kind) => actorPresetsFor(kind).map((p): BuildPreset<ActorDoc> => ({ id: p.id, name: p.name, note: p.note, doc: actorPresetDoc(p.id) ?? p.doc })),
  defaultDoc: (kind) => defaultActor(kind ?? 'pedestrian'),
  describe: describeActor,
  summary: (d) => `${d.body.health} hp · ${d.body.mass} kg · ${d.move.run_ms} m/s run`,
  tags: (d) => {
    const out: { text: string; cls?: string }[] = [{ text: `${dps(d).toFixed(1)} dps` }]
    if (d.move.fly_ms > 0) out.push({ text: 'flies' })
    if (d.move.climb_ms > 0) out.push({ text: 'climbs' })
    if (d.combat.weapons.length) out.push({ text: `${d.combat.weapons.length} armed`, cls: 'ok' })
    if (!d.body.ragdoll) out.push({ text: 'no ragdoll', cls: 'none' })
    return out
  },
  form: (host, getDoc, onChange, asset) => void actorForm(host, getDoc, { onChange: (doc) => onChange(doc), assetId: asset?.id ?? null }),
  errors: (d) => validateActor(d).errors,
}

/** The extension object to hand `AssetCatalog`. */
export function actorExtension(): { tabs: Tab[]; detail: (item: AssetItem, host: HTMLElement, ctx: AssetDetailCtx) => void } {
  return {
    tabs: [buildTab({ id: 'actors', label: 'Actors', icon: 'flag' }, ACTOR_BUILD)],
    detail: actorDetail,
  }
}
