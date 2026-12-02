/**
 * An absolute time as people read it: in the viewer's own time zone with its abbreviation, "Dec 2, 1:12 PM CST".
 * The zone is the browser's (Intl), never written here; `timeZone` exists for tests. A missing, unparsable or Go zero
 * time is "—". Put the full ISO value in the element's title (`instantTitle`).
 */
export function localInstant(iso: string | undefined, timeZone?: string): string {
  if (iso == null || iso === '' || iso.startsWith('0001-')) return '—'
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return '—'
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short', timeZone })
    .format(new Date(t)).replace(/\u202f/g, ' ')
}

/** The exact instant for a hover: the ISO value as the server sent it, or nothing. */
export function instantTitle(iso: string | undefined): string | undefined {
  return iso == null || iso === '' || iso.startsWith('0001-') ? undefined : iso
}

/**
 * The same instant in the viewer's zone, written so that ordering the text orders the time: "2026-12-02 13:12 CST".
 * For tables that sort by their displayed values (the Ledger), where "Dec 2, 1:12 PM" would sort by month name and AM/PM.
 */
export function localInstantSortable(iso: string | undefined, timeZone?: string): string {
  if (iso == null || iso === '' || iso.startsWith('0001-')) return '—'
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return '—'
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short', timeZone,
  }).formatToParts(new Date(t)).map(p => [p.type, p.value]))
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute} ${parts.timeZoneName}`
}
