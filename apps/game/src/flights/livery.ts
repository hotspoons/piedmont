// Plain colours of the big airlines: body, tail, engines. No marks, no names, no patterns: enough to tell them apart.
import type { Craft } from './track'

/** as picked on a screen */
export interface Livery { body: string; tail: string; engine: string }
const W = '#f1f2f3', G = '#c9ced3'
const OF: Record<string, [body: string, tail: string, engine?: string]> = {
  SWA: ['#2b4ba8', '#d9412f', '#2b4ba8'], AAL: ['#c4cad0', '#38609c', '#c4cad0'], DAL: [W, '#1a3263', '#1a3263'], UAL: [W, '#1d51a8', '#1d3f86'], JBU: [W, '#21418f', '#21418f'],
  NKS: ['#f4e02c', '#f4e02c', '#f4e02c'], FFT: [W, '#2e7d46'], ASA: [W, '#123a5c', '#123a5c'], RPA: [W, '#2a5596'], JIA: ['#c4cad0', '#38609c', '#c4cad0'], EDV: [W, '#1a3263', '#1a3263'], SKW: [W, '#1d51a8'], ENY: ['#c4cad0', '#38609c'], PDT: ['#c4cad0', '#38609c'], GJS: [W, '#1d51a8'],
  FDX: [W, '#4d2585'], UPS: [W, '#5a3a1e'], GTI: [W, '#2d3f8f'], ABX: [W, '#8a8f95'], ATN: [W, '#1f6fa8'], HAL: [W, '#6a2c84'], AAY: [W, '#1f5fae'], VXP: [W, '#d9412f'], MXY: [W, '#5fa8d8'], SCX: [W, '#e2742b'],
  ACA: [W, '#1f2326'], WJA: [W, '#17817e'], JZA: [W, '#1f2326'], AMX: [W, '#14305c'], VIV: [W, '#5da63a'], VOI: [W, '#8a3d96'], CMP: [W, '#1c4d96'], AVA: [W, '#cc2b2b'], LAN: [W, '#2a2a78'], TAM: [W, '#2a2a78'], GLO: [W, '#ef7a22'],
  BAW: [W, '#23376f', '#23376f'], VIR: ['#e9e6ea', '#b5192e', '#b5192e'], EZY: [W, '#ef7220', '#ef7220'], RYR: [W, '#1f3a83'], DLH: [W, '#0f2350'], EWG: [W, '#8c1d4f'], AFR: [W, '#26386f'], KLM: ['#58aede', W, '#58aede'], TRA: [W, '#2ea35a'], SAS: ['#dfe0e2', '#22357c'], NAX: [W, '#d33030'], FIN: [W, '#1c2f6e'], IBE: [W, '#c4282d'], VLG: [W, '#f2c423'],
  TAP: [W, '#2f8c4a'], SWR: [W, '#d42e2e'], AUA: [W, '#d42e2e'], ITY: ['#2b62ad', '#2b62ad'], WZZ: [W, '#c5268b', '#c5268b'], LOT: [W, '#1e3f7e'], THY: [W, '#c62a31'], EIN: [W, '#1c7d6c'], ICE: [W, '#17335f'], BEL: [W, '#1e3a6e'],
  UAE: [W, '#a83a32'], QTR: ['#d9dadd', '#64203c'], ETD: ['#e6dfd0', '#b08d4c'], ETH: [W, '#3e8a4a'], ELY: [W, '#2553a0'], MSR: [W, '#1d3d74'], SVA: [W, '#1c5f45'], KAL: ['#8cc4dc', '#8cc4dc'], AAR: ['#e3e0da', '#8c7a66'], JAL: [W, '#c5272d'], ANA: [W, '#1d3a86'], CPA: [W, '#1f6761'], SIA: [W, '#1c2d5a'], CCA: [W, '#c62a31'], CES: [W, '#24407e'], CSN: [W, '#3b86c0'], AIC: [W, '#c43a34'], QFA: [W, '#d02a2a'], ANZ: [W, '#1d2022'], CLX: [W, '#d9453a'], GEC: [W, '#e8b71d'], DHK: ['#f2c42a', '#f2c42a'], BCS: ['#f2c42a', '#f2c42a'],
}
/** for those that belong to nobody known: tails, by their own number so that each keeps its colour */
const SOME = ['#2c4f8c', '#8c2f36', '#3c6b57', '#6b6f76', '#7a5a2e', '#24557a', '#5a3b70']
const SMALL: [string, string][] = [['#f2f2ee', '#b03434'], ['#f2f2ee', '#2c55a0'], ['#ece4cf', '#7a3f22'], ['#f2f2ee', '#2f7a4a'], ['#dfe3e8', '#33383e'], ['#f0d24a', '#33383e']]

const number = (s: string) => { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h }

export function liveryOf(c: Pick<Craft, 'id' | 'airline' | 'military' | 'kind'>): Livery {
  const n = number(c.id), k = c.kind
  if (c.military || k.sort === 'military' || k.sort === 'fighter' || k.id === 'h60' || k.id === 'h47') { const grey = k.id === 'h60' || k.id === 'h47' ? '#4d5344' : k.sort === 'fighter' ? '#8d959b' : '#9aa2a7'; return { body: grey, tail: grey, engine: grey } }
  const own = OF[c.airline]
  if (own) return { body: own[0], tail: own[1], engine: own[2] ?? G }
  if (k.sort === 'light' || k.sort === 'helicopter' || k.sort === 'glider') { const [body, tail] = k.sort === 'helicopter' ? [SMALL[n % SMALL.length][1], SMALL[n % SMALL.length][0]] : SMALL[n % SMALL.length]; return k.sort === 'glider' ? { body: W, tail: W, engine: W } : { body, tail, engine: body } }
  return { body: W, tail: k.sort === 'business' ? (n % 3 ? W : SOME[n % SOME.length]) : SOME[n % SOME.length], engine: k.sort === 'business' ? W : G }
}
