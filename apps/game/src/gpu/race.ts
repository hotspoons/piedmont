// WebGL against WebGPU, on the world that is loaded, before a single shader is ported.
//
// three's two renderers share one core, so both can draw the same Scene. What they cannot share is our
// GLSL: WebGPU ignores `onBeforeCompile` and refuses a ShaderMaterial. So for the race every mesh wears
// a plain standard material with its own colour and map, in both, and what is compared is what the
// renderer itself costs: the main thread's share of a frame (walking, sorting, binding, encoding) and
// the time until the GPU is done with it. The numbers say what a port can win. They are not the
// game's frame: its shaders are the larger part of the GPU's work and are in neither.
//
//   await piedmont.race()            the view as it stands, `frames` frames each
import * as THREE from 'three'

export interface RaceResult { cpu: number; cpu95: number; total: number; total95: number; calls: number; triangles: number }

const mid = (a: number[], q = 0.5) => +[...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * q))].toFixed(2)

/** plain twins of the scene's materials; what cannot be twinned is left out of both renderers */
function plainClothes(scene: THREE.Scene): () => void {
  const twins = new Map<THREE.Material, THREE.Material | null>()
  const undo: (() => void)[] = []
  const twin = (m: THREE.Material): THREE.Material | null => {
    let t = twins.get(m)
    if (t !== undefined) return t
    const s = m as THREE.MeshStandardMaterial
    t = (m as THREE.ShaderMaterial).isShaderMaterial ? null : new THREE.MeshStandardMaterial({
      color: s.color ?? new THREE.Color(0.5, 0.5, 0.5), map: s.map?.isTexture && !(s.map as THREE.CompressedTexture).isCompressedTexture ? s.map : null,
      roughness: s.roughness ?? 0.9, metalness: s.metalness ?? 0, vertexColors: s.vertexColors, side: s.side, transparent: s.transparent, opacity: s.opacity, alphaTest: s.alphaTest, depthWrite: s.depthWrite,
    })
    twins.set(m, t)
    return t
  }
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh
    const was = o.visible
    const drawn = mesh.isMesh || (o as THREE.Points).isPoints || (o as THREE.Line).isLine || (o as THREE.Sprite).isSprite
    if (!drawn) return
    const mat = mesh.material
    const list = (Array.isArray(mat) ? mat : [mat]).map(twin)
    const before = o.onBeforeRender
    undo.push(() => { mesh.material = mat; o.visible = was; o.onBeforeRender = before })
    o.onBeforeRender = () => {}
    if (!mesh.isMesh || list.some((m) => !m)) { o.visible = false; return }
    mesh.material = (Array.isArray(mat) ? list : list[0]) as THREE.Material
  })
  return () => { for (const f of undo) f(); for (const t of twins.values()) t?.dispose() }
}

export async function race(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, frames = 120): Promise<Record<string, unknown>> {
  const { WebGPURenderer, RenderTarget } = await import('three/webgpu')
  const size = gl.getSize(new THREE.Vector2()), dpr = gl.getPixelRatio()
  // the game's own loop goes on between our awaits: it draws nothing while the race is on
  const draw = gl.render
  gl.render = () => {}
  const restore = plainClothes(scene)
  const env = scene.environment, fog = scene.fog, background = scene.background
  scene.environment = null
  scene.background = new THREE.Color(0xbfd2ea)
  const lights: THREE.Light[] = []
  scene.traverse((o) => { const l = o as THREE.Light; if (l.isLight && l.visible && !(l as THREE.DirectionalLight).isDirectionalLight) { l.visible = false; lights.push(l) } })
  const shadows = gl.shadowMap.enabled
  gl.shadowMap.enabled = false
  const cast: THREE.Light[] = []
  scene.traverse((o) => { const l = o as THREE.Light; if (l.isLight && l.castShadow) { l.castShadow = false; cast.push(l) } })
  const out: Record<string, unknown> = { size: [size.x * dpr, size.y * dpr] }
  const spin = (i: number) => { camera.rotation.y += Math.sin(i * 0.3) * 0.002; camera.updateMatrixWorld() }
  try {
    const pixel = new Uint16Array(4)
    const target = new THREE.WebGLRenderTarget(size.x * dpr, size.y * dpr, { samples: 4, type: THREE.HalfFloatType })
    // TEN FRAMES, THEN WAIT ONCE. Waiting costs a round trip of its own, a different one in each API, and
    // waiting on every frame measures that. `cpu` is the main thread's part of a frame, `total` the
    // rate the two together can sustain.
    const BATCH = 10
    const lap = async (go: () => void, done: () => Promise<void> | void): Promise<{ cpu: number[]; total: number[] }> => {
      const cpu: number[] = [], total: number[] = []
      for (let k = 0; k < Math.ceil(frames / BATCH) + 2; k++) {
        const a = performance.now()
        for (let i = 0; i < BATCH; i++) {
          spin(i)
          const b = performance.now()
          go()
          if (k >= 2) cpu.push(performance.now() - b)
        }
        await done()
        if (k >= 2) total.push((performance.now() - a) / BATCH)
      }
      return { cpu, total }
    }
    const say = (r: { cpu: number[]; total: number[] }, calls: number, triangles: number): RaceResult => ({ cpu: mid(r.cpu), cpu95: mid(r.cpu, 0.95), total: mid(r.total), total95: mid(r.total, 0.95), calls, triangles })

    const w = await lap(() => { gl.setRenderTarget(target); draw.call(gl, scene, camera) }, () => { gl.setRenderTarget(null); gl.readRenderTargetPixels(target, 0, 0, 1, 1, pixel) })
    out.webgl = say(w, gl.info.render.calls, gl.info.render.triangles)
    gl.setRenderTarget(null)
    target.dispose()

    const canvas = document.createElement('canvas')
    const gpu = new WebGPURenderer({ canvas, antialias: true })
    gpu.setPixelRatio(dpr)
    gpu.setSize(size.x, size.y, false)
    await gpu.init()
    const backend = gpu.backend as unknown as { isWebGPUBackend?: boolean; device?: { queue: { onSubmittedWorkDone(): Promise<void> } } }
    out.backend = backend.isWebGPUBackend ? 'webgpu' : 'webgl2 (fallback)'
    const errors: string[] = []
    const say2 = console.error
    console.error = (...a) => { if (errors.length < 5) errors.push(String(a[0]).slice(0, 300)); say2(...a) }
    const t0 = performance.now()
    await gpu.compileAsync(scene, camera)
    out.gpuCompileMs = Math.round(performance.now() - t0)
    const into = new RenderTarget(size.x * dpr, size.y * dpr, { samples: 4, type: THREE.HalfFloatType })
    gpu.setRenderTarget(into)
    let calls = 0, triangles = 0
    const p = await lap(() => { gpu.render(scene, camera); calls = gpu.info.render.drawCalls; triangles = gpu.info.render.triangles }, async () => { await backend.device?.queue.onSubmittedWorkDone() })
    console.error = say2
    out.webgpu = say(p, calls, triangles)
    out.errors = errors
    into.dispose()
    gpu.dispose()
  } finally {
    scene.environment = env
    scene.fog = fog
    scene.background = background
    gl.shadowMap.enabled = shadows
    for (const l of lights) l.visible = true
    for (const l of cast) l.castShadow = true
    restore()
    gl.render = draw
  }
  return out
}
