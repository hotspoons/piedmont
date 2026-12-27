import { describe, expect, it } from 'vitest'
import { readClockPin, saveClockPin, shortDate, type Store } from '../src/visuals/clockpin'

const store = (first: Record<string, string> = {}): Store => {
  const m = new Map(Object.entries(first))
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) }
}

describe('the clock somebody set', () => {
  it('keeps the hour for good and a date for the visit', () => {
    const kept = store(), visit = store()
    saveClockPin({ follow: 'set', date: '2026-10-18', time: '17:20' }, '2026-12-27', kept, visit)
    expect(readClockPin(kept, visit)).toEqual({ follow: 'set', date: '2026-10-18', time: '17:20' })
    expect(readClockPin(kept, store())).toEqual({ follow: 'set', date: undefined, time: '17:20' })
  })
  it('does not hold today: dragging the hour is not picking a date', () => {
    const kept = store(), visit = store({ 'piedmont-clock-date': '2026-10-18' })
    saveClockPin({ follow: 'set', date: '2026-12-27', time: '09:00' }, '2026-12-27', kept, visit)
    expect(readClockPin(kept, visit)).toEqual({ follow: 'set', date: undefined, time: '09:00' })
  })
  it('lets go of a date stored before the two were told apart', () => {
    expect(readClockPin(store({ 'piedmont-clock': '{"follow":"set","date":"2026-10-18","time":"17:20"}' }), store())).toEqual({ follow: 'set', date: undefined, time: '17:20' })
  })
  it('"now" drops both', () => {
    const kept = store(), visit = store({ 'piedmont-clock-date': '2026-10-18' })
    saveClockPin({ follow: 'now' }, '2026-12-27', kept, visit)
    expect(readClockPin(kept, visit)).toEqual({ follow: 'now' })
    expect(visit.getItem('piedmont-clock-date')).toBeNull()
  })
  it('names a day', () => expect(shortDate('2026-12-27')).toBe('27 Dec'))
})
