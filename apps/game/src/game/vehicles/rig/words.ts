// What a node's name says about it. Exporters and people disagree about everything: `wheel_FL`, `Wheel.Front.Left`,
// `RAD_VL`, `tire2`, `FL_Rim_low.001`. A name is taken apart into words, and the words are looked up.

export type Kind = 'wheel' | 'still' | 'not'
export interface Said {
  /** a wheel or a part of one that turns; a part that goes with a wheel and does not turn; something that is no road wheel */
  kind?: Kind
  /** only a brake disc or the like: part of a wheel, and no sign of one by itself */
  disc?: boolean
  front?: boolean
  left?: boolean
}

const WHEEL = /^(wheels?|whee?l\w*|whl|tyres?|tires?|rims?|rad|raeder|rader|felgen?|reifen|roues?|jantes?|pneus?|ruedas?|llantas?|neumaticos?|ruot[ae]|cerchio|cerchi|gomm[ae]|rodas?|pneumatici|kolesa?|koleso|hjul|dekk|hubcaps?|spokes?|treads?|sidewalls?|lug|lugnuts?|beadlock)$/
const DISC = /^(discs?|disks?|brakediscs?|brakedisks?|rotors?|bremsscheiben?|drums?)$/
const STILL = /^(calipers?|callipers?|brakecalipers?|bremssattel|etriers?|pinz[ae]|knuckles?|uprights?|pads?|brakepads?|spindles?|hubcarriers?|mudguards?)$/
const NOT = /^(steer\w*|lenkrad|volant|volante|sterzo|spare\w*|reserve\w*|ersatz\w*|arch|arches|wells?|wheelwells?|wheelarch\w*|wheelhouse|housings?|fenders?|flywheels?|wheelie|gears?|cogs?|trims?|jack|wrench|guards?|chairs?|barrow|liners?)$/
/** not part of the thing at all: what it stood on, and what other programs need */
const SCENERY = /^(ground|groundplane|floorplane|shadow\w*|backdrop|stage|studio|pedestal|turntable|ucx|ubx|collision|collider|hitbox|occluder)$/

/** the words of a name: at every sign, digit and change from small to big letters */
export function wordsOf(name: string): string[] {
  return name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z])([A-Z][a-z])/g, '$1 $2').toLowerCase().split(/[^a-z]+/).filter(Boolean)
}
export const isScenery = (name: string): boolean => {
  const w = wordsOf(name)
  return w.some((x) => SCENERY.test(x)) || /(^|[^a-z])lod[_ .-]?[1-9]/i.test(name)
}
const CORNER: Record<string, [boolean, boolean]> = { fl: [true, true], lf: [true, true], fr: [true, false], rf: [true, false], rl: [false, true], lr: [false, true], bl: [false, true], lb: [false, true], rr: [false, false], br: [false, false], rb: [false, false], vl: [true, true], vr: [true, false], hl: [false, true], hr: [false, false], avg: [true, true], avd: [true, false], arg: [false, true], ard: [false, false] }

export function saysName(name: string): Said {
  const out: Said = {}, words = wordsOf(name)
  for (const w of words) {
    if (NOT.test(w)) out.kind = 'not'
    else if (STILL.test(w)) out.kind ??= 'still'
  }
  // words run together: frontwheel, wheelfl, lefttire
  const wheelish = words.some((w) => WHEEL.test(w) || DISC.test(w) || /(wheel|tyre)/.test(w) || /^(front|rear|back|left|right)(tires?|rims?)$/.test(w))
  if (wheelish) { out.kind ??= 'wheel'; if (!words.some((w) => WHEEL.test(w) || /(wheel|tyre|tire)/.test(w))) out.disc = true }
  for (const w of words) {
    const stuck = /^(?:wheel|tyre|tire|rim|rad)(fl|fr|rl|rr|bl|br|lf|rf|lr|front|rear|left|right)$/.exec(w)?.[1] ?? /^(fl|fr|rl|rr|bl|br|lf|rf|lr|front|rear|left|right)(?:wheel|tyre|tire|rim)s?$/.exec(w)?.[1] ?? w
    const c = Object.hasOwn(CORNER, stuck) ? CORNER[stuck] : undefined
    if (c) { out.front ??= c[0]; out.left ??= c[1] }
    if (/^(front|fore|fwd|vorne?|avant|delanter[ao]|anteriore|frnt|ft|f)$/.test(stuck)) out.front ??= true
    else if (/^(rear|back|aft|hinten|hinter|arriere|traser[ao]|posteriore|bk|b)$/.test(stuck)) out.front ??= false
    if (/^(left|links?|gauche|izquierd[ao]|sinistr[ao]|lft|lt|l)$/.test(stuck)) out.left ??= true
    else if (/^(right|rechts?|droite?|derech[ao]|destr[ao]|rgt|rt|r)$/.test(stuck)) out.left ??= false
  }
  return out
}
/** which end of a vehicle a part is usually at: 1 the front, -1 the back */
export function endOf(name: string): number {
  const n = wordsOf(name).join(' ')
  if (/head ?(light|lamp)|bonnet|\bhood\b|windscreen|windshield|\bgrille?\b|handle ?bar|front ?(bumper|light|lamp|fork|fender|end)|\bfork\b|radiator/.test(n)) return 1
  if (/tail ?(light|lamp|gate|pipe)|\btrunk\b|\bboot\b|exhaust|muffler|rear ?(bumper|light|lamp|wing|window|end)|spoiler|swing ?arm|brake ?light/.test(n)) return -1
  return 0
}
