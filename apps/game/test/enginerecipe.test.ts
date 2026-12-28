// An engine by its data sheet: what may be written, when each cylinder fires, and how fast it turns under a rider. That the
// simulator makes the right note of it is checked where the simulator runs: `node pipelines/sounds/engines.mjs check`.
import { describe, expect, it } from 'vitest'
import { Drivetrain } from '@apex/enginesim'
import { engineKind, engineShares } from '../src/game/audio/passing'
import { ENGINE_LOOPS } from '../src/game/audio/slots'
import { engineScript, firingAt, firingOrder, leanOf, litres, recipeFaults, type EngineRecipe } from '../src/game/vehicle/enginerecipe'
import { gearboxOf } from '../src/game/vehicle/enginesound'
import { RidingEngine, type EngineLoad } from '../src/game/vehicle/riding'
import { resolveVehicle } from '../src/game/vehicles/check.mjs'
import { defOfDoc, docOf } from '../src/game/vehicles/compile'
import { VEHICLES } from '../src/game/vehicles/library'

const base: EngineRecipe = { layout: 'inline', cylinders: 4, bore_mm: 80, stroke_mm: 80, idle_rpm: 800, redline_rpm: 6000 }
const ids = ['kei', 'box-truck', 'plain-truck', 'city-bus', 'plain-bus', 'panel-van', 'plain-van', 'road-bike', 'plain-motorcycle', 'motorcycle', 'atv', 'motorboat', 'jetski', 'plane', 'helicopter']
const recipes = [...new Set([...ids, ...VEHICLES.list().map((v) => v.id)])].map((id) => VEHICLES.get(id)!).map((v) => [v.id, v.def.sounds?.recipe as EngineRecipe | undefined] as const).filter((x): x is readonly [string, EngineRecipe] => !!x[1])

describe('a recipe', () => {
  it('is right in every vehicle of the library that has one, and becomes a script', () => {
    expect(recipes.length).toBe(ids.length)
    for (const [id, r] of recipes) {
      expect(recipeFaults(r), id).toEqual([])
      expect(engineScript(r).match(/add_cylinder\(/g)!.length, id).toBe(r.cylinders)
    }
  })
  it('has the size its figures give', () => {
    const size = Object.fromEntries(recipes.map(([id, r]) => [id, litres(r)]))
    expect(size.kei).toBeCloseTo(0.658, 2); expect(size['box-truck']).toBeCloseTo(6.69, 1); expect(size.plane).toBeCloseTo(5.92, 1); expect(size.motorcycle).toBeCloseTo(1.2, 1)
  })
  it('leaves the passenger cars the engine they had', () => {
    for (const id of ['everyday-car', 'hero-car', 'muscle', 'supercar', 'taxi']) expect(recipes.some(([r]) => r === id), id).toBe(false)
  })
  it('fires evenly unless it is told not to', () => {
    expect(firingOrder(base)).toEqual([1, 3, 4, 2])
    expect(firingAt(base)).toEqual([0, 540, 180, 360])
    expect(firingAt({ ...base, cylinders: 2, firing_deg: [0, 270] })).toEqual([0, 270])
    // a two-stroke has them all in one turn
    expect(firingAt({ ...base, cylinders: 2, strokes: 2 })).toEqual([0, 180])
  })
  it('puts a two-stroke\'s cylinder down twice, half a round apart', () => {
    const s = engineScript({ ...base, cylinders: 1, strokes: 2 })
    expect(s.match(/ignition\.connect_wire\(wire\d, (\d+)/g)).toEqual(['ignition.connect_wire(wire0, 0', 'ignition.connect_wire(wire1, 360'])
  })
  it('stands a radial all the way round', () => {
    const r: EngineRecipe = { ...base, layout: 'radial', cylinders: 9 }
    expect(new Set(Array.from({ length: 9 }, (_, i) => leanOf(r, i + 1))).size).toBe(9)
    expect(firingOrder(r)).toEqual([1, 3, 5, 7, 9, 2, 4, 6, 8])
  })
  it('says what is wrong', () => {
    expect(recipeFaults({ ...base, firing_order: [1, 2, 3] })[0]).toMatch(/each of the 4/)
    expect(recipeFaults({ ...base, firing_order: [1, 2, 2, 4] })).toHaveLength(1)
    expect(recipeFaults({ ...base, firing_deg: [0, 180, 90, 540] })[0]).toMatch(/rise/)
    expect(recipeFaults({ ...base, layout: 'radial' })[0]).toMatch(/odd/)
    expect(recipeFaults({ ...base, redline_rpm: 500 })[0]).toMatch(/idle/)
    expect(recipeFaults({ ...base, strokes: 3 as never })[0]).toMatch(/2 or 4/)
    expect(() => engineScript({ ...base, cylinders: 0 })).toThrow()
  })
  it('goes with a car to its document and back, and to the row of what is not a car', () => {
    const kei = VEHICLES.get('kei')!
    expect(kei.doc!.audio.recipe).toMatchObject({ cylinders: 3 })
    const again = resolveVehicle(defOfDoc('mine', 'Mine', kei.doc!)).def!
    expect(docOf(again)!.audio.recipe).toEqual(kei.doc!.audio.recipe)
    expect(VEHICLES.get('motorcycle')!.row.engine).toMatchObject({ idle: 950, redline: 5500 })
    expect(VEHICLES.get('bicycle')!.row.engine).toBeUndefined()
  })
})

describe('the revs of what one rides', () => {
  const load = (o: Partial<EngineLoad>): EngineLoad => ({ how: 'wheels', speed: 0, top: 60, effort: 0, free: false, parked: false, ...o })
  const after = (l: EngineLoad, seconds: number, e = new RidingEngine()) => { for (let i = 0; i < seconds * 60; i++) e.tick(1 / 60, l, 1000, 6000); return e }
  it('idles at rest and stays under the redline', () => {
    for (const how of ['wheels', 'boat', 'wing'] as const) expect(after(load({ how }), 4).rpm, how).toBeCloseTo(1000, -1)
    for (const how of ['wheels', 'boat', 'wing', 'rotor'] as const) { const e = after(load({ how, speed: 90, effort: 1, free: true }), 8); expect(e.rpm, how).toBeLessThanOrEqual(6000); expect(e.rpm, how).toBeGreaterThan(5000) }
  })
  it('changes up as it goes faster: the revs fall though the speed rises', () => {
    const e = new RidingEngine(), l = load({ effort: 1 })
    let falls = 0, high = 0
    for (let i = 0; i < 1200; i++) { l.speed = i / 20; e.tick(1 / 60, l, 1000, 6000); high = Math.max(high, e.rpm); if (e.rpm < high - 900) { falls++; high = e.rpm } }
    expect(falls).toBe(4)
  })
  it('holds a rotor at its speed whatever the lever says', () => {
    const lazy = after(load({ how: 'rotor', effort: 0 }), 8).rpm, hard = after(load({ how: 'rotor', effort: 1 }), 8).rpm
    expect(hard / lazy).toBeLessThan(1.05)
    expect(after(load({ how: 'rotor', parked: true }), 8).rpm).toBeCloseTo(1000, -1)
  })
})

describe('the gearbox of a car with an engine of its own', () => {
  it('keeps every one of them between its idle and its redline, and does not hunt between two gears', () => {
    for (const id of ids) {
      const doc = VEHICLES.get(id)!.doc
      if (!doc) continue
      const spec = gearboxOf(doc), box = new Drivetrain(spec), top = (doc.engine.redline_rpm * 2 * Math.PI * spec.tyreRadius) / (60 * spec.finalDrive * spec.gearRatios.at(-1)!)
      expect(recipes.find(([r]) => r === id)![1].redline_rpm, id).toBeGreaterThanOrEqual(spec.redlineRpm)
      let changes = 0, was = 0
      for (let i = 0; i < 3600; i++) {
        box.update((top * 0.95 * i) / 3600, 1, 1 / 60)
        if (box.gear !== was) { changes++; was = box.gear }
        if (!box.shifting) { expect(box.rpm, id).toBeGreaterThanOrEqual(spec.idleRpm); expect(box.rpm, id).toBeLessThanOrEqual(spec.redlineRpm) }
      }
      expect(changes, id).toBe(spec.gearRatios.length - 1)
    }
  })
})

describe('the engines of the traffic', () => {
  it('go by weight', () => { expect([190, 1500, 9000].map(engineKind)).toEqual(['bike', 'car', 'truck']) })
  it('share out between two recordings, and the shares make one', () => {
    for (const rows of Object.values(ENGINE_LOOPS)) for (let rpm = 400; rpm < 9000; rpm += 130) {
      const s = engineShares(rows, rpm, [])
      expect(s.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6)
      expect(s.filter((v) => v > 0).length).toBeLessThanOrEqual(2)
    }
    expect(engineShares(ENGINE_LOOPS.car, 1700, [])).toEqual([0, 1, 0])
  })
})
