// What a vehicle, an actor and a weapon add up to, for the card over each form.
import { axleGrip, estimateSprint, estimateVmax, gearedTopSpeed, type VehicleDoc } from '../../game/vehicle/vehicles'
import { defaultActor, dps, hitsToKill, jumpDistance, jumpHeight, type ActorDoc } from '../../game/actors/actorspecs'
import { burstDps, defaultWeapon, dropAt, flightTime, magazineSeconds, shotsToKill, spreadRadiusAt, sustainedDps, type WeaponDoc } from '../../game/combat/weapons'
import type { Glance } from './formkit'

export const MPH = 2.23694
export const HP = 1.34102
const mph = (ms: number) => `${Math.round(ms * MPH)} mph`
const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** which end lets go first, in words */
export function balanceWords(doc: VehicleDoc): string {
  const g = axleGrip(doc.spec)
  const bias = g.front / g.rear
  if (!Number.isFinite(bias) || Math.abs(bias - 1) < 0.01) return 'Even'
  return bias < 1 ? 'Runs wide' : 'Tail slides'
}

export function vehicleGlance(doc: VehicleDoc): Glance[] {
  const top = estimateVmax(doc)
  const geared = gearedTopSpeed(doc.engine, doc.spec.wheelRadius)
  const sprint = estimateSprint(doc, 60 / MPH)
  const hp = doc.engine.power_kw * HP
  const hand = (k: string) => doc.profile.overrides?.[k] !== undefined
  const g = axleGrip(doc.spec)
  const off = Math.abs(g.front / g.rear - 1) * 100
  return [
    { label: 'Top speed', value: top > 0 ? mph(top) : '–', note: !(top > 0) ? undefined : hand('topSpeed') ? 'set by hand in Fine tuning' : geared > top + 0.5 ? 'power and air stop it' : 'the gearing stops it' },
    { label: '0 to 60 mph', value: sprint === null ? 'never' : `${sprint.toFixed(1)} s`, note: hand('powerPerKg') ? 'its pull is set by hand' : 'worked out, on a dry road' },
    { label: 'Power to weight', value: doc.spec.mass > 0 ? `${Math.round(hp / (doc.spec.mass / 1000))} hp per tonne` : '–', note: `${Math.round(hp)} hp, ${Math.round(doc.spec.mass)} kg` },
    { label: 'In a fast bend', value: balanceWords(doc), note: off < 1 ? 'both ends hold alike' : `${off.toFixed(0)}% less grip ${g.front < g.rear ? 'in front' : 'at the back'}` },
  ]
}

const fight = (r: { hits: number; seconds: number }) => (Number.isFinite(r.hits) ? many(r.hits, 'hit') : 'never')

export function actorGlance(doc: ActorDoc): Glance[] {
  const out = hitsToKill(doc, defaultActor('pedestrian'))
  const takes = shotsToKill(defaultWeapon('pistol'), doc.body.health, doc.body.armour)
  return [
    { label: 'Runs', value: mph(doc.move.run_ms), note: doc.move.fly_ms > 0 ? `flies at ${mph(doc.move.fly_ms)}` : `walks at ${(doc.move.walk_ms * MPH).toFixed(1)} mph` },
    { label: 'Jumps', value: `${jumpHeight(doc).toFixed(1)} m high`, note: `${jumpDistance(doc).toFixed(1)} m far from a run` },
    { label: 'Knocks out a person', value: fight(out), note: Number.isFinite(out.hits) ? `in ${out.seconds.toFixed(1)} s, ${dps(doc).toFixed(0)} damage a second` : 'its hits do nothing' },
    { label: 'Holds out against a pistol', value: Number.isFinite(takes.hits) ? many(takes.hits, 'hit') : 'for ever', note: `${doc.body.health} health${doc.body.armour > 0 ? `, ${Math.round(doc.body.armour * 100)}% armour` : ''}` },
  ]
}

export function weaponGlance(doc: WeaponDoc): Glance[] {
  const k = shotsToKill(doc, 100)
  const lasts = magazineSeconds(doc)
  const burst = burstDps(doc), sustained = sustainedDps(doc)
  const out: Glance[] = [
    { label: 'Knocks out a person', value: fight(k), note: Number.isFinite(k.hits) ? (k.hits === 1 ? 'at once' : `in ${k.seconds.toFixed(1)} s`) : 'it does no damage' },
    { label: 'Damage a second', value: burst.toFixed(0), note: Math.abs(burst - sustained) < 0.5 ? 'and it never has to stop' : `${sustained.toFixed(0)} counting reloads` },
  ]
  if (doc.kind === 'melee') return [...out, { label: 'Reach', value: `${doc.range_m} m`, note: doc.range_m <= 2 ? 'arm and weapon' : 'a long one' }]
  const wide = spreadRadiusAt(doc, doc.range_m) * 2
  out.push({ label: 'At its full range', value: `${doc.range_m} m`, note: wide < 0.05 ? 'hits where it points' : `lands within ${wide.toFixed(1)} m` })
  if (doc.muzzle_ms > 0) out.push({ label: 'Gets there in', value: `${flightTime(doc, doc.range_m).toFixed(2)} s`, note: `drops ${dropAt(doc, doc.range_m).toFixed(1)} m on the way` })
  if (Number.isFinite(lasts)) out.push({ label: 'A full load lasts', value: `${lasts.toFixed(1)} s`, note: `then ${doc.reload_s} s to reload` })
  return out
}
