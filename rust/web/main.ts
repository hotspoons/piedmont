// The page round the game: a canvas, the keys, a pad and `fetch`. The game and its renderer are one wasm (crates/web),
// and nothing of either is here. `#<map>` says which map; `?vehicle=`, `?at=<east>,<north>`, `?traffic=`, `?seed=`,
// `?handling=`, `?time=` (an hour by the sun, or 2026-10-15T14:00Z) `?season=` and `?weather=` (clear, rain, sleet, snow, ice, cloudy, overcast, storm, simulated) say how to begin, `?data=` where the maps are, `?scale=` how many dots the picture has for
// one of the page's, `?mute` is without sound, `?program=<name>` which TypeScript game of games/ is played, and `?memory=` and `?card=` how many MB the game may take of the computer's memory and of the card's.
import init, { ask, num as number, Page, prepare } from './piedmont_web.js'
import { sound } from './sound.js'
import { Pads } from './pads'
import ours from '../tools/maps.json'

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const canvas = el<HTMLCanvasElement>('view'), words = el('say'), cost = el('cost')
const say = (s: string) => { words.textContent = s; words.hidden = !s }
const asked = new URLSearchParams(location.search)
/** a map's folder as the menu writes it (view/src/menu.rs, words) */
const titled = (m: string) => { const w = m.split('-'); return w.map((p, i) => ((i === 0 && p === 'dc') || (i > 0 && i === w.length - 1 && p.length === 2) ? p.toUpperCase() : i === 0 ? p.charAt(0).toUpperCase() + p.slice(1) : p)).join(' ').replace(/ ([A-Z]{2})$/, ', $1') }
const num = (k: string) => { const v = asked.get(k); return v === null || v === '' || !Number.isFinite(+v) ? undefined : +v }
const map = /^[\w-]+$/.exec(location.hash.slice(1))?.[0] ?? ours[0][0]
const base = `${asked.get('data') ?? ''}/sites/${map}/web/`

/** the middle, the slow and the slowest of some milliseconds */
const spread = (v: number[]) => { const s = [...v].sort((a, b) => a - b), at = (p: number) => +(s[Math.round((s.length - 1) * p)] ?? 0).toFixed(3); return { n: s.length, mid: at(0.5), p95: at(0.95), p99: at(0.99), most: at(1) } }

/** a map whose files are named by what is in them has an index of them (tools/name-files.py): it is asked for afresh, and all else is kept for good */
let names: Record<string, string> = {}
const called = (name: string) => { const h = names[name]; return /^\w{9,}$/.test(h ?? '') ? `by/${h.slice(0, 2)}/${h}${name.slice(name.lastIndexOf('.'))}` : name }
async function get(name: string, how?: RequestInit) {
  const r = await fetch(base + called(name), how)
  if (!r.ok) throw new Error(`${name}: ${r.status}`)
  // a server that answers every address with its front page has no such file
  if (r.headers.get('content-type')?.startsWith('text/html')) throw new Error(`${name}: not there`)
  return r
}

/** what was chosen in the menu, as this browser keeps it */
const KEPT = 'piedmont.settings'
const kept = (() => { try { return JSON.parse(localStorage.getItem(KEPT) ?? 'null') as unknown } catch { return null } })()
/** another map is another page; what the menu has chosen since goes before what the address said at first */
const go = (to: string) => { const u = new URL(location.href); for (const k of ['at', 'vehicle', 'weather', 'time', 'season']) u.searchParams.delete(k); u.hash = to; history.replaceState(null, '', u); location.reload() }

/** The card was taken away (its driver was reset, or the browser's part that draws ended): the page opens again by itself, and the
 * player is where they were. This tab keeps where that is until then, and when it happened: a card that is reset over and over must
 * not open the page for ever. */
const AGAIN = 'piedmont.again', MOST = 3, WITHIN = 600_000
type Again = { when: number[]; map?: string; place?: unknown }
const before = ((): Again => { try { const v = JSON.parse(sessionStorage.getItem(AGAIN) ?? 'null') as Again | null; return { map: v?.map, place: v?.place, when: (Array.isArray(v?.when) ? v.when : []).filter((t) => Date.now() - t < WITHIN) } } catch { return { when: [] } } })()
const again = before.map === map ? before.place : undefined
const remember = (a: Again) => { try { sessionStorage.setItem(AGAIN, JSON.stringify(a)); return true } catch { return false } }
if (before.place) remember({ when: before.when })
/** true: this page is on its way out */
const reopen = (place: string | undefined) => {
  const often = before.when.length >= MOST
  // (a page that cannot keep the times does not open by itself: nothing would end it)
  const can = remember({ when: often ? [] : [...before.when, Date.now()], map, place: place ? JSON.parse(place) : undefined })
  if (often || !can) return false
  say('The graphics card was reset. Opening the game again ...')
  setTimeout(() => location.reload(), 1000)
  return true
}
/** a card that was reset a moment ago is not to be had at once */
const adapter = async () => { for (let i = 0; ; i++) { const a = await navigator.gpu?.requestAdapter(); if (a || !navigator.gpu || !again || i >= 10) return a; await new Promise((r) => setTimeout(r, 1000)) } }

async function main() {
  if (!(await adapter())) return say(navigator.gpu ? 'This game needs WebGPU. Your browser supports it but found no graphics card it can use.' : 'This game needs WebGPU, which this browser does not offer here.\nUse a current Chrome, Edge or Safari over https.')
  say(`Loading ${titled(map)} ...`)
  /** ms since the page was opened: its first files were here, the engine stood, the first picture could be seen */
  const began: Record<string, number> = {}, note = (what: string) => { began[what] = Math.round(performance.now()) }
  // (a map may have no list of its bridges, and no ground round it)
  await get('index.json', { cache: 'no-cache' }).then((r) => r.json()).then((x: { format?: string; files?: Record<string, string> }) => { if (x.format === 'piedmont-files-1') names = x.files ?? {} }).catch(() => {})
  const text = (name: string) => get(name).then((r) => r.text()), maybe = (name: string) => text(name).catch(() => undefined)
  // what people have put beside the map (engine/src/papers.rs); most maps have nothing
  const beside = (f: string) => fetch(new URL(`../${f}`, new URL(base, location.href))).then((r) => (r.ok ? r.text() : '')).then((t): [string, string][] => (t.trimStart().startsWith('{') ? [[f, t]] : [])).catch(() => [])
  const [manifest, bridges, outer, wasm, ...papers] = await Promise.all([text('manifest.json'), maybe('bridges.json'), maybe('outer/index.json'), init().then((w) => { prepare(); return w }), ...['courses.json', 'stunts.json', 'points.json', 'zones.json'].map(beside)])
  note('files')
  const dots = () => {
    const by = num('scale') ?? devicePixelRatio
    return [Math.max(1, Math.round(canvas.clientWidth * by)), Math.max(1, Math.round(canvas.clientHeight * by))] as const
  }
  ;[canvas.width, canvas.height] = dots()
  const at = asked.get('at')?.split(',').map(Number)
  const page = await Page.open(canvas, manifest, bridges, outer, JSON.stringify({ kept, map, again, papers: Object.fromEntries(papers.flat()), vehicle: asked.get('vehicle'), handling: asked.get('handling'), at, traffic: num('traffic'), seed: num('seed'), season: asked.get('season'), weather: asked.get('weather'), making: num('making'), memory: num('memory'), card: num('card'), hour: num('time'), date: num('time') === undefined ? Date.parse(asked.get('time') ?? '') || undefined : undefined, day: Math.floor(Date.now() / 864e5) }))
  note('engine')
  // the maps there are, for the menu; without that list it has none to choose from
  void fetch(`${asked.get('data') ?? ''}/sites/index.json`).then((r) => (r.ok ? r.text() : '')).then((t) => { if (t.startsWith('{')) page.maps(t) }).catch(() => {})

  const heard = asked.get('mute') === null ? sound(page) : undefined

  /* ---- bytes ---- */
  let out = 0
  const queue: [number, string][] = []
  /** the files on their way: a place that was left need not come, and what has not come in a minute will not */
  const open = new Map<number, AbortController>()
  const bytes = async (name: string, signal: AbortSignal) => new Uint8Array(await (await get(name, { signal })).arrayBuffer())
  const next = () => {
    while (out < 12 && queue.length) {
      const [id, name] = queue.shift()!
      out++
      const stop = new AbortController(), late = setTimeout(() => stop.abort(new Error(`${name}: no answer`)), 60_000)
      open.set(id, stop)
      bytes(name, stop.signal).then((b) => page.arrived(id, b, ''), (e: Error) => page.arrived(id, undefined, e.message)).finally(() => { clearTimeout(late); open.delete(id); out--; next() })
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

  /* ---- a TypeScript game ---- */
  // What script/native.ts is given by any host (crates/script): numbers both sides write, a question and an ask. The
  // page's own engine runs the game, so nothing stops one that never returns but the browser.
  type Live = { begin(g: unknown): void; before(dt: number): void; frame(dt: number): void; state(): string; stop(): void; abi: number }
  const load = async (program: string) => {
    const now = new Float64Array(64), q = (n: number, a = NaN, b = NaN, c = NaN, d = NaN, e = NaN) => number(now, n, a, b, c, d, e)
    Object.assign(globalThis, { __now: now, __num: q, __ask: ask })
    const from = (f: string) => import(new URL(f, document.baseURI).href) as Promise<{ default: unknown }>
    const live = (await from('./lib/native.js')).default as Live, game = (await from(`./games/${program}.js`)).default
    const begin = () => {
      let s = q(10) >>> 0
      Math.random = () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), s | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
      live.begin(game)
    }
    return () => { page.play((what: number, dt: number) => (what === 0 ? live.before(dt) : what === 1 ? live.frame(dt) : what === 2 ? live.state() : what === 3 ? live.stop() : what === 5 ? begin() : live.abi), now); page.playing(program) }
  }
  const first = /^[\w-]+$/.exec(asked.get('program') ?? '')?.[0], play = !first ? undefined : page.has_level(first) ? () => page.level(first) : await load(first)
  /** what the menu chose: the address has it too, so that another map or a reload goes on with it */
  let turn = 0
  const change = async (id: string) => {
    const mine = ++turn, u = new URL(location.href)
    if (id) u.searchParams.set('program', id); else u.searchParams.delete('program')
    history.replaceState(null, '', u)
    if (!id || page.level(id)) return
    try { const begin = await load(id); if (mine === turn && !stopped) begin() } catch (e) { console.error(e); if (mine === turn) page.tell(`${id} could not be started: ${e instanceof Error ? e.message : e}`) }
  }

  /* ---- hands ---- */
  const held = () => document.pointerLockElement === canvas
  let dragging = false
  addEventListener('keydown', (e) => { if (!/^(Control|Alt)/.test(e.code) && (e.metaKey || e.ctrlKey || e.altKey)) return; if (e.code !== 'F5' && e.code !== 'F11' && e.code !== 'F12') e.preventDefault(); page.key(e.code, true, e.repeat) })
  addEventListener('keyup', (e) => page.key(e.code, false, false))
  addEventListener('blur', () => { page.let_go(); dragging = false })
  canvas.addEventListener('contextmenu', (e) => e.preventDefault())
  /** the menu has the mouse while it is open */
  const over = (e: PointerEvent, pressed: boolean) => page.point(e.offsetX / canvas.clientWidth, e.offsetY / canvas.clientHeight, pressed)
  /** and so does the map: the small one under it, or the whole one */
  const onMap = (e: MouseEvent, what: number, n = e.button) => { const r = canvas.getBoundingClientRect(); return !held() && page.map_mouse((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, what, n, e.shiftKey) }
  // on foot the first click takes the mouse; in everything else it looks about while it is dragged
  canvas.addEventListener('pointerdown', (e) => {
    canvas.focus()
    if (over(e, e.button === 0)) return
    if (onMap(e, 1)) { canvas.setPointerCapture(e.pointerId); return }
    if (held()) page.key(`Mouse${e.button}`, true, false)
    else if (e.button === 0) { dragging = true; canvas.setPointerCapture(e.pointerId); if (page.afoot()) void Promise.resolve(canvas.requestPointerLock()).catch(() => {}) }
  })
  addEventListener('pointerup', (e) => { dragging = false; if (onMap(e, 2)) return; page.key(`Mouse${e.button}`, false, false) })
  canvas.addEventListener('pointermove', (e) => { if (!over(e, false) && !onMap(e, 0) && (dragging || held())) page.look(e.movementX, e.movementY) })
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); onMap(e, 3, e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY) }, { passive: false })
  const pads = new Pads()
  const pad = () => page.pad(pads.read([...(navigator.getGamepads?.() ?? [])]))

  /* ---- pictures ---- */
  // `apart`: ms from one picture to the next; `here`: ms this page's thread worked on one; `card`: ms the card did, if it says;
  // `made`: ms for each piece of ground or scenery, which are part of `here`
  const all = { apart: [] as number[], here: [] as number[], card: [] as number[], made: [] as number[] }
  /** MB: what this page's script holds (Chrome alone says), and the game's own memory as it stands, used or not */
  const memory = () => ({ script: Math.round(((performance as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? NaN) / 1048576), wasm: Math.round(wasm.memory.buffer.byteLength / 1048576) })
  let last = performance.now(), told = 0, on = false, tells = true, stopped = false
  const sizes = new ResizeObserver(() => { const [w, h] = dots(); if (w !== canvas.width || h !== canvas.height) { canvas.width = w; canvas.height = h; page.resize(w, h) } })
  sizes.observe(canvas)
  const picture = () => {
    if (stopped) return
    const from = performance.now(), dt = from - last
    last = from
    try {
      pad()
      const was = on
      on = page.frame(dt / 1000)
      serve()
      heard?.tick()
      const shake = page.shake()
      if (shake) pads.shake(navigator.getGamepads?.() ?? [], shake)
      const chosen = page.chosen(), to = page.goes()
      const plays = page.plays()
      if (plays !== undefined) void change(plays)
      if (chosen) try { localStorage.setItem(KEPT, chosen) } catch { /* then it is not kept */ }
      if (to) { stopped = true; say(`Loading ${titled(to)} ...`); go(to); return }
      if (on && !was) { note('seen'); say(''); play?.() }
      if (on && was) {
        all.apart.push(dt); all.here.push(performance.now() - from)
        all.made.push(...page.made())
        const card = page.took()
        if (card) all.card.push(...card); else tells = false
        for (const v of Object.values(all)) if (v.length > 7200) v.splice(0, v.length - 7200)
      }
    } catch (e) {
      stopped = true
      const why = `Reload the page to continue.\n${e instanceof Error ? e.message : e}`
      // (what goes wrong because the card is gone can be told before that itself is)
      setTimeout(() => {
        try { if (page.gone()) { if (!reopen(page.place())) say(`The graphics card was reset several times. ${why}`); return } } catch { /* the game itself is broken */ }
        say(`The game stopped working. ${why}`)
      }, 500)
      throw e
    }
    if (on && from - told > 500) {
      told = from
      const s = JSON.parse(page.state()), m = memory(), a = spread(all.apart.slice(-120)), h = spread(all.here.slice(-120)), c = spread(all.card.slice(-120))
      cost.hidden = false
      cost.textContent = `${(1000 / Math.max(a.mid, 0.001)).toFixed(0)} frames per second at ${s.size.join(' x ')}\npage ${h.mid.toFixed(1)} ms, at most ${h.most.toFixed(1)}\n${tells ? `GPU ${c.mid.toFixed(2)} ms, at most ${c.most.toFixed(2)}` : 'GPU: not reported by this browser'}\nmemory ${s.mb.held.toFixed(0)} of ${s.mb.most[0]} MB (${m.wasm} taken), script ${m.script || '?'} MB\nGPU memory ${s.mb.card.toFixed(0)} of ${s.mb.most[1]} MB, ground to ${(s.reach / 1000).toFixed(1)} km\n${s.triangles} triangles, ${s.draws} draws${s.waiting ? `\n${s.waiting} pieces loading` : ''}`
    }
    requestAnimationFrame(picture)
  }
  const clear = () => { for (const v of Object.values(all)) v.length = 0 }
  const state = () => ({ ...JSON.parse(page.state()), memory: memory(), program: JSON.parse(page.program()), tells, began, sound: heard?.state() })
  /** for whoever measures: `await piedmont.measure(10)` watches the next ten seconds; `measure(60, 22)` has the car keep to its lane meanwhile, at 22 m/s. `slow`: the longest pictures, and when they were */
  const measure = async (seconds = 10, drive?: number) => {
    const from = state()
    clear()
    page.drive(drive)
    await new Promise((r) => setTimeout(r, seconds * 1000))
    page.drive(undefined)
    let t = 0
    const slow = all.apart.map((ms, i) => ({ ms: +ms.toFixed(1), here: +(all.here[i] ?? 0).toFixed(1), at: +((t += ms) / 1000).toFixed(1) })).sort((a, b) => b.ms - a.ms).slice(0, 8)
    const { card: name, ...now } = state()
    return { apart: spread(all.apart), here: spread(all.here), made: spread(all.made), card: tells ? spread(all.card) : null, slow, came: now.came - from.came, driven: +(now.driven - from.driven).toFixed(0), name, ...now }
  }
  Object.assign(window, { piedmont: { page, state, measure } })
  requestAnimationFrame(picture)
}
main().catch((e) => { say(`The game could not start.\n${e instanceof Error ? e.message : e}`); throw e })
