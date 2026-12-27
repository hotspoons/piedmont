// The clock somebody set by hand, kept across a reload.
//
// A level carries its own time and applies it on every load, so "now" is remembered as a wish to
// follow the real clock, and an hour that was picked is remembered as that hour.
//
// A DATE IS NOT AN HOUR. Dragging the time of day used to store the date it was dragged on as well,
// and a date picked once to look at the leaves was stored for good: a map opened months later still
// showed that October while its season said "by the date". So the hour is kept in the browser, and a
// date only for the visit (this tab). The next visit is today's.

export type ClockPin = { follow: 'now' } | { follow: 'set'; date?: string; time: string }
export type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const CLOCK_KEY = 'piedmont-clock', DATE_KEY = 'piedmont-clock-date'

/** `today` is the real date at the place: that one is never held, or tomorrow would still be today */
export function saveClockPin(pin: ClockPin, today: string, kept: Store, visit: Store): void {
  try {
    kept.setItem(CLOCK_KEY, JSON.stringify(pin.follow === 'now' ? pin : { follow: 'set', time: pin.time }))
    if (pin.follow === 'set' && pin.date && pin.date !== today) visit.setItem(DATE_KEY, pin.date)
    else visit.removeItem(DATE_KEY)
  } catch { /* private window */ }
}

export function readClockPin(kept: Store, visit: Store): ClockPin | null {
  try {
    const j = JSON.parse(kept.getItem(CLOCK_KEY) ?? 'null') as { follow?: string; time?: string } | null
    if (j?.follow === 'now') return { follow: 'now' }
    // a date stored beside the hour is from before the two were told apart, and is let go
    if (j?.follow === 'set' && j.time) return { follow: 'set', date: visit.getItem(DATE_KEY) ?? undefined, time: j.time }
  } catch { /* corrupt or blocked */ }
  return null
}

/** "27 Dec", from a yyyy-mm-dd */
export function shortDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  return `${d} ${new Date(Date.UTC(y, m - 1, d)).toLocaleString('en', { month: 'short', timeZone: 'UTC' })}`
}
