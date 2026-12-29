// People and fighting as a program sees them, the player's own fists, and the figure's batches.
import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { ActorWorld } from '../src/game/actors/actorworld'
import { STILL } from '../src/game/modes/motion'
import { Crowd, type Ground } from '../src/game/npc/crowd'
import { CrowdMesh } from '../src/game/npc/crowdmesh'
import { RULES, fighter, order, struck, tick, type Fighter } from '../src/game/npc/fight'
import { Fists, IDLE, aimed } from '../src/game/npc/hands'
import { heldOf } from '../src/game/npc/held'
import { WEAPON_PRESETS } from '../src/game/combat/weaponpresets'
import { fightPose } from '../src/game/npc/poses'
import { GameRun, defineGame, type GameApi, type ProgramHost } from '../src/game/session/program'
import scuffle from '../programs/scuffle'

const FLAT: Ground = { floor: () => 0, wall: () => null, open: () => true, room: (x, y, z) => ({ x, y, z }) }

async function run(setup: (api: GameApi) => void, seconds = 0, host: Partial<ProgramHost> = {}) {
  const said: string[] = []
  const at = { x: 0, y: 0, z: 0 }
  const r = new GameRun({ actors: new ActorWorld(), hide: () => {}, transport: () => {}, preset: () => {}, say: (t) => said.push(t), playerAt: () => at, playerSpeed: () => 0, ...host }, defineGame({ setup }))
  await r.start()
  const go = (s: number) => { for (let t = 0; t < s; t += 0.05) r.tick(0.05) }
  go(seconds)
  return { r, said, at, go, api: r.api }
}

describe('api.npcs', () => {
  it('adds, finds, lists and takes away, by entity or by id', async () => {
    const { r, api } = await run((a) => {
      a.npcs.add({ id: 'wick', x: 3, y: 0, name: 'Wick' })
      a.npcs.add({ x: 10, y: 0, team: 'grey' })
    })
    expect(r.error).toBeNull()
    const e = api.npcs.find('wick')!
    expect(api.npcs.get('wick')).toMatchObject({ entity: e, name: 'Wick', team: 'neutral', out: false })
    expect(api.npcs.list().map((n) => n.distance)).toEqual([3, 10])
    expect(api.npcs.list({ team: 'grey' })).toHaveLength(1)
    expect(api.npcs.list({ within: 5 })).toHaveLength(1)
    expect(api.npcs.remove(e)).toBe(true)
    expect(api.npcs.get('wick')).toBeNull()
    api.npcs.clear()
    expect(api.npcs.list()).toEqual([])
  })

  it('refuses what is not a person and throws at nothing', async () => {
    const { r } = await run((a) => {
      expect(a.npcs.add({ x: NaN, y: 0 })).toBeNull()
      expect(a.npcs.add(null as never)).toBeNull()
      expect(a.npcs.tell('nobody', { does: 'follow' })).toBe(false)
      expect(a.npcs.tell(99999, { does: 'follow' })).toBe(false)
      expect(a.npcs.say('nobody', 'x')).toBe(false)
      expect(a.health.get('nobody')).toBe(0)
      expect(a.health.hurt(NaN)).toBe(0)
      expect(a.arm(99999, 'crowbar')).toBe(false)
      const e = a.npcs.add({ x: 1, y: 1 })!
      expect(a.npcs.tell(e, { does: 'dance' as never })).toBe(false)
    }, 1)
    expect(r.error).toBeNull()
  })

  it('fights in a dry run, and says who went down', async () => {
    const outs: string[] = []
    const { go } = await run((a) => {
      a.npcs.add({ id: 'red', x: 20, y: 0, team: 'red', does: 'fight', kind: 'brute', skill: 1 })
      a.npcs.add({ id: 'blue', x: 22, y: 0, team: 'blue', does: 'fight', health: 20 })
      a.npcs.on('out', (e) => outs.push(e.id))
    })
    go(30)
    expect(outs).toContain('blue')
  })

  it('an error in a listener stops the program and not the frame', async () => {
    const { r } = await run((a) => {
      a.npcs.on('hurt', () => { throw new Error('mine') })
      a.health.hurt(5)
    }, 1)
    expect(r.error).toBe('mine')
  })
})

describe('api.health and api.fight', () => {
  it('is the player unless somebody is named', async () => {
    const { api, go } = await run((a) => {
      expect(a.health.max()).toBe(140)
      a.health.set(50)
      a.health.heal(20)
      a.npcs.add({ id: 'x', x: 5, y: 0, health: 30 })
      a.health.hurt(10, 'x')
    })
    expect(api.health.get()).toBe(70)
    expect(api.health.get('x')).toBe(20)
    api.health.set(200, 200)
    expect([api.health.get(), api.health.max()]).toEqual([200, 200])
    api.fight.rise(null)
    api.health.set(0)
    expect(api.health.out()).toBe(true)
    go(8)
    expect(api.health.out()).toBe(true)
    api.health.revive()
    go(1)
    expect(api.health.out()).toBe(false)
  })

  it('gets the player up by itself unless told not to', async () => {
    const { api, go } = await run((a) => { a.health.set(0) })
    go(3)
    expect(api.health.out()).toBe(true)
    go(3)
    expect(api.health.out()).toBe(false)
  })

  it('arms a hand, and changes one rule at a time', async () => {
    const { api } = await run((a) => {
      expect(a.arm(a.me, 'crowbar')).toBe(true)
      expect(a.arm(a.me, 'no such thing')).toBe(false)
    })
    expect(api.armed(api.me)).toBe('crowbar')
    expect(api.fight.rules({ chain: 5 })).toMatchObject({ chain: 5, block: RULES.block })
    expect(api.fight.rules(null).chain).toBe(RULES.chain)
  })

  it('hands the people back as it found them', async () => {
    const reset = vi.fn(), c = new Crowd(new ActorWorld(), FLAT)
    const people = { crowd: () => c, peek: () => c, placed: () => [], place: () => [], listen: () => () => {}, allow: () => {}, rise: () => {}, reset }
    const a = await run((x) => { x.npcs.add({ x: 1, y: 1 }) }, 0, { people })
    a.r.stop()
    expect(reset).toHaveBeenCalledTimes(1)
    const b = await run(() => {}, 0, { people })
    b.r.stop()
    expect(reset).toHaveBeenCalledTimes(1)
  })
})

describe('the example, scuffle', () => {
  const play = async (each: (api: GameApi) => void) => {
    const at = { x: 0, y: 0, z: 0 }
    const r = new GameRun({ actors: new ActorWorld(), hide: () => {}, transport: () => {}, preset: () => {}, say: () => {}, playerAt: () => at, playerSpeed: () => 0 }, scuffle)
    await r.start()
    // over to Wick, who stands five metres off
    at.y = 3
    for (let t = 0; t < 240 && !r.outcome && !r.error; t += 0.05) { r.tick(0.05); each(r.api) }
    return r
  }
  it('is lost by standing there', async () => {
    const r = await play(() => {})
    expect(r.error).toBeNull()
    expect(r.outcome).toBe('lose')
  })
  it('is won by whoever can fight', async () => {
    const r = await play((api) => {
      api.health.set(140)
      for (const n of api.npcs.list({ team: 'grey', standing: true, within: 2.5 })) api.health.hurt(3, n.entity)
    })
    expect(r.error).toBeNull()
    expect(r.outcome).toBe('win')
    expect(r.score).toBeGreaterThanOrEqual(1000)
  })
})

describe('the player\'s fists', () => {
  const ring = () => {
    const c = new Crowd(new ActorWorld(), FLAT)
    c.me.afoot = true
    return c
  }
  it('aims at the foe in front before the bystander nearer by', () => {
    const c = ring()
    c.add({ id: 'by', x: 0.3, y: 1, does: 'stand' })
    const foe = c.add({ id: 'foe', x: 0, y: 2, team: 'grey' })
    expect(aimed(c, 0)?.e).toBe(foe)
    c.setTeam(foe, 'player')
    expect(aimed(c, 0)?.id).toBe('by')
  })
  it('turns to them, steps in, and stops the feet until it is thrown', () => {
    const c = ring(), f = new Fists()
    c.add({ x: 2, y: 0, team: 'grey', does: 'stand' })
    const want = { ...STILL, fwd: 1, boost: true }
    const by = f.step(c, want, { ...IDLE, strike: true }, Math.PI / 2, 0)
    expect(c.me.f.act).toBe('light')
    expect(by.face).toBeCloseTo(Math.PI / 2)
    expect(by.vel!.x).toBeGreaterThan(1)
    expect(want).toMatchObject({ fwd: 0, boost: false })
  })
  it('parries with a press and not with a guard that was up', () => {
    const c = ring(), f = new Fists(), hold = { ...IDLE, guard: true }
    f.step(c, { ...STILL }, hold, 0, 0)
    expect(c.me.f).toMatchObject({ act: 'block', t: 0 })
    struck(c.me.f, 1, { topple: 1, vx: 0, vy: 0 })
    for (let i = 0; i < 60; i++) { tick(c.me.f, 0.02); f.step(c, { ...STILL }, hold, 0, 0) }
    c.me.f.act = 'ready'
    f.step(c, { ...STILL }, hold, 0, 0)
    expect(c.me.f.t).toBeGreaterThan(RULES.block.parry)
    f.step(c, { ...STILL }, IDLE, 0, 0)
    expect(c.me.f.act).toBe('ready')
  })
  it('dodges the way the stick points, and backwards with none', () => {
    const c = ring(), f = new Fists()
    f.step(c, { ...STILL }, { ...IDLE, dodge: true }, 0, 0)
    expect(c.me.f.vy).toBeLessThan(-5)
    const d = ring()
    f.step(d, { ...STILL, side: 1 }, { ...IDLE, dodge: true }, 0, 0)
    expect(d.me.f.vx).toBeGreaterThan(5)
  })
})

describe('how it looks', () => {
  it('has a pose with real numbers for every act at every moment', () => {
    const acts: [string, (f: Fighter) => void][] = [
      ['light', (f) => order(f, 'light')], ['heavy', (f) => order(f, 'heavy')], ['block', (f) => order(f, 'block')], ['dodge', (f) => order(f, 'dodge')],
      ['stagger', (f) => struck(f, 1, { topple: 1, vx: 0, vy: 0 })], ['down', (f) => struck(f, 1, { topple: 999, vx: 0, vy: 0 })], ['out', (f) => struck(f, 999, { topple: 1, vx: 0, vy: 0 })],
    ]
    for (const [name, start] of acts) {
      const f = fighter()
      start(f)
      expect(f.act).toBe(name)
      for (let i = 0; i < 200; i++) {
        const s = fightPose(f, RULES, true, i / 40, (i % 3) / 2)
        for (const v of Object.values(s!.pose).flat()) expect(Number.isFinite(v)).toBe(true)
        expect(Math.abs(s!.over)).toBeLessThanOrEqual(Math.PI / 2 + 1e-6)
        tick(f, 0.02)
      }
    }
    expect(fightPose(fighter(), RULES, false)).toBeNull()
  })

  it('says what a weapon looks like from its numbers, and points it when it is used', () => {
    const f = fighter()
    expect(WEAPON_PRESETS.map((w) => [w.id, heldOf(w.doc)]).filter(([id]) => ['pistol', 'rifle', 'shotgun', 'rocket', 'grenade', 'crowbar'].includes(id!))).toEqual([['pistol', 'short'], ['rifle', 'long'], ['shotgun', 'long'], ['rocket', 'tube'], ['grenade', 'lump'], ['crowbar', 'club']])
    expect(heldOf(null)).toBeNull()
    f.holds = 'short'
    expect(fightPose(f, RULES, false)).toBeNull()
    f.aim = 0.5
    expect(fightPose(f, RULES, false)!.pose.armR![0]).toBeGreaterThan(1.3)
    for (let i = 0; i < 40; i++) tick(f, 0.02)
    expect(fightPose(f, RULES, false)).toBeNull()
  })

  it('draws a hundred people with the draws of one, each colour where it belongs', () => {
    const c = new Crowd(new ActorWorld(), FLAT), m = new CrowdMesh(120)
    const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1000)
    camera.position.set(0, 8, 40)
    camera.lookAt(0, 0, 0)
    camera.updateMatrixWorld(true)
    for (let i = 0; i < 100; i++) c.add({ x: (i % 10) - 5, y: Math.floor(i / 10) - 5, look: { top: '#ff0000', legs: '#0000ff', skin: '#ffffff', hair: '#000000' }, bar: 'never' })
    c.step(0.02)
    m.sync(c, camera, 0.02, 400, null)
    expect(m.drawn).toBe(100)
    expect(m.draws).toBeLessThan(20)
    const slots = new Set(m.group.children.map((o) => o.name))
    for (const s of ['people:top', 'people:legs', 'people:skin', 'people:hair', 'people:fixed']) expect(slots.has(s), s).toBe(true)
    const col = new THREE.Color()
    for (const o of m.group.children as THREE.InstancedMesh[]) if (o.name === 'people:top') { o.getColorAt(3, col); expect(col.getHex()).toBe(0xff0000) }
  })
})
