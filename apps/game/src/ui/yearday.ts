// A date as a place on a slider: 365 stops, the same in every year, so that the thumb stands still while the year changes.
// The 29th of February has no stop of its own and shows as the 28th.

/** the archive of airport reports is thin before this */
export const FIRST_YEAR = 1950

const START = Date.UTC(2023, 0, 1), DAY = 86_400_000

/** 0 (1 January) to 364 (31 December) */
export function dayOfYear(date: string): number {
  const [, m, d] = date.split('-').map(Number)
  return Math.round((Date.UTC(2023, m - 1, m === 2 ? Math.min(28, d) : d) - START) / DAY)
}
/** `2012-10-29` */
export function dateOf(year: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${new Date(START + Math.min(364, Math.max(0, Math.round(day))) * DAY).toISOString().slice(5, 10)}`
}
/** `29 Oct` */
export const dayName = (day: number): string => new Date(START + Math.round(day) * DAY).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
