import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { FloorMap, floorUniforms } from '../src/flora/undergrowth'
import { SMALL } from '../src/flora/understorey'
import * as T from '../src/tuning'
import { bloomOn, installUpkeepChunks, setUpkeepAmounts, upkeep, upkeepNow, upkeepUniforms, upkeepVersion } from '../src/visuals/upkeep'
import { KINDS, litterIn } from '../src/world/litter'
import { Strays } from '../src/world/strays'
import { amountsAt, EFFECTS, localAmount, lotOf, placeOf, resolveUpkeep, UPKEEP, UPKEEP_DEFAULT, UpkeepAsk, UpkeepField } from '../src/world/upkeep'

const box = (x: number, y: number, w: number, d: number): [number, number][] => [[x, y], [x + w, y], [x + w, y + d], [x, y + d]]

describe('the scale of upkeep', () => {
  it('runs from nothing at all to the last variant, and never the other way', () => {
    expect(Object.values(amountsAt(0)).every((v) => v === 0)).toBe(true)
    for (const v of UPKEEP) expect(amountsAt(v.level)).toEqual(v.amounts)
    for (const e of EFFECTS) if (e !== 'spread') for (let l = 0; l < 1; l += 0.05) expect(amountsAt(l + 0.05)[e], `${e} at ${l}`).toBeGreaterThanOrEqual(amountsAt(l)[e] - 1e-9)
  })
  it('opens with the variant the game has as its own, and the knob starts there', () => {
    expect(T.UPKEEP).toBe(resolveUpkeep(UPKEEP_DEFAULT)!.level)
  })
  it('takes a name, a number or a table, and nothing else', () => {
    expect(resolveUpkeep('worn')!.level).toBe(0.65)
    expect(resolveUpkeep(0.5)!.amounts.weeds).toBeGreaterThan(resolveUpkeep('lived-in')!.amounts.weeds)
    const own = resolveUpkeep({ label: 'Dry town', like: 'worn', amounts: { litter: 0, rust: 7 } })!
    expect([own.label, own.amounts.litter, own.amounts.rust, own.amounts.walls]).toEqual(['Dry town', 0, 1, resolveUpkeep('worn')!.amounts.walls])
    for (const bad of ['filthy', NaN, null, undefined, [], { like: 'filthy' }]) expect(resolveUpkeep(bad)).toBeNull()
    // the named tables are nobody's to change
    expect(resolveUpkeep('worn')!.amounts.litter).toBeGreaterThan(0)
  })
  it('holds a table of its own until the knob is moved', () => {
    const a = new UpkeepAsk(), own = a.ask({ like: 'worn', amounts: { litter: 0 } })!
    expect(a.at(own.level).amounts.litter).toBe(0)
    expect(a.at(0.7).amounts.litter).toBeGreaterThan(0)
    expect(a.ask('filthy')).toBeNull()
    expect(a.at(own.level).amounts.litter).toBe(0)
  })
})

describe('how a place is kept', () => {
  it('comes from the land, the road beside it and the lot', () => {
    expect(placeOf({ use: 'industrial' })).toBeGreaterThan(placeOf({ use: 'retail' }))
    expect(placeOf({ use: 'retail' })).toBeGreaterThan(placeOf({ use: 'residential' }))
    expect(placeOf({ use: 'golf_course' })).toBeLessThan(placeOf({ use: 'residential' }))
    expect(placeOf({ use: 'residential', road: 'primary', d: 2 })).toBeGreaterThan(placeOf({ use: 'residential', road: 'primary', d: 120 }) + 0.1)
    expect(lotOf({ ring: box(0, 0, 9, 12), tags: { start_date: '1920' } })).toBeGreaterThan(lotOf({ ring: box(0, 0, 9, 12), tags: { start_date: '2015' } }))
  })
  it('changes from one yard to the next, and is the same every time', () => {
    const f = new UpkeepField(), g = new UpkeepField(), homes = Array.from({ length: 12 }, (_, i) => ({ ring: box(i * 24, 0, 12, 9) }))
    expect(f.add(homes)).toBe(true)
    expect(f.add(homes)).toBe(false)
    g.add([...homes].reverse())
    const v = homes.map((_, i) => f.at(i * 24 + 6, 6, 0.45))
    expect(Math.max(...v) - Math.min(...v)).toBeGreaterThan(0.35)
    expect(homes.map((_, i) => g.at(i * 24 + 6, 6, 0.45))).toEqual(v)
    expect(f.lotAt(5000, 5000)).toBe(0)
  })
  it('does nothing anywhere to an effect that is off', () => {
    expect(localAmount(0, 1, 1)).toBe(0)
    expect(localAmount(0.5, 1, 0.6)).toBeCloseTo(0.8)
    expect(localAmount(0.5, 0, 0.6)).toBeCloseTo(0.2)
  })
  it('is in the ground map the shaders read, in the channel nothing else has', () => {
    floorUniforms.uSwSheet.value = new THREE.Texture()
    const f = new FloorMap(new THREE.Texture())
    f.update(new THREE.Vector3(0, 0, 0), () => 0, () => [1, 0, 0.4], (x, _z, base) => (x > 0 ? base + 0.4 : base))
    const b = floorUniforms.uFloorBox.value, d = floorUniforms.uFloorMap.value!.image.data as Uint8Array
    const a = (x: number, z: number) => d[(Math.floor((z - b.y) * b.z * 256) * 256 + Math.floor((x - b.x) * b.z * 256)) * 4 + 3]
    expect([a(-50, 10), a(50, 10)]).toEqual([102, 204])
  })
})

describe('what stands along the lines', () => {
  const all = () => 1, open = () => true
  it('is nothing where the place is kept, more the less it is, and never in the way', () => {
    const s = new Strays()
    s.add([[0, 0], [300, 0]], 'fence')
    const n = (a: number) => s.within(-10, -10, 310, 10, () => a, open).length
    expect(n(0)).toBe(0)
    expect(n(0.7)).toBeGreaterThan(n(0.35))
    expect(n(1)).toBeGreaterThan(100)
    expect(s.within(-10, -10, 310, 10, all, (x) => x < 100).every((p) => p.x < 100)).toBe(true)
  })
  it('is the same plants whichever tiles ask, each in one tile, all of kinds that exist', () => {
    const s = new Strays()
    s.add([[3, 5], [90, 41]], 'rail')
    const whole = s.within(-16, -64, 112, 16, all, open), parts = []
    for (let i = -1; i < 7; i++) for (let j = -4; j < 1; j++) parts.push(...s.within(i * 16, j * 16, (i + 1) * 16, (j + 1) * 16, all, open))
    const key = (p: { x: number; z: number }) => `${p.x.toFixed(4)},${p.z.toFixed(4)}`
    expect(parts.map(key).sort()).toEqual(whole.map(key).sort())
    for (const p of whole) expect(SMALL.some((k) => k.id === p.id), p.id).toBe(true)
  })
  it('stands outside a wall, whichever way round its ring is drawn', () => {
    for (const ring of [box(0, 0, 40, 30), box(0, 0, 40, 30).reverse()]) {
      const s = new Strays()
      s.add(ring, 'wall', true)
      const out = s.within(-16, -48, 64, 16, all, open)
      expect(out.length).toBeGreaterThan(20)
      for (const p of out) expect(p.x > 0 && p.x < 40 && -p.z > 0 && -p.z < 30, `${p.x} ${p.z}`).toBe(false)
    }
  })
})

describe('litter', () => {
  const count = (a: number, keeps: (x: number, z: number) => number, d = 1) => { let n = 0; for (let i = -10; i < 10; i++) for (let j = -10; j < 10; j++) n += litterIn(i, j, { amount: () => a, keeps }, d).length; return n }
  it('lies in gutters and not in lanes, and there is less of it at a lower level of detail', () => {
    expect(count(0, () => 1)).toBe(0)
    expect(count(1, () => 0)).toBe(0)
    expect(count(0.8, () => 1)).toBeGreaterThan(count(0.3, () => 1))
    expect(count(0.8, () => 1, 0.3)).toBeLessThan(count(0.8, () => 1) * 0.5)
  })
  it('has sacks and tyres only where nobody looks after the place, and only against something', () => {
    const kinds = (a: number, k: number) => { const s = new Set<number>(); for (let i = -20; i < 20; i++) for (let j = -20; j < 20; j++) for (const b of litterIn(i, j, { amount: () => a, keeps: () => k }, 1)) s.add(b.kind); return s }
    const big = KINDS.map((k, i) => (k[2] >= 0.45 ? i : -1)).filter((i) => i >= 0)
    expect(big.every((i) => kinds(1, 1).has(i))).toBe(true)
    expect(big.some((i) => kinds(0.3, 1).has(i) || kinds(1, 0.5).has(i))).toBe(false)
    expect(kinds(0.3, 1).size).toBeGreaterThan(6)
  })
})

describe('what the shaders read', () => {
  it('is written once for every program, and says when to plant again', () => {
    installUpkeepChunks()
    const std = THREE.UniformsUtils.clone(THREE.ShaderLib.standard.uniforms) as Record<string, { value: unknown }>
    for (const k of ['uUpA', 'uUpB', 'uUpC', 'uUpD'] as const) expect(std[k].value, `${k} must be shared, not cloned`).toBe(upkeepUniforms[k].value)
    expect(std.uUpMap.value).toBe(floorUniforms.uFloorMap.value)
    const was = upkeepVersion
    expect(setUpkeepAmounts(amountsAt(0.65))).toBe(true)
    expect(setUpkeepAmounts(amountsAt(0.65))).toBe(false)
    expect([upkeepVersion, upkeepNow.weeds]).toEqual([was + 1, amountsAt(0.65).weeds])
    expect(upkeepUniforms.uUpA.value[2]).toBeCloseTo(amountsAt(0.65).weeds)
    setUpkeepAmounts(amountsAt(0))
    // the dirt goes on before the snow and the wet, and only on what asks for it
    const C = THREE.ShaderChunk as unknown as Record<string, string>
    expect(C.lights_physical_fragment.indexOf('upThing(')).toBeLessThan(C.lights_physical_fragment.indexOf('material.diffuseColor'))
    expect(upkeep(new THREE.MeshStandardMaterial(), 'car').defines).toMatchObject({ STANDARD: '', UPKEEP: 2 })
  })
  it('has dandelions in April and clover in June, and nothing in flower at New Year', () => {
    expect(bloomOn(116)[0]).toBeGreaterThan(0.9)
    expect(bloomOn(160)[1]).toBeGreaterThan(0.9)
    expect(Math.max(...bloomOn(1))).toBeLessThan(0.05)
  })
})
