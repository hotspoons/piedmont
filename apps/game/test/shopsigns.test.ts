// world/shopsigns.ts: the names go on the street side, over the window, and not on top of each other.
import { describe, expect, it } from 'vitest'
import { STYLE } from '../src/world/buildingstyle'
import * as THREE from 'three'
import { briefCredits, creditsFor } from '../src/world/attribution'
import { logoAbout, logoRows } from '../src/editor/worldedit/logospanel'
import type { Manifest } from '../src/world/site'
import { LogoQuads, logoCredits, logoFinder, logoSize, type LogoDoc } from '../src/world/logosigns'
import { planSigns, signText, type SignBuilding } from '../src/world/shopsigns'

const block: SignBuilding = { ring: [[0, 0], [30, 0], [30, 20], [0, 20]], ground: 5, height: 20, style: STYLE.masonry, tags: { building: 'yes' } }
// one street, along the south side
const street = (x: number): [number, number] => [x, -12]

describe('planSigns', () => {
  it('puts a shop\u2019s board on the wall that faces the street, facing out', () => {
    const [s] = planSigns([block], [{ x: 10, y: 8, kind: 'shop=books', name: 'Second Story' }], street)
    expect(s.text).toBe('Second Story')
    expect(s.y).toBeCloseTo(0, 5)
    expect(s.nx).toBeCloseTo(0, 5)
    expect(s.ny).toBeCloseTo(-1, 5)
    expect(s.z).toBeGreaterThan(7.4)
    expect(s.z).toBeLessThan(9.5)
    expect(s.board).toBe(true)
  })
  it('keeps the boards on one wall clear of each other and on the wall', () => {
    const pois = Array.from({ length: 9 }, (_, i) => ({ x: 14 + i * 0.2, y: 5, kind: 'amenity=cafe', name: `Cafe ${i}` }))
    const all = planSigns([block], pois, street).filter((s) => Math.abs(s.y) < 0.01).sort((a, b) => a.x - b.x)
    expect(all.length).toBeGreaterThan(3)
    all.forEach((s, i) => {
      expect(s.x - s.room / 2).toBeGreaterThanOrEqual(0)
      expect(s.x + s.room / 2).toBeLessThanOrEqual(30)
      if (i) expect(s.x - s.room / 2).toBeGreaterThan(all[i - 1].x + all[i - 1].room / 2)
    })
  })
  it('gives an office block one name, and a house, a garage or a statue none', () => {
    const offices = [{ x: 5, y: 5, kind: 'office=lawyer', name: 'A' + 'bc' }, { x: 9, y: 5, kind: 'office=ngo', name: 'Def' }]
    expect(planSigns([block], offices, street)).toHaveLength(1)
    expect(planSigns([{ ...block, style: STYLE.none }], offices, street)).toHaveLength(0)
    expect(planSigns([{ ...block, style: STYLE.deck }], offices, street)).toHaveLength(0)
    expect(planSigns([block], [{ x: 5, y: 5, kind: 'tourism=artwork', name: 'Statue' }], street)).toHaveLength(0)
  })
  it('names the tenants of a strip mall the map knows, on one band, and makes none up', () => {
    const mall: SignBuilding = { ring: [[0, 0], [80, 0], [80, 20], [0, 20]], ground: 5, height: 6, style: STYLE.retail, tags: { building: 'retail' } }
    const known = [{ x: 30, y: 4, kind: 'shop=books', name: 'Second Story' }, { x: 60, y: 4, kind: 'shop=shoes', name: 'Rack Room' }]
    const all = planSigns([mall], known, (x) => [x, -70])
    expect(all.map((s) => s.text).sort()).toEqual(['Rack Room', 'Second Story'])
    expect(all.every((s) => s.channel && Math.abs(s.y) < 0.01 && !s.awning && !s.blade)).toBe(true)
    const bands = all.filter((s) => s.raceway)
    expect(bands).toHaveLength(1)
    expect(bands[0].x + bands[0].raceway!.along).toBeCloseTo(40, 5)
    expect(planSigns([mall], [], (x) => [x, -70])).toHaveLength(0)
    expect(planSigns([mall], [{ x: 30, y: 4, kind: 'shop=alcohol', name: null }], (x) => [x, -70])).toHaveLength(0)
  })
  it('cuts a name down to what goes over a door', () => {
    expect(signText('Bank of America (ATM lobby)')).toBe('Bank of America')
    expect(signText('x'.repeat(80))).toBeNull()
  })
})

describe('logos', () => {
  const doc: LogoDoc = {
    v: 1, rev: 'x', file: 'logos.webp', size: [200, 100],
    logos: [{ id: 'dunkindonuts.com', at: [10, 20, 80, 20], box: false, light: true, dark: false, back: [0.5, 0.49, 0.45] }],
    places: [[10, 8, 'Dunkin\u2019', 0], [300, 8, 'Dunkin\u2019', 7]],
  }
  const find = logoFinder(doc)
  it('are found by the place, not by the name alone', () => {
    const f = find('Dunkin\u2019', 10.6, 8, 10.6, 8)!
    expect(f.aspect).toBe(4)
    expect(f.uv).toEqual([0.05, 0.6, 0.45, 0.8])
    expect(find('Dunkin\u2019', 40, 8, 40, 8)).toBeNull()
    expect(find('Books', 10, 8, 10, 8)).toBeNull()
    expect(find('Dunkin\u2019', 300, 8, 300, 8)).toBeNull() // a logo that is not on the sheet
  })
  it('go on the sign of that shop and leave its neighbour lettered', () => {
    const pois = [{ x: 10, y: 8, kind: 'amenity=cafe', name: 'Dunkin\u2019' }, { x: 22, y: 8, kind: 'shop=books', name: 'Second Story' }]
    const all = planSigns([block], pois, street, find)
    expect(all.map((s) => [s.text, !!s.logo])).toEqual([['Dunkin\u2019', true], ['Second Story', false]])
    expect(all[0].room).toBeGreaterThan(logoSize(4, 0.72)[0])
    expect(planSigns([block], pois, street).some((s) => 'logo' in s)).toBe(false)
  })
  it('take the building\u2019s own name from anywhere inside it', () => {
    const own = { ...block, tags: { building: 'retail', shop: 'coffee', name: 'Dunkin\u2019' } }
    expect(planSigns([own], [], street, find)[0].logo).toBeDefined()
  })
  it('keep their shape in whatever room there is', () => {
    for (const a of [0.8, 1, 3, 9]) for (const room of [0.9, 2, 30]) {
      const [w, h] = logoSize(a, 0.72, room)
      expect(w / h).toBeCloseTo(a, 6)
      expect(w).toBeLessThanOrEqual(room + 1e-6)
      expect(h).toBeLessThanOrEqual(0.72)
    }
  })
  it('are one mesh a cell, upright, facing out', () => {
    const q = new LogoQuads(new THREE.MeshBasicMaterial())
    expect(q.mesh()).toBeNull()
    const f = find('Dunkin\u2019', 10, 8, 10, 8)!
    q.add([[0, 0, 1], [4, 0, 1], [4, 0, 2], [0, 0, 2]], [0, -1, 0], f.back, f, 1)
    q.add([[9, 0, 1], [13, 0, 1], [13, 0, 2], [9, 0, 2]], [0, -1, 0], f.back, f, 1)
    const g = q.mesh()!.geometry
    expect(g.index!.count).toBe(12)
    // bottom left of the quad is the bottom left of the logo; the top right, the top right
    expect([g.attributes.uv.getX(0), g.attributes.uv.getY(0)]).toEqual([Math.fround(0.05), Math.fround(0.6)])
    expect([g.attributes.uv.getX(2), g.attributes.uv.getY(2)]).toEqual([Math.fround(0.45), Math.fround(0.8)])
    expect(g.attributes.normal.getZ(0)).toBe(1)
  })
})

describe('where logos came from', () => {
  const l = (id: string, more = {}) => ({ id, at: [0, 0, 9, 9] as [number, number, number, number], box: false, light: true, dark: false, back: [0, 0, 0] as [number, number, number], ...more })
  const said = (logos: ReturnType<typeof l>[]) => creditsFor({ logos: logoCredits({ logos }) } as unknown as Manifest).map((c) => `${c.label}${c.licence ? ` · ${c.licence}` : ''}${c.required ? ' !' : ''}`)
  it('credits the sources a map used, and names the author where a licence asks for it', () => {
    expect(said([l('a.com')])).toEqual([expect.stringMatching(/Logo\.dev/)])
    const page = 'https://commons.wikimedia.org/wiki/File:B.svg'
    const got = said([l('a.com', { from: 'website' }), l('b.com', { name: 'Bee', from: 'commons', page, licence: 'CC BY-SA 4.0', author: 'Ann' }), l('c.com', { from: 'commons', page, licence: 'Public domain' })])
    expect(got).toEqual([expect.stringMatching(/websites and Wikimedia Commons/), 'Bee logo: Ann · CC BY-SA 4.0 !'])
  })
  it('are one line on the screen, and only a licence puts another there', () => {
    const b = briefCredits({ logos: logoCredits({ logos: [l('b.com', { name: 'Bee', from: 'commons', page: '', licence: 'CC BY-SA 4.0', author: 'Ann' })] }), climate: {}, landuse: [1] } as unknown as Manifest)
    expect(b).toEqual({ logos: true, lines: [expect.objectContaining({ brief: '© OpenStreetMap contributors' }), expect.objectContaining({ brief: 'Icons: game-icons.net' })] })
  })
  it('never links to what is not a web address', () => {
    expect(logoCredits({ logos: [l('b.com', { from: 'commons', page: 'javascript:alert(1)' })] }).commons[0].page).toBe('https://commons.wikimedia.org/')
  })
  it('lists the most common brand first, and one that is switched off still', () => {
    const b = (id: string, signs: number) => ({ id, name: id, from: 'website' as const, page: null, licence: null, author: null, signs })
    expect(logoRows({ sheet: null, brands: [b('a.com', 1), b('b.com', 5)], choices: { 'z.com': { off: true } } }).map((r) => r.id)).toEqual(['b.com', 'a.com', 'z.com'])
    expect(logoAbout(b('a.com', 1))).toBe('1 shop, from its own website')
    expect(logoAbout(b('a.com', 3), { off: true })).toBe('3 shops, switched off')
  })
})
