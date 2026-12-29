// The signs themselves: MUTCD shapes, colours and proportions, drawn with visuals/signface.ts.
//
// Every function draws one sign centred on (0, v) of the reader's frame and says how tall it is, so a
// post can carry several. Sizes are the manual's conventional-road ones in metres, times `k`.
import { SHEET, SignArt, type Sheet } from '../visuals/signface'
import type { RouteRef } from './streetfacts'

type UV = [number, number]
export const rrect = (w: number, h: number, r: number): UV[] => {
  const out: UV[] = []
  for (const [cx, cy, a0] of [[w / 2 - r, -h / 2 + r, -90], [w / 2 - r, h / 2 - r, 0], [-w / 2 + r, h / 2 - r, 90], [-w / 2 + r, -h / 2 + r, 180]] as const)
    for (let i = 0; i <= 3; i++) { const a = ((a0 + i * 30) * Math.PI) / 180; out.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]) }
  return out
}
const ngon = (n: number, r: number, start: number): UV[] => Array.from({ length: n }, (_, i) => [Math.cos(start + (i / n) * 2 * Math.PI) * r, Math.sin(start + (i / n) * 2 * Math.PI) * r])
const mirror = (half: UV[]): UV[] => [...half, ...half.slice(1, -1).reverse().map(([u, v]) => [-u, v] as UV)]
const scale = (p: UV[], k: number, ky = k): UV[] => p.map(([u, v]) => [u * k, v * ky])
/** a triangle on its point with its corners rounded off */
const yieldShape = (r: number, round: number): UV[] => {
  const out: UV[] = []
  for (let i = 0; i < 3; i++) {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / 3
    for (let k = -2; k <= 2; k++) out.push([Math.cos(a) * (r - 2 * round) + Math.cos(a + (k * Math.PI) / 6) * round, Math.sin(a) * (r - 2 * round) + Math.sin(a + (k * Math.PI) / 6) * round])
  }
  return out
}

/** a plate of one colour with a border of another inset from its edge */
function panel(a: SignArt, v: number, w: number, h: number, field: Sheet, border: Sheet, line = 0.013, inset = 0.009, back = true): void {
  const r = Math.min(0.04, h * 0.12)
  a.plate(rrect(w, h, r), v, 0.004, back)
  a.poly(rrect(w, h, r), field, 0, v)
  a.poly(rrect(w - 2 * inset, h - 2 * inset, r * 0.8), border, 1, v)
  a.poly(rrect(w - 2 * (inset + line), h - 2 * (inset + line), r * 0.6), field, 2, v)
}
/** the two bolts that hold it to the post */
function bolts(a: SignArt, v: number, half: number): void {
  for (const s of [-1, 1]) a.poly(ngon(6, 0.009, 0), [0.35, 0.35, 0.36], 5, v + s * half)
}

export function drawStop(a: SignArt, v: number, k: number): number {
  const r = 0.412 * k
  const oct = (q: number) => ngon(8, q, Math.PI / 8)
  a.plate(oct(r), v)
  a.poly(oct(r), SHEET.white, 0, v)
  a.poly(oct(r * 0.93), SHEET.red, 1.5, v)
  a.text('STOP', 0, v, 0.254 * k, SHEET.white, SHEET.red, r * 1.42)
  return r * 1.85
}
export function drawYield(a: SignArt, v: number, k: number): number {
  const r = 0.6 * k
  a.plate(yieldShape(r, 0.05 * k), v)
  a.poly(yieldShape(r, 0.05 * k), SHEET.white, 0, v)
  a.poly(yieldShape(r * 0.95, 0.045 * k), SHEET.red, 1.5, v)
  a.poly(yieldShape(r * 0.56, 0.012 * k), SHEET.white, 3, v + 0.005)
  a.text('YIELD', 0, v + r * 0.12, 0.095 * k, SHEET.red, SHEET.white, r * 0.62, 5)
  return r * 1.5
}
export function drawSpeed(a: SignArt, v: number, mph: number, k: number): number {
  const w = 0.61 * k, h = 0.76 * k
  panel(a, v, w, h, SHEET.white, SHEET.black, 0.014 * k, 0.01 * k)
  a.text('SPEED', 0, v + 0.265 * k, 0.1 * k, SHEET.black, SHEET.white, w * 0.8)
  a.text('LIMIT', 0, v + 0.115 * k, 0.1 * k, SHEET.black, SHEET.white, w * 0.8)
  a.text(String(mph), 0, v - 0.165 * k, 0.28 * k, SHEET.black, SHEET.white, w * 0.84)
  bolts(a, v, h * 0.44)
  return h
}
const US_HALF: UV[] = [[0, 0.44], [0.09, 0.49], [0.21, 0.485], [0.33, 0.43], [0.4, 0.49], [0.5, 0.35], [0.45, 0.22], [0.455, 0.08], [0.5, -0.08], [0.475, -0.24], [0.36, -0.36], [0.16, -0.42], [0, -0.5]]
const I_HALF: UV[] = [[0, 0.43], [0.14, 0.47], [0.27, 0.45], [0.4, 0.5], [0.47, 0.34], [0.5, 0.12], [0.47, -0.08], [0.36, -0.28], [0.19, -0.42], [0, -0.5]]
/** a route marker, two feet square; three digits get the wider plate */
export function drawShield(a: SignArt, v: number, r: RouteRef, k: number): number {
  const h = 0.61 * k, w = (r.num.length > 2 ? 0.76 : 0.61) * k
  if (r.kind === 'us') {
    a.plate(rrect(w, h, 0.03 * k), v); a.poly(rrect(w, h, 0.03 * k), SHEET.black, 0, v)
    a.poly(scale(mirror(US_HALF), w * 0.93, h * 0.93), SHEET.white, 1.5, v)
    a.text(r.num, 0, v - 0.01 * k, 0.29 * k, SHEET.black, SHEET.white, w * 0.74)
  } else if (r.kind === 'interstate') {
    const s = scale(mirror(I_HALF), w, h)
    a.plate(s, v); a.poly(s, SHEET.white, 0, v)
    a.poly(scale(mirror(I_HALF), w * 0.94, h * 0.94), SHEET.blue, 1.5, v)
    // the crown: the shield again, cut off a third of the way down, with a white line under it
    const crown: UV[] = [[0, 0.43], [0.14, 0.47], [0.27, 0.45], [0.4, 0.5], [0.47, 0.34], [0.485, 0.25]]
    const top = (y: number): UV[] => mirror([...crown.filter((p) => p[1] > y), [0.487, y], [0, y]])
    a.poly(scale(top(0.2), w * 0.94, h * 0.94), SHEET.white, 2.5, v)
    a.poly(scale(top(0.235), w * 0.94, h * 0.94), SHEET.red, 3.5, v)
    a.text('INTERSTATE', 0, v + 0.335 * h, 0.05 * k, SHEET.white, SHEET.red, w * 0.72)
    a.text(r.num, 0, v - 0.05 * k, 0.25 * k, SHEET.white, SHEET.blue, w * 0.72)
  } else if (r.state === 'MD') {
    // Maryland's own: black on white, the state's name over the number
    panel(a, v, w, h, SHEET.white, SHEET.black, 0.013 * k, 0.012 * k)
    a.text('MARYLAND', 0, v + 0.215 * k, 0.058 * k, SHEET.black, SHEET.white, w * 0.78)
    a.text(r.num, 0, v - 0.055 * k, 0.3 * k, SHEET.black, SHEET.white, w * 0.78)
  } else {
    // the manual's default for a state route: a white ellipse on black
    a.plate(rrect(w, h, 0.03 * k), v); a.poly(rrect(w, h, 0.03 * k), SHEET.black, 0, v)
    a.poly(scale(ngon(28, 0.5, 0), w * 0.93, h * 0.86), SHEET.white, 1.5, v)
    a.text(r.num, 0, v, 0.27 * k, SHEET.black, SHEET.white, w * 0.68)
  }
  return h
}
export function drawCardinal(a: SignArt, v: number, dir: string, r: RouteRef, k: number): number {
  const w = 0.61 * k, h = 0.3 * k
  const field = r.kind === 'interstate' ? SHEET.blue : SHEET.white, ink = r.kind === 'interstate' ? SHEET.white : SHEET.black
  panel(a, v, w, h, field, ink, 0.011 * k, 0.01 * k)
  a.text(dir, 0, v, 0.13 * k, ink, field, w * 0.84)
  return h
}
/** the black arrow plate; `right` as the reader sees it */
export function drawOneWay(a: SignArt, v: number, right: boolean, k: number): number {
  const w = 0.91 * k, h = 0.3 * k, s = right ? 1 : -1
  panel(a, v, w, h, SHEET.black, SHEET.white, 0.009 * k, 0.008 * k)
  const arrow: UV[] = [[-0.4, -0.075], [0.2, -0.075], [0.2, -0.125], [0.41, 0], [0.2, 0.125], [0.2, 0.075], [-0.4, 0.075]]
  a.poly(arrow.map(([x, y]) => [x * s * k, y * k] as UV), SHEET.white, 3, v)
  a.text('ONE WAY', -0.07 * s * k, v, 0.085 * k, SHEET.black, SHEET.white, 0.52 * k, 5)
  bolts(a, v, h * 0.43)
  return h
}
export function drawNoParking(a: SignArt, v: number, k: number): number {
  const w = 0.305 * k, h = 0.46 * k
  panel(a, v, w, h, SHEET.white, SHEET.red, 0.008 * k, 0.007 * k)
  a.text('NO', 0, v + 0.145 * k, 0.085 * k, SHEET.red, SHEET.white, w * 0.8)
  a.text('PARKING', 0, v + 0.035 * k, 0.052 * k, SHEET.red, SHEET.white, w * 0.82)
  a.text('ANY TIME', 0, v - 0.05 * k, 0.042 * k, SHEET.red, SHEET.white, w * 0.82)
  const y = -0.145
  a.poly([[-0.115, y], [-0.07, y - 0.032], [-0.07, y - 0.012], [0.07, y - 0.012], [0.07, y - 0.032], [0.115, y], [0.07, y + 0.032], [0.07, y + 0.012], [-0.07, y + 0.012], [-0.07, y + 0.032]].map(([p, q]) => [p * k, q * k] as UV), SHEET.red, 3, v)
  return h
}
/** advance street name: what the next signal's cross street is called */
export function guideWidth(name: string, k: number): number { return Math.min(4.2, Math.max(1.5, SignArt.width(name, 0.2 * k) + 0.4 * k)) }
export function drawGuide(a: SignArt, v: number, name: string, k: number): number {
  const w = guideWidth(name, k), h = 0.76 * k
  panel(a, v, w, h, SHEET.green, SHEET.white, 0.02 * k, 0.012 * k)
  a.text(name, 0, v + 0.13 * k, 0.2 * k, SHEET.white, SHEET.green, w - 0.25 * k)
  a.text('NEXT SIGNAL', 0, v - 0.2 * k, 0.12 * k, SHEET.white, SHEET.green, w - 0.25 * k)
  return h
}
/** a street's name over the lanes: one-sided, bare metal behind */
export const boomWidth = (name: string): number => Math.max(1.2, SignArt.width(name, 0.3) + 0.36)
export function drawBoom(a: SignArt, x: number, y: number, z: number, ry: number, name: string, w: number): void {
  const h = 0.56
  a.at(x, y + h / 2, z, ry)
  a.plate(rrect(w, h, 0.05), 0, 0.02)
  a.poly(rrect(w, h, 0.05), SHEET.white, 0)
  a.poly(rrect(w - 0.05, h - 0.05, 0.035), SHEET.green, 1)
  a.text(name, 0, 0.01, 0.3, SHEET.white, SHEET.green, w - 0.26, 3)
  // the two uprights that carry it, clamped to the back of the arm
  for (const s of [-1, 1]) a.post(s * w * 0.32, -h / 2 - 0.24, h / 2 - 0.05, 0.06, -0.12)
}
export function drawExit(a: SignArt, v: number, label: string, k: number): number {
  const w = 1.5 * k, h = 0.6 * k, t = label.trim()
  panel(a, v, w, h, SHEET.green, SHEET.white, 0.016 * k, 0.01 * k)
  if (t.length <= 4) a.text(`EXIT ${t}`.trim(), 0, v, 0.24 * k, SHEET.white, SHEET.green, w * 0.86)
  else {
    const words = t.split(/\s+/), mid = Math.ceil(words.length / 2)
    a.text(words.slice(0, mid).join(' '), 0, v + 0.13 * k, 0.15 * k, SHEET.white, SHEET.green, w * 0.88)
    a.text(words.slice(mid).join(' '), 0, v - 0.13 * k, 0.15 * k, SHEET.white, SHEET.green, w * 0.88)
  }
  return h
}
/** S1-1, the schoolhouse: two walkers on fluorescent yellow-green */
export function drawSchool(a: SignArt, v: number, k: number): number {
  const s = 0.76 * k
  const house = (q: number): UV[] => [[-q / 2, -q / 2], [q / 2, -q / 2], [q / 2, 0], [0, q / 2], [-q / 2, 0]]
  a.plate(house(s), v)
  a.poly(house(s), SHEET.lime, 0, v); a.poly(house(s * 0.95), SHEET.black, 1, v); a.poly(house(s * 0.9), SHEET.lime, 2, v)
  const walker = (u: number, y: number, h: number) => {
    const P = (pts: UV[]) => a.poly(pts.map(([p, q]) => [u + p * h, y + q * h] as UV), SHEET.black, 3.5, v)
    P(ngon(10, 0.085, 0).map(([p, q]) => [p, q + 0.42] as UV))
    P([[-0.1, 0.3], [-0.09, -0.02], [0.09, -0.02], [0.1, 0.3]])
    P([[-0.09, 0.0], [-0.2, -0.46], [-0.1, -0.48], [0.02, -0.02]])
    P([[-0.02, -0.02], [0.14, -0.28], [0.12, -0.48], [0.22, -0.48], [0.23, -0.25], [0.09, 0.0]])
    P([[0.08, 0.28], [0.25, 0.08], [0.2, 0.03], [0.06, 0.17]])
    P([[-0.08, 0.28], [-0.24, 0.06], [-0.19, 0.02], [-0.06, 0.17]])
  }
  walker(-0.14 * k, -0.06 * k, 0.4 * k)
  walker(0.15 * k, -0.11 * k, 0.32 * k)
  return s
}
export function drawSchoolEnd(a: SignArt, v: number, k: number): number {
  const w = 0.61 * k, h = 0.76 * k
  panel(a, v, w, h, SHEET.white, SHEET.black, 0.013 * k, 0.01 * k)
  a.text('END', 0, v + 0.22 * k, 0.12 * k, SHEET.black, SHEET.white, w * 0.8)
  a.text('SCHOOL', 0, v, 0.12 * k, SHEET.black, SHEET.white, w * 0.8)
  a.text('ZONE', 0, v - 0.22 * k, 0.12 * k, SHEET.black, SHEET.white, w * 0.8)
  return h
}
/** a street name blade at the current yaw, read from both sides; the art's origin is the post */
export function drawBlade(a: SignArt, x: number, y: number, z: number, ry: number, name: string, h: number): number {
  const cap = h * 0.5
  const w = Math.max(h * 2.6, SignArt.width(name, cap) + h * 0.7)
  for (const turn of [0, Math.PI]) {
    a.at(x, y, z, ry + turn)
    if (!turn) a.plate(rrect(w, h, h * 0.12), 0, 0.004, false)
    a.poly(rrect(w, h, h * 0.12), SHEET.white, 0)
    a.poly(rrect(w - h * 0.09, h - h * 0.09, h * 0.09), SHEET.green, 1)
    a.text(name, 0, 0.01, cap, SHEET.white, SHEET.green, w - h * 0.35, 3)
  }
  return w
}
