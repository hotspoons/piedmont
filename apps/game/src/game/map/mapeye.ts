// Where the opened map is looking: the pad's, the keyboard's and the mouse's ways of moving it, over one rule for
// how far it may go. No DOM, no THREE, so that all three can be played in a test.
//
// THE MAP HAS NO WALLS. The eye used to be drawn to the middle of the map the further out it was. The mouse never
// showed it, since the wheel zooms about the pointer; the pad zooms about the middle of the picture, so a player
// near the edge zoomed out and in again and had lost their own car. Now the middle of the picture stays where it is
// put. There is only a limit against being lost altogether: `ROAM_M` past the map, or past the player when they are
// outside it themselves.
import type { GameInput } from '../move/gameinput'
import { hold, type MapView, unproject } from './mapview'

export type MapBox = readonly [number, number, number, number]
/** metres the middle of the picture may go past the map's own ground, and past the player */
export const ROAM_M = 25_000
/** as far in as it goes, px a metre */
export const CLOSEST = 6
/** the least of the picture the whole map may fill */
const LEAST_SHARE = 0.35
export const MOST_LEAN = 1.08

export interface Eye { x: number; y: number; yaw: number; pitch: number; scale: number }
export interface Limits { box: MapBox; me: { x: number; y: number }; w: number; h: number }
/** what the hands ask this frame, each -1…1: right, up, a turn to the right, lean back, closer */
export interface Hands { x: number; y: number; spin: number; lean: number; zoom: number }

export function clampScale(l: Limits, s: number): number {
  const [x0, y0, x1, y1] = l.box
  return Math.min(CLOSEST, Math.max(Math.min(l.w / Math.max(1, x1 - x0), l.h / Math.max(1, y1 - y0)) * LEAST_SHARE, s))
}

/** the ground the middle of the picture may stand on */
export function roamBox(l: Limits): [number, number, number, number] {
  const [x0, y0, x1, y1] = l.box, { x, y } = l.me
  return [Math.min(x0, x) - ROAM_M, Math.min(y0, y) - ROAM_M, Math.max(x1, x) + ROAM_M, Math.max(y1, y) + ROAM_M]
}
export const within = (b: MapBox, x: number, y: number): boolean => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3]

export function keepIn(e: Eye, l: Limits): void {
  const b = roamBox(l)
  e.pitch = Math.max(0, Math.min(MOST_LEAN, e.pitch))
  e.scale = clampScale(l, e.scale)
  e.x = Math.max(b[0], Math.min(b[2], e.x))
  e.y = Math.max(b[1], Math.min(b[3], e.y))
}

/** the keys and the pad as one pair of hands; `triggers` once they have been let go since the map opened */
export function handsOf(input: GameInput, triggers: boolean): Hands {
  const kb = input.keyboard, gp = input.gamepad, pad = input.padConnected
  const key = (...codes: string[]) => (codes.some((c) => kb.isDown(c)) ? 1 : 0), axis = (a: string) => (pad ? gp.value(a) : 0)
  return {
    x: key('KeyD', 'ArrowRight') - key('KeyA', 'ArrowLeft') + axis('a0+') - axis('a0-'),
    y: key('KeyW', 'ArrowUp') - key('KeyS', 'ArrowDown') + axis('a1-') - axis('a1+'),
    spin: key('KeyE') - key('KeyQ') + axis('a2+') - axis('a2-'),
    lean: key('KeyF') - key('KeyR') + axis('a3+') - axis('a3-'),
    zoom: key('Equal', 'NumpadAdd', 'PageUp') - key('Minus', 'NumpadSubtract', 'PageDown') + (triggers ? axis('b7') - axis('b6') : 0),
  }
}

/** a frame of the keys or the pad: they move over the ground at a speed of the screen, and zoom about its middle */
export function drift(e: Eye, h: Hands, l: Limits, dt: number): void {
  let { x, y } = h
  const far = Math.hypot(x, y)
  if (far > 1) { x /= far; y /= far }
  if (x || y) {
    const step = (Math.min(l.w, l.h) * 0.95 * dt) / e.scale, c = Math.cos(e.yaw), s = Math.sin(e.yaw)
    e.x += (c * y + s * x) * step
    e.y += (s * y - c * x) * step
  }
  e.yaw -= h.spin * 1.7 * dt
  e.pitch -= h.lean * 1.1 * dt
  if (h.zoom) e.scale *= Math.exp(h.zoom * 1.9 * dt)
  keepIn(e, l)
}

/** the wheel: `k` times closer about the pointer, and the ground under it stays under it */
export function zoomAt(e: Eye, view: MapView, k: number, sx: number, sy: number, l: Limits): void {
  const to: MapView = { ...view, ...e, ax: 0.5, ay: 0.5 }, was = unproject(to, sx, sy)
  to.scale = clampScale(l, to.scale * k)
  hold(to, was, sx, sy)
  e.x = to.x; e.y = to.y; e.scale = to.scale
  keepIn(e, l)
}
