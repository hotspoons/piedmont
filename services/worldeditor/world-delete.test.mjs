// Deleting a world removes the definition and the bake. Leaving the site behind would put the
// same slug straight back on the list as a bake with no definition.
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { Store } from './store.mjs'
import { validate } from './worlds.mjs'

async function volume() {
  const root = await mkdtemp(path.join(tmpdir(), 'world-delete-'))
  const store = new Store(root)
  await store.init()
  return { root, store }
}

test('removeWorld drops the definition, the site, and the viewer index entry', async () => {
  const { root, store } = await volume()
  try {
    await store.putWorld({ slug: 'crofton-triangle', lat: 39, lon: -76.6, radius_m: 800 })
    await store.writeAtomic(path.join(store.sites, 'crofton-triangle', 'manifest.json'), Buffer.from('{}'))
    await store.writeAtomic(path.join(store.sites, 'kept', 'manifest.json'), Buffer.from('{}'))
    await store.writeAtomic(
      path.join(store.sites, 'index.json'),
      Buffer.from(JSON.stringify({ sites: [{ slug: 'crofton-triangle' }, { slug: 'kept' }] })),
    )
    assert.deepEqual(await store.removeWorld('crofton-triangle'), { deleted: 'crofton-triangle' })
    assert.equal(await store.getWorld('crofton-triangle'), null)
    assert.equal(existsSync(path.join(store.sites, 'crofton-triangle')), false)
    assert.equal(existsSync(path.join(store.sites, 'kept', 'manifest.json')), true)
    const index = await store.readJson(path.join(store.sites, 'index.json'))
    assert.deepEqual(index.sites.map((s) => s.slug), ['kept'])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('removeWorld refuses a slug that would walk out of the volume', async () => {
  const { root, store } = await volume()
  try {
    await assert.rejects(store.removeWorld('../secrets'), /not a usable slug/)
    await assert.rejects(store.removeWorld(''), /not a usable slug/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('a world’s own weather becomes the knob in its tuning.json, and an unset one leaves the knob alone', async () => {
  const { root, store } = await volume()
  try {
    const world = { slug: 'grey-town', lat: 39, lon: -76.6, radius_m: 800, look: { weather: 'simulated' } }
    const file = path.join(store.sites, 'grey-town', 'tuning.json')
    await store.writeAtomic(file, Buffer.from(JSON.stringify({ version: 1, values: { FOG: 0.3 } })))
    await store.putWorld(world)
    assert.deepEqual((await store.readJson(file)).values, { FOG: 0.3, WEATHER: 8 })
    await store.putWorld({ ...world, look: { season: 'autumn' } })
    assert.equal((await store.readJson(file)).values.WEATHER, 8)
    assert.ok(validate(world).ok)
    assert.match(validate({ ...world, look: { weather: 'frogs' } }).errors.join(), /look\.weather/)
    assert.match(validate({ ...world, look: { flights: 'pigs' } }).errors.join(), /look\.flights/)
    assert.equal(validate({ ...world, look: { flights: 'live' } }).errors.length, 0)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('how well a world is kept goes into its tuning.json as it was said, and comes out when it is not said', async () => {
  const { root, store } = await volume()
  try {
    const world = { slug: 'rust-town', lat: 39, lon: -76.6, radius_m: 800, look: { upkeep: 'worn' } }
    const file = path.join(store.sites, 'rust-town', 'tuning.json')
    await store.writeAtomic(file, Buffer.from(JSON.stringify({ version: 1, values: {}, look: { time: '18:00' } })))
    await store.putWorld(world)
    assert.deepEqual((await store.readJson(file)).look, { time: '18:00', upkeep: 'worn' })
    const own = { label: 'Dry town', like: 'worn', amounts: { litter: 0 } }
    await store.putWorld({ ...world, look: { upkeep: own } })
    assert.deepEqual((await store.readJson(file)).look.upkeep, own)
    await store.putWorld({ ...world, look: {} })
    assert.deepEqual((await store.readJson(file)).look, { time: '18:00' })
    for (const good of ['idyllic', 0, 0.5, own]) assert.ok(validate({ ...world, look: { upkeep: good } }).ok)
    for (const bad of ['filthy', 2, [], { like: 'filthy' }, { amounts: { mud: 1 } }, { amounts: { litter: 3 } }]) assert.match(validate({ ...world, look: { upkeep: bad } }).errors.join(), /look\.upkeep/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
