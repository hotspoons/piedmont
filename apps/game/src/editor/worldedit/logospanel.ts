// The logos on one world's shop signs: which there are, where each came from, and two things to do
// about one: switch it off, or put a picture in its place. A choice is by brand and holds for every
// world; signs show it after the logos are updated (services/worldeditor/logos.mjs).
import { button, el, toast } from '../../ui/shell'
import { callout } from '../../ui/controls'
import { api, type ShopLogo, type ShopLogos } from './api'

const FROM: Record<ShopLogo['from'], string> = { website: 'its own website', commons: 'Wikimedia Commons', 'logo.dev': 'logo.dev', hand: 'your picture' }

/** What is said under a brand's name. */
export function logoAbout(b: Pick<ShopLogo, 'signs' | 'from' | 'licence'>, choice?: { off?: boolean; file?: string }): string {
  const signs = `${b.signs} ${b.signs === 1 ? 'shop' : 'shops'}`
  if (choice?.off) return `${signs}, switched off`
  if (choice?.file && b.from !== 'hand') return `${signs}, your picture after the next update`
  return `${signs}, from ${FROM[b.from]}${b.licence ? ` (${b.licence})` : ''}`
}

/** The brands with a logo, the most shops first, then those with only a choice. */
export function logoRows(d: ShopLogos): ShopLogo[] {
  const known = new Set(d.brands.map((b) => b.id))
  const rest = Object.keys(d.choices).filter((id) => !known.has(id)).sort().map((id): ShopLogo => ({ id, name: id, from: 'hand', page: null, licence: null, author: null, signs: 0 }))
  return [...d.brands].sort((a, b) => b.signs - a.signs || a.name.localeCompare(b.name)).concat(rest)
}

function face(slug: string, d: ShopLogos, b: ShopLogo): HTMLElement {
  const box = el('div', 'logo-face')
  if (!d.sheet || !b.at) return box
  const [x, y, w, h] = b.at, k = Math.min(84 / w, 30 / h)
  const pic = el('div')
  // the board's colour is linear, and what the sign reflects of white paint
  const c = (b.back ?? [0.5, 0.5, 0.5]).map((v) => Math.round(255 * Math.min(1, v / 0.62) ** (1 / 2.2)))
  box.style.background = `rgb(${c.join(' ')})`
  pic.style.cssText = `width:${w * k}px;height:${h * k}px;background:url("/sites/${encodeURIComponent(slug)}/web/${d.sheet.file}?v=${d.sheet.rev}") ${-x * k}px ${-y * k}px / ${d.sheet.size[0] * k}px ${d.sheet.size[1] * k}px no-repeat`
  box.append(pic)
  return box
}

const base64 = (f: File) => new Promise<string>((ok, no) => {
  const r = new FileReader()
  r.onload = () => ok(String(r.result))
  r.onerror = () => no(new Error('the file could not be read'))
  r.readAsDataURL(f)
})

export async function buildLogos(host: HTMLElement, slug: string, update: () => void): Promise<void> {
  if (!host.childElementCount) host.append(el('p', 'panel-hint', 'Reading the logos'))
  let d: ShopLogos
  try {
    d = await api.logos(slug)
  } catch (e) {
    host.replaceChildren(callout(`The logos could not be read. ${(e as Error).message}`, 'danger', button({ label: 'Try again', small: true, onClick: () => void buildLogos(host, slug, update) })))
    return
  }
  const change = async (id: string, body: { off?: boolean; picture?: string }) => {
    try {
      await api.setLogo(id, body)
      toast('Saved. Update the logos to see it on the signs.', 'ok')
      await buildLogos(host, slug, update)
    } catch (e) {
      toast(`Not saved: ${(e as Error).message}`, 'danger', 9000)
    }
  }
  const acts = el('div', 'panel-actions')
  acts.append(button({ label: 'Update shop logos', icon: 'arrow-path', title: 'Look for the logos that are missing and draw the signs again. No bake needed.', onClick: update }))
  const rows = logoRows(d).map((b) => {
    const choice = d.choices[b.id]
    const row = el('div', 'list-row logo-row')
    const main = el('div', 'list-main')
    main.append(el('span', '', b.name), el('span', 'list-sub', logoAbout(b, choice)))
    main.title = [b.id, b.author ? `by ${b.author}` : '', b.page ?? ''].filter(Boolean).join('\n')
    const pick = el('input')
    pick.type = 'file'
    pick.accept = '.png,.jpg,.jpeg,.webp,.svg'
    pick.hidden = true
    pick.addEventListener('change', () => {
      const f = pick.files?.[0]
      if (f) void base64(f).then((picture) => change(b.id, { picture }), (e: Error) => toast(e.message, 'danger'))
    })
    row.append(face(slug, d, b), main, pick, button({ icon: 'arrow-up-tray', variant: 'ghost', small: true, title: `Use your own picture for ${b.name}`, onClick: () => pick.click() }))
    row.append(choice
      ? button({ label: 'Undo', variant: 'ghost', small: true, title: 'Go back to the logo the bake finds', onClick: () => void change(b.id, {}) })
      : button({ icon: 'eye-slash', variant: 'ghost', small: true, title: `No logo for ${b.name}: its shops are lettered`, onClick: () => void change(b.id, { off: true }) }))
    return row
  })
  host.replaceChildren(acts, el('p', 'panel-hint', rows.length ? 'A choice here holds for this brand in every world.' : 'No logos on this world yet.'), ...rows)
}
