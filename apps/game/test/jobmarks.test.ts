import { describe, expect, it } from 'vitest'
import { jobMarks } from '../src/game/map/jobmarks'

const base = { items: [], selected: null, goal: null, icon: () => undefined }
const at = (id: string, x: number, kind = 'dropoff') => ({ id, x, y: 0, kind })

describe('what a program puts on the map', () => {
  it('shows a waypoint that no objective stands on', () => {
    expect(jobMarks({ ...base, marks: [at('goal', 10)], goal: { x: 10, y: 0 }, text: 'The runner' })).toEqual([{ id: 'goal', x: 10, y: 0, kind: 'objective', label: 'The runner', pin: true }])
  })
  it('shows one mark where the waypoint is an objective, in either order', () => {
    const items = [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }], goal = { x: 10, y: 0 }
    for (const marks of [[at('goal', 10), at('obj:a', 10), at('obj:b', 90)], [at('obj:a', 10), at('obj:b', 90), at('goal', 10)]]) {
      const got = jobMarks({ ...base, items, goal, marks })
      expect(got.map((m) => [m.id, m.kind, !!m.pin])).toEqual([['obj:a', 'objective', true], ['obj:b', 'other', false]])
    }
  })
  it('gives anything else its picture and does not hold it at the edge', () => {
    expect(jobMarks({ ...base, marks: [at('mark:x', 3, 'crate')], icon: () => 'p-box' })).toEqual([{ id: 'mark:x', x: 3, y: 0, kind: 'thing', icon: 'p-box' }])
  })
})
