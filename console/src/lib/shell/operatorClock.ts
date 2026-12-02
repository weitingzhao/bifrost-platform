/**
 * The operator's clock: every absolute time on the Console reads America/Chicago with the zone's own abbreviation,
 * whatever zone the browser or the process is in; the exact ISO value goes in the hover (`instantTitle`). Relative
 * times ("2h ago") are not this module's.
 */
export const OPERATOR_ZONE = 'America/Chicago'

type At = string | number | Date

const parse = (at: At): Date => (at instanceof Date ? at : new Date(at))

/**
 * `Dec 2, 09:40:00 CST` (or without seconds: `Dec 2, 09:40 CST`): month, day, 24-hour time and the zone's own
 * abbreviation, so daylight saving reads itself. An unreadable time comes back as given; none is empty.
 */
export function operatorTime(at: At | null | undefined, opts: { seconds?: boolean } = {}): string {
  if (at == null || at === '') return ''
  const t = parse(at)
  if (Number.isNaN(t.getTime())) return String(at)
  return t.toLocaleString('en-US', {
    timeZone: OPERATOR_ZONE, month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
    ...(opts.seconds ? { second: '2-digit' } : {}), hour12: false, timeZoneName: 'short',
  })
}

const missing = (iso: string | undefined) => iso == null || iso === '' || iso.startsWith('0001-') || !Number.isFinite(Date.parse(iso))

/** A recorded instant for a table or a sentence: `operatorTime`, or "—" for a missing, unparsable or Go zero time. */
export function operatorInstant(iso: string | undefined, opts: { seconds?: boolean } = {}): string {
  return missing(iso) ? '—' : operatorTime(iso, opts)
}

/** The exact instant for a hover: the ISO value as the server sent it, or nothing. */
export function instantTitle(iso: string | undefined): string | undefined {
  return iso == null || iso === '' || iso.startsWith('0001-') ? undefined : iso
}

/**
 * The same clock written so that ordering the text orders the time: "2026-12-02 13:12 CST". Only for tables that can
 * sort by nothing but their displayed text.
 */
export function operatorSortable(iso: string | undefined, opts: { seconds?: boolean } = {}): string {
  if (missing(iso)) return '—'
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: OPERATOR_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    ...(opts.seconds ? { second: '2-digit' } : {}), hourCycle: 'h23', timeZoneName: 'short',
  }).formatToParts(new Date(iso!)).map(p => [p.type, p.value]))
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}${opts.seconds ? `:${parts.second}` : ''} ${parts.timeZoneName}`
}
