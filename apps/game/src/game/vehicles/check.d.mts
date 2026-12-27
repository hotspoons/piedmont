// What check.mjs is, for TypeScript: it is plain JavaScript because the services and the tools read it too.
import type { VehicleDef } from './def'
import type { CheckContext, Checked, FieldInfo, MovementInfo, Schema, WholeVehicle } from './types'

export const SCHEMA: Schema
export const FORMAT: number
export const MOST_TEXT: number
export const MOST_VEHICLES: number
export const FILE_KIND: string

export function nearest(word: string, names: string[]): string | null
export function movementFields(name: string, ctx?: CheckContext): Record<string, FieldInfo> | null
export function checkVehicle(def: unknown, ctx?: CheckContext): Checked
export function checkVehicles(from: unknown, ctx?: CheckContext): Checked & { vehicles: VehicleDef[] }
export function resolveVehicle(def: VehicleDef, ctx?: CheckContext): { def: WholeVehicle; error?: undefined } | { def?: undefined; error: string }
export function packVehicles(vehicles: VehicleDef[]): { kind: string; version: number; vehicles: VehicleDef[] }
export function unpackVehicles(from: unknown): { vehicles: VehicleDef[]; error?: string }
