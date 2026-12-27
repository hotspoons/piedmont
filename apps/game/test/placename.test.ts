import { expect, it } from 'vitest'
import { placeName } from '../src/ui/gamemenu'

it('writes a map\'s slug as a name', () => {
  expect(['dc-beltway', 'annapolis-md', 'patapsco-river-md', 'crofton-world', 'dc-core'].map(placeName)).toEqual(['DC beltway', 'Annapolis MD', 'Patapsco river MD', 'Crofton world', 'DC core'])
})
