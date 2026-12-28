// How fast the engine turns of what one rides, sails or flies: the car has its gearbox (enginesound.ts), and this is for
// the rest. Speed and effort in, revs and throttle out; no state but what `RidingEngine` keeps.
import { Drivetrain } from '@apex/enginesim'

export interface EngineLoad {
  /** a motorcycle or a quad has gears; a hull and a fixed propeller are geared to their speed; a rotor is held at one speed */
  how: 'wheels' | 'boat' | 'wing' | 'rotor'
  /** m/s, and as fast as it goes */
  speed: number
  top: number
  /** 0…1 */
  effort: number
  /** a hull out of the water, wheels off the ground: nothing holds the engine back */
  free: boolean
  /** standing with nobody at the lever */
  parked: boolean
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))
/** a road motorcycle's, bottom to top against the top one */
const RATIOS = [2.9, 2.05, 1.55, 1.22, 1]

export class RidingEngine {
  rpm = 0
  pedal = 0
  private box: Drivetrain | null = null
  private key = ''

  reset(): void { this.box = null; this.rpm = 0; this.pedal = 0 }

  tick(dt: number, r: EngineLoad, idle: number, redline: number): void {
    if (!this.rpm) this.rpm = idle
    if (r.how === 'wheels') {
      const key = `${idle}:${redline}:${r.top}`
      if (!this.box || key !== this.key) {
        this.key = key
        // flat out in top gear is just short of the redline
        const finalDrive = (redline * 0.95 * 2 * Math.PI * 0.3) / (60 * Math.max(1, r.top))
        this.box = new Drivetrain({ gearRatios: [...RATIOS], finalDrive, tyreRadius: 0.3, idleRpm: idle, redlineRpm: redline, shiftUpRpm: idle + (redline - idle) * 0.8, shiftDownRpm: idle + (redline - idle) * 0.3, shiftSeconds: 0.14 })
      }
      this.box.update(r.speed, r.effort, dt)
      // pulling away the clutch slips: it turns faster than the wheels ask
      const slip = this.box.gear === 0 ? idle + (redline - idle) * 0.28 * clamp01(r.effort) : 0
      this.ease(Math.min(redline, Math.max(this.box.rpm, slip, r.free ? this.rpm + (redline - this.rpm) * r.effort * 0.3 : 0)), dt, 14)
      this.pedal = this.box.pedal
      return
    }
    const fast = clamp01(Math.abs(r.speed) / Math.max(1, r.top))
    let share: number
    if (r.how === 'boat') share = clamp01(r.effort * 0.45 + fast * 0.47 + (r.free ? 0.3 * r.effort : 0))
    // the air turns a propeller too, so it speeds up in a dive with the throttle where it was
    else if (r.how === 'wing') share = r.parked ? 0 : clamp01(r.effort * 0.8 + fast * 0.18)
    // a governor holds the blades at their speed, and the engine with them
    else share = r.parked ? 0 : 0.94 + 0.04 * r.effort
    this.ease(idle + (redline - idle) * share, dt, r.how === 'rotor' ? 0.9 : 3.5)
    this.pedal = r.how === 'rotor' ? (r.parked ? 0.05 : 0.45 + 0.5 * clamp01(r.effort)) : Math.max(0.05, clamp01(r.effort))
  }

  private ease(to: number, dt: number, k: number): void { this.rpm += (to - this.rpm) * Math.min(1, dt * k) }
}
