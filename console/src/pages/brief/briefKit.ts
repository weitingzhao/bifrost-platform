/*
 * The small helpers block files share (Brief spec 3b): one copy each, not one per file.
 */

/** A day as the brief writes it, in Chicago time: "Dec 8". */
export const CT_DAY = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric' })

/** The text cut to n characters, an ellipsis last when cut; counts characters, so an emoji is never split. */
export function clip(t: string, n: number): string {
  const c = [...t]
  return c.length > n ? `${c.slice(0, n - 1).join('')}…` : t
}

/** A value as it goes into an address. */
export const enc = encodeURIComponent
