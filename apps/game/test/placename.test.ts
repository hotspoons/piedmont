import { expect, it } from 'vitest'
import { namePlaces, placeName } from '../src/ui/gamemenu'

it('writes a map\'s slug as a name', () => {
  expect(['dc-beltway', 'annapolis-md', 'patapsco-river-md', 'crofton-world', 'dc-core'].map(placeName)).toEqual(['DC beltway', 'Annapolis MD', 'Patapsco river MD', 'Crofton world', 'DC core'])
})
it('takes the name the index gives', () => {
  namePlaces([{ slug: 'crofton-bowie-md', name: 'Crofton, Odenton, Gambrills and Bowie' }, { slug: 'dc-core' }])
  expect(['crofton-bowie-md', 'dc-core'].map(placeName)).toEqual(['Crofton, Odenton, Gambrills and Bowie', 'DC core'])
})
