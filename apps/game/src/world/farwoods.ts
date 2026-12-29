// THE WOODS, FAR OFF: every tree as a card, laid out by the tile in a worker, from the bake's canopy alone.
//
// The planter that knows the roads and houses (props.ts `treesFromCanopy`) walks some three thousand cells a
// second between frames. At 90 m/s the ring round the car asks for ten thousand: the car outran it, and stood on
// bare ground among trees that arrived behind it. Here a tile is one call of a few milliseconds, off the
// main thread, and comes back as two buffers ready to draw. The planter still does the ground near the eye; the trees are the
// same trees (flora/lattice.ts, flora/choose.ts), so when a tile is handed over nothing moves.
//
// Further out one card stands for four trees and then for sixteen: the tallest of them, drawn wider. The
// levels change over in the vertex shader, each tree at its own distance (flora/impostor.ts `uBand`).
//
// Pure: no THREE, no tuning, no DOM. The worker is world/far.worker.ts, the main thread's side world/farworld.ts.
import { chooseKind, STAND_N, STAND_PACK, STAND_R, standAmong, wideOf, yawOf, type Chooser } from '../flora/choose'
import { thinned, treeH, treeX, treeY, type LatticeRule } from '../flora/lattice'
import type { StreetTrees } from './streettrees'

export interface FarLevel {
  /** cells of the lattice along a tile's side */
  cells: number
  /** one card for `stride` x `stride` cells, this much wider than the tree it is */
  stride: number
  wide: number
  /** drawn out to this far, metres */
  edge: number
}
export const FAR_LEVELS: readonly FarLevel[] = [
  { cells: 40, stride: 1, wide: 1, edge: 1500 },
  { cells: 120, stride: 2, wide: 1.7, edge: 3000 },
  { cells: 240, stride: 4, wide: 2.8, edge: 6000 },
]
export const levelSize = (l: FarLevel, cellM: number): number => l.cells * cellM

export interface Land {
  /** canopy height and ground at site (x east, y north) */
  canopyAt: (x: number, y: number) => number
  heightAt: (x: number, y: number) => number
}

export interface WoodsEnv {
  rule: LatticeRule
  chooser: Chooser
  /** flora class index at site (x, y), -1 none */
  classAt: (x: number, y: number) => number
  mapped: StreetTrees | null
  /** may nothing grow at site (x, y): a road, a roof, a car park, a stream (keepout.ts) */
  keptOut?: (x: number, y: number) => boolean
  /** does site (x, y) lie in water? Not even a surveyed tree stands there */
  wet?: (x: number, y: number) => boolean
  land: Land
}

export interface WoodsTile {
  /** per card: world x, y, z and its scale against the grown plant */
  at: Float32Array
  /** per card: row + stand, yaw, width, hand-over stamp */
  inst: Float32Array
  n: number
  /** lowest and highest point of any of them, world y */
  lo: number
  hi: number
}

/** the canopy at the tree itself, under which the bake says "road" or "roof" though the middle of its cell was woods */
const STANDS_ON = 1

export function woodsTile(tx: number, ty: number, level: FarLevel, env: WoodsEnv): WoodsTile {
  const { rule, land, mapped, chooser } = env, { cellM, minH } = rule
  const N = level.cells, M = 3, W = N + 2 * M, i0 = tx * N - M, j0 = ty * N - M
  // the height of the tree in each cell, 0 for none, with a rim for who stands round whom
  const tall = new Float32Array(W * W)
  for (let b = 0; b < W; b++) for (let a = 0; a < W; a++) {
    const i = i0 + a, j = j0 + b, x0 = (i + 0.5) * cellM, y0 = (j + 0.5) * cellM
    if (mapped?.at(i, j, cellM, land.canopyAt)) { tall[b * W + a] = -1; continue }
    const h = land.canopyAt(x0, y0)
    if (h < minH || thinned(i, j, rule.density)) continue
    tall[b * W + a] = treeH(i, j, h, rule.heightScale)
  }
  const crowd = (a: number, b: number, x: number, y: number): boolean => {
    let n = 0
    for (let q = Math.max(0, b - M); q <= Math.min(W - 1, b + M); q++) for (let p = Math.max(0, a - M); p <= Math.min(W - 1, a + M); p++) {
      if (!tall[q * W + p]) continue
      const i = i0 + p, j = j0 + q
      const dx = treeX(i, j, (i + 0.5) * cellM, cellM) - x, dy = treeY(i, j, (j + 0.5) * cellM, cellM) - y
      if (dx * dx + dy * dy <= STAND_R * STAND_R && ++n >= STAND_N) return true
    }
    return false
  }
  const at: number[] = [], inst: number[] = []
  let lo = Infinity, hi = -Infinity
  const canopyWorld = (x: number, z: number) => land.canopyAt(x, -z)
  const k = level.stride
  for (let b = M; b < M + N; b += k) for (let a = M; a < M + N; a += k) {
    // the tallest stands for its neighbours
    let pa = -1, pb = 0, best = 0
    for (let q = b; q < b + k; q++) for (let p = a; p < a + k; p++) {
      const h = tall[q * W + p]
      const as = h < 0 ? 8 : h // a surveyed street tree has its own height, asked for below
      if (as > best) { best = as; pa = p; pb = q }
    }
    if (pa < 0) continue
    const i = i0 + pa, j = j0 + pb, x0 = (i + 0.5) * cellM, y0 = (j + 0.5) * cellM
    let x: number, y: number, h: number, kind: string | undefined
    const set = tall[pb * W + pa] < 0 ? mapped!.at(i, j, cellM, land.canopyAt) : null
    if (set) { x = set.x; y = set.y; h = set.h; kind = set.kind }
    else {
      x = treeX(i, j, x0, cellM); y = treeY(i, j, y0, cellM); h = tall[pb * W + pa]
      if (land.canopyAt(x, y) < STANDS_ON || mapped?.near(x, y) || env.keptOut?.(x, y)) continue
    }
    if (env.wet?.(x, y)) continue
    const z = -y, row = chooseKind({ x, z, h, kind }, crowd(pa, pb, x, y), env.classAt(x, y), chooser), grown = chooser.kinds[row]?.height ?? 1
    const ground = land.heightAt(x, y)
    if (!Number.isFinite(ground)) continue
    at.push(x, ground, z, h / grown)
    inst.push(row + standAmong(canopyWorld, x, z) * STAND_PACK, yawOf(x, z), wideOf(x, z, h, grown) * level.wide, FAR_STAMP)
    if (ground < lo) lo = ground
    if (ground + h > hi) hi = ground + h
  }
  return { at: Float32Array.from(at), inst: Float32Array.from(inst), n: at.length / 4, lo, hi }
}
/** a card that owns all of its pixels (lodmath.ts CARD) */
export const FAR_STAMP = 0

/** how near and how far any part of a square tile is from the eye, on the ground */
export function reachOf(tx: number, ty: number, size: number, ex: number, ey: number): [near: number, far: number] {
  const x0 = tx * size, y0 = ty * size
  const nx = Math.max(x0 - ex, 0, ex - x0 - size), ny = Math.max(y0 - ey, 0, ey - y0 - size)
  const fx = Math.max(Math.abs(x0 - ex), Math.abs(x0 + size - ex)), fy = Math.max(Math.abs(y0 - ey), Math.abs(y0 + size - ey))
  return [Math.hypot(nx, ny), Math.hypot(fx, fy)]
}
