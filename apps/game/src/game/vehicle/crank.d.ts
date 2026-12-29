export const CRANK_BLOCKS: number
export function crank(es: { setFree(dyno: number, hold: number, rpm: number): unknown; setStarter(on: number): unknown; rpm(): number; followRpm(rpm: number): unknown }, render: () => void): void
