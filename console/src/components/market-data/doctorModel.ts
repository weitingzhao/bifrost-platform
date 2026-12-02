import { statusOfWord } from '@bifrost/ui/city/world'
import { TAG_VARIANT, type TagVariant } from '@/lib/shell/stateWords'
import type {
  DoctorFinding,
  DoctorFix,
  DoctorReport,
  DoctorResponse,
  DoctorSeverity,
  DoctorVerdict,
} from '@/api/marketDataDoctor'
import { isDoctorComputing } from '@/api/marketDataDoctor'

/** The platform API as this console reaches it (the console serves /api). */
const apiBase = () => (typeof window !== 'undefined' ? window.location.origin : '')

// A boundary reads after everything actionable and before the plain passes:
// nothing to do about it, but it says why a number looks the way it does.
const SEVERITY_ORDER: Record<DoctorSeverity, number> = { crit: 0, warn: 1, boundary: 2, ok: 3 }

export function sortFindings(findings: readonly DoctorFinding[]): DoctorFinding[] {
  return [...findings].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity])
}

/**
 * The doctor's own words (crit / warn / boundary / ok; critical / degraded / healthy) read through the engine's
 * statusOfWord: the Console keeps no table of its own. boundary stays slate, not green: a derived
 * index level is not a vendor close, and painting it as a pass is the claim that severity exists to stop.
 */
export function severityVariant(sev: DoctorSeverity): TagVariant {
  return TAG_VARIANT[statusOfWord(sev)]
}

export function verdictVariant(verdict: DoctorVerdict | null | undefined): TagVariant {
  return TAG_VARIANT[statusOfWord(verdict)]
}

/** Human line for a prescription: what the button will do. */
export function describeFix(fix: DoctorFix | null | undefined): string {
  if (fix == null) return '—'
  if (fix.action === 'enqueue-slot') {
    return `Enqueue ${fix.slot ?? '?'}${fix.date != null ? ` for ${fix.date}` : ''}${fix.force ? ' (force)' : ''}`
  }
  if (fix.action === 'enqueue') {
    // One job kind rather than a whole slot. `payloads` is the same thing for a
    // named set: the degraded-chain repair refetches the underlyings that came
    // back wrong, and re-running their slot to reach them would enqueue all 662.
    const bodies = fix.payloads ?? (fix.payload != null ? [fix.payload] : [])
    const named = bodies
      .map(b => b.underlying ?? b.symbol)
      .filter((s): s is string => typeof s === 'string')
    const date = bodies.map(b => b.date ?? b.trade_date).find(d => typeof d === 'string')
    const what =
      named.length === 0
        ? `1 ${fix.kind ?? '?'} job`
        : `${fix.kind ?? '?'} for ${named.slice(0, 6).join(', ')}${named.length > 6 ? ` +${named.length - 6}` : ''}`
    return `Enqueue ${what}${typeof date === 'string' ? ` for ${date}` : ''}`
  }
  if (fix.action === 'retry-jobs') return `Retry ${fix.job_ids?.length ?? 0} ${fix.kind ?? ''} job(s)`
  if (fix.action === 'rollout-restart') return `Restart ${fix.deployment ?? 'deployment'} (kubectl / agent)`
  if (fix.action === 'check-vendor-key') return 'Check the Polygon API key / plan (manual)'
  return fix.action
}

export function formatValue(v: unknown): string {
  if (v == null) return '—'
  if (typeof v === 'object') {
    return Object.entries(v as Record<string, unknown>)
      .map(([k, x]) => `${k}=${String(x)}`)
      .join(' ')
  }
  return String(v)
}

export function autoFixableIds(report: DoctorReport | null | undefined): string[] {
  if (report == null) return []
  return report.findings.filter(f => f.auto_fixable && f.fix != null).map(f => f.id)
}

/**
 * What an agent needs to act, not just to read: the findings, the exact tool
 * calls that execute the prescriptions, and the recheck loop. Pasted into any
 * Claude / Cursor session with the bifrost-platform MCP server attached.
 */
export function buildDoctorAgentReport(report: DoctorReport): string {
  const bad = sortFindings(
    report.findings.filter(f => f.severity === 'crit' || f.severity === 'warn'),
  )
  const boundaries = sortFindings(report.findings.filter(f => f.severity === 'boundary'))
  const lines: string[] = [
    '# Massive (Market Data) Plugin — doctor report',
    '',
    `Session: ${report.session}${report.session_is_today ? ' (today, EOD window passed)' : ' (last completed)'}`,
    `Verdict: ${report.verdict} — ${report.summary}`,
    `EOD data (gates the Research dbt batch): ${report.eod_critical?.verdict ?? 'unknown'} — ${report.eod_critical?.detail ?? 'not reported'}`,
    `Generated: ${report.generated_at}`,
    `Universe: watchlist ${report.universe?.watchlist ?? '—'} · underlyings ${report.universe?.underlyings ?? '—'} · optionable ${report.universe?.optionable ?? '—'}`,
    '',
    '## Findings (actionable)',
  ]
  if (bad.length === 0) {
    lines.push('- none')
  }
  for (const f of bad) {
    lines.push(
      `- [${f.severity}] ${f.title} (${f.id}) — expected ${formatValue(f.expected)}, actual ${formatValue(f.actual)}. ${f.detail}`,
    )
    if (f.missing_sample != null && f.missing_sample.length > 0) {
      lines.push(`  missing: ${f.missing_sample.join(', ')}`)
    }
    lines.push(`  fix: ${describeFix(f.fix)}${f.auto_fixable ? ' [auto]' : ' [manual]'}`)
  }
  // Listed, never mixed into the actionable set: an agent that sees a boundary
  // under "findings" will try to fix what the vendor will not sell us.
  if (boundaries.length > 0) {
    lines.push('', '## Boundaries (no action available — do not try to fix these)')
    for (const f of boundaries) {
      lines.push(`- ${f.title} (${f.id}) — ${f.detail}`)
    }
  }
  lines.push('', '## Prescriptions the plugin can execute')
  if (report.prescriptions.length === 0) {
    lines.push('- none — nothing to enqueue; remaining findings need a human or the cluster')
  }
  for (const p of report.prescriptions) {
    lines.push(`- ${describeFix(p)} ← ${p.finding_ids.join(', ')}`)
  }
  lines.push(
    '',
    '## How to act (bifrost-platform MCP)',
    '1. `market_data_heal` with `{"dry_run": true}` — preview.',
    '2. `market_data_heal` with `{"dry_run": false}` (or `finding_ids: [...]` for a subset) — enqueues the exact slot for the exact session.',
    '3. Wait for the queue to drain (`get_market_data_plugin_status`), then `market_data_doctor` again; healthy = done.',
    '4. Not auto-fixable: worker unreachable → `rollout_restart_deployment` for that Deployment only; vendor 401/403 → rotate the Polygon key (Owner).',
    '',
    `Without MCP: \`curl -s ${apiBase()}/api/v1/plugins/market-data/api/market/doctor\` and`,
    `\`curl -s -X POST -H "Authorization: Bearer $PLATFORM_OPERATOR_TOKEN" -H "Content-Type: application/json" -d '{"dry_run":false}' ${apiBase()}/api/v1/plugins/market-data/api/market/doctor/heal\``,
    '',
    'Observe and data surfaces only: never scale daemon, never touch live trading.',
  )
  return lines.join('\n')
}

/**
 * Split what the doctor answered into the report to render and the computing flag (TD-165).
 * The computing stub has no universe or verdict: the panel says "computing" and asks again.
 */
export function doctorPanelState(data: DoctorResponse | null | undefined): {
  report: DoctorReport | null
  computing: boolean
} {
  if (data == null) return { report: null, computing: false }
  if (isDoctorComputing(data)) return { report: null, computing: true }
  return { report: data, computing: false }
}
