// A line breaks, a server is busy: what the page asks for is asked for again, until all of it is here. One that breaks in the
// middle of a file is as good as one that broke before it, so the file is read in here and not by whoever asked.

/** the server answered, and has no such file: to ask again would not help */
export class Missing extends Error {}

/** ms before each further try: 16 s in all. Where one request in five fails, one file in 78,000 fails all seven */
const WAITS = [400, 800, 1600, 3200, 5000, 5000]

/** `work` until it goes well. What is missing, or not wanted any more, is not tried again */
export async function tries<T>(work: () => Promise<T>, signal?: AbortSignal | null, waits = WAITS): Promise<T> {
  for (let n = 0; ; n++) {
    try { return await work() } catch (e) { if (n >= waits.length || e instanceof Missing || signal?.aborted) throw e }
    await new Promise((y) => setTimeout(y, waits[n]))
    signal?.throwIfAborted()
  }
}

/** the whole of a file */
export const file = (at: string | URL, name: string, how?: RequestInit) => tries(async () => {
  const r = await fetch(at, how)
  if (r.status === 408 || r.status === 429 || r.status >= 500) throw new Error(`${name}: ${r.status}`)
  if (!r.ok) throw new Missing(`${name}: ${r.status}`)
  // a server that answers every address with its front page has no such file
  if (r.headers.get('content-type')?.startsWith('text/html')) throw new Missing(`${name}: not there`)
  return r.arrayBuffer()
}, how?.signal)

export const words = (b: ArrayBuffer) => new TextDecoder().decode(b)
