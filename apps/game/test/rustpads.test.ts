import { describe, expect, it } from 'vitest'
import { Between, Pads, type Raw } from '../../../rust/web/pads'

type Made = Raw & { buttons: { value: number; pressed: boolean }[]; axes: number[] }
const made = (mapping: GamepadMappingType, buttons: number, axes: number[], index = 0): Made => ({ index, id: `pad ${index}`, mapping, connected: true, buttons: Array.from({ length: buttons }, () => ({ value: 0, pressed: false })), axes })
const press = (p: Made, i: number, on: boolean) => { p.buttons[i] = { value: +on, pressed: on } }
/** as Chrome on a Mac reads an Xbox-shaped pad, before it has said anything, and where it rests */
const mac = (index = 0) => made('', 15, Array(10).fill(0), index)
const REST = [0.004, 0.004, 0.004, -1, -1, 0.004, 0, 0, 0, 3.2857]
const still = (v?: Float64Array) => expect(Array.from(v!)).toEqual(Array(21).fill(0))
const on = (v?: Float64Array) => Array.from(v!).flatMap((x, i) => (x > 0.5 ? [i] : []))

describe('pads of a browser', () => {
  it('has none where there is none', () => { expect(new Pads().read([null, { ...mac(), connected: false }])).toBeUndefined() })
  it('takes a standard pad as it is', () => {
    const pads = new Pads(), p = made('standard', 17, [0, 0, 0, 0])
    still(pads.read([null, p]))
    for (let i = 0; i < 17; i++) { press(p, i, true); expect(on(pads.read([p]))).toEqual([i]); press(p, i, false) }
    p.buttons[7] = { value: 0.3, pressed: true }
    expect(pads.read([p])![7]).toBe(0.3)
    p.axes[0] = -0.9
    expect(pads.read([p])![17]).toBe(-0.9)
  })
  it('hears nothing of one at rest, before its first report and after it', () => {
    const pads = new Pads(), p = mac()
    still(pads.read([p]))
    p.axes = [...REST]
    still(pads.read([p]))
    still(pads.read([p]))
  })
  it('finds each button of one without a mapping', () => {
    const pads = new Pads(), p = mac()
    p.axes = [...REST]
    for (const [raw, is] of [[0, 0], [1, 1], [3, 2], [4, 3], [6, 4], [7, 5], [10, 8], [11, 9], [12, 16], [13, 10], [14, 11]]) { press(p, raw, true); expect(on(pads.read([p]))).toEqual([is]); press(p, raw, false) }
  })
  it('finds its D-pad, eight ways', () => {
    const pads = new Pads(), p = mac(), [up, down, left, right] = [12, 13, 14, 15]
    p.axes = [...REST]
    ;[[up], [up, right], [right], [down, right], [down], [down, left], [left], [up, left]].forEach((is, i) => { p.axes[9] = Math.fround(-1 + (i * 2) / 7); expect(on(pads.read([p]))).toEqual(is) })
    p.axes[9] = 3.2857
    still(pads.read([p]))
  })
  it('finds both triggers, from nothing to all', () => {
    const pads = new Pads(), p = mac()
    pads.read([p])
    for (const [raw, is] of [[4, 6], [3, 7]]) {
      p.axes = [...REST]
      for (const [v, to] of [[-1, 0], [-0.5, 0.25], [0, 0.5], [1, 1]]) { p.axes[raw] = v; expect(pads.read([p])![is]).toBeCloseTo(to) }
    }
  })
  it('lets a stick drive once it has moved, and takes no value none can have', () => {
    const pads = new Pads(), p = mac()
    p.axes = [...REST]
    p.axes[0] = 0.4
    still(pads.read([p]))
    p.axes[0] = -0.8
    expect(pads.read([p])![17]).toBe(-0.8)
    p.axes[0] = 0.1
    expect(pads.read([p])![17]).toBe(0.1)
    p.axes[5] = 3.3
    expect(pads.read([p])![20]).toBe(0)
    p.axes[5] = 1
    expect(pads.read([p])![20]).toBe(1)
  })
  it('goes to the one that was used last', () => {
    const pads = new Pads(), a = made('standard', 17, [0, 0, 0, 0]), b = mac(1)
    pads.read([a, b])
    b.axes = [...REST]
    press(a, 0, true)
    expect(on(pads.read([a, b]))).toEqual([0])
    press(a, 0, false)
    still(pads.read([a, b]))
    press(b, 3, true)
    expect(on(pads.read([a, b]))).toEqual([2])
    b.connected = false
    still(pads.read([a, b]))
  })
  it('shakes the one that is read, where there is something to shake', () => {
    const pads = new Pads(), said: unknown[] = [], a = made('standard', 17, [0, 0, 0, 0]), b = { ...made('standard', 17, [0, 0, 0, 0], 1), vibrationActuator: { playEffect: (how: string, o: object) => { said.push([how, o]); return Promise.reject(new Error('not now')) } } }
    pads.shake([a, b], [1, 1, 100])
    pads.read([a, b])
    press(b, 0, true)
    pads.read([a, b])
    pads.shake([a, b], [0.5, 0.25, 90])
    expect(said).toEqual([['dual-rumble', { startDelay: 0, duration: 90, strongMagnitude: 0.5, weakMagnitude: 0.25 }]])
    press(b, 0, false)
    pads.read([a, b])
    press(a, 0, true)
    pads.read([a, b])
    pads.shake([a, b], [1, 1, 100])
    expect(said.length).toBe(1)
  })
})

describe('a pad between two pictures', () => {
  const held = (v: number, i = 0) => { const p = new Float64Array(21); p[i] = v; return p }
  const on = (b: Between, i = 0) => (b.take()?.[i] ?? 0) > 0.5
  it('keeps a press that was over before the picture came', () => {
    const b = new Between()
    b.note(held(0)); expect(on(b)).toBe(false)
    b.note(held(1)); b.note(held(0))
    expect([on(b), on(b), on(b)]).toEqual([true, false, false])
  })
  it('has a button that is let go and pressed again up once in between', () => {
    const b = new Between()
    b.note(held(1)); expect([on(b), on(b)]).toEqual([true, true])
    b.note(held(0)); b.note(held(1))
    expect([on(b), on(b), on(b)]).toEqual([false, true, true])
    b.note(held(0)); expect([on(b), on(b)]).toEqual([false, false])
  })
  it('counts every tap of a quick thumb at 30 pictures a second', () => {
    const b = new Between()
    let taps = 0, was = false
    // (down for 20 ms and up for 60, twelve times; a picture every 33 ms)
    for (let t = 0; t < 1200; t += 4) {
      b.note(held(t < 960 && t % 80 < 20 ? 1 : 0))
      if (t % 33 < 4) { const now = on(b); if (now && !was) taps++; was = now }
    }
    expect(taps).toBe(12)
  })
  it('hands sticks and half pulled triggers on as they are, and forgets all when nobody looks', () => {
    const b = new Between(), p = held(0.3, 7)
    p[17] = -0.6
    b.note(p)
    expect([b.take()![7], b.take()![17]]).toEqual([0.3, -0.6])
    b.note(held(1)); b.hush()
    expect(on(b)).toBe(false)
    b.note(undefined); expect(b.take()).toBe(undefined)
  })
})
