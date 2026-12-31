import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { MENU_COLORS, MENU_FONTS, MENU_LOOKS, MENU_MAP, menuWrong } from './menu.mjs'
import { Store } from './store.mjs'
import { validate } from './worlds.mjs'

test('the engine knows the same words', async () => {
  const text = await readFile(new URL('../../rust/crates/engine/src/theme.rs', import.meta.url), 'utf8')
  const list = (name) => JSON.parse(text.match(new RegExp(`const ${name}: \\[&str; \\d+\\] = (\\[[^\\]]*\\]);`))[1])
  assert.deepEqual([MENU_LOOKS, MENU_COLORS, MENU_MAP, MENU_FONTS], ['LIKE', 'COLORS', 'MAP', 'FONTS'].map(list))
})
test('a menu is a look or begins from one', () => {
  for (const good of ['atlas', {}, { like: 'garage', colors: { page: '#123', accent: '#FFAA00' }, map: { water: '#204060' }, fonts: { titles: 'league gothic' }, still: true, name: 'x' }]) assert.equal(menuWrong(good), null)
  for (const bad of ['neon', 3, [], { like: 'neon' }, { colors: { page: 'red' } }, { colors: { sky: '#fff' } }, { map: 3 }, { fonts: { titles: 'comic' } }, { still: 1 }, { sound: 'x' }]) assert.ok(menuWrong(bad), JSON.stringify(bad))
})
test('a world writes it beside its map, and takes only its own away', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'menu-'))
  try {
    const store = new Store(root)
    const world = { slug: 'harbour', lat: 39, lon: -76.6, radius_m: 800, look: { menu: { like: 'atlas', colors: { page: '#102030' } } } }
    assert.ok(validate(world).ok)
    assert.match(validate({ ...world, look: { menu: 'neon' } }).errors.join(), /look\.menu/)
    const dir = path.join(store.sites, 'harbour'), file = path.join(dir, 'menu.json')
    await mkdir(dir, { recursive: true })
    await store.applyLook(world)
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { from: 'world', like: 'atlas', colors: { page: '#102030' } })
    await store.applyLook({ ...world, look: { menu: 'garage' } })
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { from: 'world', like: 'garage' })
    await store.applyLook({ ...world, look: {} })
    assert.equal(existsSync(file), false)
    await writeFile(file, '{"like":"wide shot"}')
    await store.applyLook({ ...world, look: {} })
    assert.equal(existsSync(file), true)
  } finally { await rm(root, { recursive: true, force: true }) }
})
