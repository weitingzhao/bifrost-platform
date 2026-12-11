/*
 * A duration in seconds as the CI pages write it. Kept apart from ciViewModel with no imports, so the brief's
 * approvals block (pages/brief/approvalsBlocks.ts, loaded by get_brief through tsx, which does not know the `@/`
 * alias) can read the approvals model without the CI page's view model.
 */

/** 215 → "3m 35s". */
export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const rest = s % 60
  if (h > 0) return `${h}h ${m}m ${rest}s`
  if (m > 0) return `${m}m ${rest}s`
  return `${rest}s`
}
