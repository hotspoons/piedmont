import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { dropTriangles, sheetNormals, splitSheet } from '../src/world/sheettiles'

/** a rolling grid of n by n cells, a metre each */
function sheet(n: number): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [], idx: number[] = []
  for (let z = 0; z <= n; z++) for (let x = 0; x <= n; x++) { pos.push(x, Math.sin(x * 0.7) * Math.cos(z * 0.4), z); uv.push(x / n, z / n) }
  for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) { const a = z * (n + 1) + x; idx.push(a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2) }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  g.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1))
  g.computeVertexNormals()
  return g
}
const at = (g: THREE.BufferGeometry, name: string, i: number) => { const a = g.getAttribute(name); return Array.from({ length: a.itemSize }, (_, c) => a.array[i * a.itemSize + c]) }
const key = (p: number[]) => `${p[0]},${p[2]}`

describe('a sheet cut into tiles', () => {
  it('draws the same triangles, each once', () => {
    const g = sheet(40), tiles = splitSheet(g, 10)
    expect(tiles.length).toBe(16)
    const faces = (x: THREE.BufferGeometry) => { const i = x.getIndex()!, out: string[] = []; for (let t = 0; t < i.count; t += 3) out.push([0, 1, 2].map((c) => key(at(x, 'position', i.getX(t + c)))).join('|')); return out }
    expect(tiles.flatMap(faces).sort()).toEqual(faces(g).sort())
  })
  it('keeps the light whole over the cut', () => {
    const g = sheet(40), whole = new Map<string, number[]>()
    for (let i = 0; i < g.getAttribute('position').count; i++) whole.set(key(at(g, 'position', i)), at(g, 'normal', i))
    for (const t of splitSheet(g, 10)) {
      sheetNormals(t)
      const drawn = new Set(t.getIndex()!.array)
      for (const i of drawn) at(t, 'normal', i).forEach((v, c) => expect(v).toBeCloseTo(whole.get(key(at(t, 'position', i)))![c], 4))
    }
  })
  it('leaves a sheet no bigger than a tile alone', () => {
    const g = sheet(8)
    expect(splitSheet(g, 96)).toEqual([g])
  })
  it('drops what is buried and nothing else, again and again', () => {
    const g = splitSheet(sheet(40), 10)[0], n = g.getIndex()!.count
    const p = g.getAttribute('position')
    dropTriangles(g, (v) => p.getX(v) <= 2)
    const first = g.drawRange.count
    expect(first).toBeLessThan(n)
    dropTriangles(g, () => false)
    expect(g.drawRange.count).toBe(first)
    expect(g.getIndex()!.count).toBe(n)
    dropTriangles(g, () => true)
    expect(g.drawRange.count).toBe(0)
  })
})
