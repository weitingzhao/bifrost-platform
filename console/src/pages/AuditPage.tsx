import { useMemo } from 'react'
import { Button } from '@bifrost/ui'
import type { AuditRecord } from '@/api/auditTypes'
import { AuditRecordsPanel } from '@/components/AuditRecordsPanel'
import { OpsVerdictStrip } from '@/components/layout/OpsVerdictStrip'
import {
  ACTUATION_CATEGORY_OPTIONS,
  actuationCategory,
  actuationCategoryLabel,
  type ActuationCategory,
} from '@/lib/audit/actuationCatalog'
import { downloadAuditJson } from '@/lib/audit/downloadAuditJson'
import { SectionRefreshButton } from '@/components/layout/SectionRefreshButton'
import { useIsFetching, useQueryClient } from '@tanstack/react-query'
import { STATE_WORD, TAG_VARIANT, reachTag } from '@/lib/shell/stateWords'

interface AuditPageProps {
  records: AuditRecord[]
  isLoading: boolean
}

function relativeTime(isoDate: string): string {
  const diff = Date.now() - new Date(isoDate).getTime()
  const mins = Math.floor(diff / 60_000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  return `${Math.floor(hrs / 24)}d ago`
}

function categoryBreakdown(records: AuditRecord[]): string {
  const counts = new Map<string, number>()
  for (const r of records) {
    const cat = actuationCategory(r.action)
    counts.set(cat, (counts.get(cat) ?? 0) + 1)
  }
  const parts = ACTUATION_CATEGORY_OPTIONS.filter(
    (o): o is { id: Exclude<ActuationCategory, 'all'>; label: string } => o.id !== 'all',
  )
    .map(o => {
      const n = counts.get(o.id) ?? 0
      if (n === 0) return null
      return `${n} ${actuationCategoryLabel(o.id)}`
    })
    .filter(Boolean)
  return parts.length > 0 ? parts.join(' · ') : 'no category mix'
}

export function AuditPage({ records, isLoading }: AuditPageProps) {
  const latestIso = useMemo(() => {
    if (records.length === 0) return null
    let best = records[0]!.at
    for (const r of records) {
      if (r.at > best) best = r.at
    }
    return best
  }, [records])

  const errorCount = useMemo(
    () =>
      records.filter(r => {
        const s = r.status.toLowerCase()
        return s === 'error' || s === 'failed'
      }).length,
    [records],
  )

  const breakdown = useMemo(() => categoryBreakdown(records), [records])
  const qc = useQueryClient()
  const auditFetching = useIsFetching({ queryKey: ['platform', 'audit'] }) > 0

  // The tag is one of the engine's seven words (Console's stateWords); the count goes in the sentence beside it.
  const verdict = isLoading
    ? reachTag('unknown', true)
    : records.length === 0
      ? { lamp: 'unknown' as const, tagLabel: STATE_WORD.info, tagVariant: TAG_VARIANT.info }
      : reachTag(errorCount > 0 ? 'degraded' : 'ok')

  return (
    <div className="flex w-full min-w-0 flex-col gap-4">
      <OpsVerdictStrip
        ariaLabel="Actuation history verdict"
        title="ACTUATION HISTORY"
        lamp={verdict.lamp}
        tagLabel={verdict.tagLabel}
        tagVariant={verdict.tagVariant}
        summary={
          isLoading
            ? 'Loading actuation records…'
            : records.length === 0
              ? 'No actuation records in the current window.'
              : `${errorCount > 0 ? `${errorCount} failed · ` : ''}${records.length} record${records.length === 1 ? '' : 's'} · most recent ${
                  latestIso != null ? relativeTime(latestIso) : '—'
                }`
        }
        // One header for the page: Refresh sits beside Download JSON, the table below carries no header of its own.
        actions={<div className="flex items-center gap-2">
          <SectionRefreshButton
            isFetching={auditFetching || isLoading}
            onClick={() => void qc.invalidateQueries({ queryKey: ['platform', 'audit'] })}
          />
          <Button
            size="sm"
            variant="outline"
            className="shrink-0"
            disabled={isLoading || records.length === 0}
            onClick={() => downloadAuditJson(records)}
          >
            Download JSON
          </Button>
        </div>}
        meta={!isLoading && records.length > 0 ? <span>{breakdown}</span> : undefined}
      />

      <AuditRecordsPanel records={records} isLoading={isLoading} ledger showRefresh={false} />
    </div>
  )
}
