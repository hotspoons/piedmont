// WHERE THE ROCKS LIE IN A STREAM. What it runs over and how rough the survey is there (streambed.ts) say how many and
// how big: boulders and ledges in a rocky reach and up its steep banks, cobbles on a gravel one, next to none in sand
// and none in mud. They are laid by the ground's own points, so a block of ground (streammesh.ts) brings its rocks
// with it, the same ones each time.
//
// Pure: no THREE, no tuning, no DOM.
import { drain } from './budget'
import type { StreamBeds } from './streambed'

export interface RockPlace { x: number; y: number; z: number; /** m along its longest side */ size: number; yaw: number; type: string; seed: number }
/** one big enough to bump into: a box about its middle, turned about the upright */
export interface RockBox { key: string; x: number; y: number; z: number; hx: number; hy: number; hz: number; yaw: number }

/** what the bake says of a stream without a rock type of its own: the Piedmont's commonest */
const PLAIN = 'schist'
/** rocks to a square metre, by what the stream runs over */
const EACH_M2 = [0, 0.004, 0.05, 0.11]

/** stable 0..1 */
const hash = (a: number, b: number): number => {
  let h = Math.imul(Math.round(a * 16), 73856093) ^ Math.imul(Math.round(b * 16), 19349663)
  h = Math.imul(h ^ (h >>> 13), 0x5bd1e995)
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296
}

/** The rocks of one block of ground, `much` of them (1: all). `patch` is the block's points. */
export function rockPlaces(beds: StreamBeds, patch: { pos: Float32Array; bed: Float32Array; points?: number }, ground: (x: number, z: number) => number, open: (x: number, z: number) => boolean, much: number): RockPlace[] {
  return drain(rocking(beds, patch, ground, open, much))
}
export function* rocking(beds: StreamBeds, patch: { pos: Float32Array; bed: Float32Array; points?: number }, ground: (x: number, z: number) => number, open: (x: number, z: number) => boolean, much: number): Generator<void, RockPlace[]> {
  const out: RockPlace[] = []
  const { pos, bed } = patch
  for (let i = 0; i < (patch.points ?? bed.length / 2); i++) {
    if (i % 256 === 0) yield
    if (bed[i * 2] < 0.25) continue
    const px = pos[i * 3], pz = pos[i * 3 + 2], chance = hash(px, pz)
    // a point stands for about a cell of 1.5 m
    if (chance > 0.25 * much * 2.25) continue
    const n = beds.near(px, pz)
    if (!n || n.whole < 1) continue
    // roughness of the survey, and how fast it falls: a pool between two rapids is nearly bare
    const wild = Math.min(1.8, 0.35 + n.rough / 9 + n.slope * 12)
    if (chance >= EACH_M2[n.bed] * wild * much * 2.25) continue
    const a = hash(pz, px + 7), b = hash(px + 31, pz), c = hash(px, pz + 57)
    const x = px + (a - 0.5) * 1.4, z = pz + (b - 0.5) * 1.4
    const clear = open(x, z)
    yield
    if (!clear) continue
    // many small and few big; the big ones where it is wild, and none wider than a third of the stream
    const big = n.bed === 3 ? 0.4 + 1.9 * c * c * wild : 0.2 + 0.5 * c * c
    const size = Math.min(big, 0.3 + n.half * 0.6)
    out.push({ x, z, y: ground(x, z), size, yaw: b * Math.PI * 2, type: n.line.rock ?? PLAIN, seed: Math.floor(c * 1e6) })
  }
  return out
}
