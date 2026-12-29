// Does the water builder stream without changing what it draws?
//
// A tiled world hands `buildWater` no channels at all and feeds them in per cell with `add`, merging
// the geometry into one mesh per look on `flush`. The risk this pins is that streaming quietly
// changes the DRAW — duplicate meshes, a dropped body, a lost fall — which no arithmetic check in a
// render-free test would otherwise catch.
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { waveSize } from '../src/world/waterShader'
import { buildWater, streamLevel, type WaterArea, type WaterLayer, type WaterLine } from '../src/world/water'

function line(id: string, fall = false): WaterLine {
  return {
    id, kind: 'stream', name: id, width_m: 4, culvert: false, length_m: 120, fall_m: fall ? 2 : 0,
    pts: [[0, 0, 10], [30, 0, 10.5], [60, 0, 11]],
    falls: fall ? [{ i0: 0, i1: 2, drop_m: 2, length_m: 60, grade: 0.03, kind: 'falls' }] : [],
  }
}
function area(id: string): WaterArea {
  return { id, kind: 'pond', name: id, area_m2: 900, z: 9, ring: [[100, 0], [130, 0], [130, 30], [100, 30]] }
}
function cell(lines: WaterLine[], areas: WaterArea[]): WaterLayer {
  return { lines, areas }
}

const namesOf = (water: { group: THREE.Group }) => water.group.children.map((c) => c.name).sort()
const countNamed = (water: { group: THREE.Group }, prefix: string) =>
  water.group.children.filter((c) => c.name.startsWith(prefix)).length

describe('streamed water', () => {
  it('builds one mesh per look and one for the sea, whether the bodies come whole or per cell', () => {
    const whole = buildWater(cell([line('a'), line('b')], [area('p')]), () => null)
    expect(whole.lines).toBe(2)
    expect(whole.areas).toBe(1)
    expect(countNamed(whole, 'water:streams:')).toBe(1)
    expect(countNamed(whole, 'water:areas:')).toBe(1)
    expect(namesOf(whole)).toContain('water:level')

    // the same bodies, streamed: one cell first, then the second
    const streamed = buildWater(null, () => null)
    expect(streamed.lines).toBe(0)
    streamed.add(cell([line('a')], [area('p')]))
    streamed.flush()
    expect(streamed.lines).toBe(1)
    expect(streamed.areas).toBe(1)
    streamed.add(cell([line('b')], []))
    streamed.flush()
    expect(streamed.lines).toBe(2)
    // the merge replaces the mesh's geometry in place: still one streams mesh, not two
    expect(countNamed(streamed, 'water:streams:')).toBe(1)
    expect(countNamed(streamed, 'water:areas:')).toBe(1)
    expect(namesOf(streamed)).toEqual(namesOf(whole))
  })

  it('carries a fall into a foam mesh and keeps it once, streamed like the rest', () => {
    const streamed = buildWater(null, () => null)
    streamed.add(cell([line('a', true)], []))
    streamed.flush()
    expect(streamed.falls).toBe(1)
    expect(countNamed(streamed, 'water:foam')).toBe(1)
  })

  it('does nothing on flush when no cell has arrived', () => {
    const streamed = buildWater(null, () => null)
    const before = namesOf(streamed)
    streamed.flush()
    expect(namesOf(streamed)).toEqual(before)
  })

  // In the browser the builder is created during build and cells are added to it (some of them
  // synchronously, before `buildSite` returns); the merge happens later, from the near update's
  // `tick`. This pins that path, which a direct `flush()` call would not.
  it('merges added cells from tick once the stream has quieted', async () => {
    const streamed = buildWater(null, () => null)
    streamed.add(cell([line('a')], [area('p')]))
    expect(countNamed(streamed, 'water:streams:')).toBe(0)
    await new Promise((r) => setTimeout(r, 260))
    streamed.tick(0)
    expect(countNamed(streamed, 'water:streams:')).toBe(1)
    expect(countNamed(streamed, 'water:areas:')).toBe(1)
  })
})

describe('still water on a round earth', () => {
  const at = (w: { group: THREE.Group }, x: number, z: number) => {
    const sea = w.group.getObjectByName('water:level') as THREE.Mesh, p = sea.geometry.getAttribute('position'), v = new THREE.Vector3()
    sea.updateMatrixWorld()
    let best = Infinity, y = 0
    for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(sea.matrixWorld); const d = Math.hypot(v.x - x, v.z - z); if (d < best) { best = d; y = v.y } }
    return y
  }
  it('falls away with the ground on a map whose frame does, and is flat on one whose frame is', () => {
    const round = buildWater(null, () => null, undefined, true), flat = buildWater(null, () => null)
    expect(at(round, 0, 0) - at(round, 12_187, 3_750)).toBeCloseTo((12_187.5 ** 2 + 3750 ** 2) / 12_742_000, 1)
    expect(at(flat, 0, 0)).toBe(at(flat, 12_187, 3_750))
  })
  it('a river’s bank twelve kilometres out is dry, and its bed is not', () => {
    // as at the Woodrow Wilson Bridge: a park 1 m above the river, 12.5 m under the level of the map's middle
    const sea = 12_600 ** 2 / 12_742_000
    const w = buildWater(null, (x, z) => -(x * x + z * z) / 12_742_000 + (x > 500 ? -0.8 : 1), undefined, true)
    expect(w.at(0, -12_600)).toBeNull()
    const tide = buildWater(null, () => -0.06)
    expect(tide.at(0, 0)?.y).toBeCloseTo(0.35)
    expect(w.at(600, -12_600)!.y).toBeCloseTo(-sea + 0.35, 1)
  })
})

describe('a stream under a road', () => {
  it('follows ground graded a little over it, and goes under a bridge deck instead of climbing to it', () => {
    expect(streamLevel(-0.6, null)).toBe(-0.6)
    expect(streamLevel(-0.6, -2)).toBe(-0.6)
    expect(streamLevel(-0.6, 0.4)).toBeCloseTo(0.1)
    expect(streamLevel(-0.6, 26.9)).toBe(-0.6)
  })
})

describe('how big the waves are', () => {
  const box = (w: number, h: number) => waveSize(w * h, [[0, 0], [w, 0], [w, h], [0, h]])
  it('goes by how far the wind runs over the water', () => {
    expect(box(25, 25)).toBeCloseTo(0.12)
    expect(box(3000, 3000)).toBeGreaterThan(2 * box(300, 300))
    expect(box(40000, 40000)).toBe(1)
  })
  it('takes a river by its width', () => { expect(box(200, 20000)).toBeCloseTo(box(400, 400), 1) })
  it('is written into each body, and the direction is kept', () => {
    const w = buildWater(cell([], [area('pond')]), () => 0)
    const a = (w.group.children.find((c) => c.name.startsWith('water:areas')) as THREE.Mesh).geometry.getAttribute('aWater')
    expect(Math.hypot(a.getY(0), a.getZ(0))).toBeCloseTo(0.12)
  })
})
