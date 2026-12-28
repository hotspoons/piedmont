// The game's own ways of getting about, run in Node as the measure of crates/engine/src/modes: the same world, the
// same hands. `tests/modes.rs` is the other side.
import { loadRapier } from '@apex/engine/physics/rapier'
import { addStatic, Terrain } from '@apex/engine/physics/terrain'
import { PhysicsWorld } from '@apex/engine/physics/world'
import { PhysicsAround } from '../../apps/game/src/game/modes/collide'
import { modeState, STILL, stepMode, type Intent } from '../../apps/game/src/game/modes/motion'
import { modeRow } from '../../apps/game/src/game/modes/registry'
import { hill } from './car-twin'

export { loadRapier }
/** a pond, 2 m deep, with waves on it */
const water = (x: number, z: number) => (x > -48 && x < -8 && z > 20 && z < 70 ? { y: 0.1, depth: 2 } : null)
const land = { groundAt: hill, physGroundAt: hill, edgeDistance: (_x: number, z: number) => Math.abs(z) - 12, waterAt: water, waveAt: (x: number, z: number) => 0.12 * Math.sin(x * 0.6) + 0.08 * Math.sin(z * 0.9) }
/** a house, a low platform to step on to, a wall, a trunk, a quay at the pond */
const BOXES: [string, number[], number[]][] = [['structure', [18, 0, -14], [4, 6, 5]], ['structure', [0, 0, -18], [3, 0.2, 3]], ['structure', [60, 0, 0], [0.4, 8, 40]], ['prop', [6, 0, 9], [0.3, 5, 0.3]], ['structure', [-7, 0, 40], [1.2, 0.6, 20]]]

/** what the hands do, a second at a time (`hands` in tests/modes.rs) */
export function hands(seed: number) {
  let s = seed >>> 0
  const pick = (of: number[]) => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return of[(s >>> 8) % of.length] }
  return (first: boolean, was: Intent): Intent => (first
    ? { fwd: pick([1, 1, 0.6, 0, -0.5, -1]), side: pick([0, 0, 0.5, -0.4, 1, -1]), strafe: pick([0, 0, 0, 1, -0.7]), turn: pick([0, 0, 0.6, -1]), lift: pick([0, 0, 1, -1]), nose: pick([0, 0, 0.8, -0.5]), boost: pick([0, 1]) > 0, jump: pick([0, 0, 1]) > 0, stunt: pick([0, 1]) > 0 }
    : { ...was, jump: false, stunt: false })
}
export function ride(id: string, seed: number, from: [number, number, number, number, number], seconds: number, first = false): number[][] {
  const phys = new PhysicsWorld({ maxSteps: 1 }), terrain = new Terrain(phys, hill, { tile: 64, cells: 64, radius: 180, minCoverage: 0.15 }), out: number[][] = []
  for (const [layer, [x, y, z], size] of BOXES) addStatic(phys, { kind: 'box', x, y, z, size: size as [number, number, number], layer: layer as 'structure' })
  terrain.update(from[0], from[2], 1000)
  const around = new PhysicsAround(() => ({ phys }) as never, () => land), row = modeRow(id), s = modeState({ x: from[0], y: from[1], z: from[2] }, from[3])
  s.vel = { x: Math.sin(from[3]) * from[4], y: 0, z: -Math.cos(from[3]) * from[4] }
  s.speed = from[4]
  s.grounded = from[1] < 5
  const next = hands(seed)
  let c: Intent = STILL, t = 0
  for (let i = 0; i < seconds * 60; i++) {
    c = next(i % 60 === 0, c)
    if (i % 30 === 0) terrain.update(s.at.x, s.at.z, 1000)
    phys.step(1 / 120)
    // pictures are not all as long as each other
    const dt = [1 / 60, 1 / 40, 1 / 130][i % 3]
    stepMode(row, s, c, dt, around, first)
    t += dt
    if (i % 15 !== 14) continue
    const n = (v: boolean) => (v ? 1 : 0), w = s.stunt
    out.push([s.at.x, s.at.y, s.at.z, s.vel.x, s.vel.y, s.vel.z, s.yaw, s.pitch, s.roll, s.phase, n(s.stalled), n(s.grounded), s.speed, s.slide, s.look.yaw, s.steer, s.effort, s.lever, n(s.parked), s.path, s.asked, n(s.lit), n(s.wet), s.bump, s.climb, w ? w.way : 9, w ? w.turned : 0])
  }
  return out
}
