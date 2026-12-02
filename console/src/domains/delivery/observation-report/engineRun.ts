import { queryOptions } from '@tanstack/react-query'
import { engineQueryKey, engineUnreachableText, readEngine } from '@/api/engine'
import type { ObservationReport } from '@bifrost/ui/city/observationReport'

/*
 * Reports read from the UI engine (/engine/v1/report): a pipeline's retained runs, one run's record and tasks, one
 * run's log tail. The engine reads the platform with the viewer's token and serves the ObservationReport itself
 * (bifrost-engine src/report.ts); the Console projects nothing. Where the engine is down or absent the view says so.
 */

/** What /engine/v1/report reads: a pipeline's retained runs, one run's record, or one run's log tail. */
export type EngineReportQuery =
  | { kind: 'pipeline'; pipeline: string }
  | { kind: 'run'; pipeline: string; run: string }
  | { kind: 'logs'; run: string }

export const ENGINE_REPORT = '/engine/v1/report'

/**
 * The engine's report, through the shell's one engine read (api/engine.ts, step 0). An engine that cannot be read
 * says "UI engine not reached" and why; one that read and got nothing says which read failed (its own evidence). Never a
 * quiet fall back to the platform.
 */
export async function fetchEngineReport(query: EngineReportQuery, signal?: AbortSignal): Promise<ObservationReport> {
  const answer = await readEngine<ObservationReport>(ENGINE_REPORT, { query: query as Record<string, string>, signal })
  if (!answer.reached) throw new Error(engineUnreachableText(answer))
  if (answer.data == null) {
    const why = answer.evidence.map(e => `${e.source}: ${e.outcome}${e.detail ? ` (${e.detail})` : ''}`).join('; ')
    throw new Error(`Engine report: no report; ${why || 'the engine gave no evidence'}`)
  }
  return answer.data
}

export function engineReportOptions(query: EngineReportQuery, enabled = true) {
  const ready = query.kind === 'logs' ? !!query.run : query.kind === 'run' ? !!query.pipeline && !!query.run : !!query.pipeline
  return queryOptions({ queryKey: engineQueryKey(ENGINE_REPORT, query as Record<string, string>),
    queryFn: ({ signal }) => fetchEngineReport(query, signal), enabled: enabled && ready,
    staleTime: 30_000, refetchInterval: query.kind === 'logs' ? false : 30_000, retry: false })
}

export const engineRunReportOptions = (pipeline: string, run: string, enabled = true) =>
  engineReportOptions({ kind: 'run', pipeline, run }, enabled)
