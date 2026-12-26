// The map's `web/climate.json`: its ordinary year (bake/piedmont_bake/climate.py), if it was measured.
import { readClimate, type Climate } from '../weather/climate'
import { DATA_BASE } from './site'

export async function loadClimate(slug: string): Promise<Climate | null> {
  try {
    const r = await fetch(`${DATA_BASE}/sites/${slug}/web/climate.json`, { cache: 'no-cache', signal: AbortSignal.timeout(30000) })
    if (!r.ok) return null
    const text = (await r.text()).trimStart() // a dev server answers a missing file with a page
    return text.startsWith('{') ? readClimate(JSON.parse(text)) : null
  } catch {
    return null
  }
}
