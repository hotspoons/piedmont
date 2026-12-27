// The traffic must keep moving, on any junction, and nobody may drive through anybody.
import { describe, expect, it } from 'vitest'
import { type Car, Drivers, type StepOpts } from '../src/game/traffic/drivers'
import { type NetJunction, type NetRoad, Network } from '../src/game/traffic/network'
import { rng } from '../src/game/traffic/traffic'

const line = (id: string, index: number, a: [number, number], b: [number, number], more: Partial<NetRoad> = {}): NetRoad => {
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]), d = { x: (b[0] - a[0]) / l, y: (b[1] - a[1]) / l }
  return { id, index, length_m: l, lanes: 2, twoWay: true, limit_ms: 13, at: (s) => ({ x: a[0] + d.x * s, y: a[1] + d.y * s }), dir: () => d, ...more }
}
/** two roads that cross at the origin */
const cross = (control: string, lanes = 2): Network => {
  const ew = line('ew', 0, [-300, 0], [300, 0], { lanes }), ns = line('ns', 1, [0, -300], [0, 300], { lanes })
  const back = 4 + lanes * 2, arm = (road: string, sgn: number, stop: boolean, phase: number) => ({ road, s: 300, sgn, stop, superior: phase === 0, phase, stop_x: road === 'ew' ? -sgn * back : 0, stop_y: road === 'ew' ? 0 : -sgn * back })
  const j: NetJunction = {
    id: 'x', x: 0, y: 0, control,
    approaches: [arm('ew', 1, false, 0), arm('ew', -1, false, 0), arm('ns', 1, control === 'two_way_stop', 1), arm('ns', -1, control === 'two_way_stop', 1)],
    phases: control === 'signals' ? [{ arms: [0, 1], green_s: 20, amber_s: 4, all_red_s: 2 }, { arms: [2, 3], green_s: 15, amber_s: 4, all_red_s: 2 }] : [],
  }
  return new Network([ew, ns], [j])
}
const fill = (net: Network, n: number, seed = 5) => {
  const r = rng(seed * 7919), d = new Drivers(net, r)
  for (let k = 0; k < n; k++) {
    const c = d.add(2.3)
    const road = k % 2, dir = ((k >> 1) % 2) as 0 | 1
    d.place(c, road, dir, 0, 20 + (k >> 2) * 22, 5)
  }
  return d
}
/** do two cars overlap? boxes, a hand's breadth slim */
const hit = (a: Car, b: Car): boolean => {
  const dx = b.x - a.x, dy = b.y - a.y
  if (dx * dx + dy * dy > 36) return false
  const ax = [[Math.cos(a.yaw), Math.sin(a.yaw)], [-Math.sin(a.yaw), Math.cos(a.yaw)], [Math.cos(b.yaw), Math.sin(b.yaw)], [-Math.sin(b.yaw), Math.cos(b.yaw)]]
  return ax.every(([x, y]) => {
    const r = (c: Car) => Math.abs(x * Math.cos(c.yaw) + y * Math.sin(c.yaw)) * (c.half - 0.1) + Math.abs(-x * Math.sin(c.yaw) + y * Math.cos(c.yaw)) * 0.8
    return Math.abs(dx * x + dy * y) < r(a) + r(b)
  })
}
const run = (d: Drivers, seconds: number, each?: (t: number) => void, o: StepOpts = {}) => {
  let hits = 0
  for (let t = 0; t < seconds * 30; t++) {
    d.step(1 / 30, o)
    each?.(t / 30)
    if (t % 6 === 0) for (let i = 0; i < d.cars.length; i++) for (let j = i + 1; j < d.cars.length; j++) if (!d.cars[i].out && !d.cars[j].out && hit(d.cars[i], d.cars[j])) hits++
  }
  return hits
}

describe('the network', () => {
  it('knows the turns of a crossing', () => {
    const net = cross('signals'), a = net.nodes[0].arms[0]
    expect(net.moves(a).map((m) => m.turn).sort()).toEqual(['L', 'R', 'S'])
    expect(net.nodes[0].arms.every((x) => x.line > 280 && x.line < 296)).toBe(true)
  })
  it('drives on the right', () => {
    const net = cross('signals'), p = { x: 0, y: 0, dx: 0, dy: 0 }
    expect(net.point(0, 0, 100, 1.8, p).y).toBeCloseTo(-1.8)
    expect(net.point(0, 1, 100, 1.8, p).y).toBeCloseTo(1.8)
  })
  it('joins two roads whose ends meet', () => {
    const net = new Network([line('a', 0, [0, 0], [200, 0]), line('b', 1, [201, 0], [400, 0])], [])
    expect(net.nodes.length).toBe(1)
    expect(net.moves(net.nodes[0].arms.find((x) => x.road === 0)!)[0].turn).toBe('S')
  })
  it('lets people cross a street while its cars have red, and has nothing to say away from signals', () => {
    const net = cross('signals')
    // over the street that runs west to east, by the junction: its cars have green for 20 s, then the others 15 s
    const at = (t: number) => net.walk(9, -6, 9, 6, t - net.nodes[0].offset, 7)
    expect([1, 19, 22].map(at)).toEqual([false, false, false])
    expect([27, 38].map(at)).toEqual([true, true])
    // too late to get over before they go again
    expect(at(46)).toBe(false)
    // over the other street it is the other way round
    expect(net.walk(-6, 9, 6, 9, 5 - net.nodes[0].offset, 7)).toBe(true)
    expect(net.walk(90, -6, 90, 6, 5, 7)).toBeUndefined()
    expect(cross('all_way_stop').walk(9, -6, 9, 6, 5, 7)).toBeUndefined()
  })
  it('shows green to one street at a time', () => {
    const net = cross('signals'), [a, , b] = net.nodes[0].arms
    let ga = 0, gb = 0
    for (let t = 0; t < 47; t += 0.5) {
      const la = net.light(a, t), lb = net.light(b, t)
      expect(la !== 'red' && lb !== 'red').toBe(false)
      if (la === 'green') ga++
      if (lb === 'green') gb++
    }
    expect(ga).toBe(40); expect(gb).toBe(30)
  })
})

describe('the drivers', () => {
  for (const control of ['signals', 'two_way_stop', 'all_way_stop', 'uncontrolled']) for (const lanes of [2, 4]) it(`${control}, ${lanes} lanes: everybody gets through and nobody is hit`, () => {
    // (more than one seed: a gridlock is a matter of who meets whom)
    for (const seed of [2, 4, 5, 6]) {
    const d = fill(cross(control, lanes), 26, seed), through = new Set<number>(), stuck = new Map<number, number>()
    let worst = 0
    const hits = run(d, 240, () => {
      for (const c of d.cars) {
        if (c.curve?.turn !== 'U' && c.curve) through.add(c.id)
        const n = c.v < 0.1 ? (stuck.get(c.id) ?? 0) + 1 / 30 : 0
        stuck.set(c.id, n); worst = Math.max(worst, n)
      }
    })
    expect(hits).toBe(0)
    expect(through.size).toBe(26)
    expect(worst).toBeLessThan(140)
    }
  })
  it('stops at a red and goes at the green', () => {
    const net = cross('signals'), d = new Drivers(net, rng(3)), c = d.add(2.3), arm = net.nodes[0].arms[2]
    // the side street at the moment it turns red
    let t = 0
    while (!(net.light(arm, t) === 'red' && net.light(arm, t - 0.1) !== 'red')) t += 0.1
    d.now = t
    d.place(c, 1, 0, 0, arm.line - 90)
    c.move = net.moves(arm).find((m) => m.turn === 'S')!
    run(d, 20)
    expect(c.v).toBeLessThan(0.1)
    expect(arm.line - c.s - c.half).toBeGreaterThan(0)
    expect(arm.line - c.s - c.half).toBeLessThan(3)
    run(d, 30)
    expect(c.v).toBeGreaterThan(5)
  })
  it('waits behind a car that has been hit', () => {
    const d = new Drivers(cross('signals'), rng(3)), a = d.add(2.3), b = d.add(2.3)
    d.place(a, 0, 0, 0, 150, 0); a.held = true
    d.place(b, 0, 0, 0, 60)
    run(d, 30)
    expect(b.v).toBeLessThan(0.1)
    expect(a.s - b.s - 4.6).toBeGreaterThan(0.8)
  })
  describe('and somebody on foot', () => {
    const road = (lanes = 2, half = 6) => new Network([line('a', 0, [0, 0], [600, 0], { lanes, half } as Partial<NetRoad>)], [])
    // lane 0 of the first road runs to the east, 1.8 m south of its middle
    const nearest = (d: Drivers, c: Car, w: { x: number; y: number; vx: number; vy: number }, seconds: number) => {
      let gap = Infinity
      run(d, seconds, () => {
        w.x += w.vx / 30; w.y += w.vy / 30
        const dx = w.x - c.x, dy = w.y - c.y, a = Math.abs(dx * Math.cos(c.yaw) + dy * Math.sin(c.yaw)) - c.half, b = Math.abs(dy * Math.cos(c.yaw) - dx * Math.sin(c.yaw)) - 0.96
        gap = Math.min(gap, Math.max(a, b))
      }, { people: [w] })
      return gap
    }
    it('stops short of them, and goes round when nobody is coming', () => {
      const d = new Drivers(road(), rng(3)), c = d.add(2.3)
      d.place(c, 0, 0, 0, 100, 12)
      const w = { x: 160, y: -1.8, vx: 0, vy: 0 }
      expect(nearest(d, c, w, 7)).toBeGreaterThan(0.3)
      expect(c.x).toBeLessThan(158)
      expect(nearest(d, c, w, 25)).toBeGreaterThan(0.2)
      expect(c.x).toBeGreaterThan(170)
      run(d, 5)
      expect(Math.abs(c.dodge)).toBeLessThan(0.1)
    })
    it('waits while somebody is coming the other way', () => {
      const d = new Drivers(road(), rng(3)), c = d.add(2.3), o = d.add(2.3)
      d.place(c, 0, 0, 0, 100, 12); d.place(o, 0, 1, 0, 430, 0); o.held = true
      const w = { x: 160, y: -1.8, vx: 0, vy: 0 }
      nearest(d, c, w, 25)
      expect(c.x).toBeLessThan(158)
    })
    it('leans round one at the kerb without stopping', () => {
      const d = new Drivers(road(), rng(3)), c = d.add(2.3)
      d.place(c, 0, 0, 0, 100, 12)
      let slow = 99
      const w = { x: 180, y: -3.0, vx: 0, vy: 0 }
      run(d, 14, () => { slow = Math.min(slow, c.v); if (Math.abs(c.x - w.x) < 2.3) expect(c.y - 0.96 - w.y).toBeGreaterThan(0.3) }, { people: [w] })
      expect(slow).toBeGreaterThan(2.5)
      expect(c.x).toBeGreaterThan(200)
    })
    it('does not pull off with somebody at its door, and does not wait for ever', () => {
      const d = new Drivers(road(), rng(3)), c = d.add(2.3)
      d.place(c, 0, 0, 0, 100, 0)
      const by = { x: c.x + 0.4, y: c.y + 1.7, vx: 0, vy: 0 }
      run(d, 5, undefined, { people: [by] })
      expect(c.v).toBe(0)
      run(d, 8, undefined, { people: [by] })
      expect(c.x).toBeGreaterThan(by.x + 5)
    })
    it('sees one stepping out', () => {
      const d = new Drivers(road(), rng(3)), c = d.add(2.3)
      d.place(c, 0, 0, 0, 100, 12)
      expect(nearest(d, c, { x: 145, y: -7, vx: 0, vy: 1.4 }, 15)).toBeGreaterThan(0.2)
    })
    it('pays no heed to those on the pavement', () => {
      const d = new Drivers(road(), rng(3)), c = d.add(2.3), e = new Drivers(road(), rng(3)), f = e.add(2.3)
      d.place(c, 0, 0, 0, 100, 12); e.place(f, 0, 0, 0, 100, 12)
      run(d, 10, undefined, { people: [{ x: 160, y: -5.5, vx: 0, vy: 0 }] }); run(e, 10)
      expect(Math.abs(c.s - f.s)).toBeLessThan(1)
    })
  })
  it('turns round at a dead end', () => {
    const d = new Drivers(new Network([line('a', 0, [0, 0], [200, 0])], []), rng(3)), c = d.add(2.3)
    d.place(c, 0, 0, 0, 120)
    run(d, 18)
    expect(c.dir).toBe(1)
    expect(c.out).toBe(false)
  })
})

describe('a narrow street with cars parked on it', () => {
  it('is driven round them, both ways at once, touching nobody', () => {
    const ew = line('ew', 0, [-300, 0], [300, 0], { half: 4 }), ns = line('ns', 1, [0, -300], [0, 300], { half: 4 })
    const arm = (road: string, sgn: number) => ({ road, s: 300, sgn, stop: true, stop_x: road === 'ew' ? -sgn * 8 : 0, stop_y: road === 'ew' ? 0 : -sgn * 8 })
    const d = fill(new Network([ew, ns], [{ id: 'x', x: 0, y: 0, control: 'all_way_stop', approaches: [arm('ew', 1), arm('ew', -1), arm('ns', 1), arm('ns', -1)], phases: [] }]), 14)
    // half - 1.22 from the line, all on one side
    const spots = [60, 73, 86, 150, 200, 400, 470].map((s) => ({ s, o: 2.7 }))
    d.parked = (road) => (road === 0 ? spots : undefined)
    const still = spots.map((p) => ({ x: p.s - 300, y: -p.o, yaw: 0, half: 2.35 }) as Car)
    let touched = 0, passed = 0
    for (const c of d.cars) d.place(c, c.road, c.dir, 0, c.s, 5)
    const hits = run(d, 180, () => { for (const c of d.cars) for (const p of still) { if (hit(c, p)) touched++; else if (Math.abs(c.x - p.x) < 0.3 && Math.abs(c.y - p.y) < 4) passed++ } })
    expect({ hits, touched }).toEqual({ hits: 0, touched: 0 })
    expect(passed).toBeGreaterThan(30)
  })
  it('goes round a car that fills the kerb lane by changing lane', () => {
    const net = cross('signals', 4), d = fill(net, 20), spots = [80, 140, 420, 500].map((s) => ({ s, o: 5.4 }))
    for (const c of d.cars) if (c.road === 0) d.place(c, 0, c.dir, 0, c.s, 5)
    d.parked = (road) => (road === 0 ? spots : undefined)
    const still = spots.map((p) => ({ x: p.s - 300, y: -p.o, yaw: 0, half: 2.35 }) as Car)
    let touched = 0
    const hits = run(d, 240, () => { for (const c of d.cars) for (const p of still) if (hit(c, p)) touched++ })
    expect({ hits, touched }).toEqual({ hits: 0, touched: 0 })
  })
})

describe('shots', () => {
  it('make a driver hurry, for a while', () => {
    const d = fill(cross('two_way_stop'), 1), c = d.cars[0]
    run(d, 12)
    const usual = c.v
    c.hurry = d.now + 6
    let most = 0
    run(d, 6, () => { most = Math.max(most, c.v) })
    expect(most).toBeGreaterThan(usual * 1.2)
  })
})
