import { authedFetch } from '@/api/client'
import { readThroughEngine } from '@/api/engineGroupRead'

/*
 * The evaluation readout's per-line readings (GET /api/v1/readings/evaluation; definitions in the audit line's
 * spec-line-scorecard-readings v2), labelled by domain: CI landing ratio, the Owner's median wait, and how often the
 * Owner was asked. Each number and its note are the readout's; the page computes none. A domain the readout has no row
 * for is "not measured".
 */
export const LINE_READING_NAMES = ['line_ci_success_ratio', 'line_owner_wait_p50_seconds', 'line_owner_asks'] as const
export const LINE_READING_DAYS = 7

type Row = { name: string; labels?: Record<string, string>; value: number | null; unit?: string; note?: string; status?: string }
export type LineReading = { value: number | null; unit?: string; note?: string }
export type LineReadings = ReadonlyMap<string, Partial<Record<(typeof LINE_READING_NAMES)[number], LineReading>>>

export function lineReadingsOf(rows: readonly Row[]): LineReadings {
  const out = new Map<string, Partial<Record<string, LineReading>>>()
  for (const r of rows) {
    const domain = r.labels?.domain
    if (!domain || !(LINE_READING_NAMES as readonly string[]).includes(r.name)) continue
    const held = out.get(domain) ?? {}
    held[r.name] = { value: r.value, unit: r.unit, note: r.note }
    out.set(domain, held)
  }
  return out
}

export async function fetchLineReadings(signal?: AbortSignal): Promise<LineReadings> {
  const params = { days: String(LINE_READING_DAYS), name: LINE_READING_NAMES.join(',') }
  const body = await readThroughEngine('bus', 'evaluation', params, async () =>
    await (await authedFetch('line readings', `/api/v1/readings/evaluation?${new URLSearchParams(params)}`, signal ? { signal } : {})).json() as { readings?: Row[] }, signal)
  return lineReadingsOf(body.readings ?? [])
}

/** One line of what the readout says about a domain, its own notes kept (a "split is unreliable" note shows). */
export function lineReadingText(r: LineReadings | undefined, domain: string | null | undefined): string {
  if (r == null) return 'reading…'
  if (!domain) return 'no domain for this seat in the roster: not measured'
  const d = r.get(domain)
  if (!d) return 'not measured'
  const parts: string[] = []
  const ci = d.line_ci_success_ratio
  if (ci) parts.push(ci.value == null ? 'CI landing: not measured' : `CI landing ${Math.round(ci.value * 100)}%${ci.note ? ` (${ci.note.split(';')[0]})` : ''}`)
  const wait = d.line_owner_wait_p50_seconds
  if (wait) parts.push(wait.value == null ? `Owner wait: ${wait.note?.split(';')[0] || 'not measured'}` : `Owner wait p50 ${Math.round(wait.value / 60)} min`)
  const asks = d.line_owner_asks
  if (asks) parts.push(`asked the Owner ${asks.value ?? '?'}×${asks.note?.includes('unreliable') ? ' (split by domain unreliable)' : ''}`)
  return parts.length ? parts.join(' · ') : 'not measured'
}
