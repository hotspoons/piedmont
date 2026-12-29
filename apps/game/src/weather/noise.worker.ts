// The clouds' noise, off the main thread: a second or two of arithmetic, once a page.
import { cloudField, detailNoise, shapeNoise } from './noise'

const { field, levels } = cloudField(), detail = detailNoise(), shape = shapeNoise()
;(self as unknown as { postMessage(m: unknown, t: Transferable[]): void }).postMessage({ field, levels, detail, shape }, [field.buffer, detail.buffer, shape.buffer])
