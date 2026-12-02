import type { Block, Tone } from '@bifrost/ui/city/cards'
import { instantTitle, operatorSortable } from '@/lib/shell/operatorClock'
import type { AuditRecord } from '@/api/auditTypes'
import {
  actuationCategory,
  actuationCategoryLabel,
  actuationOrigin,
  actuationOriginLabel,
  formatMigrateWaveAuditLabel,
  isMigrateWaveAudit,
} from '@/lib/audit/actuationCatalog'

export function relativeTime(isoDate: string): string {
  const diff = Date.now() - new Date(isoDate).getTime()
  const mins = Math.floor(diff / 60_000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  const days = Math.floor(hrs / 24)
  return `${days}d ago`
}

export function actionLabel(record: AuditRecord): string {
  if (isMigrateWaveAudit(record)) return formatMigrateWaveAuditLabel(record)
  return record.action
}

/**
 * The audit status in the Ops words. The list is the statuses PROD's 500 kept records carried on 2026-11-23
 * (waiting 257, ok 63, wait 48, approved 27, …); a status not listed here stays unknown, never an unchecked ok.
 */
const STATUS_TONE: Record<string, Tone> = {
  ok: 'ok', success: 'ok', executed: 'ok', delivered: 'ok', released: 'ok', approved: 'ok', accepted: 'ok', answered: 'ok',
  waiting: 'pending', wait: 'pending', pending: 'pending', open: 'pending', started: 'pending', running: 'pending', full_ci_started: 'pending',
  error: 'fail', failed: 'fail',
  refused: 'boundary', 'not covered': 'boundary',
  noop: 'info',
}
export function auditStatusTone(status: string): Tone {
  return STATUS_TONE[status.toLowerCase()] ?? 'unknown'
}

/** The detail cell shows its start; the whole detail is in its hover and under the table when the row is selected. */
const DETAIL_CELL_CHARS = 80
/** Keys that say what happened, read first when a detail is a JSON object. */
const DETAIL_KEYS_FIRST = ['why', 'reason', 'error', 'message', 'verdict', 'outcome', 'action', 'what']

/**
 * A detail as one readable line: a JSON object becomes `key value · key value` over its plain values (the keys that
 * say what happened first; nested objects left to the full detail); anything else is its text with spaces folded.
 */
export function detailSummary(detail: string): string {
  const text = detail.replace(/\s+/g, ' ').trim()
  if (!text.startsWith('{')) return text
  let parsed: unknown
  try { parsed = JSON.parse(detail) } catch { return text }
  if (parsed == null || typeof parsed !== 'object' || Array.isArray(parsed)) return text
  const plain = Object.entries(parsed as Record<string, unknown>)
    .filter(([, v]) => v != null && v !== '' && (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'))
  const rank = (k: string) => { const i = DETAIL_KEYS_FIRST.indexOf(k); return i < 0 ? DETAIL_KEYS_FIRST.length : i }
  plain.sort(([a], [b]) => rank(a) - rank(b))
  const line = plain.map(([k, v]) => `${k.replace(/_/g, ' ')} ${String(v).replace(/\s+/g, ' ')}`).join(' · ')
  return line || text
}
/**
 * `2026-11-23 13:17:47 CST`: the operator's clock in one width, so sorting the text sorts the time (the Ledger sorts by
 * displayed text; this moves to the shared form once it takes a per-column sort key). Unreadable: as given.
 */
function secondsOnClock(iso: string): string {
  return Number.isNaN(Date.parse(iso)) ? iso : operatorSortable(iso, { seconds: true })
}

/**
 * The status cell says the seven-word tone first and the record's own status after it ("pending · waiting"):
 * a tag shows the engine's word, what exactly is meant goes beside it.
 */
export function statusCell(status: string): { text: string; tone: Tone; title: string } {
  const tone = auditStatusTone(status)
  return { text: tone === status.toLowerCase() ? tone : `${tone} · ${status}`, tone, title: status }
}

type LedgerTable = Extract<Block, { kind: 'table' }>
/** Records → Audit as one Ledger table: the same columns as the dense table, one row per kept record. */
export function auditLedgerTable(records: AuditRecord[]): LedgerTable {
  return {
    kind: 'table',
    head: ['Time', 'Category', 'Origin', 'Actor', 'Action', 'Target', 'Status', 'Detail'].map(label => ({ label })),
    rows: records.map(record => {
      const detail = (record.detail ?? '').replace(/\s+/g, ' ').trim()
      const summary = detail ? detailSummary(record.detail ?? '') : ''
      const short = summary.length > DETAIL_CELL_CHARS ? `${summary.slice(0, DETAIL_CELL_CHARS)}…` : summary
      return {
        key: record.id,
        // CardView makes a row selectable only through `open`; it carries the same id as the key.
        open: record.id,
        title: instantTitle(record.at) ?? record.at,
        cells: [
          { text: secondsOnClock(record.at), title: relativeTime(record.at) },
          actuationCategoryLabel(actuationCategory(record.action)),
          actuationOriginLabel(actuationOrigin(record)),
          record.actor,
          actionLabel(record),
          record.target,
          statusCell(record.status),
          detail ? { text: short, title: detail } : '—',
        ],
      }
    }),
    empty: 'No actuation records match',
  }
}
