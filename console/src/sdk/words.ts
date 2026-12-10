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

const said = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 1 })
const TIME: Record<string, number> = { ms: 0.001, seconds: 1, s: 1, minutes: 60, hours: 3600, days: 86_400 }
const CLOCK: readonly [number, string, string][] = [[2 * 86_400, 'days', 'day'], [5400, 'hours', 'hour'], [90, 'min', 'min'], [1, 's', 's'], [0, 'ms', 'ms']]
const PER: Record<string, number> = { days: 86_400, hours: 3600, min: 60, s: 1, ms: 0.001 }
/** A number and its unit as a person says them: 209 seconds is 3.5 min. */
export function amount(n: number, unit = ''): { value: string; unit: string } {
  if (unit in TIME && n !== 0) {
    const s = n * TIME[unit]!, [, many, one] = CLOCK.find(([least]) => Math.abs(s) >= least)!, value = said(s / PER[many]!)
    return { value, unit: value === '1' ? one : many }
  }
  if (unit === 'bytes') { const i = Math.min(4, Math.max(0, Math.floor(Math.log10(Math.max(1, Math.abs(n))) / 3))); return { value: said(n / 1000 ** i), unit: ['bytes', 'KB', 'MB', 'GB', 'TB'][i]! } }
  return unit === '%' ? { value: `${said(n)}%`, unit: '' } : { value: said(n), unit }
}
export const inAmount = (n: number, unit = ''): string => { const a = amount(n, unit); return `${a.value}${a.unit ? ` ${a.unit}` : ''}` }
