// What a world's author chose for it (the look, the ways of getting about) reaches the file the game reads.
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { Store } from './store.mjs'
import { fromDraw, validate } from './worlds.mjs'

const cfg = { shardAboveM: 5000, shardSideM: 10000, maxShards: 36 }
const drawn = (look) => fromDraw({ slug: 'mode-town', name: 'Mode Town', centre: { lat: 39, lon: -76.6 }, radius_m: 800, primary: 'way 1', look })

test('modes turned off are part of the definition, and a bad one is refused', () => {
  assert.deepEqual(drawn({ modes: { jet: false } }).look, { modes: { jet: false } })
  assert.equal(drawn({ modes: {} }).look, undefined)
  assert.deepEqual(validate(drawn({ modes: { jet: false, 'foot-third': false } }), cfg).errors, [])
  for (const modes of [{ jet: 'no' }, { '../x': false }, ['jet'], 'jet']) {
    assert.match(validate(drawn({ modes }), cfg).errors.join('\n'), /look\.modes/)
  }
})

test('a gun for a driver with none is one of a few, and aircraft may be told not to shoot', () => {
  assert.deepEqual(drawn({ arms: { hand: 'pistol' } }).look, { arms: { hand: 'pistol' } })
  assert.equal(drawn({ arms: {} }).look, undefined)
  assert.deepEqual(validate(drawn({ arms: { hand: 'rifle', aircraft: false } }), cfg).errors, [])
  for (const arms of [{ hand: 'cannon' }, { aircraft: 'no' }, { hands: 'pistol' }, ['pistol'], 'pistol']) assert.match(validate(drawn({ arms }), cfg).errors.join('\n'), /look\.arms/)
})

test('numbers of its own go by the names of the engine, and are numbers', () => {
  assert.deepEqual(drawn({ numbers: { 'steep.most': 60 } }).look, { numbers: { 'steep.most': 60 } })
  assert.equal(drawn({ numbers: {} }).look, undefined)
  assert.deepEqual(validate(drawn({ numbers: { 'steep.most': 60, 'aircraft.harm': 0 } }), cfg).errors, [])
  for (const numbers of [{ steep: 60 }, { 'steep.most': '60' }, { 'steep.most': null }, [1], 'steep.most']) assert.match(validate(drawn({ numbers }), cfg).errors.join('\n'), /look\.numbers/)
})

test('saving a world writes them to the site, takes them out again, and leaves the rest of the file alone', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'world-look-'))
  try {
    const store = new Store(root)
    await store.init()
    const file = path.join(store.sites, 'mode-town', 'tuning.json')
    await store.writeAtomic(file, Buffer.from(JSON.stringify({ version: 1, values: { DOORS: 1 }, look: { time: '17:40' } })))
    await store.putWorld(drawn({ season: 'autumn', modes: { jet: false }, arms: { hand: 'pistol' }, numbers: { 'aircraft.harm': 0 } }))
    assert.deepEqual(await store.readJson(file), { version: 1, values: { DOORS: 1 }, look: { time: '17:40', season: 'autumn', modes: { jet: false }, arms: { hand: 'pistol' }, numbers: { 'aircraft.harm': 0 } } })
    await store.putWorld(drawn({}))
    assert.deepEqual(await store.readJson(file), { version: 1, values: { DOORS: 1 }, look: { time: '17:40' } })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
