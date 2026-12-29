// Road width preview: change the cross-section and SEE where the pavement edges would go, over the
// road that is actually there, before committing to a rebuild.
//
// The knobs (LANE_WIDTH, SHOULDER_OUT, SHOULDER_IN, ROAD_ONEWAY_CENTRE) are the viewer's own, and
// `scene.ts` rebuilds the road and the strip 250 ms after any of them changes. That rebuild is
// seconds of work on a 6 km site, so dragging a slider with it wired live is unusable. Instead the
// sliders move only a pair of line outlines — cheap, instant, and drawn from `stations()` and
// `pavedWidth()`, the very functions the asphalt is built from, so what you see is where the
// asphalt will land. `apply` writes the values into the tuning module and triggers the one rebuild.
//
// The sliders and the saving are the World tab's (author/worldmode.ts); this is the drawing.
import * as THREE from 'three'
import { pavedWidth, stations, taperedLanes, type Station } from '../../world/props'
import type { Site } from '../../world/scene'
import * as T from '../../tuning'

/**
 * The knobs, reached through `TUNE_TABS` rather than through new setters: those entries already
 * carry the getter and setter the F6 panel uses, so there is exactly one way to write a tunable and
 * no second copy to drift.
 */
const TUNE_KEYS = T.TUNE_TABS.flatMap((tab) => tab.sections.flatMap((sec) => sec.keys))
export const ROAD_KNOBS = ['LANE_WIDTH', 'SHOULDER_OUT', 'SHOULDER_IN', 'ROAD_ONEWAY_CENTRE'] as const
export type RoadShape = Record<(typeof ROAD_KNOBS)[number], number>

const knob = (name: string) => TUNE_KEYS.find((q) => q.name === name)!
const read = (): RoadShape => Object.fromEntries(ROAD_KNOBS.map((n) => [n, knob(n).get()])) as RoadShape
/** what every road is before a world says otherwise: the values this page started with */
export const ROAD_DEFAULTS: Readonly<RoadShape> = Object.freeze(read())

/** Give the road builder this shape. The road on screen changes on its next rebuild. */
export function setRoadShape(shape: RoadShape): void {
  for (const n of ROAD_KNOBS) knob(n).set(shape[n])
}

export class RoadWidth {
  private group = new THREE.Group()
  private site: Site | null = null
  private st: Station[] = []
  private lanesAt: (s: number) => number = () => 2
  private twoWayAt: (s: number) => boolean = () => false
  /** proposed values, live while dragging; only `apply` pushes them into tuning.ts */
  private want: RoadShape = { ...ROAD_DEFAULTS }

  private readonly scene: THREE.Scene

  constructor(scene: THREE.Scene) {
    this.scene = scene
    this.group.name = 'roadwidth-preview'
    this.group.visible = false
    this.scene.add(this.group)
  }

  /** Called whenever a site finishes loading. */
  setSite(site: Site | null) {
    this.site = site
    this.st = []
    if (!site) {
      this.group.clear()
      return
    }
    const segs = site.manifest.spine.segments
    const segAt = (s: number) => segs.find((g) => g.s_start - 0.5 <= s && s <= g.s_end + 0.5)
    const stepLanes = (s: number) => {
      const n = Number(segAt(s)?.tags.lanes)
      return Number.isFinite(n) && n > 0 ? n : 2
    }
    this.lanesAt = taperedLanes(stepLanes, site.manifest.spine.length_m, T.ROAD_TAPER_M)
    this.twoWayAt = (s: number) => {
      const tg = segAt(s)?.tags ?? {}
      if (tg.oneway === 'yes' || tg.oneway === '-1') return false
      if (tg.oneway === 'no') return true
      return !['motorway', 'motorway_link', 'trunk_link', 'primary_link'].includes(tg.highway ?? '')
    }
    // every 6 m, the same spacing roadMesh uses, so the outline and the asphalt agree station for station
    this.st = stations(site.spineAt, site.manifest.spine.length_m, 6)
    this.want = read()
    this.redraw()
  }

  /** The two proposed pavement edges, as line geometry lifted clear of the asphalt. */
  private redraw() {
    this.group.clear()
    if (!this.st.length) return
    const left: number[] = []
    const right: number[] = []
    const lane = this.want.LANE_WIDTH
    const out = this.want.SHOULDER_OUT
    const inn = this.want.SHOULDER_IN
    const centre = this.want.ROAD_ONEWAY_CENTRE
    const UP = new THREE.Vector3(0, 1, 0)
    for (const s of this.st) {
      const twoWay = this.twoWayAt(s.s)
      const lanes = this.lanesAt(s.s)
      // the same arithmetic as pavedWidth/pavedOffset, but on the PROPOSED numbers
      const w = lanes * lane + out + (twoWay ? out : inn)
      const off = twoWay || centre >= 0.5 ? 0 : (out - inn) / 2
      const side = s.dir.clone().cross(UP)
      const y = s.pos.y + 0.12
      left.push(s.pos.x + side.x * (off - w / 2), y, s.pos.z + side.z * (off - w / 2))
      right.push(s.pos.x + side.x * (off + w / 2), y, s.pos.z + side.z * (off + w / 2))
    }
    for (const [pts, colour] of [[left, 0x35e0ff], [right, 0xffd23f]] as [number[], number][]) {
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3))
      const line = new THREE.Line(g, new THREE.LineBasicMaterial({ color: colour, depthTest: false, transparent: true, opacity: 0.95 }))
      line.renderOrder = 900
      this.group.add(line)
    }
  }

  /** Propose a shape: the outlines move, the road does not. */
  propose(shape: RoadShape): void {
    this.want = { ...shape }
    if (this.group.visible) this.redraw()
  }

  /** What two ordinary roads would measure, for the panel. */
  widths(): { label: string; now: number; next: number }[] {
    const { LANE_WIDTH: lane, SHOULDER_OUT: out, SHOULDER_IN: inn } = this.want
    return [
      { label: 'Two lanes, both ways', now: pavedWidth(2, true), next: 2 * lane + 2 * out },
      { label: 'Three lanes, one way', now: pavedWidth(3, false), next: 3 * lane + out + inn },
    ]
  }

  /** Is the road on screen a different shape from the one proposed? */
  get differs(): boolean {
    const now = read()
    return ROAD_KNOBS.some((n) => Math.abs(now[n] - this.want[n]) > 1e-6)
  }

  /** Give the road the proposed shape and ask the site for its one rebuild. */
  apply(): void {
    if (!this.differs) return
    setRoadShape(this.want)
    this.site?.retune()
  }

  /** The proposed edges are drawn only while the World tab is up, so they never clutter the other modes. */
  setShown(on: boolean): void {
    this.group.visible = on
    if (on) this.redraw()
  }

  get visible(): boolean {
    return this.group.visible
  }
}
