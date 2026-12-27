// The map's camera: a tilted view of a flat drawing, and the sums both ways.
//
// The page (which owns the camera: gamemap.ts) and the worker (which draws: map.worker.ts) share this, so a
// click lands on the place that was drawn under it. No DOM, no THREE.
//
// The map is drawn in SITE metres, x east and y north. The camera looks at a FOCUS on the ground; the focus
// sits at the ANCHOR of the picture, low in the corner map, so that most of it shows what is ahead.

export interface MapView {
  /** the focus, site metres */
  x: number
  y: number
  /** the way that is up on the picture: radians counter-clockwise from east */
  yaw: number
  /** the lean from straight down, radians */
  pitch: number
  /** CSS pixels a metre at the focus */
  scale: number
  /** where the focus sits, as a share of the picture from its top left */
  ax: number
  ay: number
  /** the picture, CSS pixels */
  w: number
  h: number
}

/** the lens: the eye's distance from the picture, in picture heights. Longer is flatter */
const LENS = 1.5
/** ground further off than this many eye distances is not drawn: it would be a line */
export const FAR = 5

export const focal = (v: MapView): number => LENS * Math.max(1, v.h)
/** metres from the eye to the focus */
export const eyeDistance = (v: MapView): number => focal(v) / v.scale

export interface OnScreen { x: number; y: number; /** metres from the eye along its axis; the scale there is focal / depth */ depth: number }

export function project(v: MapView, px: number, py: number, z = 0, out: OnScreen = { x: 0, y: 0, depth: 0 }): OnScreen {
  const dx = px - v.x, dy = py - v.y, c = Math.cos(v.yaw), s = Math.sin(v.yaw), f = focal(v)
  const right = dx * s - dy * c, ahead = dx * c + dy * s, sp = Math.sin(v.pitch), cp = Math.cos(v.pitch)
  const depth = f / v.scale + ahead * sp - z * cp
  out.depth = depth
  const k = f / Math.max(1e-6, depth)
  out.x = v.w * v.ax + right * k
  out.y = v.h * v.ay - (ahead * cp + z * sp) * k
  return out
}

/** the ground under a point of the picture; past the far edge, the ground at the far edge */
export function unproject(v: MapView, sx: number, sy: number): { x: number; y: number } {
  const f = focal(v), D = f / v.scale, sp = Math.sin(v.pitch), cp = Math.cos(v.pitch)
  const X = (sx - v.w * v.ax) / f, Y = (v.h * v.ay - sy) / f
  const den = cp - Y * sp
  const most = D * FAR
  const ahead = den > 1e-4 ? Math.min(most, (Y * D) / den) : most
  const right = X * (D + ahead * sp), c = Math.cos(v.yaw), s = Math.sin(v.yaw)
  return { x: v.x + ahead * c + right * s, y: v.y + ahead * s - right * c }
}

/** the ground in sight, as a box: x0, y0, x1, y1 */
export function footprint(v: MapView): [number, number, number, number] {
  const p = [unproject(v, 0, 0), unproject(v, v.w, 0), unproject(v, 0, v.h), unproject(v, v.w, v.h)]
  const xs = p.map((q) => q.x), ys = p.map((q) => q.y)
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}

/**
 * The matrix for points told from (ox, oy): column major, for WebGL. The offset from the focus is taken here,
 * in doubles, so a map forty kilometres across does not shake.
 */
export function matrix(v: MapView, ox: number, oy: number, out: Float32Array): Float32Array {
  const c = Math.cos(v.yaw), s = Math.sin(v.yaw), sp = Math.sin(v.pitch), cp = Math.cos(v.pitch), f = focal(v), D = f / v.scale
  const dx = ox - v.x, dy = oy - v.y
  const right0 = dx * s - dy * c, ahead0 = dx * c + dy * s
  const kx = (2 * f) / v.w, ky = (2 * f) / v.h, sx = 2 * v.ax - 1, sy = 1 - 2 * v.ay
  const near = D * 0.05, far = D * (FAR + 2), za = (far + near) / (far - near), zb = (-2 * far * near) / (far - near)
  // w = D + ahead * sp - z * cp
  const wx = c * sp, wy = s * sp, wz = -cp, w0 = D + ahead0 * sp
  out[0] = kx * s + sx * wx; out[4] = -kx * c + sx * wy; out[8] = sx * wz; out[12] = kx * right0 + sx * w0
  out[1] = ky * c * cp + sy * wx; out[5] = ky * s * cp + sy * wy; out[9] = ky * sp + sy * wz; out[13] = ky * ahead0 * cp + sy * w0
  out[2] = za * wx; out[6] = za * wy; out[10] = za * wz; out[14] = za * w0 + zb
  out[3] = wx; out[7] = wy; out[11] = wz; out[15] = w0
  return out
}

/** move the focus so that the ground at `was` is under (sx, sy) again: a drag, or a zoom about the pointer */
export function hold(v: MapView, was: { x: number; y: number }, sx: number, sy: number): void {
  const now = unproject(v, sx, sy)
  v.x += was.x - now.x
  v.y += was.y - now.y
}

/**
 * Where the focus may be along one side of the map, `from`…`to`, when `seen` metres of it are in sight: anywhere
 * while that is a small part of it, and nearer the middle the more there is, so that all of it fills the picture.
 */
export function roam(from: number, to: number, seen: number, at: number): number {
  const half = (to - from) / 2, inset = half * Math.max(0, Math.min(1, (seen / (2 * half) - 0.4) / 0.6))
  return Math.max(from + inset, Math.min(to - inset, at))
}

/** the short way round from one heading to another */
export const turn = (from: number, to: number): number => Math.atan2(Math.sin(to - from), Math.cos(to - from))

/**
 * The corner map's scale: close on foot, and further out the faster you go, so that a bend is seen about as
 * many seconds ahead whatever the speed. Height counts too: from the air you want the town and not the street.
 */
export function followScale(speed: number, up: number, zoom: number): number {
  const s = 1 / (1 + Math.max(0, speed) * 0.055 + Math.max(0, up - 20) * 0.004)
  return Math.min(4, Math.max(0.02, s * zoom))
}

/** a point pinned to the inside of the picture's edge, along the way to it from (cx, cy) */
export function toEdge(w: number, h: number, margin: number, cx: number, cy: number, dx: number, dy: number): { x: number; y: number } {
  const l = Math.hypot(dx, dy) || 1, ux = dx / l, uy = dy / l
  const tx = ux > 0 ? (w - margin - cx) / ux : ux < 0 ? (margin - cx) / ux : Infinity
  const ty = uy > 0 ? (h - margin - cy) / uy : uy < 0 ? (margin - cy) / uy : Infinity
  const t = Math.max(0, Math.min(tx, ty))
  return { x: cx + ux * t, y: cy + uy * t }
}
