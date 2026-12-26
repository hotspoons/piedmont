// The weather over the player, from whichever provider the choice names. main.ts ticks it and hands what it says
// to the clouds, the rain and the light.
import { mix, overcast, rainUnder, sight, smooth } from './relations'
import { preset, PRESETS, type PresetName } from './presets'
import { Simulated, type Place } from './simulated'
import { mixAir, type Air, type Cell, type WeatherProvider } from './state'

/** a preset, or the simulation */
export type WeatherChoice = PresetName | 'simulated'
/** in the order the WEATHER knob counts them: saved worlds and levels hold the number, so new ones go last */
export const WEATHERS: WeatherChoice[] = ['clear', 'rain', 'sleet', 'snow', 'ice', 'cloudy', 'overcast', 'storm', 'simulated']
/** names other places have used for these */
export const WEATHER_ALSO: Record<string, WeatherChoice> = { cloud: 'cloudy', wet: 'overcast' }

/** seconds one choice takes to turn into the next */
const TURN = 7

export class WeatherSystem {
  choice: WeatherChoice = 'clear'
  /** the air over the eye, with the rain of whatever cell stands there in it */
  air: Air = PRESETS.clear
  cells: Cell[] = []
  /** 0 to 1, how grey a day it is here */
  grey = 0
  private provider: WeatherProvider = preset('clear')
  private place: Place = { lat: 39, lon: -77 }
  private before: { air: Air; cells: Cell[] } | null = null
  private turned = 1
  private last = -Infinity
  private started = false

  /** the map: its seed and its climate */
  setPlace(place: Place): void {
    this.place = place
    if (this.choice === 'simulated') this.turnTo(new Simulated(place))
  }

  choose(choice: WeatherChoice): void {
    if (choice === this.choice) return
    this.choice = choice
    this.turnTo(choice === 'simulated' ? new Simulated(this.place) : preset(choice))
  }

  private turnTo(provider: WeatherProvider): void {
    // from what is up there now, not from what was chosen before: one may change one's mind half way
    this.before = this.started ? { air: this.air, cells: this.cells } : null
    this.turned = this.before ? 0 : 1
    this.provider = provider
    this.last = -Infinity
  }

  get turning(): boolean {
    return this.turned < 1
  }

  /**
   * `now` is the world's clock, `dt` real seconds. True when anything moved. Twice a second is plenty: nothing in
   * it is faster than a storm's top, ten metres a second.
   */
  tick(now: number, dt: number, x: number, z: number, clock: number): boolean {
    if (this.turned < 1) this.turned = Math.min(1, this.turned + dt / TURN)
    if (clock - this.last < 0.5 && clock >= this.last) return false
    this.last = clock
    this.started = true
    let air = this.provider.at(x, z, now), cells = this.provider.cells(x, z, now)
    if (this.before && this.turned < 1) {
      const t = smooth(0, 1, this.turned), fade = (c: Cell[], k: number) => c.map((v) => ({ ...v, tower: v.tower * k, anvil: v.anvil * k, rain: v.rain * k, flashes: v.flashes * k }))
      air = mixAir(this.before.air, air, t)
      cells = [...fade(this.before.cells, 1 - t), ...fade(cells, t)].filter((c) => c.tower + c.anvil > 0.01)
    } else this.before = null
    this.cells = cells
    this.grey = overcast(air, cells, x, z)
    const shower = rainUnder(cells, x, z)
    if (shower > 0.05) {
      const rain = air.rain + shower
      air = { ...air, rain, rainKind: air.rain > 0.05 ? air.rainKind : air.temperature > 1.5 ? 'rain' : 'snow', visibility: Math.min(air.visibility, mix(air.visibility, sight(0.7, rain, 'rain'), Math.min(1, shower))) }
    }
    this.air = air
    return true
  }
}
