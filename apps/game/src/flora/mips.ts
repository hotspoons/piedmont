// Mipmaps for alpha-tested foliage, built on the CPU.
//
// A box-filtered alpha channel loses coverage at every level: thin leaves average toward zero, fall
// under the alpha test, and a crown goes bald as it recedes. Each level's alpha is therefore scaled
// until the share of texels passing the test matches level 0 (Castaño, "Computing alpha mipmaps").
// Colour is averaged weighted by alpha, so the empty background never bleeds into a leaf edge.

export interface Level { data: Uint8Array; width: number; height: number }

/** The share of texels at or above `ref` once alpha is multiplied by `scale`. */
export function coverage(a: Uint8Array, ref: number, scale = 1): number {
  let n = 0
  for (let i = 3; i < a.length; i += 4) if (a[i] * scale >= ref) n++
  return n / (a.length / 4)
}

/** Fill the colour of empty texels from their neighbours, so filtering at an edge reads leaf and not black. */
function bleed(px: Uint8Array, aux: Uint8Array | null, w: number, h: number, passes: number): void {
  const filled = new Uint8Array(w * h)
  for (let i = 0; i < w * h; i++) filled[i] = px[i * 4 + 3] > 0 ? 1 : 0
  let front: number[] = []
  for (let i = 0; i < w * h; i++) if (filled[i]) front.push(i)
  for (let p = 0; p < passes && front.length; p++) {
    const next: number[] = []
    for (const i of front) {
      const x = i % w, y = (i / w) | 0
      for (let k = 0; k < 4; k++) {
        const nx = x + (k === 0 ? 1 : k === 1 ? -1 : 0), ny = y + (k === 2 ? 1 : k === 3 ? -1 : 0)
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
        const j = ny * w + nx
        if (filled[j]) continue
        filled[j] = 1
        for (let c = 0; c < 3; c++) {
          px[j * 4 + c] = px[i * 4 + c]
          if (aux) aux[j * 4 + c] = aux[i * 4 + c]
        }
        next.push(j)
      }
    }
    front = next
  }
}

/** Both chains: `main` keeps coverage at `ref` (0..255); `aux` is averaged with main's alpha as weight. */
export function foliageMips(main: Uint8Array, aux: Uint8Array, size: number, ref = 128): { main: Level[]; aux: Level[] } {
  bleed(main, aux, size, size, 12)
  const want = coverage(main, ref)
  const outM: Level[] = [{ data: main, width: size, height: size }]
  const outA: Level[] = [{ data: aux, width: size, height: size }]
  // the unscaled chain is what is filtered; the scale goes on the copy that is uploaded
  let m = main, a = aux, s = size
  while (s > 1) {
    const n = s >> 1
    const m2 = new Uint8Array(n * n * 4), a2 = new Uint8Array(n * n * 4)
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const o = (y * n + x) * 4
        const q = [(2 * y * s + 2 * x) * 4, (2 * y * s + 2 * x + 1) * 4, ((2 * y + 1) * s + 2 * x) * 4, ((2 * y + 1) * s + 2 * x + 1) * 4]
        let w = 0, al = 0
        const cm = [0, 0, 0], ca = [0, 0, 0, 0]
        for (const i of q) {
          const k = m[i + 3] + 0.5
          w += k
          al += m[i + 3]
          for (let c = 0; c < 3; c++) { cm[c] += m[i + c] * k; ca[c] += a[i + c] * k }
          ca[3] += a[i + 3] * k
        }
        for (let c = 0; c < 3; c++) { m2[o + c] = cm[c] / w; a2[o + c] = ca[c] / w }
        a2[o + 3] = ca[3] / w
        m2[o + 3] = al / 4
      }
    }
    const up = m2.slice()
    if (n >= 4) {
      let lo = 0.5, hi = 8
      for (let k = 0; k < 12; k++) {
        const mid = (lo + hi) / 2
        if (coverage(m2, ref, mid) < want) lo = mid
        else hi = mid
      }
      const f = (lo + hi) / 2
      for (let i = 3; i < up.length; i += 4) up[i] = Math.min(255, up[i] * f)
    }
    outM.push({ data: up, width: n, height: n })
    outA.push({ data: a2, width: n, height: n })
    m = m2
    a = a2
    s = n
  }
  return { main: outM, aux: outA }
}

/** Put a picture's coverage (its alpha) in the alpha of a chain, every level scaled to keep the share that shows. */
export function bareMips(px: Uint8Array, chain: Level[], ref = 128): void {
  let s = chain[0].width, a = new Uint8Array(s * s)
  for (let i = 0; i < a.length; i++) a[i] = px[i * 4 + 3]
  const share = (v: Uint8Array, f: number) => { let n = 0; for (const x of v) if (x * f >= ref) n++; return n / v.length }
  const want = share(a, 1)
  for (const { data } of chain) {
    let f = 1
    if (s < chain[0].width && s >= 4) {
      let lo = 0.5, hi = 24
      for (let k = 0; k < 12; k++) { const mid = (lo + hi) / 2; if (share(a, mid) < want) lo = mid; else hi = mid }
      f = (lo + hi) / 2
    }
    for (let i = 0; i < a.length; i++) data[i * 4 + 3] = Math.min(255, a[i] * f)
    const n = s >> 1
    if (n < 1) break
    const b = new Uint8Array(n * n)
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) b[y * n + x] = (a[2 * y * s + 2 * x] + a[2 * y * s + 2 * x + 1] + a[(2 * y + 1) * s + 2 * x] + a[(2 * y + 1) * s + 2 * x + 1]) / 4
    a = b
    s = n
  }
}
