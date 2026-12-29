// The vehicles there are, for an agent and for the lists a level is checked against.
//
// The definitions, the field table and the checker are the game's own files (apps/game/src/game/vehicles), read
// here as they are and never copied. A vehicle comes from three places, the later in front of the earlier: the game,
// the asset library, and the world's vehicles.json. What a program defines exists only while it runs.
import { readFileSync, readdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { undraco } from './undraco.mjs'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const HOME = path.join(REPO, 'apps/game/src/game/vehicles')
// the finder and the rigger the editor's own window uses, TypeScript this Node runs as it is
const [{ readGlb }, { findWheels }, { resized, withWheels }, { rigFrom }] = await Promise.all(['glbtree', 'findwheels', 'change', 'rigfrom'].map((f) => import(path.join(HOME, `rig/${f}.ts`))))
const { SCHEMA, checkVehicle, packVehicles, resolveVehicle, unpackVehicles } = await import(path.join(HOME, 'check.mjs'))

/** the game's own, as they are written, in the order the game lists them */
export const BUILTIN = readdirSync(path.join(HOME, 'library')).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(path.join(HOME, 'library', f), 'utf8'))).sort((a, b) => (a.order ?? 1000) - (b.order ?? 1000) || (a.id < b.id ? -1 : 1))
const builtin = new Map(BUILTIN.map((d) => [d.id, d]))

/** every vehicle a world has, from its three places. `get` reaches the asset library, `siteDoc` the world */
export async function vehiclesOf({ get, siteDoc }, slug) {
  const layers = [['game', BUILTIN]]
  const lib = (await get('/assetsvc/vehicletypes').catch(() => null))?.vehicletypes ?? []
  layers.push(['library', lib.filter((b) => b.doc).map((b) => ({ ...b.doc, id: b.id }))])
  if (slug) layers.push(['world', unpackVehicles((await siteDoc.read(slug, 'vehicles.json')) ?? packVehicles([])).vehicles])
  const all = new Map()
  for (const [from, list] of layers) for (const def of list) if (def?.id) all.set(def.id, { from, def, under: all.get(def.id) })
  return all
}
/** what the checker is told about the others; a vehicle that extends its own id means the one it stands in for */
const context = (all, id, layer) => {
  const under = all.get(id)
  const below = under && under.from === layer ? under.under : under
  return { get: (k) => (k === id ? below : all.get(k))?.def ?? null, ids: () => [...all.keys()], programs: true }
}
export const checkIn = (all, def, layer = 'world') => checkVehicle(def, context(all, def?.id, layer))
export function wholeOf(all, id) {
  const v = all.get(id)
  if (!v) return null
  const r = resolveVehicle(v.def, context(all, id, v.from))
  if (r.error) throw new Error(`${id}: ${r.error}`)
  return r.def
}

/** the ids of the game's own that a point may put somewhere, and every way of getting about in the menu */
const whole = BUILTIN.filter((d) => !d.abstract).map((d) => wholeOf(new Map(BUILTIN.map((x) => [x.id, { from: 'game', def: x }])), d.id))
export const TAB = whole.filter((d) => d.tab).map((d) => d.id)
export const BOARDED = whole.filter((d) => d.enter).map((d) => d.id)

export function vehicleTypeTools({ T, str, num, obj, bool, get, put, del, siteDoc, apiFetch }) {
  const where = { slug: str('a world: its own vehicles.json. Left out: the asset library, for every world') }
  const find = async (a) => {
    const all = await vehiclesOf({ get, siteDoc }, a.slug), v = all.get(a.id)
    if (!v) throw new Error(`there is no vehicle "${a.id}"${a.slug ? '' : ' in the game or the library (give slug for a world’s own)'}: vehicle_type_list has them`)
    return { all, v }
  }
  return [
    T('vehicle_type_list', 'Every kind of vehicle there is to get into or to put in the traffic: the game’s own, the asset library’s and, with `slug`, a world’s. The game’s own are written in the same format as anybody’s and are the examples to copy. An `abstract` one is only there to be extended.', { slug: where.slug }, [], async (a) => {
      const all = await vehiclesOf({ get, siteDoc }, a.slug)
      return { vehicles: [...all.values()].map(({ from, def }) => {
        let w = null, problem
        try { w = wholeOf(all, def.id) } catch (e) { problem = e.message }
        return { id: def.id, name: def.name, note: def.note, from, extends: def.extends, abstract: def.abstract, movement: w?.movement.model, class: w?.class, problem }
      }) }
    }),
    T('vehicle_type_get', 'One vehicle definition as it is written, and `whole`: the same with everything it inherits and every default filled in.', { id: str('vehicle id'), slug: where.slug }, ['id'], async (a) => {
      const { all, v } = await find(a), r = checkIn(all, v.def, v.from)
      return { from: v.from, def: v.def, whole: r.errors.length ? null : wholeOf(all, a.id), errors: r.errors, warnings: r.warnings }
    }),
    T('vehicle_type_format', 'How a vehicle is written: the guide, or with `fields: true` the table of every field with its unit, limits and default, and the numbers of each movement model.', { fields: bool('the field table instead of the guide') }, [], async (a) => {
      if (a.fields) return SCHEMA
      return { guide: await readFile(path.join(REPO, 'docs/guide/vehicles.md'), 'utf8') }
    }),
    T('vehicle_type_validate', 'Check a vehicle definition without saving it. Errors say what to change; a warning is something that will work and may not be meant.', { def: obj('the definition: { vehicle: 1, id, name, extends or movement, … }'), slug: where.slug }, ['def'], async (a) => checkIn(await vehiclesOf({ get, siteDoc }, a.slug), a.def, a.slug ? 'world' : 'library')),
    T('vehicle_type_save', 'Save a vehicle definition, in a world’s vehicles.json with `slug`, or in the asset library for every world. Checked first and refused with the reasons when it is wrong. The whole definition is replaced, not merged. The same id as one of the game’s own stands in for it there. Put one somewhere with point_add (kind vehicle), or let the world do it with the definition’s `places`.', { def: obj('the definition'), slug: where.slug }, ['def'], async (a) => {
      const r = checkIn(await vehiclesOf({ get, siteDoc }, a.slug), a.def, a.slug ? 'world' : 'library')
      if (!r.ok) throw new Error(`this vehicle is not right yet:\n${r.errors.join('\n')}`)
      if (!a.slug) { await put(`/assetsvc/vehicletypes/${encodeURIComponent(a.def.id)}`, { name: a.def.name, doc: a.def }); return { saved: a.def.id, in: 'library', warnings: r.warnings } }
      const { vehicles } = unpackVehicles((await siteDoc.read(a.slug, 'vehicles.json')) ?? packVehicles([])), i = vehicles.findIndex((v) => v.id === a.def.id)
      if (i >= 0) vehicles[i] = a.def
      else vehicles.push(a.def)
      const next = packVehicles(vehicles), fits = unpackVehicles(next)
      if (fits.error) throw new Error(fits.error)
      return { saved: a.def.id, in: a.slug, replaced: i >= 0, warnings: r.warnings, wrote: await siteDoc.write(a.slug, 'vehicles.json', next) }
    }),
    T('vehicle_type_from_model', 'Make a vehicle out of a model in the asset library: its wheels are found by their names or their shape, and it is put on springs, steered and driven. Saves nothing: read `wheels` (how sure each is, and why) and `doubts`, put right what is wrong and ask again, then hand `def` to vehicle_type_save. Metres, with x forward, y up, z right, and 0 on the ground midway between the first and the last axle.', {
      id: str('asset id, from asset_list'), name: str('what the vehicle is called'), vehicle_id: str('its id; left out, the asset’s'),
      layout: { type: 'string', enum: ['car', 'truck', 'atv', 'trike', 'motorcycle', 'bicycle'], description: 'left out, read off the wheels' },
      length: num('how long it really is, in metres, when the file has it wrong'), firm: num('0 soft with a long way to go, 1 stiff; 0.5 is an everyday one'), mass: num('kilograms; left out, from its size'),
      up: { type: 'string', enum: ['x', '-x', 'y', '-y', 'z', '-z'], description: 'which way is up in the file, when it was read wrong' }, turn: num('degrees to turn it by when the wrong end is the front: the `turn` of the last answer, plus 180'),
      wheels: { type: 'array', description: 'all the wheels, instead of the ones found', items: { type: 'object', properties: { at: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 }, radius: { type: 'number' }, width: { type: 'number' } }, required: ['at', 'radius', 'width'], additionalProperties: false } },
    }, ['id'], async (a) => {
      const item = await get(`/assetsvc/catalog/${encodeURIComponent(a.id)}`)
      if (!item?.id) throw new Error(`there is no asset "${a.id}": asset_list has them`)
      if (!item.finished && !item.mesh) throw new Error(`${a.id} has no model yet`)
      const { buffer } = await apiFetch('GET', `/assetsvc/catalog/${encodeURIComponent(a.id)}/file/${item.finished ? 'mesh.finished.glb' : 'mesh.glb'}`, undefined, { raw: true })
      const { model, error } = readGlb(new Uint8Array(buffer), (await undraco()) ?? undefined)
      if (error) throw new Error(`${a.id}: ${error}`)
      let found = findWheels(model, { length: a.length, up: a.up, turn: a.turn })
      if (a.wheels) found = withWheels(model, found, a.wheels.map((w) => ({ ...w, sure: 1, why: 'given' })))
      if (a.length) found = resized(found, a.length)
      const says = { sure: found.sure, layout: a.layout ?? found.layout, size: found.size, up: found.fit.up, turn: found.fit.turn, wheels: found.wheels.map((w) => ({ at: w.at, radius: w.radius, width: w.width, axle: w.axle, side: w.side, sure: w.sure, why: w.why })), doubts: found.doubts, notes: found.notes, not_wheels: found.passed }
      if (!says.layout || new Set(found.wheels.map((w) => w.axle)).size < 2) return { ...says, def: null, next: 'there is no vehicle in it as it stands: give `wheels` if it has them' }
      const id = a.vehicle_id ?? a.id.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^[^a-z]+|-+$/g, '').slice(0, 40), { def, why } = rigFrom(found, { id, name: a.name ?? a.id, gltf: `asset:${a.id}`, layout: a.layout, firm: a.firm, mass: a.mass })
      return { ...says, def, assumed: why, ...checkIn(await vehiclesOf({ get, siteDoc }), def, 'library') }
    }),
    T('vehicle_type_delete', 'Take a vehicle definition out of a world (`slug`) or out of the asset library. The game’s own cannot be deleted. Where one was named that is gone, a striped cart stands in for it.', { id: str('vehicle id'), slug: where.slug }, ['id'], async (a) => {
      if (!a.slug) return del(`/assetsvc/vehicletypes/${encodeURIComponent(a.id)}`)
      const { vehicles } = unpackVehicles((await siteDoc.read(a.slug, 'vehicles.json')) ?? packVehicles([])), rest = vehicles.filter((v) => v.id !== a.id)
      if (rest.length === vehicles.length) throw new Error(`${a.slug} has no vehicle "${a.id}" of its own`)
      return { deleted: a.id, wrote: await siteDoc.write(a.slug, 'vehicles.json', packVehicles(rest)) }
    }),
  ]
}
/** may a point of this world hold it, in words when not */
export async function mayStand(deps, slug, id) {
  if (BOARDED.includes(id)) return null
  const all = await vehiclesOf(deps, slug)
  if (!all.has(id)) return `there is no vehicle ${JSON.stringify(id)}: vehicle_type_list has them`
  return wholeOf(all, id).enter ? null : `${id} is not something to get into: its definition has no "enter"`
}
