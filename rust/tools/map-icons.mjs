// node rust/tools/map-icons.mjs : the icons of the web game's map, of its ways to get about, its spells and its weapons (apps/game/src/ui/gameicons.ts; game-icons.net, CC BY 3.0)
// and of the menu (menu-icons.json: SVG paths in a box of 256; Phosphor, MIT) as
// outlines without curves, for crates/view/src/map/icons.txt and crates/view/src/style/icons.txt: a name, and then its rings, "x,y x,y;x,y ...", in a box of 512.
import { readFileSync, writeFileSync } from 'node:fs'

const at = (p) => new URL(p, import.meta.url), text = readFileSync(at('../../apps/game/src/ui/gameicons.ts'), 'utf8')
const icons = (kind) => [...text.matchAll(/^ {2}'([pgmsw]-[a-z]+)': '([^']+)'/gm)].map((m) => [m[1], m[2]]).filter((i) => i[0].startsWith(kind))
/** how far a chord may be from its curve, of 512 */
let FINE = 1.2

/** the rings of an SVG path */
function rings(d) {
  const out = [], n = [...d.matchAll(/([MmLlHhVvCcSsQqTtAaZz])|([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)/g)].map((m) => m[1] ?? m[2])
  let i = 0, x = 0, y = 0, sx = 0, sy = 0, cmd = '', cx = 0, cy = 0, was = '', ring = []
  // an arc's two flags may be written with no space: "0 01.5" is 0, 0, 1 and 0.5
  const num = () => +n[i++], flag = () => { const t = n[i]; if (t.length > 1) { n[i] = t.slice(1) } else i++; return +t[0] }
  const line = (a, b) => { ring.push([a, b]); x = a; y = b }
  const curve = (f, size) => { const k = Math.max(2, Math.ceil(Math.sqrt(size / FINE))); for (let j = 1; j <= k; j++) ring.push(f(j / k)) }
  const cubic = (a, b, c, e, g, h) => { const X = x, Y = y; curve((t) => { const u = 1 - t; return [u * u * u * X + 3 * u * u * t * a + 3 * u * t * t * c + t * t * t * g, u * u * u * Y + 3 * u * u * t * b + 3 * u * t * t * e + t * t * t * h] }, (Math.hypot(a - X, b - Y) + Math.hypot(c - a, e - b) + Math.hypot(g - c, h - e)) / 6); cx = c; cy = e; x = g; y = h }
  const arc = (rx, ry, turn, large, sweep, X, Y) => {
    if (!rx || !ry || (X === x && Y === y)) return line(X, Y)
    const f = (turn * Math.PI) / 180, c = Math.cos(f), s = Math.sin(f), dx = (x - X) / 2, dy = (y - Y) / 2, a = c * dx + s * dy, b = -s * dx + c * dy
    const big = Math.max(1, Math.sqrt((a / rx) ** 2 + (b / ry) ** 2)), p = rx * big, q = ry * big
    const k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (p * p * q * q - p * p * b * b - q * q * a * a) / (p * p * b * b + q * q * a * a))), u = (k * p * b) / q, v = (-k * q * a) / p
    const mx = c * u - s * v + (x + X) / 2, my = s * u + c * v + (y + Y) / 2, from = Math.atan2((b - v) / q, (a - u) / p)
    let by = Math.atan2((-b - v) / q, (-a - u) / p) - from
    if (sweep && by < 0) by += 2 * Math.PI
    if (!sweep && by > 0) by -= 2 * Math.PI
    curve((t) => { const w = from + by * t; return [c * p * Math.cos(w) - s * q * Math.sin(w) + mx, s * p * Math.cos(w) + c * q * Math.sin(w) + my] }, (Math.max(p, q) * by * by) / 8)
    x = X; y = Y
  }
  while (i < n.length) {
    if (/[a-z]/i.test(n[i])) cmd = n[i++]
    const r = cmd === cmd.toLowerCase(), C = cmd.toUpperCase(), X = r ? x : 0, Y = r ? y : 0
    if (C === 'Z') { if (ring.length > 2) out.push(ring); ring = []; x = sx; y = sy }
    else if (C === 'M') { if (ring.length > 2) out.push(ring); ring = []; line(X + num(), Y + num()); sx = x; sy = y; cmd = r ? 'l' : 'L' }
    else {
      if (!ring.length) ring.push([x, y])
      if (C === 'L') line(X + num(), Y + num())
      else if (C === 'H') line(X + num(), y)
      else if (C === 'V') line(x, Y + num())
      else if (C === 'C') cubic(X + num(), Y + num(), X + num(), Y + num(), X + num(), Y + num())
      else if (C === 'S') { const [a, b] = 'CS'.includes(was) ? [2 * x - cx, 2 * y - cy] : [x, y]; cubic(a, b, X + num(), Y + num(), X + num(), Y + num()) }
      else if (C === 'Q' || C === 'T') {
        const [a, b] = C === 'Q' ? [X + num(), Y + num()] : 'QT'.includes(was) ? [2 * x - cx, 2 * y - cy] : [x, y], g = X + num(), h = Y + num(), fx = x, fy = y
        cubic(fx + (2 * (a - fx)) / 3, fy + (2 * (b - fy)) / 3, g + (2 * (a - g)) / 3, h + (2 * (b - h)) / 3, g, h)
        cx = a; cy = b
      } else if (C === 'A') { const rx = num(), ry = num(), t = num(), l = flag(), s = flag(); arc(rx, ry, t, l, s, X + num(), Y + num()) }
      else throw new Error(`no such command: ${cmd}`)
    }
    was = C
  }
  if (ring.length > 2) out.push(ring)
  return out
}
const menu = Object.entries(JSON.parse(readFileSync(at('menu-icons.json'), 'utf8')))
// (the menu's are drawn large on a dense screen: finer, and of a box half as large)

// The stunts on the map are drawn here, one for each kind. A stroke is made to an outline, and no two of a picture touch: where one goes under another there is a gap.
const dots = (n, f) => Array.from({ length: n + 1 }, (_, i) => f(i / n))
/** a line so wide, with a head at its end if it is an arrow */
function stroke(p, wide, head = 0) {
  const way = (i) => { const [a, b] = [p[Math.max(0, i - 1)], p[Math.min(p.length - 1, i + 1)]], l = Math.hypot(b[0] - a[0], b[1] - a[1]); return [(b[0] - a[0]) / l, (b[1] - a[1]) / l] }
  const side = (s) => p.map(([x, y], i) => { const [u, v] = way(i); return [x - (v * wide * s) / 2, y + (u * wide * s) / 2] })
  const [x, y] = p[p.length - 1], [u, v] = way(p.length - 1)
  return [...side(1), ...(head ? [[x - v * head, y + u * head], [x + u * head * 1.3, y + v * head * 1.3], [x + v * head, y - u * head]] : []), ...side(-1).reverse()]
}
const round = (x, y, r, from, to) => dots(40, (t) => { const a = ((from + (to - from) * t) * Math.PI) / 180; return [x + r * Math.sin(a), y + r * Math.cos(a)] })
const STUNTS = {
  // round once, over the way out
  loop: [stroke([[20, 420], [140, 420], ...round(256, 245, 175, 0, 296)], 62), [[432, 389], [492, 389], [492, 451], [330, 451], [392, 425]]],
  // round twice on the way, each time over the way in
  corkscrew: (() => {
    const at = (t) => [90 + 26.4 * t + 95 * Math.sin(t), 256 + 165 * Math.cos(t)], piece = (a, b) => dots(40, (k) => at(a + (b - a) * k)), over = 5.56, gap = 0.29
    return [[[20, 421], ...piece(0, over - gap)], piece(over + gap, over + 2 * Math.PI - gap), [...piece(over + 2 * Math.PI + gap, 4 * Math.PI), [492, 421]]].map((p) => stroke(p, 48))
  })(),
  jump: [[[20, 440], [20, 424], [110, 396], [196, 316], [196, 440]], [[316, 440], [316, 316], [402, 396], [492, 424], [492, 440]], stroke(dots(24, (t) => [150 + 190 * t, 236 - 130 * Math.sin(Math.PI * (0.12 + t * 0.7))]), 44, 56)],
  ramp: [[[20, 440], [492, 236], [492, 440]], stroke([[84, 320], [330, 214]], 48, 62)],
  hump: [[[20, 440], ...dots(40, (t) => [40 + 432 * t, 432 - 150 * Math.sin(Math.PI * t) ** 2]), [492, 440]], stroke(dots(40, (t) => [70 + 330 * t, 330 - 150 * Math.sin(Math.PI * (0.06 + t * 0.78)) ** 2]), 44, 54)],
  // (a bank is a house with money in it)
  banked: [stroke([...round(452, 452, 270, 270, 180), [478, 182]].map(([x, y]) => [x, y]), 130), stroke(round(452, 452, 385, 270, 180), 44)],
  drawbridge: [stroke([[60, 372], [214, 176]], 60), stroke([[452, 372], [298, 176]], 60), stroke(dots(40, (t) => [24 + 464 * t, 446 + 16 * Math.sin(t * Math.PI * 6)]), 34)],
  tunnel: [stroke([[78, 452], [78, 256], ...round(256, 256, 178, 270, 90), [434, 452]], 72), [[176, 452], [240, 270], [272, 270], [336, 452]]],
}
const game = (kind, cut) => icons(kind).map(([name, d]) => [name.slice(cut), rings(d)])
// (a way to get about, a spell and a weapon keep their whole names; the menu's own are drawn large on a dense screen: finer, and of a box half as large)
const made = { map: () => [...game('p-', 2), ...Object.entries(STUNTS)], style: () => [/* the wrench is the map's too */ ...game('p-repair', 2), ...['m-', 's-', 'w-'].flatMap((k) => game(k, 0)), ...menu.map(([name, d]) => { FINE = 0.06; return [name, rings(d).map((r) => r.map(([x, y]) => [x * 2, y * 2])), 10] })] }
for (const [to, all] of Object.entries(made)) {
  const lines = all().map(([name, all, grid = 2]) => `${name} ${all.map((r) => r.map((p) => p.map((v) => Math.round(v * grid) / grid).join(',')).filter((p, i, a) => p !== a[i - 1]).join(' ')).join(';')}`)
  if (lines.some((l) => /NaN/.test(l))) throw new Error('an outline has a place that is no number')
  writeFileSync(at(`../crates/view/src/${to}/icons.txt`), `${lines.join('\n')}\n`)
  console.log(`${to}: ${lines.length} icons, ${(lines.join('\n').length / 1024).toFixed(0)} KB`)
}
