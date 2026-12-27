// Where the sign-in page goes afterwards is this editor, whatever the address it was opened with says.
import { expect, test } from 'vitest'
import { pageAfter } from '../src/editor/account/signin'

const at = (next: string | null, hash = '') => pageAfter(next, hash, 'https://maps.example')

test('it goes back to the page that was asked for', () => {
  expect(at('/editor.html?site=x')).toBe('/editor.html?site=x')
  expect(at('/world.html?world=a', '#here')).toBe('/world.html?world=a#here')
  expect(at(null)).toBe('/world.html')
})

test('it never goes to another site, to an address that is no page, or round in a circle', () => {
  for (const no of ['https://elsewhere.example/', '//elsewhere.example', '/\\elsewhere.example', '/\t/elsewhere.example', '/.//elsewhere.example', 'javascript:alert(1)', '/api/runs', '/x/../assetsvc/jobs', '/login.html?next=/login.html', ''])
    expect(at(no), no).toBe('/world.html')
})
