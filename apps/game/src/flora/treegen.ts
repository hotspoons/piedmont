// The tree generator.
//
// Forked from @dgreenheck/ez-tree (MIT, Copyright (c) 2024 Daniel Greenheck; licence text in
// ./LICENSE-ez-tree). What is kept is its method: a queue of branches, each swept as rings along a
// randomly perturbed path, children seeded from the parent's rings, leaves as cards on the last
// level. What is ours:
//
//   form       limbs grow to a crown ENVELOPE (a height, a base, a radius and a profile), so a
//              species is the shape of its crown and not a product of branch lengths
//   trunk      root flare with buttresses, a taper that loses wood where limbs leave, limbs that
//              start inside the parent with a collar
//   leaves     cards are twigs from the species' sheet (leafatlas.ts) at real size
//   shading    normals bent toward the crown's surface; occlusion from a voxel grid of the leaves
//   detail     every card and small branch has a RANK, buffers are in rank order, and each vertex
//              knows its offset from its own centre, so the shader can thin a crown continuously
//              (lodmath.ts)
//
// Pure arithmetic: no canvas, no renderer, so it runs in tests. Y is up, the foot is the origin.
import * as THREE from 'three'
import { rng } from './leafatlas'
import { BUCKETS } from './lodmath'

export type Profile = 'dome' | 'round' | 'cone' | 'spire' | 'vase' | 'column' | 'flat' | 'open'

export interface TreeForm {
  /** native height, metres; instances scale to the measured height */
  height: number
  /** trunk radius at breast height */
  trunk: number
  /** where the crown starts, share of height */
  base: number
  /** crown radius, metres */
  crown: number
  profile: Profile
  /** share of height at which the leader breaks up into limbs; 1 = one straight stem to the top */
  fork: number
  limbs: number
  /** degrees from straight up, for the lowest and the highest limbs */
  angle: [number, number]
  /** + limbs turn up as they go, - they droop */
  lift: number
  gnarl: number
  /** side branches a limb, and their length as a share of it */
  subs: number
  subLength: number
  /** fine twigs a side branch */
  twigs?: number
  cards: number
  /** how far a twig hangs, 0 … 1; on a palm, radians from the youngest frond to the oldest */
  hang?: number
  flare?: number
  buttress?: number
  /** several stems from one root (shrubs, river birch) */
  stems?: number
  /** limbs in whorls (pines) */
  whorl?: number
  /** a palm: no limbs, `cards` fronds from the top of the stem */
  palm?: boolean
  /** dead stubs below the crown (Virginia pine) */
  stubs?: number
}

export interface Plant {
  wood: THREE.BufferGeometry
  leaves: THREE.BufferGeometry
  /** index counts of each prefix in lodmath BUCKETS */
  woodPrefix: number[]
  /** the same tree for the sun, always in coarse rings: how much of the index from castStart */
  castPrefix: number[]
  castStart: number
  leafPrefix: number[]
  /** where each of them starts: the last two run over half the rings and half the sides of the same vertices */
  woodStart: number[]
  height: number
  /** the crown's bounding cylinder, metres */
  radius: number
  cards: number
}

const profileAt = (p: Profile, t: number): number => {
  const u = Math.min(1, Math.max(0, t))
  switch (p) {
    case 'dome': return Math.pow(Math.max(0, 1 - Math.pow(u, 2.4)), 0.6) * (0.72 + 0.28 * Math.min(1, u * 4))
    case 'round': return Math.sqrt(Math.max(0, 1 - Math.pow(2 * u - 0.9, 2) / 1.22))
    case 'cone': return Math.max(0.03, 1 - u) * (0.75 + 0.25 * Math.min(1, u * 6))
    case 'spire': return Math.max(0.03, Math.pow(1 - u, 0.8)) * (0.85 + 0.15 * Math.min(1, u * 8))
    case 'vase': return Math.max(0.05, Math.pow(Math.sin(Math.PI * (0.12 + 0.8 * Math.pow(u, 0.9))), 0.8))
    case 'column': return Math.pow(Math.max(0, 1 - Math.pow(u, 3)), 0.6) * (0.6 + 0.4 * Math.min(1, u * 3))
    case 'flat': return Math.pow(Math.max(0, 1 - Math.pow(u, 5)), 0.5) * (0.45 + 0.55 * u)
    case 'open': return Math.sqrt(Math.max(0, 1 - Math.pow(1.7 * u - 0.75, 2)))
  }
}

interface Ring { p: THREE.Vector3; d: THREE.Vector3; r: number; /** at a joint: the parent's axis there, how far to take its roundness, and where the skin lies in a direction */ axis?: THREE.Vector3; k?: number; skin?: (e: THREE.Vector3) => THREE.Vector3 }
interface Branch { rings: Ring[]; segs: number; rank: number; level: number; flex: number }

const UP = new THREE.Vector3(0, 1, 0)
/** a stem as thick as a finger: no round section, no joints, and its leaves hide the twigs */
export const SHRUB_DETAIL = 0.25
const sparse = (r: Ring[], n: number) => r.filter((_, i) => i % n === 0 || i === r.length - 1)

export function growPlant(f: TreeForm, card: number, seed = 1, detail = 1, cover = 0.4): Plant {
  const rnd = rng(seed)
  const pm = (v: number) => (rnd() - 0.5) * 2 * v
  const small = detail <= SHRUB_DETAIL
  const H = f.height
  const y0 = H * f.base
  const branches: Branch[] = []
  /** places a twig card can stand: a point, a direction, a weight */
  const seats: { p: THREE.Vector3; d: THREE.Vector3; w: number }[] = []

  const envelope = (y: number) => f.crown * profileAt(f.profile, (y - y0) / Math.max(0.01, H - y0))

  /** sweep a path: heading `d`, turning by its own momentum, by gnarl and toward up or down */
  const sweep = (p: THREE.Vector3, d: THREE.Vector3, len: number, n: number, r0: number, r1: number, gnarl: number, lift: number, power = 1): Ring[] => {
    const rings: Ring[] = []
    const q = p.clone(), dir = d.clone().normalize()
    const turn = new THREE.Vector3()
    for (let i = 0; i <= n; i++) {
      const t = i / n
      rings.push({ p: q.clone(), d: dir.clone(), r: r0 + (r1 - r0) * Math.pow(t, power) })
      q.addScaledVector(dir, len / n)
      // the perturbation has memory, so a limb bends in elbows and does not shiver
      turn.multiplyScalar(0.55).add(new THREE.Vector3(pm(gnarl), pm(gnarl * 0.6), pm(gnarl)))
      dir.add(turn).addScaledVector(UP, lift / n).normalize()
    }
    return rings
  }
  const at = (rings: Ring[], t: number): Ring => {
    const x = Math.min(rings.length - 1.001, Math.max(0, t * (rings.length - 1)))
    const i = Math.floor(x), k = x - i
    const a = rings[i], c = rings[i + 1]
    return { p: a.p.clone().lerp(c.p, k), d: a.d.clone().lerp(c.d, k).normalize(), r: a.r + (c.r - a.r) * k }
  }
  const seat = (rings: Ring[], from: number, w: number) => {
    const n = Math.max(3, Math.round(rings.length * 1.5))
    for (let i = 0; i < n; i++) {
      const c = at(rings, from + ((1 - from) * (i + rnd())) / n)
      seats.push({ p: c.p, d: c.d, w })
    }
  }

  const stems = f.stems ?? 1
  for (let s = 0; s < stems; s++) {
    const lean = stems > 1 ? 0.28 + rnd() * 0.3 : f.fork >= 0.85 ? 0.012 : 0.03
    const az0 = (s / stems) * Math.PI * 2 + rnd()
    const foot = stems > 1 ? new THREE.Vector3(Math.cos(az0) * f.trunk * 1.6, 0, Math.sin(az0) * f.trunk * 1.6) : new THREE.Vector3()
    const tall = H * (stems > 1 ? 0.78 + 0.2 * rnd() : 1)
    const straight = f.palm || f.fork >= 1
    const trunk = sweep(foot.clone().setY(-0.7), new THREE.Vector3(Math.cos(az0) * lean, 1, Math.sin(az0) * lean), tall * (f.palm ? 1 : 0.97) + 0.7, straight ? 22 : 20, f.trunk * 1.12, f.palm ? f.trunk * 0.8 : f.trunk * 0.07, f.gnarl * (f.palm ? 0.03 : f.fork >= 0.85 ? 0.014 : 0.07), f.fork >= 0.85 ? 0.9 : 0.25, f.palm ? 1 : 0.82)
    // a stem that forks hands most of its wood to the limbs there
    if (!straight) for (const r of trunk) { const t = r.p.y / tall; if (t > f.fork) r.r *= 1 - 0.5 * Math.min(1, (t - f.fork) / 0.14) }
    branches.push({ rings: small ? sparse(trunk, 3) : trunk, segs: small ? 4 : 2 * Math.max(7, Math.round(9 * detail)), rank: 0, level: 0, flex: 0.05 })
    if (f.palm) {
      seats.push({ p: trunk[trunk.length - 1].p, d: UP.clone(), w: 1 })
      continue
    }
    seat(trunk, 0.86, 0.6)

    const nl = Math.max(2, Math.round(f.limbs / stems))
    let az = rnd() * Math.PI * 2
    for (let i = 0; i < nl; i++) {
      let u = (i + 0.25 + rnd() * 0.5) / nl
      if (f.whorl) u = (Math.floor(i / f.whorl) + 0.3 + rnd() * 0.12) / Math.ceil(nl / f.whorl)
      az += f.whorl ? (Math.PI * 2) / f.whorl + pm(0.35) + (i % f.whorl === 0 ? 0.6 : 0) : 2.39996 + pm(0.45)
      // limbs leave a forking stem below the crown they fill, and an upright stem level with it
      const yb = straight ? y0 + (H * 0.98 - y0) * u : y0 * 0.82 + (H * Math.max(f.fork + 0.12, 0.6) - y0 * 0.82) * u
      const from = at(trunk, Math.min(0.97, (yb + 0.7) / (tall + 0.7)))
      const ang = ((f.angle[0] + (f.angle[1] - f.angle[0]) * u) * Math.PI) / 180 + pm(0.13)
      const dir = new THREE.Vector3(Math.cos(az) * Math.sin(ang), Math.cos(ang), Math.sin(az) * Math.sin(ang))
      // walk out until the envelope is met: that is how long this limb is
      const probe = from.p.clone(), pd = dir.clone()
      let len = 0
      const step = Math.max(0.1, f.crown / 14)
      while (len < H) {
        probe.addScaledVector(pd, step)
        pd.addScaledVector(UP, (f.lift * step) / f.crown).normalize()
        len += step
        const e = envelope(Math.max(y0 + 0.02 * H, probe.y))
        if (probe.y > H * 0.985 || Math.hypot(probe.x - foot.x * 0.5, probe.z - foot.z * 0.5) > e) break
      }
      len = Math.min(f.crown * 1.35, Math.max(f.crown * 0.12, len * (0.8 + rnd() * 0.28)))
      const r0 = Math.min(from.r * 0.72, Math.max(0.006, f.trunk * (straight ? 0.2 : 0.42) * Math.sqrt(Math.min(1.3, len / f.crown))))
      const limb = sweep(from.p.clone(), dir, len, 9, r0, Math.max(0.004, r0 * 0.14), f.gnarl * 0.2, (f.lift * len) / f.crown, 0.8)
      // The joint. The limb's first ring lies ON the parent's skin, an ellipse wider than the limb, and
      // the next ones draw it in: a collar. (Rings square to the limb, starting inside the parent, came
      // out through its side as a long pointed tongue wherever the angle was small.)
      const reachOf = (e: THREE.Vector3): number => {
        const we = e.dot(from.d), wd = dir0.dot(from.d), R = from.r * 0.95
        const A = Math.max(0.03, 1 - wd * wd), B = -we * wd * wide, C = wide * wide * (1 - we * we) - R * R
        return (-B + Math.sqrt(Math.max(0, B * B - A * C))) / A
      }
      const dir0 = dir.clone().normalize(), wide = Math.min(r0 * 1.45, from.r * 0.86)
      const e1 = new THREE.Vector3().crossVectors(dir0, from.d).normalize(), e2 = new THREE.Vector3().crossVectors(e1, dir0)
      const reach = Math.min(len * 0.45, Math.max(reachOf(e2), reachOf(e2.clone().negate()), reachOf(e1)) + r0 * 1.8)
      const joint: Ring[] = [0, 0.22, 0.55, 1].map((t) => {
        const c = at(limb, (reach * t) / len), r = c.r + (wide - c.r) * (1 - t) * (1 - t)
        const skin = (e: THREE.Vector3) => {
          const s0 = Math.min(reach, reachOf(e)), s1 = s0 + (reach - s0) * t
          return (t ? at(limb, s1 / len).p : from.p.clone().addScaledVector(dir0, s1)).addScaledVector(e, r)
        }
        return { ...c, r, skin, axis: from.p.clone().addScaledVector(from.d, c.p.clone().sub(from.p).dot(from.d)), k: (1 - t) * (1 - t) }
      })
      const whole = joint.concat(limb.filter((_, j) => (j * len) / 9 > reach * 1.15))
      branches.push({ rings: small ? sparse(limb, 3) : whole, segs: small ? 3 : 2 * Math.max(straight ? 2 : 4, Math.round((straight ? 2.5 : 4.5) * detail)), rank: 0.02 + 0.06 * rnd(), level: 1, flex: 0.35 })
      seat(limb, straight ? 0.3 : 0.55, 1)

      const ns = Math.max(1, Math.round(f.subs * (0.6 + 0.5 * (len / f.crown))))
      for (let k = 0; k < ns; k++) {
        const t = (straight ? 0.22 : 0.3) + ((k + rnd() * 0.7) / ns) * 0.68
        const c = at(limb, t)
        const side = new THREE.Vector3().crossVectors(c.d, UP).normalize()
        if (side.lengthSq() < 0.1) side.set(1, 0, 0)
        const up2 = new THREE.Vector3().crossVectors(side, c.d).normalize()
        const roll = f.whorl || straight ? (k % 2 ? 0 : Math.PI) + pm(0.5) : k * 2.39996 + pm(0.4)
        const out = side.multiplyScalar(Math.cos(roll)).addScaledVector(up2, Math.sin(roll))
        const d2 = c.d.clone().multiplyScalar(0.62).addScaledVector(out, 0.8).normalize()
        const l2 = len * f.subLength * (1.15 - 0.6 * t) * (0.75 + rnd() * 0.5)
        const r2 = Math.min(c.r * 0.75, Math.max(0.004, r0 * 0.4))
        const sub = sweep(c.p, d2, l2, 5, r2, Math.max(0.0025, r2 * 0.25), f.gnarl * 0.26, (f.lift * l2) / f.crown * 1.1)
        branches.push({ rings: small ? sparse(sub, 3) : sub, segs: Math.max(3, Math.round(4 * detail)), rank: 0.12 + 0.86 * rnd(), level: 2, flex: 0.7 })
        seat(sub, 0.3, 0.7)
        // the third order: the fine wood that carries the leaves and fills the space between limbs
        const nt = Math.max(2, Math.round((f.twigs ?? 5) * (0.5 + 0.7 * Math.min(1.4, l2 / (f.crown * 0.4)))))
        for (let q = 0; q < nt; q++) {
          const c3 = at(sub, 0.2 + ((q + rnd()) / nt) * 0.78)
          const a3 = q * 2.39996 + pm(0.5)
          const s3 = new THREE.Vector3().crossVectors(c3.d, UP)
          if (s3.lengthSq() < 0.05) s3.set(1, 0, 0)
          s3.normalize()
          const o3 = s3.clone().multiplyScalar(Math.cos(a3)).addScaledVector(s3.clone().cross(c3.d), Math.sin(a3))
          const d3 = c3.d.clone().multiplyScalar(0.55).addScaledVector(o3, 0.85).normalize()
          const l3 = Math.max(card * 0.5, l2 * 0.5 * (0.6 + rnd() * 0.7))
          const tw = sweep(c3.p, d3, l3, 2, Math.min(c3.r * 0.8, Math.max(0.0035, r2 * 0.4)), 0.002, f.gnarl * 0.34, (f.lift * l3) / f.crown)
          if (!small) branches.push({ rings: tw, segs: 3, rank: 0.3 + 0.7 * rnd(), level: 3, flex: 0.9 })
          seat(tw, 0.15, 1)
        }
      }
    }
    for (let i = 0; i < (f.stubs ?? 0); i++) {
      const c = at(trunk, f.base * (0.35 + 0.65 * rnd()))
      const a = rnd() * Math.PI * 2
      branches.push({ rings: sweep(c.p, new THREE.Vector3(Math.cos(a), pm(0.25), Math.sin(a)), f.crown * (0.12 + 0.3 * rnd()), 4, 0.022, 0.006, f.gnarl * 0.3, -0.1), segs: 4, rank: 0.2 + 0.7 * rnd(), level: 2, flex: 0.2 })
    }
  }

  // --- twig cards --------------------------------------------------------------------------------
  // leaf area, not a card count: about five layers of leaf over the ground the crown covers (more for
  // a tall narrow crown, whose sides carry leaf too), whatever share of a card the species' twig fills
  const footprint = Math.PI * f.crown * (f.crown + (H - y0) * 0.45)
  const want = (footprint * 4.2 * (f.cards / 2600)) / (card * card * 0.92 * cover)
  const nCards = Math.round(f.palm ? f.cards : Math.min(7500, Math.max(12, want)))
  const cum: number[] = []
  let total = 0
  for (const s of seats) cum.push((total += s.w))
  const centre = new THREE.Vector3(0, y0 + (H - y0) * 0.42, 0)
  const cards: { p: THREE.Vector3; d: THREE.Vector3; n: THREE.Vector3; size: number }[] = []
  for (let i = 0; i < nCards; i++) {
    if (f.palm) {
      // fronds by the golden angle: young ones stand up, old ones hang against the stem
      const age = (i + 0.5) / nCards, a = i * 2.39996
      const el = 1.3 - (f.hang ?? 2.1) * age
      const d = new THREE.Vector3(Math.cos(a) * Math.cos(el), Math.sin(el), Math.sin(a) * Math.cos(el))
      const n = UP.clone().addScaledVector(d, -d.y).add(new THREE.Vector3(pm(0.35), 0, pm(0.35))).normalize()
      cards.push({ p: seats[0].p.clone().addScaledVector(UP, -0.4 * age), d, n, size: card * (0.85 + 0.3 * rnd()) })
      continue
    }
    // one draw per equal slice of the total weight, so the crown has no accidental holes
    const x = ((i + rnd()) / nCards) * total
    let lo = 0, hi = cum.length - 1
    while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < x) lo = m + 1; else hi = m }
    const s = seats[lo]
    const out = s.p.clone().sub(centre).normalize()
    const d = s.d.clone().addScaledVector(out, 0.45).add(new THREE.Vector3(pm(0.75), pm(0.6) - (f.hang ?? 0) * 1.3, pm(0.75))).normalize()
    // a spray holds its face to the light: up and out, with plenty of disorder
    const n = out.multiplyScalar(0.6).add(new THREE.Vector3(pm(0.8), 0.75 + pm(0.6), pm(0.8)))
    n.addScaledVector(d, -n.dot(d)).normalize()
    if (!(n.lengthSq() > 0.5)) n.set(1, 0, 0).addScaledVector(d, -d.x).normalize()
    cards.push({ p: s.p.clone(), d, n, size: card * (0.72 + 0.5 * rnd()) })
  }
  // random order is what makes any prefix a fair sample of the crown
  for (let i = cards.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const t = cards[i]; cards[i] = cards[j]; cards[j] = t }

  // --- occlusion ---------------------------------------------------------------------------------
  const G = 18
  let ext = f.crown
  for (const c of cards) ext = Math.max(ext, Math.hypot(c.p.x, c.p.z) + c.size * 0.6)
  const grid = new Float32Array(G * G * G)
  const cell = (p: THREE.Vector3) => {
    const x = Math.floor(((p.x / ext) * 0.5 + 0.5) * G), y = Math.floor((p.y / (H * 1.04)) * G), z = Math.floor(((p.z / ext) * 0.5 + 0.5) * G)
    return x < 0 || y < 0 || z < 0 || x >= G || y >= G || z >= G ? -1 : (y * G + z) * G + x
  }
  const volume = ((2 * ext) / G) ** 2 * ((H * 1.04) / G)
  for (const c of cards) {
    const k = cell(c.p.clone().addScaledVector(c.d, c.size * 0.45))
    if (k >= 0) grid[k] += (c.size * c.size * 0.42) / volume
  }
  const DIRS = [[0, 1, 0, 3], [0.7, 0.7, 0, 2], [-0.7, 0.7, 0, 2], [0, 0.7, 0.7, 2], [0, 0.7, -0.7, 2], [1, 0, 0, 1], [-1, 0, 0, 1], [0, 0, 1, 1], [0, 0, -1, 1]]
  const probe = new THREE.Vector3()
  const open = (p: THREE.Vector3): number => {
    let sum = 0, w = 0
    const step = ext / 6
    for (const [x, y, z, k] of DIRS) {
      let depth = 0
      for (let i = 1; i <= 7; i++) {
        const c = cell(probe.set(p.x + x * step * i, p.y + y * step * i, p.z + z * step * i))
        if (c >= 0) depth += grid[c] * step
      }
      sum += k * Math.exp(-0.5 * depth)
      w += k
    }
    return sum / w
  }

  // --- buffers -----------------------------------------------------------------------------------
  const lp = new Float32Array(cards.length * 12), ln = new Float32Array(cards.length * 12), lo = new Float32Array(cards.length * 12)
  const luv = new Float32Array(cards.length * 8), la = new Float32Array(cards.length * 16)
  const li = new Uint32Array(cards.length * 6)
  const side = new THREE.Vector3(), mid = new THREE.Vector3(), v = new THREE.Vector3(), bent = new THREE.Vector3()
  let top = 0
  cards.forEach((c, i) => {
    side.crossVectors(c.d, c.n).normalize()
    mid.copy(c.p).addScaledVector(c.d, c.size * 0.5)
    const o = open(mid)
    const u0 = (i % 2) * 0.5, v0 = ((i >> 1) % 2) * 0.5, flip = rnd() < 0.5 ? -1 : 1
    const flex = Math.min(1, Math.hypot(mid.x, mid.z) / Math.max(0.3, f.crown) * 0.7 + 0.3), r = rnd()
    for (let k = 0; k < 4; k++) {
      const a = k === 0 || k === 3 ? -1 : 1, h = k < 2 ? 0 : 1
      v.copy(c.p).addScaledVector(side, a * c.size * 0.5).addScaledVector(c.d, h * c.size)
      // the tip of a spray bows under its own weight
      if (h && !f.palm) v.y -= c.size * 0.1
      if (h && f.palm) v.y -= c.size * 0.35
      top = Math.max(top, v.y)
      const j = i * 4 + k
      v.toArray(lp, j * 3)
      lo.set([v.x - mid.x, v.y - mid.y, v.z - mid.z], j * 3)
      // the crown is a volume: its normal is the envelope's, with some of the card's own
      bent.copy(v).sub(centre)
      bent.y *= f.crown / Math.max(0.5, (H - y0) * 0.55)
      bent.normalize().multiplyScalar(0.8).addScaledVector(c.n, 0.45).normalize()
      bent.toArray(ln, j * 3)
      luv.set([u0 + (a * flip * 0.5 + 0.5) * 0.5, v0 + h * 0.5], j * 2)
      la.set([(i + 0.5) / cards.length, o, flex, r], j * 4)
    }
    li.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6)
  })
  const leaves = new THREE.BufferGeometry()
  leaves.setAttribute('position', new THREE.BufferAttribute(lp, 3))
  leaves.setAttribute('normal', new THREE.BufferAttribute(ln, 3))
  leaves.setAttribute('uv', new THREE.BufferAttribute(luv, 2))
  leaves.setAttribute('aOff', new THREE.BufferAttribute(lo, 3))
  leaves.setAttribute('aPlant', new THREE.BufferAttribute(la, 4))
  leaves.setIndex(new THREE.BufferAttribute(li, 1))
  const leafPrefix = BUCKETS.map((b) => Math.ceil(cards.length * b) * 6)

  // wood, largest first by rank, so a prefix of the index is a coarser tree
  branches.sort((a, c) => a.rank - c.rank)
  const wp: number[] = [], wn: number[] = [], wuv: number[] = [], wo: number[] = [], wa: number[] = [], wi: number[] = [], wc: number[] = []
  const woodEnd: { rank: number; end: number; coarse: number }[] = []
  const X = new THREE.Vector3(), Z = new THREE.Vector3(), nrm = new THREE.Vector3()
  const flareH = Math.max(0.35, f.trunk * 3.2), lobes = 5 + Math.floor(rnd() * 3), phase = rnd() * 6
  for (const b of branches) {
    const base = wp.length / 3
    // a frame carried along the path, so the bark does not twist
    X.set(1, 0, 0).addScaledVector(b.rings[0].d, -b.rings[0].d.x)
    if (X.lengthSq() < 0.05) X.set(0, 0, 1).addScaledVector(b.rings[0].d, -b.rings[0].d.z)
    X.normalize()
    // bark is laid in metres round and along, a whole number of times round
    const round = Math.max(1, Math.round((b.rings[0].r * 6.28) / 0.9))
    let along = rnd()
    // extra rings through the flare
    const rings = b.level === 0 && !small ? [0, 0.1, 0.22, 0.4, 0.7].map((q) => at(b.rings, ((q * flareH * 1.6 + 0.7) / (H + 0.7)))).concat(b.rings.filter((r) => r.p.y > flareH * 1.7)) : b.rings
    if (b.level === 0 && !small) rings.unshift(b.rings[0])
    rings.forEach((r, i) => {
      if (i) along += r.p.distanceTo(rings[i - 1].p) / 0.9
      X.addScaledVector(r.d, -X.dot(r.d)).normalize()
      Z.crossVectors(r.d, X)
      const o = open(r.p)
      const fl = b.level === 0 && !f.palm ? Math.exp(-Math.max(0, r.p.y) / (flareH * 0.42)) : 0
      // the ground shades the foot of the trunk
      const foot = b.level === 0 ? 0.45 + 0.55 * Math.min(1, Math.max(0, r.p.y) / 0.6) : 1
      for (let s = 0; s <= b.segs; s++) {
        const th = (s / b.segs) * Math.PI * 2
        const cs = Math.cos(th), sn = Math.sin(th)
        const lobe = Math.cos(th * lobes + phase) * 0.5 + 0.5
        const rad = r.r * (1 + fl * ((f.flare ?? 0.5) + (f.buttress ?? 0.4) * lobe * lobe))
        nrm.copy(X).multiplyScalar(cs).addScaledVector(Z, sn)
        const ox = nrm.x * rad, oy = nrm.y * rad, oz = nrm.z * rad
        const on = r.skin ? r.skin(nrm) : v.set(r.p.x + ox, r.p.y + oy, r.p.z + oz), px = on.x, py = on.y, pz = on.z
        wp.push(px, py, pz)
        wo.push(ox, oy, oz)
        nrm.addScaledVector(UP, fl * 0.5).normalize()
        if (r.axis) nrm.multiplyScalar(1 - r.k!).addScaledVector(v.set(px - r.axis.x, 0, pz - r.axis.z).normalize(), r.k!).normalize()
        wn.push(nrm.x, nrm.y, nrm.z)
        wuv.push((s / b.segs) * round, along)
        wa.push(b.rank, o * foot, b.flex * (i / rings.length), phase)
      }
    })
    const N = b.segs + 1
    for (let i = 0; i + 1 < rings.length; i++) for (let s = 0; s < b.segs; s++) {
      const p = base + i * N + s
      wi.push(p, p + 1, p + N, p + 1, p + N + 1, p + N) // counter-clockwise from OUTSIDE: Z = d x X runs clockwise seen from above
    }
    // the same branch where it is a pixel or two wide: every other ring, and every other side where four remain
    const by = b.segs >= 8 ? 2 : 1, last = rings.length - 1
    for (let i = 0; i < last; i += 2) for (let s = 0; s < b.segs; s += by) {
      const p = base + i * N + s, q = base + Math.min(last, i + 2) * N + s
      wc.push(p, p + by, q, p + by, q + by, q)
    }
    top = Math.max(top, b.rings[b.rings.length - 1].p.y)
    woodEnd.push({ rank: b.rank, end: wi.length, coarse: wc.length })
  }
  const wood = new THREE.BufferGeometry()
  wood.setAttribute('position', new THREE.Float32BufferAttribute(wp, 3))
  wood.setAttribute('normal', new THREE.Float32BufferAttribute(wn, 3))
  wood.setAttribute('uv', new THREE.Float32BufferAttribute(wuv, 2))
  wood.setAttribute('aOff', new THREE.Float32BufferAttribute(wo, 3))
  wood.setAttribute('aPlant', new THREE.Float32BufferAttribute(wa, 4))
  wood.setIndex(new THREE.BufferAttribute(new Uint32Array(wi.concat(wc)), 1))
  wood.setDrawRange(0, wi.length)
  const upTo = BUCKETS.map((bk) => {
    let e = woodEnd[0]
    for (const w of woodEnd) if (bk >= 1 || w.rank <= bk) e = w
    return e
  })
  const woodPrefix = upTo.map((e, k) => (k < 2 ? e.end : e.coarse))
  return { wood, leaves, castPrefix: upTo.map((e) => e.coarse), castStart: wi.length, woodPrefix, woodStart: BUCKETS.map((_, k) => (k < 2 ? 0 : wi.length)), leafPrefix, height: top, radius: ext, cards: cards.length }
}
