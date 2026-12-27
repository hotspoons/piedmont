// A dozen cars to start from, so nobody types forty numbers to make one.
//
// Rich, 2026-09-29: *"The catalog is for visuals, a vehicle is a visual plus the dynamics, layout,
// physics, configuration... we need a workflow to create a new vehicle -> choose from vehicle assets
// with filtering and search -> attach dynamics (maybe come up with a dozen presets we can chose from
// and also we need a presets manager)."*
//
// THE CORRECTION THIS FILE IS PART OF. The Vehicles screen used to be the catalog filtered to
// vehicle classes, which meant 120 unconfigured prop cars presented as if they were vehicles. They
// are not: a **vehicle** is a crafted thing — a chosen visual plus dynamics, layout and
// configuration — and there will be a dozen of them, not a hundred and twenty. These are the
// starting points for making one.
//
// WHAT A PRESET IS HERE, AND HOW IT DIFFERS FROM `presets.ts`. The world-look presets are a flat map
// of TUNING KNOBS captured off the live panel, because a look is "whatever the renderer is doing
// right now". A vehicle preset is a whole `VehicleDoc`: a chassis, a handling profile, a drivetrain
// and an engine voice, which is a description rather than a capture. Same envelope shape (`kind`,
// `version`, a list), deliberately, so the two read as siblings and an export of either is
// recognisable.
//
// THE NUMBERS ARE REAL CARS, ROUNDED. Every row is a recognisable thing — a hot hatch, a muscle car,
// a box truck — with the mass, power, gearing and final drive that class actually has, so a person
// picking "muscle" gets something that behaves like one before they touch a slider. They are NOT
// measurements of any particular car and they are not meant to be; they are a believable middle of
// their class, and the editor exists for the rest.
//
// The handling PROFILE on each is a default, not a claim: `street` for almost everything, because
// the profile is a fact about the GAME and a level overrides it. A rally car gets `rush` because a
// loose, jumpable car is what the preset is for.

import { VEHICLES } from '../vehicles/library'
import type { VehicleDoc } from './vehicles'

export interface VehiclePreset {
  id: string
  name: string
  /** one line for the picker: what this is and when to reach for it */
  note: string
  /** which catalog classes it suits, for sorting the picker when a visual is already chosen */
  suits: string[]
  doc: VehicleDoc
}

/** Every vehicle on the car model that says what it suits, whoever defined it, light to heavy as their `order` has it. */
export const vehiclePresets = (): VehiclePreset[] => VEHICLES.list().filter((v) => v.doc && v.def.suits?.length && !v.problems.length)
  .map((v) => ({ id: v.id, name: v.def.name, note: v.def.note, suits: v.def.suits!, doc: v.doc! }))

/** A preset by id, deep-copied so editing the vehicle you made does not edit the preset. */
export function presetDoc(id: string): VehicleDoc | null {
  const p = vehiclePreset(id)
  return p ? structuredClone(p.doc) : null
}

/** A preset by id. */
export function vehiclePreset(id: string): VehiclePreset | null {
  return vehiclePresets().find((x) => x.id === id) ?? null
}

/**
 * The presets that suit a catalog class, best first, then the rest.
 *
 * For the picker AFTER a visual has been chosen: somebody who picked an ambulance should be offered
 * the van and the interceptor before the kei car — but still offered the kei car, because a preset
 * is a starting point and somebody may be making something odd on purpose.
 */
export function presetsFor(kind: string | null | undefined): VehiclePreset[] {
  const all = vehiclePresets()
  return kind ? [...all.filter((p) => p.suits.includes(kind)), ...all.filter((p) => !p.suits.includes(kind))] : all
}
