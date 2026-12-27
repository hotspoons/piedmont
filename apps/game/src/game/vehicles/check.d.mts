// What check.mjs is, for TypeScript: it is plain JavaScript because the services and the tools read it too.
import type { VehicleDef } from './def'

export interface FieldInfo {
  type: string; says?: string; group?: string; unit?: string; min?: number; max?: number; default?: unknown; example?: unknown; required?: boolean; unused?: boolean
  options?: string[]; length?: number | number[]; of?: FieldInfo; fields?: Record<string, FieldInfo>; oneOf?: string[]; keys?: string
}
/** a movement model as the table has it: what it is, its numbers, and what a vehicle on it starts from */
export interface MovementInfo {
  says?: string
  medium: 'ground' | 'water' | 'air'
  class?: string
  controls?: string
  flight?: string
  hovers?: boolean
  defaults?: Partial<VehicleDef>
  fields: Record<string, FieldInfo>
}
export interface Schema {
  version: number
  groups: Record<string, string>
  fields: Record<string, FieldInfo>
  notInherited: string[]
  models: Record<string, MovementInfo>
  shared: Record<string, FieldInfo>
  parts: { says: string; fields: Record<string, FieldInfo>; shapes: Record<string, Record<string, FieldInfo>> }
}
export const SCHEMA: Schema
export const FORMAT: number
export const MOST_TEXT: number
export const MOST_VEHICLES: number
export const FILE_KIND: string

export interface CheckContext {
  /** what a vehicle extends, by id, as it was written */
  get?: (id: string) => VehicleDef | null | undefined
  ids?: () => string[]
  /** the movement models programs brought */
  movements?: Record<string, MovementInfo>
  /** the names a car's `handling.overrides` may use; without it they are not checked */
  handling?: string[]
  /** a movement model nobody knows is only a warning: a program may bring it */
  programs?: boolean
}
export interface Checked { ok: boolean; errors: string[]; warnings: string[] }
/** every field said, the lengths that go with it worked out: what a core steps and a figure is drawn from */
export type WholeVehicle = VehicleDef & Required<Pick<VehicleDef, 'id' | 'name' | 'note' | 'class' | 'order' | 'tab' | 'abstract' | 'mass' | 'controls' | 'places'>> & { size: { length: number; width: number; height: number }; movement: { model: string } & Record<string, unknown> }

export function nearest(word: string, names: string[]): string | null
export function movementFields(name: string, ctx?: CheckContext): Record<string, FieldInfo> | null
export function checkVehicle(def: unknown, ctx?: CheckContext): Checked
export function checkVehicles(from: unknown, ctx?: CheckContext): Checked & { vehicles: VehicleDef[] }
export function resolveVehicle(def: VehicleDef, ctx?: CheckContext): { def: WholeVehicle; error?: undefined } | { def?: undefined; error: string }
export function packVehicles(vehicles: VehicleDef[]): { kind: string; version: number; vehicles: VehicleDef[] }
export function unpackVehicles(from: unknown): { vehicles: VehicleDef[]; error?: string }
