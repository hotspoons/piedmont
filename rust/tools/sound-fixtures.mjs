// What the web game's sound code says, for the Rust engine to say too: crates/sound/src/slots.txt (slot and family) and
// crates/sound/tests/fixtures/sheet.json (facts in, sounds out). Run it after a change to src/game/audio, enginerecipe.ts
// or riding.ts:  node rust/tools/sound-fixtures.mjs
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'
const here = (p) => fileURLToPath(new URL(p, import.meta.url))
const outfile = `${tmpdir()}/piedmont-sound-twin.mjs`
// (of the simulator only its gearbox: the rest is for a page)
const gearbox = { name: 'gearbox', setup(b) { b.onResolve({ filter: /^@apex\/enginesim$/ }, () => ({ path: here('../../node_modules/@apex/enginesim/src/Drivetrain.ts') })) } }
await build({ bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error', plugins: [gearbox], stdin: { resolveDir: here('../../apps/game/src'), loader: 'ts', contents: `
export { SLOTS } from './game/audio/slots'
export * as tyres from './game/audio/tyres'
export * as ride from './game/audio/ride'
export * as place from './game/audio/surroundings'
export * as feet from './game/audio/feet'
export * as recipe from './game/vehicle/enginerecipe'
export { RidingEngine } from './game/vehicle/riding'
export { Drivetrain } from '@apex/enginesim'
` } })
const T = await import(pathToFileURL(outfile).href)
const root = new URL('../crates/sound/', import.meta.url)
writeFileSync(new URL('src/slots.txt', root), Object.entries(T.SLOTS).map(([k, v]) => `${k} ${v[0]}\n`).join(''))
let s = 7
const r = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648 }
const of = (l) => l[Math.floor(r() * l.length)], between = (a, b) => a + (b - a) * r()
const out = { tyres: [], slips: [], ride: [], bumps: [], place: [], recipes: [], gears: [], riding: [] }
const grounds = ['asphalt', 'gravel', 'grass', 'dirt']
for (let i = 0; i < 300; i++) {
  const f = { speed: between(-10, 50), slide: r() < 0.4 ? 0 : between(-12, 12), slip: between(0, 1.2), spin: r() < 0.5 ? 0 : r(), lock: r() < 0.5 ? 0 : r(), down: of([0, 0.25, 0.5, 1, 1, 1]), ground: of(['asphalt', ...grounds]), wet: r() < 0.5 ? 0 : r(), tonnes: between(0.2, 18), held: between(0, 3) }
  const m = T.tyres.mixTyres(f, { on: 0.12, full: 0.85, min: 2.5 }, T.tyres.tyreMix())
  out.tyres.push([f, [...m.gains], m.much, m.rate])
}
{ const e = new T.tyres.TyreEvents(); let much = 0
  for (let i = 0; i < 1000; i++) { much = r() < 0.03 ? r() : much * 0.97; const paved = r() < 0.95, landed = r() < 0.005; out.slips.push([much, paved, landed, e.tick(1 / 60, much, paved, landed)]) } }
const kinds = ['car', 'pedal', 'board', 'rotor', 'drone', 'saucer', 'wing', 'flap', 'boat', 'paddle', 'body']
const ride = (kind) => ({ kind, speed: between(-6, 45), air: between(0, 90), down: of([0, 0.5, 1, 1]), ground: of(grounds), wet: r(), tonnes: between(0.004, 14), effort: r() < 0.3 ? 0 : r(), brake: r() < 0.5 ? 0 : r(), scrape: r(), phase: r(), parked: r() < 0.2, climb: between(-40, 5), landed: false, at: { x: 0, y: 0, z: 0 }, sounds: null })
for (let i = 0; i < 220; i++) { const f = ride(kinds[i % 11]), m = T.ride.mixRide(f, T.ride.rideMix()); out.ride.push([f, [...m.gain], [...m.rate]]) }
for (const k of ['car', 'pedal', 'flap', 'boat']) {
  const e = new T.ride.RideEvents(), f = ride(k)
  f.tonnes = k === 'car' ? 7 : 0.2; f.climb = 0; f.down = 1
  for (let i = 0; i < 300; i++) {
    f.speed = Math.abs(20 * Math.sin(i / 90)) - (i % 200 > 185 ? 3 : 0); f.brake = i % 90 > 60 ? 0.6 : 0; f.climb += between(-0.6, 0.6); if (r() < 0.05) f.climb = between(-3, 3)
    f.down = i % 150 > 125 ? 0 : 1; f.phase = (i / 40) % 1; f.effort = 0.5; f.parked = false; f.scrape = r()
    const v = e.tick(1 / 60, f, () => 0.2)
    out.bumps.push([k, { ...f }, v ? [v.slot, v.gain, v.rate] : null])
  }
}
for (let i = 0; i < 160; i++) {
  const f = { hour: between(0, 24), sun: between(-40, 70), season: of(['winter', 'spring', 'summer', 'autumn']), temperature: between(-8, 34), wind: between(0, 22), rain: r() < 0.5 ? 0 : between(0, 25), leaf: r(), up: r() < 0.6 ? 2 : between(0, 900), inside: of([0, 0, 1]), trees: r(), built: r(), tall: r(), highway: between(5, 2000), pond: between(5, 400), sea: between(5, 900), people: Math.floor(between(0, 30)), rails: r() < 0.3 }
  const m = T.place.mixSurroundings(f, T.place.placeMix())
  out.place.push([f, [...m.level], [...m.strength], [...m.rate]])
}
const lib = new URL('../../apps/game/src/game/vehicles/library/', import.meta.url)
for (const f of readdirSync(lib)) { const d = JSON.parse(readFileSync(new URL(f, lib), 'utf8')); if (d.sounds?.recipe) out.recipes.push([d.sounds.recipe, T.recipe.engineScript(d.sounds.recipe)]) }
const base = { cylinders: 4, bore_mm: 80, stroke_mm: 80, idle_rpm: 800, redline_rpm: 6500 }
for (const x of [{ layout: 'radial', cylinders: 9 }, { layout: 'inline', cylinders: 2, strokes: 2, exhaust: 'each', muffler: 'open' }, { layout: 'v', cylinders: 8, banks: [0, 1, 0, 1, 1, 0, 1, 0], muffler: 'sharp', cam_deg: 250, rough: 0.6 }, { layout: 'flat', cylinders: 6, header_m: 0.8, rod_mm: 150 }, { layout: 'v', cylinders: 12, bank_deg: 60, muffler: 'quiet' }]) { const q = { ...base, ...x }; out.recipes.push([q, T.recipe.engineScript(q)]) }
{ const spec = { gearRatios: [3.9, 2.35, 1.62, 1.24, 1.0, 0.82], finalDrive: 1.3939, tyreRadius: 0.34, idleRpm: 850, redlineRpm: 7000, shiftUpRpm: 6500, shiftDownRpm: 2200, shiftSeconds: 0.18 }, d = new T.Drivetrain(spec)
  for (let i = 0; i < 900; i++) { const v = 75 * Math.sin(i / 290) ** 2, t = i % 300 > 200 ? 0 : 0.8; d.update(v, t, 1 / 60); out.gears.push([v, t, d.gear, d.rpm, d.pedal]) } }
for (const how of ['wheels', 'boat', 'wing', 'rotor']) { const e = new T.RidingEngine(); for (let i = 0; i < 300; i++) { const l = { how, speed: 30 * Math.sin(i / 95) ** 2, top: 34, effort: i % 100 > 70 ? 0 : 0.9, free: i % 140 > 130, parked: i < 20 }; e.tick(1 / 60, l, 900, 7000); out.riding.push([l, e.rpm, e.pedal]) } }
const dir = new URL('tests/fixtures/', root)
mkdirSync(dir, { recursive: true })
writeFileSync(new URL('sheet.json', dir), JSON.stringify(out, (_, v) => (typeof v === 'number' ? +v.toPrecision(8) : v)))
console.log(Object.entries(out).map(([k, v]) => `${k} ${v.length}`).join(', '))
