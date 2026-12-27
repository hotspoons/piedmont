// Lamplighters: five sparks are loose in the town, each somewhere a different way of getting about is
// good for, and it is getting dark.
//
// Everything here is the public API (docs/guide/programs.md), and nothing names a place: the roads, the
// roofs and the rough ground are found by rule, so it plays on whatever map it is opened on. The deal
// is a seed's, and the finish screen says which. Copy it and change the numbers.
import { defineGame, type GameApi } from '@apex/program'
import type { Place, PlaceKind } from '@apex/places'

/** seconds of daylight to begin with, and what a lamp gives back */
const DAYLIGHT = 420
const LAMP_LIGHT = 40
/** minutes before sunset that it starts: all of them have gone when the light has */
const DUSK = 100
/** knock-outs that end it, and what one costs */
const FALLS = 3
const FALL_COST = 20

type SparkId = 'runner' | 'percher' | 'drifter' | 'shy' | 'held'
interface Spark { id: SparkId; title: string; hint: string; x: number; y: number; z: number; lit: boolean }

/** one for each lamp, in the order they are lit */
const LESSONS = [
  { id: 'wings', name: 'Wings', does: 'call', cost: 25, cool: 3, colour: '#ffe07a', note: 'fly while your breath lasts' },
  { id: 'gust', name: 'Gust' },
  { id: 'ward', name: 'Ward' },
  { id: 'nova', name: 'Nova' },
] as const

/** what each way of getting about is called when it is paid for */
const WAY: Record<string, string> = { drive: 'by car', walk: 'on foot', 'walk-third': 'on foot', bird: 'as a hawk', winged: 'on wings', deer: 'as a stag', atv: 'by ATV', horse: 'on horseback' }

export default defineGame({
  title: 'Lamplighters',
  about: 'Five sparks are loose in the town and it is getting dark. Ride, fly, run and fight to bring them home.',
  anywhere: true,
  setup(api: GameApi) {
    const { places, pickups, magic, npcs, modes } = api
    api.ui.mode('game')
    api.time(`sunset-${DUSK}m`)

    /* ---- the start: on the pavement, whatever the player was in before ---------------------------- */

    const start = places.find('roadside', { max: 250, urban: true }) ?? places.find('roadside') ?? { ...(api.player() ?? { x: 0, y: 0 }), kind: 'open', z: 0, yaw_deg: 0, name: '' } as Place
    modes.set('walk-third', start)
    if (modes.current() !== 'walk-third') api.transport('walk-third')
    // what they ride is what they find: G gets in and out, and Tab does nothing
    modes.offer(['walk-third', 'walk', 'drive', 'motorcycle', 'atv', 'bicycle', 'horse', 'helicopter', 'ornithopter', 'plane', 'deer', 'winged'])
    modes.keys(false)

    /** a vehicle where there is room for it, so far from a place */
    const leave = (id: 'motorcycle' | 'drive' | 'atv' | 'horse' | 'helicopter' | 'ornithopter' | 'bicycle', near: { x: number; y: number }, min: number, max: number, kind: PlaceKind = 'open') => {
      const flies = id === 'helicopter' || id === 'ornithopter'
      const at = places.find(kind, { near, min, max, clear: parked, apart: flies ? 14 : 6, room: flies ? 9 : 4 })
      if (!at) return
      parked.push(at)
      modes.place(id, at)
    }
    const parked: { x: number; y: number }[] = [start]
    leave('motorcycle', start, 5, 22, 'roadside')
    leave('horse', start, 8, 45)
    leave('helicopter', start, 18, 90)
    leave('drive', start, 8, 45, 'roadside')

    /* ---- the five ----------------------------------------------------------------------------------- */

    const all: Spark[] = []
    const add = (id: SparkId, title: string, hint: string, at: Place | null) => { if (at) all.push({ id, title, hint, x: at.x, y: at.y, z: at.z, lit: false }) }
    const far = { near: start, min: 130, max: 380, apart: 110 }
    const clear = () => [...all]
    // a map with only one flat roof has it at the other end of town: too far to be worth it
    const reach = (p: Place | null) => (p && Math.hypot(p.x - start.x, p.y - start.y) < 450 ? p : null)

    let lane = places.find('road', { ...far, long: 500 })
    add('runner', 'The runner', 'It is off down the road at thirty. Take something with an engine, and stay on it: it tires.', lane)

    const roof = reach(places.find('roof', { ...far, up: 6, clear: clear() }))
    const perch = roof ?? places.find('air', { ...far, up: 24, clear: clear() })
    add('percher', 'The percher', roof ? 'It is up on a roof. Fly there, or get above it.' : 'It is over the treetops. Something that hovers would do.', perch)

    const high = places.find('air', { ...far, up: 85, clear: clear() })
    add('drifter', 'The drifter', 'It is going round in circles, high up. You want wings, or a rotor.', high)

    let shy = places.find('rough', { ...far, clear: clear() }) ?? places.find('open', { ...far, clear: clear() })
    add('shy', 'The shy one', 'It bolts when you come near and it does not keep to roads. Be a stag, or ride one down.', shy)

    const camp = places.find('open', { ...far, min: 90, clear: clear() })
    add('held', 'The one they hold', 'The Hush have it. On foot: talk to them with your fists.', camp)

    for (const s of all) {
      pickups.add({
        id: s.id, gives: 'token', name: s.title, x: s.x, y: s.y, z: s.id === 'percher' || s.id === 'drifter' ? s.z : null, beam: true,
        reach: s.id === 'drifter' ? 11 : s.id === 'runner' ? 3.2 : s.id === 'percher' ? (roof ? 4 : 7) : 1.8, afoot: s.id === 'held',
      })
    }
    // something near each that would do, for whoever comes without
    for (const s of all) {
      if (s.id === 'runner') leave('drive', s, 0, 60, 'roadside')
      else if (s.id === 'percher') leave('ornithopter', s, 15, 80)
      else if (s.id === 'drifter') leave('helicopter', s, 0, 90)
      else if (s.id === 'shy') leave('atv', s, 35, 100)
    }
    for (const p of places.several('open', 4, { near: start, min: 40, max: 330, apart: 90 })) pickups.add({ gives: 'breath', x: p.x, y: p.y, again: 35 })
    for (const p of places.several('roadside', 4, { near: start, min: 40, max: 330, apart: 90 })) pickups.add({ gives: 'health', x: p.x, y: p.y, again: 45 })

    /* ---- magic: one that hurts, one that is a shape -------------------------------------------------- */

    magic.teach('spark')
    magic.teach({ id: 'stag', name: 'Stag', does: 'call', cost: 20, cool: 3, colour: '#e8b27a', note: 'four legs while your breath lasts' })
    /** the shape they are in, and what they were on before is where they left it */
    let shape: 'deer' | 'winged' | null = null
    const backToSelf = () => { shape = null; modes.set('walk-third') }
    magic.on('cast', (e) => {
      if (e.id !== 'player' || (e.what !== 'stag' && e.what !== 'wings')) return
      const to = e.what === 'stag' ? 'deer' : 'winged'
      if (shape === to) { if (nearGround()) backToSelf(); return }
      // out of what they are riding first, so that it is still there afterwards
      if (!shape && modes.current() !== 'walk-third' && modes.current() !== 'walk' && !modes.exit()) { api.say('Get down first', 'warn'); return }
      if (modes.set(to)) shape = to
    })
    modes.on('enter', () => { shape = null })
    const nearGround = () => { const p = api.player(); return !p || p.z - (api.ground(p.x, p.y) ?? p.z) < 2.5 }

    /* ---- people ------------------------------------------------------------------------------------- */

    const at = (x: number, y: number, metres: number, deg: number) => ({ x: x + Math.cos((deg * Math.PI) / 180) * metres, y: y + Math.sin((deg * Math.PI) / 180) * metres })
    const hush = { team: 'hush', look: { top: '#6b7078', legs: '#3a3e45' }, sight: 45 } as const
    npcs.add({
      ...at(start.x, start.y, 3, start.yaw_deg), id: 'wick', name: 'Wick', team: 'player', does: 'talk', radius: 5, look: { top: '#d99a2b', hair: '#77736d' },
      says: ['Five sparks loose, and the sun going. Bring them home.', 'Each wants catching its own way. Try a new one each time and I will make it worth your while.', 'Low on breath? Stand still a moment.'],
    })
    for (let i = 0; i < 8; i++) { const p = places.find('roadside', { near: start, min: 10, max: 120, clear: parked, apart: 5 }); if (p) npcs.add({ x: p.x, y: p.y, does: 'wander', radius: 25 }) }
    if (camp) {
      ;[{ kind: 'thug' }, { kind: 'thug' }, { kind: 'sprinter' }, { kind: 'thug', spells: ['spark'], look: { top: '#4b3f63', legs: '#2b2833' } }].forEach((who, i) =>
        npcs.add({ ...hush, ...who, ...at(camp.x, camp.y, 3.5, i * 90), does: 'guard', radius: 22, skill: 0.35 } as Parameters<typeof npcs.add>[0]))
    }
    // two in the way at once, so that the first fight is in the first minute
    for (const deg of [-14, 14]) npcs.add({ ...hush, ...at(start.x, start.y, 24, start.yaw_deg + 90 + deg), kind: 'thug', does: 'fight', skill: 0.2, health: 55 })

    /** some more of them, near the player and not on top of them */
    const trouble = (n: number) => {
      const p = api.player()
      if (!p || npcs.list({ team: 'hush', standing: true, within: 160 }).length >= 7) return
      for (let i = 0; i < n; i++) {
        const q = places.find('open', { near: p, min: 28, max: 65, clear: [], apart: 0 })
        if (q) npcs.add({ ...hush, x: q.x, y: q.y, does: 'fight', sight: 120, skill: 0.3, ...(i % 2 ? { kind: 'thug' as const } : { kind: 'guard' as const, health: 70, spells: ['spark'], look: { top: '#4b3f63', legs: '#2b2833' } }) })
      }
    }

    /* ---- the light, the lamps, the end ----------------------------------------------------------------- */

    let light = DAYLIGHT
    let falls = 0
    let lit = 0
    let captain: number | null = null
    let over = false
    const ways = new Set<string>()
    const way = () => WAY[modes.current() ?? ''] ?? `by ${modes.current() ?? 'luck'}`
    const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

    const show = () => {
      api.goal(captain ? `Daylight ${clock(light)}. Put the Warden down.` : `Daylight ${clock(light)}. Sparks ${lit} of ${all.length}.`)
      const id = api.objectives.selected()?.id, s = all.find((x) => x.id === id && !x.lit)
      if (captain) { const w = npcs.get(captain); if (w) api.waypoint(w, 'The Warden'); return }
      if (!s) { api.waypoint(null); return }
      const up = s.z - (api.ground(s.x, s.y) ?? s.z)
      api.waypoint(s, up > 5 ? `${s.title}, ${Math.round(up)} m up` : s.title)
    }
    api.objectives.set(all.map((s) => ({ id: s.id, title: s.title, detail: s.hint })))
    api.objectives.select(all[0]?.id ?? null)

    const end = (won: boolean, text: string) => {
      if (over) return
      over = true
      if (won) api.score.add(Math.round(light) * 2, 'Daylight left')
      api.finish({
        outcome: won ? 'win' : 'lose', title: won ? 'The lamps are lit' : 'Lights out', text, show: 'character',
        stats: [{ label: 'Sparks', value: `${lit} of ${all.length}` }, { label: 'Ways', value: [...ways].join(', ') || 'none' }, { label: 'Falls', value: falls }, { label: 'Deal', value: places.seed() }],
      })
    }

    pickups.on('taken', (e) => {
      const s = all.find((x) => x.id === e.id)
      if (!s || s.lit || over) return
      s.lit = true
      lit++
      light += LAMP_LIGHT
      api.score.add(500, 'Sparks')
      const how = way()
      if (ways.has(how)) api.say(`${s.title}, ${how} again`, 'ok')
      else { ways.add(how); api.score.add(300, 'A new way each time'); api.say(`${s.title}, ${how}. +300`, 'ok') }
      const lesson = LESSONS[lit - 1]
      if (lesson && lit < all.length) { magic.teach('does' in lesson ? { ...lesson } : lesson.id); api.after(1.5, () => api.say(`You have learnt ${lesson.name}`, 'info')) }
      magic.tune({ now: 100 })
      api.objectives.complete(s.id)
      if (lit === all.length) api.after(3, warden)
      else if (lit > 1) api.after(6, () => trouble(2))
      show()
    })

    const warden = () => {
      if (over) return
      const p = api.player() ?? start, q = places.find('open', { near: p, min: 22, max: 60 }) ?? places.find('roadside', { near: p, min: 15, max: 90 }) ?? start
      captain = npcs.add({ ...hush, x: q.x, y: q.y, id: 'warden', name: 'The Warden', kind: 'brute', does: 'fight', sight: 400, skill: 0.6, health: 300, bar: 'always', spells: ['flare', 'gust'], look: { top: '#2a2436', legs: '#17151d', hair: '#d8d8e0' } })
      npcs.say('warden', 'Put those out. Every one.', 5)
      for (const deg of [0, 180]) npcs.add({ ...hush, ...at(q.x, q.y, 5, deg), kind: 'thug', does: 'fight', sight: 200 })
      api.objectives.set([{ id: 'warden', title: 'The Warden', detail: 'Stay moving when the hands glow.' }])
      api.objectives.select('warden')
      show()
    }

    api.fight.rise(null)
    npcs.on('out', (e) => {
      if (over) return
      if (e.id === 'player') {
        falls++
        light = Math.max(1, light - FALL_COST)
        if (falls >= FALLS) { end(false, 'The Hush put you down three times.'); return }
        api.say(falls === FALLS - 1 ? 'Down again. Once more and it is over.' : 'Down, but not out', 'warn')
        api.after(2.5, () => {
          if (over) return
          // they have made their point: whoever stood over them has gone, all but the Warden
          for (const n of npcs.list({ team: 'hush', within: 30 })) if (n.entity !== captain) npcs.remove(n.entity)
          api.health.revive('player', 90)
        })
        return
      }
      if (e.who === captain) { api.score.add(800, 'The Warden'); end(true, 'Five lamps, and nobody left to put them out.'); return }
      if (npcs.get(e.who)?.team !== 'hush') return
      if (e.by === api.me) api.score.add(50, 'Knock-outs')
      api.after(8, () => npcs.remove(e.who))
    })

    api.every(45, () => { if (!over && lit > 0) trouble(captain ? 1 : 2) })
    // the sun goes with the light, in steps nobody sees
    api.every(30, () => { if (!over) api.time(`sunset-${Math.round(DUSK * Math.min(1, light / (DAYLIGHT + LAMP_LIGHT * lit)))}m`) })
    api.every(0.25, () => { if (!over) show() })
    api.every(5, () => { for (const n of npcs.list({ team: 'hush' })) if (n.distance > 260 && n.does === 'fight' && n.entity !== captain) npcs.remove(n.entity) })

    /* ---- the ones that move ------------------------------------------------------------------------------ */

    const live = (id: SparkId) => all.find((s) => s.id === id && !s.lit)
    let turn = 0
    let outBefore = 0
    let wind = 1
    /** how much the runner has left: it tires with somebody on its heels */
    let legs = 1
    let bolt = { dx: 0, dy: 0, until: 0 }
    let t = 0
    api.each((dt) => {
      if (over) return
      t += dt
      light -= dt
      if (light <= 0) { light = 0; show(); end(false, 'The sun went down on it.'); return }

      const p = api.player()
      if (shape) {
        magic.spend(Math.min(magic.breath().now, (shape === 'winged' ? 4 : 3) * dt))
        if (magic.breath().now < 1 && nearGround()) { backToSelf(); api.say('Out of breath', 'warn') }
      }

      const r = live('runner')
      if (r && lane) {
        const chased = !!p && Math.hypot(lane.x - p.x, lane.y - p.y) < 70
        legs = Math.min(1, Math.max(0, legs + (chased ? -dt / 14 : dt / 30)))
        lane = places.along(lane, (5 + 8 * legs) * dt) ?? lane
        // it does not leave town: too far out and going further, it turns round
        const out = Math.hypot(lane.x - start.x, lane.y - start.y)
        if (out > 340 && out > outBefore) lane = { ...lane, yaw_deg: lane.yaw_deg + 180 }
        outBefore = out
        Object.assign(r, { x: lane.x, y: lane.y, z: lane.z })
        pickups.move('runner', lane)
      }
      const d = live('drifter')
      if (d && high) {
        turn += dt * 0.22
        Object.assign(d, { x: high.x + Math.cos(turn) * 28, y: high.y + Math.sin(turn) * 28, z: high.z + Math.sin(turn * 2.3) * 6 })
        pickups.move('drifter', d)
      }
      const s = live('shy')
      if (s && shy && p) {
        // it runs for as long as it has wind, and then has to stand and get it back: patience catches it too
        const dx = s.x - p.x, dy = s.y - p.y, near = Math.hypot(dx, dy)
        if (near < 24 && wind > 0.35) bolt = { dx: dx / Math.max(1, near), dy: dy / Math.max(1, near), until: t + 0.5 }
        if (t < bolt.until && wind > 0) {
          wind -= dt / 7
          // away, and round whatever is in the way
          for (const off of [0, 35, -35, 80, -80, 130, -130]) {
            const a = Math.atan2(bolt.dy, bolt.dx) + (off * Math.PI) / 180, x = s.x + Math.cos(a) * 8.5 * dt, y = s.y + Math.sin(a) * 8.5 * dt, on = places.at(x + Math.cos(a) * 2, y + Math.sin(a) * 2)
            if (!on || on.shut) continue
            Object.assign(s, { x, y, z: on.z })
            pickups.move('shy', { x, y })
            break
          }
        } else wind = Math.min(1, wind + dt / 7)
      }
    })
    show()
  },
})
