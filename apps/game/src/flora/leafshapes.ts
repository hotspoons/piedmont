// Leaf outlines, by the shape a botanist would name.
//
// Each shape is one half of a leaf as (across, along) points, along running 0 at the petiole to 1 at
// the tip and across in the same unit (so a leaf twice as long as it is wide peaks at 0.25). The
// other half is the mirror. Palmate leaves (maple, sweetgum, sycamore) fit the same scheme because
// a lobed outline is still a single-valued walk down one side.
export type LeafShape =
  | 'ovate' | 'elliptic' | 'lanceolate' | 'whiteoak' | 'redoak' | 'maple' | 'sweetgum' | 'tulip'
  | 'sycamore' | 'heart' | 'fan' | 'holly' | 'round'

type Pt = [number, number]

const smooth = (f: (t: number) => number, n = 18): Pt[] => {
  const out: Pt[] = []
  for (let i = 0; i <= n; i++) out.push([Math.max(0, f(i / n)), i / n])
  return out
}

export const LEAF_OUTLINE: Record<LeafShape, Pt[]> = {
  ovate: smooth((t) => 0.31 * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.72)), 0.85) + (t > 0.05 && t < 0.95 ? 0.008 * Math.sin(t * 90) : 0), 30),
  elliptic: smooth((t) => 0.25 * Math.pow(Math.sin(Math.PI * t), 0.8)),
  lanceolate: smooth((t) => 0.1 * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.85)), 0.75)),
  round: smooth((t) => 0.4 * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.9)), 0.6)),
  // rounded lobes, widest past the middle, sinuses most of the way to the midrib
  whiteoak: [[0.015, 0], [0.05, 0.1], [0.15, 0.17], [0.17, 0.23], [0.08, 0.28], [0.09, 0.33], [0.24, 0.39], [0.27, 0.46], [0.22, 0.5], [0.1, 0.51], [0.11, 0.56], [0.28, 0.63], [0.31, 0.7], [0.25, 0.74], [0.12, 0.73], [0.13, 0.78], [0.21, 0.86], [0.19, 0.92], [0.1, 0.92], [0.06, 0.98], [0, 1]],
  // bristle-tipped lobes pointing forward
  redoak: [[0.015, 0], [0.06, 0.12], [0.2, 0.2], [0.11, 0.25], [0.1, 0.32], [0.33, 0.46], [0.22, 0.45], [0.12, 0.46], [0.12, 0.52], [0.37, 0.7], [0.23, 0.66], [0.12, 0.66], [0.11, 0.72], [0.25, 0.88], [0.13, 0.83], [0.07, 0.86], [0, 1]],
  maple: [[0.01, 0], [0.08, 0.02], [0.2, 0.0], [0.17, 0.1], [0.3, 0.17], [0.26, 0.24], [0.48, 0.5], [0.33, 0.46], [0.3, 0.52], [0.13, 0.44], [0.17, 0.62], [0.24, 0.72], [0.14, 0.74], [0.1, 0.86], [0, 1]],
  sweetgum: [[0.01, 0.02], [0.08, 0.05], [0.36, -0.04], [0.17, 0.2], [0.52, 0.42], [0.36, 0.42], [0.13, 0.36], [0.15, 0.55], [0.12, 0.78], [0, 1]],
  tulip: [[0.012, 0], [0.2, 0.04], [0.42, 0.14], [0.46, 0.22], [0.3, 0.4], [0.27, 0.5], [0.36, 0.72], [0.38, 0.88], [0.26, 0.9], [0.1, 0.85], [0, 0.82]],
  sycamore: [[0.01, 0.03], [0.14, 0.0], [0.36, 0.08], [0.33, 0.18], [0.54, 0.46], [0.4, 0.46], [0.36, 0.54], [0.23, 0.52], [0.28, 0.7], [0.17, 0.76], [0.12, 0.88], [0, 1]],
  heart: [[0.0, 0.08], [0.1, 0.0], [0.28, 0.02], [0.42, 0.16], [0.46, 0.32], [0.38, 0.54], [0.22, 0.76], [0.08, 0.92], [0, 1]],
  fan: [[0.012, 0], [0.05, 0.2], [0.3, 0.42], [0.56, 0.62], [0.52, 0.76], [0.36, 0.89], [0.18, 0.95], [0.05, 0.94], [0.015, 0.7]],
  holly: [[0.01, 0], [0.08, 0.06], [0.24, 0.16], [0.15, 0.25], [0.29, 0.38], [0.18, 0.47], [0.29, 0.61], [0.16, 0.7], [0.2, 0.83], [0.07, 0.89], [0, 1]],
}

/** Trace a leaf (or one half of it: -1 left, 1 right) into the current path, `len` long, along -y. */
export function traceLeaf(g: CanvasRenderingContext2D, shape: LeafShape, len: number, half: -1 | 0 | 1 = 0, bend = 0): void {
  const o = LEAF_OUTLINE[shape]
  const at = (p: Pt, side: number): [number, number] => [side * p[0] * len + bend * p[1] * p[1] * len, -p[1] * len]
  g.beginPath()
  g.moveTo(0, 0)
  const rounded = shape === 'whiteoak' || shape === 'tulip' || shape === 'heart' || shape === 'fan'
  const walk = (side: number, back: boolean) => {
    const pts = back ? [...o].reverse() : o
    for (let i = 0; i < pts.length; i++) {
      const [x, y] = at(pts[i], side)
      if (rounded && i + 1 < pts.length) {
        const [nx, ny] = at(pts[i + 1], side)
        g.quadraticCurveTo(x, y, (x + nx) / 2, (y + ny) / 2)
      } else g.lineTo(x, y)
    }
  }
  if (half !== 0) {
    walk(half, false)
    for (let i = 6; i >= 0; i--) { const t = i / 6; g.lineTo(bend * t * t * len, -t * len) }
  } else {
    walk(1, false)
    walk(-1, true)
  }
  g.closePath()
}
