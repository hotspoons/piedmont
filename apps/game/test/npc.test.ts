import { describe, expect, it } from 'vitest'
import { hasComponent } from 'bitecs'
import { ActorWorld } from '../src/game/actors/actorworld'
import { Health, Hostile, Transform } from '../src/game/actors/actors'
import { weaponPresetDoc } from '../src/game/combat/weaponpresets'
import { Crowd, type Ground, type NpcEvent } from '../src/game/npc/crowd'
import { RULES, able, blow, fighter, floored, hurt, land, lower, order, reaches, revive, struck, tick, withRules, type Between } from '../src/game/npc/fight'
import { PEOPLE_DODGE } from '../src/tuning'
import { NPC_KINDS, colourOf, peopleOf, resolveNpc, validatePeople, type PlacedNpc } from '../src/game/npc/npcspecs'

const DT = 1 / 60
const front = (gap = 1): Between => ({ gap, off: 0, faced: 0, dx: 1, dy: 0, rise: 0 })
/** run a fighter on until something happens, or `s` seconds */
const until = (f: ReturnType<typeof fighter>, what: string, s = 5) => { for (let t = 0; t < s; t += DT) if (tick(f, DT) === what) return t; return null }

/** a flat field, with walls: each a line x = at from y0 to y1, solid from both sides */
const field = (walls: { x: number; y0: number; y1: number }[] = []): Ground => ({
  floor: () => 0,
  wall: (x, y, _z, dx, dy, girth) => {
    let best: { t: number; nx: number; ny: number } | null = null
    for (const w of walls) {
      const side = Math.sign(x - w.x) || 1, face = w.x + side * girth
      if (Math.abs(dx) < 1e-9) continue
      const t = (face - x) / dx, hit = y + dy * t
      if (dx * side < 0 && t <= 1 && hit > w.y0 - girth && hit < w.y1 + girth && (!best || t < best.t)) best = { t: Math.max(0, t), nx: side, ny: 0 }
    }
    return best
  },
  open: () => true,
  room: (x, y, z) => ({ x, y, z }),
})
const crowd = (g = field(), seed = 7) => new Crowd(new ActorWorld(), g, seed)
const run = (c: Crowd, s: number, each?: () => void): NpcEvent[] => { const out: NpcEvent[] = []; for (let t = 0; t < s; t += DT) { each?.(); c.step(DT); out.push(...c.drain()) } return out }
const place = (c: Crowd, x: number, y: number, yaw = 0) => Object.assign(c.me, { x, y, yaw, afoot: true })

describe('a fight', () => {
  it('warns, lands once, and leaves an opening', () => {
    const f = fighter()
    expect(order(f, 'heavy')).toBe(true)
    const at = until(f, 'strike')!
    expect(at).toBeGreaterThan(RULES.heavy.wind - 0.03)
    expect(order(f, 'light')).toBe(true) // asked for in the recovery: it follows
    expect(until(f, 'strike')).toBeGreaterThan(RULES.heavy.rest * 0.8)
  })
  it('chains lights, and the last of the chain is the big one', () => {
    const f = fighter()
    order(f, 'light')
    const worth: number[] = []
    for (let i = 0; i < 3; i++) { until(f, 'strike'); worth.push(blow(f).topple); order(f, 'light') }
    expect(worth[0]).toBe(RULES.light.topple)
    expect(worth[2]).toBeGreaterThan(worth[1] * 2)
  })
  it('waits its own time between blows', () => {
    const f = fighter({ every: 1 })
    order(f, 'light'); until(f, 'ready')
    expect(order(f, 'light')).toBe(false)
    for (let t = 0; t < 1.05; t += DT) tick(f, DT)
    expect(order(f, 'light')).toBe(true)
  })
  it('a guard takes most of it, from the front only, and turns aside what it meets in time', () => {
    const by = fighter({ damage: 20 }), held = fighter({ steady: 200 })
    order(held, 'block')
    for (let t = 0; t < 0.4; t += DT) tick(held, DT)
    expect(land(by, held, RULES.light, front())).toMatchObject({ how: 'blocked', damage: 20 * RULES.block.through })
    expect(land(by, held, RULES.light, { ...front(), faced: Math.PI }).how).toBe('hit')
    const quick = fighter()
    order(quick, 'block')
    expect(land(by, quick, RULES.heavy, front())).toEqual({ how: 'parried', damage: 0 })
    expect(by.act).toBe('stagger')
    expect(quick.hp).toBe(quick.max)
  })
  it('a guard hit often enough breaks', () => {
    const by = fighter(), on = fighter({ hp: 1000, steady: 60 })
    order(on, 'block'); tick(on, 0.3)
    const how = [1, 2, 3].map(() => land(by, on, RULES.heavy, front()).how)
    expect(how).toContain('broke')
  })
  it('nothing touches a dodge at the right moment, and something does at the wrong one', () => {
    const by = fighter(), on = fighter()
    order(on, 'dodge', RULES, { x: 0, y: 2 })
    tick(on, 0.1)
    expect(Math.hypot(on.vx, on.vy)).toBeCloseTo(RULES.dodge.speed)
    expect(land(by, on, RULES.heavy, front()).how).toBe('missed')
    tick(on, 0.25)
    expect(land(by, on, RULES.light, front()).how).toBe('hit')
  })
  it('goes down when its balance is gone, is left alone there, and gets up', () => {
    const by = fighter({ damage: 1 }), on = fighter({ steady: 60 })
    expect(land(by, on, RULES.heavy, front()).how).toBe('down')
    expect(floored(on)).toBe(true)
    expect(land(by, on, RULES.heavy, front()).how).toBe('missed')
    expect(until(on, 'rising')).toBeGreaterThan(RULES.down * 0.9)
    until(on, 'ready')
    expect(able(on)).toBe(true)
    expect(on.balance).toBe(on.steady)
  })
  it('is knocked out at nothing, stays out, and can be brought round', () => {
    const f = fighter({ hp: 10, armour: 0.5 })
    expect(hurt(f, 10)).toEqual({ damage: 5, out: false })
    expect(struck(f, 100, { topple: 1, vx: 0, vy: 0 }).how).toBe('out')
    for (let t = 0; t < 10; t += DT) tick(f, DT)
    expect(f.act).toBe('out')
    expect(order(f, 'light')).toBe(false)
    revive(f, 6)
    until(f, 'ready')
    expect(f.hp).toBe(6)
    expect(order(f, 'light')).toBe(true)
  })
  it('reaches as far as an arm and no further, and not behind', () => {
    const f = fighter({ reach: 1 })
    expect(reaches(f, RULES.light, front(1.3))).toBe(true)
    expect(reaches(f, RULES.light, front(1.5))).toBe(false)
    expect(reaches(f, RULES.light, { ...front(), off: 2 })).toBe(false)
    expect(reaches(f, RULES.light, { ...front(), rise: 3 })).toBe(false)
  })
  it('takes numbers and nothing else as rules', () => {
    const r = withRules(RULES, { heavy: { damage: 9 }, chain: 5, dodge: { speed: Number.NaN }, light: { wind: -1 } } as never)
    expect(r.heavy.damage).toBe(9)
    expect(r.chain).toBe(5)
    expect(r.dodge.speed).toBe(RULES.dodge.speed)
    expect(r.light.wind).toBe(RULES.light.wind)
    expect(RULES.heavy.damage).not.toBe(9)
  })
  it('lets go of the guard', () => { const f = fighter(); order(f, 'block'); lower(f); expect(f.act).toBe('ready') })
})

describe('a document', () => {
  it('fills every blank, and every kind is somebody grown', () => {
    for (const kind of NPC_KINDS) expect(resolveNpc({ kind }).actor.body.height).toBeGreaterThan(1.6)
    const r = resolveNpc({ kind: 'child' as never, does: 'dance' as never, health: Number.NaN, look: { top: '#f00' } })
    expect(r).toMatchObject({ kind: 'passer-by', does: 'stand', team: 'neutral', temper: 'timid' })
    expect(r.look.top).toBe(0xff0000)
    expect(colourOf('red')).toBeNull()
  })
  it('gives a side one colour', () => {
    expect(resolveNpc({ team: 'hush' }).look.top).toBe(resolveNpc({ team: 'hush' }).look.top)
  })
  it('says what is wrong with people.json, all of it', () => {
    const p: PlacedNpc = { id: 'wick', name: 'Wick', at: [0, 0], yaw_deg: 0 }
    expect(validatePeople({ version: 1, people: [p] })).toEqual([])
    const bad = validatePeople({ version: 1, people: [p, { ...p, kind: 'cat' as never, does: 'x' as never, count: 0, look: { top: 'red' } }] })
    expect(bad).toHaveLength(5)
  })
  it('a row of five is five people, near each other and not in one spot', () => {
    const l = peopleOf({ id: 'g', name: 'G', at: [10, 10], yaw_deg: 0, count: 5 })
    expect(new Set(l.map((s) => s.id)).size).toBe(5)
    for (const a of l) for (const b of l) if (a !== b) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(1)
  })
})

describe('people', () => {
  it('are entities with a place, a health and a side', () => {
    const c = crowd()
    const e = c.add({ x: 5, y: 6, team: 'hush', kind: 'thug' })
    c.step(DT)
    expect(Transform.x[e]).toBeCloseTo(5, 1)
    expect(Health.hp[e]).toBe(85)
    expect(hasComponent((c as unknown as { aw: ActorWorld }).aw.world, e, Hostile)).toBe(true)
    c.stance('hush', 'player', 'neutral')
    expect(hasComponent((c as unknown as { aw: ActorWorld }).aw.world, e, Hostile)).toBe(false)
    expect(c.remove(e)).toBe(true)
    expect(c.get(e)).toBeNull()
  })
  it('wander, and stay about', () => {
    const c = crowd(); place(c, 0, 0)
    const e = c.add({ x: 10, y: 0, does: 'wander', radius: 12 })
    let far = 0, walked = 0, last = { x: 10, y: 0 }
    run(c, 60, () => { const n = c.get(e)!; far = Math.max(far, Math.hypot(n.x - 10, n.y)); walked += Math.hypot(n.x - last.x, n.y - last.y); last = { x: n.x, y: n.y } })
    expect(walked).toBeGreaterThan(15)
    expect(far).toBeLessThan(14)
  })
  it('follow, and catch up', () => {
    const c = crowd(); place(c, 0, 0)
    const e = c.add({ x: 3, y: 0, does: 'follow', team: 'player' })
    run(c, 10, () => { c.me.x += 3 * DT; c.me.vx = 3 })
    expect(Math.hypot(c.get(e)!.x - c.me.x, c.get(e)!.y - c.me.y)).toBeLessThan(6)
  })
  it('guard their ground, and go back to it', () => {
    const c = crowd(); place(c, 40, 0)
    const e = c.add({ x: 0, y: 0, does: 'guard', radius: 12, team: 'hush', kind: 'thug' })
    run(c, 3)
    expect(Math.hypot(c.get(e)!.x, c.get(e)!.y)).toBeLessThan(1)
    place(c, 9, 0)
    const seen = run(c, 3)
    expect(seen.some((x) => x.kind === 'spotted')).toBe(true)
    expect(c.get(e)!.x).toBeGreaterThan(5)
    place(c, 60, 0)
    run(c, 10)
    expect(Math.hypot(c.get(e)!.x, c.get(e)!.y)).toBeLessThan(2)
  })
  it('chase and say so when they catch you', () => {
    const c = crowd(); place(c, 20, 0)
    c.add({ x: 0, y: 0, does: 'chase', team: 'hush', kind: 'sprinter' })
    expect(run(c, 6).filter((x) => x.kind === 'caught')).toHaveLength(1)
  })
  it('flee when hit, if they are the kind that does', () => {
    const c = crowd(); place(c, 0, 0)
    const e = c.add({ x: 2, y: 0, does: 'stand' })
    c.hurt(e, 5, { by: c.me.e })
    run(c, 4)
    expect(c.get(e)!.x).toBeGreaterThan(8)
  })
  it('talk from as far away as their radius says', () => {
    const says = (radius?: number) => { const c = crowd(); place(c, 0, 0); c.add({ x: 4.5, y: 0, does: 'talk', radius, says: ['one'] }); return run(c, 3).some((x) => x.kind === 'talk') }
    expect(says()).toBe(false)
    expect(says(6)).toBe(true)
  })
  it('talk to whoever comes up, one line and then the next', () => {
    const c = crowd(); place(c, 0, 0)
    c.add({ id: 'wick', x: 2, y: 0, does: 'talk', says: ['one', 'two'] })
    const said = run(c, 12).filter((x) => x.kind === 'talk').map((x) => x.text)
    expect(said.slice(0, 3)).toEqual(['one', 'two', 'one'])
    expect(c.find('wick')!.say).not.toBeNull()
  })
  it('go, say they are there, and take up again what they were at', () => {
    const c = crowd(); place(c, 100, 0)
    const e = c.add({ x: 0, y: 0, does: 'wander' })
    c.assign(e, { does: 'go', to: { x: 10, y: 0 } })
    expect(run(c, 15).some((x) => x.kind === 'arrived')).toBe(true)
    expect(c.get(e)!.task.does).toBe('wander')
  })
  it('get round a wall between them and where they are going', () => {
    const c = crowd(field([{ x: 5, y0: -4, y1: 4 }])); place(c, 30, 0)
    const e = c.add({ x: 0, y: 0.5, does: 'go', to: { x: 10, y: 0 }, kind: 'jogger' })
    let through = false, px = 0
    const got = run(c, 25, () => { const n = c.get(e)!; if (px < 5 && n.x >= 5 && Math.abs(n.y) < 4) through = true; px = n.x })
    expect(through).toBe(false)
    expect(got.some((x) => x.kind === 'arrived')).toBe(true)
  })
  it('keep out of each other', () => {
    const c = crowd(); place(c, 100, 0)
    for (let i = 0; i < 8; i++) c.add({ x: i * 0.05, y: 0, does: 'stand' })
    run(c, 4)
    for (const a of c.list) for (const b of c.list) if (a !== b) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(0.4)
  })
})

describe('a scrap', () => {
  it('is lost by somebody who stands there', () => {
    const c = crowd(); place(c, 0, 0)
    c.add({ x: 6, y: 0, does: 'fight', team: 'hush', kind: 'thug', skill: 0.6 })
    const got = run(c, 60)
    expect(got.some((x) => x.kind === 'out' && x.who === c.me.e)).toBe(true)
  })
  it('is won by somebody who hits back', () => {
    const c = crowd(); place(c, 0, 0)
    const e = c.add({ x: 4, y: 0, does: 'fight', team: 'hush', kind: 'thug', skill: 0.2 })
    const got = run(c, 60, () => { const n = c.get(e)!; c.me.yaw = Math.atan2(n.y - c.me.y, n.x - c.me.x); order(c.me.f, 'light', c.rules) })
    expect(got.some((x) => x.kind === 'out' && x.who === e && x.by === c.me.e)).toBe(true)
    expect(c.me.f.act).not.toBe('out')
  })
  it('is two at a time, whoever else is waiting', () => {
    const c = crowd(); place(c, 0, 0)
    c.me.f.max = c.me.f.hp = 5000
    for (let i = 0; i < 8; i++) c.add({ x: 8 + i, y: i, does: 'fight', team: 'hush', kind: 'thug' })
    let most = 0
    run(c, 20, () => { most = Math.max(most, c.list.filter((n) => (n.f.act === 'light' || n.f.act === 'heavy') && !n.f.thrown).length) })
    expect(most).toBeGreaterThan(0)
    expect(most).toBeLessThanOrEqual(3) // two with a turn, and one finishing as his runs out
  })
  it('between two sides goes on without the player', () => {
    const c = crowd(); place(c, 200, 0)
    c.add({ x: 0, y: 0, does: 'fight', team: 'reds', kind: 'thug' })
    c.add({ x: 6, y: 0, does: 'fight', team: 'blues', kind: 'thug' })
    expect(run(c, 90).some((x) => x.kind === 'out')).toBe(true)
  })
  it('a friend is never hit by a friend', () => {
    const c = crowd(); place(c, 0, 0)
    const e = c.add({ x: 1, y: 0, team: 'player' })
    order(c.me.f, 'heavy')
    run(c, 1)
    expect(c.get(e)!.f.hp).toBe(c.get(e)!.f.max)
  })
  it('a crowbar hits harder and further than a hand', () => {
    const c = crowd(), was = { ...c.me.f }
    c.arm(c.me.e, 'crowbar', weaponPresetDoc('crowbar'))
    expect(c.me.f.damage).toBeGreaterThan(was.damage)
    expect(c.me.f.reach).toBeGreaterThan(was.reach)
    c.arm(c.me.e, null, null)
    expect(c.me.f.damage).toBe(was.damage)
  })
})

describe('cars, blasts and rounds', () => {
  it('nobody jumps out of the way of a car unless a game asks for it', () => {
    expect(PEOPLE_DODGE).toBe(0)
    const c = crowd(); place(c, 0, 100)
    for (let i = 0; i < 8; i++) c.add({ x: 30 + i * 6, y: 0, does: 'stand' })
    const m = { x: 0, y: 0, z: 0, vx: 15, vy: 0, r: 2.2, mine: true }
    const got: NpcEvent[] = []
    for (let t = 0; t < 6; t += DT) { m.x += m.vx * DT; c.step(DT, [m]); got.push(...c.drain()) }
    expect(new Set(got.filter((x) => x.how === 'car').map((x) => x.who)).size).toBe(8)
  })
  it('a car throws somebody who does not see it, and most who do are out of its way, where people dodge', () => {
    const c = crowd(); place(c, 0, 100)
    c.dodges = 1
    const e = c.add({ x: 30, y: 0.1, does: 'stand' })
    const m = { x: 0, y: 0, z: 0, vx: 15, vy: 0, r: 2.2, mine: true }
    const got: NpcEvent[] = []
    for (let t = 0; t < 4; t += DT) { m.x += m.vx * DT; c.step(DT, [m]); got.push(...c.drain()) }
    expect(got.filter((x) => x.how === 'car')).toHaveLength(0)
    expect(Math.abs(c.get(e)!.y)).toBeGreaterThan(0.8)
    const f = c.add({ x: 70, y: 0, does: 'stand' })
    m.x = 69
    c.step(DT, [m])
    expect(c.drain()).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'hurt', who: f, how: 'car', by: c.me.e })]))
    expect(floored(c.get(f)!.f)).toBe(true)
  })
  it('a car that is on them before they can have seen it hits them, whoever is about', () => {
    const c = crowd(); place(c, 0, 100)
    c.add({ x: 6, y: 0, does: 'stand' })
    const m = { x: 0, y: 0, z: 0, vx: 20, vy: 0, r: 2.2, mine: true }
    const got: NpcEvent[] = []
    for (let t = 0; t < 1; t += DT) { m.x += m.vx * DT; c.step(DT, [m]); got.push(...c.drain()) }
    expect(got.some((x) => x.how === 'car')).toBe(true)
  })
  it('whoever falls on a slope lies along it', () => {
    const c = crowd({ ...field(), floor: (x) => x * 0.1 }); place(c, 100, 0)
    const e = c.add({ x: 1, y: 0, does: 'stand', health: 500 })
    c.blast(0, 0, 0, 5, 2, 10)
    run(c, 0.8)
    const n = c.get(e)!
    expect(floored(n.f)).toBe(true)
    // the head is the way they did not face, on their back
    const up = Math.sign(-Math.cos(n.yaw) * n.f.fell)
    if (Math.abs(Math.cos(n.yaw)) > 0.3) expect(Math.sign(n.lie)).toBe(up)
    expect(Math.abs(n.lie)).toBeLessThan(0.11)
  })
  it('a blast throws the near ones and not the far', () => {
    const c = crowd(); place(c, 100, 0)
    const a = c.add({ x: 1, y: 0 }), b = c.add({ x: 30, y: 0 })
    expect(c.blast(0, 0, 0, 8, 10, 40, c.me.e)).toBe(1)
    expect(floored(c.get(a)!.f)).toBe(true)
    run(c, 1)
    expect(c.get(a)!.x).toBeGreaterThan(2)
    expect(c.get(b)!.f.hp).toBe(c.get(b)!.f.max)
  })
  it('a round stops at the first person on its line', () => {
    const c = crowd()
    const near = c.add({ x: 10, y: 0 }), _far = c.add({ x: 20, y: 0 })
    expect(c.along(0, 0, 1.2, 1, 0, 0, 100)).toMatchObject({ e: near })
    expect(c.along(0, 0, 3, 1, 0, 0, 100)).toBeNull()
    expect(c.along(0, 3, 1.2, 1, 0, 0, 100)).toBeNull()
    expect(c.along(0, 0, 1.2, 1, 0, 0, 5)).toBeNull()
  })
})

describe('its cost', () => {
  it('is rationed however many there are, and nobody is forgotten', () => {
    const c = crowd(); place(c, 0, 0)
    for (let i = 0; i < 200; i++) c.add({ x: (i % 20) * 3 - 30, y: Math.floor(i / 20) * 3, does: 'wander' })
    let thoughts = 0, looks = 0
    run(c, 5, () => { thoughts = Math.max(thoughts, c.stats.thoughts); looks = Math.max(looks, c.stats.looks) })
    expect(thoughts).toBeLessThanOrEqual(c.limits.thoughts)
    expect(looks).toBeLessThanOrEqual(c.limits.looks)
    expect(Math.min(...c.list.map((n) => n.thinkAt))).toBeGreaterThan(c.t - 1.5)
  })
  it('is the same crowd from the same seed', () => {
    const go = () => { const c = crowd(field(), 42); for (let i = 0; i < 6; i++) c.add({ x: i * 4, y: 0, does: 'wander' }); run(c, 10); return c.list.map((n) => [n.x, n.y]) }
    expect(go()).toEqual(go())
  })
})
