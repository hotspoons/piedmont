import { describe, expect, it, vi } from 'vitest'
import { soon } from '../src/gpu/open'

describe('a browser that does not answer', () => {
  it('is given up on, and what comes too late is put away', async () => {
    vi.useFakeTimers()
    let answer!: (x: string) => void
    const late = vi.fn()
    const got = soon(new Promise<string>((r) => (answer = r)), 'requestDevice', late, 100).catch((e: Error) => e.message)
    await vi.advanceTimersByTimeAsync(101)
    expect(await got).toBe('requestDevice: no answer in 100 ms')
    answer('device')
    await vi.advanceTimersByTimeAsync(1)
    expect(late).toHaveBeenCalledWith('device')
    vi.useRealTimers()
  })
  it('passes an answer in time straight on', async () => {
    expect(await soon(Promise.resolve(3), 'x')).toBe(3)
  })
})
