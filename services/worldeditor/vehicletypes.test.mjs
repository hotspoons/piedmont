// The vehicle definitions as an agent handles them: against a fake library and a fake world.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { serverTools } from './mcptools.mjs'
import { BUILTIN, checkIn, vehiclesOf } from './vehicletypes.mjs'

const CART = { vehicle: 1, id: 'fringe-cart', name: 'Fringe cart', extends: 'atv', movement: { top: 9 } }
function service() {
  const lib = new Map(), docs = new Map()
  const apiFetch = async (method, p, body) => {
    const [, , kind, id] = p.split('/')
    if (method === 'PUT') lib.set(id, { id, ...(typeof body === 'string' ? JSON.parse(body) : body) })
    if (method === 'DELETE') lib.delete(id)
    return { [kind]: [...lib.values()] }
  }
  const siteDoc = { read: async (s, n) => docs.get(`${s}/${n}`) ?? null, write: async (s, n, d) => { docs.set(`${s}/${n}`, d); return n } }
  const tools = serverTools({ apiFetch, root: '/nowhere', siteDoc })
  return { lib, docs, run: (name, args) => tools.find((t) => t.name === name).run(args), deps: { get: (p) => apiFetch('GET', p), siteDoc } }
}

test('the game’s own pass the check a stranger’s has to pass', async () => {
  const all = await vehiclesOf(service().deps)
  assert.ok(BUILTIN.length >= 45)
  for (const d of BUILTIN) assert.deepEqual(checkIn(all, d, 'game').errors, [], d.id)
})
test('one is written, listed, read whole and deleted, in a world and in the library', async () => {
  for (const slug of [undefined, 'here']) {
    const s = service()
    assert.equal((await s.run('vehicle_type_save', { slug, def: CART })).in, slug ?? 'library')
    const row = (await s.run('vehicle_type_list', { slug })).vehicles.find((v) => v.id === CART.id)
    assert.equal(row.from, slug ? 'world' : 'library')
    assert.equal(row.movement, 'wheels')
    const got = await s.run('vehicle_type_get', { slug, id: CART.id })
    assert.deepEqual(got.def, CART)
    assert.equal(got.whole.movement.top, 9)
    assert.ok(got.whole.camera.back > 0)
    await s.run('vehicle_type_delete', { slug, id: CART.id, confirm: true })
    await assert.rejects(() => s.run('vehicle_type_get', { slug, id: CART.id }), /no vehicle/)
  }
})
test('a wrong one is refused in words, and nothing is written', async () => {
  const s = service()
  await assert.rejects(() => s.run('vehicle_type_save', { slug: 'here', def: { ...CART, movement: { top: 'fast' } } }), /movement\.top/)
  // a word nobody knows is told and does no harm
  assert.match((await s.run('vehicle_type_validate', { def: { ...CART, movement: { tpo: 9 } } })).warnings.join(), /tpo.*top/)
  await assert.rejects(() => s.run('vehicle_type_save', { def: { ...CART, extends: 'atw' } }), /atv/)
  assert.equal(s.docs.size + s.lib.size, 0)
  assert.equal((await s.run('vehicle_type_validate', { def: CART })).ok, true)
})
test('a world’s version of a built-in one starts from the one it stands in for, and can be saved again', async () => {
  const s = service(), def = { vehicle: 1, id: 'atv', name: 'Slow quad', extends: 'atv', movement: { top: 5 } }
  await s.run('vehicle_type_save', { slug: 'here', def })
  await s.run('vehicle_type_save', { slug: 'here', def })
  assert.equal((await s.run('vehicle_type_get', { slug: 'here', id: 'atv' })).whole.movement.top, 5)
  assert.equal(s.docs.get('here/vehicles.json').vehicles.length, 1)
})
