// node rust/tools/wall-fixtures.mjs : which class, wall and roof the web game's own files give to buildings of every kind (crates/view/tests/fixtures/walls.txt)
import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const src = new URL('../../apps/game/src/world/', import.meta.url).pathname, outfile = join(tmpdir(), 'piedmont-walls.mjs')
await build({ stdin: { contents: `export * from './facades'`, resolveDir: src, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error' })
const F = await import(pathToFileURL(outfile).href), out = []
const tags = [...F.BUILTIN_FACADES.flatMap((c) => c.osm.map((building) => ({ building }))), ...['school', 'cafe', 'library', 'bank', 'parking'].map((amenity) => ({ building: 'yes', amenity })), { building: 'yes', shop: 'books' }, { building: 'yes', office: 'lawyer' }, { building: 'yes', tourism: 'hotel' }]
const sizes = [[5, 6, 3], [9, 12, 6], [8, 30, 7], [14, 15, 12], [18, 22, 6], [20, 30, 7], [20, 30, 10], [40, 50, 10], [40, 50, 16], [70, 80, 8], [70, 80, 15], [30, 30, 45], [150, 160, 9]]
const add = (t, [d, w, height_m], i) => {
  const cx = +(i * 73.37 - 4000).toFixed(2), cy = +(((i * 911) % 5000) - 2500 + i / 7).toFixed(2)
  const ring = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([x, y]) => [+(cx + x).toFixed(2), +(cy + y).toFixed(2)])
  const b = { ring, area_m2: w * d, height_m, height_src: 'osm', rect: { w, d, yaw_deg: 0 }, tags: t }
  const c = F.BUILTIN_FACADES.find((c) => c.id === F.classifyFootprint(b)), key = F.buildingKey(ring), of = (p, salt) => p[F.pickWeighted(p.map((e) => e.weight), key, salt)]?.material ?? '-'
  out.push([JSON.stringify(b), c.id, of(c.walls, 0x5bd1e995), of(c.roofs, 0x27d4eb2f)].join('\t'))
}
tags.forEach((t, i) => { for (let k = 0; k < 3; k++) add(t, sizes[(i + k * 4) % sizes.length], i * 3 + k) })
for (let i = 0; i < 65; i++) add({ building: 'yes' }, sizes[i % sizes.length], 1000 + i)
writeFileSync(new URL('../crates/view/tests/fixtures/walls.txt', import.meta.url), out.join('\n') + '\n')
