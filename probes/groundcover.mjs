// groundcover.mjs: is the ground cover, kept up a street at a time, the one that drawing all of it again gives?
//
// Runs in the page (`await groundCover({ speed, legs })`): flies in a straight line, stops now and then, reads the cover
// (`RoadCover`, visuals/roadcover.ts), draws the same squares again from nothing with what stands there, and
// counts the texels that differ by more than a centimetre or two. `missing`: earth would stand through a
// street there. `extra`: something that has gone is still cut out of the earth.
globalThis.groundCover = async ({ speed = 60, legs = 6, seconds = 5, from = null, dir = [1, 0] } = {}) => {
  const P = piedmont, C = P.site.roadCover, R = P.renderer, W = (ms) => new Promise((r) => setTimeout(r, ms))
  const N = 2048, F = 1024, EMPTY = 5000, out = []
  const half = (h) => { const s = h >> 15 ? -1 : 1, e = (h >> 10) & 31, f = h & 1023; return e === 0 ? s * f * 2 ** -24 : e === 31 ? (f ? NaN : s * Infinity) : s * (1 + f / 1024) * 2 ** (e - 15) }
  const read = () => { const b = new Uint16Array(N * (N + F) * 2); R.readRenderTargetPixels(C.ground, 0, 0, N, N + F, b); return b }
  P.orbit.enabled = false
  const at = from ? { x: from[0], z: from[1] } : { x: P.camera.position.x, z: P.camera.position.z }
  const put = () => { P.camera.position.set(at.x, (P.site.groundAt(at.x, at.z) ?? 0) + 40, at.z); P.orbit.target.set(at.x + dir[0] * 100, P.camera.position.y - 20, at.z + dir[1] * 100); P.camera.lookAt(P.orbit.target) }
  put(); await W(3000)
  for (let leg = 0; leg < legs; leg++) {
    for (let t0 = performance.now(), last = t0; performance.now() - t0 < seconds * 1000;) { await new Promise((r) => requestAnimationFrame(r)); const t = performance.now(), d = (speed * Math.min(0.25, t - last > 0 ? (t - last) / 1000 : 0)); last = t; at.x += dir[0] * d; at.z += dir[1] * d; put() }
    // between two frames, so what stands there is what the last frame saw; what has just gone is allowed its moment
    const settling = C.goneAt > 0, kept = read(), meshes = [...new Set([...C.inGround.values()].flatMap((q) => [...q.meshes]))].filter((m) => { for (let p = m; p; p = p.parent) if (!p.visible) return false; return true })
    C.drawGround(meshes, [[1280, N, F, C.farAt], [512, 0, N, C.groundAt]], true)
    const whole = read(), row = { leg, x: Math.round(at.x), z: Math.round(at.z), meshes: meshes.length, settling, near: { drawn: 0, missing: 0, extra: 0, other: 0 }, far: { drawn: 0, missing: 0, extra: 0, other: 0 } }
    for (let i = 0; i < kept.length; i++) {
      const w = half(whole[i]), k = half(kept[i]), q = i >= N * N * 2 ? row.far : row.near
      if (w < EMPTY) q.drawn++
      if (kept[i] === whole[i]) continue
      if (w < EMPTY && k >= EMPTY) q.missing++
      else if (w >= EMPTY && k < EMPTY) q.extra++
      else if (Math.abs(w - k) > 0.05) q.other++
    }
    out.push(row)
  }
  return out
}
