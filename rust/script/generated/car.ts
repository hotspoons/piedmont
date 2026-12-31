// Written by `cargo run -p piedmont-host --bin bindings` from rust/crates/core/src/bind.rs. Not to be changed here.
/** the core's memory, seen four ways, and where the first one lies in it */
let F: Float64Array = new Float64Array(0), U: Uint32Array = new Uint32Array(0), I: Int32Array = new Int32Array(0), B: Uint8Array = new Uint8Array(0), at = 0
let L: Record<'size' | 'x' | 'y' | 'yaw' | 'v' | 'half' | 'road' | 'lane' | 's' | 'pace' | 'keen' | 'a' | 'b' | 't' | 's0' | 'obeys' | 'held' | 'out' | 'braking' | 'signal' | 'gap' | 'leader' | 'kind', number>
/** Called again whenever the memory may have moved: every `Car` anybody holds is good again. */
export function look(buffer: ArrayBufferLike, from: number, layout?: string) {
  if (layout) L = JSON.parse(layout) as typeof L
  if (F.buffer !== buffer || F.length === 0) { F = new Float64Array(buffer); U = new Uint32Array(buffer); I = new Int32Array(buffer); B = new Uint8Array(buffer) }
  at = from
}

/** a car in the traffic, and whoever drives it */
export class Car {
  /** which one: a window can be moved to another */
  i = 0
  constructor(i = 0) { this.i = i }
  /** metres east */
  get x(): number { return F[(at + this.i * L.size + L.x) >> 3] }
  /** metres north */
  get y(): number { return F[(at + this.i * L.size + L.y) >> 3] }
  /** radians from east, anticlockwise */
  get yaw(): number { return F[(at + this.i * L.size + L.yaw) >> 3] }
  /** m/s */
  get v(): number { return F[(at + this.i * L.size + L.v) >> 3] }
  set v(v: number) { if (!Number.isFinite(v)) throw new TypeError('Car.v is a number'); F[(at + this.i * L.size + L.v) >> 3] = v }
  /** half its length, m */
  get half(): number { return F[(at + this.i * L.size + L.half) >> 3] }
  set half(v: number) { if (!Number.isFinite(v)) throw new TypeError('Car.half is a number'); F[(at + this.i * L.size + L.half) >> 3] = v }
  /** the road it is on, by number */
  get road(): number { return U[(at + this.i * L.size + L.road) >> 2] }
  /** 0 by the middle */
  get lane(): number { return I[(at + this.i * L.size + L.lane) >> 2] }
  /** metres along the road, the way it goes */
  get s(): number { return F[(at + this.i * L.size + L.s) >> 3] }
  /** how fast it goes for what is allowed, 1 for the driver's own habit */
  get pace(): number { return F[(at + this.i * L.size + L.pace) >> 3] }
  set pace(v: number) { if (!Number.isFinite(v)) throw new TypeError('Car.pace is a number'); F[(at + this.i * L.size + L.pace) >> 3] = v }
  /** the share of the limit this driver keeps to */
  get keen(): number { return F[(at + this.i * L.size + L.keen) >> 3] }
  set keen(v: number) { if (!Number.isFinite(v)) throw new TypeError('Car.keen is a number'); F[(at + this.i * L.size + L.keen) >> 3] = v }
  /** the hardest it pulls away, m/s² */
  get a(): number { return F[(at + this.i * L.size + L.a) >> 3] }
  set a(v: number) { if (!Number.isFinite(v)) throw new TypeError('Car.a is a number'); F[(at + this.i * L.size + L.a) >> 3] = v }
  /** the braking it finds comfortable, m/s² */
  get b(): number { return F[(at + this.i * L.size + L.b) >> 3] }
  set b(v: number) { if (!Number.isFinite(v)) throw new TypeError('Car.b is a number'); F[(at + this.i * L.size + L.b) >> 3] = v }
  /** the headway it keeps, s */
  get t(): number { return F[(at + this.i * L.size + L.t) >> 3] }
  set t(v: number) { if (!Number.isFinite(v)) throw new TypeError('Car.t is a number'); F[(at + this.i * L.size + L.t) >> 3] = v }
  /** the gap it leaves standing, m */
  get s0(): number { return F[(at + this.i * L.size + L.s0) >> 3] }
  set s0(v: number) { if (!Number.isFinite(v)) throw new TypeError('Car.s0 is a number'); F[(at + this.i * L.size + L.s0) >> 3] = v }
  /** whether a red light means stop */
  get obeys(): boolean { return B[at + this.i * L.size + L.obeys] !== 0 }
  set obeys(v: boolean) { B[at + this.i * L.size + L.obeys] = v ? 1 : 0 }
  /** not driven: it stands, and others see it */
  get held(): boolean { return B[at + this.i * L.size + L.held] !== 0 }
  set held(v: boolean) { B[at + this.i * L.size + L.held] = v ? 1 : 0 }
  /** no place on the road just now */
  get out(): boolean { return B[at + this.i * L.size + L.out] !== 0 }
  /** its brake lamps */
  get braking(): boolean { return B[at + this.i * L.size + L.braking] !== 0 }
  /** indicator: -1 left, 1 right */
  get signal(): number { return I[(at + this.i * L.size + L.signal) >> 2] }
  /** metres to whoever is ahead */
  get gap(): number { return F[(at + this.i * L.size + L.gap) >> 3] }
  /** who that is, or -1 */
  get leader(): number { return I[(at + this.i * L.size + L.leader) >> 2] }
  /** what kind of driver, by number: `traffic.assign` */
  get kind(): number { return U[(at + this.i * L.size + L.kind) >> 2] }
}
