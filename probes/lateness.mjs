// LATENESS, for the browser console (paste it, or load it with a script tag): how far ahead of a moving eye the world is there, and how many metres it passed with something missing.
//
//   await lateness({ speed: 90 })                     along the spine, 2 m over the road
//   await lateness({ speed: 150, line: true, up: 60 }) straight across the map, as an aircraft
//
// Reload the page between runs: what was built stays. The eye is moved by this script, not driven, so a run
// repeats exactly. Every quarter of a second it asks `piedmont.site.presence` along the way ahead (and to the
// sides of it) for the first place where a class is missing.
window.lateness = async ({ speed = 60, line = false, up = 2, metres = 3000, seconds = 45, far = 2000, settle = 6000 } = {}) => {
  const P = piedmont, S = P.site, wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const box = S.manifest.bbox
  const path = line
    ? [[box[0] * 0.8 + box[2] * 0.2, -(box[1] * 0.8 + box[3] * 0.2)], [box[0] * 0.2 + box[2] * 0.8, -(box[1] * 0.2 + box[3] * 0.8)]]
    : S.manifest.spine.coords.map(([x, y]) => [x, -y])
  const cum = [0]
  for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]))
  const total = cum[cum.length - 1], end = Math.min(total, metres)
  const at = (s) => {
    let i = 1
    while (i < path.length - 1 && cum[i] < s) i++
    const f = Math.min(1, (s - cum[i - 1]) / (cum[i] - cum[i - 1] || 1)), a = path[i - 1], b = path[i], l = cum[i] - cum[i - 1] || 1
    return { x: a[0] + (b[0] - a[0]) * f, z: a[1] + (b[1] - a[1]) * f, dx: (b[0] - a[0]) / l, dz: (b[1] - a[1]) / l }
  }
  P.orbit.enabled = false
  const put = (s) => {
    const p = at(s), q = at(Math.min(total, s + 40)), y = (S.groundAt(p.x, p.z) ?? 0) + up
    P.camera.position.set(p.x, y, p.z)
    P.orbit.target.set(q.x + p.dx * 5, y - (line ? 8 : 0.5), q.z + p.dz * 5)
    P.camera.lookAt(P.orbit.target)
  }
  put(0)
  await wait(settle)
  const CLASSES = ['road', 'building', 'tree', 'furniture'], SIDES = { road: [0], building: [-150, -60, 0, 60, 150], tree: [-150, -60, 0, 60, 150], furniture: [0] }
  const rows = [], gaps = [], long = [], missed = {}
  const watch = typeof PerformanceObserver === 'function' ? new PerformanceObserver((l) => { for (const e of l.getEntries()) long.push(Math.round(e.duration)) }) : null
  try { watch?.observe({ entryTypes: ['longtask'] }) } catch { /* not in this browser */ }
  const t0 = performance.now()
  let last = t0, next = t0, s = 0, probe = 0
  while (s < end && last - t0 < seconds * 1000) {
    await new Promise((r) => requestAnimationFrame(r))
    const now = performance.now()
    gaps.push(now - last - probe)
    const was = s
    s = Math.min(end, ((now - t0) / 1000) * speed)
    last = now
    probe = 0
    put(s)
    // a class with something missing in the next 200 m counts the metres to the next look as missed
    if (now >= next) {
      next = now + 250
      const row = { s: Math.round(s) }
      for (const c of CLASSES) for (const level of [1, 2]) row[c + level] = Math.min(far, total - s)
      const open = new Set(Object.keys(row).filter((k) => k !== 's'))
      for (let d = 0; d <= far && s + d <= total && open.size; d += 25) {
        const p = at(s + d)
        for (const side of SIDES.tree) {
          const have = S.presence(p.x - p.dz * side, p.z + p.dx * side)
          for (const c of CLASSES) if (SIDES[c].includes(side)) for (const level of [1, 2]) if (open.has(c + level) && have[c] < level) { row[c + level] = d; open.delete(c + level) }
        }
      }
      for (const k in row) if (k !== 's' && row[k] < 200 && row[k] < total - s) missed[k] = (missed[k] ?? 0) + Math.round(Math.max(s - was, speed * 0.25))
      rows.push(row)
      probe = performance.now() - now
    }
  }
  watch?.disconnect()
  const pick = (v, q) => [...v].sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor(v.length * q))]
  const out = { speed, metres: Math.round(s), line, up, ahead: {}, missed, frame: { p50: +pick(gaps, 0.5).toFixed(1), p95: +pick(gaps, 0.95).toFixed(1), p99: +pick(gaps, 0.99).toFixed(1), worst: Math.round(Math.max(...gaps)) }, longTasks: { n: long.length, worst: Math.max(0, ...long), over100: long.filter((x) => x > 100).length }, slices: S.graded().long }
  // the end of the road is not a thing missing: only rows with road left to see count
  const seen = rows.filter((r) => total - r.s > 200)
  for (const k in rows[0]) if (k !== 's') out.ahead[k] = [Math.round(pick(seen.map((r) => r[k]), 0.1)), Math.round(pick(seen.map((r) => r[k]), 0.5))]
  out.trees = S.treePlanting()
  window.latenessRows = rows
  return out
}
