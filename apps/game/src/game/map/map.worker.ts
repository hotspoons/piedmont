/** the map off the page's thread: see mapcore.ts */
import { type FromMap, MapCore, type ToMap } from './mapcore'

const core = new MapCore((m: FromMap) => (self as unknown as Worker).postMessage(m))
self.onmessage = (e: MessageEvent) => core.handle(e.data as ToMap)
