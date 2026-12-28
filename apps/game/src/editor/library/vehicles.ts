// The Vehicles screen: find a car, see it, give it dynamics.
//
// Rich, 2026-09-29, on the first version of this: *"How do I attach dynamics to the cars? How do I
// set their engine simulator config? ... how do I filter by class, how do I search, and why aren't
// we using preview images if we have them? And why just a big old list"*
//
// Every one of those was fair, and the first version was worse than it looked. It listed 120 cars,
// none of which had a dynamics document, and rendered the CLASS TEMPLATE for each — so all 120 read
// "1420 kg · 275 hp · RWD · 6-speed · 215 mph geared" and looked like data. Inventing a number and
// putting it beside a real id is the worst thing a screen like this can do, so:
//
//   **NOTHING NUMERIC IS SHOWN FOR A CAR THAT HAS NO DOCUMENT.** It says "no dynamics yet" and
//   offers to start one. A template is a thing you CHOOSE, with a button — not something the screen
//   asserts on the car's behalf.
//
// The other half was that the tab could not DO anything: the editor lived on the Catalog tab's
// detail pane, so "how do I attach dynamics" was answered by "go to a different tab and click the
// item". The form is now shared — `dynamicsForm` — so there is one form and two doors to it.
//
// LAYOUT. Cards in a grid with the asset's own rendered view, a search box, a class filter and a
// dynamics filter. The grid is laid out with inline styles rather than a class because `ui.css` is
// the editor lane's file and a grid is four properties; if this screen earns a place in that
// stylesheet it belongs there, but helping myself to somebody else's stylesheet for a first cut
// does not.
import { DRIVE_PROFILE_NUMBER_KEYS, PROFILES } from '@apex/engine/physics/profiles'
import { assetsvc, type AssetItem, type Build, type RigBinding } from '../../assets/assetsvc'
import {
  defaultVehicle, describeVehicle, estimateVmax, finalDriveFor, FINAL_DRIVE_MAX,
  FINAL_DRIVE_MIN, frontShare, gearedTopSpeed, lampCounts, overrideRange, peakTorque,
  rebalanceGears, toDriveProfile, TYRE_REFERENCE_MM, validateVehicle, VEHICLE_CLASSES,
  VEHICLE_MOUNTS, VEHICLE_TEMPLATE_IDS, wheelBoneCount,
  type VehicleDoc, type VehicleMesh, type VehicleMount,
} from '../../game/vehicle/vehicles'
import { presetDoc, presetsFor } from '../../game/vehicle/vehiclepresets'
import type { AssetDetailCtx } from './assets'
import { bench, engineChoices, engineSetups, type ListenState } from './enginelisten'
import { soundsGroup } from './soundpicker'
import { Fields, glanceCard, numberField, redrawer, showReport } from './formkit'
import { HP, MPH, vehicleGlance } from './formglance'
import { HANDLING_UNSET, HANDLING_WORDS } from './handlingwords'
import { bodyOf, callout, group, readout, select, slider, textField, toggle } from '../../ui/controls'
import { button, el, type Tab } from '../../ui/shell'
import { icon } from '../../ui/icons'
import { CLASSES_BY_TYPE } from '../../assets/classes'
import { buildTab, type BuildPreset, type BuildSpec } from './buildscreen'

export type VehicleCtx = AssetDetailCtx

/** Is this the kind of thing that has a vehicle document at all? */
export function isVehicle(kind: string): boolean {
  return VEHICLE_CLASSES.includes(kind)
}

/* ================================================================================================
 * The form. ONE of it, used by the tab and by the detail pane.
 * ============================================================================================= */

export interface FormOpts {
  /** how many bones the rig binds to the wheel role, or undefined for "cannot tell" */
  rigWheels?: number
  /**
   * Which mesh files the chosen model has. Null means no model yet, so both choices stay open.
   * Omitted means the caller does not know, and both stay open too.
   */
  meshes?: { finished: boolean; raw: boolean } | null
  /** the catalog asset the build is on — where its own sound clips are uploaded. Null: no model yet */
  assetId?: string | null
  /** called on every edit. `live` is true for a drag, where the form must NOT be rebuilt */
  onChange: (doc: VehicleDoc, live: boolean) => void
}

/**
 * The whole vehicle form, rendered into `host`. Returns a `rebuild`.
 *
 * In the order somebody makes a car in: how it looks, how it drives, its engine, how it sounds, what is
 * bolted to it, and last the engine's own numbers. What they add up to stands over all of it.
 *
 * A caller that replaces the document wholesale (starting from a template, discarding an edit) calls
 * `rebuild`; everything else the form does to itself.
 */
export function dynamicsForm(host: HTMLElement, getDoc: () => VehicleDoc, opts: FormOpts): () => void {
  /*
   * The armoury, for the mount picker. BUILT weapons, not catalog rows: a mount names something
   * with damage and a rate of fire, and a bare catalog id has neither. Fetched once; a failure is a
   * normal state (asset generation is off by default) and must not take the form down with it.
   */
  let weapons: { value: string; label: string }[] | undefined
  let weaponsUnread = false
  void assetsvc.builds<Build<unknown>>('weapons')
    .then((ws) => { weapons = ws.map((w) => ({ value: w.id, label: w.name || w.id })); redraw() })
    .catch(() => { weaponsUnread = true; redraw() }) // no service: the mount is a text field, and the note says so

  /*
   * WHICH SECTION IS OPEN, remembered across rebuilds. Rich, 2026-09-29: *"It would be great if instead
   * of expando areas we had tabs"*. These are `.tab-strip`/`.tab` from `ui.css`, but NOT the `Tabs`
   * class: that one owns its height and its own scroller, which inside a screen that already scrolls
   * produces two scrollbars for one form.
   */
  const SECTIONS = [
    { id: 'looks', label: 'Looks', icon: 'swatch' as const },
    { id: 'drives', label: 'Handling', icon: 'cube' as const },
    { id: 'engine', label: 'Engine', icon: 'bolt' as const },
    { id: 'sounds', label: 'Sounds', icon: 'speaker-wave' as const },
    { id: 'weapons', label: 'Weapons', icon: 'flag' as const },
    { id: 'fine', label: 'Fine tuning', icon: 'adjustments-horizontal' as const },
  ]
  let section = 'looks'
  let find = ''
  const redraw = redrawer(host, render)
  let latest = new Fields()
  const open = (id: string) => { section = id; render(); return latest }

  function render() {
    const doc = getDoc()
    host.replaceChildren()
    const fields = (latest = new Fields())

    const glance = glanceCard()
    glance.set(vehicleGlance(doc))
    const problems = el('div')
    host.append(glance.el, problems)

    const strip = el('div', 'tab-strip')
    strip.setAttribute('role', 'tablist')
    for (const sec of SECTIONS) {
      const b = el('button', `tab${section === sec.id ? ' on' : ''}`)
      b.type = 'button'
      b.setAttribute('role', 'tab')
      b.setAttribute('aria-selected', String(section === sec.id))
      b.append(icon(sec.icon, 16), el('span', '', sec.label))
      b.onclick = () => open(sec.id)
      strip.append(b)
    }
    host.append(strip)
    const pane = el('div', 'bld-formpane')
    host.append(pane)
    /** every group goes into the open section's pane, and nowhere else */
    const put = (which: string, node: HTMLElement) => { if (section === which) pane.append(node) }

    /** stage and rebuild: for anything that changes what the form SHOWS */
    const stage = () => { opts.onChange(doc, false); redraw() }
    /** stage WITHOUT rebuilding: a slider's control has to survive its own drag */
    const live = () => { opts.onChange(doc, true); glance.set(vehicleGlance(doc)) }

    const num = (sec: string, into: HTMLElement, path: string, label: string, value: number, step: number, set: (v: number) => void, note?: string) => {
      into.append(fields.add(path, label, numberField({ label, value, step, note, set: (v) => { set(v); stage() } }), sec))
    }
    const { spec, engine } = doc
    /**
     * A number set by hand in Fine tuning wins over the fields it usually comes from. Those fields then do
     * nothing, and a power that changes nothing is a form that looks broken: so it is said there, with the
     * way back.
     */
    const byHand = (into: HTMLElement, what: string, keys: string[]) => {
      const set = keys.filter((k) => doc.profile.overrides?.[k] !== undefined)
      if (!set.length) return
      const names = set.map((k) => HANDLING_WORDS.flatMap((g) => g.words).find((w) => w.key === k)!.label.replace(/ \(.*\)$/, '').toLowerCase())
      into.append(callout(`${what} ${set.length === 1 ? 'is' : 'are'} set by hand in Fine tuning (${names.join(', ')}), so the numbers here do not change ${set.length === 1 ? 'it' : 'them'}.`, 'info',
        button({ label: 'Work it out from here', onClick: () => { for (const k of set) delete doc.profile.overrides![k]; stage() } })))
    }

    /* ================================ looks ================================ */
    const model = group('Model and size')
    const mb = bodyOf(model)
    const available: VehicleMesh[] = opts.meshes
      ? ([opts.meshes.finished ? 'finished' : null, opts.meshes.raw ? 'raw' : null].filter(Boolean) as VehicleMesh[])
      : ['finished', 'raw']
    if (opts.meshes && available.length === 0) mb.append(el('div', 'field-note', 'This model has no 3D shape yet. Make one on the Catalog tab.'))
    if (available.length > 1) {
      mb.append(select({
        label: 'Version of the model',
        value: doc.mesh ?? 'finished',
        options: [{ value: 'finished' as const, label: 'Finished: lighter to draw' }, { value: 'raw' as const, label: 'Raw: every detail, heavier to draw' }],
        onChange: (v) => { doc.mesh = v; stage() },
      }))
    } else if (available.length === 1) {
      mb.append(readout('Version of the model', available[0] === 'raw' ? 'Raw, the only one there is' : 'Finished, the only one there is', false))
    }
    mb.append(select({
      label: 'Which end is the front',
      value: spec.nose ?? 'auto',
      options: [{ value: 'auto' as const, label: 'Work it out' }, { value: 'keep' as const, label: 'As the model stands' }, { value: 'flip' as const, label: 'Turned round' }],
      note: 'change this if it drives backwards',
      onChange: (v) => { spec.nose = v; stage() },
    }))
    num('looks', mb, 'spec.length', 'Length (m)', spec.length ?? +(spec.wheelbase * 1.6).toFixed(2), 0.05, (v) => (spec.length = v), 'the model is scaled to this')
    num('looks', mb, 'spec.width', 'Width (m)', spec.width ?? +(spec.track * 1.2).toFixed(2), 0.05, (v) => (spec.width = v))
    num('looks', mb, 'spec.height', 'Height (m)', spec.height ?? 1.4, 0.05, (v) => (spec.height = v))
    num('looks', mb, 'spec.rideHeight', 'Room under the body (m)', spec.rideHeight ?? 0.16, 0.01, (v) => (spec.rideHeight = v), 'less sits it lower on the road')
    put('looks', model)

    /*
     * THE MATERIAL, NOT A GAIN ON IT. Rich, 2026-10-05: *"car shine just seems to change the reflection
     * gain but not the material blend"*. Roughness and metalness are the surface itself; reflection and
     * clearcoat multiply the tuning panel's REFLECT and CAR_SHINE, which still move every car.
     */
    const paint = group('Paint')
    const pb = bodyOf(paint)
    const fin = doc.finish ?? {}
    const isChrome = fin.chrome === true
    const tidy = () => { if (doc.finish && !Object.keys(doc.finish).length) delete doc.finish }
    const finishSlider = (label: string, key: 'roughness' | 'metalness' | 'reflect' | 'shine', def: number, max: number, note: string) => {
      pb.append(fields.add(`finish.${key}`, label, slider({ explain: true,
        label, value: fin[key] ?? def, min: 0, max, step: 0.01, neutral: def, resettable: true, note,
        onInput: (v) => {
          doc.finish ??= {}
          if (Math.abs(v - def) < 1e-9) delete doc.finish[key]
          else doc.finish[key] = v
          tidy()
          live()
        },
      }), 'looks'))
    }
    /*
     * THE ONE-CLICK MIRROR. Rich, 2026-10-05: *"the chrome mirror look should be both a vehicle option
     * and a tuning panel option"*. It overrides the two sliders below it, so they are hidden while it is on.
     */
    pb.append(toggle({
      label: 'Chrome all over', value: isChrome,
      note: 'the whole body is a mirror',
      onChange: (v) => {
        doc.finish ??= {}
        if (v) doc.finish.chrome = true
        else delete doc.finish.chrome
        tidy()
        stage()
      },
    }))
    if (!isChrome) {
      finishSlider('Matte', 'roughness', 0.28, 1, '0 is a mirror, 1 is a matte wrap')
      finishSlider('Metallic', 'metalness', 0.5, 1, '0 is plain paint, 1 is bare metal')
    }
    finishSlider('Reflections', 'reflect', 1, 4, 'how strongly it mirrors the street. 1 is like every other car')
    finishSlider('Clear coat', 'shine', 1, 3, 'the wet-looking gloss over the paint. 1 is like every other car')
    put('looks', paint)

    const lamps = lampCounts(spec)
    const lights = group('Lights', { collapsed: true })
    const lb = bodyOf(lights)
    num('looks', lb, 'spec.headlights', 'Headlights', spec.headlights ?? lamps.headlights, 1, (v) => { spec.headlights = Math.max(0, Math.round(v)) }, 'spread across the front. 0 is none')
    num('looks', lb, 'spec.taillights', 'Tail lights', spec.taillights ?? lamps.taillights, 1, (v) => { spec.taillights = Math.max(0, Math.round(v)) }, 'spread across the back. 0 is none')
    put('looks', lights)

    /* ================================ handling ================================ */
    const feel = group('How it feels')
    const hb = bodyOf(feel)
    const ids = Object.keys(PROFILES)
    hb.append(fields.add('profile.base', 'Style', select({
      label: 'Style', value: doc.profile.base,
      options: ids.map((id) => ({ value: id, label: PROFILES[id].name })),
      note: PROFILES[doc.profile.base]?.note,
      onChange: (v) => { doc.profile.base = v; stage() },
    }), 'drives'))
    hb.append(fields.add('profile.blendWith', 'Mixed with', select({
      label: 'Mixed with', value: doc.profile.blendWith ?? '',
      options: [{ value: '', label: 'Nothing' }, ...ids.filter((id) => id !== doc.profile.base).map((id) => ({ value: id, label: PROFILES[id].name }))],
      note: 'for a car between two styles',
      onChange: (v) => { if (v) { doc.profile.blendWith = v; doc.profile.blend ??= 0.5 } else { delete doc.profile.blendWith; delete doc.profile.blend }; stage() },
    }), 'drives'))
    if (doc.profile.blendWith) {
      hb.append(slider({ explain: true,
        label: `How much of ${PROFILES[doc.profile.blendWith]?.name ?? doc.profile.blendWith}`, percent: true,
        value: doc.profile.blend ?? 0.5, min: 0, max: 1, step: 0.01,
        onInput: (v) => { doc.profile.blend = v; live() },
      }))
    }
    hb.append(fields.add('spec.drive', 'Driven wheels', select({
      label: 'Driven wheels',
      value: spec.drive,
      options: [{ value: 'rwd' as const, label: 'Rear' }, { value: 'fwd' as const, label: 'Front' }, { value: 'awd' as const, label: 'All four' }],
      onChange: (v) => { spec.drive = v; stage() },
    }), 'drives'))
    num('drives', hb, 'wheels.steer_max_deg', 'Front wheels turn (°)', doc.wheels.steer_max_deg, 1, (v) => (doc.wheels.steer_max_deg = v), 'more turns it round in less road')
    put('drives', feel)

    /* the two things that decide what a car does in a bend, with what they DO beside them */
    const weight = group('Weight and tyres')
    const wt = bodyOf(weight)
    byHand(wt, 'Its pull', ['powerPerKg'])
    num('drives', wt, 'spec.mass', 'Weight (kg)', spec.mass, 10, (v) => (spec.mass = v), 'without anybody in it')
    wt.append(fields.add('spec.weightFront', 'Weight on the front wheels', slider({ explain: true,
      label: 'Weight on the front wheels', value: frontShare(spec), min: 0.2, max: 0.8, step: 0.005, percent: true,
      neutral: 0.5, resettable: true,
      note: 'engine in front about 55%, in the middle 42%, behind the back wheels 38%',
      onInput: (v) => { spec.weightFront = +v.toFixed(3); live() },
    }), 'drives'))
    num('drives', wt, 'spec.tyreFront_mm', 'Front tyre width (mm)', spec.tyreFront_mm ?? TYRE_REFERENCE_MM, 5, (v) => (spec.tyreFront_mm = v))
    num('drives', wt, 'spec.tyreRear_mm', 'Rear tyre width (mm)', spec.tyreRear_mm ?? TYRE_REFERENCE_MM, 5, (v) => (spec.tyreRear_mm = v), 'wider holds more')
    put('drives', weight)

    const brakes = group('Brakes')
    const bb = bodyOf(brakes)
    byHand(bb, 'Its braking', ['brakePerKg'])
    num('drives', bb, 'engine.brake_torque_nm', 'Brake strength (N·m)', engine.brake_torque_nm, 50, (v) => (engine.brake_torque_nm = v))
    bb.append(fields.add('engine.brake_bias', 'Braking done by the front', slider({ explain: true,
      label: 'Braking done by the front', value: engine.brake_bias, min: 0, max: 1, step: 0.01, percent: true,
      onInput: (v) => { engine.brake_bias = v; live() },
    }), 'drives'))
    put('drives', brakes)

    const exact = group('Wheels and balance point', { collapsed: true, note: 'from a spec sheet, when you have one' })
    const cb = bodyOf(exact)
    num('drives', cb, 'spec.wheelbase', 'Front to rear wheels (m)', spec.wheelbase, 0.05, (v) => (spec.wheelbase = v), 'the wheelbase')
    num('drives', cb, 'spec.track', 'Left to right wheels (m)', spec.track, 0.05, (v) => (spec.track = v), 'the track')
    num('drives', cb, 'spec.wheelRadius', 'Wheel radius (m)', spec.wheelRadius, 0.01, (v) => (spec.wheelRadius = v))
    num('drives', cb, 'spec.cgHeight', 'Balance point above the road (m)', spec.cgHeight, 0.01, (v) => (spec.cgHeight = v), 'the centre of gravity. Higher rolls over sooner')
    if (spec.track > 0 && spec.cgHeight > 0) {
      const ssf = spec.track / 2 / spec.cgHeight
      cb.append(readout('Rolling over', `${ssf < 1 ? 'tips before it slides' : ssf < 1.25 ? 'can tip in a hard turn' : 'slides before it tips'} (${ssf.toFixed(2)})`, false))
    }
    if (opts.rigWheels !== undefined) {
      cb.append(toggle({
        label: 'Turn the model’s own wheels', value: doc.wheels.from_rig,
        note: 'needs a model whose four wheels are marked in its rig',
        onChange: (v) => { doc.wheels.from_rig = v; stage() },
      }))
    }
    put('drives', exact)

    /* ================================ engine ================================ */
    const eng = group('Power')
    const eb = bodyOf(eng)
    byHand(eb, 'Its pull', ['powerPerKg'])
    num('engine', eb, 'engine.power_kw', 'Power (hp)', Math.round(engine.power_kw * HP), 5, (v) => (engine.power_kw = +(v / HP).toFixed(1)), `${Math.round(engine.power_kw)} kW`)
    const pt = peakTorque(engine)
    num('engine', eb, 'engine.torque_nm', 'Torque (N·m)', engine.torque_nm ?? Math.round(pt.nm), 5, (v) => (engine.torque_nm = v),
      pt.estimated ? 'worked out from the power, until you type one' : 'pull at low revs')
    num('engine', eb, 'engine.redline_rpm', 'Highest revs (rpm)', engine.redline_rpm, 100, (v) => (engine.redline_rpm = v))
    num('engine', eb, 'engine.idle_rpm', 'Idle revs (rpm)', engine.idle_rpm, 50, (v) => (engine.idle_rpm = v))
    put('engine', eng)

    /*
     * THE FIELD PEOPLE ACTUALLY THINK IN, and it writes back. Rich, 2026-09-29: *"we should make the top
     * speed calculated by the gearing like it is now, but if you edit it will change the final drive
     * ratio to match, and bound it as an error condition if it is out of bounds"*.
     */
    const speed = group('Top speed')
    const sb = bodyOf(speed)
    byHand(sb, 'Its top speed', ['topSpeed'])
    const geared = gearedTopSpeed(engine, spec.wheelRadius)
    const vmax = estimateVmax(doc)
    sb.append(numberField({
      label: 'Geared for (mph)', value: Math.round(geared * MPH), step: 1,
      note: 'the speed at the highest revs in top gear. Changing it changes the final drive',
      set: (v) => { if (v > 0) { engine.final_drive = +finalDriveFor(engine, spec.wheelRadius, v / MPH).toFixed(3); stage() } },
    }))
    num('engine', sb, 'engine.final_drive', 'Final drive', engine.final_drive, 0.01, (v) => (engine.final_drive = v), `the ratio at the axle, ${FINAL_DRIVE_MIN} to ${FINAL_DRIVE_MAX}. Higher pulls harder and tops out sooner`)
    sb.append(readout('What it really reaches', vmax > 0 ? `${Math.round(vmax * MPH)} mph${geared > vmax + 0.5 ? ', where power, tyres and air balance out' : ', and there it runs out of revs'}` : 'no limit: this style has no air drag', false))
    /*
     * GEAR FOR THE SPEED IT REALLY REACHES. ONE pass: the final drive also feeds the derived `topSpeed`
     * the estimate reads, so a second pass chases its own tail.
     */
    const match = el('div', 'panel-actions')
    match.append(button({
      label: vmax > 0 ? `Gear it for ${Math.round(vmax * MPH)} mph` : 'Gear it for its real top speed',
      title: 'sets the final drive so it reaches the highest revs at the speed it can really do',
      disabled: !(vmax > 0),
      onClick: () => { engine.final_drive = +finalDriveFor(engine, spec.wheelRadius, vmax).toFixed(3); stage() },
    }))
    sb.append(match)
    put('engine', speed)

    /* one field per gear: a comma-separated string is one typo away from losing a gearbox */
    const gears = group(`Gearbox (${engine.gears.length} gears)`, { collapsed: true, note: 'the first and last gear are yours. Adding or removing one spaces the others evenly between them' })
    const gb = bodyOf(gears)
    const topOf = (ratio: number) => (engine.redline_rpm / 60) / (ratio * engine.final_drive) * 2 * Math.PI * spec.wheelRadius * MPH
    engine.gears.forEach((ratio, i) => {
      const row = el('div', 'bld-gear')
      const label = `Gear ${i + 1}${i === engine.gears.length - 1 ? ', the top one' : ''}`
      row.append(fields.add(`engine.gears[${i}]`, label, numberField({
        label, value: ratio, step: 0.01, note: `up to ${topOf(ratio).toFixed(0)} mph`,
        set: (n) => { if (n > 0) { engine.gears[i] = n; stage() } },
      }), 'engine'))
      row.append(button({
        icon: 'trash', variant: 'ghost', title: `Remove gear ${i + 1}`,
        disabled: engine.gears.length <= 1,
        onClick: () => { engine.gears = rebalanceGears(engine.gears, engine.gears.length - 1); stage() },
      }))
      gb.append(row)
    })
    const gfoot = el('div', 'panel-actions')
    // REBALANCED, NOT APPENDED (Rich): both ends stay, the middle is re-spaced, the top speed does not move
    gfoot.append(button({ label: 'Add a gear', icon: 'plus', onClick: () => { engine.gears = rebalanceGears(engine.gears, engine.gears.length + 1); stage() } }))
    gb.append(gfoot)
    put('engine', gears)

    /* ================================ sounds ================================ */
    const audio = group('Engine sound')
    const ab = bodyOf(audio)
    const choices = engineChoices()
    ab.append(fields.add('audio.setup', 'Engine', select({
      label: 'Engine', value: doc.audio.recipe ? 'recipe' : doc.audio.setup,
      options: doc.audio.recipe ? [{ value: 'recipe', label: `Its own: ${doc.audio.recipe.name ?? 'by its data sheet'}` }, ...choices] : choices.some((c) => c.value === doc.audio.setup) ? choices : [{ value: doc.audio.setup, label: `${doc.audio.setup} (not here any more)` }, ...choices],
      note: `${choices.length} engines to choose from`,
      onChange: (v) => { if (v === 'recipe') return; delete doc.audio.recipe; doc.audio.setup = v; stage() },
    }), 'sounds'))
    const status = el('div', 'field-note', '')
    const say = (st: ListenState) => {
      status.textContent = st.at === 'running' ? 'Running. Move the revs to hear it pull.'
        : st.at === 'starting' ? 'Starting the engine…'
        : st.at === 'failed' ? `The engine did not start: ${st.why}` : ''
      status.classList.toggle('field-error', st.at === 'failed')
    }
    const row = el('div', 'panel-actions')
    row.append(button({
      label: 'Listen', icon: 'play',
      // THE CAR'S REV RANGE, not the script's: the bench must not describe an engine this car does not have
      onClick: () => void bench.listen({
        setup: doc.audio.recipe ?? doc.audio.setup, gain: doc.audio.gain, lowpass: doc.audio.lowpass_hz,
        revs: { idle: engine.idle_rpm, redline: engine.redline_rpm },
        throttle: 0.35, seconds: 20, onState: say,
      }),
    }))
    row.append(button({ label: 'Stop', variant: 'ghost', onClick: () => { void bench.stop().then(() => say({ at: 'stopped' })) } }))
    ab.append(row, status)
    const running = bench.revRangeNow
    ab.append(slider({ explain: true,
      label: 'Revs, for listening', value: 0.35, min: 0, max: 1, step: 0.01, percent: true,
      note: running && running.redline < engine.redline_rpm - 1
        ? `this engine sound goes no higher than ${running.redline.toFixed(0)} rpm`
        : `from ${engine.idle_rpm} to ${engine.redline_rpm} rpm. It changes nothing on the car`,
      onInput: (v) => { bench.setRevs({ idle: engine.idle_rpm, redline: engine.redline_rpm }); bench.rev(v) },
    }))
    ab.append(slider({ label: 'Loudness', value: doc.audio.gain, min: 0, max: 1, step: 0.01, percent: true, onInput: (v) => { doc.audio.gain = v; bench.setGain(v); live() } }))
    ab.append(slider({ explain: true, label: 'Muffled above (Hz)', value: doc.audio.lowpass_hz, min: 200, max: 20000, step: 100, note: 'lower is duller, like a closed bonnet', onInput: (v) => { doc.audio.lowpass_hz = v; bench.setLowpass(v); live() } }))
    ab.append(slider({ label: 'Heard inside the car', value: doc.audio.cabin_mix, min: 0, max: 1, step: 0.01, percent: true, onInput: (v) => { doc.audio.cabin_mix = v; live() } }))
    put('sounds', audio)
    if (section === 'sounds') {
      const own = Object.keys(doc.sounds ?? {}).length
      put('sounds', soundsGroup({
        title: `Crashes, tyres and guns${own ? ` (${own} of its own)` : ''}`,
        note: 'every car shares the usual sounds. Choose others for this one here',
        get: () => doc.sounds, set: (o) => { if (o) doc.sounds = o; else delete doc.sounds; stage() }, assetId: opts.assetId ?? null,
      }))
    }

    /* ================================ weapons ================================ */
    const arms = group('Weapons on it', {
      note: weaponsUnread ? 'the list of weapons could not be read, so type the id of one' : weapons === undefined ? 'reading the weapons…'
        : weapons.length ? undefined : 'there are no weapons yet. Make one on the Weapons tab first',
    })
    const wb = bodyOf(arms)
    for (const [i, m] of (doc.mounts ?? []).entries()) {
      const line = el('div', 'bld-arm')
      const label = `Weapon ${i + 1}`
      line.append(fields.add(`mounts[${i}]`, label, weapons?.length
        ? select({
            label, value: m.weapon,
            options: [...(weapons.some((w) => w.value === m.weapon) ? [] : [{ value: m.weapon, label: m.weapon ? `${m.weapon} (not here any more)` : 'Choose one' }]), ...weapons],
            onChange: (v) => { doc.mounts![i].weapon = v; stage() },
          })
        : textField({ label, value: m.weapon, onChange: (v) => { doc.mounts![i].weapon = v.trim(); stage() } }), 'weapons'))
      line.append(select({
        label: 'On the', value: m.at,
        options: VEHICLE_MOUNTS.map((v) => ({ value: v, label: MOUNT_WORDS[v] })),
        onChange: (v) => { doc.mounts![i].at = v as VehicleMount; stage() },
      }))
      line.append(button({ icon: 'trash', variant: 'ghost', title: `Remove ${label.toLowerCase()}`, onClick: () => { doc.mounts!.splice(i, 1); if (!doc.mounts!.length) delete doc.mounts; stage() } }))
      wb.append(line)
    }
    const wfoot = el('div', 'panel-actions')
    wfoot.append(button({ label: 'Mount a weapon', icon: 'plus', onClick: () => { (doc.mounts ??= []).push({ weapon: weapons?.[0]?.value ?? '', at: 'roof' }); stage() } }))
    wb.append(wfoot)
    put('weapons', arms)

    if (doc.mounts?.length || doc.turret) {
      const aim = group('How far they follow your aim', { collapsed: !doc.turret, note: 'degrees each way. 0 is fixed. Left empty, it is what the Tuning panel says' })
      const tb = bodyOf(aim)
      for (const [key, label] of [['gun_yaw_deg', 'Guns, side to side (°)'], ['gun_pitch_deg', 'Guns, up and down (°)'], ['missile_yaw_deg', 'Missiles, side to side (°)'], ['missile_pitch_deg', 'Missiles, up and down (°)']] as const) {
        tb.append(fields.add(`turret.${key}`, label, textField({
          label, value: String(doc.turret?.[key] ?? ''), type: 'number', step: 5, placeholder: 'usual',
          onChange: (v) => {
            if (v.trim() === '') { delete doc.turret?.[key]; if (doc.turret && !Object.keys(doc.turret).length) delete doc.turret } else if (Number.isFinite(Number(v))) (doc.turret ??= {})[key] = Number(v)
            stage()
          },
        }), 'weapons'))
      }
      put('weapons', aim)
    }

    /* ================================ fine tuning ================================ */
    /*
     * GENERATED from the engine's own list, so a number added there appears here by itself. The neutral
     * is what this car does WITHOUT the change (its engine, brakes and tyres already counted), not the
     * bare profile's: resetting the pull to the profile's own would throw the engine away.
     */
    const plain = toDriveProfile({ ...doc, profile: { ...doc.profile, overrides: {} } }) as unknown as Record<string, number | undefined>
    const changed = Object.keys(doc.profile.overrides ?? {})
    if (section === 'fine') {
      const head = el('div', 'bld-find')
      head.append(textField({ label: 'Find', value: find, placeholder: 'grip, steering, springs…', onInput: (v) => { find = v; list() }, onChange: (v) => { find = v; list() } }))
      pane.append(el('p', 'group-note', changed.length
        ? `${changed.length} changed by hand. A dot marks each one; double-click its name to put it back.`
        : 'Everything here comes from the style, the engine and the tyres. Change one only when the other tabs cannot say what you want.'), head)
    }
    const spot = el('div')
    put('fine', spot)
    const known = new Set(HANDLING_WORDS.flatMap((g) => g.words.map((w) => w.key)))
    const unnamed = [...DRIVE_PROFILE_NUMBER_KEYS].filter((k) => !known.has(k)).map((key) => ({ key, label: key, more: '' }))
    const controls = [...HANDLING_WORDS, ...(unnamed.length ? [{ title: 'Not named yet', words: unnamed }] : [])].map((g) => ({
      title: g.title,
      words: g.words.map((w) => {
        const def = plain[w.key] ?? HANDLING_UNSET[w.key] ?? 0
        const range = overrideRange(def)
        const set = doc.profile.overrides?.[w.key]
        const node = fields.add(`profile.overrides.${w.key}`, w.label, slider({ explain: true,
          label: w.label, value: set ?? def,
          min: Math.min(range.min, (set ?? 0) * 1.5), max: Math.max(range.max, (set ?? 0) * 1.5), step: range.step,
          neutral: def, resettable: true,
          note: `${w.more}${w.more ? '. ' : ''}Without a change: ${round(def)}`,
          onInput: (v) => {
            doc.profile.overrides ??= {}
            if (Math.abs(v - def) < 1e-9) delete doc.profile.overrides[w.key]
            else doc.profile.overrides[w.key] = v
            live()
          },
        }), 'fine')
        return { ...w, node, set: set !== undefined }
      }),
    }))
    const list = () => {
      const q = find.toLowerCase().trim()
      spot.replaceChildren()
      for (const g of controls) {
        const shown = g.words.filter((w) => !q || `${g.title} ${w.label} ${w.more} ${w.key}`.toLowerCase().includes(q))
        if (!shown.length) continue
        const n = g.words.filter((w) => w.set).length
        const box = group(`${g.title}${n ? ` (${n} changed)` : ''}`, { collapsed: !q && !n })
        bodyOf(box).append(...shown.map((w) => w.node))
        spot.append(box)
      }
      if (!spot.childElementCount) spot.append(el('div', 'field-note', `Nothing here is called “${find.trim()}”.`))
    }
    list()

    showReport(problems, validateVehicle(doc, { rigWheels: opts.rigWheels, audioSetups: engineSetups(), weapons: weapons?.map((w) => w.value) }), fields, open, () => { find = ''; list() })
  }

  render()
  return render
}

const MOUNT_WORDS: Record<VehicleMount, string> = {
  nose: 'nose', bonnet: 'hood', roof: 'roof', boot: 'trunk', tail: 'tail', left: 'left side', right: 'right side', underbody: 'underside',
}

function round(n: number): string {
  return Math.abs(n) >= 100 ? n.toFixed(0) : Math.abs(n) >= 1 ? n.toFixed(2) : n.toFixed(4)
}

/** The buttons that start a document off. Named after what they are: a choice, not a guess. */
function templatePicker(onPick: (t: string) => void): HTMLElement {
  const row = el('div', 'panel-actions')
  for (const t of VEHICLE_TEMPLATE_IDS) row.append(button({ label: t, onClick: () => onPick(t) }))
  return row
}

/* ================================================================================================
 * The detail pane extension — the same form, staged through the pane's own draft
 * ============================================================================================= */

export function vehicleDetail(item: AssetItem, host: HTMLElement, ctx: VehicleCtx): void {
  if (!isVehicle(ctx.kind)) return
  const stored = item.vehicle as VehicleDoc | null | undefined
  let doc: VehicleDoc | null = stored ? structuredClone(stored) : null

  const g = group('Dynamics', { note: doc ? describeVehicle(doc) : undefined })
  const body = bodyOf(g)
  host.append(g)

  const { count: rigWheels } = wheelBoneCount(
    (item.rig as RigBinding | null | undefined)?.roles?.wheel,
    ctx.mesh3d?.rig()?.roles?.wheel,
  )

  const draw = () => {
    body.replaceChildren()
    if (!doc) {
      /*
       * NOTHING IS INVENTED FOR A CAR THAT HAS NONE. The first version rendered the class template
       * here, so an asset with no dynamics showed a full set of numbers that were not its own.
       */
      body.append(el('div', 'field-note', `No dynamics saved. This ${ctx.kind} drives the engine's default chassis — pick a starting point to give it its own.`))
      body.append(templatePicker((t) => { doc = defaultVehicle(t); ctx.edit({ vehicle: structuredClone(doc) }); draw() }))
      return
    }
    const form = el('div')
    body.append(form)
    dynamicsForm(form, () => doc!, {
      rigWheels,
      meshes: { finished: !!item.finished, raw: !!item.mesh },
      onChange: (d) => ctx.edit({ vehicle: structuredClone(d) }),
    })
    const foot = el('div', 'panel-actions')
    foot.append(button({
      label: 'Start again from a template', variant: 'ghost',
      onClick: () => { doc = null; draw() },
    }))
    body.append(foot)
  }
  draw()
}


/* ================================================================================================
 * THE FLEET
 *
 * All the workflow is `buildTab` — see the essay at the top of `ui/buildscreen.ts` for why a
 * vehicle is not a catalog row. What is left here is what makes a vehicle a vehicle.
 * ============================================================================================= */

/** What the Vehicles screen needs to know about a vehicle, and nothing else. */
export const VEHICLE_BUILD: BuildSpec<VehicleDoc> = {
  kind: 'vehicles',
  noun: 'vehicle',
  assetType: 'vehicle',
  classes: CLASSES_BY_TYPE.vehicle,
  icon: 'cube',
  emptyTitle: 'No vehicles yet',
  emptyBlurb: 'A vehicle is a model from the library plus the dynamics that make it drive — mass, '
    + 'drivetrain, gearing, handling and engine sound. The library’s cars are visuals; this is where '
    + 'one becomes something you can drive.',
  presets: (kind) => presetsFor(kind).map((p): BuildPreset<VehicleDoc> => ({ id: p.id, name: p.name, note: p.note, doc: presetDoc(p.id) ?? p.doc })),
  defaultDoc: (kind) => defaultVehicle(kind ?? 'hero-car'),
  describe: describeVehicle,
  summary: (d) => `${d.spec.mass} kg · ${Math.round(d.engine.power_kw * 1.341)} hp · ${d.spec.drive.toUpperCase()}`,
  tags: (d) => [{ text: `${d.engine.gears.length}-speed` }, { text: d.profile.base }],
  form: (host, getDoc, onChange, asset) => void dynamicsForm(host, getDoc, {
    meshes: asset ? { finished: !!asset.finished, raw: !!asset.mesh } : null,
    assetId: asset?.id ?? null,
    onChange: (doc) => onChange(doc),
  }),
  errors: (d) => validateVehicle(d, { audioSetups: engineSetups() }).errors,
}

/** What the asset library mounts: the fleet tab, and the dynamics section on a vehicle's detail pane. */
export function vehicleExtension(): { tabs: Tab[]; detail: (item: AssetItem, host: HTMLElement, ctx: VehicleCtx) => void } {
  return {
    tabs: [buildTab({ id: 'vehicles', label: 'Vehicles', icon: 'cube' }, VEHICLE_BUILD)],
    detail: vehicleDetail,
  }
}
