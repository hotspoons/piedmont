// node rust/tools/kept-fixtures.mjs : how well places are kept, as the web game's own file has it (crates/view/tests/fixtures/kept.json)
import { writeFileSync } from 'node:fs'
import { lotOf, placeOf, slowNoise, UpkeepField } from '../../apps/game/src/world/upkeep.ts'

const square = (x, y, w) => [[x, y], [x + w, y], [x + w, y + w], [x, y + w]]
// (the same town as in crates/view/src/kept.rs)
const town = [[square(10, 20, 12), { building: 'house' }], [square(40, 20, 18), { start_date: 'c. 1890' }], [square(-60, -30, 30), { building: 'warehouse' }], [square(-20, 70, 8), { building: 'yes' }], [square(90, -80, 25), { building: 'church', 'building:start_date': '2015-04' }]].map(([ring, tags]) => ({ ring, tags }))
const RANKS = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'service']
const CARE = { industrial: 0.24, golf_course: -0.3, residential: 0, unheard_of: 0.02 }
const places = Object.entries(CARE).flatMap(([use, care]) => RANKS.flatMap((road, rank) => [-2, 0, 12, 90].map((d) => [care, rank, d, placeOf({ use, road, d })])))
const noise = [[0, 0, 90], [-13.7, 402.2, 90], [512.4, -77.1, 23], [-9000.5, 12345.6, 90], [1e5, -1e5, 23]].map(([x, z, m]) => [x, z, m, slowNoise(x, z, m)])
const field = new UpkeepField()
field.add(town)
const at = []
for (let i = 0; i < 15; i++) for (let k = 0; k < 15; k++) { const x = i * 17.3 - 110, z = k * 16.1 - 110; at.push([x, z, 0.44, field.at(x, z, 0.44)]) }
writeFileSync(new URL('../crates/view/tests/fixtures/kept.json', import.meta.url), JSON.stringify({ lots: town.map(lotOf), noise, places, at }) + '\n')
console.log(places.length, 'places,', at.length, 'spots')
