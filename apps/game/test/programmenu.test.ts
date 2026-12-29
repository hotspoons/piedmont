// A game's own menu and D-pad (game/session/programmenu.ts, api.ui.menu and api.ui.on).
import { describe, expect, it, vi } from 'vitest'
import { ProgramMenus } from '../src/game/session/programmenu'

const make = () => { const m = new ProgramMenus((fn) => fn()); return m }
const items = [{ id: 'a', label: 'A' }, { id: 'b', label: 'B', off: true }, { id: 'c', label: 'C', detail: '3' }]

describe('a game\'s menu', () => {
  it('moves past what cannot be chosen, picks and closes', () => {
    const m = make(), pick = vi.fn(), closed = vi.fn(), seen = vi.fn()
    m.changed = seen
    const h = m.show({ title: 'Shop', items, pick, closed })
    expect(m.view).toMatchObject({ title: 'Shop', at: 0, depth: 0 })
    m.press('down')
    expect(m.view!.at).toBe(2)
    m.press('down')
    expect(m.view!.at).toBe(0)
    m.press('up')
    m.press('confirm')
    expect(pick).toHaveBeenCalledWith('c')
    expect(closed).toHaveBeenCalledOnce()
    expect(h.open).toBe(false)
    expect(m.open).toBe(false)
    expect(seen).toHaveBeenLastCalledWith(null)
  })
  it('leaves by B without choosing, and stays for a shop', () => {
    const m = make(), pick = vi.fn()
    m.show({ title: '', items, pick })
    expect(m.press('back')).toBe(true)
    expect(pick).not.toHaveBeenCalled()
    const h = m.show({ title: '', items, pick, stay: true })
    m.press('confirm'); m.press('confirm')
    expect(pick).toHaveBeenCalledTimes(2)
    h.items([{ id: 'c', label: 'C' }])
    expect(m.view!.at).toBe(0)
    h.close()
    expect(m.open).toBe(false)
  })
  it('one opened from another goes back to it', () => {
    const m = make()
    m.show({ title: 'One', items, pick: () => { m.show({ title: 'Two', items, pick: () => {} }) } })
    m.press('confirm')
    expect(m.view).toMatchObject({ title: 'Two', depth: 1 })
    m.press('back')
    expect(m.view).toMatchObject({ title: 'One', depth: 0 })
  })
  it('has the D-pad to itself while it is open; otherwise the program\'s own, then what is spare', () => {
    const m = make(), up = vi.fn(), spare = vi.fn(() => true)
    m.spare = spare
    const off = m.on('up', up, 'KeyO')
    expect(m.press('up')).toBe(true)
    expect(m.key('KeyO')).toBe(true)
    expect(up).toHaveBeenCalledTimes(2)
    expect(spare).not.toHaveBeenCalled()
    m.press('left')
    expect(spare).toHaveBeenCalledWith('left')
    m.show({ title: '', items, pick: () => {} })
    m.press('up')
    expect(m.key('KeyO')).toBe(false)
    expect(up).toHaveBeenCalledTimes(2)
    m.press('back')
    off()
    expect(m.key('KeyO')).toBe(false)
    expect(m.press('confirm')).toBe(false)
  })
})
