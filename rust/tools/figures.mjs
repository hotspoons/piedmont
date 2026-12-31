// node rust/tools/figures.mjs : the web game's own people, animals, bicycles, boats and aircraft (game/modes/figures.ts), written down for
// crates/view/src/figures/figures.bin: their shapes, how one part hangs on another, and how they move, sampled from their own `pose`.
import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const src = new URL('../../apps/game/src/game/modes/', import.meta.url).pathname, outfile = join(tmpdir(), 'piedmont-figures.mjs')
await build({ stdin: { contents: `export { FIGURES } from './figures'; export { modeState } from './motion'; export { fightPose } from '../npc/poses'; export { fighter, RULES } from '../npc/fight'; export * as THREE from 'three'`, resolveDir: src, loader: 'ts' }, bundle: true, format: 'esm', platform: 'neutral', mainFields: ['module', 'main'], outfile, logLevel: 'error' })
const { FIGURES, modeState, fightPose, fighter, RULES, THREE } = await import(pathToFileURL(outfile).href)

/** what a part moves by: strides, metres gone or seconds, and how many of them make a round; and how fast it is when it goes, and when it hurries, m/s */
const BY = {
  person: ['phase', 1, 1.5, 5], horse: ['phase', 1, 1.8, 11], deer: ['phase', 1, 1.4, 10], fox: ['phase', 1, 0.9, 6], bird: ['phase', 1, 9, 14], winged: ['phase', 1, 1.5, 12], ornithopter: ['phase', 1, 9, 15],
  bicycle: ['metres', 0, 5, 9], tricycle: ['metres', 0, 3, 5], motorcycle: ['metres', 2, 12, 30], atv: ['metres', 2, 8, 18], scooter: ['seconds', 0.8, 4, 6], skateboard: ['seconds', 1 / 1.05, 4, 6], skates: ['seconds', 1.25, 4, 7],
  rowboat: ['phase', 1, 1.5, 2.5], kayak: ['phase', 1, 1.5, 2.5], jetski: ['seconds', 1, 8, 20], motorboat: ['seconds', 1, 6, 16], helicopter: ['seconds', 1, 20, 40], plane: ['seconds', 1, 40, 60], jet: ['seconds', 1, 120, 250], drone: ['seconds', 1, 6, 14], ufo: ['seconds', 1, 20, 60],
}
const FLIES = new Set(['bird', 'winged', 'ornithopter', 'helicopter', 'plane', 'jet', 'drone', 'ufo']), FRAMES = 16, ROTORS = new Set(['helicopter', 'plane', 'drone', 'motorboat', 'ufo'])
const SLOT = [[0x2f5d8c, 1], [0x2b3444, 2], [0xb98463, 3], [0x2a1d15, 4]].map(([c, s]) => [new THREE.Color(c), s])
const meshes = [], known = new Map(), out = []

/** a mesh once, however many figures have it; the person's own colours are places for somebody's own */
function mesh(o, person, tints) {
  const g = o.geometry, p = g.getAttribute('position'), n = g.getAttribute('normal'), c = g.getAttribute('color'), m = o.material
  if (m.transparent) return -1
  const own = new THREE.Color(m.color), corners = new Map(), list = [], idx = [], count = g.index ? g.index.count : p.count
  const finish = [Math.round((m.roughness ?? 1) * 255), Math.round((m.metalness ?? 0) * 255), m.isMeshBasicMaterial ? 255 : 0]
  const shape = [], colours = []
  for (let k = 0; k < count; k++) {
    const i = g.index ? g.index.getX(k) : k
    let rgb = c ? [c.getX(i) * own.r, c.getY(i) * own.g, c.getZ(i) * own.b] : [own.r, own.g, own.b], slot = 0
    if (person) for (const [q, s] of SLOT) if (Math.abs(q.r - rgb[0]) + Math.abs(q.g - rgb[1]) + Math.abs(q.b - rgb[2]) < 0.004) { slot = s; rgb = [1, 1, 1] }
    const at = [p.getX(i), p.getY(i), p.getZ(i)], key = [...at.map((v) => v.toFixed(5)), n.getX(i).toFixed(2), n.getY(i).toFixed(2), n.getZ(i).toFixed(2), ...rgb.map((v) => v.toFixed(3)), slot].join()
    shape.push(...at.map((v) => v.toFixed(4))); colours.push(rgb)
    let v = corners.get(key)
    if (v === undefined) { v = list.length; corners.set(key, v); list.push({ at, n: [n.getX(i), n.getY(i), n.getZ(i)], rgb, slot }) }
    idx.push(v)
  }
  const like = shape.join()
  const old = known.get(like)
  if (old) {
    // somebody else in the same clothes of another colour
    if (old.slots.some((s) => s)) { old.slots.forEach((s, k) => { if (s) tints[s - 1] = colours[k] }); return old.i }
    const same = old.colours.every((a, k) => a.every((v, j) => Math.abs(v - colours[k][j]) < 0.004))
    if (same) return old.i
  }
  const i = meshes.length
  meshes.push({ list, idx, finish })
  if (!old) known.set(like, { i, slots: idx.map((v) => list[v].slot), colours })
  return i
}

for (const name of ['person', ...Object.keys(FIGURES).filter((k) => k !== 'person')]) {
  const [by, round0, slow, fast] = BY[name], f = FIGURES[name](), nodes = []
  f.root.traverse((o) => nodes.push(o))
  const plain = [[0.0284, 0.1095, 0.2623], [0.0242, 0.0343, 0.0578], [0.485, 0.2307, 0.1248], [0.0232, 0.0123, 0.0075]], tints = [...plain]
  const parts = nodes.map((o) => (o.isMesh ? mesh(o, name === 'person', tints) : -1))
  const air = FLIES.has(name)
  let t = 0
  const state = (o) => ({ ...modeState({ x: 0, y: 0, z: 0 }, 0), grounded: true, ...o })
  const read = () => nodes.map((o) => { o.updateMatrix(); return { q: o.quaternion.toArray(), p: o.position.toArray(), v: o.visible, s: o.scale.toArray() } })
  const settle = (s, dt = 0.05, n = 80) => { for (let i = 0; i < n; i++) f.pose(s, dt, (t += dt)) }
  const go = (speed, effort, more = {}) => state({ speed, vel: { x: speed, y: 0, z: 0 }, effort, lever: 0.8, grounded: !air, ...more })
  // the parts that roll with the metres gone, and those that turn by themselves
  const roll = nodes.map(() => 0), turn = nodes.map(() => null)
  const a = go(slow, 0); a.phase = 0; settle(a); const r0 = nodes.map((o) => o.rotation.z)
  a.phase = 0.01; f.pose(a, 1e-9, t); const r1 = nodes.map((o) => o.rotation.z)
  a.phase = 50; f.pose(a, 1e-9, t); const r2 = nodes.map((o) => o.rotation.z)
  if (by !== 'phase') nodes.forEach((o, i) => { const k = (r1[i] - r0[i]) / 0.01; if (Math.abs(k) > 0.5 && Math.abs(r2[i] - r0[i] - k * 50) < 0.05) roll[i] = k })
  const spins = (s) => { settle(s, 0.05, 200); const p = nodes.map((o) => o.rotation.toArray().slice(0, 3)); f.pose(s, 1e-3, t); return nodes.map((o, i) => o.rotation.toArray().slice(0, 3).map((v, k) => (v - p[i][k]) / 1e-3)) }
  const idle = spins(state({ lever: 0 })), busy = spins(go(slow, 0.6))
  nodes.forEach((o, i) => { const k = [0, 1, 2].find((k) => Math.abs(busy[i][k]) > 9 && !roll[i]); if (k !== undefined && ROTORS.has(name)) turn[i] = [k, idle[i][k], busy[i][k]] })
  const bare = () => nodes.forEach((o, i) => { if (roll[i]) o.rotation.z = 0; if (turn[i]) { const r = o.rotation.toArray(); r[turn[i][0]] = 0; o.rotation.set(r[0], r[1], r[2]) } })
  const frame = () => { bare(); return read() }
  const round = round0 || (() => { // how far a bicycle goes to a turn of its cranks
    const s = go(slow, 0.6); let d = 0; settle(s); return name === 'tricycle' ? -2.5 * 2 * Math.PI / Math.min(...roll) : -2.5 * 2 * Math.PI / Math.min(...roll) })()
  const cycle = (speed, effort, more = {}) => {
    const s = go(speed, effort, more), frames = []
    settle(s)
    const steps = 32, dt = by === 'seconds' ? round / FRAMES / steps : 0.02
    const seconds = by === 'seconds'
    for (let k = 0; k < FRAMES; k++) {
      // (a slow follower needs a while at every place)
      if (seconds) { frames.push(null); f.pose(s, 1e-9, t); frames[k] = frame(); for (let i = 0; i < steps; i++) f.pose(s, dt, (t += dt)) }
      else { const want = (k / FRAMES) * round; for (let i = 0; i < 12; i++) { s.phase += (i ? 0 : want - (s.phase % round)); f.pose(s, i ? 0.05 : 1e-9, t) } frames.push(frame()) }
    }
    return frames
  }
  settle(state({ lever: 0 })); const rest = frame()
  f.rider?.(false); settle(state({ lever: 0 }), 0.05, 4); const empty = frame(); f.rider?.(true)
  const sets = [cycle(slow, 0.5), cycle(fast, 1)]
  const one = (s) => { settle(s); return [frame()] }
  const lean = (k) => { const s = go(slow, 0); settle(s); const p = frame(); s.steer = k; settle(s); const q = frame(); return p.map((n, i) => new THREE.Quaternion(...n.q).invert().multiply(new THREE.Quaternion(...q[i].q)).toArray()) }
  const [left, right] = [lean(-0.5), lean(0.5)]
  const up = one(state({ speed: slow, grounded: air, vel: { x: slow, y: 0, z: 0 }, effort: 0.3 }))[0]
  const wet = (() => { const s = state({ wet: true, speed: 0.6, effort: 0.5 }), frames = []; settle(s); const per = 2 * Math.PI / (name === 'person' ? 3.6 : 5); for (let k = 0; k < FRAMES; k++) { f.pose(s, 1e-9, (k / FRAMES) * per); frames.push(frame()) } return frames })()
  // what a blow does to somebody (npc/poses.ts), in the order of `Pose` in engine/src/fight.rs: on their guard, reeling, flat on the ground, on a knee, ducking, and the blows themselves
  const blows = name !== 'person' ? [] : [['ready', 0, 1], ['down', 0, RULES.down], ['down', 1, RULES.down], ['up', RULES.up / 2, RULES.up], ['dodge', RULES.dodge.time / 2, RULES.dodge.time],
    // drawn back and thrown: a jab, a cross and a kick, and the heavy one
    ...[['light', 0], ['light', 1], ['light', 2], ['heavy', 0]].flatMap(([act, chain]) => [0.62, 1].map((w) => [act, RULES[act].wind * w, 1, chain]))].map(([act, at, lasts, chain = 0]) => { f.person.set(fightPose({ ...fighter(), act, t: at, lasts, chain }, RULES, true).pose); return frame() })
  const far = (a, b) => a.some((v, i) => Math.abs(v - b[i]) > 2e-3)
  // an animal with its mouth at so many heights over the ground, up to `reach`; which of its parts do that on top of how they go; and their shares of a turn to a side and of a mouthful
  const reach = { horse: 2.4, deer: 1.6, fox: 1, bird: 0.45 }[name], HEADS = 13
  const beast = reach && (() => {
    // (all of them at one moment: a tail sways by itself)
    const since = t
    const at = (o, mouth) => { t = since; const s = state(o); s.phase = o.phase ?? 0; settle(s, 0.05, 40); if (mouth) s.mouth = { k: 1, yaw: 0, chew: 0, ...mouth }; f.pose(s, 1e-9, t); return { all: frame(), y: nodes.map((n) => n.rotation.y), z: nodes.map((n) => n.rotation.z) } }
    const still = { lever: 0 }, goes = { speed: slow * 0.5, effort: 0.35, phase: 0.2 }, turned = (a, b, i) => new THREE.Quaternion(...a.all[i].q).invert().multiply(new THREE.Quaternion(...b.all[i].q)).toArray()
    const bare = at(still), low = at(still, { y: 0 }), walk = at(goes), walks = at(goes, { y: 0 }), side = at(still, { y: 0, yaw: 0.5 }), chews = at(still, { y: 0, chew: 1 }), all = Array.from({ length: HEADS }, (_, k) => at(still, { y: (k / (HEADS - 1)) * reach }))
    const off = (a, b) => a.reduce((n, v, i) => n + Math.abs(v - b[i]), 0)
    return nodes.map((o, i) => {
      if (!all.some((a) => far(a.all[i].q, bare.all[i].q) || far(a.all[i].p, bare.all[i].p))) return {}
      const adds = off(turned(bare, low, i), turned(walk, walks, i)) < off(low.all[i].q, walks.all[i].q) - 1e-3
      const n = { bite: all.map((a) => [...(adds ? turned(bare, a, i) : a.all[i].q), ...a.all[i].p]) }, aside = (low.y[i] - side.y[i]) / 0.5, chew = chews.z[i] - low.z[i]
      if (adds) n.adds = true
      if (Math.abs(aside) > 0.01) n.aside = +aside.toFixed(3)
      if (Math.abs(chew) > 1e-3) n.chew = +chew.toFixed(4)
      return n
    })
  })()
  const shown = nodes.map((o, i) => { if (parts[i] < 0) return true; for (let n = i; n >= 0; n = nodes.indexOf(nodes[n].parent)) if (!rest[n].v && !sets[0][0][n].v) return false; return true })
  const num = (v) => v.map((x) => +x.toFixed(4))
  out.push({ name, by, round: +round.toFixed(4), slow, fast, ...(reach ? { reach } : {}), tints: (name === 'person' ? plain : tints).map(num), nodes: nodes.map((o, i) => {
    const n = { up: nodes.indexOf(o.parent), p: num(rest[i].p), q: num(rest[i].q) }
    if (far(rest[i].s, [1, 1, 1])) n.s = num(rest[i].s)
    if (parts[i] >= 0 && shown[i]) n.mesh = parts[i]
    if (!empty[i].v && rest[i].v) n.rider = true
    if (roll[i]) n.roll = +roll[i].toFixed(4)
    // (an aircraft's wheels, which go up behind it: flat once it has flown a while)
    if (air && sets[0][0][i].s[1] < 0.02 && rest[i].s[1] > 0.98) n.folds = true
    // (an arm of whoever is on it, and the forearm: left, right)
    const who = f.person ?? f.aboard
    if (who) { const a = [who.arm[0], who.fore[0], who.arm[1], who.fore[1]].indexOf(o); if (a >= 0) n.arm = a + 1 }
    if (turn[i]) n.turn = [turn[i][0], +turn[i][1].toFixed(2), +turn[i][2].toFixed(2)]
    sets.concat([wet]).forEach((s, k) => { if (s.some((fr) => far(fr[i].q, rest[i].q) || far(fr[i].p, rest[i].p))) n[['go', 'run', 'swim'][k]] = s.map((fr) => num([...fr[i].q, ...fr[i].p])) })
    if (far(up[i].q, rest[i].q) || far(up[i].p, rest[i].p)) n.air = num([...up[i].q, ...up[i].p])
    if (blows.some((fr) => far(fr[i].q, rest[i].q) || far(fr[i].p, rest[i].p))) n.blow = blows.map((fr) => num([...fr[i].q, ...fr[i].p]))
    if (far(left[i], [0, 0, 0, 1]) || far(right[i], [0, 0, 0, 1])) n.steer = [num(left[i]), num(right[i])]
    if (beast) { const b = beast[i]; Object.assign(n, b); if (b.bite) n.bite = b.bite.map(num) }
    return n
  }) })
}

/* the file: how long the words are, the words, then every corner, then every mesh's corners in threes */
const total = meshes.reduce((a, m) => a + m.list.length, 0), many = meshes.reduce((a, m) => a + m.idx.length, 0)
let first = 0, from = 0
const words = Buffer.from(JSON.stringify({ corners: total, meshes: meshes.map((m) => { const w = Math.max(...m.list.flatMap((c) => c.at.map(Math.abs))); const o = [first, m.list.length, from, m.idx.length, +(w * 1.0001).toFixed(5), ...m.finish]; first += m.list.length; from += m.idx.length; return o }), figures: out }))
const pad = Buffer.alloc((4 - (words.length % 4)) % 4, 32), data = Buffer.alloc(total * 14 + many * 2)
let o = 0
const byte = (v) => Math.round(Math.min(1, Math.max(0, v)) * 255)
for (const m of meshes) { const w = +(Math.max(...m.list.flatMap((c) => c.at.map(Math.abs))) * 1.0001).toFixed(5); for (const c of m.list) { for (const v of c.at) { data.writeInt16LE(Math.round((v / w) * 32767), o); o += 2 } for (const v of c.n) data.writeInt8(Math.round(Math.min(1, Math.max(-1, v)) * 127), o++); for (const v of c.rgb) data.writeUInt8(byte(Math.sqrt(v)), o++); data.writeUInt8(c.slot, o++); data.writeUInt8(0, o++) } }
for (const m of meshes) for (const v of m.idx) { data.writeUInt16LE(v, o); o += 2 }
const head = Buffer.alloc(4); head.writeUInt32LE(words.length + pad.length)
writeFileSync(new URL('../crates/view/src/figures/figures.bin', import.meta.url), Buffer.concat([head, words, pad, data]))
console.log(out.length, 'figures,', meshes.length, 'meshes,', total, 'corners,', many / 3, 'triangles;', words.length, 'bytes of words,', data.length, 'of shapes')
