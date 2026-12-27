// Everything in the game that has a picture has a fitting one, whoever added it.
import { describe, expect, it } from 'vitest'
import { WEAPON_PRESETS } from '../src/game/combat/weaponpresets'
import { modeIds, modeRow } from '../src/game/modes/registry'
import { SPELLS } from '../src/game/powers/spells'
import { GAME_ICONS } from '../src/ui/gameicons'
import { markIcon, modeIcon, spellIcon, weaponIcon } from '../src/ui/gamepics'
import { farText } from '../src/ui/gamehud'
import { ACTION_LABELS, ACTIONS, DEFAULT_KEYS, DEFAULT_PAD } from '../src/game/session/gamesettings'

describe('the pictures of the game', () => {
  it('every way of getting about, spell and weapon has one', () => {
    for (const id of modeIds()) expect(GAME_ICONS).toHaveProperty(modeIcon(id, modeRow(id)))
    for (const s of SPELLS) expect(spellIcon(s.id, s.does)).toBe(`s-${s.id}`)
    for (const w of WEAPON_PRESETS) expect(GAME_ICONS).toHaveProperty(weaponIcon(w.id, w.doc.kind))
    expect(modeIcon('drive', modeRow('drive'))).toBe('m-car')
    expect(modeIcon('bird', modeRow('bird'))).toBe('m-bird')
    expect(modeIcon('jetski', modeRow('jetski'))).toBe('m-motorboat')
  })
  it('one nobody has heard of goes by its kind', () => {
    expect(modeIcon('speedboat')).toBe('m-motorboat')
    expect(modeIcon('hoverchair', { scheme: 'ground' })).toBe('m-scooter')
    expect(spellIcon('frostbite', 'bolt')).toBe('s-spark')
    expect(weaponIcon('tommy-gun', 'ballistic')).toBe('w-pistol')
    expect(weaponIcon(null)).toBe('w-fist')
    expect(markIcon('lantern')).toBe('p-lantern')
    expect(markIcon('zebra')).toBeUndefined()
  })
  it('distances read in the units a person has chosen', () => {
    expect([farText(101, 'mph'), farText(1931, 'mph'), farText(114, 'kmh'), farText(1860, 'kmh')]).toEqual(['330 ft', '1.2 mi', '110 m', '1.9 km'])
  })
})

describe('the controls', () => {
  it('every action has a name, keys and a place on the pad', () => {
    // the pad's own ways to what a keyboard already has a key for: Shift, N and L
    const padOnly = ['run', 'footMap', 'airLights']
    for (const a of ACTIONS) { expect(ACTION_LABELS[a]).toBeTruthy(); expect(DEFAULT_KEYS[a]?.length ?? -1, a).toBeGreaterThan(padOnly.includes(a) ? -1 : 0); expect(DEFAULT_PAD[a]).toBeDefined() }
  })
})
