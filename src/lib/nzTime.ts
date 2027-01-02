// Converts an NZ calendar date ("YYYY-MM-DD", the date a person picked in a
// date-range filter, meaning "midnight at the start of this day in NZ") into
// the UTC instant that actually IS midnight in New Zealand on that date.
//
// Without this, code that does `.gte('raised_at', '2027-01-01')` against a
// `timestamp with time zone` column is really asking for
// ">= 2027-01-01T00:00:00 UTC", which is 11am-1pm on 1 Jan *NZ time*
// (depending on whether NZDT or NZST is in effect) - so anything raised
// during the first half of the NZ day gets silently counted as the
// PREVIOUS day/month instead. This is what let an item raised in the
// morning NZ time land in the wrong month's report.
//
// No timezone library dependency - uses Intl's IANA tz database (built
// into Node/V8) to read New Zealand's actual UTC offset for the date in
// question, which also means it's correct across the NZDT/NZST daylight
// saving change automatically.
function nzOffsetMinutesAt(approxUtc: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Pacific/Auckland',
    timeZoneName: 'longOffset',
  }).formatToParts(approxUtc)
  const raw = parts.find((p) => p.type === 'timeZoneName')?.value ?? 'GMT+13:00'
  const m = raw.match(/GMT([+-])(\d{1,2}):?(\d{2})?/)
  if (!m) return 13 * 60
  const sign = m[1] === '-' ? -1 : 1
  const hours = parseInt(m[2], 10)
  const mins = m[3] ? parseInt(m[3], 10) : 0
  return sign * (hours * 60 + mins)
}

/** UTC ISO instant for midnight at the start of `dateStr` in NZ time. */
export function nzMidnightUtcIso(dateStr: string): string {
  // Use midday UTC on the same calendar date as a stand-in just to look up
  // which NZ offset is in effect around then (NZDT/NZST transitions happen
  // overnight NZ time, nowhere near this instant, so this is always safe).
  const offsetMin = nzOffsetMinutesAt(new Date(`${dateStr}T12:00:00Z`))
  const utcMillisIfNoOffset = Date.parse(`${dateStr}T00:00:00Z`)
  return new Date(utcMillisIfNoOffset - offsetMin * 60_000).toISOString()
}
