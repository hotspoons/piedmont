// gpu/choice.ts: WebGPU is asked for by the player, and a failed start puts the tab back on WebGL.
import { describe, expect, it } from 'vitest'
import { GpuChoice } from '../src/gpu/choice'

const shelf = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } }

describe('which renderer draws', () => {
  it('is WebGL until somebody asks', () => {
    const c = new GpuChoice(shelf())
    expect(c.wants(undefined, null)).toBe(false)
    expect(c.wants('webgl', null)).toBe(false)
    expect(c.wants('webgpu', null)).toBe(true)
  })
  it('obeys the address over the setting', () => {
    const c = new GpuChoice(shelf())
    expect(c.wants('webgl', '')).toBe(true)
    expect(c.wants('webgl', 'blind')).toBe(true)
    expect(c.wants('webgpu', 'off')).toBe(false)
  })
  it('goes back to WebGL after a start that never drew, and stays there until chosen again', () => {
    const s = shelf()
    new GpuChoice(s).starting()
    const next = new GpuChoice(s)
    expect(next.wants('webgpu', null)).toBe(false)
    expect(next.why).toMatch(/first frame/)
    expect(new GpuChoice(s).wants('webgpu', null)).toBe(false)
    next.forget()
    expect(next.wants('webgpu', null)).toBe(true)
  })
  it('does not hold a good start, or leaving early, against it', () => {
    const s = shelf(), c = new GpuChoice(s)
    c.starting(); c.started()
    expect(new GpuChoice(s).wants('webgpu', null)).toBe(true)
  })
  it('works where nothing can be stored', () => {
    const no = () => { throw new Error('denied') }
    const c = new GpuChoice({ getItem: no, setItem: no, removeItem: no })
    c.starting(); c.failed('x'); c.forget()
    expect(c.wants('webgpu', null)).toBe(true)
  })
})
