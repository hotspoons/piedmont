import { expect, it } from 'vitest'
import { hoursAhead, placeZone } from '../src/visuals/placezone'

it('has summer time where the place has it', () => {
  const crofton = placeZone(39, -76.7, 'UTC')
  expect(crofton).toBe('America/New_York')
  expect(hoursAhead(crofton, Date.UTC(2012, 9, 29))).toBe(-4)
  expect(hoursAhead(crofton, Date.UTC(2012, 11, 29))).toBe(-5)
})
it('takes the viewer’s own zone in the same hour, and not in another', () => {
  expect(placeZone(39, -76.7, 'America/Toronto')).toBe('America/Toronto')
  expect(placeZone(34, -118.2, 'America/New_York')).toBe('America/Los_Angeles')
  expect(placeZone(52.5, 13.4, 'Europe/Berlin')).toBe('Europe/Berlin')
})
it('goes by the sun anywhere else', () => { expect(placeZone(35.7, 139.7, 'America/New_York')).toBe('Etc/GMT-9') })
