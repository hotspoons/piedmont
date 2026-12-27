// Undo and redo over the Place screen's documents, what its lists show, and how the World tab writes
// two files that other screens write as well.
import { describe, expect, it } from 'vitest'
import { describeChange, History } from '../src/editor/store/history'
import type { WorldLook } from '../src/editor/author/worldmode'

// assetsvc.ts reads `location` at module scope; the stub goes in before the modules that use it do.
;(globalThis as { location?: unknown }).location ??= { search: '', origin: 'http://127.0.0.1' }
const { fromCompass, shownThings, toCompass } = await import('../src/editor/author/ui')
const { patchSurfaces, patchTuning } = await import('../src/editor/author/worldmode')
const { ROAD_DEFAULTS } = await import('../src/editor/view/roadwidth')

const doc = (...names: string[]) => ({ version: 1, items: names.map((name, i) => ({ id: `p-${i}-${name}`, name })) })

describe('history', () => {
  it('goes back and forward through several documents in the order they were changed', () => {
    const h = new History()
    h.begin('place', doc())
    h.begin('areas', { areas: [] })
    expect(h.commit('place', doc())).toBe(false)
    expect(h.commit('place', doc('barn'))).toBe(true)
    expect(h.commit('areas', { areas: [{ id: 'a1', name: 'wood' }] })).toBe(true)
    expect(h.next).toEqual({ undo: 'Added wood', redo: null })
    expect(h.undo()).toMatchObject({ key: 'areas', text: '{"areas":[]}' })
    expect(h.undo()).toMatchObject({ key: 'place', what: 'Added barn' })
    expect(h.undo()).toBeNull()
    expect(h.redo()).toMatchObject({ key: 'place', text: JSON.stringify(doc('barn')) })
    // a new change ends what could be done again
    h.commit('place', doc('barn', 'silo'))
    expect(h.redo()).toBeNull()
  })

  it('knows when undoing has come back to what is on disk', () => {
    const h = new History()
    h.begin('place', doc())
    h.commit('place', doc('barn'))
    expect(h.differs('place')).toBe(true)
    h.undo()
    expect(h.differs('place')).toBe(false)
    h.redo()
    h.markSaved('place', { ...doc('barn'), frame: { kind: 'enu' } })
    expect(h.differs('place')).toBe(false)
    h.undo()
    expect(h.differs('place')).toBe(true)
  })

  it('keeps the steps when the same text is read again, and drops them when somebody else wrote', () => {
    const h = new History()
    h.begin('place', doc())
    h.begin('areas', { areas: [] })
    h.commit('areas', { areas: [{ id: 'a1' }] })
    h.commit('place', doc('barn'))
    h.begin('place', doc('barn'))
    expect(h.next.undo).toBe('Added barn')
    h.begin('place', doc('theirs'))
    expect(h.next.undo).toBe('Added a1')
  })

  it('forgets the oldest steps, and never the newest', () => {
    const h = new History(3, 1e9)
    h.begin('p', doc())
    for (let i = 1; i <= 5; i++) h.commit('p', doc(...Array.from({ length: i }, (_, n) => `x${n}`)))
    let n = 0
    while (h.undo()) n++
    expect(n).toBe(3)
    const small = new History(200, 10)
    small.begin('p', doc())
    small.commit('p', doc('a'))
    expect(small.undo()).not.toBeNull()
  })

  it('says what a step did', () => {
    expect(describeChange(doc('barn', 'silo'), doc('barn'))).toBe('Removed silo')
    expect(describeChange(doc('barn'), doc())).toBe('Removed barn')
    expect(describeChange(doc(), doc('a', 'b'))).toBe('Added 2 things')
    expect(describeChange({ people: [{ id: '1', name: 'Al', x: 1 }] }, { people: [{ id: '1', name: 'Al', x: 2 }] })).toBe('Changed Al')
  })
})

describe('lists and headings', () => {
  it('always shows the selected thing, however long the list', () => {
    const items = Array.from({ length: 900 }, (_, i) => ({ id: `p${i}`, name: `Barn ${i}` }))
    const { shown, matched } = shownThings(items, '', 'p800')
    expect(matched).toBe(900)
    expect(shown).toHaveLength(201)
    expect(shown[0].id).toBe('p800')
    expect(shownThings(items, 'barn 80', null).shown.map((t) => t.id)).toEqual(['p80', ...Array.from({ length: 10 }, (_, i) => `p80${i}`)])
  })
  it('shows a compass for a heading written anticlockwise from east, and back', () => {
    expect(toCompass(90)).toBe(0) // north
    expect(toCompass(0)).toBe(90) // east
    expect(toCompass(-90)).toBe(180)
    for (const y of [0, 12.5, 90, 200, 359]) expect(fromCompass(toCompass(y))).toBeCloseTo(y)
  })
})

describe('the world’s look', () => {
  const look = (over: Partial<WorldLook> = {}): WorldLook => ({ road: {}, mown: '', rough: '', walls: [], roofs: [], seed: 1, shape: { ...ROAD_DEFAULTS }, ...over })
  it('writes only what was changed, over what somebody else has saved since', () => {
    const was = look({ road: { concrete: 'c1', asphalt_aged: 'a1' } })
    const now = look({ road: { asphalt_aged: 'a2' }, walls: ['brick'] })
    const fresh = { version: 1 as const, road: { concrete: 'c1', asphalt_aged: 'a1', chipseal: 'theirs' }, ground: { mown: 'theirs' }, buildings: { classes: { barn: {} } } }
    expect(patchSurfaces(fresh, was, now)).toEqual({ version: 1, road: { asphalt_aged: 'a2', chipseal: 'theirs' }, ground: { mown: 'theirs' }, buildings: { classes: { barn: {} }, walls: ['brick'] } })
    expect(patchSurfaces(fresh, was, was)).toEqual(fresh)
  })
  it('keeps the rest of the tuning, and takes a usual width out of the file', () => {
    const fresh = { version: 1 as const, values: { LANE_WIDTH: 4, FOV: 70 }, look: { style: 'noir' } }
    const wide = { ...ROAD_DEFAULTS, LANE_WIDTH: 4 }
    expect(patchTuning(fresh, wide, { ...ROAD_DEFAULTS, SHOULDER_OUT: 5 })).toEqual({ version: 1, values: { FOV: 70, SHOULDER_OUT: 5 }, look: { style: 'noir' } })
  })
})

describe('the handles', () => {
  it('reach past the thing when it can be seen, and are never tiny or huge', async () => {
    const { handleSize } = await import('../src/editor/author/handles')
    const reach = (half: number, dist: number) => { const view = 2 * dist * Math.tan((55 * Math.PI) / 360); return (handleSize(half, dist, 55) * 0.95 * view) / 8 / view }
    expect(reach(40, 3000)).toBeCloseTo(0.08) // a loop from far off
    expect(reach(20, 20)).toBeCloseTo(0.24) // a barn filling the view
    expect(reach(20, 150) * 2 * 150 * Math.tan((55 * Math.PI) / 360)).toBeCloseTo(25)
  })
})
