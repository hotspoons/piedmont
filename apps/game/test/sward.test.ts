import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { lodView } from '../src/flora/lodmath'
import { BLADES, keepAtM, LEAVES, litterKeep, litterRing, PATCH_M, PatchDraws, RINGS, ringFor } from '../src/flora/sward'
import { tuftKeep, tuftRing } from '../src/flora/tufts'
import { FloorMap, floorUniforms } from '../src/flora/undergrowth'
import { footing } from '../src/world/footing'
import { bedsOf } from '../src/world/beds'
import { KIT } from '../src/world/dressingdraw'
import { planDressing } from '../src/world/dressing'

describe('the list of patches', () => {
  const flat = () => 0
  // four planes that let everything through
  const open = () => { lodView.planes.fill(0); for (let k = 3; k < 16; k += 4) lodView.planes[k] = 1e6 }
  const draws = () => new PatchDraws(RINGS.map(() => new THREE.InstancedBufferGeometry()), RINGS.map(() => 1), new THREE.Material(), 'test')
  const cells = (d: PatchDraws) => d.group.children.flatMap((m) => { const g = (m as THREE.Mesh).geometry as THREE.InstancedBufferGeometry, a = g.getAttribute('aCell'); return Array.from({ length: g.instanceCount }, (_, i) => `${a.getX(i)},${a.getY(i)}`) })
  it('covers all the ground within reach, each patch once, whatever lies there and however fast the eye came', () => {
    open()
    const d = draws()
    for (const [x, z] of [[0, 0], [-3056.3, 1320.8], [5012.3, -777.7]]) {
      // one frame at each place, no queue between them
      d.update(flat, new THREE.Vector3(x, 1.5, z), 60, (n) => ringFor(n))
      const c = cells(d), have = new Set(c)
      expect(have.size).toBe(c.length)
      for (let a = 0; a < 6.28; a += 0.4) for (const r of [0, 5, 20, 40, 57]) expect(have.has(`${Math.floor((x + Math.cos(a) * r) / PATCH_M) * PATCH_M},${Math.floor((z + Math.sin(a) * r) / PATCH_M) * PATCH_M}`)).toBe(true)
    }
  })
  it('draws the nearest patches with every blade and asks nothing of ground that has no height', () => {
    open()
    const d = draws()
    d.update((x) => (x > 0 ? NaN : 0), new THREE.Vector3(-2, 1.5, 2), 60, (n) => ringFor(n))
    expect((d.group.children[0] as THREE.Mesh).visible).toBe(true)
    for (const c of cells(d)) expect(Number(c.split(',')[0])).toBeLessThan(0)
  })
  it('a tuft patch always holds more tufts than the shader wants', () => {
    for (let r = 1; r < 300; r += 3) expect([1, 0.5, 0.22][tuftRing(r, 300)]).toBeGreaterThanOrEqual(tuftKeep(r, 300) - 1e-9)
  })
})

describe('what the ground may grow', () => {
  it('is known all round the eye the moment it is put down, and blends between the zones', () => {
    floorUniforms.uSwSheet.value = new THREE.Texture()
    const f = new FloorMap(new THREE.Texture())
    f.update(new THREE.Vector3(1000, 0, -500), () => 0, (x) => [1, x > 1000 ? 1 : 0])
    expect(f.version).toBe(1)
    const b = floorUniforms.uFloorBox.value, d = floorUniforms.uFloorMap.value!.image.data as Uint8Array
    const at = (x: number, z: number) => { const n = 256, i = Math.floor((x - b.x) * b.z * n), j = Math.floor((z - b.y) * b.z * n), o = (j * n + i) * 4; return [d[o + 1], d[o + 2]] }
    expect(at(900, -500)).toEqual([255, 0])
    expect(at(1100, -300)).toEqual([255, 255])
    // the eye drives on: rows are asked a few a frame, and the old picture stands until the new one is whole
    f.update(new THREE.Vector3(1070, 0, -500), () => 0, () => [0, 0])
    expect(at(1100, -300)).toEqual([255, 255])
  })
})

describe('blades by distance', () => {
  it('a mesh always holds more blades than the shader wants, so nothing is missing at a change of mesh', () => {
    for (const q of [1, 0.5, 0.25]) for (let d = 0.5; d < 112; d += 0.25) {
      expect(RINGS[ringFor(d, q)].share).toBeGreaterThanOrEqual(keepAtM(d, q) - 1e-9)
      expect([1, 0.5, 0.22, 0.09][litterRing(d, q)]).toBeGreaterThanOrEqual(litterKeep(d, q) - 1e-9)
    }
    expect(BLADES * RINGS[RINGS.length - 1].share).toBeGreaterThan(20 - 1)
    expect(LEAVES).toBeGreaterThan(50)
  })
})

const box = (w: number, d: number): [number, number][] => [[0, 0], [w, 0], [w, d], [0, d]]
describe('a house on a hill', () => {
  it('its floor clears the highest ground and its foundation reaches under the lowest', () => {
    for (const k of [0, 0.02, 0.1, 0.2]) {
      const g = (x: number, y: number) => 50 + x * k + y * k * 0.5
      const s = footing(box(14, 9), g, 7, true)!
      const hi = g(14, 9), lo = g(0, 0)
      expect(s.foot).toBeLessThan(lo)
      if (hi - lo < 2.6) expect(s.base).toBeGreaterThan(hi + 0.3)
      // the roof is where it was measured, give or take what the floor needs under it
      expect(s.base + s.height).toBeGreaterThan((lo + hi) / 2 + 6.9)
    }
  })
  it('uses a whole storey of slope as a storey, and opens no window underground', () => {
    const g = (_x: number, y: number) => 20 + y * 0.4
    const ring = box(14, 9), s = footing(ring, g, 7, true)!
    expect(s.base).toBeLessThan(g(0, 9) - 2)
    expect(s.base).toBeGreaterThan(g(0, 0))
    const plan = planDressing({ ring, height_m: s.height, area_m2: 126, grounds: s.grounds, kind: 'house' }, KIT, { base: s.base, street: [7, 30] })
    for (const p of plan) if (p.part.startsWith('window-')) expect(p.at[2]).toBeGreaterThan(g(p.at[0], p.at[1]))
    const door = plan.find((p) => p.part === 'door-front-panelled')!
    expect(door.at[2]).toBeGreaterThan(g(door.at[0], door.at[1]) - 0.13)
  })
  it('plants shrubs clear of the door, and the same ones every time', () => {
    let n = 0
    for (let i = 0; i < 30; i++) {
      const ring = box(14, 9).map(([x, y]) => [x + i * 31, y + i * 7] as [number, number])
      const d = { bd: { ring, height_m: 6, area_m2: 126, kind: 'house' }, base: 0, street: [i * 31 + 7, i * 7 - 12] as [number, number] }
      const a = bedsOf(d, KIT)
      expect(bedsOf(d, KIT)).toEqual(a)
      const door = planDressing(d.bd, KIT, { street: d.street }).find((p) => p.part === 'door-front-panelled')!
      for (const b of a) if (Math.abs(-b.z - door.at[1]) < 1.6) expect(Math.abs(b.x - door.at[0])).toBeGreaterThan(1)
      n += a.length
    }
    expect(n).toBeGreaterThan(150)
  })
})
