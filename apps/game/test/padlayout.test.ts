// The door button, who has a button, the pad by scheme, and what a saved layout keeps.
import { afterEach, describe, expect, it } from 'vitest'
import { DoorButton, HOLD_S, doorOrBlow, inFight } from '../src/game/move/doorbutton'
import { GameInput, MENU_CONTROLS } from '../src/game/move/gameinput'
import { modeIds, modeRow, type ModeId } from '../src/game/modes/registry'
import { ANIMAL_ACTIONS, DEFAULT_KEYS, DEFAULT_PAD, FIGHT_ACTIONS, GameSettings, MODE_ACTIONS, movePad, POWER_ACTIONS, SCHEME_ACTIONS, WALK_ACTIONS, type Action } from '../src/game/session/gamesettings'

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
  it('gives the shoulders to the pedals in the air, X to the trigger, B to the rockets', () => {
    const inp = make()
    pad(); inp.poll(F)
    pad({ 4: 1 }); inp.poll(F)
    for (const s of ['rotor', 'wing', 'flap'] as const) { expect(inp.intent(s).turn, s).toBe(-1); expect(inp.intent(s).boost, s).toBe(false) }
    pad(); inp.poll(F)
    pad({ 2: 1 }); inp.poll(F)
    expect(inp.padHotkey('lights', inp.ownPad('rotor', false))).toBe(false)
    expect(inp.heldBeside('airFire', 'rotor')).toBe(true)
    expect(DEFAULT_PAD.airRocket).toEqual(['b1']); expect(inp.actionOf('KeyX', { scheme: 'wing' })).toBe('airRocket')
    expect(inp.padHotkey('lights', inp.ownPad('car', false))).toBe(true)
    // on foot X is a blow only while there is anybody to hit
    expect(inp.padHotkey('lights', inp.ownPad('foot', true))).toBe(false)
    expect(inp.padHotkey('lights', inp.ownPad('foot', false))).toBe(true)
  })
  it('has the throttle on the triggers alone and the shoulders on the turn alone, in everything that flies', () => {
    for (const a of ['throttle', 'brake'] as const) for (const b of ['yawLeft', 'yawRight', 'gun', 'fire'] as const)
      expect(DEFAULT_PAD[a].filter((k) => DEFAULT_PAD[b].includes(k)), `${a} ${b}`).toEqual([])
    const flying = modeIds().filter((id) => modeRow(id).motion?.model === 'air')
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
    expect(inp.intent('boat')).toMatchObject({ fwd: 0, boost: false })
  })
  it('does not change the weapon with a click of the stick', () => {
    const inp = make()
    pad(); inp.poll(F); pad({ 10: 1 }); inp.poll(F)
    expect(inp.tapped('nextWeapon')).toBe(false)
    pad(); inp.poll(F); pad({ 5: 1 }); inp.poll(F)
    expect(inp.tapped('nextWeapon', inp.ownPad('wing', false))).toBe(false)
    expect(inp.tapped('nextWeapon', inp.ownPad('foot', true))).toBe(true)
  })
  it('rolls and pulls from the keyboard: A, D or an arrow, and R or the down arrow, with nothing else held', () => {
    for (const [k, want] of [['KeyA', { side: -1 }], ['KeyD', { side: 1 }], ['ArrowLeft', { strafe: -1 }], ['ArrowRight', { strafe: 1 }], ['KeyR', { lift: 1 }], ['ArrowDown', { nose: 1 }]] as const) {
      const inp = make()
      inp.keyboard.press(k); inp.poll(F)
      expect(inp.intent('wing'), k).toMatchObject({ ...want, fwd: 0 })
    }
  })
  it('makes the stick a helicopter’s cyclic, both ways', () => {
    const inp = make()
    for (const x of [0, 1, -1, 0]) { pad({}, { 0: x, 1: x }); inp.poll(F) }
    pad({}, { 0: 1 }); inp.poll(F)
    expect(inp.intent('rotor')).toMatchObject({ strafe: 1, turn: 0, side: 0 })
    expect(inp.intent('wing')).toMatchObject({ side: 1, turn: 0 })
  })
})

/** pairs that share a button on purpose, and what tells them apart */
const SHARED: Record<string, string> = {
  'enter recover': 'let go soon, or held',
  'enter heavy': 'the fight decides (doorOrBlow)', 'heavy recover': 'the fight decides, and the hold',
  'gear guard': 'held beside a car, out of a fight', 'gear gun': 'only on foot; only in a vehicle', 'gear yawLeft': 'only on foot; only in the air',
  'fire nextWeapon': 'only in a vehicle; only on foot', 'gun guard': 'only in a vehicle; only on foot',
  'dodge poop': 'a person; an animal', 'leap nextWeapon': 'an animal in a fight has it first (main.ts beastPad)',
  'airLights run': 'in the air; standing (main.ts)',
  'confirm handbrake': 'only in a menu', 'confirm jump': 'only in a menu',
}
describe('what a button does', () => {
  const ways = [...new Set(modeIds().map((id) => modeRow(id).scheme)), 'car' as const].flatMap((s) => [[s, false], [s, true]] as const)
  it('is one thing in each mode, unless it is said why not', () => {
    const own = new Set<string>([...MODE_ACTIONS, ...WALK_ACTIONS])
    for (const [scheme, afoot] of ways) {
      const mine = [...SCHEME_ACTIONS[scheme], ...(afoot ? WALK_ACTIONS : []), ...(scheme === 'foot' ? ANIMAL_ACTIONS : [])]
      const taken = new Set(mine.flatMap((a) => DEFAULT_PAD[a] ?? []))
      // the scheme's own come before what is general on the same button (GameInput.padHotkey)
      const rest = (Object.keys(DEFAULT_PAD) as Action[]).filter((a) => !own.has(a) && !['throttle', 'brake', 'steerLeft', 'steerRight', 'handbrake'].includes(a))
      const live = [...new Set([...mine, ...rest.filter((a) => !['lights', 'fire', 'gun', 'camera'].includes(a) || !DEFAULT_PAD[a].some((b) => taken.has(b))), ...(scheme === 'car' ? ['handbrake' as const] : [])])]
      for (const [i, a] of live.entries()) for (const b of live.slice(i + 1)) {
        const both = DEFAULT_PAD[a].filter((k) => DEFAULT_PAD[b].includes(k)), why = [a, b].sort().join(' ')
        if (both.length) expect(SHARED[why] ?? (POWER_ACTIONS.includes(a) || POWER_ACTIONS.includes(b) ? (scheme === 'foot' && !why.includes('fire') ? undefined : 'on foot only') : undefined), `${scheme}: ${why} on ${both}`).toBeDefined()
      }
    }
  })
  it('is the map nowhere: that is the D-pad, for everybody', () => {
    expect(DEFAULT_PAD.map).toEqual([])
    expect(Object.keys(DEFAULT_PAD)).not.toContain('footMap')
    // the triggers belong to the pedals and to nothing that walks
    for (const a of [...WALK_ACTIONS, ...FIGHT_ACTIONS, 'jump', 'camera', 'enter', 'gear', 'recover'] as Action[]) for (const b of ['b6', 'b7']) expect(DEFAULT_PAD[a], a).not.toContain(b)
    for (const id of modeIds().filter((m) => modeRow(m).scheme === 'foot')) {
      const inp = make()
      pad(); inp.poll(F); pad({ 6: 1 }); inp.poll(F)
      for (const a of Object.keys(DEFAULT_PAD) as Action[]) if (a !== 'brake') expect(inp.padHotkey(a, inp.ownPad(modeRow(id).scheme, false, true)), `${id} ${a}`).toBe(false)
    }
  })
})

describe('running on the pad, on foot and as an animal', () => {
  const feet = modeIds().filter((id) => modeRow(id).scheme === 'foot')
  /** a pad with its stick already believed, and so many seconds of it held one way */
  const at = () => {
    const inp = make()
    for (const y of [0, 1, -1, 0]) { pad({}, { 1: y }); inp.poll(F) }
    const hold = (b: Record<number, number>, y: number, secs = F) => { for (let t = 0; t < secs; t += F) { pad(b, { 1: y }); inp.poll(F) } }
    return { inp, hold, boost: (id: ModeId = 'walk-third') => inp.intent(modeRow(id).scheme).boost }
  }
  it('is one click on and one click off, for a person and every animal', () => {
    for (const id of ['walk-third', 'horse', 'deer', 'fox'] as const) expect(feet).toContain(id)
    for (const id of feet) {
      const { hold, boost } = at()
      hold({}, -1, 0.5); expect(boost(id), id).toBe(false)
      // held down it is still one click, and it lasts after it is let go
      hold({ 10: 1 }, -1, 0.5); expect(boost(id), id).toBe(true)
      hold({}, -1, 3); expect(boost(id), id).toBe(true)
      hold({ 10: 1 }, -1); hold({}, -1); expect(boost(id), id).toBe(false)
    }
  })
  it('ends when the stick comes to rest, and not on the way through the middle', () => {
    const { hold, boost } = at()
    hold({}, -1); hold({ 10: 1 }, -1); hold({}, -1)
    hold({}, 0, 0.08); hold({}, 1, 0.2); expect(boost()).toBe(true)
    hold({}, 0, 0.4); hold({}, -1, 1); expect(boost()).toBe(false)
    // nor does a click with the stick at rest wait for later
    hold({}, 0, 0.5); hold({ 10: 1 }, 0); hold({}, 0, 0.5); hold({}, -1, 0.5); expect(boost()).toBe(false)
  })
  it('is neither the triggers nor the shoulders', () => {
    const { hold, boost } = at()
    for (const b of [4, 5, 6, 7]) { hold({ [b]: 1 }, -1, 0.3); expect(boost(), `b${b}`).toBe(false) }
    for (const a of ['run', 'sprint'] as const) for (const b of ['b4', 'b5', 'b6', 'b7']) expect(DEFAULT_PAD[a]).not.toContain(b)
  })
  it('does not come along into a vehicle and out again', () => {
    const { inp, hold, boost } = at()
    hold({}, -1); hold({ 10: 1 }, -1); hold({}, -1)
    inp.drive(); expect(boost()).toBe(false)
    hold({ 10: 1 }, -1); hold({}, -1); expect(inp.intent('ground').boost).toBe(false); expect(boost()).toBe(false)
  })
  it('is the hawk’s too while it stands: the stick walks it, and in the air the click is nothing', () => {
    const { inp, hold } = at()
    hold({}, -1); hold({ 10: 1 }, -1)
    expect(inp.intent('flap', true)).toMatchObject({ fwd: 1, boost: true })
    expect(inp.padHotkey('map', inp.ownPad('flap', false, true))).toBe(false)
    expect(inp.padHotkey('map', inp.ownPad('flap', false, false))).toBe(false)
    expect(inp.intent('flap', false)).toMatchObject({ fwd: 0, boost: false })
  })
  it('leaves the keyboard holding Shift', () => {
    const inp = make()
    inp.keyboard.press('KeyW'); inp.keyboard.press('ShiftLeft'); inp.poll(F)
    expect(inp.intent('foot')).toMatchObject({ fwd: 1, boost: true })
    inp.keyboard.release('ShiftLeft'); inp.poll(F)
    expect(inp.intent('foot').boost).toBe(false)
  })
})

describe('a saved layout', () => {
  const v3 = () => ({ ...structuredClone(DEFAULT_PAD), enter: ['b12'], nextSpell: ['b13'], objPrev: ['b14'], objNext: ['b15'], sprint: ['b5'], nextWeapon: ['b10'] })
  it('moves from the old defaults', () => {
    const p = v3(); movePad(p)
    expect(p).toEqual(DEFAULT_PAD)
  })
  it('takes the map off the left stick, and leaves it where a player put it', () => {
    const p = { ...structuredClone(DEFAULT_PAD), map: ['b10'], sprint: ['b5'] }; movePad(p, 5)
    expect(p.map).toEqual([]); expect(p.sprint).toEqual(['b5'])
    const q = { ...structuredClone(DEFAULT_PAD), map: ['b11'] }; movePad(q, 5)
    expect(q.map).toEqual(['b11'])
  })
  it('takes the lights off B in the air, where the rockets are now', () => {
    const p = { ...structuredClone(DEFAULT_PAD), airLights: ['b1'] }; movePad(p, 6)
    expect(p.airLights).toEqual(['b10'])
    const q = { ...structuredClone(DEFAULT_PAD), airLights: ['b11'] }; movePad(q, 6)
    expect(q.airLights).toEqual(['b11'])
  })
  it('loses the map on the left trigger, and keeps a key somebody gave it', () => {
    const p = { ...structuredClone(DEFAULT_PAD), footMap: ['b6'] }; movePad(p, 7)
    expect(p).toEqual(DEFAULT_PAD)
    const had = globalThis.localStorage, store = new Map([['t', JSON.stringify({ keysV: 9, padV: 7, keys: { ...DEFAULT_KEYS, footMap: ['KeyH'] }, pad: { ...DEFAULT_PAD, footMap: ['b6'] } })]])
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) } })
    try {
      const s = new GameSettings('t').data
      expect(s.keys.map).toEqual(['KeyN', 'KeyH']); expect(s.keys).not.toHaveProperty('footMap'); expect(s.pad).not.toHaveProperty('footMap')
    } finally { Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: had }) }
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
