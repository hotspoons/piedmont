// The Rust timeline against Spark's own src/timeline.js, on every manifest there is, at many times.
// SPARK: a clone of Spark. node state.mjs <spark-still> <manifest>...
const { evaluate, endOf } = await import(process.env.SPARK + '/src/timeline.js')
const { toColor } = await import(process.env.SPARK + '/src/scene.js')
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
const [bin, ...files] = process.argv.slice(2)
const P = ['x', 'y', 'w', 'h', 'opacity', 'scale', 'rotate', 'visible', 'text', 'volume', 'fade', 'alpha']
const prep = (v, p) => (p === 'color' ? toColor(v) : v)
let bad = 0, n = 0, most = 0
for (const f of files) {
  const m = JSON.parse(readFileSync(f, 'utf8')), [W, H] = m.size || [960, 540], base = {}
  // (as src/player.js builds it)
  for (const L of m.layers) {
    if (L.scene) {
      base[L.id + '.camera'] = { position: [0, 0, 4], target: [0, 0, 0], fov: 50, ...(L.scene.camera || {}) }
      for (const o of L.scene.nodes || []) base[`${L.id}.${o.id}`] = { position: [0, 0, 0], rotation: [0, 0, 0], scale: 1, opacity: 1, alpha: 1, ...o, color: o.color ? toColor(o.color) : undefined }
    }
    const s = { x: 0, y: 0, w: W, h: H, opacity: 1, scale: 1, rotate: 0, visible: true, alpha: 1, fade: 1, volume: 1 }
    for (const p of P) if (L[p] !== undefined) s[p] = L[p]
    base[L.id] = s
  }
  const events = (m.timeline || []).map((e, i) => ({ ...e, at: +e.at || 0, i })).sort((a, b) => a.at - b.at || a.i - b.i)
  const D = +m.duration || endOf(events) || 5, times = Array.from({ length: 241 }, (_, i) => (i / 240) * D)
  const mine = JSON.parse(execFileSync(bin, [f, 'state', ...times.map(String)], { maxBuffer: 1 << 30 }))
  const same = (a, b, at) => {
    if (a === undefined || a === null) { if (b !== undefined && b !== null) say(at, a, b); return }
    if (typeof a === 'number') { n++; const d = typeof b === 'number' ? Math.abs(a - b) : 9; most = Math.max(most, d); if (d > 1e-6) say(at, a, b) }
    else if (Array.isArray(a)) a.forEach((v, i) => same(v, b?.[i], `${at}[${i}]`))
    else { n++; if (a !== b) say(at, a, b) }
  }
  const say = (at, a, b) => { if (bad++ < 12) console.log(f.split('/').pop(), at, JSON.stringify(a), JSON.stringify(b)) }
  times.forEach((T, i) => {
    const r = evaluate(base, events, T, prep)
    for (const id in r.state) for (const p in r.state[id]) same(r.state[id][p], mine[i].state[id]?.[p], `${T.toFixed(3)} ${id}.${p}`)
    for (const id in r.media) same(r.media[id], mine[i].media[id], `${T.toFixed(3)} media ${id}`)
  })
}
console.log(`${files.length} manifests, ${n} values, ${bad} differ, the furthest by ${most}`)
process.exit(bad ? 1 : 0)
