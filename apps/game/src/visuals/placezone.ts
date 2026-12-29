// The time zone of a place, from where it is. Pure.
//
// Longitude gives the hour and says nothing of summer time, and a clock an hour off from March to November puts a storm of
// the past an hour off as well. Whoever is in the same hour as the place has its rules, nearly always: theirs is taken.
// Elsewhere in the United States the zone of that hour is. For the rest of the world it stays the hour by the sun.

/** by the hours behind Greenwich, in winter */
const US: Record<number, string> = { [-5]: 'America/New_York', [-6]: 'America/Chicago', [-7]: 'America/Denver', [-8]: 'America/Los_Angeles', [-9]: 'America/Anchorage', [-10]: 'Pacific/Honolulu' }

/** hours a zone is ahead of Greenwich at a moment */
export function hoursAhead(zone: string, ms: number): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(ms).map((x) => [x.type, Number(x.value)]))
  return (Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(ms / 60_000) * 60_000) / 3_600_000
}

export function placeZone(lat: number, lon: number, viewer: string): string {
  const off = Math.round(lon / 15)
  // the hour without summer time is the smaller of January's and July's, in either half of the world
  const own = Math.min(hoursAhead(viewer, Date.UTC(2026, 0, 15)), hoursAhead(viewer, Date.UTC(2026, 6, 15)))
  if (own === off && viewer.includes('/') && !viewer.startsWith('Etc/')) return viewer
  const american = (lat > 24 && lat < 49.5 && lon > -125 && lon < -66) || (lat > 51 && lon < -130) || (lat > 18 && lat < 23 && lon < -154 && lon > -161)
  if (american && US[off]) return US[off]
  // Etc/GMT is signed the other way round from everything else, which is a real and famous trap
  return off === 0 ? 'Etc/GMT' : `Etc/GMT${off > 0 ? '-' : '+'}${Math.abs(off)}`
}
