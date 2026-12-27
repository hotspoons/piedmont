// The engine's own aircraft as the flight sums take them, for the tests: read from their definitions.
import { fly, startState as start, type Controls, type CraftSpec, type CraftState, type Vec3, type World } from '../src/game/move/transport'
import { modeRow } from '../src/game/modes/registry'

export const CRAFT_KINDS = ['helicopter', 'omnicopter', 'ornithopter', 'plane', 'jet', 'ufo'] as const
export type CraftKind = (typeof CRAFT_KINDS)[number]
export const CRAFT = Object.fromEntries(CRAFT_KINDS.map((k) => { const m = modeRow(k).motion; return [k, m?.model === 'air' ? m.craft : null] })) as Record<CraftKind, CraftSpec>
export const step = (kind: CraftKind, s: CraftState, c: Controls, dt: number, world: World): CraftState => fly(CRAFT[kind], s, c, dt, world)
export const startState = (at: Vec3, yaw = 0, o: { airborne?: boolean; kind?: CraftKind } = {}): CraftState => start(at, yaw, { airborne: o.airborne, stallMs: o.kind && CRAFT[o.kind].stallMs })
