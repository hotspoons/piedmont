// The colours: every text colour reads on every surface it is used on, in both themes, and no
// stylesheet asks for a token that does not exist.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { knobMatches, knobName } from '../src/ui/knobname'

const SRC = join(__dirname, '../src')
const css = readFileSync(join(SRC, 'ui/tokens.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const palette = (block: string) => Object.fromEntries([...block.matchAll(/(--[a-z0-9-]+):\s*(#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]))
const light = palette(css.slice(css.indexOf(":root[data-theme='light']")))
const dark = palette(css.slice(0, css.indexOf(":root[data-theme='light']")))
const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }

const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : [p] })

describe('the design tokens', () => {
  for (const [name, p] of [['dark', dark], ['light', light]] as const) {
    it(`${name}: text reads on every surface`, () => {
      const bad: string[] = []
      for (const ink of ['--ink-1', '--ink-2', '--ink-3', '--accent', '--ok', '--warn', '--danger']) {
        for (const bg of ['--bg-0', '--bg-1', '--bg-2', '--bg-3']) {
          const c = contrast(p[ink], p[bg])
          if (c < 4.5) bad.push(`${ink} on ${bg} ${c.toFixed(2)}`)
        }
      }
      if (contrast(p['--accent-ink'], p['--accent']) < 4.5) bad.push('accent-ink on accent')
      expect(bad).toEqual([])
    })
  }

  it('no stylesheet asks for a token that is not there', () => {
    const all = files(SRC)
    const sheets = all.filter((f) => f.endsWith('.css')).map((f) => readFileSync(f, 'utf8'))
    const code = all.filter((f) => f.endsWith('.ts')).map((f) => readFileSync(f, 'utf8')).join('\n')
    const known = new Set([...sheets.join('\n').matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]))
    for (const m of code.matchAll(/setProperty\(\s*['"`](--[a-z0-9-]+)/g)) known.add(m[1])
    const asked = new Set([...sheets.join('\n').matchAll(/var\((--[a-z0-9-]+)/g)].map((m) => m[1]))
    expect([...asked].filter((t) => !known.has(t))).toEqual([])
  })
})

describe('hidden', () => {
  // a class that sets display beats [hidden] when it is written later: the tuning tabs all showed at once
  it('wins over any class, on every page', () => {
    expect(readFileSync(join(SRC, 'ui/ui.css'), 'utf8')).toMatch(/^\[hidden\] \{ display: none !important; \}$/m)
  })
})

describe('a knob in words', () => {
  it('reads as a name', () => {
    expect(knobName('TREE_NEAR_RADIUS')).toBe('Tree near radius')
    expect(knobName('HUD_ROAD_NAME')).toBe('HUD road name')
    expect(knobName('CONE_DEG')).toBe('Cone (degrees)')
    expect(knobName('maxSteer')).toBe('Max Steer')
  })
  it('is found by its constant, its words or its hint', () => {
    expect(knobMatches('tree radius', 'TREE_NEAR_RADIUS')).toBe(true)
    expect(knobMatches('tree_near', 'TREE_NEAR_RADIUS')).toBe(true)
    expect(knobMatches('impostor', 'TREE_NEAR_RADIUS', 'the impostor line')).toBe(true)
    expect(knobMatches('fog', 'TREE_NEAR_RADIUS', 'the impostor line')).toBe(false)
  })
})
