// The door button, who has a button, the pad by scheme, and what a saved layout keeps.
import { afterEach, describe, expect, it } from 'vitest'
import { DoorButton, HOLD_S, doorOrBlow, inFight } from '../src/game/move/doorbutton'
import { GameInput, MENU_CONTROLS } from '../src/game/move/gameinput'
import { MODES, modeRow, type ModeId } from '../src/game/modes/registry'
import { DEFAULT_KEYS, DEFAULT_PAD, movePad } from '../src/game/session/gamesettings'

const nav = globalThis.navigator as { getGamepads?: () => unknown[] }
function pad(buttons: Record<number, number> = {}, axes: Record<number, number> = {}) {
  const p = {
    id: 'Xbox Wireless Controller (045e)', index: 0, connected: true, mapping: 'standard', timestamp: 0,
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: (buttons[i] ?? 0) > 0.5, value: buttons[i] ?? 0, touched: false })),
    axes: Array.from({ length: 4 }, (_, i) => axes[i] ?? 0),
  }
  Object.defineProperty(nav, 'getGamepads', { value: () => [p], configurable: true, writable: true })
}
afterEach(() => { delete nav.getGamepads })
const make = () => new GameInput(structuredClone(DEFAULT_KEYS), structuredClone(DEFAULT_PAD))
const F = 1 / 60

describe('the door button', () => {
  it('is the door when it is let go soon, and the reset when it is held; never both', () => {
    const d = new DoorButton()
    d.press('b3')
    expect(d.step(0.1, true)).toBeNull()
    expect(d.progress).toBe(0)
    expect(d.step(0.1, false)).toBe('press')
    d.press('b3')
    const said: unknown[] = []
    for (let t = 0; t < 1.5; t += F) { const a = d.step(F, true); if (a) said.push(a); if (t > 0.3 && t < HOLD_S - 0.05) expect(d.progress).toBeGreaterThan(0) }
    expect(d.step(F, false)).toBeNull()
    expect(said).toEqual(['hold'])
  })
  it('does nothing when a menu took it', () => {
    const d = new DoorButton()
    d.press('b3'); d.drop()
    expect(d.step(F, false)).toBeNull()
  })
  it('on foot is the blow in a fight, and the door beside something out of one', () => {
    expect(doorOrBlow({ fight: true, door: true, hands: true })).toBe('blow')
    expect(doorOrBlow({ fight: false, door: true, hands: true })).toBe('door')
    expect(doorOrBlow({ fight: false, door: false, hands: true })).toBe('blow')
    expect(doorOrBlow({ fight: false, door: false, hands: false })).toBe('door')
  })
  it('knows a fight from a crowd', () => {
    // people going by are no fight, however near
    expect(inFight([{ gap: 1, foe: false, out: false }], 99)).toBe(false)
    expect(inFight([{ gap: 2, foe: true, out: false }], 99)).toBe(true)
    // outrun, there is time to get in
    expect(inFight([{ gap: 9, foe: true, out: false }], 1)).toBe(false)
    expect(inFight([{ gap: 2, foe: true, out: true }], 1)).toBe(false)
    expect(inFight([{ gap: 2, foe: false, out: false }], 1)).toBe(true)
  })
})

describe('a claimed button', () => {
  it('does nothing else while a game’s menu is open, nor after it until it is let go', () => {
    const inp = make()
    pad(); inp.poll(F)
    inp.claim('menu', MENU_CONTROLS)
    pad({ 0: 1 }); inp.poll(F)
    expect([...inp.game()]).toEqual(['confirm'])
    expect(inp.drive().handbrake).toBe(false)
    // it chose something and the menu went: the thumb is still down
    inp.claim('menu', null)
    inp.poll(F)
    expect(inp.drive().handbrake).toBe(false)
    pad(); inp.poll(F)
    pad({ 0: 1 }); inp.poll(F)
    expect(inp.drive().handbrake).toBe(true)
  })
  it('leaves the pedals and the wheel alone', () => {
    const inp = make()
    inp.claim('menu', MENU_CONTROLS)
    pad({ 7: 1 }); inp.poll(F)
    expect(inp.drive().throttle).toBe(1)
    inp.keyboard.press('KeyW'); inp.keyboard.press('ArrowDown'); inp.poll(F)
    expect(inp.drive()).toMatchObject({ throttle: 1, brake: 0 })
    expect(inp.game().has('down')).toBe(true)
    expect(inp.actionOf('ArrowDown', { driving: true })).toBeNull()
  })
  it('repeats up and down while held, but not the press that opened the menu', () => {
    const inp = make()
    pad(); inp.poll(F)
    pad({ 13: 1 }); inp.poll(F)
    expect(inp.game().has('down')).toBe(true)
    inp.claim('menu', MENU_CONTROLS)
    let n = 0
    for (let i = 0; i < 60; i++) { inp.poll(F); if (inp.game().size) n++ }
    expect(n).toBe(0)
    pad(); inp.poll(F); pad({ 13: 1 })
    for (let i = 0; i < 60; i++) { inp.poll(F); if (inp.game().size) n++ }
    expect(n).toBeGreaterThan(3)
    expect(n).toBeLessThan(9)
  })
})

describe('the pad by scheme', () => {
  it('has nothing on the D-pad', () => {
    for (const [a, b] of Object.entries(DEFAULT_PAD)) for (const k of b) expect(['b12', 'b13', 'b14', 'b15'], a).not.toContain(k)
  })
  it('gives the shoulders to the pedals in the air, X to the trigger and B to the lights', () => {
    const inp = make()
    pad(); inp.poll(F)
    pad({ 4: 1 }); inp.poll(F)
    for (const s of ['rotor', 'wing', 'flap'] as const) { expect(inp.intent(s).turn, s).toBe(-1); expect(inp.intent(s).boost, s).toBe(false) }
    pad(); inp.poll(F)
    pad({ 2: 1 }); inp.poll(F)
    expect(inp.padHotkey('lights', inp.ownPad('rotor', false))).toBe(false)
    expect(inp.heldBeside('airFire', 'rotor')).toBe(true)
    expect(inp.padHotkey('lights', inp.ownPad('car', false))).toBe(true)
    // on foot X is a blow only while there is anybody to hit
    expect(inp.padHotkey('lights', inp.ownPad('foot', true))).toBe(false)
    expect(inp.padHotkey('lights', inp.ownPad('foot', false))).toBe(true)
  })
  it('has the throttle on the triggers alone and the shoulders on the turn alone, in everything that flies', () => {
    for (const a of ['throttle', 'brake'] as const) for (const b of ['yawLeft', 'yawRight', 'gun', 'fire'] as const)
      expect(DEFAULT_PAD[a].filter((k) => DEFAULT_PAD[b].includes(k)), `${a} ${b}`).toEqual([])
    const flying = (Object.keys(MODES) as ModeId[]).filter((id) => modeRow(id).motion?.model === 'air')
    for (const id of ['plane', 'jet', 'helicopter', 'ornithopter', 'ufo', 'omnicopter'] as const) expect(flying).toContain(id)
    for (const id of flying) {
      const scheme = modeRow(id).scheme, inp = make()
      const read = (b: Record<number, number>) => { pad(); inp.poll(F); pad(b); inp.poll(F); return inp.intent(scheme) }
      const still = read({})
      // either shoulder, or both: a turn and nothing else
      expect(read({ 4: 1 }), id).toEqual({ ...still, turn: -1 })
      expect(read({ 5: 1 }), id).toEqual({ ...still, turn: 1 })
      expect(read({ 4: 1, 5: 1 }), id).toEqual(still)
      const more = read({ 7: 0.8 }), less = read({ 6: 0.8 }), what = scheme === 'rotor' ? 'lift' : 'fwd'
      expect(more[what], id).toBeGreaterThan(0.5); expect(less[what], id).toBeLessThan(-0.5)
      expect(more.turn, id).toBe(0); expect(less.turn, id).toBe(0)
    }
  })
  it('has no second throttle on the shoulder of a motorcycle either, gun or no gun', () => {
    const inp = make()
    pad({ 5: 1 }); inp.poll(F)
    expect(inp.intent('ground')).toMatchObject({ fwd: 0, boost: false })
    expect(inp.intent('foot').boost).toBe(true)
  })
  it('does not change the weapon with the click that rolls', () => {
    const inp = make()
    pad(); inp.poll(F); pad({ 10: 1 }); inp.poll(F)
    expect(inp.tapped('nextWeapon', inp.ownPad('wing', false))).toBe(false)
    expect(inp.tapped('nextWeapon', inp.ownPad('foot', false))).toBe(true)
  })
  it('rolls and loops from the keyboard: A, D or an arrow with X, R or the down arrow with X', () => {
    for (const [k, want] of [['KeyA', { side: -1 }], ['KeyD', { side: 1 }], ['ArrowLeft', { strafe: -1 }], ['ArrowRight', { strafe: 1 }], ['KeyR', { lift: 1 }], ['ArrowDown', { nose: 1 }]] as const) {
      const inp = make()
      inp.keyboard.press(k); inp.poll(F)
      expect(inp.intent('wing'), k).toMatchObject({ ...want, stunt: false })
      inp.keyboard.press('KeyX'); inp.poll(F)
      expect(inp.intent('wing'), k).toMatchObject({ ...want, stunt: true, fwd: 0 })
    }
  })
  it('makes the stick a helicopter’s cyclic, both ways', () => {
    const inp = make()
    for (const x of [0, 1, -1, 0]) { pad({}, { 0: x, 1: x }); inp.poll(F) }
    pad({}, { 0: 1 }); inp.poll(F)
    expect(inp.intent('rotor')).toMatchObject({ strafe: 1, turn: 0, side: 0 })
    expect(inp.intent('wing')).toMatchObject({ side: 1, turn: 0 })
  })
  it('asks for a stunt with the stick pressed in, in a wing and nowhere else', () => {
    const inp = make()
    pad({ 10: 1 }); inp.poll(F)
    expect(inp.intent('wing').stunt).toBe(true)
    expect(inp.intent('rotor').stunt).toBe(false)
  })
})

describe('a saved layout', () => {
  const v3 = () => ({ ...structuredClone(DEFAULT_PAD), enter: ['b12'], nextSpell: ['b13'], objPrev: ['b14'], objNext: ['b15'] })
  it('moves from the old defaults', () => {
    const p = v3(); movePad(p)
    expect(p).toEqual(DEFAULT_PAD)
  })
  it('keeps what the player chose', () => {
    const p = { ...v3(), objNext: ['b11'], fire: ['b1'] }; movePad(p)
    expect(p.objNext).toEqual(['b11']); expect(p.fire).toEqual(['b1']); expect(p.enter).toEqual(['b3'])
  })
  it('leaves the door where it was for somebody who has Y for something else', () => {
    const p = { ...v3(), recover: ['b11'], lights: ['b3'] }; movePad(p)
    expect(p.enter).toEqual(['b12'])
  })
})
