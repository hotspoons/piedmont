// The engine's own vehicles, put into the registry as anybody's are: one file each in library/, in the public
// format (docs/guide/vehicles.md). To add one, add a file; nothing lists them.
import type { VehicleDef } from './def'
import { VEHICLES } from './registry'

const files = import.meta.glob<VehicleDef>('./library/*.json', { eager: true, import: 'default' })
for (const r of VEHICLES.defineAll(Object.values(files), 'builtin')) if (!r.ok) console.error(`vehicles/library/${r.id}.json: ${r.errors.join(' ')}`)

export { VEHICLES }
