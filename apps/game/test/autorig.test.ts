// Which parts of a model are its wheels (game/vehicles/rig/), tried on small vehicles made in code and written as real
// .glb files: with names and without, in parts, in one mesh and in one skin, lying on their side and in the wrong unit.
import { describe, expect, it } from 'vitest'
import { type Found, findWheels, dressWheels } from '../src/game/vehicles/rig/findwheels'
import { readGlb } from '../src/game/vehicles/rig/glbtree'
import { fitMatrix } from '../src/game/vehicles/rig/model'
import { cutWheels } from '../src/game/vehicles/rig/split'
import { arranged, opposite, resized, turned, wheelAt, withWheels } from '../src/game/vehicles/rig/change'
import { endOf, saysName } from '../src/game/vehicles/rig/words'
import * as M from './rigmodels'

const read = (parts: M.Part[], way?: number[]) => { const g = readGlb(M.glb(parts, way)); expect(g.error).toBeUndefined(); return g.model }
const find = (parts: M.Part[], way?: number[], o = {}) => findWheels(read(parts, way), o)
const over = (a: number[], b: number[]) => { const o = new Array<number>(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; return o }
const times = (k: number) => over([k, 0, 0, 0, 0, k, 0, 0, 0, 0, k, 0, 0, 0, 0, 1], M.GLTF_WAY)
const Z_UP = over([1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1], M.GLTF_WAY)
const NOSE_X = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], NOSE_BACK = [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1]

/** four wheels where they were put, front ones in front, left ones on the left */
function fourOf(f: Found, o: M.Four = {}, near = 0.03): void {
  expect(f.layout).toBe('car')
  expect(f.wheels.map((w) => `${w.axle}${w.side}`).sort()).toEqual(['0left', '0right', '1left', '1right'])
  for (const c of M.corners(o)) {
    const w = f.wheels.find((x) => (x.axle === 0) === (c.key[0] === 'F') && (x.side === 'left') === (c.key[1] === 'L'))!
    expect(Math.hypot(...w.at.map((v, k) => v - c.at[k])), `${c.key} is in its place`).toBeLessThan(near)
    expect(Math.abs(w.radius - c.r)).toBeLessThan(near)
    expect(Math.abs(w.width - c.w)).toBeLessThan(near * 2)
  }
}

describe('wheels by themselves', () => {
  for (const names of ['plain', 'words', 'german'] as const) it(`finds them by name: ${names}`, () => {
    const f = find(M.namedCar(names))
    fourOf(f)
    expect(f.sure).toBeGreaterThan(0.95)
    expect(f.doubts).toEqual([])
    for (const w of f.wheels) expect(w.nodes).toHaveLength(1)
  })
  for (const names of ['none', 'numbers'] as const) it(`finds them by shape: ${names}`, () => {
    const f = find(M.namedCar(names))
    fourOf(f)
    expect(f.sure).toBeGreaterThan(0.8)
    expect(f.wheels[0].why).toContain('round')
  })
  it('believes the names about which end is the front, whichever way the file faces', () => {
    for (const way of [M.GLTF_WAY, NOSE_X, NOSE_BACK]) fourOf(find(M.namedCar('plain'), way))
  })
  it('stands up a model that lies on its side, and reads one in centimetres, millimetres or no unit at all', () => {
    const up = find(M.namedCar('none'), Z_UP)
    fourOf(up)
    expect(up.fit.up).toBe('z')
    const cm = find(M.namedCar('none'), times(100))
    fourOf(cm)
    expect(cm.notes.join()).toContain('centimetres')
    fourOf(find(M.namedCar('none'), times(1000)))
    const one = find(M.mergedCar(), times(1 / 4.77))
    fourOf(one, {}, 0.06)
    expect(one.doubts.join()).toContain('how big')
    fourOf(find(M.mergedCar(), times(1 / 4.77), { length: 4.482 }), {}, 0.03)
  })
  it('straightens wheels that were drawn steered and leaning', () => {
    const f = find(M.parkedCar())
    fourOf(f)
    for (const w of f.wheels) { expect(w.axis).toBeDefined(); expect(w.cut).toBeUndefined() }
  })
})

describe('wheels in pieces and in one', () => {
  for (const grouped of [true, false]) it(`puts tyre, rim and disc together and lets the caliper stand still, ${grouped ? 'in groups' : 'loose'}`, () => {
    const f = find(M.partedCar(grouped))
    fourOf(f)
    for (const w of f.wheels) { expect(w.nodes.map((n) => n.split('_')[0]).sort()).toEqual(['BrakeDisc', 'Rim', 'Tyre']); expect(w.still.map((n) => n.split('_')[0])).toEqual(['Caliper']) }
  })
  it('finds four wheels in one mesh', () => { const f = find(M.oneMeshWheels()); fourOf(f); for (const w of f.wheels) expect(w.cut).toBe('parts') })
  it('takes them out of a car that is one mesh, and leaves the caliper unturned', () => {
    const model = read(M.mergedCar()), f = findWheels(model)
    fourOf(f)
    const cut = cutWheels(model, fitMatrix(f.fit), f.wheels), tris = (turns: boolean, w: number) => cut.filter((s) => s.turns === turns && s.wheel === w).reduce((n, s) => n + s.tris.length, 0)
    const whole = M.wheel(0.33, 0.22, 1).i.length / 3
    for (let w = 0; w < 4; w++) { expect(tris(true, w)).toBe(whole); expect(tris(false, w)).toBe(M.caliper(0.33, 1).i.length / 3) }
  })
  it('tells the copies of an instanced wheel apart', () => { const f = find(M.copiedWheels()); fourOf(f); expect(f.wheels.flatMap((w) => w.nodes).sort()).toEqual(['#2:0', '#2:1', '#2:2', '#2:3']) })
  it('finds them in one skin by the outline, and is not sure', () => {
    const f = find(M.fusedCar())
    fourOf(f, { w: 0.24 }, 0.05)
    expect(f.sure).toBeLessThan(0.6)
    expect(f.doubts.join()).toContain('one skin')
    for (const w of f.wheels) expect(w.cut).toBe('faces')
  })
})

describe('what is no road wheel', () => {
  for (const named of [true, false]) it(`leaves the spare and the steering wheel alone, ${named ? 'named' : 'nameless'}`, () => {
    const f = find([...M.namedCar(named ? 'plain' : 'none'), ...M.extras(named)])
    fourOf(f)
    expect(f.passed.length).toBe(3)
  })
  it('does not make a vehicle of a house, a table or a trailer', () => {
    for (const p of [M.house(), M.table()]) { const f = find(p); expect(f.wheels).toEqual([]); expect(f.layout).toBeNull(); expect(f.doubts.length).toBeGreaterThan(0) }
    const t = find(M.trailer())
    expect(t.layout).toBeNull()
    expect(t.doubts.join()).toContain('one axle')
  })
  it('says so when a wheel is missing', () => {
    const f = find(M.namedCar('plain').filter((p) => p.name !== 'Wheel_RL'))
    expect(f.wheels.length).toBe(3)
    expect(f.doubts.join()).toMatch(/none opposite it/)
  })
  it('does not trip over a file that is none', () => { expect(readGlb(new Uint8Array(40)).error).toBeTruthy(); expect(findWheels({ nodes: [] }).wheels).toEqual([]) })
})

describe('other vehicles', () => {
  it('a motorcycle, with names and without', () => {
    for (const named of [true, false]) { const f = find(M.motorcycle(named)); expect(f.layout).toBe('motorcycle'); expect(f.wheels.map((w) => w.side)).toEqual(['middle', 'middle']); expect(f.wheels[0].width).toBeLessThan(f.wheels[1].width); expect(f.bars).toContain('Handlebar') }
  })
  it('an ATV, a trike', () => { expect(find(M.atv()).layout).toBe('atv'); const t = find(M.trike()); expect(t.layout).toBe('trike'); expect(t.wheels.map((w) => w.side)).toEqual(['middle', 'left', 'right']) })
  it('a lorry of three axles, double tyres as one wheel', () => {
    const f = find(M.lorry())
    expect(f.layout).toBe('truck')
    expect(f.wheels).toHaveLength(6)
    expect(f.wheels.filter((w) => w.axle === 2).every((w) => w.width > 0.5 && w.nodes.length === 2)).toBe(true)
  })
})

describe('a wheel somebody put there', () => {
  it('takes what lies in its place', () => {
    const model = read(M.namedCar('none')), f = findWheels(model), w = f.wheels[0]
    const again = dressWheels(model, f.fit, f.wheels.map((x, i) => ({ at: x.at, radius: x.radius, width: x.width, axle: x.axle, side: x.side, sure: 1, why: i ? x.why : 'you put it there' })))
    expect(again.wheels[0].nodes).toEqual(w.nodes)
  })
})

describe('what a person changes', () => {
  const model = read(M.namedCar('none')), f = findWheels(model)
  it('takes a wheel away, finds it again where one points, and its twin', () => {
    const gone = withWheels(model, f, f.wheels.slice(0, 2))
    expect(gone.layout).toBeNull()
    const c = wheelAt(model, gone, [gone.wheels[0].at[0] - 2.7, 0.5, -0.89])
    expect(c.radius).toBeCloseTo(0.33, 2)
    const back = withWheels(model, gone, [...gone.wheels, c, opposite(c)])
    fourOf(back)
    expect(back.wheels.flatMap((w) => w.nodes).sort()).toEqual(['#2', '#3', '#4', '#5'])
    expect(back.fit.middle).toEqual(f.fit.middle.map((v) => expect.closeTo(v, 3)))
  })
  it('swaps the ends, twice is as before, and its nodes stay where they are', () => {
    const t = turned(f), w = dressWheels(model, t.fit, t.wheels).wheels
    expect(w.map((x) => x.nodes)).toEqual(t.wheels.map((x) => x.nodes))
    expect(t.wheels[0].nodes).not.toEqual(f.wheels[0].nodes)
    fourOf(turned(t))
  })
  it('makes it longer, wheels and all', () => { const b = resized(f, f.size.length * 2); expect(b.wheels[0].radius).toBeCloseTo(0.66, 2); expect(dressWheels(model, b.fit, b.wheels).wheels[0].nodes).toEqual(f.wheels[0].nodes) })
  it('counts axles from the front', () => { expect(arranged(f.wheels.map(({ at, radius, width }) => ({ at, radius, width }))).map((w) => w.axle)).toEqual([0, 0, 1, 1]) })
})

describe('names', () => {
  it('reads many spellings', () => {
    for (const n of ['wheel_FL', 'Wheel.Front.Left', 'FL_Wheel', 'wheelFL', 'RAD_VL', 'roue_avg', 'frontLeftTire.001', 'Tyre_LF', 'jante_avant_gauche']) { const s = saysName(n); expect(s.kind, n).toBe('wheel'); expect(s.front, n).toBe(true); expect(s.left, n).toBe(true) }
    for (const n of ['wheel_RR', 'Wheel_BR', 'Rad_HR', 'rearRightWheel', 'llanta_trasera_derecha']) { const s = saysName(n); expect(s.kind, n).toBe('wheel'); expect(s.front, n).toBe(false); expect(s.left, n).toBe(false) }
    for (const n of ['SteeringWheel', 'steering_wheel', 'Lenkrad', 'spare_wheel', 'WheelArch_FL', 'wheel_well', 'flywheel']) expect(saysName(n).kind, n).toBe('not')
    expect(saysName('Brake_Caliper_FL').kind).toBe('still')
    for (const n of ['Body', 'door_FL', 'Radio', 'trimming', 'Grimace']) expect(saysName(n).kind, n).not.toBe('wheel')
    expect([endOf('Headlight_L'), endOf('TailLight'), endOf('Door')]).toEqual([1, -1, 0])
  })
})
