// The atmosphere, computed rather than painted.
//
// The sky used to be two colours and a power curve, and the sun, the sky and the haze were three
// separate palettes that agreed only as far as somebody had tuned them to. The result was a sky
// about as strong as the sun (outdoors it is a fifth to a seventh of it) and far bluer than air,
// so every shadow was purple and nothing had any modelling in it.
//
// This integrates the real thing: Rayleigh, Mie and ozone through a spherical shell, single
// scattering along the view ray plus an isotropic multiple-scattering term (Hillaire 2020, "A
// Scalable and Production Ready Sky and Atmosphere"). Out of one integral come
//
//   the dome            a small table over (azimuth from the sun, elevation)
//   the sun's colour    the same air's transmittance along the sun's direction
//   the sky's light     the table, integrated over the hemisphere
//   the haze's colour   the table just above the horizon, toward the sun and away from it
//
// so they cannot disagree. It runs on the CPU: the table is 48 x 32, the sun moves slowly, and a
// table in JavaScript can be read back for the light without stalling the GPU.
//
// Units: the sun's irradiance above the atmosphere is 1 in every channel; `scale` in SkyModel turns
// that into the renderer's. No three.js here on purpose, so it can be tested in node.

export type RGB = [number, number, number]

const RG = 6360 // km, ground
const RT = 6460 // km, top of the air
const RAYLEIGH: RGB = [5.802e-3, 13.558e-3, 33.1e-3]
const RAYLEIGH_H = 8
const MIE_S = 3.996e-3
const MIE_A = 0.444e-3
const MIE_H = 1.2
const MIE_G = 0.78
const OZONE: RGB = [0.65e-3, 1.881e-3, 0.085e-3]
const EYE = 0.1 // km above sea level

/** the share of the air that is above a height, 1 at sea level */
export const airAbove = (km: number): number => Math.exp(-Math.max(0, km) / RAYLEIGH_H)
/** how far below level the horizon lies from a height, radians; 0 near the ground */
export const dipAt = (km: number): number => (km <= EYE ? 0 : Math.acos(RG / (RG + km)) - Math.acos(RG / (RG + EYE)))

export const SKY_W = 48
export const SKY_H = 32

const TW = 64
const TH = 24

/** distance along a ray from radius r with zenith cosine mu to the sphere of radius R (outer root) */
function toSphere(r: number, mu: number, R: number): number {
  const d = r * r * (mu * mu - 1) + R * R
  return d < 0 ? -1 : -r * mu + Math.sqrt(d)
}
function hitsGround(r: number, mu: number): boolean {
  return mu < 0 && r * r * (mu * mu - 1) + RG * RG >= 0
}

/** One amount of haze, with its transmittance table: everything that does not depend on the sun. */
class Air {
  private readonly trans = new Float32Array(TW * TH * 3)
  readonly mie: number
  constructor(mie: number) {
    this.mie = mie
    for (let j = 0; j < TH; j++) {
      const h = ((j / (TH - 1)) ** 2) * (RT - RG)
      for (let i = 0; i < TW; i++) {
        const x = (i / (TW - 1)) * 2 - 1
        const mu = Math.sign(x) * x * x // dense near the horizon
        const r = RG + h
        const o = (j * TW + i) * 3
        if (hitsGround(r + 1e-3, mu)) continue
        const len = Math.max(0, toSphere(r, mu, RT))
        const N = 40
        let t0 = 0
        let a = 0, b = 0, c = 0
        for (let k = 0; k < N; k++) {
          const t1 = len * ((k + 1) / N) ** 2
          const t = (t0 + t1) / 2
          const rr = Math.sqrt(r * r + t * t + 2 * r * mu * t)
          const e = this.extinction(rr - RG)
          const dt = t1 - t0
          a += e[0] * dt; b += e[1] * dt; c += e[2] * dt
          t0 = t1
        }
        this.trans[o] = Math.exp(-a); this.trans[o + 1] = Math.exp(-b); this.trans[o + 2] = Math.exp(-c)
      }
    }
  }

  private readonly ext: RGB = [0, 0, 0]
  extinction(h: number): RGB {
    const dr = Math.exp(-h / RAYLEIGH_H)
    const dm = Math.exp(-h / MIE_H) * this.mie * (MIE_S + MIE_A)
    const oz = Math.max(0, 1 - Math.abs(h - 25) / 15)
    this.ext[0] = RAYLEIGH[0] * dr + dm + OZONE[0] * oz
    this.ext[1] = RAYLEIGH[1] * dr + dm + OZONE[1] * oz
    this.ext[2] = RAYLEIGH[2] * dr + dm + OZONE[2] * oz
    return this.ext
  }

  transmittance(h: number, mu: number, out: RGB): RGB {
    const x = Math.sign(mu) * Math.sqrt(Math.abs(mu))
    const fx = Math.min(TW - 1.001, Math.max(0, (x * 0.5 + 0.5) * (TW - 1)))
    const fy = Math.min(TH - 1.001, Math.max(0, Math.sqrt(Math.max(0, h) / (RT - RG)) * (TH - 1)))
    const i = fx | 0, j = fy | 0
    const u = fx - i, v = fy - j
    const a = (j * TW + i) * 3, b = a + TW * 3
    for (let c = 0; c < 3; c++) {
      out[c] = (this.trans[a + c] * (1 - u) + this.trans[a + 3 + c] * u) * (1 - v) + (this.trans[b + c] * (1 - u) + this.trans[b + 3 + c] * u) * v
    }
    return out
  }
}

const airs = new Map<number, Air>()
function airFor(mie: number): Air {
  const key = Math.round(mie * 20) / 20
  let a = airs.get(key)
  if (!a) {
    if (airs.size > 8) airs.clear()
    a = new Air(key)
    airs.set(key, a)
  }
  return a
}

export interface SkyModel {
  /** SKY_W x SKY_H RGB radiance; x = azimuth from the sun 0..pi, y = sqrt of the way from the horizon (`dipAt`) to overhead */
  table: Float32Array
  /** the sun's irradiance on a surface facing it, after the air */
  sun: RGB
  /** the sky's irradiance on level ground */
  sky: RGB
  zenith: RGB
  /** mean radiance just above the horizon, on the sun's side and on the other */
  horizonSun: RGB
  horizonAway: RGB
}

/**
 * The sky for a sun elevation (degrees) and an amount of haze (1 = clean air, 2 to 4 = a humid
 * mid-Atlantic summer), from `eye` km up. The sun and the sky's light are the ground's in any case.
 */
export function computeSky(sunElevationDeg: number, mie: number, albedo = 0.15, eye = EYE): SkyModel {
  const air = airFor(mie)
  const el = (sunElevationDeg * Math.PI) / 180
  const sy = Math.sin(el), sx = Math.cos(el)
  const table = new Float32Array(SKY_W * SKY_H * 3)
  const r0 = RG + eye, dip = dipAt(eye)
  const T: RGB = [0, 0, 0]
  const sunT: RGB = [0, 0, 0]
  air.transmittance(EYE, sy, sunT)
  // the disc is half a degree across, so it sets over a few minutes, not at once
  const up = Math.min(1, Math.max(0, (sunElevationDeg + 0.85) / 0.6))
  const sun: RGB = [sunT[0] * up, sunT[1] * up, sunT[2] * up]
  // from high up the thick of the air is not at the eye but far off along the horizon
  const high = Math.min(1, Math.max(0, (eye - EYE) / 10)), N = 24 + Math.round(16 * high), near = 2.4 - 1.2 * high
  const g = MIE_G
  for (let j = 0; j < SKY_H; j++) {
    const elv = ((j / (SKY_H - 1)) ** 2) * (Math.PI / 2 + dip) - dip
    const vy = Math.sin(elv), vh = Math.cos(elv)
    const len = toSphere(r0, vy, RT)
    for (let i = 0; i < SKY_W; i++) {
      const az = (i / (SKY_W - 1)) * Math.PI
      const vx = vh * Math.cos(az)
      const cosT = vx * sx + vy * sy
      const pr = (3 / (16 * Math.PI)) * (1 + cosT * cosT)
      const pm = ((3 / (8 * Math.PI)) * (1 - g * g) * (1 + cosT * cosT)) / ((2 + g * g) * Math.pow(Math.max(1e-4, 1 + g * g - 2 * g * cosT), 1.5))
      let tr = 1, tg = 1, tb = 1
      let lr = 0, lg = 0, lb = 0
      let t0 = 0
      for (let k = 0; k < N; k++) {
        const t1 = len * ((k + 1) / N) ** near
        const t = (t0 + t1) / 2
        const dt = t1 - t0
        t0 = t1
        const y = r0 + vy * t
        const x = vx * t
        const z2 = (vh * vh - vx * vx) * t * t
        const r = Math.sqrt(y * y + x * x + z2)
        const h = r - RG
        const muS = (y * sy + x * sx) / r
        const e = air.extinction(h)
        const er = e[0], eg = e[1], eb = e[2]
        if (hitsGround(r, muS)) { T[0] = T[1] = T[2] = 0 } else air.transmittance(h, muS, T)
        const dr = Math.exp(-h / RAYLEIGH_H)
        const dm = Math.exp(-h / MIE_H) * mie * MIE_S
        // light that has bounced more than once arrives from everywhere: the lit fraction of the
        // shell around this point, with the ground's share, summed as a geometric series
        const lit = Math.max(0, Math.min(1, muS * 1.6 + 0.32))
        const ar = Math.exp(-er * 11), ag = Math.exp(-eg * 11), ab = Math.exp(-eb * 11)
        const ms = (0.5 * lit * (1 + albedo)) / (4 * Math.PI)
        const mr = ms * (1 - ar) / (1 - 0.62 * (1 - ar)) + ms * 0.35 * T[0]
        const mg = ms * (1 - ag) / (1 - 0.62 * (1 - ag)) + ms * 0.35 * T[1]
        const mb = ms * (1 - ab) / (1 - 0.62 * (1 - ab)) + ms * 0.35 * T[2]
        const sr = RAYLEIGH[0] * dr * (T[0] * pr + mr) + dm * (T[0] * pm + mr)
        const sg = RAYLEIGH[1] * dr * (T[1] * pr + mg) + dm * (T[1] * pm + mg)
        const sb = RAYLEIGH[2] * dr * (T[2] * pr + mb) + dm * (T[2] * pm + mb)
        // integrated analytically over the step (Hillaire), so long steps do not lose energy
        const xr = Math.exp(-er * dt), xg = Math.exp(-eg * dt), xb = Math.exp(-eb * dt)
        lr += (tr * sr * (1 - xr)) / er
        lg += (tg * sg * (1 - xg)) / eg
        lb += (tb * sb * (1 - xb)) / eb
        tr *= xr; tg *= xg; tb *= xb
      }
      const o = (j * SKY_W + i) * 3
      table[o] = lr; table[o + 1] = lg; table[o + 2] = lb
    }
  }

  const sky: RGB = [0, 0, 0]
  const zenith: RGB = [0, 0, 0]
  const horizonSun: RGB = [0, 0, 0]
  const horizonAway: RGB = [0, 0, 0]
  const at = (i: number, j: number, c: number) => table[(j * SKY_W + i) * 3 + c]
  for (let c = 0; c < 3; c++) {
    let e = 0
    for (let j = 0; j < SKY_H - 1; j++) {
      const a = ((j / (SKY_H - 1)) ** 2) * (Math.PI / 2)
      const b = (((j + 1) / (SKY_H - 1)) ** 2) * (Math.PI / 2)
      const w = (Math.sin(b) ** 2 - Math.sin(a) ** 2) / 2 // integral of sin cos
      let row = 0
      for (let i = 0; i < SKY_W - 1; i++) row += (at(i, j, c) + at(i + 1, j, c) + at(i, j + 1, c) + at(i + 1, j + 1, c)) / 4
      e += w * (row / (SKY_W - 1)) * 2 * Math.PI
    }
    sky[c] = e
    zenith[c] = at(0, SKY_H - 1, c)
    const j = 4 // about 1.5 degrees up
    const half = SKY_W / 2
    let s = 0, aw = 0
    for (let i = 0; i < half; i++) { s += at(i, j, c); aw += at(i + half, j, c) }
    horizonSun[c] = s / half
    horizonAway[c] = aw / half
  }
  return { table, sun, sky, zenith, horizonSun, horizonAway }
}

export const luminance = (c: ArrayLike<number>) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
