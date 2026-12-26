// A knob's name in words. The knobs are named after the constants they set (TREE_NEAR_RADIUS), which
// is what a developer greps for and what nobody wants to read two hundred of.

/** letters that are said as letters */
const KEPT = new Set(['LOD', 'HUD', 'FOV', 'AA', 'AO', 'GPU', 'CPU', 'FPS', 'MSAA', 'SSAO', 'HDR', 'UV', 'RPM', 'ABS', 'NPC', 'KMH', 'MPH'])
const UNITS: Record<string, string> = { DEG: '(degrees)', MS: '(ms)', S: '(s)', KM: '(km)', M: '(m)', PX: '(px)', MB: '(MB)', PCT: '(%)' }

export function knobName(key: string): string {
  if (!/^[A-Z0-9_]+$/.test(key)) {
    const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_.]+/g, ' ').trim()
    return words.charAt(0).toUpperCase() + words.slice(1)
  }
  const parts = key.split('_').filter(Boolean)
  return parts
    .map((w, i) => (i && i === parts.length - 1 && UNITS[w] ? UNITS[w] : KEPT.has(w) ? w : i ? w.toLowerCase() : w.charAt(0) + w.slice(1).toLowerCase()))
    .join(' ')
}

/** Every word typed is somewhere in the name, the constant, the hint, the tab or the section. */
export function knobMatches(query: string, name: string, hint = '', tab = '', section = ''): boolean {
  const text = `${name} ${knobName(name)} ${hint} ${tab} ${section}`.toLowerCase()
  return query.toLowerCase().split(/\s+/).every((w) => text.includes(w))
}
