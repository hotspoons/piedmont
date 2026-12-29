// The map's `web/nightsky.json`: the city light and the haze over it (bake/piedmont_bake/nightsky.py), if it was measured.
import type { NightSkyDoc } from '../visuals/skyglow'
import { DATA_BASE } from './site'

export async function loadNightSky(slug: string): Promise<NightSkyDoc | null> {
  try {
    const r = await fetch(`${DATA_BASE}/sites/${slug}/web/nightsky.json`, { cache: 'no-cache', signal: AbortSignal.timeout(30000) })
    // a static host may answer a missing file with its front page
    if (!r.ok || !/json/.test(r.headers.get('content-type') ?? '')) return null
    const d = (await r.json()) as NightSkyDoc
    return d.v === 1 && d.alr >= 0 && d.aod?.length === 12 ? d : null
  } catch {
    return null
  }
}
