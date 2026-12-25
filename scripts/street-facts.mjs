// What OSM says about a street that the bake's branch record does not carry: the speed limit, the
// route, whether its lanes are painted, whether you may park. One small JSON a site, keyed like the
// branches (`r<way id>`), read by world/streetfacts.ts.
//
//   node scripts/street-facts.mjs crofton-world dc-core
//
// Data: OpenStreetMap contributors, ODbL.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'apps/game/public/streetfacts')
mkdirSync(out, { recursive: true })
const mph = (v) => {
  const m = /^(\d+)\s*(mph)?$/.exec(v ?? '')
  return m ? (m[2] ? +m[1] : Math.round(+m[1] / 1.609 / 5) * 5) : undefined
}
for (const slug of process.argv.slice(2)) {
  const gj = JSON.parse(readFileSync(join(root, 'data/sites', slug, 'osm.geojson'), 'utf8'))
  const ways = {}
  for (const f of gj.features) {
    const p = f.properties
    if (f.geometry.type !== 'LineString' || !p.highway) continue
    if (!/^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service)(_link)?$/.test(p.highway)) continue
    const parking = ['both', 'left', 'right'].filter((s) => /^(no|no_parking|no_stopping)$/.test(p[`parking:${s}`] ?? p[`parking:${s}:restriction`] ?? ''))
    const rec = {
      mph: mph(p.maxspeed), ref: p.ref, surface: p.surface,
      unpainted: p.lane_markings === 'no' ? true : undefined,
      lit: p.lit === 'yes' ? true : p.lit === 'no' ? false : undefined,
      noParking: parking.length ? parking : undefined,
    }
    for (const k of Object.keys(rec)) if (rec[k] === undefined) delete rec[k]
    if (Object.keys(rec).length) ways[`r${p.osm_id}`] = rec
  }
  const file = join(out, `${slug}.json`)
  writeFileSync(file, JSON.stringify({ ways }))
  console.log(`${slug}: ${Object.keys(ways).length} ways, ${JSON.stringify({ ways }).length} bytes`)
}
