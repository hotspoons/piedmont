import { expect, it } from 'vitest'
import { dateOf, dayName, dayOfYear } from '../src/ui/yearday'

it('has a stop for every day, and comes back to the same one', () => {
  for (let i = 0; i < 365; i++) for (const y of [1950, 2012, 2026]) expect(dayOfYear(dateOf(y, i))).toBe(i)
  expect(dateOf(2012, 0)).toBe('2012-01-01')
  expect(dateOf(2012, 364)).toBe('2012-12-31')
  expect(dayName(dayOfYear('2012-10-29'))).toBe('29 Oct')
})
it('shows a leap day as the day before it', () => { expect(dayOfYear('2024-02-29')).toBe(dayOfYear('2024-02-28')) })
