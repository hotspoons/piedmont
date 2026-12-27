// Where a mode is put when you switch to it. Pure: it asks the world through `Around`.
//
// The rule is one sentence: as near to where you were as there is room, standing if it stands and
// flying if it flies, facing the way you faced, with as much of your speed as it can use.
import type { Vec3 } from '../move/transport'
import { afloat } from './boat'
import { clamp, modeState, waterOver, type Around, type ModeState } from './motion'
import type { ModeRow } from './registry'

export interface From {
  at: Vec3
  yaw: number
  vel: Vec3
  /** there and nowhere else: whoever asks has already found the room */
  exact?: boolean
}

/** room for the body here: the four ways out of the spot are clear for its own width */
export function free(row: ModeRow, x: number, z: number, y: number, world: Around, margin = 0.5): boolean {
  const { radius, step } = row.body
  // from outside in, since a sweep that begins inside a wall need not report it
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const r = radius + margin
    if (world.sweep({ x: x + dx * r, y, z: z + dz * r }, { x: -dx * r, y: 0, z: -dz * r }, row.body, step)) return false
  }
  return true
}

/** the nearest standing room to (x, z), looking outward in rings; dry, if there is anywhere dry */
export function standingRoom(row: ModeRow, from: Vec3, world: Around, inside: (x: number, z: number) => boolean, reach = 60): Vec3 | null {
  let wet: Vec3 | null = null
  for (let r = 0; r <= reach; r += r < 6 ? 1 : r < 20 ? 2 : 5) {
    const n = r === 0 ? 1 : Math.min(24, Math.max(8, Math.round(r * 2)))
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2
      const x = from.x + Math.cos(a) * r, z = from.z + Math.sin(a) * r
      const y = world.support(x, z, from.y + 0.6)
      if (y === null) continue
      // on a roof you were standing on is fine; under one, in the middle of a house, is not
      if (inside(x, z) && (Math.abs(y - from.y) > 1 || (world.support(x, z, y + 300) ?? y) > y + 1)) continue
      if (!free(row, x, z, y, world)) continue
      if (waterOver(y, world.water(x, z)) > 0) { wet ??= { x, y, z }; continue }
      return { x, y, z }
    }
  }
  return wet
}

/** the nearest water a boat of this kind can lie in and turn round in, clear of everything; null when there is none within `reach` */
export function waterRoom(row: ModeRow, from: { x: number; z: number }, world: Around, reach = 300): Vec3 | null {
  if (row.medium !== 'water') return null
  const m = row.motion, long = row.board?.size[0] ?? row.body.radius
  const need = (m?.model === 'boat' ? m.draft : 0.25) + 0.15, r0 = (m?.model === 'boat' ? m.length / 2 : long) + 0.4
  for (let r = 0; r <= reach; r += r < 20 ? 2 : r < 100 ? 6 : 15) {
    const n = r === 0 ? 1 : Math.min(32, Math.max(8, Math.round(r)))
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2, x = from.x + Math.cos(a) * r, z = from.z + Math.sin(a) * r
      const w = afloat(world, x, z)
      if (!w || w.depth < need) continue
      let open = true
      for (let k = 0; k < 8 && open; k++) { const e = afloat(world, x + Math.cos((k * Math.PI) / 4) * r0, z + Math.sin((k * Math.PI) / 4) * r0); open = !!e && e.depth >= need }
      if (open && free(row, x, z, w.y, world, Math.max(0.3, r0 - row.body.radius))) return { x, y: w.y, z }
    }
  }
  return null
}

export function placeMode(row: ModeRow, from: From, world: Around, inside: (x: number, z: number) => boolean): ModeState {
  const { at, yaw } = from
  if (from.exact) { const s = modeState(at, yaw); s.grounded = true; return s }
  const ground = world.support(at.x, at.z, at.y + 0.6) ?? at.y
  const pace = Math.max(0, Math.sin(yaw) * from.vel.x - Math.cos(yaw) * from.vel.z)
  const m = row.motion
  const s = modeState({ x: at.x, y: ground, z: at.z }, yaw)
  if (row.medium === 'water') {
    s.at = waterRoom(row, at, world) ?? standingRoom(row, at, world, inside) ?? s.at
    s.grounded = true
    s.speed = Math.min(pace, m?.model === 'boat' ? m.cruise : 10)
    s.vel = { x: Math.sin(yaw) * s.speed, y: 0, z: -Math.cos(yaw) * s.speed }
    return s
  }
  if (m?.model === 'air') {
    const wing = m.craft.flight === 'wing' || m.craft.flight === 'flap'
    const high = at.y - ground
    // what hovers, or has feet, can stand where you stood, if there is room for it there
    const spot = (!wing || m.legs) && high < 3 ? standingRoom(row, at, world, inside, 25) : null
    if (spot) { s.at = spot; s.grounded = true } else s.at.y = Math.max(at.y, ground + m.height)
    const stall = m.craft.stallMs
    const v = wing && !spot ? Math.max(m.start ?? stall * 1.5, Math.min(pace, Math.max(m.start ?? 0, stall * 4))) : spot ? 0 : Math.min(pace, 30)
    s.vel = { x: Math.sin(yaw) * v, y: 0, z: -Math.cos(yaw) * v }
    s.speed = v
    return s
  }
  // out on the water the shore is as far as it is
  s.at = standingRoom(row, at, world, inside, afloat(world, at.x, at.z) ? 400 : 60) ?? s.at
  s.grounded = true
  const most = m?.model === 'wheels' ? m.cruise : m?.model === 'legs' ? m.run : 60
  const v = clamp(pace, 0, most)
  s.vel = { x: Math.sin(yaw) * v, y: 0, z: -Math.cos(yaw) * v }
  s.speed = v
  return s
}
