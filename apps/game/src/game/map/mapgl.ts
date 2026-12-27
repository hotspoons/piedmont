// The map's own small WebGL picture: cells of triangles that never change, under a camera that does.
//
// Nothing is rebuilt as the map turns: a frame is one matrix a cell and a few dozen draws, in the map's worker
// and into the map's own canvas, so the game's renderer (WebGL or WebGPU) knows nothing of it. The painter's
// order is the drawing order: land, water and paths, buildings (which hide each other by depth), roads
// from the least to the greatest, bridges from the lowest to the highest, the route.
import { CASING, type Cell, FILL_KINDS, FILLS, GROUND, LINE_KINDS, LINES, type Mesh, RUNS } from './mapcells'
import { eyeDistance, FAR, focal, type MapView, matrix } from './mapview'

const LINE_VS = `#version 300 es
layout(location=0) in vec3 aPos; layout(location=1) in vec2 aOut; layout(location=2) in float aHalf; layout(location=3) in float aKind; layout(location=4) in float aGrow;
uniform mat4 uM; uniform float uFocal; uniform float uGrow; uniform float uFlat; uniform vec4 uColour[${LINE_KINDS.length}]; uniform float uMin[${LINE_KINDS.length}];
out vec4 vC; out float vW;
uniform vec3 uCase;
void main() {
  int k = int(aKind + 0.5);
  vec3 p = vec3(aPos.xy, aPos.z * (1.0 - uFlat));
  float px = max(1e-6, (uM * vec4(p, 1.0)).w) / uFocal;
  float grow = max(uGrow, aGrow * 1.1);
  float halfW = max(aHalf, uMin[k] * 0.5 * px) + grow * px;
  p.xy += aOut * halfW;
  gl_Position = uM * vec4(p, 1.0);
  vW = gl_Position.w;
  vec4 c = uColour[k];
  vC = grow > 0.0 ? vec4(uCase, c.a) : c;
}`
const FILL_VS = `#version 300 es
layout(location=0) in vec3 aPos;
uniform mat4 uM; uniform vec4 uColour[${FILL_KINDS.length}];
out vec4 vC; out float vW;
void main() { gl_Position = uM * vec4(aPos.xy, 0.0, 1.0); vW = gl_Position.w; vC = uColour[int(aPos.z + 0.5)]; }`
const BLOCK_VS = `#version 300 es
layout(location=0) in vec4 aPos;
uniform mat4 uM; uniform vec3 uRoof; uniform float uAlpha;
out vec4 vC; out float vW;
void main() { gl_Position = uM * vec4(aPos.xyz, 1.0); vW = gl_Position.w; vC = vec4(uRoof * aPos.w, uAlpha); }`
/** far off the drawing sinks into its own ground, so that nothing at the top of the picture swarms */
const FS = `#version 300 es
precision mediump float;
in vec4 vC; in highp float vW; uniform vec2 uHaze; uniform float uA; out vec4 o;
void main() { float a = vC.a * uA * (1.0 - smoothstep(uHaze.x, uHaze.y, vW)); o = vec4(vC.rgb * a, a); }`

const rgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number]

interface Buf { vao: WebGLVertexArrayObject; v: WebGLBuffer; i: WebGLBuffer; n: number }
export interface CellGL { cell: Cell; fills: Buf | null; blocks: Buf | null; under: Buf | null; roads: Buf | null; decks: Buf | null }
type Prog = { p: WebGLProgram; u: (name: string) => WebGLUniformLocation | null }

export class MapGL {
  readonly gl: WebGL2RenderingContext
  private line: Prog
  private fill: Prog
  private block: Prog
  private route: Buf | null = null
  private routeAt: [number, number] = [0, 0]
  private readonly m = new Float32Array(16)
  /** what the last picture took, for a probe */
  draws = 0

  constructor(canvas: OffscreenCanvas | HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, depth: true, stencil: false, powerPreference: 'low-power' }) as WebGL2RenderingContext | null
    if (!gl) throw new Error('no WebGL 2 for the map')
    this.gl = gl
    this.line = this.program(LINE_VS)
    this.fill = this.program(FILL_VS)
    this.block = this.program(BLOCK_VS)
    gl.useProgram(this.fill.p)
    gl.uniform4fv(this.fill.u('uColour'), FILL_KINDS.flatMap((k) => [...rgb(FILLS[k]), 1]))
    gl.useProgram(this.line.p)
    gl.uniform1fv(this.line.u('uMin'), LINE_KINDS.map((k) => LINES[k].min))
    gl.uniform3fv(this.line.u('uCase'), rgb(CASING))
    gl.useProgram(this.block.p)
    gl.uniform3fv(this.block.u('uRoof'), rgb('#343a40'))
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.depthFunc(gl.LEQUAL)
  }

  private program(vs: string): Prog {
    const gl = this.gl, p = gl.createProgram()!
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, FS]] as const) {
      const s = gl.createShader(type)!
      gl.shaderSource(s, src)
      gl.compileShader(s)
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(`map shader: ${gl.getShaderInfoLog(s)}`)
      gl.attachShader(p, s)
    }
    gl.linkProgram(p)
    const memo = new Map<string, WebGLUniformLocation | null>()
    return { p, u: (n) => { if (!memo.has(n)) memo.set(n, gl.getUniformLocation(p, n)); return memo.get(n)! } }
  }

  private buffer(mesh: Mesh, sizes: number[], usage?: number): Buf | null {
    if (!mesh.i.length) return null
    const gl = this.gl, vao = gl.createVertexArray()!, v = gl.createBuffer()!, i = gl.createBuffer()!, stride = sizes.reduce((a, b) => a + b, 0) * 4
    gl.bindVertexArray(vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, v)
    gl.bufferData(gl.ARRAY_BUFFER, mesh.v, usage ?? gl.STATIC_DRAW)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, i)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.i, usage ?? gl.STATIC_DRAW)
    let at = 0
    sizes.forEach((n, k) => { gl.enableVertexAttribArray(k); gl.vertexAttribPointer(k, n, gl.FLOAT, false, stride, at); at += n * 4 })
    gl.bindVertexArray(null)
    return { vao, v, i, n: mesh.i.length }
  }
  private drop(b: Buf | null) {
    if (!b) return
    this.gl.deleteVertexArray(b.vao); this.gl.deleteBuffer(b.v); this.gl.deleteBuffer(b.i)
  }

  /** the triangles go to the graphics card and are let go of here */
  add(cell: Cell): CellGL {
    const L = [3, 2, 1, 1, 1]
    const out: CellGL = { cell, fills: this.buffer(cell.fills, [3]), blocks: this.buffer(cell.blocks, [4]), under: this.buffer(cell.under, L), roads: this.buffer(cell.roads, L), decks: this.buffer(cell.decks, L) }
    const none: Mesh = { v: new Float32Array(0), i: new Uint32Array(0) }
    cell.fills = cell.blocks = cell.under = cell.roads = cell.decks = none
    return out
  }
  remove(c: CellGL): void {
    for (const b of [c.fills, c.blocks, c.under, c.roads, c.decks]) this.drop(b)
  }
  setRoute(mesh: Mesh | null, ox = 0, oy = 0): void {
    this.drop(this.route)
    this.route = mesh ? this.buffer(mesh, [3, 2, 1, 1, 1], this.gl.DYNAMIC_DRAW) : null
    this.routeAt = [ox, oy]
  }

  draw(v: MapView, dpr: number, cells: CellGL[]): void {
    const gl = this.gl, canvas = gl.canvas, W = Math.max(1, Math.round(v.w * dpr)), H = Math.max(1, Math.round(v.h * dpr))
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H }
    gl.viewport(0, 0, W, H)
    const [r, g, b] = rgb(GROUND)
    gl.clearColor(r, g, b, 1)
    gl.depthMask(true)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    this.draws = 0
    const D = eyeDistance(v), haze: [number, number] = v.pitch > 0.3 ? [D * (1 + (FAR - 1) * 0.35), D * FAR * 0.86] : [D * 40, D * 50]
    const seen = (s: number, from: number) => (from <= 0 ? 1 : Math.max(0, Math.min(1, s / from - 1)))
    const start = (p: Prog, a = 1) => { gl.useProgram(p.p); gl.uniform2f(p.u('uHaze'), haze[0], haze[1]); gl.uniform1f(p.u('uA'), a) }
    const draw = (p: Prog, c: Cell, buf: Buf | null, from = 0, n = buf?.n ?? 0) => {
      if (!buf || !n) return
      gl.uniformMatrix4fv(p.u('uM'), false, matrix(v, c.ox, c.oy, this.m))
      gl.bindVertexArray(buf.vao)
      gl.drawElements(gl.TRIANGLES, n, gl.UNSIGNED_INT, from * 4)
      this.draws++
    }
    gl.disable(gl.DEPTH_TEST)
    start(this.fill)
    for (const c of cells) draw(this.fill, c.cell, c.fills)

    const L = this.line
    start(L)
    gl.uniform1f(L.u('uFocal'), focal(v))
    gl.uniform4fv(L.u('uColour'), LINE_KINDS.flatMap((k) => [...rgb(LINES[k].colour), seen(v.scale, LINES[k].from)]))
    gl.uniform1f(L.u('uGrow'), 0)
    gl.uniform1f(L.u('uFlat'), 0)
    for (const c of cells) draw(L, c.cell, c.under)

    const near = seen(v.scale, 0.16)
    if (near > 0) {
      gl.enable(gl.DEPTH_TEST)
      start(this.block)
      gl.uniform1f(this.block.u('uAlpha'), near)
      for (const c of cells) draw(this.block, c.cell, c.blocks)
      gl.disable(gl.DEPTH_TEST)
    }

    start(L)
    // every edge first, then every road from the least: where roads meet there is no line across
    for (const grow of [1.1, 0]) {
      gl.uniform1f(L.u('uGrow'), grow)
      for (let k = 0; k < RUNS.length; k++) {
        if (RUNS[k].every((kind) => seen(v.scale, LINES[kind].from) <= 0)) continue
        for (const c of cells) draw(L, c.cell, c.roads, c.cell.runs[k]?.[0] ?? 0, c.cell.runs[k]?.[1] ?? 0)
      }
    }
    // a bridge: its shadow on the drawing, then itself
    if (v.scale > 0.08) {
      gl.uniform1f(L.u('uA'), 0.4)
      gl.uniform1f(L.u('uFlat'), 1)
      gl.uniform1f(L.u('uGrow'), 2)
      for (const c of cells) draw(L, c.cell, c.decks)
    }
    gl.uniform1f(L.u('uA'), 1)
    gl.uniform1f(L.u('uFlat'), 0)
    gl.uniform1f(L.u('uGrow'), 0)
    for (const c of cells) draw(L, c.cell, c.decks)
    if (this.route) {
      gl.uniform2f(L.u('uHaze'), haze[1], haze[1] * 1.6)
      const at = { ox: this.routeAt[0], oy: this.routeAt[1] } as Cell
      gl.uniform1f(L.u('uGrow'), 1.4)
      draw(L, at, this.route)
      gl.uniform1f(L.u('uGrow'), 0)
      draw(L, at, this.route)
    }
    gl.bindVertexArray(null)
  }
  /** wait for the card, for a measurement */
  finish(): void { const px = new Uint8Array(4); this.gl.readPixels(0, 0, 1, 1, this.gl.RGBA, this.gl.UNSIGNED_BYTE, px) }
}
