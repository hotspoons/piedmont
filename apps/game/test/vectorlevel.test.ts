// Which squares of a level cover a box (src/world/vectorlevel.ts). Pure: no worker, no DOM.
import { describe, expect, it } from 'vitest'
import { cellsCovering } from '../src/world/vectorlevel'

describe('cellsCovering', () => {
  it('is the cells a box crosses, inclusive on both ends', () => {
    expect(cellsCovering(1000, 100, 100, 1100, 1100)).toEqual([
      { x: 0, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 0 }, { x: 1, y: 1 },
    ])
  })

  it('keys negative coordinates the same way the bake writes them', () => {
    expect(cellsCovering(1000, -100, -100, 100, 100)).toEqual([
      { x: -1, y: -1 }, { x: -1, y: 0 }, { x: 0, y: -1 }, { x: 0, y: 0 },
    ])
  })

  it('is one cell for a box inside a cell', () => {
    expect(cellsCovering(1000, 10, 10, 200, 200)).toEqual([{ x: 0, y: 0 }])
  })
})
