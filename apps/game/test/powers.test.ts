// Spells, weapons in the hand, things to pick up, and places found by rule.
import { describe, expect, it } from 'vitest'
import { ActorWorld } from '../src/game/actors/actorworld'
import { weaponPresetDoc } from '../src/game/combat/weaponpresets'
import { Crowd, type Ground, type NpcEvent } from '../src/game/npc/crowd'
import { NO_FIELD, Powers, type Field, type PowerEvent } from '../src/game/powers/powers'
import { PICKUP_GIVES_IDS, Pickups, validatePickups, type PickupsDoc } from '../src/game/powers/pickups'
import { SPELLS, SPELL_DOES_IDS, resolveSpell, validateSpell } from '../src/game/powers/spells'
import { GameRun, defineGame, type GameApi, type ProgramHost } from '../src/game/session/program'
import { PLACE_KIND_IDS, Places, TOWN } from '../src/game/session/places'

const DT = 1 / 60
const FLAT: Ground = { floor: () => 0, wall: () => null, open: () => true, room: (x, y, z) => ({ x, y, z }) }
function world(field: Partial<Field> = {}) {
  const c = new Crowd(new ActorWorld(), FLAT, 5), p = new Powers(c, { ...NO_FIELD, ...field })
  Object.assign(c.me, { x: 0, y: 0, yaw: 0, afoot: true })
  const hits: NpcEvent[] = [], events: PowerEvent[] = []
  const go = (s: number, each?: () => void) => { for (let t = 0; t < s; t += DT) { each?.(); c.step(DT); p.step(DT); hits.push(...c.drain()); events.push(...p.drain()) } }
  return { c, p, go, hits, events, me: c.me.e }
}
const dummy = (c: Crowd, x: number, y = 0, more = {}) => c.add({ x, y, team: 'red', does: 'stand', temper: 'timid', health: 200, ...more })

describe('a spell as data', () => {
  it('every preset is sound, and between them they do everything but call', () => {
    for (const s of SPELLS) expect(validateSpell(s), s.id).toEqual([])
    expect(new Set(SPELLS.map((s) => s.does)).size).toBe(SPELL_DOES_IDS.length - 1)
  })
  it('starts from another, keeps to the limits and ignores nonsense', () => {
    expect(resolveSpell({ id: 'big', base: 'nova', radius: 14 })).toMatchObject({ id: 'big', does: 'burst', radius: 14, force: 10 })
    expect(resolveSpell({ id: 'x', does: 'call', cost: 30 })).toMatchObject({ does: 'call', cost: 30 })
    expect(resolveSpell({ id: 'y', does: 'bolt', power: NaN, radius: 1e9 })).toMatchObject({ power: 24, radius: 60 })
    expect(resolveSpell('nothing')).toBeNull()
    expect(resolveSpell({ id: 'nothing' })).toBeNull()
  })
  it('says what is wrong in words', () => {
    expect(validateSpell({ id: 'A b', base: 'zap', does: 'sing' as never, colour: 'red', cost: -1 })).toHaveLength(5)
  })
})

describe('casting', () => {
  it('takes breath and time, and gives breath back', () => {
    const { p, me, go } = world()
    p.teach(me, 'spark')
    expect(p.cast(me, 'flare')).toBe('unknown')
    expect(p.cast(me, 'spark')).toBe('ok')
    expect(p.cast(me, 'spark')).toBe('cooling')
    expect(p.of(me).breath).toBeCloseTo(88)
    go(0.4)
    p.of(me).breath = 3
    expect(p.cast(me, 'spark')).toBe('breath')
    go(3)
    expect(p.of(me).breath).toBeGreaterThan(20)
  })
  it('a bolt flies, leans to a foe a little to the side, and hurts them', () => {
    const { c, p, me, go, hits } = world()
    const e = dummy(c, 20, 2)
    p.teach(me, 'spark')
    p.cast(me, 'spark')
    expect(c.get(e)!.f.hp).toBe(200)
    go(1)
    expect(c.get(e)!.f.hp).toBeCloseTo(176)
    expect(hits.find((h) => h.kind === 'hurt')).toMatchObject({ who: e, by: me, how: 'spark' })
    expect(p.shots).toHaveLength(0)
  })
  it('a wall stops it, and is told', () => {
    const met: number[] = []
    const { c, p, me, go } = world({ block: (x, _y, _z, dx) => (x < 10 && x + dx >= 10 ? (10 - x) / dx : null), knock: (at) => met.push(at.x) })
    const e = dummy(c, 20)
    p.teach(me, 'spark')
    p.cast(me, 'spark')
    go(1)
    expect(c.get(e)!.f.hp).toBe(200)
    expect(met[0]).toBeCloseTo(10)
  })
  it('a lob comes down near where it was meant, bursts, and leaves friends alone', () => {
    const { c, p, me, go, events } = world()
    const e = dummy(c, 22), friend = dummy(c, 22, 1.5, { team: 'player' })
    p.teach(me, 'flare')
    p.cast(me, 'flare', { x: 22, y: 0, z: 0.5 })
    go(3)
    const at = events.find((v) => v.kind === 'burst')!
    expect(Math.abs(at.x - 22)).toBeLessThan(3)
    expect(c.get(e)!.f.hp).toBeLessThan(200)
    expect(c.get(friend)!.f.hp).toBe(200)
  })
  it('push throws them off, pull brings them in, and neither reaches behind', () => {
    const { c, p, me, go } = world()
    const a = dummy(c, 4), behind = dummy(c, -4)
    p.teach(me, 'gust'); p.teach(me, 'tether')
    p.cast(me, 'gust')
    go(1)
    expect(c.get(a)!.x).toBeGreaterThan(5)
    expect(c.get(behind)!.x).toBeCloseTo(-4, 1)
    const b = dummy(c, 14)
    p.cast(me, 'tether')
    go(1)
    expect(c.get(b)!.x).toBeLessThan(13)
  })
  it('a ward takes the harm and then is gone; haste quickens and wears off', () => {
    const { c, p, me, go, events } = world()
    p.teach(me, 'ward'); p.teach(me, 'haste')
    p.cast(me, 'ward'); p.cast(me, 'haste')
    expect(c.me.f.quick).toBeCloseTo(1.7)
    c.hurt(me, 50)
    expect(c.me.f.hp).toBe(c.me.f.max)
    c.hurt(me, 50)
    expect(c.me.f.hp).toBe(c.me.f.max - 40)
    go(9)
    expect(c.me.f.quick).toBe(1)
    expect(events.filter((e) => e.kind === 'ended').map((e) => e.what)).toEqual(['ward', 'haste'])
  })
  it('nothing is cast by somebody on the ground', () => {
    const { c, p, me } = world()
    p.teach(me, 'spark')
    c.hurt(me, 1e6)
    expect(p.cast(me, 'spark')).toBe('busy')
  })
})

describe('shooting', () => {
  it('counts rounds, reloads, and runs dry', () => {
    const { p, me, go, events } = world()
    p.give(me, 'revolver', weaponPresetDoc('revolver')!, 3)
    let shots = 0
    go(12, () => { if (p.fire(me) === 'ok') shots++ })
    expect(shots).toBe(9)
    expect(events.some((e) => e.kind === 'reload')).toBe(true)
    expect(events.some((e) => e.kind === 'refused' && e.why === 'empty')).toBe(true)
  })
  it('knows how far a round has flown, so its streak never starts behind the gun', () => {
    const { p, me, go } = world()
    p.give(me, 'pistol', weaponPresetDoc('pistol')!, 1)
    expect(p.fire(me, { x: 60, y: 0, z: 1.4 }, 0, { x: 0, y: 0, z: 1.4 })).toBe('ok')
    expect(p.shots[0].gone).toBe(0)
    go(1 / 60)
    expect(p.shots[0].gone).toBeCloseTo(Math.hypot(p.shots[0].x, p.shots[0].y, p.shots[0].z - 1.4), 3)
  })
  it('a fast round does not pass through anybody, and a beam arrives at once', () => {
    const { c, p, me, go } = world()
    const e = dummy(c, 30)
    p.give(me, 'sniper', weaponPresetDoc('sniper')!)
    p.fire(me, { x: 30, y: 0, z: 1.2 })
    go(0.2)
    expect(c.get(e)!.f.hp).toBeCloseTo(90)
    const near = dummy(c, 0, 20)
    p.give(me, 'laser', weaponPresetDoc('laser')!)
    p.fire(me, { x: 0, y: 20, z: 1.2 })
    expect(c.get(near)!.f.hp).toBe(192)
  })
  it('swaps between what is carried and bare hands; a crowbar is for hitting with', () => {
    const { c, p, me } = world()
    p.give(me, 'pistol', weaponPresetDoc('pistol')!); p.give(me, 'crowbar', weaponPresetDoc('crowbar')!)
    expect(p.gun(me)).toBeNull()
    expect(c.me.f.damage).toBe(28)
    expect(p.swap(me)).toBeNull()
    expect(c.me.f.damage).toBe(16)
    expect(p.swap(me)).toBe('pistol')
    expect(p.gun(me)!.id).toBe('pistol')
  })
})

describe('the ones the computer plays', () => {
  it('keep their distance, gather first, hit now and then, and leave their own alone', () => {
    const { c, p, me, go, hits, events } = world()
    c.me.f.max = c.me.f.hp = 5000
    const caster = c.add({ x: 30, y: 0, team: 'red', does: 'fight', spells: ['spark'], skill: 0.8 }), mate = dummy(c, 6)
    let least = Infinity
    go(20, () => { least = Math.min(least, c.get(caster)!.x) })
    expect(events.find((e) => e.kind === 'charge' || e.kind === 'cast')!.kind).toBe('charge')
    expect(hits.some((h) => h.who === me && h.how === 'spark')).toBe(true)
    expect(c.get(mate)!.f.hp).toBe(200)
    expect(least).toBeGreaterThan(8)
    expect(p.of(caster).spells).toHaveLength(1)
  })
  it('reach somebody in a car or in the air', () => {
    const { c, go, hits, me } = world()
    c.me.afoot = false; c.me.z = 12
    c.add({ x: 25, y: 0, team: 'red', does: 'fight', spells: ['spark'], skill: 1 })
    go(15)
    expect(hits.some((h) => h.who === me)).toBe(true)
  })
  it('shoot what they carry, a few at a time, and are never out of rounds', () => {
    const { c, p, go, events } = world()
    c.me.f.max = c.me.f.hp = 1e5
    for (let i = 0; i < 8; i++) c.add({ x: 20, y: i * 3 - 12, team: 'red', does: 'fight', weapon: 'pistol' })
    let most = 0
    go(40, () => { most = Math.max(most, c.list.filter((n) => p.peek(n.e)?.charge).length) })
    expect(most).toBeGreaterThan(0)
    expect(most).toBeLessThanOrEqual(3)
    expect(events.filter((e) => e.kind === 'fired').length).toBeGreaterThan(20)
  })
  it('a hundred bolts among fifty people cost little', () => {
    const { c, p, go } = world()
    for (let i = 0; i < 50; i++) c.add({ x: 20 + (i % 10) * 3, y: Math.floor(i / 10) * 3, team: i % 2 ? 'red' : 'blue', does: 'fight', spells: ['spark'] })
    let sum = 0, n = 0
    go(10, () => { sum += p.stats.ms; n++ })
    expect(sum / n).toBeLessThan(2)
  })
})

describe('things to pick up', () => {
  const who = (x: number, more = {}) => ({ x, y: 0, z: 0, girth: 0.3, afoot: true, ...more })
  it('are taken by going there, however fast, and come back', () => {
    const p = new Pickups(() => 0)
    p.add({ id: 'a', gives: 'token', x: 10, y: 0, again: 5 })
    expect(p.step(DT, who(5), null, () => true)).toHaveLength(0)
    expect(p.step(DT, who(15, { afoot: false }), who(5), () => true).map((x) => x.id)).toEqual(['a'])
    expect(p.step(1, who(10), null, () => true)).toHaveLength(0)
    expect(p.step(5, who(10), null, () => true)).toHaveLength(1)
  })
  it('wait on a roof for somebody at that height, and for feet when they say so', () => {
    const p = new Pickups(() => 0)
    p.add({ gives: 'token', x: 0, y: 0, z: 20 }); p.add({ gives: 'token', x: 0, y: 0, z: 0, afoot: true })
    expect(p.step(DT, who(0, { afoot: false }), null, () => true)).toHaveLength(0)
    expect(p.step(DT, who(0, { z: 20 }), null, () => true)).toHaveLength(1)
    expect(p.step(DT, who(0), null, () => true)).toHaveLength(1)
    expect(p.list).toHaveLength(0)
  })
  it('stay where they are when there is no use for them', () => {
    const { c, p, me } = world()
    const lie = new Pickups(() => 0), doc = weaponPresetDoc
    const take = (gives: 'health' | 'spell' | 'weapon' | 'breath', item?: string) => p.take(me, lie.add({ gives, item, x: 0, y: 0 })!, doc)
    expect(take('health')).toBe(false)
    c.hurt(me, 60)
    expect(take('health')).toBe(true)
    expect(take('breath')).toBe(false)
    expect(take('spell', 'spark')).toBe(true)
    expect(take('spell', 'spark')).toBe(false)
    expect(take('weapon', 'crowbar')).toBe(true)
    expect(take('weapon', 'crowbar')).toBe(false)
    expect(take('weapon', 'pistol')).toBe(true)
    expect(take('weapon', 'pistol')).toBe(true)
    expect(p.gun(me)!.spare).toBe(60)
    expect(take('weapon', 'nothing')).toBe(false)
  })
  it('a document is checked in words', () => {
    const doc = { version: 1, pickups: [{ id: 'ok', gives: 'health', at: [1, 2] }, { id: 'ok', gives: 'gold', at: [1] }, { id: 'w', gives: 'weapon', at: [0, 0] }, { id: 's', gives: 'spell', item: 'zap', at: [0, 0], again: -1 }] } as unknown as PickupsDoc
    expect(validatePickups(doc)).toHaveLength(6)
    expect(PICKUP_GIVES_IDS).toHaveLength(5)
  })
})

async function run(setup: (api: GameApi) => void, host: Partial<ProgramHost> = {}) {
  const at = { x: 0, y: 0, z: 0 }
  const r = new GameRun({ actors: new ActorWorld(), hide: () => {}, transport: () => {}, preset: () => {}, say: () => {}, playerAt: () => at, playerSpeed: () => 0, ...host }, defineGame({ setup }))
  await r.start()
  return { r, at, api: r.api, go: (s: number) => { for (let t = 0; t < s; t += 0.05) r.tick(0.05) } }
}

describe('a program with all of it', () => {
  it('teaches, casts, arms, lays things down and hears about them in a dry run', async () => {
    const heard: string[] = []
    const { r, at, api, go } = await run((a) => {
      a.magic.teach('spark')
      a.magic.teach({ id: 'wings', does: 'call', cost: 35 })
      a.magic.on('cast', (e) => heard.push(`${e.id} ${e.what}`))
      a.pickups.on('taken', (e) => heard.push(e.id))
      a.pickups.add({ id: 'key', gives: 'token', x: 9, y: 0 })
      a.npcs.add({ id: 'red', x: 0, y: 15, team: 'red' })
      expect(a.weapons.give('pistol', 10)).toBe(true)
      expect(a.weapons.held()).toMatchObject({ id: 'pistol', rounds: 15, spare: 10, held: true })
    })
    expect(api.magic.cast('wings')).toBe('ok')
    expect(api.magic.breath().now).toBe(65)
    expect(api.magic.cast('spark', 'red')).toBe('ok')
    go(1)
    expect(api.health.get('red')).toBeLessThan(api.health.max('red'))
    expect(api.weapons.fire('red')).toBe('ok')
    at.x = 9
    go(0.2)
    expect(heard).toEqual(['player wings', 'player spark', 'key'])
    expect(api.magic.spend(1e4)).toBe(false)
    expect(r.error).toBeNull()
  })
  it('throws at nothing', async () => {
    const { r } = await run((a) => {
      expect(a.magic.teach(null as never)).toBe(false)
      expect(a.magic.teach('spark', 'nobody')).toBe(false)
      expect(a.magic.cast('x', { x: NaN, y: 0, z: 0 })).toBe('unknown')
      expect(a.weapons.give('nothing')).toBe(false)
      expect(a.weapons.fire()).toBe('unknown')
      expect(a.pickups.add(null as never)).toBeNull()
      expect(a.pickups.add({ gives: 'gold' as never, x: 0, y: 0 })).toBeNull()
      expect(a.places.find('moon' as never)).toBeNull()
      a.magic.tune(null as never); a.weapons.drop('x'); a.pickups.remove('x')
    })
    expect(r.error).toBeNull()
  })
  it('an error in a listener stops the program and not the frame', async () => {
    const { r, go, api } = await run((a) => { a.magic.teach('spark'); a.magic.on('cast', () => { throw new Error('mine') }) })
    api.magic.cast('spark')
    go(0.1)
    expect(r.error).toBe('mine')
  })
})

describe('api.places', () => {
  it('water is near a bank, and a bridge is not one', () => {
    const lake = (bank: number) => ({ ...TOWN, bounds: () => [-400, -400, 400, 400] as [number, number, number, number], water: (x: number) => (x > bank ? { z: 0, depth: 3, under: Math.abs(x) < 8 } : null) })
    const find = (bank: number) => new Places(lake(bank), () => null, 5).api.find('water', { near: { x: 0, y: 0 }, max: 300 })
    expect(find(-9999)).toBeNull()
    expect(find(-100)!.x).toBeLessThan(-20)
  })
  it('takes no yard with walls all round for open ground', () => {
    // one road along y = 0, and a yard 30 m across at (0, 60) with a building round it
    const yard = (x: number, y: number) => Math.max(Math.abs(x), Math.abs(y - 60))
    const host = { ...TOWN, bounds: () => [-200, -200, 200, 200] as [number, number, number, number], roads: () => [], edge: (_x: number, y: number) => Math.abs(y) - 4, shut: (x: number, y: number, pad: number) => yard(x, y) > 15 - pad && yard(x, y) < 25 + pad }
    const { api } = new Places(host, () => null, 5)
    expect(api.find('open', { near: { x: 0, y: 60 }, max: 13 })).not.toBeNull()
    for (let i = 0; i < 60; i++) {
      const p = api.find('open', { near: { x: 0, y: 60 }, max: 60, room: 2 })!
      expect(yard(p.x, p.y)).toBeGreaterThan(25)
    }
  })

  it('keeps its distance from the spot itself, however wide the road', () => {
    const wide = { ...TOWN, roads: () => TOWN.roads().map((r) => ({ ...r, half: 14 })), edge: () => 3, shut: () => false }
    for (let seed = 1; seed < 40; seed++) {
      const { api } = new Places(wide, () => null, seed), a = api.find('roadside', { near: { x: 0, y: 0 } })!
      const b = api.find('roadside', { near: a, min: 6, max: 40, clear: [a], apart: 6 })
      if (b) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(6)
    }
  })

  it('finds each kind where it says, the same for the same seed', async () => {
    const { api } = await run(() => {})
    const all = () => { api.places.seed(42); return PLACE_KIND_IDS.map((k) => api.places.find(k, { min: 50, max: 300 })) }
    const a = all()
    expect(all()).toEqual(a)
    for (const p of a) {
      if (p?.kind === 'rough' || p?.kind === 'water') continue
      expect(p, 'found').not.toBeNull()
      expect(Math.hypot(p!.x, p!.y)).toBeGreaterThanOrEqual(45)
      expect(Math.hypot(p!.x, p!.y)).toBeLessThanOrEqual(305)
    }
    // the harbour is at the edge of the town
    const w = api.places.find('water', { min: 50, max: 2000 })
    expect(w!.x).toBeGreaterThan(550)
    const [road, side, open, , roof, air] = a
    expect(TOWN.edge(road!.x, road!.y)).toBeLessThan(0)
    expect(TOWN.edge(side!.x, side!.y)).toBeGreaterThan(1)
    expect(TOWN.shut(open!.x, open!.y, 2)).toBe(false)
    expect(roof!.z).toBeGreaterThan(5)
    expect(air!.z).toBe(60)
  })
  it('goes along a road in its lane, back in the other, and says what is anywhere', async () => {
    const { api } = await run(() => {})
    const a = api.places.find('road', { long: 1000 })!
    let p = a, far = 0
    for (let i = 0; i < 200; i++) {
      const q = api.places.along(p, 25)!
      far = Math.max(far, Math.hypot(q.x - p.x, q.y - p.y))
      expect(TOWN.edge(q.x, q.y)).toBeLessThan(0)
      p = q
    }
    expect(far).toBeLessThan(26)
    // 1920 m and back again is where it began
    const round = api.places.along(a, 3840)!
    expect(Math.hypot(round.x - a.x, round.y - a.y)).toBeLessThan(0.01)
    expect(api.places.along({ ...a, road: undefined }, 5)).toBeNull()
    expect(api.places.at(60, 60)).toEqual({ z: 0, edge: 56, shut: true })
  })
  it('keeps several apart, and looks further before giving up', async () => {
    const { api } = await run(() => {})
    const s = api.places.several('roof', 6, { max: 400, apart: 100 })
    expect(s).toHaveLength(6)
    for (const a of s) for (const b of s) if (a !== b) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(100)
    expect(api.places.find('roof', { near: { x: 0, y: 0 }, max: 40 })).not.toBeNull()
  })
})

describe('a gun lent to a driver', () => {
  const pistol = weaponPresetDoc('pistol')!
  it('does not run out, leaves from the hand, and goes back', () => {
    const { p, me, go, events } = world()
    expect(p.lend(me, 'pistol', pistol)).toBe(true)
    let first: { x: number; y: number } | null = null
    go(20, () => { if (p.fire(me, { x: 50, y: 0, z: 1 }, 0, { x: 0.5, y: 1.2, z: 1.1 }) === 'ok') first ??= { ...p.shots.at(-1)! } })
    expect(events.filter((e) => e.kind === 'fired').length).toBeGreaterThan(30)
    expect(first).toMatchObject({ y: 1.2 })
    p.putBack(me)
    expect(p.gun(me)).toBeNull()
    expect(p.of(me).arms).toHaveLength(0)
  })
  it('is theirs to keep once a game gives them the same one, with the rounds it gave', () => {
    const { p, me } = world()
    p.lend(me, 'pistol', pistol)
    p.give(me, 'pistol', pistol, 12)
    p.putBack(me)
    expect(p.gun(me)).toMatchObject({ id: 'pistol', spare: 12 })
  })
})
