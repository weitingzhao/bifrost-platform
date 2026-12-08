import { describe, expect, it } from 'vitest'
import type { TelemetryMetricResult } from '@/api/clusterTypes'
import { UI_BLOCKS } from '../blockRegistry'
import { parseBriefHash } from '../briefSpec'
import { briefPlan, readBriefSources } from '../briefText'
import type { BriefSources } from '../briefCells'
import { COMPUTE_LINE, computeBlock, computeReadingsPath } from '../computeBlocks'

/*
 * 2026-12-07, the compute report line's spec compute-conclusion-spec (side-session notes of the UI chief of staff):
 * the compute conclusion reads only the compute readings, says not measured where a reading is missing (never 0), and
 * names each number's reading id. These cases hold those three and the main number's rule (GuestLoad is information
 * only, the reading's own note).
 */

const metric = (id: string, unit: string, points: { labels?: Record<string, string>; value: number }[], status: TelemetryMetricResult['status'] = 'ok'): TelemetryMetricResult =>
  ({ id, title: id, unit, status, points: points.map(p => ({ labels: p.labels ?? {}, value: p.value })) }) as TelemetryMetricResult

const ALL: TelemetryMetricResult[] = [
  metric('compute_pain_lines_now', 'alerts', [{ labels: { alertname: 'ComputePainDiskFlush' }, value: 1 }, { labels: { alertname: 'ComputePainGuestLoad' }, value: 1 }]),
  metric('compute_pods_pending_avg', 'pods', [{ value: 0.4 }]),
  metric('compute_guests_on_protected_now', 'guests', [{ labels: { node: 'db-1' }, value: 2 }]),
  metric('compute_nodes_without_home_now', 'list', [{ labels: { node: 'gpu-server' }, value: 1 }]),
  metric('compute_cpu_headroom_cores', 'cores', [{ labels: { nodename: 'n1' }, value: 6 }, { labels: { nodename: 'n2' }, value: 1.5 }]),
  metric('compute_memory_headroom_gib', 'GiB', [{ labels: { nodename: 'n1' }, value: 20 }]),
  metric('compute_disk_write_ms_p99', 'ms', [{ labels: { nodename: 'n1' }, value: 3 }, { labels: { nodename: 'n3' }, value: 140 }]),
  metric('compute_root_disk_growth_gb_per_day', 'GB/day', [{ labels: { nodename: 'n1' }, value: 0.5 }]),
  metric('compute_gpu_hours_on', 'h', [{ value: 0 }]),
  metric('compute_gpu_utilization_avg', 'ratio', [], 'empty'),
]

const spec = parseBriefHash(`#brief?b=compute-conclusion&line=${COMPUTE_LINE}`)
const src = (metrics: TelemetryMetricResult[] | null): BriefSources =>
  ({ evaluation: { ok: true, data: { readings: [] } }, computeReadings: metrics ? { ok: true, data: { namespace: '', metrics, generated_at: '' } } : { ok: false, reason: 'HTTP 503' } }) as BriefSources

describe('compute-conclusion', () => {
  it('is registered for the compute line and read only when named', () => {
    expect(COMPUTE_LINE).toBe('6-compute')
    expect(UI_BLOCKS.find(b => b.id === 'compute-conclusion')?.summary?.size).toBe('hero')
    expect(briefPlan(spec).compute).toBe(true)
    expect(briefPlan(parseBriefHash('#brief?b=station-conclusion')).compute).toBe(false)
  })

  it('the text face reads the same path the page does', async () => {
    const asked: string[] = []
    const { sources } = await readBriefSources(spec, p => { asked.push(p); return Promise.resolve({ namespace: '', metrics: ALL, generated_at: '' }) })
    expect(asked).toContain(computeReadingsPath())
    expect(computeReadingsPath()).toBe('/api/v1/telemetry/overview?group=compute')
    expect(sources.computeReadings?.ok).toBe(true)
  })

  it('counts the pain lines that wake the seat, GuestLoad aside, and names the reading ids', () => {
    const card = computeBlock('compute-conclusion', spec, src(ALL), 0).card!
    expect(card.main.value).toBe('1')
    expect(card.say).toContain('ComputePainDiskFlush')
    expect(card.say).not.toContain('GuestLoad')
    expect(card.state).toBe('watch')
    expect(card.exceptions.map(e => e.text)).toEqual(['ComputePainDiskFlush', 'gpu-server has no home reading'])
    expect(card.side).toEqual(expect.arrayContaining([expect.stringContaining('n2 1.5 cores (compute_cpu_headroom_cores)'), expect.stringContaining('n3 140 ms (compute_disk_write_ms_p99)'), '4090: 0.0 h on (compute_gpu_hours_on)']))
    expect(card.legend?.every(p => /compute_/.test(p.title ?? ''))).toBe(true)
  })

  it('says not measured for a missing reading, never 0', () => {
    const card = computeBlock('compute-conclusion', spec, src(ALL.filter(m => m.id !== 'compute_pods_pending_avg')), 0).card!
    const pending = card.legend?.find(p => p.label === 'pods pending')
    expect(pending?.shown).toBe('not measured')
    expect(card.notMeasured?.join(' ')).toContain('compute_pods_pending_avg')
    const table = computeBlock('compute-conclusion', spec, src(ALL.filter(m => m.id !== 'compute_pods_pending_avg')), 0)
    expect(table.rows.find(r => r[0].text.startsWith('Pods waiting'))?.[1].text).not.toBe('0')
  })

  // 2026-12-07, the UI chief of staff's letter: a missing reading says why, signed out or read failed, never 0.
  it('a signed-out read says so in the value and the card', () => {
    const s = { ...src(null), computeReadings: { ok: false as const, reason: 'telemetry.overview (engine): sign in to read (HTTP 401)' } }
    const b = computeBlock('compute-conclusion', spec, s, 0)
    expect(b.rows[0]![1]!.text).toBe('signed out · sign in to read')
    expect(b.card!.say.startsWith('signed out · sign in to read')).toBe(true)
  })

  it('a failed read makes the whole card unmeasured', () => {
    const card = computeBlock('compute-conclusion', spec, src(null), 0).card!
    expect(card.state).toBe('unmeasured')
    expect(card.main.value).toBe('–')
    expect(card.say).toContain('HTTP 503')
  })
})
