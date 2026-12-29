import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compact, Flights } from './flights.mjs'

const AC = { hex: 'a1b2c3', flight: 'SWA12   ', r: 'N1', t: 'B738', category: 'A3', lat: 39.123456, lon: -76.7, alt_baro: 4000, gs: 210.33, track: 90.5, baro_rate: -800, seen_pos: 1.25, nav_qnh: 1020, ownOp: 'somebody' }
const doc = (...ac) => ({ now: 1000, ac })
const world = (answers) => { const w = { t: 1e12, asked: [], now: () => w.t, wait: async (ms) => { w.t += ms }, fetch: async (url, o) => { w.asked.push([url, o]); const a = answers.shift() ?? answers.last ?? {}; if (a.down) throw new Error('no route'); return new Response(JSON.stringify(a.body ?? doc(AC)), { status: a.status ?? 200, headers: a.headers ?? {} }) } }; return w }

test('only what is drawn is passed on, and who asked not to be named is not', () => {
  const d = compact(doc(AC, { ...AC, hex: 'q', dbFlags: 8 }, { ...AC, hex: 'm', dbFlags: 1, alt_baro: 'ground' }, { ...AC, lat: undefined }, { ...AC, seen_pos: 90 }), 'adsb.lol', 30)
  assert.deepEqual(d.list[0], ['a1b2c3', 'SWA12', 'B738', 'A3', 39.12346, -76.7, 4000, 210.3, 90.5, -800, 1.3, 0])
  assert.equal(d.list.length, 3)
  assert.equal(d.list[1][1], '')
  assert.deepEqual([d.list[2][6], d.list[2][11]], ['g', 1])
  assert.equal(d.qnh, 1020)
  assert.ok(!JSON.stringify(d).includes('somebody'))
})

test('one question for everybody at a place, and the next when it is due', async () => {
  const w = world([]), f = new Flights({ world: w })
  const [a, b] = await Promise.all([f.near(39.004, -76.683), f.near(39.05, -76.7)])
  assert.equal(a.status, 200); assert.equal(b.body.list.length, 1)
  assert.equal(w.asked.length, 1)
  assert.equal(w.asked[0][0], 'https://api.adsb.lol/v2/point/39.00/-76.75/250')
  assert.equal(w.asked[0][1].headers['User-Agent'], 'map-bake')
  w.t += 20_000
  assert.equal((await f.near(39, -76.7)).body.next, 10)
  assert.equal(w.asked.length, 1)
  w.t += 11_000
  await f.near(39, -76.7)
  assert.equal(w.asked.length, 2)
})

test('the day’s share is spread out at its end, and then nobody asks', async () => {
  const head = (n) => ({ headers: { 'x-ratelimit-remaining': String(n), 'x-ratelimit-reset': '3600' } })
  const w = world([head(400), head(50), head(5)]), f = new Flights({ world: w })
  assert.equal((await f.near(39, -76)).body.next, 30)
  w.t += 31_000
  assert.equal((await f.near(39, -76)).body.next, 80)
  w.t += 200_000
  await f.near(39, -76)
  w.t += 200_000
  assert.equal((await f.near(39, -76)).status, 429)
  assert.equal(w.asked.length, 3)
  w.t += 3600_000
  assert.equal((await f.near(39, -76)).status, 200)
})

test('a source that fails: the last answer while it is young, then an error', async () => {
  const w = world([{}, { down: true }, { status: 500 }]), f = new Flights({ world: w })
  await f.near(39, -76)
  w.t += 40_000
  assert.equal((await f.near(39, -76)).status, 200)
  w.t += 200_000
  assert.equal((await f.near(39, -76)).status, 502)
  assert.equal((await f.near(99, 0)).status, 400)
  assert.equal((await new Flights({ source: 'off', world: w }).near(39, -76)).status, 404)
})

test('adsb.fi: every three seconds for a place, and never two questions within a second', async () => {
  const at = [], w = world([]), f = new Flights({ source: 'adsb.fi', world: w }), ask = w.fetch
  w.fetch = (...a) => { at.push(w.t); return ask(...a) }
  const [a] = await Promise.all([f.near(39, -76), f.near(40, -76), f.near(41, -76)])
  assert.equal(a.body.next, 3)
  assert.equal(a.body.source, 'adsb.fi')
  assert.equal(at.length, 3)
  assert.ok(at[1] - at[0] >= 1000 && at[2] - at[1] >= 1000)
})
