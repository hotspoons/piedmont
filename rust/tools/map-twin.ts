// What map-fixtures.mjs runs in the game's own page: the site is the page's, the car and the modes are the game's.
// The solid world is the ground alone, on both sides: the native game has no trees, signs or fences yet to run into.
import { loadRapier } from '@apex/engine/physics/rapier'
import { Terrain } from '@apex/engine/physics/terrain'
import { Vehicle } from '@apex/engine/physics/vehicle'
import { PhysicsWorld } from '@apex/engine/physics/world'
import { PhysicsAround } from '../../apps/game/src/game/modes/collide'
import { modeState, STILL, stepMode, type Intent } from '../../apps/game/src/game/modes/motion'
import { modeRow } from '../../apps/game/src/game/modes/registry'
import { VEHICLES } from '../../apps/game/src/game/vehicles/library'
import { toDriveProfile, toVehicleSpec } from '../../apps/game/src/game/vehicle/vehicles'
import { standing } from '../../apps/game/src/game/vehicle/rapiercar'
import type { Site } from '../../apps/game/src/world/scene'

type Fine = (x: number, z: number) => boolean
const HOW = { tile: 64, cells: 64, radius: 180, minCoverage: 0.15 }
/** the driver at second t (`hands` in tests/map.rs): gentle, as on a road */
const wheel = (t: number, way: number) => (t < 1 ? { throttle: 0, brake: 0, steer: 0, handbrake: false } : { throttle: t < 9 ? 0.7 : t < 13 ? 0 : 0.5, brake: t >= 13 && t < 15 ? 0.6 : 0, steer: way * 0.25 * Math.sign(Math.sin(t * 0.8)), handbrake: false })
/** the rider at second t */
const rein = (t: number, way: number): Intent => ({ ...STILL, fwd: t < 1 ? 0 : 1, side: way * 0.4 * Math.sign(Math.sin(t * 0.7)), lift: t < 8 ? 1 : t < 14 ? 0 : -0.3, boost: t > 6 })

/** Somebody who keeps to the road and to 13 m/s: they look 9 m ahead along its line (`along` in tests/map.rs). */
function along(line: number[][], x: number, z: number, vx: number, vz: number, speed: number) {
  let near = 0, d = Infinity
  for (let i = 0; i < line.length; i++) { const e = (line[i][0] - x) ** 2 + (-line[i][1] - z) ** 2; if (e < d) { d = e; near = i } }
  const p = line[Math.min(line.length - 1, near + 1)], ax = p[0] - x, az = -p[1] - z
  // the turn from where it is going to where it should
  const off = speed > 1 ? Math.atan2(vx * az - vz * ax, vx * ax + vz * az) : 0
  return { throttle: speed < 13 ? 0.6 : 0, brake: speed > 15 ? 0.4 : 0, steer: Math.max(-1, Math.min(1, off * 1.5)), handbrake: false }
}
/** `road`: along the road with the grip there is; else the blind driver, with asphalt everywhere */
function drive(site: Site, id: string, way: number, road: boolean, x: number, z: number, yaw: number): number[][] {
  const doc = VEHICLES.get(id)!.doc!, p = toDriveProfile(doc), phys = new PhysicsWorld({ maxSteps: 1 }), out: number[][] = []
  const terrain = new Terrain(phys, site.physGroundAt, HOW)
  terrain.update(x, z, 1000)
  const v = new Vehicle(phys, toVehicleSpec(doc, p), p)
  v.setSurface((a, _y, b) => (road ? 1 - Math.max(0, Math.min(1, site.edgeDistance(a, b))) : 1))
  v.place(x, site.physGroundAt(x, z)! + 1.2, z, yaw)
  for (let i = 0; i < 24 * 120; i++) {
    const q = v.body.translation(), m = v.body.linvel(), c = road ? along(site.manifest.spine.coords, q.x, q.z, m.x, m.z, v.state.speed) : wheel(i / 120, way)
    v.control(standing(c, v.state.speed) ? { throttle: 0, brake: 0, steer: 0, handbrake: true } : c)
    phys.step(1 / 120)
    if (i % 60 !== 59) continue
    const t = v.body.translation()
    terrain.update(t.x, t.z, 1000)
    out.push([t.x, t.y, t.z, v.state.speed, v.state.grounded])
  }
  return out
}
function ride(site: Site, id: string, way: number, x: number, z: number, yaw: number): number[][] {
  const phys = new PhysicsWorld({ maxSteps: 1 }), terrain = new Terrain(phys, site.physGroundAt, HOW), out: number[][] = []
  terrain.update(x, z, 1000)
  // still water: the native game has no waves yet
  const land = { groundAt: site.physGroundAt, physGroundAt: site.physGroundAt, edgeDistance: () => -3, waterAt: site.waterAt }
  const around = new PhysicsAround(() => ({ phys }) as never, () => land), row = modeRow(id), s = modeState({ x, y: site.waterAt(x, z)?.y ?? site.physGroundAt(x, z)!, z }, yaw)
  s.grounded = true
  for (let i = 0; i < 24 * 60; i++) {
    if (i % 30 === 0) terrain.update(s.at.x, s.at.z, 1000)
    phys.step(1 / 60)
    stepMode(row, s, rein(i / 60, way), 1 / 60, around, false)
    if (i % 30 === 29) out.push([s.at.x, s.at.y, s.at.z, s.speed, s.grounded ? 1 : 0])
  }
  return out
}
/**
 * The jet ski's journey, and every height and water it asked for: too much for the repository. On a ground that is some
 * centimetres another it runs up a bank elsewhere and ends far off, so only on this one can the two be held to each other.
 */
export async function ski(site: Site, x: number, z: number, yaw: number): Promise<string> {
  await loadRapier()
  const g = new Map<string, number | null>(), w = new Map<string, ReturnType<Site['waterAt']>>()
  const spy = new Proxy(site, { get: (s, k) => k === 'physGroundAt' ? (a: number, b: number) => { const h = s.physGroundAt(a, b); g.set(`${a} ${b}`, h); return h } : k === 'waterAt' ? (a: number, b: number) => { const h = s.waterAt(a, b); w.set(`${a} ${b}`, h); return h } : s[k as keyof Site] })
  const out = ride(spy, 'jetski', 1, x, z, yaw)
  return [`from ${x} ${z} ${yaw}`, ...out.map((r) => `s ${r.join(' ')}`), ...[...g].map(([k, v]) => `g ${k} ${v ?? '-'}`), ...[...w].map(([k, v]) => `w ${k} ${v ? v.y : '-'} ${v ? v.depth : '-'}`)].join('\n')
}
/** places, one a line, and then whole journeys of 24 s, a line each half second */
export async function measure(site: Site, cx: number, cz: number, R: number, fine: Fine): Promise<string[]> {
  await loadRapier()
  const out: string[] = []
  let s = 1
  const next = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return (s >>> 8) / 0x1000000 }
  const text = (v: number | null) => (v === null ? '-' : String(v))
  for (let i = 0; i < 2000; i++) {
    const x = cx + (next() * 2 - 1) * R, z = cz + (next() * 2 - 1) * R
    if (!fine(x, z)) continue
    const w = site.waterAt(x, z), e = site.edgeInfo(x, z, -1, true).d, on = site.edgeDistance(x, z)
    out.push(['at', x, z, text(site.physGroundAt(x, z)), Number.isFinite(e) ? e : '-', site.insideBuilding(x, z, 0.01) ? 1 : 0, text(w && w.y), text(w && w.depth), on < 0 ? 1 : 0].join(' '))
  }
  // from the middle of the road, along it
  const from = (d: number) => { const at = site.manifest.spine.length_m! / 3 + d, a = site.spineAt(at).pos, b = site.spineAt(at + 2).pos; return [a.x, a.z, Math.atan2(b.z - a.z, b.x - a.x)] as const }
  for (const [id, way, d] of [['drive', 1, 0], ['taxi', -1, 60], ['kei', 1, -80]] as const) for (const road of [true, false]) { const a = from(d); out.push(`${road ? 'road' : 'car'} ${id} ${way} ${a.join(' ')}`, ...drive(site, id, way, road, ...a).map((r) => r.join(' '))) }
  for (const [id, way, d] of [['walk-third', 1, 0], ['horse', -1, 40], ['motorcycle', 1, -40], ['atv', -1, 80], ['bicycle', 1, 20], ['helicopter', 1, 0], ['plane', -1, -100]] as const) {
    const [x, z, yaw] = from(d), a = [x, z, yaw + Math.PI / 2] as const
    out.push(`ride ${id} ${way} ${a.join(' ')}`, ...ride(site, id, way, ...a).map((r) => r.join(' ')))
  }
  // a boat on the nearest water that is deep enough
  let sea: readonly [number, number] | null = null
  for (let r = 0; r < 4000 && !sea; r += 10) for (let k = 0; k < 60 && !sea; k++) { const x = cx + r * Math.cos(k * 0.1047), z = cz + r * Math.sin(k * 0.1047), w = site.waterAt(x, z); if (w && w.depth > 1 && fine(x, z)) sea = [x, z] }
  if (sea) for (const id of ['motorboat', 'jetski']) out.push(`ride ${id} 1 ${sea.join(' ')} 0.5`, ...ride(site, id, 1, ...sea, 0.5).map((r) => r.join(' ')))
  return out
}
