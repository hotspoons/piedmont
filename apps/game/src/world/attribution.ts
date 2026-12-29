// Who made the data this world is built from.
//
// Rich, 2026-09-26: "we may need to display attribution for some types of map data under CC
// license, please check our data sources and make sure we can show a (small) attribution".
//
// Two of the sources REQUIRE it and the rest deserve it:
//
//   OpenStreetMap      ODbL 1.0. Attribution is a licence condition — "© OpenStreetMap
//                      contributors" — and it is what every road, building, lot, walk, sign and
//                      name in this world comes from.
//   Macrostrat         CC-BY 4.0. Also a licence condition. Only shown when a site actually
//                      carries geology, which most do not.
//   Meta / WRI canopy  CC-BY 4.0, used only where lidar does not reach (piedmont_bake/canopy.py).
//   Copernicus         GLO-30 DEM and Sentinel-2, for sites outside the United States.
//   USGS / USDA        3DEP lidar, NAIP imagery, LANDFIRE vegetation. Public domain as US
//                      federal works, so not a condition — but a world made of someone's survey
//                      should say whose.
//   ESA WorldCover     CC-BY 4.0. The Sentinel-2 picture and the water of the ground past a map's edge
//                      (layers.outer.sources), with the Copernicus DEM where 3DEP has nothing.
//   NASA / Gaia        The Milky Way itself is a real image of the galaxy (Deep Star Maps 2020,
//                      NASA/Goddard SVS, from Gaia data). Public domain, credited because a
//                      picture of our galaxy should say who made it.
//
// WHAT IT SAYS IS WHAT THE SITE USED. A fixed blob of credits would name sources a given bake
// never touched (and, worse, would quietly stop naming one that was added). Each line is keyed to
// something the manifest actually records, so crofton-triangle credits its Maryland lidar and its
// NAIP, and a European site credits Copernicus instead. The sky is the exception: it is the same
// sky over every site, so its credit is not in the manifest and is always appended.

import { button, Dialog, el } from '../ui/shell'
import type { Manifest } from './site'

export interface Credit {
  /** what of the world it is: the first column of the full list */
  what: string
  /** whose it is */
  label: string
  /** the licence, when it is a condition rather than a courtesy */
  licence?: string
  href: string
  /** true when the licence requires this line to be shown */
  required?: boolean
  /** what the card on the screen says for it, as short as the licence lets it be. Without one it is only in the full list */
  brief?: string
}

/** the ground past the map's edge (outer.py SOURCES), by what the bake says it used */
function outerCredits(m: Manifest): Credit[] {
  const used = new Set((m.layers?.outer?.sources ?? []).map((s) => s.id)), what = 'Ground past the map', out: Credit[] = []
  if (used.has('s2') || used.has('cover')) out.push({ what, label: '© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium', licence: 'CC BY 4.0', href: 'https://esa-worldcover.org/', required: true, brief: 'Far ground © ESA WorldCover 2021, with Copernicus data' })
  if (used.has('glo')) out.push({ what, label: 'Copernicus DEM (© DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA; all rights reserved)', href: 'https://spacedata.copernicus.eu/', required: true, brief: 'Far elevation: Copernicus © DLR, Airbus DS, ESA' })
  if (used.has('dem')) out.push({ what, label: 'USGS 3DEP', href: 'https://www.usgs.gov/3d-elevation-program' })
  if (used.has('naip')) out.push({ what, label: 'USDA NAIP', href: 'https://naip-usdaonline.hub.arcgis.com/' })
  return out
}

/** Every credit this particular bake has earned, in the order they should read. */
export function creditsFor(m: Manifest): Credit[] {
  const out: Credit[] = []
  const anyRoads = (m.spine?.segments?.length ?? 0) > 0 || (m.branches?.length ?? 0) > 0
  if (anyRoads || m.buildings?.length || m.vt?.count || m.landuse?.length) {
    out.push({ what: 'Roads, buildings, water, names', label: '© OpenStreetMap contributors', licence: 'ODbL', href: 'https://www.openstreetmap.org/copyright', required: true, brief: '© OpenStreetMap contributors' })
  }
  // `units` is a list on a network bake and a count on an older one; either way, having any at
  // all is what decides whether this site carries geology
  const geoUnits = (m.geology as { units?: unknown } | undefined)?.units
  if (Array.isArray(geoUnits) ? geoUnits.length > 0 : Number(geoUnits) > 0) {
    out.push({ what: 'Geology', label: 'Macrostrat', licence: 'CC BY 4.0', href: 'https://macrostrat.org/', required: true, brief: 'Geology © Macrostrat' })
  }
  const flora = m.flora as { evt?: unknown; canopy?: { source?: string } } | undefined
  if (flora?.canopy?.source && /meta|wri|global/i.test(String(flora.canopy.source))) {
    out.push({ what: 'Tree heights', label: 'Meta / WRI global canopy height', licence: 'CC BY 4.0', href: 'https://registry.opendata.aws/dataforgood-fb-forests/', required: true, brief: 'Tree heights © Meta, WRI' })
  }
  const lidar = m.lidar as { dataset?: string } | undefined
  if (lidar?.dataset) {
    const eu = /copernicus|glo-?30|eea/i.test(lidar.dataset)
    out.push(
      eu
        ? { what: 'Elevation', label: 'Copernicus GLO-30 (© DLR, © Airbus DS, ESA)', href: 'https://spacedata.copernicus.eu/', required: true, brief: 'Elevation: Copernicus © DLR, Airbus DS, ESA' }
        : { what: 'Elevation', label: `USGS 3DEP (${lidar.dataset.replace(/^TNM:/, '')})`, href: 'https://www.usgs.gov/3d-elevation-program' },
    )
  }
  const naip = m.layers?.naip
  if (naip) {
    const s2 = /sentinel|s2/i.test(String((naip as { source?: string }).source ?? ''))
    out.push(
      s2
        ? { what: 'Imagery', label: 'Copernicus Sentinel-2', href: 'https://sentinel.esa.int/', required: true, brief: 'Imagery: Copernicus Sentinel-2' }
        : { what: 'Imagery', label: 'USDA NAIP', href: 'https://naip-usdaonline.hub.arcgis.com/' },
    )
  }
  out.push(...outerCredits(m))
  if (m.climate) out.push({ what: 'Simulated weather', label: 'NASA POWER climate', href: 'https://power.larc.nasa.gov/' })
  if (m.nightSky) out.push({ what: 'Night sky glow', label: 'NASA Black Marble (GIBS) and NASA POWER', href: 'https://earthdata.nasa.gov/gibs' })
  if (m.greenness) {
    out.push({ what: 'Seasons', label: 'NASA MODIS MOD13Q1 (LP DAAC)', href: 'https://lpdaac.usgs.gov/products/mod13q1v061/' })
    out.push({ what: 'Land cover', label: '© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021)', licence: 'CC BY 4.0', href: 'https://esa-worldcover.org/', required: true, brief: 'Land cover © ESA WorldCover 2021, with Copernicus data' })
  }
  if (m.logos) {
    const { sources, commons } = m.logos
    const free = [sources.includes('website') ? 'their owners’ websites' : '', commons.length ? 'Wikimedia Commons' : ''].filter(Boolean).join(' and ')
    if (free) out.push({ what: 'Shop logos', label: `${free[0].toUpperCase()}${free.slice(1)}; each is its owner’s trademark`, href: 'https://commons.wikimedia.org/wiki/Commons:Trademarks' })
    // a licence of its own is named with its author; most plain logos are free of copyright and have none
    for (const c of commons) if (/^(cc|gfdl|fal|attribution|odbl|ogl)/i.test(c.licence) && !/^cc0/i.test(c.licence)) out.push({ what: 'Shop logo', label: `${c.name}, by ${c.author || 'Wikimedia Commons'}`, licence: c.licence, href: c.page, required: true })
    if (sources.includes('logo.dev')) out.push({ what: 'Shop logos', label: 'Logos provided by Logo.dev; each is its owner’s trademark', href: 'https://logo.dev' })
  }
  if (flora?.evt) out.push({ what: 'Vegetation', label: 'LANDFIRE EVT (USGS/USFS)', href: 'https://landfire.gov/' })
  return out
}

/**
 * The sky belongs to every site, so its credit is not in any manifest. Appended after the site's
 * own, always. Not `required`: NASA's visualisations are public domain, and this line is a
 * courtesy — but it is the courtesy the viewer asked for when the galaxy became a real image.
 */
const SKY_CREDITS: Credit[] = [
  {
    what: 'Milky Way', label: 'NASA/Goddard SVS (Ernie Wright) · Gaia DR2: ESA/Gaia/DPAC',
    href: 'https://svs.gsfc.nasa.gov/4851/',
  },
  // asked for only when somebody chooses real weather; credited either way, like the sky
  { what: 'Real weather', label: 'US National Weather Service, and reports and radar from the Iowa Environmental Mesonet, Iowa State University', href: 'https://mesonet.agron.iastate.edu/' },
  { what: 'Live flights', label: 'adsb.lol and its volunteers', href: 'https://www.adsb.lol/', licence: 'ODbL' },
  { what: 'Airports', label: 'OurAirports', href: 'https://ourairports.com/' },
  { what: 'Game icons', label: 'game-icons.net, by Lorc, Delapouite and contributors', href: 'https://game-icons.net/', licence: 'CC BY 3.0', required: true, brief: 'Icons: game-icons.net' },
]

/** what the card says while live aircraft are shown, by the service they came from (services/worldeditor/flights.mjs) */
const LIVE_FLIGHTS: Record<string, Credit> = {
  'adsb.lol': { what: 'Live flights', label: 'adsb.lol and its volunteers', href: 'https://www.adsb.lol/', licence: 'ODbL', required: true, brief: 'Flights © adsb.lol' },
  'adsb.fi': { what: 'Live flights', label: 'adsb.fi', href: 'https://adsb.fi/', required: true, brief: 'Flights: adsb.fi' },
}

/** what the card says: a line for each licence that asks for one, and one line for every logo there is */
export function briefCredits(m: Manifest): { lines: Credit[]; logos: boolean } {
  return { lines: [...creditsFor(m), ...SKY_CREDITS].filter((c) => c.required && c.brief), logos: !!m.logos }
}

const FOLDED_KEY = 'piedmont-credits'

/**
 * The card in the bottom right corner: open the first time, folded to one small line by its button and left so.
 *
 * It says what the licences ask to have said and no more. "All sources" opens the rest: who measured the ground,
 * whose pictures of the sky these are, and the author of a logo whose licence wants its author named.
 */
export class Attribution {
  readonly el = el('div')
  private readonly card = el('div', 'attrib-card')
  private readonly rows = el('div', 'attrib-rows')
  private readonly pill = el('button', 'attrib-pill')
  private credits: Credit[] = []
  private flights: Credit | null = null
  private flightsRow: HTMLElement | null = null

  constructor(parent: HTMLElement) {
    this.el.id = 'attribution'
    const head = el('div', 'attrib-head')
    const hide = button({ label: 'Hide', icon: 'chevron-down', variant: 'ghost', onClick: () => this.fold(true) })
    hide.classList.add('attrib-hide')
    head.append(el('span', 'attrib-title', 'Map credits'), hide)
    const all = el('button', 'attrib-all', 'All sources')
    all.type = 'button'
    all.onclick = () => this.showAll()
    this.card.append(head, this.rows, all)
    this.pill.type = 'button'
    this.pill.textContent = '© OpenStreetMap · Credits'
    this.pill.title = 'Where this world’s data comes from'
    this.pill.onclick = () => this.fold(false)
    this.el.append(this.card, this.pill)
    parent.append(this.el)
    let folded = matchMedia('(pointer: coarse)').matches // the pads have the room
    try { const v = localStorage.getItem(FOLDED_KEY); if (v) folded = v === 'folded' } catch { /* private window */ }
    this.show(folded)
    // what stands in that corner of the game steps up over the card (game.css .gh-hand)
    new ResizeObserver(() => document.documentElement.style.setProperty('--credits-h', `${this.card.offsetHeight}px`)).observe(this.card)
  }

  private show(folded: boolean) {
    this.card.hidden = folded
    this.pill.hidden = !folded
    this.pill.setAttribute('aria-expanded', String(!folded))
  }

  private fold(folded: boolean) {
    this.show(folded)
    ;(folded ? this.pill : this.card.querySelector<HTMLElement>('.attrib-hide'))?.blur()
    try { localStorage.setItem(FOLDED_KEY, folded ? 'folded' : 'open') } catch { /* it holds for this visit */ }
  }

  private link(c: Credit, text: string, cls: string): HTMLAnchorElement {
    const a = el('a', cls, text)
    a.href = c.href
    a.target = '_blank'
    a.rel = 'noreferrer noopener'
    return a
  }

  private showAll() {
    const d = new Dialog({ title: 'Sources and licences', icon: 'map', size: 'md' })
    const table = el('table', 'attrib-table'), top = el('tr'), rows = el('tbody'), head = el('thead')
    for (const t of ['For', 'Source', 'Licence']) { const h = el('th', '', t); h.scope = 'col'; top.append(h) }
    head.append(top)
    let last = ''
    for (const c of this.flights && !this.credits.some((q) => q.href === this.flights!.href) ? [...this.credits, this.flights] : this.credits) {
      const tr = el('tr'), what = el('th', '', c.what === last ? '' : c.what), from = el('td')
      what.scope = 'row'
      // a second line for the same thing says so to a reader that cannot see the first
      if (c.what === last) { what.ariaLabel = c.what; tr.className = 'more' }
      last = c.what
      from.append(this.link(c, c.label, ''))
      tr.append(what, from, el('td', 'attrib-licence', c.licence ?? ''))
      rows.append(tr)
    }
    table.append(head, rows)
    const list = el('div', 'attrib-full')
    list.append(table)
    d.body.append(list)
    d.open()
  }

  set(m: Manifest) {
    this.credits = [...creditsFor(m), ...SKY_CREDITS]
    const { lines, logos } = briefCredits(m)
    this.rows.replaceChildren(...lines.map((c) => this.row(c)))
    if (this.flightsRow) this.rows.append(this.flightsRow)
    if (logos) this.rows.append(el('p', 'attrib-note', 'Logos are trademarks of their respective owners.'))
  }

  /** real aircraft are on the screen, or no longer: their source asks for its name beside them */
  live(source: string) {
    this.flights = LIVE_FLIGHTS[source] ?? null
    this.flightsRow?.remove()
    this.flightsRow = null
    if (this.flights) this.rows.append((this.flightsRow = this.row(this.flights)))
  }

  private row(c: Credit): HTMLElement {
    const row = this.link(c, c.brief!, 'attrib-row')
    if (c.licence) row.append(el('span', 'attrib-licence', c.licence))
    return row
  }

  dispose() {
    this.el.remove()
  }
}
