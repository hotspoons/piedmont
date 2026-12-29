// A thousand lamps for the price of the few that reach you.
//
// three's forward renderer runs every light over every pixel of every lit material, and compiles
// the number of them into the shader: a dozen street lamps cost a dozen times one, and the
// thirteenth recompiles the world. Here the lamps live in a texture, binned on the ground into a
// grid of cells around the eye; a pixel looks up its cell and runs the lamps listed there and no
// others. The count is data, so lamps come and go for free, and a street with four hundred of them
// costs a pixel the two or three it is standing under.
//
// The bins are on the ground plane only. A driving world is a sheet: two lamps over the same
// square of road are rarely a hundred metres apart in height, so a third axis would cost memory
// and buy nothing.
//
// Each lamp runs through three's own RE_Direct, so it gets the material's full response: a wet
// road shows the lamp's streak, a leaf glows. No shadows; the lamps that need one (the player's
// headlights at the top setting) stay real SpotLights.
//
//   lightGrid.setGroup('street-lamps', lamps)   lamps that stand still; replaces the group
//   lightGrid.begin() / add(...) / end(eye)     lamps that move, refilled every frame
import * as THREE from 'three'

export interface Lamp {
  x: number; y: number; z: number
  /** colour times strength: irradiance at one metre, in the scene's units (white in full sun is pi) */
  r: number; g: number; b: number
  /** metres; the light is windowed to nothing here */
  range: number
  /** a cone, when given: the way it points and the cosines of its inner and outer half-angles */
  dx?: number; dy?: number; dz?: number
  cosInner?: number; cosOuter?: number
}

const CELL = 6
const N = 96
const PER_CELL = 16
const PER_T = PER_CELL / 4
const W = N * PER_T // PER_CELL indices in RGBA texels
const LAMPS_PER_ROW = W / 3
const LAMP_ROWS = 9
export const MAX_LAMPS = LAMPS_PER_ROW * LAMP_ROWS
const H = N + LAMP_ROWS

const data = new Float32Array(W * H * 4)
const texture = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.FloatType)
texture.minFilter = texture.magFilter = THREE.NearestFilter
texture.clone = () => texture // one texture for every program (see ssgi.ts)
texture.needsUpdate = true
const grid = new Float32Array([0, 0, 0, 0])
const uniforms = {
  uLampGrid: { value: texture },
  /** xy = the grid's corner in world xz, z = lamps in it, w = unused */
  uLampGridAt: { value: grid },
}

/** half a lamp's radius, metres (Karis 2013, a sphere light's widened lobe: r / 2d) */
const LENS = '0.06'

const PARS = /* glsl */ `
uniform highp sampler2D uLampGrid;
uniform vec4 uLampGridAt;
`

const BODY = /* glsl */ `
#if defined( RE_Direct )
if ( uLampGridAt.z > 0.5 ) {
	vec3 lampWp = ( ( vec4( geometryPosition, 1.0 ) - viewMatrix[ 3 ] ) * viewMatrix ).xyz;
	ivec2 lampCell = ivec2( floor( ( lampWp.xz - uLampGridAt.xy ) / ${CELL}.0 ) );
	if ( lampCell.x >= 0 && lampCell.y >= 0 && lampCell.x < ${N} && lampCell.y < ${N} ) {
		for ( int lampT = 0; lampT < ${PER_CELL / 4}; lampT ++ ) {
			vec4 lampIds = texelFetch( uLampGrid, ivec2( lampCell.x * ${PER_T} + lampT, lampCell.y ), 0 );
			if ( lampIds.x < 0.5 ) break;
			for ( int lampK = 0; lampK < 4; lampK ++ ) {
				int lampId = int( lampIds[ lampK ] ) - 1;
				if ( lampId < 0 ) break;
				ivec2 lampAt = ivec2( ( lampId % ${LAMPS_PER_ROW} ) * 3, ${N} + lampId / ${LAMPS_PER_ROW} );
				vec4 lampA = texelFetch( uLampGrid, lampAt, 0 );
				vec3 lampD = lampA.xyz - lampWp;
				float lampR2 = dot( lampD, lampD );
				float lampW = lampR2 / ( lampA.w * lampA.w );
				if ( lampW >= 1.0 ) continue;
				vec4 lampB = texelFetch( uLampGrid, lampAt + ivec2( 1, 0 ), 0 );
				vec4 lampC = texelFetch( uLampGrid, lampAt + ivec2( 2, 0 ), 0 );
				vec3 lampL = lampD * inversesqrt( max( lampR2, 1e-6 ) );
				float lampF = pow2( 1.0 - lampW * lampW ) / max( lampR2, 0.25 );
				if ( lampB.w > - 1.5 ) lampF *= smoothstep( lampB.w, lampC.w, - dot( lampL, lampB.xyz ) );
				if ( lampF <= 0.0 ) continue;
				directLight.color = lampC.rgb * lampF;
				directLight.direction = ( viewMatrix * vec4( lampL, 0.0 ) ).xyz;
				directLight.visible = true;
				#ifdef STANDARD
				// a lamp is a hand's breadth across, not a point: a point mirrored in wet tarmac is brighter than
				// any lens, and the road behind a car went white. The lobe is widened by the lamp's own angle
				float lampRough = material.roughness;
				material.roughness = sqrt( min( 1.0, lampRough * lampRough + ${LENS} * inversesqrt( max( lampR2, 0.01 ) ) ) );
				#endif
				RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
				#ifdef STANDARD
				material.roughness = lampRough;
				#endif
			}
		}
	}
}
#endif
`

let installed = false
export function installLightGridChunks(): void {
  if (installed) return
  installed = true
  const C = THREE.ShaderChunk as unknown as Record<string, string>
  C.lights_pars_begin += PARS
  // a pattern, not a string: three's shipped build has the chunks with their blank lines stripped
  const at = /#if defined\( RE_IndirectDiffuse \)\s*vec3 iblIrradiance/
  if (!at.test(C.lights_fragment_begin)) throw new Error('lightgrid: three changed lights_fragment_begin')
  C.lights_fragment_begin = C.lights_fragment_begin.replace(at, (m) => `${BODY}\n${m}`)
  const lib = THREE.ShaderLib as unknown as Record<string, { uniforms?: Record<string, unknown> }>
  for (const k of Object.keys(lib)) if (lib[k]?.uniforms) Object.assign(lib[k].uniforms!, uniforms)
}

/** For a shader that lights itself (scenelight.ts brings both along): `...lightGridUniforms`, then `albedo * gridDiffuse( worldPos, worldNormal )`. */
export const lightGridUniforms = uniforms
export const LIGHT_GRID_PARS = /* glsl */ `
#ifndef LIGHT_GRID_PARS
#define LIGHT_GRID_PARS
${PARS}
vec3 gridDiffuse( vec3 wp, vec3 n ) {
	vec3 sum = vec3( 0.0 );
	if ( uLampGridAt.z < 0.5 ) return sum;
	ivec2 cell = ivec2( floor( ( wp.xz - uLampGridAt.xy ) / ${CELL}.0 ) );
	if ( cell.x < 0 || cell.y < 0 || cell.x >= ${N} || cell.y >= ${N} ) return sum;
	for ( int t = 0; t < ${PER_CELL / 4}; t ++ ) {
		vec4 ids = texelFetch( uLampGrid, ivec2( cell.x * ${PER_T} + t, cell.y ), 0 );
		if ( ids.x < 0.5 ) break;
		for ( int k = 0; k < 4; k ++ ) {
			int id = int( ids[ k ] ) - 1;
			if ( id < 0 ) break;
			ivec2 at = ivec2( ( id % ${LAMPS_PER_ROW} ) * 3, ${N} + id / ${LAMPS_PER_ROW} );
			vec4 a = texelFetch( uLampGrid, at, 0 );
			vec3 d = a.xyz - wp;
			float r2 = dot( d, d );
			float w = r2 / ( a.w * a.w );
			if ( w >= 1.0 ) continue;
			vec4 b = texelFetch( uLampGrid, at + ivec2( 1, 0 ), 0 );
			vec4 c = texelFetch( uLampGrid, at + ivec2( 2, 0 ), 0 );
			vec3 l = d * inversesqrt( max( r2, 1e-6 ) );
			float f = ( 1.0 - w * w ) * ( 1.0 - w * w ) / max( r2, 0.25 );
			if ( b.w > - 1.5 ) f *= smoothstep( b.w, c.w, - dot( l, b.xyz ) );
			sum += c.rgb * f * ( dot( n, l ) * 0.5 + 0.5 );
		}
	}
	return sum / 3.14159265;
}
#endif
`

export class LightGrid {
  /** scales the standing groups: 0 by day, 1 at night. A lamp nobody can see is not binned */
  level = 0
  /** lamps in the grid last frame, and cells that had to turn one away */
  stats = { lamps: 0, dropped: 0, ms: 0 }
  private readonly groups = new Map<string, Lamp[]>()
  private readonly moving: Lamp[] = []
  private nMoving = 0
  private readonly counts = new Uint8Array(N * N)
  /** what each lamp listed in a cell gives it, beside its number in `data` */
  private readonly gives = new Float32Array(N * N * PER_CELL)
  private readonly near: { l: Lamp; d2: number }[] = []
  private sig = ''

  setGroup(key: string, lamps: Lamp[] | null): void {
    if (lamps?.length) this.groups.set(key, lamps)
    else this.groups.delete(key)
    this.sig = ''
  }
  clear(): void {
    this.groups.clear()
    this.sig = ''
  }

  begin(): void {
    this.nMoving = 0
  }
  add(x: number, y: number, z: number, r: number, g: number, b: number, range: number, dir?: { x: number; y: number; z: number }, cosInner = 1, cosOuter = -2): void {
    const l = (this.moving[this.nMoving] ??= { x: 0, y: 0, z: 0, r: 0, g: 0, b: 0, range: 1 })
    this.nMoving++
    l.x = x; l.y = y; l.z = z; l.r = r; l.g = g; l.b = b; l.range = range
    l.dx = dir?.x; l.dy = dir?.y; l.dz = dir?.z; l.cosInner = cosInner; l.cosOuter = cosOuter
  }

  /** the lamps a spot is lit by, for the tests */
  at(x: number, z: number): [x: number, z: number][] {
    const gx = Math.floor((x - grid[0]) / CELL), gz = Math.floor((z - grid[1]) / CELL), out: [number, number][] = []
    if (gx < 0 || gz < 0 || gx >= N || gz >= N) return out
    for (let k = 0; k < this.counts[gz * N + gx]; k++) {
      const i = data[(gz * W + gx * PER_T) * 4 + k] - 1, o = ((N + Math.floor(i / LAMPS_PER_ROW)) * W + (i % LAMPS_PER_ROW) * 3) * 4
      out.push([data[o], data[o + 2]])
    }
    return out
  }

  /** bin everything for this frame. Nothing moves and the eye is in the same cell: nothing is done */
  end(eye: { x: number; z: number }): void {
    const level = Math.round(this.level * 50) / 50
    const cx = Math.floor(eye.x / CELL), cz = Math.floor(eye.z / CELL)
    const sig = `${cx}|${cz}|${level}`
    if (this.nMoving === 0 && sig === this.sig) return
    const t0 = performance.now()
    this.sig = this.nMoving ? '' : sig
    const ox = (cx - N / 2) * CELL, oz = (cz - N / 2) * CELL
    const reach = (N * CELL) / 2
    const near = this.near
    near.length = 0
    const take = (l: Lamp) => {
      const dx = l.x - eye.x, dz = l.z - eye.z
      if (Math.abs(dx) - l.range > reach || Math.abs(dz) - l.range > reach) return
      near.push({ l, d2: dx * dx + dz * dz })
    }
    for (let i = 0; i < this.nMoving; i++) take(this.moving[i])
    const fixedFrom = near.length
    if (level > 0) for (const g of this.groups.values()) for (const l of g) take(l)
    if (!near.length) {
      if (grid[2] !== 0) { grid[2] = 0; this.stats.lamps = 0 }
      return
    }
    const fixed = new Set(near.slice(fixedFrom).map((n) => n.l))
    near.sort((a, b) => a.d2 - b.d2)
    if (near.length > MAX_LAMPS) near.length = MAX_LAMPS
    this.counts.fill(0)
    data.fill(0, 0, W * N * 4)
    let dropped = 0
    for (let i = 0; i < near.length; i++) {
      const l = near[i].l
      const s = fixed.has(l) ? level : 1
      const o = ((N + Math.floor(i / LAMPS_PER_ROW)) * W + (i % LAMPS_PER_ROW) * 3) * 4
      data[o] = l.x; data[o + 1] = l.y; data[o + 2] = l.z; data[o + 3] = l.range
      data[o + 4] = l.dx ?? 0; data[o + 5] = l.dy ?? 0; data[o + 6] = l.dz ?? 0; data[o + 7] = l.dx === undefined ? -2 : (l.cosOuter ?? -2)
      data[o + 8] = l.r * s; data[o + 9] = l.g * s; data[o + 10] = l.b * s; data[o + 11] = l.cosInner ?? 1
      const x0 = Math.max(0, Math.floor((l.x - l.range - ox) / CELL)), x1 = Math.min(N - 1, Math.floor((l.x + l.range - ox) / CELL))
      const z0 = Math.max(0, Math.floor((l.z - l.range - oz) / CELL)), z1 = Math.min(N - 1, Math.floor((l.z + l.range - oz) / CELL))
      const cone = l.dx !== undefined && (l.cosOuter ?? -2) > 0
      const flat = cone ? Math.hypot(l.dx!, l.dz!) : 0
      const sin = cone ? Math.sqrt(1 - l.cosOuter! * l.cosOuter!) : 0
      const power = (l.r + l.g + l.b) * s
      for (let gz = z0; gz <= z1; gz++) {
        for (let gx = x0; gx <= x1; gx++) {
          const px = ox + (gx + 0.5) * CELL - l.x, pz = oz + (gz + 0.5) * CELL - l.z
          const d = Math.hypot(px, pz)
          const half = CELL * 0.71
          if (d > l.range + half) continue
          if (flat > 0.7 && d > half) {
            // a beam lying near the ground: leave out the cells well off its axis
            const along = (px * l.dx! + pz * l.dz!) / flat
            const off = Math.sqrt(Math.max(0, d * d - along * along))
            if (along < -half || off * l.cosOuter! - along * sin > half) continue
          }
          const c = gz * N + gx
          const n = this.counts[c]
          // A full cell keeps the lamps that give IT the most. It used to keep the ones nearest the eye, so the
          // lamps over a car park took turns as you drove past it
          const w = Math.max(0, 1 - (d / (l.range + half)) ** 4), gives = (power * w * w) / (d * d + 9)
          let at = n
          if (n >= PER_CELL) {
            dropped++
            at = 0
            for (let k = 1; k < PER_CELL; k++) if (this.gives[c * PER_CELL + k] < this.gives[c * PER_CELL + at]) at = k
            if (gives <= this.gives[c * PER_CELL + at]) continue
          } else this.counts[c] = n + 1
          this.gives[c * PER_CELL + at] = gives
          data[(gz * W + gx * PER_T) * 4 + at] = i + 1
        }
      }
    }
    grid[0] = ox; grid[1] = oz; grid[2] = near.length
    texture.needsUpdate = true
    this.stats.lamps = near.length
    this.stats.dropped = dropped
    this.stats.ms = performance.now() - t0
  }
}

export const lightGrid = new LightGrid()
