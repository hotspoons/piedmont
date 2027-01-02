// The place editor's view: the same map and the same renderer as the game, with a camera of its own, what is under the pointer, and lines over the picture.
import init, { Page, prepare } from './piedmont_web.js'
import { file, Missing, tries, words as read } from './again'
import ours from '../tools/maps.json'

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const canvas = el<HTMLCanvasElement>('view'), words = el('say'), hit = el('hit')
const say = (s: string) => { words.textContent = s; words.hidden = !s }
const asked = new URLSearchParams(location.search)
const map = /^[\w-]+$/.exec(location.hash.slice(1))?.[0] ?? ours[0][0]
const base = `${asked.get('data') ?? ''}/sites/${map}/web/`

let names: Record<string, string> = {}, whole = false
const called = (name: string) => { const h = names[name]; return /^\w{9,}$/.test(h ?? '') ? `by/${h.slice(0, 2)}/${h}${name.slice(name.lastIndexOf('.'))}` : name }
async function get(name: string, how?: RequestInit) {
  if (whole && !(name in names)) throw new Missing(`${name}: not there`)
  return file(base + called(name), name, how)
}

async function main() {
  if (!(await navigator.gpu?.requestAdapter())) return say(navigator.gpu ? 'This editor needs WebGPU to draw. This browser has it, but found no graphics card it can use.' : 'This editor needs WebGPU to draw, and this browser does not have it.')
  say(`Loading ${map} ...`)
  const none = (e: unknown) => { if (!(e instanceof Missing)) throw e; return undefined }
  await get('index.json', { cache: 'no-cache' }).then((b) => { try { return JSON.parse(read(b)) } catch { return {} } }).then((x: { format?: string; files?: Record<string, string>; whole?: boolean }) => { if (x.format === 'piedmont-files-1') { names = x.files ?? {}; whole = x.whole === true } }).catch(none)
  const text = (name: string) => get(name).then(read), maybe = (name: string) => text(name).catch(none)
  const beside = (f: string) => file(new URL(`../${f}`, new URL(base, location.href)), f).then(read).then((t): [string, string][] => (t.trimStart().startsWith('{') ? [[f, t]] : [])).catch(() => [])
  const airfields = text('airports.json').then((t): [string, string][] => [['airports.json', t]]).catch(() => [])
  const [manifest, bridges, outer, , ...papers] = await Promise.all([text('manifest.json'), maybe('bridges.json'), maybe('outer/index.json'), tries(() => init(), null, [400, 800, 1600, 3200]).then(() => { prepare() }), ...['courses.json', 'stunts.json', 'points.json', 'zones.json', 'menu.json'].map(beside), airfields])
  const dots = () => {
    const by = devicePixelRatio
    return [Math.max(1, Math.round(canvas.clientWidth * by)), Math.max(1, Math.round(canvas.clientHeight * by))] as const
  }
  ;[canvas.width, canvas.height] = dots()
  const page = await Page.open(canvas, manifest, bridges, outer, JSON.stringify({ map, papers: Object.fromEntries(papers.flat()), hour: 14, traffic: 0 }))
  page.edit()

  let out = 0
  const queue: [number, string][] = []
  const open = new Map<number, AbortController>()
  const next = () => {
    while (out < 12 && queue.length) {
      const [id, name] = queue.shift()!
      out++
      const stop = new AbortController(), late = setTimeout(() => stop.abort(new Error(`${name}: no answer`)), 60_000)
      open.set(id, stop)
      get(name, { signal: stop.signal }).then((b) => page.arrived(id, new Uint8Array(b), ''), (e: Error) => page.arrived(id, undefined, e.message)).finally(() => { clearTimeout(late); open.delete(id); out--; next() })
    }
  }
  const serve = () => {
    for (const id of page.unwanted()) {
      const i = queue.findIndex((q) => q[0] === id)
      if (i < 0) open.get(id)?.abort(new Error('left')); else { queue.splice(i, 1); page.arrived(id, undefined, 'left') }
    }
    for (const l of page.wanted().split('\n')) { const i = l.indexOf(' '); if (i > 0) queue.push([+l.slice(0, i), l.slice(i + 1)]) }
    next()
  }

  const at: [number, number, number] = [0, 0, 0]
  let yaw = 0.4, pitch = 0.85, dist = 220, drag: { x: number; y: number; turn: boolean } | null = null, picked: { at: number[]; n: number[]; far: number; kind: string } | null = null
  const pose = () => {
    const flat = Math.cos(pitch) * dist
    page.pose([at[0] + Math.sin(yaw) * flat, at[1] + Math.sin(pitch) * dist, at[2] + Math.cos(yaw) * flat], at, 55)
  }
  const mark = () => {
    if (!picked) { page.lines('[]'); return }
    const [x, y, z] = picked.at, s = 8
    page.lines(JSON.stringify([
      { a: [x - s, y, z], b: [x + s, y, z], tint: [1, 0.85, 0.2, 1] },
      { a: [x, y, z - s], b: [x, y, z + s], tint: [1, 0.85, 0.2, 1] },
      { a: [x, y, z], b: [x, y + s, z], tint: [1, 0.85, 0.2, 1] },
    ]))
  }
  canvas.addEventListener('contextmenu', (e) => e.preventDefault())
  canvas.addEventListener('pointerdown', (e) => {
    canvas.focus(); canvas.setPointerCapture(e.pointerId)
    drag = { x: e.clientX, y: e.clientY, turn: e.button !== 0 || e.shiftKey }
  })
  canvas.addEventListener('pointerup', (e) => {
    if (drag && !drag.turn && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 4) {
      const r = canvas.getBoundingClientRect()
      picked = JSON.parse(page.pick((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height))
      if (picked) { hit.hidden = false; hit.textContent = `${picked.kind}  ${picked.at.map((v) => v.toFixed(1)).join(', ')}` }
      else { hit.hidden = true }
      mark()
    }
    drag = null
  })
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y
    drag.x = e.clientX; drag.y = e.clientY
    if (drag.turn) { yaw -= dx * 0.005; pitch = Math.min(1.45, Math.max(0.12, pitch + dy * 0.005)) }
    else {
      const k = dist * 0.002
      at[0] -= Math.cos(yaw) * dx * k + Math.sin(yaw) * dy * k
      at[2] += Math.sin(yaw) * dx * k - Math.cos(yaw) * dy * k
    }
  })
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); dist = Math.min(4000, Math.max(8, dist * (e.deltaY > 0 ? 1.12 : 0.89))) }, { passive: false })
  addEventListener('keydown', (e) => {
    const step = dist * 0.08
    if (e.code === 'KeyW' || e.code === 'ArrowUp') { at[0] += Math.sin(yaw) * step; at[2] += Math.cos(yaw) * step }
    if (e.code === 'KeyS' || e.code === 'ArrowDown') { at[0] -= Math.sin(yaw) * step; at[2] -= Math.cos(yaw) * step }
    if (e.code === 'KeyA' || e.code === 'ArrowLeft') { at[0] -= Math.cos(yaw) * step; at[2] += Math.sin(yaw) * step }
    if (e.code === 'KeyD' || e.code === 'ArrowRight') { at[0] += Math.cos(yaw) * step; at[2] -= Math.sin(yaw) * step }
    if (e.code === 'KeyR') at[1] += step
    if (e.code === 'KeyF') at[1] -= step
  })

  let last = performance.now(), began = false
  const tick = (now: number) => {
    const [w, h] = dots()
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; page.resize(w, h, devicePixelRatio) }
    serve()
    pose()
    const dt = Math.min(0.05, (now - last) / 1000); last = now
    try {
      if (page.frame(dt) && !began) {
        began = true
        const s = JSON.parse(page.state()) as { at: number[] }
        at[0] = s.at[0]; at[2] = -s.at[1]; at[1] = (page.height(at[0], at[2]) || 0) + 2
        say('')
      } else if (!began) say(`Loading ${map} ...`)
    } catch (e) { say(e instanceof Error ? e.message : String(e)); return }
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}
main().catch((e) => say(e instanceof Error ? e.message : String(e)))
