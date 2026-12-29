// The games that come with the engine: found by what they say of themselves, and named by a level or an address.
import { describe, expect, it } from 'vitest'
import { GAMES, builtinGame, builtinPath, gamesOf, isBuiltin } from '../src/game/session/builtin'
import { defineGame } from '../src/game/session/program'

describe('games that come with the engine', () => {
  it('has Lamplighters, with a name and a line about it, and not the skeleton', () => {
    expect(GAMES.map((g) => g.id)).toContain('lamplighters')
    expect(GAMES.map((g) => g.id)).not.toContain('skeleton')
    for (const g of GAMES) { expect(g.title).not.toBe(g.id); expect(g.about.length).toBeGreaterThan(20); expect(g.def.setup).toBeTypeOf('function') }
  })
  it('offers only what can be played anywhere', () => {
    expect(gamesOf({ 'x/a.ts': defineGame({ title: 'A' }), 'x/b.ts': defineGame({ title: 'B', anywhere: true }) }).map((g) => g.id)).toEqual(['b'])
  })
  it('is found by its id and by the path a level gives, which the service accepts as a program', () => {
    expect(builtinGame('lamplighters')?.title).toBe('Lamplighters')
    const path = builtinPath('lamplighters')
    expect(isBuiltin(path)).toBe(true)
    expect(isBuiltin('levels/builtin.ts')).toBe(false)
    expect(builtinGame(path)?.id).toBe('lamplighters')
    expect(path).toMatch(/^[a-z0-9][a-z0-9-]*(\/[a-z0-9][a-z0-9-]*)*\.ts$/)
    expect(builtinGame('nothing')).toBeNull()
  })
})
