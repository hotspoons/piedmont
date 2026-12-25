// Which species stands where.
//
// Where the bake carries LANDFIRE and FIA (world/flora.ts) a tree is drawn from the measured mix of
// its own 30 m pixel. Where it does not, it is drawn from a REGIONAL list: common trees of that part
// of the country, by latitude and longitude. That second list is general knowledge and not a
// measurement of the site, and it is only used when there is no measurement.
import type { FloraSpecies } from '../world/flora'

export type Mix = [id: string, weight: number][]

/** genus -> catalogue entry, with the species that differ from their genus first */
const SPECIES_ID: Record<string, string> = {
  'quercus alba': 'white-oak', 'quercus stellata': 'white-oak', 'quercus montana': 'white-oak', 'quercus prinus': 'white-oak', 'quercus macrocarpa': 'white-oak', 'quercus garryana': 'white-oak',
  'quercus phellos': 'willow-oak', 'quercus palustris': 'willow-oak', 'quercus laurifolia': 'willow-oak', 'quercus nigra': 'willow-oak',
  'quercus virginiana': 'live-oak', 'quercus agrifolia': 'live-oak', 'quercus chrysolepis': 'live-oak', 'quercus wislizeni': 'live-oak',
  'pinus virginiana': 'virginia-pine', 'pinus rigida': 'virginia-pine', 'pinus banksiana': 'virginia-pine', 'pinus contorta': 'virginia-pine', 'pinus edulis': 'virginia-pine',
}
const GENUS_ID: Record<string, string> = {
  quercus: 'red-oak', liriodendron: 'tulip-poplar', acer: 'red-maple', liquidambar: 'sweetgum', platanus: 'sycamore', fagus: 'beech',
  carya: 'hickory', fraxinus: 'hickory', juglans: 'hickory', nyssa: 'red-maple', ulmus: 'elm', celtis: 'elm', tilia: 'elm', robinia: 'elm',
  zelkova: 'zelkova', ginkgo: 'ginkgo', betula: 'river-birch', ostrya: 'river-birch', carpinus: 'beech', populus: 'aspen', salix: 'willow', alnus: 'willow',
  arbutus: 'live-oak', umbellularia: 'live-oak', notholithocarpus: 'live-oak', lithocarpus: 'live-oak', persea: 'live-oak', magnolia: 'holly', ilex: 'holly',
  cornus: 'dogwood', cercis: 'redbud', sassafras: 'redbud', prunus: 'redbud', amelanchier: 'dogwood', oxydendrum: 'dogwood', diospyros: 'redbud',
  pinus: 'loblolly-pine', juniperus: 'red-cedar', thuja: 'red-cedar', chamaecyparis: 'red-cedar', calocedrus: 'red-cedar', cupressus: 'red-cedar',
  picea: 'spruce', abies: 'fir', pseudotsuga: 'douglas-fir', tsuga: 'hemlock', sequoia: 'redwood', sequoiadendron: 'redwood', taxodium: 'redwood', larix: 'larch',
  gleditsia: 'honeylocust', lagerstroemia: 'crape-myrtle', cedrus: 'spruce', metasequoia: 'redwood',
  sabal: 'sabal-palm', washingtonia: 'sabal-palm', cocos: 'feather-palm', syagrus: 'feather-palm', phoenix: 'feather-palm',
}

export function idFor(s: Pick<FloraSpecies, 'scientific' | 'genus' | 'softwood'>, evergreenBroadleaf = false, unknown?: string): string {
  const sci = s.scientific.toLowerCase().split(/\s+/).slice(0, 2).join(' ')
  const genus = s.genus.toLowerCase()
  if (genus === 'quercus' && evergreenBroadleaf) return 'live-oak'
  return SPECIES_ID[sci] ?? GENUS_ID[genus] ?? unknown ?? (s.softwood ? 'loblolly-pine' : evergreenBroadleaf ? 'live-oak' : 'red-maple')
}

export interface Region { forest: Mix; street: Mix; small: Mix }

const MID_ATLANTIC: Region = {
  forest: [['tulip-poplar', 20], ['white-oak', 15], ['red-oak', 15], ['sweetgum', 11], ['red-maple', 14], ['beech', 8], ['hickory', 7], ['loblolly-pine', 5], ['virginia-pine', 6]],
  street: [['willow-oak', 20], ['red-maple', 24], ['zelkova', 12], ['sycamore', 9], ['white-oak', 10], ['elm', 7], ['ginkgo', 5], ['sweetgum', 5]],
  small: [['dogwood', 22], ['redbud', 18], ['holly', 24], ['red-cedar', 26]],
}
const REGIONS: { name: string; test: (lat: number, lon: number) => boolean; r: Region }[] = [
  { name: 'south florida and the gulf', test: (lat, lon) => lon > -98 && lat < 30.5, r: { forest: [['live-oak', 30], ['sabal-palm', 25], ['loblolly-pine', 30], ['willow-oak', 15]], street: [['live-oak', 35], ['sabal-palm', 30], ['feather-palm', 25], ['willow-oak', 10]], small: [['sabal-palm', 40], ['holly', 35], ['red-cedar', 25]] } },
  { name: 'the southeast', test: (lat, lon) => lon > -98 && lat < 36.5, r: { forest: [['loblolly-pine', 42], ['sweetgum', 16], ['white-oak', 11], ['red-oak', 11], ['tulip-poplar', 9], ['red-maple', 7], ['hickory', 6]], street: [['willow-oak', 32], ['red-maple', 18], ['live-oak', 14], ['zelkova', 9], ['loblolly-pine', 14], ['elm', 8]], small: MID_ATLANTIC.small } },
  { name: 'the north woods', test: (lat, lon) => lon > -98 && lat > 42.5, r: { forest: [['red-maple', 24], ['beech', 12], ['river-birch', 14], ['spruce', 16], ['fir', 12], ['hemlock', 10], ['aspen', 8]], street: [['red-maple', 34], ['elm', 16], ['ginkgo', 6], ['spruce', 14], ['red-oak', 18]], small: [['river-birch', 30], ['red-cedar', 40], ['dogwood', 20]] } },
  { name: 'the pacific northwest', test: (lat, lon) => lon < -116 && lat > 42, r: { forest: [['douglas-fir', 46], ['hemlock', 22], ['red-cedar', 6], ['red-maple', 16], ['fir', 10]], street: [['red-maple', 40], ['douglas-fir', 20], ['ginkgo', 10], ['sycamore', 20]], small: [['dogwood', 30], ['red-cedar', 40], ['holly', 20]] } },
  { name: 'california', test: (lat, lon) => lon < -114 && lat <= 42, r: { forest: [['live-oak', 40], ['redwood', 18], ['douglas-fir', 20], ['loblolly-pine', 22]], street: [['sycamore', 25], ['sabal-palm', 20], ['feather-palm', 20], ['live-oak', 25], ['ginkgo', 8]], small: [['live-oak', 50], ['red-cedar', 30], ['redbud', 20]] } },
  { name: 'the interior west', test: (_lat, lon) => lon <= -98, r: { forest: [['loblolly-pine', 35], ['spruce', 20], ['fir', 15], ['aspen', 20], ['douglas-fir', 10]], street: [['elm', 30], ['hickory', 20], ['aspen', 25], ['spruce', 20]], small: [['red-cedar', 70], ['aspen', 30]] } },
]

export function regionFor(at: { lat: number; lon: number } | null): Region & { name: string } {
  if (at) for (const k of REGIONS) if (k.test(at.lat, at.lon)) return { ...k.r, name: k.name }
  return { ...MID_ATLANTIC, name: 'the mid-Atlantic' }
}

/** the heaviest `n` of a mix */
export function heaviest(m: Mix, n: number): Mix {
  const sum = new Map<string, number>()
  for (const [id, w] of m) sum.set(id, (sum.get(id) ?? 0) + w)
  return [...sum].sort((a, b) => b[1] - a[1]).slice(0, n)
}

/** draw from a mix with u in [0,1), only among `has` */
export function draw(m: Mix, u: number, has: (id: string) => boolean): string | null {
  let total = 0
  for (const [id, w] of m) if (has(id)) total += w
  if (total <= 0) return null
  let x = u * total
  let last: string | null = null
  for (const [id, w] of m) {
    if (!has(id)) continue
    last = id
    x -= w
    if (x <= 0) return id
  }
  return last
}
