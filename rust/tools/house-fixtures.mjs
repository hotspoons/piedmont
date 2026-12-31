// node rust/tools/house-fixtures.mjs : a street of buildings as the web game's own files build and dress them, on a slope (crates/view/tests/fixtures/houses.txt)
// A line to a building: how it is asked for, as JSON, then the triangles of its massing and of its dressing, and for each its surface, and that times the middle of it, east, north and up: so it does not matter how a roof is cut up.
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const src = new URL('../../apps/game/src/world/', import.meta.url).pathname, outfile = join(tmpdir(), 'piedmont-houses.mjs')
await build({ stdin: { contents: `export * from './massing'; export * from './dressing'; export * from './dressingdraw'; export * from './footing'; export * from './househeight'; export { wallGrounds, ccw } from './stripmall'; export { Drives } from './drives'`, resolveDir: src }, bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error' })
const T = await import(pathToFileURL(outfile).href), out = []
delete T.DRESS['roof-vent-ridge'] // left out in Rust
const ground = (x, y) => 40 + 0.05 * x - 0.08 * y
const sums = (pos, idx) => {
  const s = [0, 0, 0, 0]
  for (let i = 0; i < idx.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => Array.from(pos.slice(idx[i + k] * 3, idx[i + k] * 3 + 3))), u = b.map((v, k) => v - a[k]), v = c.map((v, k) => v - a[k])
    const area = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2
    s[0] += area; s[1] += area * (a[0] + b[0] + c[0]) / 3; s[2] -= area * (a[2] + b[2] + c[2]) / 3; s[3] += area * (a[1] + b[1] + c[1]) / 3
  }
  return [idx.length / 3, ...s.map((v) => +v.toFixed(2))]
}
// the street runs east along y = 0 and is 8 m wide
const road = (x, y) => ({ d: Math.abs(y) - 4, gx: 0, gy: y < 0 ? -1 : 1 })
const kinds = ['yes', 'detached', 'terrace', 'retail', 'apartments', 'warehouse', 'school', 'shed', 'church', 'yes', 'yes', 'office']
const list = []
for (let i = 0; i < 48; i++) {
  const kind = kinds[i % kinds.length], big = ['retail', 'apartments', 'warehouse', 'school', 'office'].includes(kind)
  const w = (big ? 34 : kind === 'shed' ? 5 : 11) + (i * 7) % 6, d = (big ? 22 : kind === 'shed' ? 4 : 8) + (i * 5) % 3, a = ((i * 37) % 24 - 12) * Math.PI / 180, cx = i * 60, cy = (i % 2 ? -1 : 1) * (20 + d)
  let r = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], ...(i % 3 ? [[-w / 2, d / 2]] : [[0, d / 2], [0, d / 2 + 4], [-w / 2, d / 2 + 4]])]
  if (i % 4 === 1) r.reverse()
  const ring = r.map(([x, y]) => [+(cx + x * Math.cos(a) - y * Math.sin(a)).toFixed(2), +(cy + x * Math.sin(a) + y * Math.cos(a)).toFixed(2)])
  const area = +(w * d + (i % 3 ? 0 : 2 * w)).toFixed(1), levels = kind === 'apartments' ? String(3 + i % 5) : undefined
  const b = { ring, area_m2: area, rect: { w, d: i % 3 ? d : d + 4, yaw_deg: +(a * 180 / Math.PI).toFixed(1) }, height_m: big ? [6, 13, 24, 45][(i >> 1) % 4] : 6, height_src: big ? 'osm' : 'default', tags: { building: kind, ...(levels ? { 'building:levels': levels } : {}) } }
  list.push(b)
}
const town = new T.Drives(road, 1)
for (const b of list) b.asked = { ...b, tags: { ...b.tags } }
for (const b of list) b.height_m = T.guessedHeight(b)
town.addHouses(list)
for (const b of list) {
  const kind = b.tags.building, plan = town.plan(b, T.classify(b) === 'house' && /^(yes|house|detached|semidetached_house|residential|bungalow|villa|farmhouse|cabin)$/.test(kind))
  const height = Math.max(2.4, b.height_m), style = T.styleFor(b.ring, height, b.area_m2, b.tags, 11), s = T.footing(b.ring, ground, height, style < 0)
  const m = await T.buildMassing([{ ring: b.ring, height: s.height, area: b.area_m2, rect: b.rect, base: s.base, foot: s.foot, style, rises: style >= 0 ? T.wallGrounds(T.ccw(b.ring), ground) : undefined, levels: Number(b.tags['building:levels']) || undefined }], null)
  const g = { pos: [], col: [], pal: [], lay: [], idx: [], pane: [], paneSize: [] }
  const garage = plan.garage && { ...plan.garage, z: T.garageFloor(b.ring, plan.garage, ground) }
  if (style < 0) T.dressBuilding(g, { ...b, height_m: s.height, grounds: s.grounds, garage }, s.base, plan.street, ground, 4)
  const dl = plan.drive ? [plan.drive.pts.length, ...[0, 1].map((k) => +plan.drive.pts.reduce((q, p) => q + p[k], 0).toFixed(2)), +plan.drive.hw.reduce((q, h) => q + h, 0).toFixed(2)] : [0, 0, 0, 0]
  out.push([JSON.stringify(b.asked), style, ...sums(m.pos, m.idx), ...sums(g.pos, g.idx), ...dl].join('\t'))
}
const dir = new URL('../crates/view/tests/fixtures/', import.meta.url)
mkdirSync(dir, { recursive: true })
writeFileSync(new URL('houses.txt', dir), out.join('\n') + '\n')
