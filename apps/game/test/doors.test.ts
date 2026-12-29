// The doors as the game runs them: a real cell's meshes, the real physics, somebody walking in and a
// car driving into its garage. Nothing here is drawn; what is drawn is the geometry that is checked.
import { beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { loadRapier, rapier } from '@apex/engine/physics/rapier'
import { addStatic } from '@apex/engine/physics/terrain'
import { Vehicle } from '@apex/engine/physics/vehicle'
import { PhysicsWorld } from '@apex/engine/physics/world'
import { defaultVehicle, toDriveProfile, toVehicleSpec } from '../src/game/vehicle/vehicles'
import { STILL, stepMode } from '../src/game/modes/motion'
import { PhysicsAround } from '../src/game/modes/collide'
import { modeRow, type ModeId } from '../src/game/modes/registry'
import { modeState } from '../src/game/modes/motion'
import { Interiors, type Visitor } from '../src/world/interiors/interiors'
import type { Stood } from '../src/world/interiors/doorplan'
import { onStair } from '../src/world/interiors/stairs'
import { STYLE } from '../src/world/buildingstyle'
import { buildMassing, type MassInput } from '../src/world/massing'
import { dressBuilding, planBuilding, type DressBuild } from '../src/world/dressingdraw'
import { footprintBoxes, footprintKey } from '../src/game/world/footprintboxes'
import type { WorldPhysics } from '../src/game/world/physics'

import { garageFloor } from '../src/world/dressing'
import { flooded, planInterior } from '../src/world/interiors/rooms'

type P2 = [number, number]
beforeAll(async () => { await loadRapier() })

const ring: P2[] = [[-7, -4.5], [7, -4.5], [7, 4.5], [-7, 4.5]]
const mass: MassInput = { ring, height: 6, area: 126, rect: { yaw_deg: 0, w: 14, d: 9 }, base: 0.4, foot: -0.6, style: -1 }
const bd = { ring, height_m: 6, area_m2: 126, rect: mass.rect, grounds: [0, 0, 0, 0], garage: { wall: 0, t: 10.5, w: 2.9 }, kind: 'house' }
const here: Stood = { mass, house: { bd, base: 0.4, street: [0, -30] }, street: [0, -30] }

/** the same house somewhere else is another house: its porch, its steps and its bays go by where it stands */
const moved = (dx: number, floor: number): Stood => {
  const r = ring.map(([x, y]): P2 => [x + dx, y]), b = { ...bd, ring: r }
  return { mass: { ...mass, ring: r, base: floor }, house: { bd: b, base: floor, street: [dx, -30] }, street: [dx, -30] }
}

async function scene(stood = here) {
  const mass = stood.mass, ring = mass.ring, dx = ring[0][0] + 7
  const m = await buildMassing([mass], null)
  const cell = new THREE.Group()
  const geo = (o: Record<string, [ArrayLike<number>, number]>, idx: ArrayLike<number>) => {
    const g = new THREE.BufferGeometry()
    for (const [k, [a, n]] of Object.entries(o)) g.setAttribute(k, new THREE.BufferAttribute(Float32Array.from(a), n))
    g.setIndex(new THREE.BufferAttribute(Uint32Array.from(idx), 1))
    return g
  }
  const walls = new THREE.Mesh(geo({ position: [m.pos, 3], normal: [m.norm, 3], color: [m.col, 3], fwall: [m.fw, 4] }, m.idx), new THREE.MeshStandardMaterial())
  walls.name = 'buildings:massing'
  const d: DressBuild = { pos: [], col: [], pal: [], lay: [], idx: [], pane: [], paneSize: [] }
  if (stood.house) dressBuilding(d, stood.house.bd, mass.base, stood.street, () => 0, 4)
  const trim = new THREE.Mesh(geo({ position: [d.pos, 3], color: [d.col, 3], pane: [d.pane, 4], paneSize: [d.paneSize, 2] }, d.idx), new THREE.MeshStandardMaterial())
  trim.geometry.computeVertexNormals()
  trim.name = 'buildings:dressing'
  cell.add(walls, trim)

  const phys = new PhysicsWorld({ hz: 120 }), R = rapier()
  phys.world.createCollider(R.ColliderDesc.cuboid(200, 1, 200).setTranslation(0, -1, 0))
  let box: ReturnType<typeof addStatic>[] = []
  const stand = () => { box = footprintBoxes(ring, 0).map((b) => addStatic(phys, { kind: 'box', x: b.x, y: 3, z: -b.y, size: [b.hx, 3, b.hy], layer: 'structure' })) }
  stand()
  const world = {
    phys,
    hollow: (r: P2[], on: boolean) => { expect(footprintKey(r)).toBe(footprintKey(ring)); if (on) for (const c of box.splice(0)) phys.world.removeRigidBody(c.parent()!); else stand() },
  } as unknown as WorldPhysics
  const it = new Interiors({ ground: () => 0, inside: (x, y) => Math.abs(x - dx) < 7 && Math.abs(y) < 4.5, street: () => stood.street, lamps: () => {} })
  it.addCell(cell, [stood])
  phys.step(1 / 60)
  return { it, phys, world, walls, trim }
}
const at = (o: Partial<Visitor>): Visitor => ({ x: 0, y: 0, z: 0, vx: 0, vz: 0, half: 0.3, height: 1.8, vehicle: false, ...o })
/** open the building up and let it settle */
const settle = (s: Awaited<ReturnType<typeof scene>>, who: Visitor, secs: number, things: { x: number; z: number }[] = []) => {
  for (let t = 0; t < secs; t += 1 / 60) { s.it.update(1 / 60, who, things, s.world); s.phys.step(1 / 60) }
}
const boundsOf = (o: THREE.Object3D) => { o.updateMatrixWorld(true); return new THREE.Box3().setFromObject(o) }

describe('a building near the player', () => {
  it('is opened up, looks the same shut, and is put back as it was', async () => {
    const s = await scene(), before = [...s.walls.geometry.index!.array], trim = [...s.trim.geometry.index!.array]
    settle(s, at({ z: 20 }), 0.3)
    expect(s.it.stats.open).toBe(1)
    expect([...s.walls.geometry.index!.array]).not.toEqual(before)
    // the same wall, in pieces: what the cell lost, the group has
    const area = (m: THREE.Mesh) => {
      const g = m.geometry, p = g.getAttribute('position'), ix = g.index?.array ?? [...Array(p.count).keys()]
      let sum = 0
      const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]
      for (let i = 0; i < ix.length; i += 3) sum += new THREE.Triangle(a.fromBufferAttribute(p, ix[i]), b.fromBufferAttribute(p, ix[i + 1]), c.fromBufferAttribute(p, ix[i + 2])).getArea()
      return sum
    }
    let after = area(s.trim)
    s.it.root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && m.material === s.trim.material) after += area(m) })
    const was = s.trim.geometry.index!.array.slice()
    s.it.reset()
    expect([...s.walls.geometry.index!.array]).toEqual(before)
    expect([...s.trim.geometry.index!.array]).toEqual(trim)
    expect(was).not.toEqual(s.trim.geometry.index!.array)
    expect(after).toBeCloseTo(area(s.trim), 3)
    expect(s.it.root.children).toHaveLength(0)
    s.phys.free()
  })

  it('its front door swings into the house, and its garage door goes up under the ceiling', async () => {
    const s = await scene(), [front, garage] = ['hinge', 'lift'].map((k) => s.it.doorsNear(0, 0).find((d) => d.door.kind === k)!.door)
    settle(s, at({ x: front.at[0], y: 0.4, z: -front.at[1] + 1 }), 2)
    const leaf = s.it.root.children[0].children.filter((c) => !c.matrixAutoUpdate)
    const b = boundsOf(leaf[leaf.length - 1])
    // indoors is up the site, which is down the world's z
    expect(b.max.z).toBeLessThan(-front.at[1] + 0.12)
    expect(b.min.z).toBeLessThan(-front.at[1] - 0.8)
    expect(b.max.x - b.min.x).toBeLessThan(0.3)
    settle(s, at({ x: garage.at[0], z: -garage.at[1] + 5, vz: -3, half: 0.95, height: 1.4, vehicle: true }), 3)
    const ceiling = s.it.at(garage.at[0], garage.at[1] + 1)!.rooms.find((r) => r.use === 'garage')!.ceiling
    expect(leaf).toHaveLength(5)
    for (const l of leaf.slice(0, 4)) {
      const q = boundsOf(l)
      expect(q.min.y).toBeGreaterThan(garage.z + garage.h - 0.15)
      expect(q.max.y).toBeLessThan(ceiling + 0.12)
      expect(q.max.z).toBeLessThan(-garage.at[1] + 0.12)
    }
    // and shut again once they have gone
    settle(s, at({ z: 25 }), 5)
    expect(s.it.doorsNear(0, 0).map((d) => d.open)).toEqual([0, 0])
    s.phys.free()
  })

  it('a shop door parts in the middle, each half to its own side', async () => {
    const s = await scene({ mass: { ...mass, height: 5, base: 0.1, style: STYLE.retail }, street: [0, -30] })
    const door = s.it.doorsNear(0, 0).find((d) => d.door.kind === 'slide')!.door, x = door.at[0]
    settle(s, at({ x, y: 0.1, z: -door.at[1] + 1 }), 2)
    const leaves = s.it.root.children[0].children.filter((c) => !c.matrixAutoUpdate).map(boundsOf).filter((b) => Math.abs((b.min.x + b.max.x) / 2 - x) < 3)
    expect(leaves).toHaveLength(2)
    const [a, b] = leaves.sort((p, q) => p.min.x - q.min.x)
    expect(a.max.x).toBeLessThan(x - door.w / 2 + 0.1)
    expect(b.min.x).toBeGreaterThan(x + door.w / 2 - 0.1)
    s.phys.free()
  })

  it('opens for somebody else on foot, not for one who only stands there, and opens nothing up for them', async () => {
    const s = await scene(), front = s.it.doorsNear(0, 0).find((d) => d.door.kind === 'hinge')!.door
    const them = at({ x: front.at[0], y: front.z, z: -front.at[1] + 1.8, vz: -1.2 }), me = at({ z: 25 })
    const run = (who: Visitor, others: Visitor[]) => { for (let t = 0; t < 4; t += 1 / 60) s.it.update(1 / 60, who, [], s.world, others); return s.it.doorsNear(0, 0).find((d) => d.door === front)!.open }
    expect(run(me, [{ ...them, vz: 0 }])).toBe(0)
    expect(run(me, [them])).toBe(1)
    expect(run(me, [])).toBe(0)
    expect(run(at({ z: 300 }), [them])).toBe(0)
    expect(s.it.stats.open).toBe(0)
    s.phys.free()
  })

  it('does not shut on a car that stands in the way', async () => {
    const s = await scene(), g = s.it.doorsNear(0, 0).find((d) => d.door.kind === 'lift')!.door, car = { x: g.at[0], z: -g.at[1] + 0.5 }
    settle(s, at({ ...car, half: 0.95, height: 1.4, vehicle: true }), 3)
    settle(s, at({ z: 20 }), 5, [car])
    expect(s.it.doorsNear(0, 0).find((d) => d.door === g)!.open).toBe(1)
    settle(s, at({ z: 20 }), 5)
    expect(s.it.doorsNear(0, 0).find((d) => d.door === g)!.open).toBe(0)
    s.phys.free()
  })
})

describe('going in', () => {
  const goIn = async (id: ModeId, kind: string, from: number, secs: number, stood = here) => {
    const s = await scene(stood), d = s.it.doorsNear(0, 0).find((q) => q.door.kind === kind)!.door, row = modeRow(id)
    const around = new PhysicsAround(() => s.world, () => ({ groundAt: () => 0, physGroundAt: () => 0, waterAt: () => null, edgeDistance: () => 0 }) as never)
    const m = modeState({ x: d.at[0], y: 0, z: -d.at[1] + from }, 0)
    m.grounded = true
    settle(s, at({ x: m.at.x, z: m.at.z }), 0.3)
    for (let t = 0; t < secs; t += 1 / 60) {
      stepMode(row, m, { ...STILL, fwd: 1 }, 1 / 60, around)
      settle(s, at({ ...m.at, vx: m.vel.x, vz: m.vel.z, half: row.body.radius, height: row.body.height, vehicle: row.motion?.model === 'wheels' }), 1 / 70)
    }
    s.phys.free()
    return { m, d }
  }
  it('a person walks up the step, through the front door, and stands on the floor', async () => {
    const { m, d } = await goIn('walk-third', 'hinge', 5, 4.5)
    expect(-m.at.z).toBeGreaterThan(d.at[1] + 1.5)
    expect(m.at.y).toBeCloseTo(0.4, 1)
  })
  it('whatever stands in front of the door: a porch, a step, a flight of stairs', async () => {
    const seen = new Set<string>()
    for (let k = 0; k < 15; k++) {
      const house = moved(k * 41, [0.25, 0.4, 1.3][k % 3]), s = await scene(house), d = s.it.doorsNear(k * 41, 0)[0] && s.it.doorsNear(k * 41, 0).find((q) => q.door.kind === 'hinge')!.door
      const around = new PhysicsAround(() => s.world, () => ({ groundAt: () => 0, physGroundAt: () => 0, waterAt: () => null, edgeDistance: () => 0 }) as never)
      const m = modeState({ x: d.at[0], y: 0, z: -d.at[1] + 6 }, 0), row = modeRow('walk-third')
      m.grounded = true
      for (let t = 0; t < 6; t += 1 / 60) {
        settle(s, at({ ...m.at }), 1 / 70)
        stepMode(row, m, { ...STILL, fwd: 1 }, 1 / 60, around)
      }
      for (const q of planBuilding(house.house!.bd, house.mass.base, house.street, 1)) if (/porch-floor|step|stair/.test(q.part)) seen.add(q.part)
      expect(-m.at.z, `house ${k}`).toBeGreaterThan(d.at[1] + 1)
      expect(m.at.y).toBeCloseTo(d.z, 1)
      s.phys.free()
    }
    expect(seen.size).toBe(3)
  })
  it('a shop with nothing drawn at its door gets a flight of steps where the ground is lower', async () => {
    for (const [base, kind] of [[0.1, 'slide'], [0.35, 'slide'], [0.42, 'slide'], [1.3, 'hinge']] as const) {
      const { m, d } = await goIn('walk-third', kind, 6, 6, { mass: { ...mass, height: 6, base, style: STYLE.retail }, street: [0, -30] })
      expect(-m.at.z, `floor at ${base}`).toBeGreaterThan(d.at[1] + 1)
      expect(m.at.y).toBeCloseTo(base, 1)
    }
  })
  it('and is stopped by the wall at the far side of the room', async () => {
    const { m } = await goIn('walk-third', 'hinge', 5, 12)
    expect(-m.at.z).toBeLessThan(4.4)
  })
  it('a fox goes in too, and a horse does not', async () => {
    const fox = await goIn('fox', 'hinge', 5, 6)
    expect(-fox.m.at.z).toBeGreaterThan(fox.d.at[1] + 0.5)
    const horse = await goIn('horse', 'hinge', 5, 6)
    expect(-horse.m.at.z).toBeLessThan(horse.d.at[1])
  })
  it('a car drives into the garage and stands on its floor; shut, the door stops it', async () => {
    // on the level, shut, and with its floor a hand and more over the drive
    for (const [open, z] of [[true, 0], [false, 0], [true, 0.3]] as const) {
      const high: Stood = { ...here, house: { ...here.house!, bd: { ...bd, garage: { ...bd.garage, z } } } }
      const s = await scene(z ? high : here), g = s.it.doorsNear(0, 0).find((q) => q.door.kind === 'lift')!.door
      const doc = defaultVehicle('hero-car'), p = toDriveProfile(doc), car = new Vehicle(s.phys, toVehicleSpec(doc, p), p)
      // facing -z, the way in
      car.place(g.at[0], car.contactDrop, -g.at[1] + 11, -Math.PI / 2)
      const { z: z0, y: z0y } = car.body.translation()
      let roll = 0
      for (let t = 0; t < 9; t += 1 / 60) {
        const q = car.body.translation(), v = car.body.linvel(), r = car.body.rotation(), inside = -q.z - g.at[1]
        const slow = Math.hypot(v.x, v.z)
        car.control({ throttle: slow < 3 && inside < 2.2 ? 0.4 : 0, brake: 0, steer: 0, handbrake: inside > 2.2 })
        s.it.update(1 / 60, open ? at({ x: q.x, y: 0, z: q.z, vx: v.x, vz: v.z, half: 0.95, height: 1.4, vehicle: true }) : at({ z: 25 }), [], s.world)
        s.phys.step(1 / 60)
        roll = Math.max(roll, Math.acos(Math.min(1, 1 - 2 * (r.x * r.x + r.z * r.z))) * 57.3)
      }
      const q = car.body.translation()
      expect(z0 - q.z).toBeGreaterThan(3)
      if (open) expect(-q.z).toBeGreaterThan(g.at[1] + 1.8)
      else expect(-q.z).toBeLessThan(g.at[1])
      expect(roll).toBeLessThan(12)
      expect(q.y).toBeLessThan(1.2 + z)
      if (z) { expect(g.z).toBeCloseTo(0.3); expect(q.y - z0y).toBeGreaterThan(0.2) }
      s.phys.free()
    }
  })
})

describe('a garage on ground that rises under the house', () => {
  const hill = (k: number) => (_x: number, y: number) => Math.max(0, y + 4.5) * k
  const at = (k: number, z?: number): Stood => ({ ...here, house: { ...here.house!, bd: { ...bd, garage: { ...bd.garage, z } } } })
  const deep = (it: ReturnType<typeof planInterior>) => { const r = it?.rooms.find((q) => q.use === 'garage')?.ring.map((q) => q[1]); return r ? Math.max(...r) - Math.min(...r) : 0 }
  it('opens: its floor clears the ground, and the drive goes up to it', () => {
    for (const k of [0.02, 0.04, 0.05]) {
      const g = hill(k)
      // as it was: the ground came up through the floor, and there was no garage, or half of one
      expect(deep(planInterior(at(k), g))).toBeLessThan(5)
      const z = garageFloor(bd.ring, bd.garage, g)!
      const it = planInterior(at(k, z), g)!, room = it.rooms.find((r) => r.use === 'garage')!
      expect(deep(it), `${k}`).toBeGreaterThan(6); expect(flooded(it, g)).toBe(false)
      expect(room.floor).toBeGreaterThan(0.05); expect(room.floor).toBeLessThanOrEqual(0.4)
      const [apron] = it.aprons
      expect((apron.z - apron.low) / apron.out).toBeLessThan(0.16); expect(apron.low).toBeLessThan(0.02)
    }
  })
  it('stays shut in a real hill, and has no ramp where it needs none', () => {
    const g = hill(0.5), z = garageFloor(bd.ring, bd.garage, g)!
    expect(planInterior(at(0.5, z), g)?.rooms.some((r) => r.use === 'garage') ?? false).toBe(false)
    expect(planInterior(at(0, garageFloor(bd.ring, bd.garage, () => 0)!), () => 0)!.aprons).toEqual([])
  })
})

describe('the stairs, on foot', () => {
  const tall = (height: number, over: Partial<MassInput> = {}): Stood => {
    const m = { ...mass, height, ...over }, b = { ...bd, height_m: height, garage: null as unknown as typeof bd.garage }
    return over.style !== undefined ? { mass: m, street: [0, -30] } : { mass: m, house: { bd: b, base: m.base, street: [0, -30] }, street: [0, -30] }
  }
  it.each([['a house', tall(8)], ['a tall house', tall(13)], ['offices', tall(16, { style: STYLE.grid })]] as [string, Stood][])('%s: up every flight and down again', async (_n, stood) => {
    const s = await scene(stood), door = s.it.doorsNear(0, 0)[0].door
    settle(s, at({ x: door.at[0], y: door.z, z: -door.at[1] + 1 }), 1.5)
    const plan = s.it.at(door.at[0] - Math.sin(door.yaw), door.at[1] - Math.cos(door.yaw))!
    expect(plan.stairs.length).toBeGreaterThan(0)
    const around = new PhysicsAround(() => s.world, () => ({ groundAt: () => 0, physGroundAt: () => 0, edgeDistance: () => 9, waterAt: () => null }))
    const row = modeRow('walk-third' as ModeId), first = plan.stairs[0], feet = onStair(first, 0, -0.6)
    const me = modeState({ x: feet[0], y: first.z0 + 0.02, z: -feet[1] }, first.yaw)
    /** walk to a point as the stick would: turned to it, and on */
    const to = (p: P2, secs = 12) => {
      for (let t = 0; t < secs; t += 1 / 60) {
        const dx = p[0] - me.at.x, dy = p[1] + me.at.z
        if (Math.hypot(dx, dy) < 0.15) return true
        me.look.yaw = Math.atan2(dx, dy)
        stepMode(row, me, { ...STILL, fwd: 1 }, 1 / 60, around)
        s.it.update(1 / 60, at({ x: me.at.x, y: me.at.y, z: me.at.z, vx: me.vel.x, vz: me.vel.z }), [], s.world)
        s.phys.step(1 / 60)
      }
      return false
    }
    for (const f of plan.stairs) {
      const side = f.open * (f.w / 2 + 0.5)
      expect(to(onStair(f, 0, -0.6))).toBe(true)
      expect(to(onStair(f, 0, f.run + 0.5)), `up to ${f.z1.toFixed(1)}, got to ${me.at.y.toFixed(1)}`).toBe(true)
      expect(me.at.y).toBeCloseTo(f.z1, 1)
      if (f.above) { to(onStair(f, side, f.run + 0.5)); to(onStair(f, side, -0.6)) }
    }
    for (const f of [...plan.stairs].reverse()) {
      expect(to(onStair(f, 0, -0.6)), `down to ${f.z0.toFixed(1)}, got to ${me.at.y.toFixed(1)}`).toBe(true)
      expect(me.at.y).toBeCloseTo(f.z0, 1)
      if (f.below) { to(onStair(f, side0(f), -0.6)); to(onStair(f, side0(f), f.run + 0.5)); to(onStair(f, 0, f.run + 0.5)) }
    }
    s.phys.free()
  })
  const side0 = (f: { open: number; w: number }) => f.open * (f.w / 2 + 0.5)
})
