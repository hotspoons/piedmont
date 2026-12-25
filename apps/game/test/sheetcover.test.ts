import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { RimWall, SheetCover, latticeHeight, rimOf } from '../src/lod/sheetcover'

const grid = (cols: number, rows: number, y: (u: number, v: number) => number) => {
  const pos: number[] = [], uv: number[] = [], idx: number[] = []
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const u = c / (cols - 1), v = r / (rows - 1)
    pos.push(u * 100, y(u, v), v * 100); uv.push(u, 1 - v)
    if (r < rows - 1 && c < cols - 1) { const a = r * cols + c; idx.push(a, a + cols, a + 1, a + 1, a + cols, a + cols + 1) }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  g.setIndex(idx)
  return { g, lattice: { pos, uv, cols, rows } }
}

describe('which sheet of ground is on top', () => {
  it('is the finest tile held, in any order of arrival', () => {
    const c = new SheetCover([{ z: 2, x: 1, y: 1 }], 4)
    expect([c.w, c.h, c.x0, c.y0]).toEqual([4, 4, 4, 4])
    const fine = { z: 4, x: 5, y: 6 }, mid = { z: 3, x: 3, y: 3 }, root = { z: 2, x: 1, y: 1 }
    for (const held of [[root, mid, fine], [fine, mid, root]]) {
      c.set(held)
      expect(c.levelAt(1.5, 2.5)).toBe(4)
      expect(c.levelAt(2.1, 2.1)).toBe(3)
      expect(c.levelAt(0.5, 0.5)).toBe(2)
      expect(c.levelAt(-0.1, 1)).toBe(-1)
    }
    c.set([fine])
    expect(c.levelAt(0.5, 0.5)).toBe(-1)
  })
  it('reads a grid back as the triangles it draws', () => {
    const { lattice } = grid(3, 3, (u, v) => (u === 0.5 && v === 0.5 ? 8 : 0))
    expect(latticeHeight(lattice, 0.5, 0.5)).toBeCloseTo(8)
    expect(latticeHeight(lattice, 0.25, 0.25)).toBeCloseTo(0) // on the diagonal, which runs past the peak
    expect(latticeHeight(lattice, 0.25, 0.5)).toBeCloseTo(4)
  })
})

describe('the wall round a tile', () => {
  it('goes once round the rim and closes', () => {
    expect(rimOf(3, 3)).toEqual([0, 1, 2, 5, 8, 7, 6, 3, 0])
  })
  it('reaches the surface next door whether it is above or below', () => {
    const { g } = grid(3, 3, () => 10)
    const w = new RimWall(g, 3, 3), n = 9, m = w.rim.length
    w.seat((u) => (u <= 0 ? 14 : u >= 1 ? 5 : null))
    const p = g.getAttribute('position')
    for (let k = 0; k < m; k++) {
      const u = w.rim[k] % 3
      expect(p.getY(n + k)).toBe(10)
      const foot = p.getY(n + m + k)
      if (u === 0) expect(foot).toBe(14)
      else if (u === 2) expect(foot).toBeLessThan(5)
      else expect(foot).toBe(-30)
    }
    // the ground itself is untouched
    for (let i = 0; i < n; i++) expect(p.getY(i)).toBe(10)
  })
})
