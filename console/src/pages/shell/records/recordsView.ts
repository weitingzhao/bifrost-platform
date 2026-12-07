/* Records' Decided section: what its head says and how much of the list it shows (layout rules v0). */

/** How many closed requests show before "Show N more" (layout rules v0: a long list opens on request). */
export const DECIDED_SHOWN = 20

/** The closed requests counted by how they ended, most first: "12 approved · 3 rejected". */
export function decidedSummary(statuses: readonly (string | undefined)[]): string {
  const by = new Map<string, number>()
  for (const s of statuses) by.set(s || 'unknown', (by.get(s || 'unknown') ?? 0) + 1)
  return [...by].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([s, n]) => `${n} ${s}`).join(' · ')
}
