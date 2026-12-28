// Reading a vehicle definition: is it right, and what does it come to once everything it leaves out is filled in.
//
// PLAIN JAVASCRIPT, NOTHING IMPORTED BUT THE TABLE, so that the page, the services and an agent's tool say
// the same about the same file. What a field is, its unit, its range and its default are in schema.json and
// nowhere else: this walks that table, the editor draws its form from it and the guide its list.
//
// `resolveVehicle` turns a short definition into a whole one: its chain of `extends` laid over one another,
// then the movement model's defaults, then what is worked out from the size. The result is plain data again
// and is what anything that steps or draws a vehicle reads, in whatever language that is written.
import SCHEMA from './schema.json' with { type: 'json' }

export { SCHEMA }
export const FORMAT = 1
/** how long a chain of `extends` may be */
const DEEP = 8
/** bytes of a definition, not counting a model inside it */
export const MOST_TEXT = 256 * 1024
/** vehicles in one file */
export const MOST_VEHICLES = 200
export const FILE_KIND = 'piedmont-vehicles'
const ID = /^[a-z][a-z0-9-]{0,47}$/

const plain = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)
const has = (o, k) => Object.hasOwn(o, k)
const show = (v) => { const s = JSON.stringify(v) ?? String(v); return s.length > 40 ? `${s.slice(0, 37)}...` : s }
const list = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} or ${a[a.length - 1]}`)

/** the nearest of `names` to what somebody typed, or null when nothing is near */
export function nearest(word, names) {
  let best = null, least = Math.max(String(word).length > 2 ? 2 : 1, Math.floor(String(word).length / 3)) + 0.5
  const a = String(word).toLowerCase()
  for (const n of names) {
    const b = n.toLowerCase()
    let row = Array.from({ length: b.length + 1 }, (_, i) => i)
    for (let i = 1; i <= a.length; i++) {
      const next = [i]
      for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      row = next
    }
    const d = row[b.length]
    if (d < least) { least = d; best = n }
  }
  return best
}

const models = (ctx) => ({ ...SCHEMA.models, ...ctx?.movements })
/** a movement model's fields, those it shares with others written out */
export function movementFields(name, ctx) {
  const m = models(ctx)[name]
  if (!m) return null
  return Object.fromEntries(Object.entries(m.fields ?? {}).map(([k, f]) => [k, f.$ ? { ...SCHEMA.shared[f.$], ...f } : f]))
}

/* ---- is it right ------------------------------------------------------------------------------- */

const WORDS = {
  number: (f) => `a number${f.unit ? ` in ${f.unit}` : ''}`, integer: () => 'a whole number', text: () => 'some text in quotes', id: () => 'a name of small letters, digits and dashes',
  flag: () => 'true or false', colour: () => 'a colour like "#c0392b"', colourOrPaint: () => 'a colour like "#c0392b", or "paint"', list: () => 'a list in [ ]', object: () => 'a group in { }', numbers: () => 'a group of numbers in { }',
  vector: (f) => `a list of ${[f.length].flat().join(' or ')} numbers${f.unit ? ` in ${f.unit}` : ''}`,
}
function value(v, f, at, out, ctx) {
  const bad = (more = '') => out.errors.push(`${at} is ${show(v)}, but it should be ${WORDS[f.type]?.(f) ?? f.type}${f.example !== undefined ? `, for example ${show(f.example)}` : ''}.${more}`)
  const number = (n, a = at) => {
    if (typeof n !== 'number' || !Number.isFinite(n)) return bad(typeof n === 'string' && n.trim() && Number.isFinite(Number(n)) ? ` Leave out the quotes: ${Number(n)}.` : '')
    if (f.type === 'integer' && !Number.isInteger(n)) return bad()
    const unit = f.unit ? ` ${f.unit}` : ''
    if (f.min !== undefined && n < f.min) out.errors.push(`${a} is ${n}, which is too small: the least is ${f.min}${unit}.`)
    else if (f.max !== undefined && n > f.max) out.errors.push(`${a} is ${n}, which is too big: the most is ${f.max}${unit}.`)
  }
  switch (f.type) {
    case 'number': case 'integer': return number(v)
    case 'id':
      if (typeof v !== 'string' || !ID.test(v)) bad()
      return
    case 'text':
      if (typeof v !== 'string') return bad()
      if (f.required && !v.trim()) out.errors.push(`${at} is empty.`)
      if (f.max && v.length > f.max) out.errors.push(`${at} is ${v.length} letters long; the most is ${f.max}.`)
      return
    case 'flag': if (typeof v !== 'boolean') bad(); return
    case 'choice':
      if (!f.options.includes(v)) { const n = nearest(v, f.options); out.errors.push(`${at} is ${show(v)}; it can be ${list(f.options)}.${n ? ` Did you mean ${n}?` : ''}`) }
      return
    case 'colour': if (typeof v !== 'string' || !/^#[0-9a-f]{6}$/i.test(v)) bad(); return
    case 'colourOrPaint': if (v !== 'paint' && (typeof v !== 'string' || !/^#[0-9a-f]{6}$/i.test(v))) bad(); return
    case 'vector':
      if (!Array.isArray(v) || ![f.length].flat().includes(v.length)) return bad()
      if (v.some((n) => typeof n !== 'number' || !Number.isFinite(n))) return bad()
      if (v.some((n) => Math.abs(n) > 1000)) out.errors.push(`${at} has a number over 1000: places are in metres from the middle of the vehicle.`)
      return
    case 'numbers':
      if (!plain(v)) return bad()
      for (const [k, n] of Object.entries(v)) {
        const keys = f.keys === 'handling' ? ctx?.handling : null
        if (keys && !keys.includes(k)) { const m = nearest(k, keys); out.errors.push(`${at} has no number called "${k}".${m ? ` Did you mean ${m}?` : ` It has ${list([...keys].sort())}.`}`) }
        else if (n !== null && (typeof n !== 'number' || !Number.isFinite(n))) out.errors.push(`${at}.${k} is ${show(n)}, but it should be a number.`)
      }
      return
    case 'clips':
      if (!plain(v)) return bad()
      for (const [k, a] of Object.entries(v)) if (a !== null && (!Array.isArray(a) || a.some((c) => typeof c !== 'string'))) out.errors.push(`${at}.${k} should be a list of clips, like ["crash-heavy/slam-3"].`)
      return
    case 'list':
      if (!Array.isArray(v)) return bad()
      if (f.min && v.length < f.min) out.errors.push(`${at} needs at least ${f.min}.`)
      if (f.max && v.length > f.max) return void out.errors.push(`${at} has ${v.length} entries; the most is ${f.max}.`)
      v.forEach((x, i) => value(x, f.of, `${at}[${i}]`, out, ctx))
      return
    case 'object':
      if (!plain(v)) return bad()
      group(v, f.fields, at, out, ctx)
      if (f.oneOf && f.oneOf.filter((k) => v[k] != null).length > 1) out.errors.push(`${at} has ${f.oneOf.filter((k) => v[k] != null).join(' and ')}: give only one of them.`)
      return
    case 'legs': if (!plain(v)) return bad(); group(v, movementFields('legs'), at, out, ctx); return
    case 'parts': return parts(v, f, at, out, ctx)
    case 'movement': return movement(v, at, out, ctx)
  }
}
/** the fields of one group. `whole`: nothing is inherited, so what is required has to be here */
function group(o, fields, at, out, ctx, whole = true) {
  const p = (k) => (at ? `${at}.${k}` : k)
  for (const [k, v] of Object.entries(o)) {
    // a comment: any name that begins with // or $
    if (/^(\/\/|\$)/.test(k)) continue
    const f = has(fields, k) ? fields[k] : null
    if (!f) {
      const n = nearest(k, Object.keys(fields))
      out.errors.push(`There is no field "${k}"${at ? ` in ${at}` : ''}.${n ? ` Did you mean ${n}?` : ` ${at ? 'It' : 'A vehicle'} has ${list(Object.keys(fields))}.`}`)
      continue
    }
    // null takes away what is inherited
    if (v === null) { if (f.required) out.errors.push(`${p(k)} cannot be taken away.`); continue }
    if (f.unused) out.warnings.push(`${p(k)}: ${f.says}`)
    value(v, f, p(k), out, ctx)
  }
  if (whole) for (const [k, f] of Object.entries(fields)) if (f.required && o[k] === undefined) out.errors.push(`${p(k)} is missing. ${f.says}${f.example !== undefined ? ` For example ${show(f.example)}.` : ''}`)
}
function movement(v, at, out, ctx) {
  if (!plain(v)) return void out.errors.push(`${at} should be a group in { } that names a model, like { "model": "wheels" }.`)
  const { model, ...rest } = v, names = Object.keys(models(ctx))
  if (model === undefined) return
  if (typeof model !== 'string' || !has(models(ctx), model)) {
    const n = nearest(model, names)
    if (typeof model === 'string' && ID.test(model) && ctx?.programs && !n) return void out.warnings.push(`${at}.model is "${model}", which is not one of the engine's own (${list(names)}): a program has to bring it, or this vehicle stands in as a plain one.`)
    return void out.errors.push(`${at}.model is ${show(model)}; it can be ${list(names)}.${n ? ` Did you mean ${n}?` : ''}`)
  }
  group(rest, movementFields(model, ctx), at, out, ctx, false)
}
function parts(v, f, at, out, ctx) {
  if (!Array.isArray(v)) return void out.errors.push(`${at} should be a list of shapes in [ ].`)
  if (v.length > f.max) return void out.errors.push(`${at} has ${v.length} shapes; the most is ${f.max}.`)
  v.forEach((x, i) => {
    const here = `${at}[${i}]`
    if (!plain(x)) return out.errors.push(`${here} should be a shape in { }.`)
    const own = has(SCHEMA.parts.shapes, x.shape) ? SCHEMA.parts.shapes[x.shape] : null
    if (!own) return value(x.shape ?? 'nothing', SCHEMA.parts.fields.shape, `${here}.shape`, out, ctx)
    group(x, { ...SCHEMA.parts.fields, ...own }, here, out, ctx)
    if (x.does && x.shape !== 'wheel' && x.at === undefined) out.warnings.push(`${here} moves but has no \`at\` to turn about: it turns about the middle of the vehicle.`)
  })
}
/** a model from elsewhere is a file in the library or the file itself: never an address on the web */
function address(g) {
  if (/^asset:[a-z0-9][a-z0-9_-]{0,63}$/.test(g)) return null
  if (/^data:model\/gltf-binary;base64,[A-Za-z0-9+/]+=*$/.test(g)) return null
  if (/^(https?:|\/\/)/i.test(g)) return `model.gltf is a web address. A vehicle carries its model with it: put the .glb in the asset library and write asset:<its id>, or drop the file into the editor.`
  return `model.gltf is ${show(g)}; it should be asset:<id>, or a .glb as data:model/gltf-binary;base64,...`
}

/** what is odd about a whole one, that no single field shows */
function sense(d, out) {
  const m = d.movement, w = (s) => out.warnings.push(s), size = d.size ?? {}
  if (m.cruise > m.top) w(`movement.cruise (${m.cruise}) is more than movement.top (${m.top}): the sprint key would slow it down.`)
  if (m.walk > m.run) w(`movement.walk (${m.walk}) is more than movement.run (${m.run}).`)
  if (m.model === 'car') {
    if (size.length < m.wheelbase) out.errors.push(`movement.wheelbase is ${m.wheelbase} m, longer than the whole vehicle (size.length is ${size.length} m).`)
    const still = m.track / 2 / m.cgHeight
    if (still < 1) w(`It will roll over before it slides: the weight is ${m.cgHeight} m up on wheels ${m.track} m apart. Lower movement.cgHeight or widen movement.track, unless you want that.`)
    const g = m.engine?.gears ?? []
    for (let i = 1; i < g.length; i++) if (g[i] >= g[i - 1]) w(`movement.engine.gears: gear ${i + 1} (${g[i]}) is not smaller than the one before it (${g[i - 1]}), so it will not change up properly.`)
    if (m.engine && m.engine.idle_rpm >= m.engine.redline_rpm) out.errors.push(`movement.engine: it idles at ${m.engine.idle_rpm} rpm, at or past its redline of ${m.engine.redline_rpm}.`)
  }
  if (m.model === 'rotor' && m.thrustN < d.mass * 9.81 * 1.05) w(`It is too heavy to take off: ${d.mass} kg needs a movement.thrustN of at least ${Math.ceil((d.mass * 9.81 * 1.2) / 10) * 10}.`)
  if (m.model === 'hover' && m.thrustN * 0.8 < d.mass * 9.81 * 1.05) w(`It is too heavy to hold itself up: ${d.mass} kg needs a movement.thrustN of at least ${Math.ceil((d.mass * 9.81 * 1.5) / 10) * 10}.`)
  if (m.model === 'wing') {
    const fast = Math.sqrt(m.thrustN / Math.max(1e-6, m.drag)), carries = Math.sqrt((d.mass * 9.81) / Math.max(1e-6, m.lift * 0.3))
    if (fast < m.stallMs * 1.3) w(`It is too slow to fly: its engine takes it to about ${Math.round(fast)} m/s and it falls under ${m.stallMs}. More movement.thrustN, or less drag.`)
    else if (carries > fast * 0.95) w(`Its wings cannot carry it: ${d.mass} kg would need ${Math.round(carries)} m/s. More movement.lift, or less mass.`)
  }
  if (m.model !== 'car' && d.body && d.body.height < d.body.radius * 2) w(`body.height (${d.body.height}) is less than twice body.radius (${d.body.radius}): it is taken as ${d.body.radius * 2}.`)
  if (d.places?.moored > 0 && m.model !== 'boat') w('places.moored is for boats: this one is not put at the shores.')
  if (d.places?.traffic > 0 && m.model !== 'car') w('places.traffic is for the car model: this one is not put in the traffic.')
}

/**
 * Everything that is wrong with a definition, in words for whoever wrote it. `errors` stop it being used,
 * `warnings` do not. `ctx.get(id)` finds what it extends.
 */
export function checkVehicle(def, ctx = {}) {
  const out = { ok: false, errors: [], warnings: [] }
  if (!plain(def)) { out.errors.push('A vehicle is a group in { }.'); return out }
  let text = ''
  try { text = JSON.stringify(def, (k, v) => (k === 'gltf' && typeof v === 'string' ? '' : v)) } catch { out.errors.push('A vehicle has to be plain data: this one goes round in a circle.'); return out }
  if (text.length > MOST_TEXT) { out.errors.push(`This vehicle is ${Math.round(text.length / 1024)} kB of text; the most is ${MOST_TEXT / 1024} kB, not counting its model.`); return out }
  if (def.vehicle > FORMAT) { out.errors.push(`This vehicle is written for version ${def.vehicle} of the format, and this is version ${FORMAT}. Update the game to use it.`); return out }
  const child = def.extends !== undefined
  group(def, SCHEMA.fields, '', out, ctx, false)
  for (const k of ['vehicle', 'id', 'name']) if (def[k] === undefined) out.errors.push(`${k} is missing. ${SCHEMA.fields[k].says} For example "${k}": ${show(SCHEMA.fields[k].example)}.`)
  if (!child && def.movement?.model === undefined) out.errors.push(`movement.model is missing: say how it moves (${list(Object.keys(models(ctx)))}), or start from another vehicle with "extends".`)
  if (typeof def.model?.gltf === 'string') { const no = address(def.model.gltf); if (no) out.errors.push(no) }
  if (out.errors.length) return out
  const r = resolveVehicle(def, ctx)
  if (r.error) out.errors.push(r.error)
  else {
    // its numbers belong to a model it inherits, which is only known now
    if (child && plain(def.movement) && def.movement.model === undefined) group(def.movement, movementFields(r.def.movement.model, ctx) ?? {}, 'movement', out, ctx, false)
    if (!out.errors.length) sense(r.def, out)
  }
  out.ok = !out.errors.length
  return out
}

/* ---- what it comes to -------------------------------------------------------------------------- */

const copy = (v) => (Array.isArray(v) ? v.map(copy) : plain(v) ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== '__proto__' && !/^(\/\/|\$)/.test(k)).map(([k, x]) => [k, copy(x)])) : v)
/** `over` laid on `under`: groups are merged, everything else is replaced, null stays as "none" */
function lay(under, over) {
  const out = { ...under }
  for (const [k, v] of Object.entries(over)) out[k] = plain(v) && plain(out[k]) ? lay(out[k], v) : v
  return out
}
function fill(o, fields) {
  for (const [k, f] of Object.entries(fields)) {
    if (o[k] === undefined && f.default !== undefined) o[k] = copy(f.default)
    // inside a group that is there, or that has something to say by default
    if (f.type === 'object' && (plain(o[k]) || (o[k] === undefined && !Object.values(f.fields).some((x) => x.required) && Object.values(f.fields).some((x) => x.default !== undefined)))) { o[k] ??= {}; fill(o[k], f.fields) }
    if (f.type === 'legs' && plain(o[k])) fill(o[k], movementFields('legs'))
    if (f.type === 'list' && f.of.type === 'object' && Array.isArray(o[k])) for (const x of o[k]) if (plain(x)) fill(x, f.of.fields)
  }
}
const strip = (o) => { for (const [k, v] of Object.entries(o)) { if (v === null) delete o[k]; else if (plain(v)) strip(v) } return o }
const r3 = (n) => Math.round(n * 1000) / 1000
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))

/** The whole definition: `{ def }`, or `{ error }` where its chain is broken. Give it one that `checkVehicle` has passed. */
export function resolveVehicle(raw, ctx = {}) {
  const chain = [raw], seen = new Set([raw.id])
  for (let at = raw; at.extends !== undefined && at.extends !== null;) {
    const up = ctx.get?.(at.extends)
    if (!up) { const n = nearest(at.extends, ctx.ids?.() ?? []); return { error: `${at === raw ? 'It' : `"${at.id}"`} extends "${at.extends}", and there is no such vehicle here.${n ? ` Did you mean ${n}?` : ''}` } }
    // a world's own version of a built-in one may start from the one it stands in for
    if (seen.has(up.id) && up.id !== at.id) return { error: `It extends itself, by way of ${chain.map((c) => c.id).join(', ')}.` }
    if (chain.length >= DEEP) return { error: `The chain of "extends" is longer than ${DEEP}.` }
    if (up === at) return { error: `"${at.id}" extends itself.` }
    seen.add(up.id)
    chain.push(up)
    at = up
  }
  let d = {}
  for (const one of chain.reverse()) {
    const o = copy(one)
    if (one !== raw) for (const k of SCHEMA.notInherited) delete o[k]
    // another way of moving starts from its own numbers, and one kind of model from nothing of another
    if (plain(o.movement) && o.movement.model !== undefined && d.movement && o.movement.model !== d.movement.model) { delete d.movement; if (!('controls' in o)) delete d.controls; if (!('class' in o)) delete d.class }
    if (plain(o.model) && plain(d.model) && SCHEMA.fields.model.oneOf.some((k) => o.model[k] != null)) { delete d.model; delete d.rig }
    d = lay(d, o)
  }
  delete d.extends
  const M = models(ctx)[d.movement?.model]
  if (!M) return { error: d.movement?.model ? `No movement model is called "${d.movement.model}" here.` : 'Nothing says how it moves: movement.model is missing.' }
  const sized = plain(d.size) ? { ...d.size } : null
  d = lay(copy(M.defaults ?? {}), d)
  d.class ??= M.class
  d.controls ??= M.controls ?? 'ground'
  d.vehicle = FORMAT
  fill(d, SCHEMA.fields)
  fill(d.movement, movementFields(d.movement.model, ctx))
  work(d, M, sized)
  return { def: strip(d) }
}
/** what nobody said, from how big it is */
function work(d, M, sized) {
  const m = d.movement, s = (d.size ??= { length: 2, width: 1, height: 1 }), seat = d.seats?.[0]?.at
  const mine = (o, k, v) => { if (o[k] === undefined) o[k] = r3(v) }
  if (m.model === 'car') {
    mine(m, 'wheelbase', s.length * 0.6)
    mine(m, 'track', s.width * 0.86)
    mine(m, 'cgHeight', s.height * 0.39)
    if (d.camera !== null) {
      const c = (d.camera ??= {})
      mine(c, 'back', 3 + s.length * 1.02)
      mine(c, 'up', 1.15 + s.height)
      mine(c, 'look', s.height * 0.62)
      // the driver of a truck sits at the very front of it
      c.eye ??= [r3(d.class === 'truck' ? s.length / 2 - 1.2 : -s.length * 0.02), r3(Math.min(d.class === 'truck' ? 2.1 : 9, s.height * 0.8))]
    }
    return
  }
  if (m.model === 'wheels') { mine(m, 'base', s.length * 0.66); mine(m, 'cruise', (m.top * 2) / 3) }
  if (m.model === 'boat') { mine(m, 'cruise', m.top * 0.61); mine(m, 'length', s.length * 0.98); mine(m, 'beam', s.width) }
  if (d.body !== null) {
    const b = (d.body ??= {})
    mine(b, 'radius', clamp(Math.min(s.width, s.length) / 2, 0.05, 20))
    mine(b, 'height', Math.max(b.radius * 2, s.height, seat ? seat[1] + 0.85 : 0))
    mine(b, 'step', M.medium !== 'ground' ? 0.3 : m.wheel !== undefined ? clamp(m.wheel * 0.9, 0.12, 0.6) : clamp(b.height * 0.25, 0.1, 0.6))
  }
  if (d.camera !== null) {
    const c = (d.camera ??= {}), l = sized?.length ?? s.length, h = Math.max(s.height, d.body?.height ?? 0)
    mine(c, 'back', M.medium === 'air' ? 3 + l * 2.2 : 2.6 + l * 1.35)
    mine(c, 'up', 0.45 + h * 0.5)
    mine(c, 'look', h * 0.62)
    c.eye ??= seat ? [r3(seat[0] + 0.12), r3(seat[1] + 0.75)] : [r3(l * 0.04), r3(h * 0.88)]
  }
}

/* ---- files ------------------------------------------------------------------------------------- */

/** one file for one vehicle or many: `{ kind, version, vehicles }` */
export const packVehicles = (vehicles) => ({ kind: FILE_KIND, version: FORMAT, vehicles })
/** what is in a file somebody hands over: the file above, a bare list, or a single definition */
export function unpackVehicles(from) {
  let doc = from
  if (typeof from === 'string') {
    try { doc = JSON.parse(from) } catch (e) { return { vehicles: [], error: `This is not a vehicle file: ${String(e.message)}.` } }
  }
  const all = Array.isArray(doc) ? doc : Array.isArray(doc?.vehicles) ? doc.vehicles : doc?.vehicle !== undefined ? [doc] : null
  if (!all) return { vehicles: [], error: 'This is not a vehicle file: it has no "vehicles" in it.' }
  if (doc.kind === FILE_KIND && doc.version > FORMAT) return { vehicles: [], error: `This file is written for version ${doc.version} of the format, and this is version ${FORMAT}.` }
  if (all.length > MOST_VEHICLES) return { vehicles: [], error: `This file has ${all.length} vehicles; the most is ${MOST_VEHICLES}.` }
  return { vehicles: all }
}
/** check a file of them, each of which may extend the others in it. `ctx.get` finds the rest */
export function checkVehicles(from, ctx = {}) {
  const { vehicles, error } = unpackVehicles(from), errors = error ? [error] : [], warnings = [], mine = new Map()
  for (const [i, v] of vehicles.entries()) {
    if (mine.has(v?.id)) errors.push(`Two vehicles are called "${v.id}".`)
    if (plain(v) && typeof v.id === 'string') mine.set(v.id, v)
    else errors.push(`Vehicle ${i + 1} has no id.`)
  }
  const all = { ...ctx, get: (id) => mine.get(id) ?? ctx.get?.(id) ?? null, ids: () => [...mine.keys(), ...(ctx.ids?.() ?? [])] }
  for (const v of mine.values()) {
    // one that starts from the vehicle it stands in for finds the other one
    const c = { ...all, get: (id) => (id === v.id ? ctx.get?.(id) ?? null : all.get(id)) }
    const r = checkVehicle(v, c)
    errors.push(...r.errors.map((e) => `${v.id}: ${e}`)); warnings.push(...r.warnings.map((w) => `${v.id}: ${w}`))
  }
  return { ok: !errors.length, errors, warnings, vehicles }
}
