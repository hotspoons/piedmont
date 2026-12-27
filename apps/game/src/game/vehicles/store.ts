// Where vehicles are kept: with a world (sites/<slug>/vehicles.json) and in the asset library, for every world.
import { assetsvc } from '../../assets/assetsvc'
import type { VehicleDoc } from '../vehicle/vehicles'
import { param } from '../../url'
import { packVehicles, unpackVehicles } from './check.mjs'
import { defOfDoc } from './compile'
import type { VehicleDef } from './def'
import { VEHICLES, type Defined } from './registry'

/** what is in the world's own file; empty when it has none */
export async function readWorldVehicles(slug: string, base = param('data') ?? ''): Promise<unknown> {
  try {
    const r = await fetch(`${base}/sites/${slug}/vehicles.json`, { cache: 'no-cache' }), text = r.ok ? (await r.text()).trimStart() : ''
    // a server may answer a missing file with the page itself
    return text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : packVehicles([])
  } catch { return packVehicles([]) }
}
export async function saveWorldVehicles(slug: string, vehicles: VehicleDef[]): Promise<void> {
  const r = await fetch(`/sites/${slug}/vehicles.json`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(packVehicles(vehicles), null, 1) })
  const j = (await r.json().catch(() => ({ ok: false }))) as { ok: boolean; error?: string }
  if (!r.ok || !j.ok) throw new Error(j.error ?? `HTTP ${r.status}`)
}

/** a world's own in place of the last one's. What is wrong with any of them comes back in words */
export async function openWorldVehicles(slug: string): Promise<string[]> {
  const from = await readWorldVehicles(slug)
  VEHICLES.remove('world')
  return faults(unpackVehicles(from).vehicles.length ? VEHICLES.defineAll(from, 'world', slug) : [])
}

interface TypeBuild { id: string; name?: string; doc?: VehicleDef }
interface CarBuild { id: string; name?: string; asset: string | null; doc?: VehicleDoc }
let library: Promise<string[]> | null = null
const fromBuilds = new Set<string>()
/** is this a car of the library's Vehicles screen, whose model and handling a level loads by themselves? */
export const isBuild = (id: string): boolean => fromBuilds.has(id) && VEHICLES.get(id)?.layer === 'library'
/**
 * The library's: the vehicle types kept there, and the cars built there before there were types, brought in as if
 * they were. Once a page, unless `again`. Without a library there are none, and that is not a fault.
 */
export function openLibraryVehicles(again = false): Promise<string[]> {
  if (library && !again) return library
  return (library = (async () => {
    const [types, cars] = await Promise.all([assetsvc.builds<TypeBuild>('vehicletypes').catch(() => []), assetsvc.builds<CarBuild>('vehicles').catch(() => [])])
    VEHICLES.remove('library')
    const own = types.flatMap((t) => (t.doc ? [{ ...t.doc, id: t.id }] : [])), names = new Set([...own.map((t) => t.id), ...VEHICLES.list(true).filter((v) => v.layer === 'builtin').map((v) => v.id)])
    const built = cars.filter((c) => c.doc && /^[a-z][a-z0-9-]{0,47}$/.test(c.id) && !names.has(c.id)).map((c) => ({ ...defOfDoc(c.id, c.name || c.id, c.doc!, c.asset), tab: false }))
    fromBuilds.clear()
    for (const b of built) fromBuilds.add((b as VehicleDef).id)
    return faults(own.length || built.length ? VEHICLES.defineAll([...own, ...built], 'library') : [])
  })())
}
const faults = (r: Defined[]) => r.flatMap((x) => x.errors.map((e) => `${x.id || '?'}: ${e}`))
