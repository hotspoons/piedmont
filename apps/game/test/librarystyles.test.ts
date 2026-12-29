// The library's rows were grey system buttons for half a day: their styles sat in another screen's sheet
// and went when that screen was rebuilt. What the library puts on an element has to be styled somewhere.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const src = join(__dirname, '../src')
const all = (readdirSync(src, { recursive: true }) as string[]).map(String)
const read = (ends: string, within = '') => all.filter((f) => f.endsWith(ends) && f.startsWith(within)).map((f) => readFileSync(join(src, f), 'utf8')).join('\n')

it('every class of the asset library has a style', () => {
  const css = read('.css'), used = new Set<string>()
  for (const [, words] of read('.ts', join('editor', 'library')).matchAll(/\bel\('[a-z0-9]+', ['"`]([^'"`]*)/g)) {
    for (const w of words.replace(/\$\{.*$/, '').split(/\s+/)) if (/^(asset|material|bld|lib|bcl|snd|rig)-[a-z-]*[a-z]$/.test(w)) used.add(w)
  }
  expect(used.size).toBeGreaterThan(40)
  expect([...used].filter((c) => !new RegExp(`\\.${c}(?![\\w-])`).test(css))).toEqual([])
})
