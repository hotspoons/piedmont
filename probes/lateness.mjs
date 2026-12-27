// LATENESS, for the browser console (paste it, or load it with a script tag): how far ahead of a moving eye the world is there, and how many metres it passed with something missing.
//
//   await lateness({ speed: 90 })                     along the spine, 2 m over the road
//   await lateness({ speed: 150, line: true, up: 60 }) straight across the map, as an aircraft
//
// Reload the page between runs: what was built stays. The eye is moved by this script, not driven, so a run
// repeats exactly. Every quarter of a second it asks `piedmont.site.presence` (and `roadStands`) along the way ahead (and to the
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
  // the roads there should be, from the bake's own lines: a road the page has not heard of yet is missing too
  const V = S.manifest.vt?.cells?.length ? S.manifest.vt : null, roadPts = [[], []], lines = [S.manifest.spine.coords]
  if (V) {
    const near = new Set()
    for (let s = 0; s <= end + far; s += 200) { const p = at(Math.min(total, s)); for (const a of [-300, 0, 300]) for (const b of [-300, 0, 300]) near.add(`${Math.floor((p.x + a) / V.size_m)}_${Math.floor((-p.z + b) / V.size_m)}`) }
    const base = `${window.latenessData ?? ''}/sites/${S.manifest.slug}/web/${V.dir}`, ids = new Set()
    for (const k of near) { const t = await fetch(`${base}/${k}.json`).then((r) => r.json()).catch(() => null); for (const b of t?.branches ?? []) if (b.coords?.length > 1 && !ids.has(b.id)) { ids.add(b.id); lines.push(b.coords) } }
  } else for (const b of S.manifest.branches ?? []) if (b.coords?.length > 1) lines.push(b.coords)
  {
    // each point under the stretch of way it is nearest to: [0] within 40 m of it, [1] within 300
    const by = new Map(), G = 100
    for (let s = 0; s <= Math.min(total, end + far); s += 25) { const p = at(s), k = `${Math.floor(p.x / G)},${Math.floor(p.z / G)}`; if (!by.has(k)) by.set(k, []); by.get(k).push([p.x, p.z, s]) }
    for (const l of lines) for (let i = 1, run = 0; i < l.length; i++) {
      const w = Math.hypot(l[i][0] - l[i - 1][0], l[i][1] - l[i - 1][1])
      for (; run < w; run += 20) {
        const f = run / w, x = l[i - 1][0] + (l[i][0] - l[i - 1][0]) * f, z = -(l[i - 1][1] + (l[i][1] - l[i - 1][1]) * f), a = Math.floor(x / G), b = Math.floor(z / G)
        let best = 300, s = -1
        for (let u = -3; u <= 3; u++) for (let v = -3; v <= 3; v++) for (const q of by.get(`${a + u},${b + v}`) ?? []) { const d = Math.hypot(q[0] - x, q[1] - z); if (d < best) { best = d; s = q[2] } }
        if (s >= 0) (roadPts[best < 40 ? 0 : 1][s / 25] ??= []).push([x, z])
      }
      run -= w
    }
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
  const CLASSES = ['road', 'building', 'tree', 'furniture'], SIDES = { road: [], building: [-150, -60, 0, 60, 150], tree: [-150, -60, 0, 60, 150], furniture: [0] }
  const rows = [], gaps = [], long = [], missed = {}
  const watch = typeof PerformanceObserver === 'function' ? new PerformanceObserver((l) => { for (const e of l.getEntries()) long.push(Math.round(e.duration)) }) : null
  try { watch?.observe({ entryTypes: ['longtask'] }) } catch { /* not in this browser */ }
  // THE SAME WORK EVERY TIME, and never in a frame: it looks the whole way ahead whether or not something is missing, two
  // milliseconds after each frame. Stopping at the first gap, it cost most when nothing was missing, and the better build looked slower.
  let looking = null, looked = 0, lastLook = 0
  function* look(s) {
    const row = { s: Math.round(s) }
    for (const c of CLASSES) for (const level of [1, 2]) row[c + level] = Math.min(far, total - s)
    const lacks = (k, d) => { if (d < row[k]) row[k] = d }
    for (let d = 0; d <= far && s + d <= total; d += 25) {
      const p = at(s + d)
      // roads: every point of one beside this stretch, and the ones within 300 m
      for (const near of roadPts) for (const [x, z] of near[Math.round((s + d) / 25)] ?? []) { const have = S.roadStands(x, z); if (have < 1) lacks('road1', d); if (have < 2) lacks('road2', d); yield }
      for (const side of SIDES.tree) {
        const have = S.presence(p.x - p.dz * side, p.z + p.dx * side)
        for (const c of CLASSES) if (SIDES[c].includes(side)) for (const level of [1, 2]) if (have[c] < level) lacks(c + level, d)
        yield
      }
    }
    for (const k in row) if (k !== 's' && row[k] < 200 && row[k] < total - s) missed[k] = (missed[k] ?? 0) + Math.round(Math.max(s - lastLook, speed * 0.25))
    lastLook = s
    rows.push(row)
  }
  // what the long steps were: a slice of building by where it began and ended, a frame by its sections
  const slices = [], frames = []
  let script = 0
  if (S.sliceWatch) S.sliceWatch.on = (ms, from, to) => { if (ms >= 16 && slices.length < 4000) slices.push([Math.round(ms), from, to]) }
  const t0 = performance.now()
  let last = t0, next = t0, s = 0
  while (s < end && last - t0 < seconds * 1000) {
    await new Promise((r) => requestAnimationFrame(r))
    const now = performance.now()
    gaps.push(now - last)
    const F = (window.apex ?? P).framePerf, N = S.nearPerf
    if (F) { const own = Object.entries(F).filter(([k]) => k !== 'offFrame').reduce((a, [, v]) => a + v, 0); script += own; if (own > 16 && frames.length < 4000) frames.push({ ms: Math.round(own), s: Math.round(s), ...Object.fromEntries([...Object.entries(F), ...Object.entries(N ?? {}).map(([k, v]) => ['w.' + k, v])].filter(([, v]) => v >= 4).map(([k, v]) => [k, Math.round(v)])) }) }
    s = Math.min(end, ((now - t0) / 1000) * speed)
    last = now
    put(s)
    // a class with something missing in the next 200 m counts the metres to the next look as missed
    if (!looking && now >= next && s < end) { next = now + 250; looking = look(s) }
    if (looking) { const g = looking; setTimeout(() => { const t = performance.now(); while (performance.now() - t < 2) if (g.next().done) { if (looking === g) looking = null; break } looked += performance.now() - t }, 0) }
  }
  watch?.disconnect()
  if (S.sliceWatch) S.sliceWatch.on = null
  window.latenessSteps = { slices, frames, long, count: gaps.length, script, looked }
  const pick = (v, q) => [...v].sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor(v.length * q))]
  const out = { /** ms of script a frame, all frames */ script: +(script / gaps.length).toFixed(2), speed, metres: Math.round(s), line, up, ahead: {}, missed, frame: { p50: +pick(gaps, 0.5).toFixed(1), p95: +pick(gaps, 0.95).toFixed(1), p99: +pick(gaps, 0.99).toFixed(1), worst: Math.round(Math.max(...gaps)) }, longTasks: { n: long.length, worst: Math.max(0, ...long), over100: long.filter((x) => x > 100).length }, slices: S.graded().long }
  // the end of the road is not a thing missing: only rows with road left to see count
  const seen = rows.filter((r) => total - r.s > 200)
  for (const k in rows[0]) if (k !== 's') out.ahead[k] = [Math.round(pick(seen.map((r) => r[k]), 0.1)), Math.round(pick(seen.map((r) => r[k]), 0.5))]
  out.trees = S.treePlanting()
  window.latenessRows = rows
  return out
}
