/* How a share of something is said. */
export type Share = { good: number; of: number }
export function shareText(g: Share): string {
  const p = g.of ? (g.good / g.of) * 100 : 100
  return `${Math.min(100, Math.floor(p + 1e-9))}%`
}
/** Where it came from: up or down from what it was. */
export function movedText(g: Share & { was?: (Share & { since: string }) | null | undefined }): { text: string; dir: 'up' | 'down' | 'none' } | null {
  if (g.was === undefined) return null
  if (!g.was) return { text: 'no earlier value kept yet', dir: 'none' }
  const up = g.good / (g.of || 1) >= g.was.good / (g.was.of || 1)
  // Two shares that round alike say nothing: the counts then.
  const from = g.was.of !== g.of && shareText(g.was) === shareText(g) ? `${g.was.good} of ${g.was.of} → ${g.good} of ${g.of}` : g.was.of === g.of ? `${g.was.good} → ${g.good}` : `${shareText(g.was)} → ${shareText(g)}`
  return { text: `${from} since ${g.was.since}`, dir: up ? 'up' : 'down' }
}
