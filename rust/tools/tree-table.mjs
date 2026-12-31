// node rust/tools/tree-table.mjs : the web game's trees as a table in Rust (crates/view/src/trees/species.rs), and what its
// own generator grows out of some of them (crates/view/tests/fixtures/trees.txt)
import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const src = new URL('../../apps/game/src/flora/', import.meta.url).pathname, outfile = join(tmpdir(), 'piedmont-trees.mjs'), to = new URL('../crates/view/', import.meta.url).pathname
await build({ stdin: { contents: `export { SPECIES, forestForm } from './catalog'; export { growPlant } from './treegen'; export { LEAF_OUTLINE } from './leafshapes'; export { regionFor } from './mix'; export { rampFor, leafTone } from './palette'; export { plantHash } from './lodmath'; export { chooseKind, yawOf, wideOf } from './choose'; export { treeX, treeY, treeH } from './lattice'`, resolveDir: src, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error' })
const T = await import(pathToFileURL(outfile).href)

const f = (v) => { const s = String(+(+v).toFixed(5)); return /[.e]/.test(s) ? s : s + '.0' }
const list = (v, g) => `&[${v.map(g).join(', ')}]`, hex = (v) => '0x' + v.toString(16).padStart(6, '0')
const ramp = (r) => r ? `Some([${r.map(hex).join(', ')}])` : 'None'
const shapes = Object.keys(T.LEAF_OUTLINE)
const barks = [...new Set(T.SPECIES.map((s) => s.bark))]
const cap = (s) => s[0].toUpperCase() + s.slice(1)
const profiles = ['dome', 'round', 'cone', 'spire', 'vase', 'column', 'flat', 'open']
let o = `//! Made by tools/tree-table.mjs out of catalog.ts, leafshapes.ts and mix.ts of the web game. Not to be changed by hand.
use super::{Bark, Form, Profile, Region, Species, Twig};
/// half of a leaf's outline each: across and along
pub const OUTLINES: [&[[f32; 2]]; ${shapes.length}] = [
${shapes.map((s) => `    /* ${s} */ ${list(T.LEAF_OUTLINE[s], (p) => `[${f(p[0])}, ${f(p[1])}]`)},`).join('\n')}
];
/// outlines that are bent round their points, and those whose veins spread from the foot
pub const ROUNDED: [usize; 4] = [${['whiteoak', 'tulip', 'heart', 'fan'].map((s) => shapes.indexOf(s)).join(', ')}];
pub const PALMATE: [usize; 5] = [${['maple', 'sweetgum', 'sycamore', 'fan', 'heart'].map((s) => shapes.indexOf(s)).join(', ')}];
pub const LANCEOLATE: usize = ${shapes.indexOf('lanceolate')};
pub const BARKS: [Bark; ${barks.length}] = [${barks.map((b) => `Bark::${cap(b)}`).join(', ')}];
pub const SPECIES: [Species; ${T.SPECIES.length}] = [
`
for (const s of T.SPECIES) {
  const g = s.form, t = s.twig, c = s.colours
  o += `    Species { id: "${s.id}", evergreen: ${s.evergreen}, bark: Bark::${cap(s.bark)}, forest: ${!s.noForest},
        form: Form { height: ${f(g.height)}, trunk: ${f(g.trunk)}, base: ${f(g.base)}, crown: ${f(g.crown)}, profile: Profile::${cap(g.profile)}, fork: ${f(g.fork)}, limbs: ${f(g.limbs)}, angle: [${f(g.angle[0])}, ${f(g.angle[1])}], lift: ${f(g.lift)}, gnarl: ${f(g.gnarl)}, subs: ${f(g.subs)}, sub_length: ${f(g.subLength)}, twigs: ${f(g.twigs ?? 5)}, cards: ${f(g.cards)}, hang: ${f(g.hang ?? 0)}, flare: ${f(g.flare ?? 0.5)}, buttress: ${f(g.buttress ?? 0.4)}, stems: ${g.stems ?? 1}, whorl: ${g.whorl ?? 0}, palm: ${!!g.palm}, stubs: ${g.stubs ?? 0} },
        twig: Twig { kind: super::TwigKind::${cap(t.kind)}, shape: ${shapes.indexOf(t.shape ?? 'ovate')}, card: ${f(t.card)}, leaf: ${f(t.leaf)}, count: ${f(t.count)}, spread: ${f(t.spread ?? (t.kind === 'needles' ? 40 : 55))}, opposite: ${!!t.opposite}, droop: ${f(t.droop ?? 0.2)} },
        ramp: [${c.leaf.map(hex).join(', ')}], autumn: ${ramp(c.autumn)}, spring: ${ramp(c.spring)}, flower: ${c.flower === undefined ? 'None' : `Some(${hex(c.flower)})`}, wood: [${c.wood.map(hex).join(', ')}] },
`
}
const mix = (m) => `&[${m.map(([id, w]) => { const i = T.SPECIES.findIndex((s) => s.id === id); if (i < 0) throw new Error(id); return `(${i}, ${f(w)})` }).join(', ')}]`
const at = [[39, -76.7], [28, -81], [34, -84], [44, -72], [46, -122], [37, -122], [40, -110]]
o += `];
/// by where a place is: \`region\` in mod.rs says which
pub const REGIONS: [Region; ${at.length}] = [
${at.map(([lat, lon]) => { const r = T.regionFor({ lat, lon }); return `    /* ${r.name} */ Region { forest: ${mix(r.forest)}, street: ${mix(r.street)}, small: ${mix(r.small)} },` }).join('\n')}
];
`
writeFileSync(join(to, 'src/trees/species.rs'), o)

// what grows: corners of leaves and wood, how high and wide, and sums over both that would show a limb out of place
const out = []
for (const id of ['white-oak', 'loblolly-pine', 'zelkova', 'river-birch', 'red-cedar', 'dogwood']) for (const forest of [false, true]) {
  const s = T.SPECIES.find((k) => k.id === id)
  if (forest && s.noForest) continue
  const p = T.growPlant(forest ? T.forestForm(s.form) : s.form, s.twig.card, 7, 1, 0.4)
  const sum = (g, n, k) => { const a = g.getAttribute(n), v = Array(k).fill(0); for (let i = 0; i < a.count; i++) for (let j = 0; j < k; j++) v[j] += a.array[i * a.itemSize + j]; return v }
  out.push([id, +forest, p.cards, p.leaves.getAttribute('position').count, p.wood.getAttribute('position').count, p.castStart, p.height, p.radius, ...sum(p.leaves, 'position', 3), ...sum(p.leaves, 'normal', 3), ...sum(p.leaves, 'aPlant', 4), ...sum(p.wood, 'position', 3), ...sum(p.wood, 'normal', 3), ...sum(p.wood, 'aPlant', 3)].map((v) => typeof v === 'number' ? +v.toFixed(3) : v).join(' '))
}
writeFileSync(join(to, 'tests/fixtures/trees.txt'), out.join('\n') + '\n')
console.log(`${T.SPECIES.length} species, ${out.length} grown`)
