// Asking a public service without saying where the page lives. A page's own `fetch` sends its address in `Origin`,
// and an address may hold a person's name. A worker made from a `data:` URL has no origin: the header reads
// `Origin: null`, and there is no referrer and no cookie. The service still sees the network address, as any does.

const CODE = `onmessage=async(e)=>{const{id,url,bytes}=e.data;try{
const r=await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(25000)});
const body=bytes?await r.arrayBuffer():await r.text();postMessage({id,status:r.status,body},bytes?[body]:[])
}catch(x){postMessage({id,status:0,body:String(x)})}}`

export interface Answer<T> { status: number; body: T }
/** never throws: no network is status 0 */
export type Ask = <T extends 'text' | 'bytes'>(url: string, kind: T) => Promise<Answer<T extends 'text' ? string : ArrayBuffer>>

let worker: Worker | null = null, next = 0
const waiting = new Map<number, (a: Answer<never>) => void>()

export const quietly: Ask = (url, kind) =>
  new Promise((done) => {
    if (!worker) {
      worker = new Worker(`data:text/javascript,${encodeURIComponent(CODE)}`)
      worker.onmessage = (e: MessageEvent<{ id: number; status: number; body: never }>) => {
        waiting.get(e.data.id)?.({ status: e.data.status, body: e.data.body })
        waiting.delete(e.data.id)
      }
      worker.onerror = () => { for (const f of waiting.values()) f({ status: 0, body: '' as never }); waiting.clear() }
    }
    const id = next++
    waiting.set(id, done as (a: Answer<never>) => void)
    worker.postMessage({ id, url, bytes: kind === 'bytes' })
  })
