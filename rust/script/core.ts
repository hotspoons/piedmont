// `@apex/core`: the core's types as a game's code has them. The same file runs in a page over the wasm core and in
// the native host over the Rust one; what differs is the `Floor` under it, which the host brings.
//
// A `Car` is a window on the core's own memory, not a copy: reading and writing a field is a typed array access. A new
// kind of driver is data, and, when it wants a say of its own, one function; not a subclass, because the thing itself
// lives on the other side and there are thousands of it.
import { Car, look } from './generated/car'

export { Car }

/** what a host brings: the core's memory and one door into it */
export interface Floor {
  layout: string
  count(): number
  /** the cars; the numbers of the cars being asked about; and what was decided for each. Asked again after every call. */
  cars(): [ArrayBufferLike, number]
  which(): [ArrayBufferLike, number]
  part(): [ArrayBufferLike, number]
  /** see `Op` */
  op(code: number, ...a: number[]): number
}
export const Op = { step: 0, kind: 1, assign: 2, now: 3 } as const

export interface KindSpec {
  /** start from another kind; absent: the ordinary driver */
  extends?: string
  /** the share of the limit kept to */
  keen?: number
  /** m/s²: the hardest it pulls away, and the braking it finds comfortable */
  a?: number
  b?: number
  /** s of headway and m of gap at rest */
  t?: number
  s0?: number
  /** half its length, m */
  half?: number
  /** how fast it goes for what is allowed */
  pace?: number
  /**
   * One step of it, overridden: what this car does now, m/s². `core` is what the core decided. It is called once a step for
   * each car of the kind that is being driven. The `car` is lent: it is another one at the next call.
   */
  decide?(car: Car, core: number, dt: number): number
}
const NUMBERS = ['keen', 'a', 'b', 't', 's0', 'half', 'pace'] as const

export class Traffic {
  private kinds = new Map<string, { id: number; spec: KindSpec }>()
  private deciders: (KindSpec['decide'] | undefined)[] = []
  private lent = new Car()
  private readonly floor: Floor
  /** a decider that threw, by its kind's name. It is not asked again: the core decides for those. */
  readonly errors: Record<string, string> = {}
  constructor(floor: Floor) { this.floor = floor; look(...floor.cars(), floor.layout) }

  get count(): number { return this.floor.count() }
  /** a window on one car. `car.i = 7` moves it to another. */
  car(i: number): Car {
    if (!(Number.isInteger(i) && i >= 0 && i < this.count)) throw new RangeError(`there is no car ${i}`)
    return new Car(i)
  }
  *[Symbol.iterator](): Generator<Car> { for (let i = 0; i < this.count; i++) yield new Car(i) }

  /** adds a kind of driver */
  define(name: string, spec: KindSpec): void {
    if (this.kinds.has(name)) throw new Error(`there is a kind '${name}' already`)
    const base = spec.extends === undefined ? {} : this.kinds.get(spec.extends)?.spec
    if (!base) throw new Error(`'${name}' extends '${spec.extends}', which is not a kind`)
    const all: KindSpec = { ...base, ...spec }
    for (const k of NUMBERS) if (all[k] !== undefined && !Number.isFinite(all[k])) throw new TypeError(`${name}.${k} is a number`)
    const id = this.op(Op.kind, ...NUMBERS.map((k) => all[k] ?? NaN), all.decide ? 1 : 0)
    this.kinds.set(name, { id, spec: all })
    this.deciders[id] = all.decide
  }
  /** makes a car one of a kind */
  assign(car: Car, kind: string): void {
    const k = this.kinds.get(kind)
    if (!k) throw new Error(`there is no kind '${kind}'`)
    this.op(Op.assign, car.i, k.id)
  }
  step(dt: number, times = 1): void { this.op(Op.step, dt, times) }

  /** the host's side of `decide`: cars `0..n` of `which`, all of one kind */
  each(kind: number, n: number, dt: number): boolean {
    const decide = this.deciders[kind]
    if (!decide) return false
    look(...this.floor.cars())
    const [wb, wa] = this.floor.which(), [pb, pa] = this.floor.part(), which = new Uint32Array(wb, wa, n), part = new Float64Array(pb, pa, n), car = this.lent
    try {
      for (let k = 0; k < n; k++) { car.i = which[k]; part[k] = decide(car, part[k], dt) }
    } catch (e) {
      this.deciders[kind] = undefined
      for (const [name, v] of this.kinds) if (v.id === kind) this.errors[name] = String(e)
      return false
    }
    return true
  }
  private op(code: number, ...a: number[]): number {
    const r = this.floor.op(code, ...a)
    // the core may have moved
    look(...this.floor.cars())
    return r
  }
}

/** the one the host made, for a game to import */
export let traffic: Traffic
export function start(floor: Floor): Traffic {
  traffic = new Traffic(floor)
  Object.assign(globalThis, { __each: (kind: number, n: number, dt: number) => traffic.each(kind, n, dt) })
  return traffic
}
