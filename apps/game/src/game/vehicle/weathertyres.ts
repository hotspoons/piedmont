// What the weather leaves of a tyre's grip. The weather has always said so (visuals/weather.ts `grip`, by way of the
// WEATHER_GRIP_SCALE knob) and the hand-written car read it; the one that drives now never did, so ice held like asphalt.
import type { Vehicle } from '@apex/engine/physics/vehicle'
import * as T from '../../tuning'

/** every grip the engine gives a wheel, on any surface, is what it would be dry times this. Before a rig is put on. */
export function weatherTyres(v: Vehicle, left: () => number = () => T.WEATHER_GRIP_SCALE): void {
  const c = v.controller, slip = c.setWheelFrictionSlip.bind(c)
  c.setWheelFrictionSlip = (i, x) => slip(i, x === null ? x : x * left())
}
