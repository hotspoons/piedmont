// Every aircraft there is a shape for, by its real measures, and which one stands for an ICAO type designator.
//
// Metres, degrees, metres a second. A shape is worked out from these numbers (visuals/aircraft.ts), so a new type is a
// line here. What is not in the list falls to a catch-all by what the transponder says of its size (`kindOf`).

export type Tip = 'none' | 'blended' | 'raked' | 'fence' | 'split'
export type Tail = 'low' | 'T' | 'cross' | 'twin'
export type Sort = 'airliner' | 'regional' | 'business' | 'light' | 'military' | 'fighter' | 'helicopter' | 'glider'

export interface Engines {
  n: 1 | 2 | 3 | 4
  /** under the wing, on the tail's sides, in the nose, over the wing, or in the wing's own front edge (propellers) */
  at: 'wing' | 'tail' | 'nose' | 'over' | 'inside'
  /** nacelle: across and along */
  d: number
  l: number
  /** a propeller's diameter; absent, a jet */
  prop?: number
  blades?: number
  /** how far out each pair hangs, share of the half span */
  out?: number[]
}

export interface Kind {
  id: string
  name: string
  sort: Sort
  length: number
  span: number
  height: number
  /** fuselage: across, and from top to bottom where that differs */
  body: number
  tall?: number
  /** the middle of the fuselage over the ground */
  axis: number
  wing: {
    /** where its front edge leaves the fuselage, share of the length from the nose */
    x: number
    root: number
    tip: number
    sweep: number
    dihedral: number
    high?: boolean
    strut?: boolean
    /** a trailing edge with a bend in it */
    kink?: boolean
  }
  tips: Tip
  engines: Engines
  tail: Tail
  /** the main wheels, share of the length from the nose */
  gear: number
  /** a second deck: 1 the whole length, less a hump at the front */
  deck?: number
  /** rotor diameter, blades; `tandem` has two */
  rotor?: { d: number; blades: number; tandem?: boolean; shrouded?: boolean }
  /** speeds: over the threshold, at cruise; the usual height at cruise; metres a second up at the start */
  vref: number
  cruise: number
  ceiling: number
  climb: number
}

const jet = (id: string, name: string, length: number, span: number, height: number, body: number, axis: number, wing: Kind['wing'], tips: Tip, d: number, l: number, more: Partial<Kind> & { out?: number[]; n?: 2 | 3 | 4 } = {}): Kind => {
  const { out, n, ...rest } = more
  return { id, name, sort: 'airliner', length, span, height, body, axis, wing, tips, engines: { n: n ?? 2, at: 'wing', d, l, out: out ?? [0.33] }, tail: 'low', gear: 0.495, vref: 71, cruise: 230, ceiling: 10_900, climb: 12, ...rest }
}
const A320 = (x: number): Kind['wing'] => ({ x, root: 7.0, tip: 1.6, sweep: 27, dihedral: 5, kink: true })
const B737 = (x: number): Kind['wing'] => ({ x, root: 7.6, tip: 1.6, sweep: 27, dihedral: 6, kink: true })
const A330 = (x: number): Kind['wing'] => ({ x, root: 11.6, tip: 2.6, sweep: 32, dihedral: 5.5, kink: true })
const wide = { vref: 74, cruise: 245, ceiling: 11_600, climb: 10 } as const

/** a jet with its engines on the tail */
const tailed = (id: string, name: string, sort: Sort, length: number, span: number, height: number, body: number, axis: number, x: number, root: number, tip: number, sweep: number, tips: Tip, d: number, l: number, more: Partial<Kind> = {}): Kind =>
  ({ id, name, sort, length, span, height, body, axis, wing: { x, root, tip, sweep, dihedral: 3, kink: sort !== 'light' }, tips, engines: { n: 2, at: 'tail', d, l }, tail: 'T', gear: 0.56, vref: 68, cruise: 225, ceiling: 10_600, climb: 13, ...more })

const prop = (id: string, name: string, sort: Sort, length: number, span: number, height: number, body: number, axis: number, wing: Kind['wing'], engines: Engines, tail: Tail, more: Partial<Kind> = {}): Kind =>
  ({ id, name, sort, length, span, height, body, axis, wing, tips: 'none', engines, tail, gear: 0.48, vref: 55, cruise: 135, ceiling: 6400, climb: 7, ...more })

const light = { vref: 33, cruise: 58, ceiling: 1500, climb: 3.5, gear: 0.36 } as const

const heli = (id: string, name: string, length: number, height: number, body: number, d: number, blades: number, more: Partial<Kind> = {}): Kind => ({
  id, name, sort: 'helicopter', length, span: body, height, body, axis: height * 0.45, wing: { x: 0.4, root: 0, tip: 0, sweep: 0, dihedral: 0 }, tips: 'none',
  engines: { n: 1, at: 'over', d: 0.8, l: 2 }, tail: 'low', gear: 0.36, rotor: { d, blades }, vref: 12, cruise: 62, ceiling: 380, climb: 5, ...more,
})

export const KINDS: Kind[] = [
  // Airbus, one aisle
  jet('a318', 'Airbus A318', 31.4, 34.1, 12.6, 3.95, 3.55, A320(0.27), 'fence', 2.1, 4.2, { gear: 0.46 }),
  jet('a319', 'Airbus A319', 33.8, 35.8, 11.8, 3.95, 3.55, A320(0.28), 'blended', 2.1, 4.3, { gear: 0.465 }),
  jet('a319n', 'Airbus A319neo', 33.8, 35.8, 11.8, 3.95, 3.55, A320(0.28), 'blended', 2.55, 4.4, { gear: 0.465 }),
  jet('a320', 'Airbus A320', 37.6, 35.8, 11.8, 3.95, 3.55, A320(0.295), 'blended', 2.1, 4.3, { gear: 0.475 }),
  jet('a320n', 'Airbus A320neo', 37.6, 35.8, 11.8, 3.95, 3.55, A320(0.295), 'blended', 2.55, 4.4, { gear: 0.475 }),
  jet('a321', 'Airbus A321', 44.5, 35.8, 11.8, 3.95, 3.6, A320(0.33), 'blended', 2.15, 4.4, { gear: 0.495, vref: 74 }),
  jet('a321n', 'Airbus A321neo', 44.5, 35.8, 11.8, 3.95, 3.6, A320(0.33), 'blended', 2.55, 4.5, { gear: 0.495, vref: 74 }),
  jet('a221', 'Airbus A220-100', 35.0, 35.1, 11.5, 3.5, 3.1, { x: 0.32, root: 6.4, tip: 1.4, sweep: 27, dihedral: 5, kink: true }, 'blended', 2.2, 3.9, { gear: 0.49, vref: 66 }),
  jet('a223', 'Airbus A220-300', 38.7, 35.1, 11.5, 3.5, 3.1, { x: 0.33, root: 6.4, tip: 1.4, sweep: 27, dihedral: 5, kink: true }, 'blended', 2.2, 3.9, { gear: 0.495, vref: 67 }),
  // two aisles
  jet('a306', 'Airbus A300', 54.1, 44.8, 16.5, 5.64, 4.9, { x: 0.31, root: 10.5, tip: 2.8, sweep: 30, dihedral: 5, kink: true }, 'fence', 2.75, 5.6, wide),
  jet('a332', 'Airbus A330-200', 58.8, 60.3, 17.4, 5.64, 5.1, A330(0.3), 'blended', 2.95, 6.2, { ...wide, gear: 0.49 }),
  jet('a333', 'Airbus A330-300', 63.7, 60.3, 16.8, 5.64, 5.1, A330(0.32), 'blended', 2.95, 6.2, { ...wide, gear: 0.5 }),
  jet('a339', 'Airbus A330-900neo', 63.7, 64, 16.8, 5.64, 5.1, A330(0.32), 'raked', 3.4, 6.2, { ...wide, gear: 0.5 }),
  jet('a343', 'Airbus A340-300', 63.7, 60.3, 16.9, 5.64, 5.1, A330(0.32), 'blended', 2.3, 4.8, { ...wide, n: 4, out: [0.31, 0.64], gear: 0.5 }),
  jet('a346', 'Airbus A340-600', 75.4, 63.5, 17.9, 5.64, 5.2, A330(0.34), 'blended', 2.85, 5.4, { ...wide, n: 4, out: [0.31, 0.64], gear: 0.51 }),
  jet('a359', 'Airbus A350-900', 66.8, 64.8, 17.1, 5.96, 5.3, { x: 0.31, root: 12.2, tip: 2.6, sweep: 34, dihedral: 6, kink: true }, 'raked', 3.5, 6.4, { ...wide, gear: 0.5 }),
  jet('a35k', 'Airbus A350-1000', 73.8, 64.8, 17.1, 5.96, 5.3, { x: 0.33, root: 12.6, tip: 2.6, sweep: 34, dihedral: 6, kink: true }, 'raked', 3.6, 6.6, { ...wide, gear: 0.51 }),
  jet('a388', 'Airbus A380', 72.7, 79.8, 24.1, 7.14, 6.4, { x: 0.25, root: 17.8, tip: 4, sweep: 36, dihedral: 6, kink: true }, 'fence', 3.5, 6.2, { ...wide, tall: 8.4, deck: 1, n: 4, out: [0.38, 0.66], gear: 0.47 }),
  // Boeing
  jet('b733', 'Boeing 737 Classic', 33.4, 28.9, 11.1, 3.76, 3.05, { x: 0.31, root: 7, tip: 1.6, sweep: 27, dihedral: 6, kink: true }, 'none', 2, 4, { out: [0.34] }),
  jet('b737', 'Boeing 737-700', 33.6, 35.8, 12.5, 3.76, 3.2, B737(0.29), 'blended', 2.1, 4.3, { gear: 0.48, out: [0.28] }),
  jet('b738', 'Boeing 737-800', 39.5, 35.8, 12.5, 3.76, 3.2, B737(0.32), 'blended', 2.1, 4.3, { gear: 0.495, out: [0.28], vref: 74 }),
  jet('b739', 'Boeing 737-900', 42.1, 35.8, 12.5, 3.76, 3.2, B737(0.33), 'blended', 2.1, 4.3, { gear: 0.5, out: [0.28], vref: 76 }),
  jet('b37m', 'Boeing 737 MAX 7', 35.6, 35.9, 12.3, 3.76, 3.25, B737(0.3), 'split', 2.35, 4.5, { gear: 0.485, out: [0.28] }),
  jet('b38m', 'Boeing 737 MAX 8', 39.5, 35.9, 12.3, 3.76, 3.25, B737(0.32), 'split', 2.35, 4.5, { gear: 0.495, out: [0.28], vref: 74 }),
  jet('b39m', 'Boeing 737 MAX 9', 42.2, 35.9, 12.3, 3.76, 3.25, B737(0.33), 'split', 2.35, 4.5, { gear: 0.5, out: [0.28], vref: 76 }),
  jet('b744', 'Boeing 747-400', 70.7, 64.4, 19.4, 6.5, 5.6, { x: 0.27, root: 14.6, tip: 3.9, sweep: 41, dihedral: 7, kink: true }, 'blended', 2.75, 5.6, { ...wide, deck: 0.36, n: 4, out: [0.37, 0.65], gear: 0.47, vref: 78 }),
  jet('b748', 'Boeing 747-8', 76.3, 68.4, 19.4, 6.5, 5.6, { x: 0.28, root: 14.8, tip: 3.4, sweep: 41, dihedral: 7, kink: true }, 'raked', 3.1, 5.6, { ...wide, deck: 0.4, n: 4, out: [0.36, 0.63], gear: 0.47, vref: 78 }),
  jet('b752', 'Boeing 757-200', 47.3, 38.1, 13.6, 3.76, 3.9, { x: 0.33, root: 8.2, tip: 1.8, sweep: 27, dihedral: 5, kink: true }, 'blended', 2.5, 5.2, { gear: 0.49 }),
  jet('b753', 'Boeing 757-300', 54.5, 38.1, 13.6, 3.76, 3.9, { x: 0.35, root: 8.2, tip: 1.8, sweep: 27, dihedral: 5, kink: true }, 'blended', 2.5, 5.2, { gear: 0.51 }),
  jet('b762', 'Boeing 767-200', 48.5, 47.6, 15.8, 5.03, 4.6, { x: 0.3, root: 10.6, tip: 2.3, sweep: 34, dihedral: 6, kink: true }, 'none', 2.75, 5.4, { ...wide, gear: 0.49 }),
  jet('b763', 'Boeing 767-300', 54.9, 50.9, 15.8, 5.03, 4.6, { x: 0.32, root: 10.6, tip: 2.3, sweep: 34, dihedral: 6, kink: true }, 'blended', 2.75, 5.4, { ...wide, gear: 0.5 }),
  jet('b764', 'Boeing 767-400', 61.4, 51.9, 16.8, 5.03, 4.8, { x: 0.33, root: 10.6, tip: 2.3, sweep: 34, dihedral: 6, kink: true }, 'raked', 2.75, 5.4, { ...wide, gear: 0.51 }),
  jet('b772', 'Boeing 777-200', 63.7, 60.9, 18.5, 6.2, 5.5, { x: 0.31, root: 13.6, tip: 2.5, sweep: 34, dihedral: 6, kink: true }, 'none', 3.6, 6.6, { ...wide, gear: 0.5 }),
  jet('b77w', 'Boeing 777-300ER', 73.9, 64.8, 18.5, 6.2, 5.5, { x: 0.33, root: 13.6, tip: 2.5, sweep: 34, dihedral: 6, kink: true }, 'raked', 3.9, 7.2, { ...wide, gear: 0.51, vref: 77 }),
  jet('b788', 'Boeing 787-8', 56.7, 60.1, 16.9, 5.77, 5, { x: 0.3, root: 11.4, tip: 2, sweep: 35, dihedral: 8, kink: true }, 'raked', 3.3, 5.9, { ...wide, gear: 0.5 }),
  jet('b789', 'Boeing 787-9', 62.8, 60.1, 17, 5.77, 5, { x: 0.32, root: 11.4, tip: 2, sweep: 35, dihedral: 8, kink: true }, 'raked', 3.3, 5.9, { ...wide, gear: 0.5 }),
  jet('b78x', 'Boeing 787-10', 68.3, 60.1, 17, 5.77, 5, { x: 0.33, root: 11.4, tip: 2, sweep: 35, dihedral: 8, kink: true }, 'raked', 3.3, 5.9, { ...wide, gear: 0.51 }),
  jet('md11', 'McDonnell Douglas MD-11', 61.6, 52, 17.6, 6.02, 5.2, { x: 0.33, root: 12, tip: 2.8, sweep: 37, dihedral: 6, kink: true }, 'blended', 2.8, 5.8, { ...wide, n: 3, gear: 0.52, vref: 80 }),
  tailed('b712', 'Boeing 717', 'airliner', 37.8, 28.4, 8.9, 3.34, 2.7, 0.41, 6.2, 1.4, 27, 'none', 1.75, 4.6),
  tailed('md80', 'McDonnell Douglas MD-80', 'airliner', 45.1, 32.8, 9.1, 3.34, 2.7, 0.46, 6.6, 1.3, 27, 'none', 1.5, 6, { gear: 0.6 }),
  // regional
  tailed('crj2', 'CRJ200', 'regional', 26.8, 21.2, 6.2, 2.69, 1.95, 0.42, 5, 1.2, 27, 'blended', 1.3, 3.2, { gear: 0.57 }),
  tailed('crj7', 'CRJ700', 'regional', 32.3, 23.2, 7.6, 2.69, 2.15, 0.43, 5.6, 1.2, 28, 'blended', 1.45, 3.5, { gear: 0.57 }),
  tailed('crj9', 'CRJ900', 'regional', 36.2, 24.9, 7.5, 2.69, 2.15, 0.44, 5.8, 1.2, 28, 'blended', 1.45, 3.5, { gear: 0.57 }),
  jet('e170', 'Embraer E170', 29.9, 26, 9.9, 3.1, 2.75, { x: 0.3, root: 5.8, tip: 1.3, sweep: 26, dihedral: 5, kink: true }, 'blended', 1.75, 3.5, { sort: 'regional', gear: 0.47, vref: 66, tall: 3.35 }),
  jet('e75', 'Embraer E175', 31.7, 28.7, 9.9, 3.1, 2.75, { x: 0.31, root: 5.8, tip: 1.3, sweep: 26, dihedral: 5, kink: true }, 'blended', 1.75, 3.5, { sort: 'regional', gear: 0.48, vref: 66, tall: 3.35 }),
  jet('e190', 'Embraer E190', 36.2, 28.7, 10.6, 3.1, 2.85, { x: 0.32, root: 6.2, tip: 1.4, sweep: 26, dihedral: 5, kink: true }, 'blended', 1.9, 3.8, { sort: 'regional', gear: 0.485, tall: 3.35 }),
  jet('e195', 'Embraer E195', 38.7, 28.7, 10.6, 3.1, 2.85, { x: 0.33, root: 6.2, tip: 1.4, sweep: 26, dihedral: 5, kink: true }, 'blended', 1.9, 3.8, { sort: 'regional', gear: 0.49, tall: 3.35 }),
  jet('e290', 'Embraer E190-E2', 36.2, 33.7, 10.9, 3.1, 3, { x: 0.32, root: 6.2, tip: 1.2, sweep: 27, dihedral: 5, kink: true }, 'raked', 2.3, 4, { sort: 'regional', gear: 0.485, tall: 3.35 }),
  jet('e295', 'Embraer E195-E2', 41.5, 35.1, 10.9, 3.1, 3, { x: 0.33, root: 6.2, tip: 1.2, sweep: 27, dihedral: 5, kink: true }, 'raked', 2.3, 4, { sort: 'regional', gear: 0.49, tall: 3.35 }),
  tailed('e145', 'Embraer ERJ-145', 'regional', 29.9, 20, 6.8, 2.28, 1.85, 0.46, 4.1, 1.1, 23, 'none', 1.35, 3.8, { gear: 0.57 }),
  prop('at72', 'ATR 72', 'regional', 27.2, 27.1, 7.7, 2.87, 2.05, { x: 0.41, root: 2.6, tip: 1.6, sweep: 2, dihedral: 1, high: true }, { n: 2, at: 'inside', d: 1.1, l: 4.4, prop: 3.93, blades: 6, out: [0.3] }, 'T', { gear: 0.47 }),
  prop('at45', 'ATR 42', 'regional', 22.7, 24.6, 7.6, 2.87, 2.05, { x: 0.4, root: 2.6, tip: 1.5, sweep: 2, dihedral: 1, high: true }, { n: 2, at: 'inside', d: 1.1, l: 4.4, prop: 3.93, blades: 6, out: [0.33] }, 'T', { gear: 0.47 }),
  prop('dh8d', 'Dash 8 Q400', 'regional', 32.8, 28.4, 8.3, 2.69, 2.35, { x: 0.42, root: 3, tip: 1.6, sweep: 3, dihedral: 2, high: true }, { n: 2, at: 'inside', d: 1.3, l: 5.6, prop: 4.1, blades: 6, out: [0.31] }, 'T', { cruise: 175, ceiling: 7600 }),
  prop('dh8c', 'Dash 8', 'regional', 25.7, 27.4, 7.5, 2.69, 2.1, { x: 0.4, root: 2.9, tip: 1.5, sweep: 3, dihedral: 2, high: true }, { n: 2, at: 'inside', d: 1.2, l: 5, prop: 3.96, blades: 4, out: [0.29] }, 'T'),
  prop('b190', 'Turboprop twin, 19 seats', 'regional', 17.6, 17.6, 4.7, 1.55, 1.75, { x: 0.38, root: 2.4, tip: 1, sweep: 4, dihedral: 6 }, { n: 2, at: 'inside', d: 0.9, l: 3.2, prop: 2.8, blades: 4, out: [0.31] }, 'T', { gear: 0.45 }),
  // military
  prop('c130', 'Lockheed C-130', 'military', 29.8, 40.4, 11.7, 4.3, 2.7, { x: 0.34, root: 4.9, tip: 2.4, sweep: 2, dihedral: 2, high: true }, { n: 4, at: 'inside', d: 1.15, l: 4.3, prop: 4.11, blades: 6, out: [0.25, 0.5] }, 'low', { gear: 0.44, vref: 62, cruise: 150 }),
  jet('c17', 'Boeing C-17', 53, 51.8, 16.8, 6.86, 4.4, { x: 0.3, root: 12, tip: 3, sweep: 28, dihedral: -3, high: true }, 'blended', 2.75, 5.8, { ...wide, sort: 'military', n: 4, out: [0.32, 0.56], tail: 'T', gear: 0.47, vref: 62 }),
  jet('c5m', 'Lockheed C-5', 75.3, 67.9, 19.8, 7.6, 5.6, { x: 0.29, root: 14, tip: 4.4, sweep: 28, dihedral: -4, high: true }, 'none', 3.3, 6.6, { ...wide, sort: 'military', tall: 9.4, n: 4, out: [0.36, 0.6], tail: 'T', gear: 0.46 }),
  jet('k35r', 'Boeing KC-135', 41.5, 39.9, 12.7, 3.76, 3.5, { x: 0.29, root: 9.4, tip: 2.4, sweep: 38, dihedral: 7, kink: true }, 'none', 2.3, 4.6, { sort: 'military', n: 4, out: [0.38, 0.66], gear: 0.5 }),
  { id: 'fighter', name: 'Fighter', sort: 'fighter', length: 16.5, span: 11.2, height: 4.8, body: 1.7, axis: 2.1, wing: { x: 0.42, root: 5, tip: 1.6, sweep: 38, dihedral: -1 }, tips: 'none', engines: { n: 1, at: 'tail', d: 1.1, l: 4 }, tail: 'twin', gear: 0.62, vref: 72, cruise: 240, ceiling: 7600, climb: 45 },
  // business
  tailed('lj45', 'Light business jet', 'business', 17.7, 14.6, 4.3, 1.75, 1.35, 0.44, 2.9, 1, 16, 'blended', 0.95, 2.3, { gear: 0.57, vref: 60, climb: 17, ceiling: 12_200 }),
  tailed('c56x', 'Cessna Citation', 'business', 16, 17.2, 5.2, 1.85, 1.55, 0.42, 2.9, 1, 3, 'none', 0.95, 2.1, { tail: 'cross', gear: 0.52, vref: 57, cruise: 210, ceiling: 12_200, climb: 16 }),
  tailed('cl35', 'Middle-sized business jet', 'business', 20.9, 21, 6.1, 2.2, 1.75, 0.43, 4, 1.1, 27, 'blended', 1.2, 2.7, { gear: 0.57, vref: 62, ceiling: 12_500, climb: 17 }),
  tailed('glf6', 'Large business jet', 'business', 30.4, 30.4, 7.8, 2.6, 2.1, 0.41, 6, 1.4, 33, 'blended', 1.55, 4, { gear: 0.56, vref: 62, cruise: 250, ceiling: 13_100, climb: 17 }),
  { ...tailed('hdjt', 'HondaJet', 'business', 13, 12.1, 4.5, 1.6, 1.25, 0.44, 2.2, 0.8, 8, 'blended', 0.85, 2.1, { gear: 0.55, vref: 56, cruise: 205, ceiling: 12_200 }), engines: { n: 2, at: 'over', d: 0.85, l: 2.1, out: [0.33] } },
  // light
  prop('c172', 'Cessna, high wing', 'light', 8.3, 11, 2.7, 1.1, 1.2, { x: 0.25, root: 1.63, tip: 1.1, sweep: 1, dihedral: 1.7, high: true, strut: true }, { n: 1, at: 'nose', d: 0.9, l: 1.4, prop: 1.9, blades: 2 }, 'low', light),
  prop('p28a', 'Light single, low wing', 'light', 7.6, 11, 2.4, 1.15, 1.05, { x: 0.29, root: 1.6, tip: 1.1, sweep: 2, dihedral: 6 }, { n: 1, at: 'nose', d: 0.9, l: 1.4, prop: 1.9, blades: 2 }, 'low', { ...light, gear: 0.4, cruise: 70 }),
  prop('c208', 'Cessna Caravan', 'light', 11.5, 15.9, 4.5, 1.6, 1.85, { x: 0.29, root: 2, tip: 1.3, sweep: 2, dihedral: 3, high: true, strut: true }, { n: 1, at: 'nose', d: 1.1, l: 2, prop: 2.7, blades: 3 }, 'low', { ...light, vref: 40, cruise: 85, ceiling: 3000 }),
  prop('pc12', 'Pilatus PC-12', 'light', 14.4, 16.3, 4.3, 1.6, 1.6, { x: 0.36, root: 2.2, tip: 1, sweep: 3, dihedral: 6 }, { n: 1, at: 'nose', d: 1.1, l: 2, prop: 2.67, blades: 5 }, 'T', { vref: 44, cruise: 135, ceiling: 7600, gear: 0.44 }),
  prop('be58', 'Light twin', 'light', 9.1, 11.5, 3, 1.2, 1.2, { x: 0.32, root: 2.1, tip: 0.9, sweep: 4, dihedral: 6 }, { n: 2, at: 'inside', d: 0.75, l: 2.2, prop: 1.95, blades: 3, out: [0.3] }, 'low', { ...light, vref: 48, cruise: 95, ceiling: 2700, gear: 0.42 }),
  prop('b350', 'King Air', 'light', 14.2, 17.7, 4.4, 1.5, 1.6, { x: 0.36, root: 2.3, tip: 1, sweep: 4, dihedral: 6 }, { n: 2, at: 'inside', d: 0.9, l: 3.2, prop: 2.67, blades: 4, out: [0.3] }, 'T', { vref: 52, cruise: 150, ceiling: 7600, gear: 0.44 }),
  { ...prop('glid', 'Glider', 'glider', 7.2, 16.5, 1.4, 0.7, 0.75, { x: 0.3, root: 0.9, tip: 0.45, sweep: 0, dihedral: 3 }, { n: 1, at: 'nose', d: 0, l: 0 }, 'T', { ...light, vref: 27, cruise: 28 }) },
  // helicopters: the length is the fuselage's
  heli('r44', 'Robinson R44', 9.1, 3.3, 1.3, 10.1, 2, { cruise: 55 }),
  heli('b06', 'Light turbine helicopter', 9.7, 2.9, 1.35, 10.2, 2),
  heli('ec35', 'Airbus H135', 10.2, 3.5, 1.56, 10.4, 4, { rotor: { d: 10.4, blades: 4, shrouded: true } }),
  heli('a139', 'Middle-sized helicopter', 13.5, 4.9, 2.1, 13.8, 5),
  heli('h60', 'Sikorsky UH-60', 15.4, 5.1, 2.36, 16.4, 4, { cruise: 75 }),
  heli('h47', 'Boeing CH-47', 15.5, 5.7, 2.9, 18.3, 3, { rotor: { d: 18.3, blades: 3, tandem: true }, gear: 0.45 }),
]

const byId = new Map(KINDS.map((k) => [k.id, k]))
export const kind = (id: string): Kind => byId.get(id)!

/** designators (ICAO Doc 8643) as the transponder databases give them, to the shape that stands for them */
const AS: Record<string, string> = {}
const says = (id: string, types: string) => { for (const t of types.split(' ')) AS[t] = id }
says('a318', 'A318'); says('a319', 'A319'); says('a319n', 'A19N'); says('a320', 'A320'); says('a320n', 'A20N'); says('a321', 'A321'); says('a321n', 'A21N')
says('a221', 'BCS1'); says('a223', 'BCS3'); says('a306', 'A306 A30B A3ST A310'); says('a332', 'A332 A337 A338'); says('a333', 'A333'); says('a339', 'A339')
says('a343', 'A342 A343'); says('a346', 'A345 A346'); says('a359', 'A359'); says('a35k', 'A35K'); says('a388', 'A388')
says('b733', 'B731 B732 B733 B734 B735'); says('b737', 'B736 B737 E737'); says('b738', 'B738 P8'); says('b739', 'B739'); says('b37m', 'B37M'); says('b38m', 'B38M'); says('b39m', 'B39M B3XM')
says('b744', 'B741 B742 B743 B744 B74S B74R BLCF'); says('b748', 'B748'); says('b752', 'B752'); says('b753', 'B753'); says('b762', 'B762 E767'); says('b763', 'B763 KC46'); says('b764', 'B764')
says('b772', 'B772 B77L B778'); says('b77w', 'B773 B77W B779'); says('b788', 'B788'); says('b789', 'B789'); says('b78x', 'B78X'); says('md11', 'MD11 DC10')
says('b712', 'B712 DC91 DC93 DC95 F70 F100'); says('md80', 'MD81 MD82 MD83 MD87 MD88 MD90'); says('crj2', 'CRJ1 CRJ2'); says('crj7', 'CRJ7'); says('crj9', 'CRJ9 CRJX')
says('e170', 'E170'); says('e75', 'E75L E75S'); says('e190', 'E190'); says('e195', 'E195'); says('e290', 'E290'); says('e295', 'E295'); says('e145', 'E135 E145 E45X E35L')
says('at72', 'AT72 AT73 AT75 AT76'); says('at45', 'AT43 AT44 AT45 AT46'); says('dh8d', 'DH8D'); says('dh8c', 'DH8A DH8B DH8C'); says('b190', 'B190 SF34 JS31 JS32 JS41 SW4 E120 D228 D328')
says('c130', 'C130 C30J A400 C160'); says('c17', 'C17'); says('c5m', 'C5 C5M A124'); says('k35r', 'K35R K35E E3TF E3CF R135 B703 C135')
says('fighter', 'F16 F15 F18 F18S F18H F35 F22 A10 EUFI RFAL HAWK T38 T45 F5 L39')
says('lj45', 'LJ23 LJ24 LJ25 LJ31 LJ35 LJ40 LJ45 LJ55 LJ60 LJ70 LJ75 E55P PC24 BE40 PRM1')
says('c56x', 'C500 C501 C510 C525 C25A C25B C25C C25M C550 C551 C55B C560 C56X E50P SF50 EA50')
says('cl35', 'CL30 CL35 C650 C680 C68A C700 C750 GALX G150 G280 ASTR H25A H25B H25C HA4T E545 E550 FA50 F2TH FA10 FA20')
says('glf6', 'GLF2 GLF3 GLF4 GLF5 GLF6 GA4C GA5C GA6C GA7C GA8C GLEX GL5T GL7T CL60 FA6X FA7X FA8X F900'); says('hdjt', 'HDJT')
says('c172', 'C120 C140 C150 C152 C162 C170 C172 C72R C175 C177 C77R C180 C182 C82R C82S C82T C185 C205 C206 C207 C210 P210 T206 T210 CH7A CH7B CH2T CRUZ J3 PA11 PA12 PA18 PA22 M20C BL8 HUSK MAUL')
says('p28a', 'P28A P28B P28R P28T P28S P28U PA24 PA32 P32R P32T PA38 PA46 P46T M20P M20T SR20 SR22 S22T DA20 DA40 DV20 BE23 BE24 BE33 BE35 BE36 AA1 AA5 COL3 COL4 LNC2 LNC4 RV4 RV6 RV7 RV8 RV9 RV10 RV12 RV14 TBM7 TBM8 TBM9 T6 TEX2 G115 GLAS LANC')
says('c208', 'C208 KODI DHC2 DHC3 PC6T'); says('pc12', 'PC12'); says('be58', 'BE55 BE56 BE58 BE60 BE65 BE76 C303 C310 C320 C335 C337 C340 C402 C404 C414 C421 PA23 PA27 PA30 PA31 PA34 PA44 AEST DA42 DA62 P68')
says('b350', 'BE9L BE9T BE10 BE20 BE30 B350 C441 C425 PAY1 PAY2 PAY3 AC90 AC95 MU2 P180 DHC6'); says('glid', 'GLID AS21 AS25 AS31 DG1T DISC DUOD VENT G103 LS8')
says('r44', 'R22 R44 R66 EN28 H269 H500 G2CA'); says('b06', 'B06 B06T B407 B505 AS50 AS55 EC20 EC30 GAZL MD52 B47G B47J'); says('ec35', 'EC35 EC45 EC55 AS65 BK17 A109 A119 MD90X EXPL')
says('a139', 'A139 A169 A189 S76 S92 EC75 B412 B212 B222 B230 B429 B430 UH1 UH1Y EC25 AS32 H1 LYNX'); says('h60', 'H60 S70 H64 V22 A149'); says('h47', 'H47')

/** the emitter category a transponder sends, when the type is unknown or has no shape: by size and engines */
const BY_SIZE: Record<string, string> = { A1: 'p28a', A2: 'cl35', A3: 'a320', A4: 'b752', A5: 'b772', A6: 'fighter', A7: 'b06', B1: 'glid' }
/** what is on the ground, a balloon, a parachute, a drone or a rocket: nothing here has its shape */
const NOT_DRAWN = /^(B[2-7]|[CD]\d)$/

/**
 * The shape for a type designator and a category; null for what is no aircraft of ours to draw.
 * `sure` is false when a catch-all stands in.
 */
export function kindOf(type: string, category: string): { kind: Kind; sure: boolean } | null {
  const t = type.toUpperCase(), known = AS[t]
  if (known) return { kind: kind(known), sure: true }
  if (NOT_DRAWN.test(category) || /^(BALL|GYRO|SHIP|ULAC|PARA|DRON|TWR|GND)$/.test(t)) return null
  // the maker's part of a designator says more than the size does
  const family = /^A3[0-9]/.test(t) ? 'a333' : /^B7[0-9]/.test(t) ? (category === 'A5' ? 'b772' : 'b738') : /^(GL|GA)/.test(t) ? 'glf6' : /^C(25|5\d|6\d)/.test(t) ? 'c56x' : /^LJ/.test(t) ? 'lj45' : /^(EC|AS)\d/.test(t) && category === 'A7' ? 'ec35' : ''
  return { kind: kind(family || BY_SIZE[category] || 'p28a'), sure: false }
}
