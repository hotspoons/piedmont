// How the game's menu looks in a world (`look.menu`): the name of a look, or an object that begins from one. The Rust engine reads the
// same words (rust/crates/engine/src/theme.rs) from `menu.json` beside the map, which `store.applyLook` writes; a test holds the lists together.
export const MENU_LOOKS = ['standard', 'atlas', 'garage', 'wide shot']
export const MENU_COLORS = ['page', 'ink', 'soft', 'line', 'accent', 'on_accent', 'mark', 'warn']
export const MENU_MAP = ['land', 'water', 'green', 'built', 'road', 'highway', 'route']
export const MENU_FONTS = ['plex', 'fraunces', 'archivo', 'league gothic', 'barlow']

const plain = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)
/** what is wrong with it, or null */
export function menuWrong(v) {
  const look = `one of ${MENU_LOOKS.join(', ')}`
  if (typeof v === 'string') return MENU_LOOKS.includes(v) ? null : `must be ${look}, or an object`
  if (!plain(v)) return `must be ${look}, or an object`
  const { name, like, still, colors = {}, map = {}, fonts = {}, ...rest } = v
  if (Object.keys(rest).length) return `has name, like, colors, map, fonts and still, not ${Object.keys(rest)[0]}`
  if (name != null && typeof name !== 'string') return 'name must be text'
  if (like != null && !MENU_LOOKS.includes(like)) return `like must be ${look}`
  if (still != null && typeof still !== 'boolean') return 'still must be true or false'
  for (const [what, o, names] of [['colors', colors, MENU_COLORS], ['map', map, MENU_MAP]]) {
    if (!plain(o)) return `${what} must be an object`
    for (const [k, c] of Object.entries(o)) {
      if (!names.includes(k)) return `${what} has ${names.join(', ')}, not ${k}`
      if (!/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(c)) return `${what}.${k} must be a colour like "#1f1b17"`
    }
  }
  if (!plain(fonts)) return 'fonts must be an object'
  for (const [k, f] of Object.entries(fonts)) if (!['titles', 'text'].includes(k) || !MENU_FONTS.includes(f)) return `fonts has titles and text, each one of ${MENU_FONTS.join(', ')}`
  return null
}
