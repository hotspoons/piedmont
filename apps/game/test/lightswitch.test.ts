import { expect, it } from 'vitest'
import { LightSwitch } from '../src/game/vehicle/lightswitch'

const car = {}, plane = {}

it('the lamps follow the night until the switch is worked', () => {
  const s = new LightSwitch()
  expect(s.level(car, true, 1)).toBe(1)
  expect(s.level(car, false, 0)).toBe(0)
  s.say(car, false, 1)
  expect(s.level(car, false, 0)).toBe(1)
})

it('lamps put out hold in that vehicle until the night changes', () => {
  const s = new LightSwitch()
  s.say(car, true, 0)
  expect(s.level(car, true, 1)).toBe(0)
  expect(s.level(car, false, 0)).toBe(0)
  expect(s.level(car, true, 1)).toBe(1)
})

it('lamps put out in an aircraft leave the car after it lit', () => {
  const s = new LightSwitch()
  s.say(plane, true, 0)
  expect(s.level(plane, true, 1)).toBe(0)
  expect(s.level(car, true, 1)).toBe(1)
  // and the aircraft, got into again, has them on
  expect(s.level(plane, true, 1)).toBe(1)
})

it('a new one of the same kind has its lamps on', () => {
  const s = new LightSwitch()
  s.say(plane, true, 0)
  s.forget()
  expect(s.level(plane, true, 1)).toBe(1)
})
