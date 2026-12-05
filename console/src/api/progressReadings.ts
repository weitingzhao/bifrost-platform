import { authedFetch } from '@/api/client'
import { readThroughEngine } from '@/api/engineGroupRead'

/*
 * Two progress readings of the evaluation readout (GET /api/v1/readings/evaluation), the system's numbers beside a
 * line's own statement:
 *   law_landing_by_domain      the share of the law's clauses that domain carries out (labels.domain), from the map;
 *   lane_last_commit_age_days  days since a lane's (a Work id's) last landed commit (labels.lane).
 * When a lane is stopped the readout says so in the row's note ("stopped: …"); the cut is the platform's
 * (laneStoppedAfter, api/internal/evalreadings/progress.go), carried in the definition's rule. The page sets no cut.
 */
export const PROGRESS_READING_NAMES = ['law_landing_by_domain', 'lane_last_commit_age_days'] as const

type Row = { name: string; labels?: Record<string, string>; value: number | null; unit?: string; note?: string; definition?: { rule?: string } }

export type Landing = { ratio: number | null; note?: string }
export type LaneAge = { days: number | null; stopped: boolean; note?: string }
export type ProgressReadings = {
  landing: ReadonlyMap<string, Landing>
  lanes: ReadonlyMap<string, LaneAge>
  /** The readout's own words for when a lane counts as stopped (its definition rule). */
  laneRule?: string
}

/** The platform marks a stopped lane in the row's note; nothing here measures days against a number. */
const stoppedByPlatform = (note?: string): boolean => /^stopped:/.test(note ?? '')

export function progressReadingsOf(rows: readonly Row[]): ProgressReadings {
  const landing = new Map<string, Landing>()
  const lanes = new Map<string, LaneAge>()
  let laneRule: string | undefined
  for (const r of rows) {
    if (r.name === 'law_landing_by_domain' && r.labels?.domain) landing.set(r.labels.domain, { ratio: r.value, note: r.note })
    if (r.name === 'lane_last_commit_age_days') {
      laneRule ??= r.definition?.rule
      if (r.labels?.lane) lanes.set(r.labels.lane, { days: r.value, stopped: stoppedByPlatform(r.note), note: r.note })
    }
  }
  return { landing, lanes, laneRule }
}

export async function fetchProgressReadings(signal?: AbortSignal): Promise<ProgressReadings> {
  const params = { days: '1', name: PROGRESS_READING_NAMES.join(',') }
  const body = await readThroughEngine('bus', 'evaluation', params, async () =>
    await (await authedFetch('progress readings', `/api/v1/readings/evaluation?${new URLSearchParams(params)}`, signal ? { signal } : {})).json() as { readings?: Row[] }, signal)
  return progressReadingsOf(body.readings ?? [])
}

/** The domain's law landing as one phrase; "not measured" where the readout has no row or no value. */
export function landingText(p: ProgressReadings | undefined, domain: string | null | undefined): string {
  if (!domain) return 'law landing: no domain for this seat in the roster'
  const l = p?.landing.get(domain)
  if (!l || l.ratio == null) return `law landing (${domain}): not measured`
  // The denominator, from the readout's own note ("landed 5, unlanded 3"); a bare percent only when the note has none.
  const m = /landed (\d+), unlanded (\d+)/.exec(l.note ?? '')
  const pct = `${Math.round(l.ratio * 100)}%`
  return m ? `law landing (${domain}) landed ${m[1]} of ${Number(m[1]) + Number(m[2])} · ${pct}` : `law landing (${domain}) ${pct}`
}

/** The line's lanes with the readout's age, most recent first; a lane the readout does not list (not measured) last. */
export function lanesOf(p: ProgressReadings | undefined, work: readonly string[]): { lane: string; age: LaneAge | null }[] {
  const days = (a: LaneAge | null) => (a == null || a.days == null ? Number.POSITIVE_INFINITY : a.days)
  return [...new Set(work)]
    .map(lane => ({ lane, age: p?.lanes.get(lane) ?? null }))
    .sort((a, b) => days(a.age) - days(b.age))
}

/** The lanes the platform calls stopped, and the oldest of them: shown as a count beside the moving ones, never hidden. */
export function stalledOf(lanes: readonly { lane: string; age: LaneAge | null }[]): { n: number; oldest: LaneAge | null } {
  const stopped = lanes.filter(l => l.age?.stopped)
  const oldest = stopped.reduce<LaneAge | null>((o, l) => (o == null || (l.age?.days ?? 0) > (o.days ?? 0) ? l.age : o), null)
  return { n: stopped.length, oldest }
}

/** "2.5 d", or "not measured". */
export const ageText = (a: LaneAge | null): string => (a == null || a.days == null ? 'not measured' : `${a.days < 10 ? a.days.toFixed(1) : Math.round(a.days)} d`)
