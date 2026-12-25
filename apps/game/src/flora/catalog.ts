// The trees: what each species' crown, twig, bark and year look like.
//
// Dimensions are of a mature OPEN-GROWN tree; `forestForm` derives the one that grew up in a
// stand (tall clear stem, narrow high crown), because the same oak is two different shapes in a
// field and in a wood. Colours are sRGB: leaf ramps run from the leaf that has turned least to the
// one that has turned most, and `autumn` is mid October in Maryland, not the postcard peak: oaks
// and sycamores mostly green, maple, gum, dogwood and tulip poplar well on.
import type { BarkKind } from './bark'
import type { TwigSpec } from './leafatlas'
import type { Colours } from './palette'
import type { TreeForm } from './treegen'

export type Habit = 'open' | 'forest'
/** the season table's entry, for how much leaf is left on the tree (visuals/season.ts) */
export type LeafKind = 'oak' | 'ash' | 'aspen' | 'pine' | 'live'

export interface Species {
  id: string
  after: string
  leaf: LeafKind
  evergreen: boolean
  form: TreeForm
  twig: TwigSpec
  bark: BarkKind
  colours: Colours
  /** the stand-grown build is meaningless for street trees, palms and understorey */
  noForest?: boolean
}

const F = (f: Partial<TreeForm> & Pick<TreeForm, 'height' | 'trunk' | 'crown' | 'profile'>): TreeForm => ({
  base: 0.2, fork: 0.4, limbs: 11, angle: [68, 25], lift: 0.35, gnarl: 1, subs: 6, subLength: 0.48, cards: 2600, hang: 0.15, flare: 0.5, buttress: 0.4, ...f,
})

const GREY_BROWN: Colours['wood'] = [0x2a2520, 0x8a8074, 0x9a9286]
const PALE_ASH: Colours['wood'] = [0x35302a, 0xa39b8d, 0xb5aea0]

const S = (s: Species) => s

export const SPECIES: Species[] = [
  S({ id: 'white-oak', after: 'white oak (Quercus alba)', leaf: 'oak', evergreen: false, bark: 'furrowed',
    form: F({ height: 23, trunk: 0.48, crown: 9.5, profile: 'dome', base: 0.17, fork: 0.36, limbs: 11, angle: [78, 28], gnarl: 1.35, subs: 7, cards: 3200, flare: 0.6 }),
    twig: { kind: 'broad', shape: 'whiteoak', card: 0.78, leaf: 0.17, count: 17, spread: 50, droop: 0.2 },
    colours: { leaf: [0x35501f, 0x41602a, 0x557436, 0x6f8c48], autumn: [0x445e27, 0x586b2e, 0x7a7134, 0x86552f], wood: PALE_ASH } }),
  S({ id: 'red-oak', after: 'northern and southern red oak, scarlet oak (Quercus rubra and kin)', leaf: 'oak', evergreen: false, bark: 'furrowed',
    form: F({ height: 25, trunk: 0.45, crown: 8, profile: 'round', base: 0.24, fork: 0.5, limbs: 12, angle: [66, 24], gnarl: 0.9, cards: 3000 }),
    twig: { kind: 'broad', shape: 'redoak', card: 0.8, leaf: 0.19, count: 15, spread: 52, droop: 0.25 },
    colours: { leaf: [0x2c4a1e, 0x385a27, 0x4b6d32, 0x62823f], autumn: [0x3d5a24, 0x51682b, 0x78692e, 0x8f4a2b], wood: [0x231f1b, 0x7b7268, 0x91897d] } }),
  S({ id: 'willow-oak', after: 'willow oak (Quercus phellos), pin oak: the mid-Atlantic street oak', leaf: 'oak', evergreen: false, bark: 'furrowed', noForest: true,
    form: F({ height: 18, trunk: 0.36, crown: 6.5, profile: 'round', base: 0.2, fork: 0.85, limbs: 20, angle: [88, 26], lift: 0.1, gnarl: 0.7, subs: 7, cards: 2800 }),
    twig: { kind: 'broad', shape: 'lanceolate', card: 0.6, leaf: 0.11, count: 80, spread: 42, droop: 0.1 },
    colours: { leaf: [0x385425, 0x47662e, 0x5a7a39, 0x748f4b], autumn: [0x667631, 0x8a8236, 0xa8853a, 0x93602f], wood: [0x2b2723, 0x7d756b, 0x8e867b] } }),
  S({ id: 'tulip-poplar', after: 'tulip poplar (Liriodendron tulipifera)', leaf: 'aspen', evergreen: false, bark: 'furrowed',
    form: F({ height: 30, trunk: 0.48, crown: 6.6, profile: 'column', base: 0.27, fork: 0.92, limbs: 22, angle: [70, 28], lift: 0.45, gnarl: 0.55, subs: 6, cards: 2900, flare: 0.4, buttress: 0.2 }),
    twig: { kind: 'broad', shape: 'tulip', card: 0.78, leaf: 0.145, count: 17, spread: 66, droop: 0.45 },
    colours: { leaf: [0x3c5f24, 0x4c742d, 0x64893a, 0x7fa04c], autumn: [0x5b7a2e, 0x828b32, 0xb79c36, 0xa9782f], wood: [0x322d28, 0x968d81, 0xa79f93] } }),
  S({ id: 'red-maple', after: 'red maple (Acer rubrum)', leaf: 'ash', evergreen: false, bark: 'shallow',
    form: F({ height: 19, trunk: 0.32, crown: 6, profile: 'round', base: 0.2, fork: 0.42, limbs: 13, angle: [56, 20], lift: 0.6, gnarl: 0.8, cards: 2800 }),
    twig: { kind: 'broad', shape: 'maple', card: 0.66, leaf: 0.105, count: 20, spread: 58, opposite: true, droop: 0.25 },
    colours: { leaf: [0x36521f, 0x456529, 0x5b7a37, 0x79924b], autumn: [0x5d7030, 0x8d8233, 0xb06431, 0x9c3a2b], spring: [0x8a5a3c, 0x93803f, 0x9aa04a, 0xb06a4a], wood: [0x37332f, 0x8f8a82, 0xa9a59c] } }),
  S({ id: 'sweetgum', after: 'sweetgum (Liquidambar styraciflua)', leaf: 'ash', evergreen: false, bark: 'furrowed',
    form: F({ height: 24, trunk: 0.36, crown: 5.2, profile: 'cone', base: 0.2, fork: 0.95, limbs: 24, angle: [72, 34], lift: 0.4, gnarl: 0.6, cards: 2700 }),
    twig: { kind: 'broad', shape: 'sweetgum', card: 0.68, leaf: 0.12, count: 18, spread: 62, droop: 0.35 },
    colours: { leaf: [0x33521f, 0x416528, 0x577b34, 0x759447], autumn: [0x55702c, 0x7f8032, 0xa8742f, 0x7e3530], wood: [0x2b2621, 0x81786c, 0x938a7e] } }),
  S({ id: 'sycamore', after: 'American sycamore, London plane (Platanus)', leaf: 'ash', evergreen: false, bark: 'mottled',
    form: F({ height: 26, trunk: 0.52, crown: 9, profile: 'open', base: 0.22, fork: 0.42, limbs: 12, angle: [64, 24], gnarl: 1.25, subs: 6, cards: 2500 }),
    twig: { kind: 'broad', shape: 'sycamore', card: 0.86, leaf: 0.18, count: 13, spread: 62, droop: 0.4 },
    colours: { leaf: [0x47632b, 0x587538, 0x6e8a46, 0x8ba05c], autumn: [0x76803a, 0x988a3f, 0xa8803e, 0x855c34], wood: [0x6f6a5c, 0xddd8c8, 0x8c8a70] } }),
  S({ id: 'beech', after: 'American beech (Fagus grandifolia)', leaf: 'ash', evergreen: false, bark: 'smooth',
    form: F({ height: 22, trunk: 0.4, crown: 8, profile: 'dome', base: 0.12, fork: 0.7, limbs: 18, angle: [82, 30], lift: 0.15, gnarl: 0.8, subs: 8, cards: 3200, flare: 0.7, buttress: 0.7 }),
    twig: { kind: 'broad', shape: 'ovate', card: 0.62, leaf: 0.1, count: 25, spread: 48, droop: 0.12 },
    colours: { leaf: [0x35561f, 0x466a2a, 0x5f8138, 0x7f9b4c], autumn: [0x4f702c, 0x6f7f34, 0x9c8638, 0x9a6634], wood: [0x5b5852, 0xaba79f, 0xc0bdb5] } }),
  S({ id: 'hickory', after: 'mockernut and pignut hickory, white ash, black walnut (Carya, Fraxinus, Juglans)', leaf: 'aspen', evergreen: false, bark: 'furrowed',
    form: F({ height: 24, trunk: 0.36, crown: 5.8, profile: 'round', base: 0.26, fork: 0.7, limbs: 14, angle: [64, 26], gnarl: 1, cards: 2500 }),
    twig: { kind: 'broad', shape: 'elliptic', card: 0.74, leaf: 0.14, count: 24, spread: 58, opposite: true, droop: 0.4 },
    colours: { leaf: [0x3b5a24, 0x4a6d2d, 0x61823a, 0x7d974c], autumn: [0x82822f, 0xb3932f, 0xbb8c2f, 0x8b5d2c], wood: GREY_BROWN } }),
  S({ id: 'elm', after: 'American elm, hackberry (Ulmus, Celtis)', leaf: 'aspen', evergreen: false, bark: 'furrowed',
    form: F({ height: 21, trunk: 0.42, crown: 8.5, profile: 'vase', base: 0.27, fork: 0.3, limbs: 10, angle: [40, 16], lift: -0.45, gnarl: 0.8, subs: 8, cards: 2900, hang: 0.4 }),
    twig: { kind: 'broad', shape: 'ovate', card: 0.6, leaf: 0.09, count: 27, spread: 46, droop: 0.25 },
    colours: { leaf: [0x34501f, 0x436329, 0x597835, 0x748f49], autumn: [0x70782f, 0x9a8a32, 0xb09137, 0x7d5b2e], wood: GREY_BROWN } }),
  S({ id: 'zelkova', after: 'Japanese zelkova (Zelkova serrata)', leaf: 'ash', evergreen: false, bark: 'smooth', noForest: true,
    form: F({ height: 14, trunk: 0.24, crown: 5.4, profile: 'vase', base: 0.24, fork: 0.24, limbs: 10, angle: [38, 12], lift: -0.15, gnarl: 0.55, subs: 7, cards: 2400 }),
    twig: { kind: 'broad', shape: 'ovate', card: 0.5, leaf: 0.062, count: 34, spread: 48, droop: 0.15 },
    colours: { leaf: [0x35531f, 0x446629, 0x5a7b36, 0x74914a], autumn: [0x7c7b31, 0xa87432, 0xa3502c, 0x7c3329], wood: [0x3a3631, 0x8a857c, 0xa39687] } }),
  S({ id: 'ginkgo', after: 'ginkgo (Ginkgo biloba)', leaf: 'aspen', evergreen: false, bark: 'furrowed', noForest: true,
    form: F({ height: 15, trunk: 0.24, crown: 4.2, profile: 'cone', base: 0.2, fork: 0.95, limbs: 18, angle: [58, 32], lift: 0.3, gnarl: 0.7, subs: 5, cards: 2000 }),
    twig: { kind: 'broad', shape: 'fan', card: 0.5, leaf: 0.075, count: 32, spread: 60, droop: 0.1 },
    colours: { leaf: [0x4d6d2c, 0x5f8236, 0x779a45, 0x93ad5b], autumn: [0x9aa03a, 0xc9b335, 0xdcb834, 0xd0a030], wood: GREY_BROWN } }),
  S({ id: 'river-birch', after: 'river birch, paper birch (Betula)', leaf: 'aspen', evergreen: false, bark: 'lenticel',
    form: F({ height: 15, trunk: 0.17, crown: 4.6, profile: 'round', base: 0.22, fork: 0.8, limbs: 21, angle: [50, 24], gnarl: 0.8, subs: 6, cards: 2100, stems: 3, hang: 0.5 }),
    twig: { kind: 'broad', shape: 'ovate', card: 0.5, leaf: 0.065, count: 30, spread: 52, droop: 0.4 },
    colours: { leaf: [0x46662a, 0x577a35, 0x6d9043, 0x88a458], autumn: [0x8b8c36, 0xb79f37, 0xc6a53b, 0x96702f], wood: [0x5a4638, 0xd9c7b2, 0xb88f70] } }),
  S({ id: 'aspen', after: 'aspen, cottonwood (Populus)', leaf: 'aspen', evergreen: false, bark: 'lenticel',
    form: F({ height: 17, trunk: 0.18, crown: 3, profile: 'column', base: 0.35, fork: 0.95, limbs: 17, angle: [62, 34], gnarl: 0.7, subs: 5, cards: 1500 }),
    twig: { kind: 'broad', shape: 'round', card: 0.48, leaf: 0.055, count: 32, spread: 62, droop: 0.5 },
    colours: { leaf: [0x4f702f, 0x62853b, 0x7b9b4c, 0x9ab065], autumn: [0xb0a035, 0xd4ae33, 0xe0b43a, 0xc98a2e], wood: [0x4a4a3e, 0xd2d1bd, 0xb9bd9c] } }),
  S({ id: 'willow', after: 'black and weeping willow, alder (Salix, Alnus)', leaf: 'ash', evergreen: false, bark: 'furrowed', noForest: true,
    form: F({ height: 13, trunk: 0.36, crown: 6, profile: 'dome', base: 0.18, fork: 0.35, limbs: 11, angle: [55, 25], lift: -0.9, gnarl: 1.1, subs: 9, subLength: 0.62, cards: 2600, hang: 1 }),
    twig: { kind: 'broad', shape: 'lanceolate', card: 0.74, leaf: 0.12, count: 70, spread: 30, droop: 0.05 },
    colours: { leaf: [0x54712f, 0x67853b, 0x7f9a4a, 0x99ae60], autumn: [0x808a38, 0xa29c3c, 0xb8a440, 0x957a36], wood: GREY_BROWN } }),
  S({ id: 'live-oak', after: 'coast and southern live oak, madrone, bay: evergreen broadleaves', leaf: 'live', evergreen: true, bark: 'blocky',
    form: F({ height: 12, trunk: 0.5, crown: 8.8, profile: 'dome', base: 0.12, fork: 0.22, limbs: 10, angle: [76, 34], lift: 0.1, gnarl: 1.9, subs: 8, cards: 3200, buttress: 0.6 }),
    twig: { kind: 'broad', shape: 'elliptic', card: 0.5, leaf: 0.055, count: 40, spread: 50, droop: 0.05 },
    colours: { leaf: [0x2b3e1e, 0x384d25, 0x4b612f, 0x667a42], wood: [0x26221e, 0x716a60, 0x857e72] } }),
  S({ id: 'holly', after: 'American holly (Ilex opaca), southern magnolia', leaf: 'live', evergreen: true, bark: 'smooth', noForest: true,
    form: F({ height: 10, trunk: 0.17, crown: 2.7, profile: 'cone', base: 0.05, fork: 1, limbs: 34, angle: [84, 52], lift: 0.1, gnarl: 0.5, subs: 5, cards: 1900, hang: 0 }),
    twig: { kind: 'broad', shape: 'holly', card: 0.42, leaf: 0.075, count: 25, spread: 55, droop: 0.05 },
    colours: { leaf: [0x1f3a1c, 0x294822, 0x385a2b, 0x547240], flower: 0xb02a22, wood: [0x4a4741, 0x9f9b92, 0xb6b2a8] } }),
  S({ id: 'dogwood', after: 'flowering dogwood (Cornus florida)', leaf: 'ash', evergreen: false, bark: 'blocky', noForest: true,
    form: F({ height: 7, trunk: 0.1, crown: 3.4, profile: 'flat', base: 0.25, fork: 0.3, limbs: 9, angle: [72, 48], lift: -0.05, gnarl: 1.1, subs: 7, cards: 1100, hang: 0 }),
    twig: { kind: 'broad', shape: 'elliptic', card: 0.46, leaf: 0.09, count: 19, spread: 55, opposite: true, droop: 0.2 },
    colours: { leaf: [0x3c5a26, 0x4c6d30, 0x62823d, 0x7f984f], autumn: [0x7a6a34, 0x9c4634, 0x8c2a30, 0x642433], spring: [0xd8d6c0, 0xeceade, 0xf4f2ea, 0xe4e2c8], wood: [0x2b2622, 0x7a7168, 0x8d857b] } }),
  S({ id: 'honeylocust', after: 'thornless honeylocust (Gleditsia triacanthos), the pavement tree with the thin shade', leaf: 'aspen', evergreen: false, bark: 'shallow', noForest: true,
    form: F({ height: 15, trunk: 0.23, crown: 5.6, profile: 'vase', base: 0.24, fork: 0.3, limbs: 10, angle: [58, 22], lift: 0.1, gnarl: 0.9, subs: 6, cards: 1500, hang: 0.25 }),
    twig: { kind: 'broad', shape: 'elliptic', card: 0.52, leaf: 0.034, count: 70, spread: 64, droop: 0.3 },
    colours: { leaf: [0x4a6a2a, 0x5c7f35, 0x759646, 0x90aa5a], autumn: [0x8a9438, 0xb3a339, 0xc9a93a, 0xb48c34], wood: [0x2c2825, 0x6f6962, 0x857e75] } }),
  S({ id: 'crape-myrtle', after: 'crape myrtle (Lagerstroemia indica)', leaf: 'ash', evergreen: false, bark: 'mottled', noForest: true,
    form: F({ height: 6.5, trunk: 0.075, crown: 2.5, profile: 'vase', base: 0.3, fork: 0.4, limbs: 14, angle: [36, 14], lift: 0.1, gnarl: 0.7, subs: 5, cards: 1500, stems: 4, flare: 0.15, buttress: 0 }),
    twig: { kind: 'broad', shape: 'elliptic', card: 0.42, leaf: 0.052, count: 32, spread: 56, droop: 0.15 },
    colours: { leaf: [0x35551f, 0x456a29, 0x5b8037, 0x76964a], autumn: [0x6f7a30, 0xa87a34, 0xb0552e, 0x93382a], wood: [0x5c4a3c, 0xb9a48c, 0xa58a70] } }),
  S({ id: 'redbud', after: 'eastern redbud (Cercis canadensis), sassafras, cherry', leaf: 'aspen', evergreen: false, bark: 'lenticel', noForest: true,
    form: F({ height: 7.5, trunk: 0.11, crown: 3.7, profile: 'vase', base: 0.26, fork: 0.26, limbs: 8, angle: [52, 28], gnarl: 1.2, subs: 6, cards: 1100 }),
    twig: { kind: 'broad', shape: 'heart', card: 0.5, leaf: 0.085, count: 19, spread: 62, droop: 0.5 },
    colours: { leaf: [0x40602a, 0x507334, 0x668842, 0x839f55], autumn: [0x8a8a38, 0xb79a39, 0xba9140, 0x89622f], spring: [0xb0588c, 0xc56a9f, 0xcf7aab, 0xa84c80], wood: [0x2c2723, 0x6e655c, 0x857c70] } }),
  S({ id: 'loblolly-pine', after: 'loblolly and shortleaf pine (Pinus taeda), white pine', leaf: 'pine', evergreen: true, bark: 'plated',
    form: F({ height: 26, trunk: 0.33, crown: 4.6, profile: 'open', base: 0.52, fork: 1, limbs: 26, angle: [82, 40], lift: 0.45, gnarl: 1.1, subs: 6, subLength: 0.42, cards: 1900, whorl: 4, stubs: 6, flare: 0.25, buttress: 0.1, hang: -0.1 }),
    twig: { kind: 'needles', card: 0.8, leaf: 0.19, count: 330, spread: 46 },
    colours: { leaf: [0x2c4520, 0x3a5628, 0x4e6c34, 0x7a7d3c], wood: [0x2e211a, 0x8f7462, 0xa57a5e] } }),
  S({ id: 'virginia-pine', after: 'Virginia and pitch pine (Pinus virginiana)', leaf: 'pine', evergreen: true, bark: 'plated',
    form: F({ height: 15, trunk: 0.18, crown: 3.4, profile: 'open', base: 0.34, fork: 1, limbs: 24, angle: [88, 48], lift: 0.25, gnarl: 1.9, subs: 6, subLength: 0.42, cards: 1700, whorl: 3, stubs: 14, flare: 0.25, buttress: 0.1, hang: -0.1 }),
    twig: { kind: 'needles', card: 0.6, leaf: 0.075, count: 420, spread: 55 },
    colours: { leaf: [0x34481f, 0x445a28, 0x5a6f34, 0x82803f], wood: [0x2f231c, 0x866b5a, 0x9c7156] } }),
  S({ id: 'red-cedar', after: 'eastern red cedar, juniper, arborvitae (Juniperus, Thuja)', leaf: 'pine', evergreen: true, bark: 'stringy', noForest: true,
    form: F({ height: 9, trunk: 0.14, crown: 1.75, profile: 'spire', base: 0.03, fork: 1, limbs: 46, angle: [52, 24], lift: 0.5, gnarl: 0.7, subs: 4, cards: 1700, hang: -0.2 }),
    twig: { kind: 'scales', card: 0.44, leaf: 0.01, count: 0 },
    colours: { leaf: [0x2a3a20, 0x384a28, 0x4a5d34, 0x6b6a3c], wood: [0x34261f, 0x8d7262, 0xa38a78] } }),
  S({ id: 'spruce', after: 'red, Norway, blue spruce (Picea)', leaf: 'pine', evergreen: true, bark: 'plated',
    form: F({ height: 20, trunk: 0.25, crown: 3.4, profile: 'spire', base: 0.06, fork: 1, limbs: 60, angle: [98, 60], lift: 0.12, gnarl: 0.4, subs: 6, subLength: 0.4, cards: 2600, whorl: 5, hang: 0.35, flare: 0.3 }),
    twig: { kind: 'needles', card: 0.7, leaf: 0.026, count: 620, spread: 62 },
    colours: { leaf: [0x23391f, 0x2f4727, 0x415a33, 0x5d7146], wood: [0x2c241e, 0x7b6a5d, 0x8e7565] } }),
  S({ id: 'fir', after: 'balsam, white, grand fir (Abies)', leaf: 'pine', evergreen: true, bark: 'smooth',
    form: F({ height: 19, trunk: 0.22, crown: 2.7, profile: 'spire', base: 0.05, fork: 1, limbs: 64, angle: [86, 50], lift: 0.2, gnarl: 0.3, subs: 6, subLength: 0.4, cards: 2500, whorl: 5, hang: 0 }),
    twig: { kind: 'needles', card: 0.62, leaf: 0.028, count: 560, spread: 74 },
    colours: { leaf: [0x243d25, 0x31502f, 0x44643b, 0x62794c], wood: [0x413b35, 0x8b857c, 0x9d978d] } }),
  S({ id: 'douglas-fir', after: 'Douglas-fir (Pseudotsuga menziesii)', leaf: 'pine', evergreen: true, bark: 'furrowed',
    form: F({ height: 38, trunk: 0.52, crown: 4.8, profile: 'cone', base: 0.32, fork: 1, limbs: 66, angle: [92, 48], lift: 0.22, gnarl: 0.6, subs: 6, cards: 3000, whorl: 4, hang: 0.45, stubs: 10 }),
    twig: { kind: 'needles', card: 0.84, leaf: 0.032, count: 620, spread: 66 },
    colours: { leaf: [0x253c22, 0x33502c, 0x476439, 0x667b49], wood: [0x2b211b, 0x7d6554, 0x92705a] } }),
  S({ id: 'hemlock', after: 'eastern and western hemlock (Tsuga)', leaf: 'pine', evergreen: true, bark: 'furrowed',
    form: F({ height: 22, trunk: 0.32, crown: 4.6, profile: 'cone', base: 0.08, fork: 1, limbs: 54, angle: [92, 52], lift: -0.35, gnarl: 0.7, subs: 7, cards: 3000, hang: 0.6 }),
    twig: { kind: 'needles', card: 0.72, leaf: 0.02, count: 640, spread: 72 },
    colours: { leaf: [0x263d22, 0x34502c, 0x486539, 0x68804c], wood: [0x2c221c, 0x74604f, 0x876b57] } }),
  S({ id: 'redwood', after: 'coast redwood, bald cypress (Sequoia, Taxodium)', leaf: 'pine', evergreen: true, bark: 'stringy',
    form: F({ height: 55, trunk: 1.25, crown: 5.6, profile: 'column', base: 0.45, fork: 1, limbs: 60, angle: [98, 62], lift: 0.05, gnarl: 0.7, subs: 6, cards: 3000, hang: 0.3, flare: 0.6, buttress: 0.5, stubs: 10 }),
    twig: { kind: 'needles', card: 1.0, leaf: 0.034, count: 560, spread: 68 },
    colours: { leaf: [0x2a4022, 0x37512b, 0x4a6637, 0x687c46], wood: [0x33211a, 0x8f5e47, 0xa07a64] } }),
  S({ id: 'larch', after: 'tamarack, western larch (Larix)', leaf: 'aspen', evergreen: false, bark: 'plated',
    form: F({ height: 19, trunk: 0.22, crown: 3, profile: 'cone', base: 0.14, fork: 1, limbs: 42, angle: [92, 56], lift: 0.15, gnarl: 0.6, subs: 6, cards: 1900, hang: 0.3 }),
    twig: { kind: 'needles', card: 0.62, leaf: 0.034, count: 460, spread: 70 },
    colours: { leaf: [0x54722f, 0x66853a, 0x7d9a49, 0x98ad5e], autumn: [0xa09236, 0xc7a236, 0xcf9f36, 0xa87a2e], wood: [0x33261f, 0x84705f, 0x96725a] } }),
  S({ id: 'sabal-palm', after: 'cabbage palm (Sabal palmetto), Mexican fan palm (Washingtonia)', leaf: 'live', evergreen: true, bark: 'ringed', noForest: true,
    form: F({ height: 11, trunk: 0.19, crown: 2.6, profile: 'round', base: 0.8, fork: 1, limbs: 0, gnarl: 0.5, cards: 64, palm: true, hang: 2.4 }),
    twig: { kind: 'fan', card: 2.6, leaf: 1, count: 46 },
    colours: { leaf: [0x3c5428, 0x4c6731, 0x65803f, 0x9a9355], wood: [0x3a322a, 0x958a7a, 0xa89a86] } }),
  S({ id: 'feather-palm', after: 'coconut, queen, date palm (Cocos, Syagrus, Phoenix)', leaf: 'live', evergreen: true, bark: 'ringed', noForest: true,
    form: F({ height: 12, trunk: 0.17, crown: 4.4, profile: 'round', base: 0.78, fork: 1, limbs: 0, gnarl: 1.1, cards: 40, palm: true, hang: 1.75 }),
    twig: { kind: 'pinnate', shape: 'lanceolate', card: 4.6, leaf: 0.8, count: 84 },
    colours: { leaf: [0x3f5c29, 0x507034, 0x6b8a43, 0x98974f], wood: [0x453d34, 0xa09688, 0xb2a797] } }),
]

export const BY_ID = new Map(SPECIES.map((s) => [s.id, s]))

/** The same tree grown up in a stand: clear stem, high narrow crown, limbs reaching for the light. */
export function forestForm(f: TreeForm): TreeForm {
  const conifer = f.fork >= 1
  return {
    ...f,
    height: f.height * 1.12,
    trunk: f.trunk * 0.74,
    base: Math.max(f.base, Math.min(0.62, f.base + (conifer ? 0.2 : 0.3))),
    crown: f.crown * (conifer ? 0.82 : 0.56),
    fork: conifer ? 1 : Math.max(f.fork, 0.62),
    limbs: Math.round(f.limbs * (conifer ? 0.8 : 1)),
    angle: [f.angle[0] * 0.82, f.angle[1] * 0.9],
    gnarl: f.gnarl * 0.55,
    lift: f.lift + 0.25,
    cards: Math.round(f.cards * 0.62),
    stubs: (f.stubs ?? 0) + 5,
  }
}
