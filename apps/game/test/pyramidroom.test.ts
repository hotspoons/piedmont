import { describe, expect, it } from 'vitest'
import { roomFor } from '../src/lod/pyramidstream'

const held = (n: number, bytes: number, at = 0) => new Map(Array.from({ length: n }, (_, i) => [`14/${i + at}/0`, { bytes, dist: i }] as const))

describe('room for the ground to come', () => {
  it('is not taken by tiles that only wait for it', () => {
    const h = held(50, 5)
    expect(roomFor(h, new Set(), 0, 250).free).toBe(0)
    expect(roomFor(h, new Set(h.keys()), 0, 250)).toEqual({ free: 250, now: [] })
  })
  it('counts what is in the air', () => {
    expect(roomFor(held(10, 5), new Set(), 60, 250).free).toBe(140)
  })
  it('lets the farthest of the leaving go at once when the two together are half over', () => {
    const h = held(100, 5), r = roomFor(h, new Set(h.keys()), 0, 300)
    expect(r.now).toHaveLength(10)
    expect(r.now[0]).toBe('14/99/0')
    expect(r.free).toBe(300)
  })
  it('never sends away what is wanted', () => {
    expect(roomFor(held(100, 5), new Set(['14/3/0']), 0, 200).now).toEqual(['14/3/0'])
  })
})
