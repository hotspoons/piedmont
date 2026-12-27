// The weather over the player, from whichever provider the choice names. main.ts ticks it and hands what it says
// to the clouds, the rain and the light.
import { mix, overcast, rainUnder, sight, smooth } from './relations'
import { preset, PRESETS, type PresetName } from './presets'
import { quietly } from './quiet'
import { pixels, Real, type RealOptions } from './real'
import { Simulated, type Place } from './simulated'
import { mixAir, type Air, type Cell, type WeatherProvider } from './state'

/** a preset, the simulation, or what the weather services say for the world clock's date and time */
export type WeatherChoice = PresetName | 'simulated' | 'real'
/** in the order the WEATHER knob counts them: saved worlds and levels hold the number, so new ones go last */
export const WEATHERS: WeatherChoice[] = ['clear', 'rain', 'sleet', 'snow', 'ice', 'cloudy', 'overcast', 'storm', 'simulated', 'real']
/** what one says to choose it by, for every picker */
export const weatherLabel = (w: WeatherChoice): string => (w === 'real' ? 'Real (US stations and forecast)' : w[0].toUpperCase() + w.slice(1))
/** the same on every picker: real weather asks somebody else's servers */
export const REAL_NOTE = 'Real asks the US National Weather Service and the Iowa Environmental Mesonet for the clock’s date and time, past or a week ahead. Their servers see your network address. Elsewhere it is simulated'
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

  /** how real weather is fetched; a test brings its own */
  private readonly net: Pick<RealOptions, 'ask' | 'pixels' | 'wait'>
  constructor(net: Pick<RealOptions, 'ask' | 'pixels' | 'wait'> = { ask: quietly, pixels }) { this.net = net }

  /** where real weather comes from at this moment (a station, the forecast, or why it is simulated); empty for the others */
  get source(): string {
    return this.provider instanceof Real ? this.provider.status : ''
  }

  private make(choice: WeatherChoice): WeatherProvider {
    if (choice === 'simulated') return new Simulated(this.place)
    if (choice !== 'real') return preset(choice)
    const real: Real = new Real(this.place, { ...this.net, changed: () => { if (this.provider === real) this.turnTo(real) } })
    return real
  }

  /** the map: its seed and its climate */
  setPlace(place: Place): void {
    this.place = place
    if (this.provider instanceof Real && this.provider.settle(place)) return
    if (this.choice === 'simulated' || this.choice === 'real') this.turnTo(this.make(this.choice))
  }

  choose(choice: WeatherChoice): void {
    if (choice === this.choice) return
    this.choice = choice
    this.turnTo(this.make(choice))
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
