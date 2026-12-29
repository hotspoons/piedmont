// Far plants: one quad each, showing photographs of the same mesh.
//
// The photographs hold FACTS, not light: how shaded the drawn leaf is, where it sits on the colour
// ramp, leaf or wood, coverage; then the normal, the depth and the crown occlusion. The quad runs
// the same palette row, the same Lambert lights and cascades, the same occlusion and the same light
// through leaves as the mesh (plantmaterial.ts), so a sunset, a season or a headlight reaches both
// alike and the hand-over has no colour step to hide.
//
// Views: eight yaws at three elevations (0, 35 and 70 degrees). The two nearest yaws are blended,
// each sample first moved by its own depth so the trunk and the limbs line up; between two
// elevations both pairs are blended.
//
// EVERY tree is always in this buffer. Which pixels it owns is decided in the shader from the same
// stamp (lodmath.ts, stepFade) and the same per-pixel threshold as the mesh, inverted.
import * as THREE from 'three'
import { STAND_PACK } from './choose'
import { injectLeafTranslucency } from '../visuals/leaves'
import { SPLAT_MASK_PARS, splatMaskUniforms } from '../visuals/splatmask'
import { DITHER_GLSL, LOD_GLSL, noteShadowBox, PART_COVER_GLSL } from './lodmath'
import { PALETTE_GLSL } from './palette'
import { LEAFED_GLSL, showsCards, plantGBuffer, plantUniforms, STAND_GLSL, STAND_LIGHT_GLSL, type PlantMaterials } from './plantmaterial'
import type { Plant } from './treegen'
import { Uploads } from '../assets/uploads'

export interface ImpostorSource { plant: Plant; materials: PlantMaterials; row: number }

const YAWS = 8
const ELEV = [0, 35, 70].map((d) => (d * Math.PI) / 180)
export const MAX_VARIANTS = 32
/** shadow boxes wider than this, metres, are cast into by cards alone */
export const MESH_SHADOW_BOX = 200
/** supersampling of the photograph: coverage in the sheet is an average, not a coin toss */
const SS = 4
const PAD = 0.03

/** x of a cell block, in base cells: the level views on top, the two raised rings at half size below */
const VIEW_GLSL = /* glsl */ `
  // uv of a point p (-1..1 on the cell) in view k of ring e of this plant's block
  vec2 cellUv(float row, float e, float k, vec2 p) {
    vec2 q = clamp(p, -0.985, 0.985) * 0.5 + 0.5;
    vec2 at = e < 0.5 ? vec2(k, 0.5) + q * vec2(1.0, 1.0) : vec2((e - 1.0) * 4.0, 0.0) + (vec2(k, 0.0) + q) * 0.5;
    return vec2(at.x / ${YAWS.toFixed(1)}, (row * 1.5 + at.y) / uRows);
  }
`

const COPY_VERT = 'out vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }'
const COPY_FRAG = /* glsl */ `
  precision highp float;
  layout(location = 0) out vec4 oMain;
  layout(location = 1) out vec4 oAux;
  uniform sampler2D a; uniform sampler2D b;
  in vec2 vUv;
  void main() {
    ivec2 p = ivec2(gl_FragCoord.xy) * ${SS} - ivec2(uOrigin) * ${SS};
    vec4 m = vec4(0.0), n = vec4(0.0);
    for (int y = 0; y < ${SS}; y++) for (int x = 0; x < ${SS}; x++) {
      vec4 t = texelFetch(a, p + ivec2(x, y), 0);
      m += vec4(t.rgb * t.a, t.a);
      n += texelFetch(b, p + ivec2(x, y), 0) * t.a;
    }
    // premultiplied by coverage, here and in every mip under it
    oMain = m / ${(SS * SS).toFixed(1)};
    oAux = n / ${(SS * SS).toFixed(1)};
  }`

export class PlantImpostors {
  mesh: THREE.InstancedMesh
  /** the same cards for the sun: only the trees near enough to cast, packed, so a sun box does not walk the whole buffer */
  readonly casters: THREE.InstancedMesh
  private castAt = new THREE.Vector3(Infinity, 0, 0)
  private castDirty = true
  private castWhen = 0
  /** per variant: half the side of its cell, metres at native size; and the height it is centred at */
  extents: number[] = []
  readonly rows: number
  private readonly renderer: THREE.WebGLRenderer
  private target: THREE.WebGLRenderTarget
  private readonly cell: number
  private readonly heights: number[] = []
  private readonly leaf: number[] = Array(MAX_VARIANTS).fill(1)
  private readonly shape = Array.from({ length: MAX_VARIANTS }, () => new THREE.Vector4(1, 0, 1, 0))
  private readonly aInst: THREE.InstancedBufferAttribute
  /** by tree: the hand-over in the picture, the one in the shadow maps, and where it is among the casters */
  private readonly stamps: Float32Array
  private readonly castStamps: Float32Array
  private readonly castSlot: Int32Array
  private readonly uploads = new Uploads()
  /** what the photographs cannot hold: a crown's leaves shade each other, and a drawn leaf's rim is sharp.
   *  x light that reaches a leaf in another's shade, y and z the openness where sun starts and is whole, w coverage */
  readonly match = { value: new THREE.Vector4(0.55, 0.22, 0.92, 0.76) }
  /** coverage at which a card stops the sun: higher is a thinner shadow, to match the mesh's (SHADOW_AREA) */
  readonly castCut = { value: 0.55 }
  /** light through a leaf: the photograph has the leaves' coverage but not how thin each is */
  readonly thin = { value: 2 }
  private readonly cardsFrom = { value: 0 }
  private readonly own: Record<string, { value: unknown }>

  constructor(renderer: THREE.WebGLRenderer, sources: ImpostorSource[], capacity: number, cell = 256) {
    this.renderer = renderer
    this.rows = sources.length
    // a city has more kinds of tree than a chip may have rows: a smaller picture of each, not a sheet it refuses
    const most = renderer.capabilities.maxTextureSize
    this.cell = cell = Math.min(cell, Math.floor(most / (1.5 * Math.max(1, this.rows)) / 16) * 16, Math.floor(most / YAWS / 16) * 16)
    // no colour space on the target: these are numbers
    this.target = new THREE.WebGLRenderTarget(cell * YAWS, cell * 1.5 * this.rows, { count: 2, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, anisotropy: 2 })
    this.own = {
      uImpMain: { value: this.target.textures[0] },
      uImpAux: { value: this.target.textures[1] },
      uRows: { value: this.rows * 1.5 },
      uShape: { value: this.shape },
      uCellPx: { value: cell },
      uImpLeaf: { value: this.leaf },
      uFarEdge: { value: 1400 },
      uShadowReach: { value: 420 },
      uCardsFrom: this.cardsFrom,
      uImpMatch: this.match,
      uCastCut: this.castCut,
      uImpThin: this.thin,
    }
    this.rebake(sources)

    const geo = new THREE.PlaneGeometry(2, 2)
    this.stamps = new Float32Array(capacity)
    this.castStamps = new Float32Array(capacity)
    this.castSlot = new Int32Array(capacity).fill(-1)
    /** variant, yaw, width against height, the stamp of its last hand-over */
    this.aInst = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4)
    geo.setAttribute('aInst', this.aInst)
    this.mesh = new THREE.InstancedMesh(geo, this.material(), capacity)
    this.mesh.instanceMatrix.onUpload(() => this.uploads.uploaded())
    this.mesh.count = 0
    this.mesh.frustumCulled = false
    this.mesh.castShadow = this.mesh.userData.casts = false
    // after the ground, the houses and the near trees, which hide most of a wood's cards
    this.mesh.renderOrder = 4
    this.mesh.name = 'impostors'
    // The near boxes take the trees that are meshes from the meshes, and every other tree from its card.
    // In the far ones a texel is a quarter of a metre or more and a tree is its outline: there the card
    // casts for every tree. NO BOX LEAVES THE CARDS OUT: a mesh stops casting some 50 m from the eye and
    // a low sun throws a tree's shadow further than that, so the nearest box (32 m wide) lost the shadow
    // of every such tree as one drove up to it (Rich, 2026-12-26: "tree shadows disappear as you get
    // close"; a quarter of the picture in places, at 16:30 in October)
    const cg = new THREE.PlaneGeometry(2, 2)
    cg.setAttribute('aInst', new THREE.InstancedBufferAttribute(new Float32Array(1024 * 4), 4))
    this.casters = new THREE.InstancedMesh(cg, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, colorWrite: false, depthWrite: false }), 1024)
    this.casters.customDepthMaterial = this.depth()
    this.casters.count = 0
    this.casters.frustumCulled = false
    this.casters.castShadow = this.casters.userData.casts = true
    this.casters.name = 'impostor-casters'
    this.mesh.add(this.casters)
    this.casters.onBeforeShadow = (_r, _o, _c, cam, _g, mat) => {
      const o = cam as THREE.OrthographicCamera, wide = o.right - o.left
      if (wide <= MESH_SHADOW_BOX) noteShadowBox(wide < 60 ? 0 : 1, o.matrixWorld.elements, wide / 2)
      this.casters.count = this.castN
      this.cardsFrom.value = wide > MESH_SHADOW_BOX ? 1 : 0
      ;(mat as THREE.ShaderMaterial).uniformsNeedUpdate = true
    }
    this.casters.onAfterShadow = () => { this.casters.count = 0 }
  }

  private vertex(shadow: boolean, far = false): string {
    return /* glsl */ `
      attribute vec4 aInst;
      ${far ? 'attribute vec4 aAt; uniform vec2 uBand;' : ''}
      uniform vec4 uShape[${MAX_VARIANTS}];
      uniform float uImpLeaf[${MAX_VARIANTS}]; // the share of its leaves each kind has on
      uniform float uFarEdge;
      uniform float uShadowReach;
      uniform float uCardsFrom;
      uniform vec3 uImpSun;
      varying vec2 vQuad;
      varying vec4 vImp;      // row, hash, mesh share, metres of half a cell
      varying vec4 vView;     // yaw in cells, elevation ring, blend to the next, instance yaw
      varying vec3 vImpUp;
      varying vec3 vImpFwd;
      varying vec2 vStand;
      ${LOD_GLSL}
      ${STAND_GLSL}
      vec3 impostorPoint(out float gone) {
        vec3 org = (modelMatrix * ${far ? 'vec4(aAt.xyz, 1.0)' : 'instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)'}).xyz;
        float s = ${far ? 'aAt.w' : 'instanceMatrix[1].y'};
        float h = plantHash(org.xz);
        float share = fadeShare(aInst.w);
        float row = floor(aInst.x);
        vec4 sh = uShape[int(row)];
        float d = distance(uLodEye.xz, org.xz);
        // at the edge of the planted world a tree shrinks away, each at its own distance
        vec2 ring0 = vec2(0.84 + 0.08 * h, 0.92 + 0.08 * h);
        ${far
          // the far woods: one level shrinks away over the same metres the next grows in, tree by tree
          ? 'float edge = (1.0 - smoothstep(uBand.y * ring0.x, uBand.y * ring0.y, d)) * (uBand.x > 0.0 ? smoothstep(uBand.x * ring0.x, uBand.x * ring0.y, d) : 1.0);'
          : 'float edge = 1.0 - smoothstep(uFarEdge * ring0.x, uFarEdge * ring0.y, d);'}
        gone = s < 1e-4 || edge <= 0.0 ? 1.0 : 0.0;
        ${shadow ? 'share *= 1.0 - uCardsFrom; if (share >= 0.999 || d > uShadowReach || edge < 0.5) gone = 1.0;' : 'if (share >= 0.999) gone = 1.0;'}
        // most of the buffer is not drawn in any one pass: leave before the trigonometry
        if (gone > 0.5) return org;
        s *= edge;
        vec3 c = org + vec3(0.0, sh.y * s, 0.0);
        ${shadow ? 'vec3 to = normalize(uImpSun);' : 'vec3 to = normalize(cameraPosition - c);'}
        float flat_ = max(1e-3, length(to.xz));
        vec3 right = vec3(to.z, 0.0, -to.x) / flat_;
        vec3 up = cross(to, right);
        float el = atan(to.y, flat_);
        float ring = clamp(el / ${ELEV[1].toFixed(5)}, 0.0, 2.0);
        // hold each ring for the middle of its range, turn to the next over the rest
        float lo = min(1.0, floor(ring));
        float f = smoothstep(0.3, 0.75, ring - lo);
        vView = vec4((atan(to.x, to.z) - aInst.y) * ${(YAWS / (Math.PI * 2)).toFixed(6)}, lo, f, aInst.y);
        vStand = standAt((aInst.x - row) * ${(1 / STAND_PACK).toFixed(4)}, (sh.y + position.y * sh.x) / sh.z, uImpLeaf[int(row)]);
        vImp = vec4(row, h, share, sh.x * s);
        vQuad = position.xy;
        vImpUp = up;
        vImpFwd = to;
        return c + right * position.x * sh.x * s * aInst.z + up * position.y * sh.x * s;
      }
    `
  }

  /** the same cards, for the far woods (world/farworld.ts): placed by `aAt`, drawn between the two ends of `band`, metres */
  farMaterial(band: [from: number, to: number]): THREE.MeshLambertMaterial { return this.material(new THREE.Vector2(...band)) }

  private material(band: THREE.Vector2 | null = null): THREE.MeshLambertMaterial {
    const mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, alphaTest: 0.5 })
    mat.alphaToCoverage = true
    injectLeafTranslucency(mat, 'leafThin', 'impSky')
    const prev = mat.onBeforeCompile, key = mat.customProgramCacheKey.bind(mat)
    const splat = splatMaskUniforms()
    mat.customProgramCacheKey = () => `${key()}|plant-impostor${band ? '-far' : ''}`
    mat.onBeforeCompile = (s, r) => {
      prev?.call(mat, s, r)
      Object.assign(s.uniforms, plantUniforms, this.own, splat, { uImpSun: { value: new THREE.Vector3(0, 1, 0) } }, band ? { uBand: { value: band } } : {})
      s.vertexShader = s.vertexShader
        .replace('#include <common>', `#include <common>\n${this.vertex(false, !!band)}\nvarying vec3 vImpWorld;`)
        .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);')
        .replace('#include <begin_vertex>', 'float gone; vec3 impWorld = impostorPoint(gone); vImpWorld = impWorld; vec3 transformed = position;')
        .replace('#include <project_vertex>', 'vec4 mvPosition = viewMatrix * vec4(impWorld, 1.0); gl_Position = gone > 0.5 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * mvPosition;')
        .replace('#include <worldpos_vertex>', 'vec4 worldPosition = vec4(impWorld, 1.0);')
      s.fragmentShader = s.fragmentShader
        .replace('#include <lights_lambert_pars_fragment>', /* glsl */ `#include <lights_lambert_pars_fragment>
          uniform sampler2D uImpMain; uniform sampler2D uImpAux; uniform float uRows; uniform float uCellPx;
          uniform vec4 uShape[${MAX_VARIANTS}]; uniform float uImpLeaf[${MAX_VARIANTS}];
          ${LEAFED_GLSL}
          uniform float uPlantOcc; uniform float uPlantTurn; uniform vec4 uImpMatch; uniform float uImpThin;
          varying vec2 vQuad; varying vec4 vImp; varying vec4 vView; varying vec3 vImpUp; varying vec3 vImpFwd; varying vec3 vImpWorld; varying vec2 vStand;
          ${STAND_LIGHT_GLSL}
          float leafThin = 0.0;
          vec3 impNormal; float impSky; float impDepth; float impShade;
          ${PALETTE_GLSL}
          ${DITHER_GLSL}
          ${PART_COVER_GLSL}
          ${SPLAT_MASK_PARS}
          ${VIEW_GLSL}
          float impBare = 0.0;
          void impSample(float ring, float yaw, float w, vec2 q, float lod, inout vec4 m, inout vec4 a, inout vec3 n) {
            if (w < 0.004) return;
            float k = mod(yaw, ${YAWS.toFixed(1)});
            float off = (vView.x - yaw) * ${((Math.PI * 2) / YAWS).toFixed(6)};
            off = atan(sin(off), cos(off));
            // what stands in front of the middle of the tree slides across as the view turns
            float z = 0.0;
            if (lod <= 1.4) {
            vec4 g = textureLod(uImpAux, cellUv(vImp.x, ring, k, q), lod + 1.5);
            float c0 = textureLod(uImpMain, cellUv(vImp.x, ring, k, q), lod + 1.5).a;
            z = c0 > 0.05 ? (g.b / c0 * 2.0 - 1.0) : 0.0;
            }
            vec2 p = vec2(q.x + z * sin(off) * uShape[int(vImp.x + 0.5)].w, q.y);
            vec2 uv = cellUv(vImp.x, ring, k, p);
            float l = ring < 0.5 ? lod : max(0.0, lod - 1.0);
            vec4 mm = textureLod(uImpMain, uv, l), aa = textureLod(uImpAux, uv, l);
            m += mm * w; a += aa * w;
            // the photograph's own frame, turned to where it was taken from
            vec2 xy = aa.xy - 0.5 * mm.a;
            xy = xy * 2.0 / max(mm.a, 1e-3);
            float zz = sqrt(max(0.0, 1.0 - dot(xy, xy)));
            float ang = yaw * ${((Math.PI * 2) / YAWS).toFixed(6)} + vView.w;
            float e = ring * ${ELEV[1].toFixed(6)};
            vec3 to = vec3(sin(ang) * cos(e), sin(e), cos(ang) * cos(e));
            vec3 rt = vec3(cos(ang), 0.0, -sin(ang));
            n += (rt * xy.x + cross(to, rt) * xy.y + to * zz) * mm.a * w;
          }
        `)
        .replace('#include <map_fragment>', /* glsl */ `
          splatDissolve(vImpWorld);
          if (plantDither(gl_FragCoord.xy) < vImp.z) discard;
          vec4 m = vec4(0.0), a = vec4(0.0); vec3 n = vec3(0.0);
          vec2 vq = vQuad; float shard = 0.0;
          float y0 = floor(vView.x), yf = smoothstep(0.12, 0.88, vView.x - y0);
          // one level for the whole quad: the cells are not continuous, so the hardware cannot pick it
          vec2 dq = fwidth(vQuad) * 0.5 * uCellPx;
          float lod = max(0.0, log2(max(dq.x, dq.y)));
          // nearer than its texels are fine, a photograph turns to smooth blobs: cut it into pieces the
          // size of leaves, each a texel or so out of place, and it keeps the ragged edge of a crown
          float big = 1.0 - smoothstep(0.55, 1.15, max(dq.x, dq.y));
          if (big > 0.0) {
            // leaves only: a trunk cut into pieces is a picket fence
            vec4 what = textureLod(uImpMain, cellUv(vImp.x, vView.y, mod(floor(vView.x + 0.5), ${YAWS.toFixed(1)}), vq), 1.5);
            big *= smoothstep(0.35, 0.75, what.b / max(what.a, 0.02));
          }
          if (big > 0.0) {
            vec2 leafAt = mat2(0.82, -0.57, 0.57, 0.82) * vQuad * vImp.w * 6.5;
            leafAt.x += 0.5 * floor(leafAt.y);
            vec3 h3 = fract(vec3(floor(leafAt).xyx) * vec3(0.1031, 0.1030, 0.0973) + vImp.y);
            h3 += dot(h3, h3.yxz + 33.33);
            vec2 rnd2 = fract((h3.xx + h3.yz) * h3.zy) - 0.5;
            vq += rnd2 * big * 5.0 / uCellPx;
            shard = rnd2.x * big;
          }
          if (lod > 1.4) {
            // small on screen: each pixel takes ONE of the four photographs, by weight. Two reads, not
            // sixteen, and most pixels of a card are the empty ones that stop after the first
            vec2 pick = fract(plantDither(gl_FragCoord.yx + 17.0) + vec2(vImp.y, vImp.y * 7.31));
            float r1 = vView.y + step(pick.x, vView.z), y1 = y0 + step(pick.y, yf);
            vec4 first = textureLod(uImpMain, cellUv(vImp.x, r1, mod(y1, ${YAWS.toFixed(1)}), vq), lod);
            // little there and most of it leaf: nothing. Little there and wood: bare twigs
            if (first.a * (uImpMatch.w + 0.22 * min(lod, 5.0)) < 0.3 && (first.a < 0.02 || first.b > 0.4 * first.a)) discard;
            impSample(r1, y1, 1.0, vq, lod, m, a, n);
          } else {
            impSample(vView.y, y0, (1.0 - yf) * (1.0 - vView.z), vq, lod, m, a, n);
            impSample(vView.y, y0 + 1.0, yf * (1.0 - vView.z), vq, lod, m, a, n);
            impSample(vView.y + 1.0, y0, (1.0 - yf) * vView.z, vq, lod, m, a, n);
            impSample(vView.y + 1.0, y0 + 1.0, yf * vView.z, vq, lod, m, a, n);
          }
          // averaging thins a crown with distance; the threshold falls to keep its area
          // and a stem narrower than a texel must not fall under it, or a trunk comes and goes up its length
          float leafy = m.b / max(m.a, 1e-3);
          diffuseColor.a = clamp(m.a * mix(1.0 + 0.45 * min(lod, 4.0), uImpMatch.w + 0.22 * min(lod, 5.0), leafy), 0.0, 1.0);
          // bare twigs have a share of the pixel and no threshold; a stem that fills its texels stays whole
          impBare = 1.0 - step(0.4, leafy);
          if (impBare > 0.5) diffuseColor.a = max(m.a, smoothstep(0.42, 0.62, m.a));
          else if (diffuseColor.a < 0.3) discard;
          float inv = 1.0 / max(m.a, 1e-3);
          vec3 f = clamp(m.rgb * inv, 0.0, 1.0);
          a *= inv;
          f.r *= 1.0 + 0.5 * shard;
          float turn = f.g + (vImp.y - 0.62) * uPlantTurn;
          diffuseColor.rgb = mix(plantColour(vImp.x, 0.0, 0.0, f.r, f.g), plantColour(vImp.x, turn, 1.0, f.r, 0.0), f.b);
          leafThin = f.b * uImpThin * leafSap(uImpLeaf[int(vImp.x + 0.5)]);
          impNormal = normalize((viewMatrix * vec4(n + vec3(0.0, 1e-4, 0.0), 0.0)).xyz);
          impSky = a.a;
          impShade = f.r;
          impDepth = (a.b * 2.0 - 1.0) * vImp.w * uShape[int(vImp.x + 0.5)].w;
        `)
        .replace('#include <alphatest_fragment>', `
          if (impBare > 0.5) { diffuseColor.a = partCover(diffuseColor.a, gl_FragCoord.xy); if (diffuseColor.a <= 0.0) discard; }
          else {
          #include <alphatest_fragment>
          }`)
        .replace('#include <normal_fragment_begin>', 'vec3 normal = impNormal; vec3 nonPerturbedNormal = impNormal; float faceDirection = 1.0;')
        .replace('#include <normal_fragment_maps>', '')
        // the crown has depth for the cascades to shade: a leaf at the back is not at the quad
        .replace('vec3 geometryPosition = - vViewPosition;', 'vec3 geometryPosition = - vViewPosition + normalize( vViewPosition ) * impDepth;')
        .replace('#include <aomap_fragment>', /* glsl */ `
          // leaf against leaf: the drawn shade says which leaves of a spray lie under the others
          float lit = smoothstep(uImpMatch.y, uImpMatch.z, impSky + (impShade - 0.6) * 0.9);
          reflectedLight.indirectDiffuse *= mix(1.0, (0.3 + 0.7 * impSky) * mix(uImpMatch.x, 1.0, lit), uPlantOcc) * standSky(vStand);
          reflectedLight.directDiffuse *= mix(1.0, lit, uPlantOcc) * standSun(vStand);
        `)
    }
    return mat
  }

  private castN = 0
  /** once a frame: pack the cards that can cast, when the eye has moved or the trees have */
  follow(eye: THREE.Vector3) {
    const now = performance.now(), moved = Math.hypot(eye.x - this.castAt.x, eye.z - this.castAt.z)
    if (!(moved > 14) && !(this.castDirty && now - this.castWhen > 300)) return
    this.castAt.copy(eye)
    this.castDirty = false
    this.castWhen = now
    const m = this.mesh.instanceMatrix.array as Float32Array, a = this.aInst.array as Float32Array, R = (this.own.uShadowReach.value as number) + 16, n = this.mesh.count
    const inside = (o: number) => m[o + 5] > 1e-4 && Math.abs(m[o + 12] - eye.x) < R && Math.abs(m[o + 14] - eye.z) < R && (m[o + 12] - eye.x) ** 2 + (m[o + 14] - eye.z) ** 2 < R * R
    let k = 0
    for (let i = 0; i < n; i++) if (inside(i * 16)) k++
    if (k > this.casters.instanceMatrix.count) {
      const cap = Math.ceil(k * 1.4)
      this.casters.dispose()
      this.casters.instanceMatrix = new THREE.InstancedBufferAttribute(new Float32Array(cap * 16), 16)
      this.casters.geometry.dispose()
      this.casters.geometry = new THREE.PlaneGeometry(2, 2)
      this.casters.geometry.setAttribute('aInst', new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4))
    }
    const cm = this.casters.instanceMatrix, ca = this.casters.geometry.getAttribute('aInst') as THREE.InstancedBufferAttribute
    this.castN = 0
    this.castSlot.fill(-1)
    for (let i = 0; i < n; i++) if (inside(i * 16)) {
      const at = this.castN++
      for (let q = 0; q < 16; q++) (cm.array as Float32Array)[at * 16 + q] = m[i * 16 + q]
      for (let q = 0; q < 3; q++) (ca.array as Float32Array)[at * 4 + q] = a[i * 4 + q]
      ;(ca.array as Float32Array)[at * 4 + 3] = this.castStamps[i]
      this.castSlot[i] = at
    }
    for (const [b, size] of [[cm, 16], [ca, 4]] as const) { b.clearUpdateRanges(); b.addUpdateRange(0, this.castN * size); b.needsUpdate = true }
  }

  private readonly sunDir = { value: new THREE.Vector3(0, 1, 0) }
  private depth(): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: { ...plantUniforms, ...this.own, uImpSun: this.sunDir } as unknown as Record<string, THREE.IUniform>,
      vertexShader: `${this.vertex(true)}\nvoid main() { float gone; vec3 p = impostorPoint(gone); gl_Position = gone > 0.5 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(p, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uImpMain; uniform float uRows; uniform float uCastCut;
        varying vec2 vQuad; varying vec4 vImp; varying vec4 vView;
        ${VIEW_GLSL}
        ${DITHER_GLSL}
        void main() {
          if (plantDither(gl_FragCoord.xy) < vImp.z) discard;
          float k = mod(floor(vView.x + 0.5), ${YAWS.toFixed(1)});
          if (texture2D(uImpMain, cellUv(vImp.x, vView.y + step(0.5, vView.z), k, vQuad)).a < uCastCut) discard;
          gl_FragColor = vec4(1.0);
        }`,
    })
  }

  setSun(dir: THREE.Vector3) { if (dir.lengthSq() > 1e-6) this.sunDir.value.copy(dir).normalize() }
  /** how far the planted world reaches, and how far a card still casts */
  setReach(far: number, shadow: number) { this.own.uFarEdge.value = far; this.own.uShadowReach.value = shadow }

  /** kept between bakes: a disposed material takes its program with it, and compiling them again was 0.4 s a species */
  private readonly lenses = new Map<PlantMaterials, { wood: THREE.ShaderMaterial; leaf: THREE.ShaderMaterial }>()
  private readonly copy = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, uniforms: { a: { value: null }, b: { value: null }, uOrigin: { value: new THREE.Vector2() } }, vertexShader: COPY_VERT, fragmentShader: COPY_FRAG.replace('uniform sampler2D a;', 'uniform vec2 uOrigin; uniform sampler2D a;'), depthTest: false, depthWrite: false })

  /** Photograph plants again: the leaves on them changed (the day of the year), or the shapes did. `rows`: only these. */
  rebake(sources: ImpostorSource[], rows: number[] | null = null) {
    const todo = sources.map((src, row) => ({ src, row })).filter(({ row }) => !rows || rows.includes(row))
    if (!todo.length) return
    const r = this.renderer, C = this.cell
    const big = new THREE.WebGLRenderTarget(C * YAWS * SS, C * SS, { count: 2, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter })
    const saved = { target: r.getRenderTarget(), colour: r.getClearColor(new THREE.Color()), alpha: r.getClearAlpha(), vp: r.getViewport(new THREE.Vector4()), sc: r.getScissor(new THREE.Vector4()), st: r.getScissorTest(), auto: r.autoClear, tone: r.toneMapping }
    r.toneMapping = THREE.NoToneMapping
    r.autoClear = false
    r.setClearColor(0x000000, 0)
    const copy = this.copy
    copy.uniforms.a.value = big.textures[0]
    copy.uniforms.b.value = big.textures[1]
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), copy)
    quad.frustumCulled = false
    const flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
    // three multiplies a renderer viewport by the pixel ratio; a target's own viewport is in texels
    const view = (t: THREE.WebGLRenderTarget, x: number, y: number, w: number, h: number) => { t.viewport.set(x, y, w, h); t.scissor.set(x, y, w, h); t.scissorTest = true; r.setRenderTarget(t) }
    if (!rows) {
      view(this.target, 0, 0, this.target.width, this.target.height)
      r.clear()
      for (const [m, l] of this.lenses) if (!sources.some((s) => s.materials === m)) { l.wood.dispose(); l.leaf.dispose(); this.lenses.delete(m) }
    }
    // the mips are made once, after the last photograph
    const mips = (on: boolean) => { for (const t of this.target.textures) t.generateMipmaps = on }
    mips(false)
    todo.forEach(({ src, row }, at) => {
      const { plant, materials } = src
      const half = plant.height / 2
      const E = Math.max(...ELEV.map((e) => half * Math.cos(e) + plant.radius * Math.sin(e)), plant.radius) * (1 + PAD)
      const reach = Math.hypot(half, plant.radius)
      this.extents[row] = E
      this.heights[row] = plant.height
      this.shape[row].set(E, half, plant.height, reach / E)
      const scene = new THREE.Scene()
      let lens = this.lenses.get(materials)
      if (!lens) this.lenses.set(materials, (lens = { wood: plantGBuffer(materials, false), leaf: plantGBuffer(materials, true) }))
      const { wood, leaf } = lens
      const leaves = new THREE.Mesh(plant.leaves, leaf)
      leaves.visible = showsCards(materials)
      this.leaf[row] = materials.own.uPlantShare.value
      scene.add(new THREE.Mesh(plant.wood, wood), leaves)
      const cam = new THREE.OrthographicCamera(-E, E, E, -E, 0.01, reach * 4)
      const depth = new THREE.Vector2(reach * 2 - reach, reach * 2)
      wood.uniforms.uDepth.value = depth
      leaf.uniforms.uDepth.value = depth
      const strips: [ring: number, w: number, y: number][] = [[0, C, C * 0.5], [1, C / 2, 0], [2, C / 2, 0]]
      for (const [ring, w, y] of strips) {
        view(big, 0, 0, big.width, big.height)
        r.clear()
        for (let k = 0; k < YAWS; k++) {
          const a = (k / YAWS) * Math.PI * 2, e = ELEV[ring]
          cam.position.set(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)).multiplyScalar(reach * 2)
          cam.position.y += half
          cam.lookAt(0, half, 0)
          view(big, k * w * SS, 0, w * SS, w * SS)
          r.render(scene, cam)
        }
        const x0 = ring === 2 ? C * 4 : 0
        copy.uniforms.uOrigin.value.set(x0, row * C * 1.5 + y)
        view(this.target, x0, row * C * 1.5 + y, w * YAWS, w)
        if (at === todo.length - 1 && ring === 2) mips(true)
        r.render(quad, flat)
      }
    })
    quad.geometry.dispose()
    big.dispose()
    this.target.scissorTest = false
    this.target.viewport.set(0, 0, this.target.width, this.target.height)
    r.toneMapping = saved.tone
    r.autoClear = saved.auto
    r.setRenderTarget(saved.target)
    r.setViewport(saved.vp)
    r.setScissor(saved.sc)
    r.setScissorTest(saved.st)
    r.setClearColor(saved.colour, saved.alpha)
  }

  /** the scale that brings variant v to height h */
  scaleFor(v: number, h: number): number { return h / (this.heights[v] || 1) }

  set(i: number, x: number, y: number, z: number, h: number, variant: number, yaw: number, wide: number, stand = 0) {
    const s = this.scaleFor(variant, h), a = this.mesh.instanceMatrix.array as Float32Array, o = i * 16
    a.fill(0, o, o + 16)
    a[o] = a[o + 5] = a[o + 10] = s
    a[o + 12] = x; a[o + 13] = y; a[o + 14] = z; a[o + 15] = 1
    this.aInst.setXYZW(i, variant + stand * STAND_PACK, yaw, wide, this.stamps[i])
  }
  place(i: number, x: number, y: number, z: number, h: number, variant: number, yaw: number, wide: number, stand = 0) {
    this.set(i, x, y, z, h, variant, yaw, wide, stand)
    // both buffers go up on the same draw, so one set of books answers for both
    if (this.uploads.shouldRegister()) this.aInst.addUpdateRange(i * 4, 4)
    this.touch(i)
    this.aInst.needsUpdate = true
  }
  /** tree i began to change hands: in the picture, and in the shadow maps (world/trees.ts) */
  handOver(i: number, stamp: number, cast: number) {
    if (i >= this.stamps.length) return
    if (this.stamps[i] !== stamp) {
      this.stamps[i] = stamp
      ;(this.aInst.array as Float32Array)[i * 4 + 3] = stamp
      if (this.uploads.shouldRegister()) this.aInst.addUpdateRange(i * 4, 4)
      this.touch(i, false)
      this.aInst.needsUpdate = true
    }
    if (this.castStamps[i] === cast) return
    this.castStamps[i] = cast
    const at = this.castSlot[i]
    if (at < 0) return
    const ca = this.casters.geometry.getAttribute('aInst') as THREE.InstancedBufferAttribute
    ;(ca.array as Float32Array)[at * 4 + 3] = cast
    ca.addUpdateRange(at * 4, 4)
    ca.needsUpdate = true
  }
  private touch(i: number, moved = true) {
    if (moved) this.castDirty = true
    this.uploads.mark(i * 16, 16)
    if (this.uploads.shouldRegister()) this.mesh.instanceMatrix.addUpdateRange(i * 16, 16)
    this.mesh.instanceMatrix.needsUpdate = true
  }
  setVisible(i: number, on: boolean, size: number) {
    const a = this.mesh.instanceMatrix.array as Float32Array, s = on ? size : 0
    a[i * 16] = a[i * 16 + 5] = a[i * 16 + 10] = s
    this.touch(i)
  }
  /** a full rewrite just happened (assets/uploads.ts says why the ranges must go) */
  commit(count: number) {
    this.mesh.count = count
    this.castDirty = true
    this.mesh.instanceMatrix.clearUpdateRanges()
    this.aInst.clearUpdateRanges()
    this.uploads.markAll()
    this.mesh.instanceMatrix.needsUpdate = true
    this.aInst.needsUpdate = true
  }
  uploadState() {
    return { matrixAll: this.uploads.pendingAll, matrixRanges: this.uploads.pendingRanges.length, matrixMarked: this.uploads.marked, matrixSent: this.uploads.sent }
  }
}
