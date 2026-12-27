// The game's map: its camera both ways, what it draws from the bake, and the way it finds by road.
import { describe, expect, it } from 'vitest'
import { buildCell, cellBox, cutCells, FILL_KINDS, LINE_FLOATS, type MapPart, type MapRoad, placeOf, PLACE_WORDS, shortStreet, simplify, spineRoad } from '../src/game/map/mapcells'
import { followScale, footprint, hold, type MapView, matrix, project, roam, toEdge, unproject } from '../src/game/map/mapview'
import { Follow, RoadMap } from '../src/game/map/route'
import { GAME_ICONS } from '../src/ui/gameicons'

const view = (o: Partial<MapView> = {}): MapView => ({ x: 1200, y: -340, yaw: 0.7, pitch: 0.9, scale: 0.8, ax: 0.5, ay: 0.8, w: 292, h: 180, ...o })

describe('the map camera', () => {
  it('lets the eye go to the very edge close to, and brings the whole map to the middle far off', () => {
    expect(roam(-100, 100, 20, 400)).toBe(100)
    expect(roam(-100, 100, 200, 90)).toBe(0)
    expect(roam(-100, 100, 140, -100)).toBeCloseTo(-50)
  })
  it('finds the ground under a point of the picture again', () => {
    for (const pitch of [0, 0.5, 1.05]) for (const [sx, sy] of [[10, 170], [146, 90], [280, 60]]) {
      const v = view({ pitch }), g = unproject(v, sx, sy), s = project(v, g.x, g.y)
      expect(s.x).toBeCloseTo(sx, 3)
      expect(s.y).toBeCloseTo(sy, 3)
    }
  })
  it('puts the way ahead at the top, and the focus at its anchor', () => {
    const v = view({ yaw: Math.PI / 2 }), me = project(v, v.x, v.y)
    expect([me.x, me.y]).toEqual([146, 144])
    expect(project(v, v.x, v.y + 50).y).toBeLessThan(me.y)
    expect(project(v, v.x + 50, v.y).x).toBeGreaterThan(me.x)
  })
  it('gives WebGL the same picture as the names drawn over it', () => {
    const v = view(), m = matrix(v, 1000, -500, new Float32Array(16))
    for (const [x, y, z] of [[230, 180, 0], [150, 90, 6], [320, 260, 0]]) {
      const at = (r: number) => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r], s = project(v, 1000 + x, -500 + y, z)
      expect(((at(0) / at(3) + 1) / 2) * v.w).toBeCloseTo(s.x, 1)
      expect(((1 - at(1) / at(3)) / 2) * v.h).toBeCloseTo(s.y, 1)
    }
  })
  it('keeps the ground under the pointer while it is dragged', () => {
    const v = view(), g = unproject(v, 60, 120)
    hold(v, g, 200, 90)
    const s = project(v, g.x, g.y)
    expect(s.x).toBeCloseTo(200, 3)
    expect(s.y).toBeCloseTo(90, 3)
  })
  it('sees further with speed and height, and never without end', () => {
    expect(followScale(30, 0, 1)).toBeLessThan(followScale(0, 0, 1) * 0.5)
    expect(followScale(0, 300, 1)).toBeLessThan(followScale(0, 0, 1))
    const b = footprint(view({ pitch: 1.05, scale: 0.02 }))
    expect(b.every(Number.isFinite)).toBe(true)
  })
  it('pins what is out of sight to the rim', () => {
    expect(toEdge(300, 200, 10, 150, 150, 0, -1)).toEqual({ x: 150, y: 10 })
    expect(toEdge(300, 200, 10, 150, 150, 1, 0)).toEqual({ x: 290, y: 150 })
  })
})

const road = (id: string, coords: [number, number][], o: Partial<MapRoad> = {}): MapRoad => ({ id, name: id, highway: 'residential', lanes: 2, coords: coords.map(([x, y]) => [x, y, 0] as [number, number, number]), ...o } as MapRoad)

describe('what the map draws', () => {
  it('draws a road that crosses two squares once in each half', () => {
    const cells = cutCells({ branches: [road('Long Street', [[100, 500], [900, 500], [1100, 500], [1900, 500]])] }, 1000)
    expect([...cells.keys()].sort()).toEqual(['0,0', '1,0'])
    const xs = [...cells].flatMap(([k, p]) => { const [x, y] = k.split(',').map(Number), c = buildCell(p, cellBox(1000, x, y)), v = c.roads.v; const out: number[] = []; for (let i = 0; i < v.length; i += LINE_FLOATS) out.push(v[i] + c.ox); return [[Math.min(...out), Math.max(...out)]] }).sort((a, b) => a[0] - b[0])
    expect(xs[0][0]).toBeLessThan(102)
    expect(xs[1][1]).toBeGreaterThan(1898)
  })
  it('takes land, water, houses and places', () => {
    const sq = (x: number, y: number, s: number) => [[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]]
    const part: MapPart = { landuse: [{ class: 'forest', ring: sq(0, 0, 400), area_m2: 160000 }], water: { areas: [{ ring: sq(500, 500, 100), area_m2: 10000, name: 'Lake Louise' }] }, buildings: [{ ring: sq(700, 700, 12), height_m: 7 }], pois: [{ x: 5, y: 5, kind: 'amenity=fuel', name: 'Pump' }, { x: 6, y: 6, kind: 'amenity=bench' }] }
    const c = buildCell(part, cellBox(1000, 0, 0)), kinds = new Set<number>()
    for (let i = 2; i < c.fills.v.length; i += 3) kinds.add(c.fills.v[i])
    expect([...kinds].map((k) => FILL_KINDS[k]).sort()).toEqual(['water', 'wood'])
    // a block: a roof and four walls
    expect(c.blocks.i.length / 3).toBeGreaterThanOrEqual(8)
    expect(c.names.some((n) => n.text === 'Lake Louise')).toBe(true)
    expect(c.places.map((p) => p.icon)).toEqual(['p-fuel'])
  })
  it('lifts a bridge out of the roads under it', () => {
    const c = buildCell({ branches: [road('Over', [[100, 500], [300, 500], [500, 500]], { elev_s: [[100, 300]], length_m: 400 })] }, cellBox(1000, 0, 0))
    expect(c.runs.length).toBeGreaterThan(0)
    expect(c.decks.v.length).toBeGreaterThan(0)
  })
  it('knows a place by its kind, and has a word and a picture for each', () => {
    expect(placeOf('shop=supermarket')?.icon).toBe('p-shop')
    expect(placeOf('shop=vacant')).toBeNull()
    for (const k of Object.keys(PLACE_WORDS)) expect(GAME_ICONS).toHaveProperty(k)
  })
  it('shortens and simplifies', () => {
    expect(shortStreet('Robert Crain Highway')).toBe('Robert Crain Hwy')
    expect(shortStreet('Street Lane')).toBe('Street Ln')
    expect(simplify([[0, 0], [5, 0.1], [10, 0], [10, 10]], 0.5)).toEqual([[0, 0], [10, 0], [10, 10]])
    expect(spineRoad(null)).toBeNull()
  })
})

describe('the way by road', () => {
  const j = (id: string, x: number, y: number, ...approaches: [string, number, number, number, number][]) => ({ id, x, y, control: 'none', approaches: approaches.map(([road, s, sgn, stop_x, stop_y]) => ({ road, s, sgn, stop_x, stop_y })) })
  // a main street east, a side street north from its middle, and a one-way back
  const roads = [road('Main', [[0, 0], [200, 0], [400, 0]]), road('Side', [[200, 0], [200, 300]]), road('Back', [[200, 296], [0, 296], [0, 4]], { oneway: 'yes' })]
  const js = [j('m', 200, 0, ['Main', 200, 1, 194, 0], ['Main', 200, -1, 206, 0], ['Side', 0, -1, 200, 6])]
  const map = new RoadMap(roads, js)
  it('turns where it must, and says so', () => {
    const r = map.route({ x: 10, y: 2, heading: 0 }, { x: 203, y: 250 })!
    expect(r.short).toBeLessThan(5)
    expect(r.length).toBeCloseTo(440, -1.5)
    expect(r.turns.map((t) => [t.turn, t.road])).toEqual([['L', 'Side']])
    const f = new Follow(r)
    f.update(120, 1)
    expect(f.next()!.at - f.along).toBeGreaterThan(50)
    expect(f.off).toBeLessThan(2)
    expect(f.rest()[0][0]).toBeCloseTo(120, 0)
  })
  it('joins a street that ends on another where the bake wrote no junction, and never drives a one-way street the wrong way', () => {
    // Back joins Side at the top and Main at its start
    expect(map.route({ x: 200, y: 200, heading: Math.PI / 2 }, { x: 0, y: 150 })!.short).toBeLessThan(3)
    const against = map.route({ x: 30, y: 0, heading: 0 }, { x: 0, y: 150 })!
    expect(against.length).toBeGreaterThan(500)
  })
  it('goes as near as it can', () => {
    const cut = new RoadMap([...roads, road('Island', [[2000, 0], [2300, 0]])], js), r = cut.route({ x: 10, y: 0, heading: 0 }, { x: 2100, y: 0 })
    expect(r === null || r.short > 1000).toBe(true)
  })
})
