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
  metric('compute_memory_free_gib_now', 'GiB', [{ labels: { nodename: 'n2' }, value: 10.9 }]),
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

  it('the Interface line comes first and opens the compute row of line-capabilities', () => {
    const side = computeBlock('compute-conclusion', spec, src(ALL), 0).card!.side!
    expect(side[0]).toMatchObject({ href: expect.stringContaining(`line=${COMPUTE_LINE}`), text: expect.stringMatching(/^Interface: /) })
  })

  it('counts the pain lines that wake the seat, GuestLoad aside, and names the reading ids', () => {
    const card = computeBlock('compute-conclusion', spec, src(ALL), 0).card!
    expect(card.main.value).toBe('1')
    expect(card.say).toContain('ComputePainDiskFlush')
    expect(card.say).not.toContain('GuestLoad')
    expect(card.state).toBe('watch')
    // The node without a home is the legend's, named on hover, not a second exception saying the same (local 5195, 12-07).
    expect(card.exceptions.map(e => e.text)).toEqual(['ComputePainDiskFlush'])
    expect(card.legend?.find(p => p.label === 'nodes without a home')?.title).toContain('gpu-server')
    expect(card.side?.join(' · ')).toContain('CPU room, least n2 1.5 cores')
    expect(card.side?.join(' · ')).toContain('worst n3 140 ms')
    expect(card.side?.join(' · ')).toContain('4090 0.0 h on')
    expect(card.legend?.find(p => p.label === 'pain lines')?.title).toContain('compute_pain_lines_now')
  })

  it('says not measured for a missing reading, never 0', () => {
    const card = computeBlock('compute-conclusion', spec, src(ALL.filter(m => m.id !== 'compute_pods_pending_avg')), 0).card!
    const pending = card.legend?.find(p => p.label === 'pods waiting, avg')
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

/*
 * 2026-12-07, the compute report line's preset=compute (compute-conclusion-spec): five detail blocks from the same one
 * read, judged only against a target a reading states as a number, never against a threshold written here.
 */
describe('preset=compute', () => {
  const page = parseBriefHash(`#brief?preset=compute&line=${COMPUTE_LINE}`)
  const withTargets = (ms: TelemetryMetricResult[]) => ms.map(m => ({ ...m, target: TARGETS[m.id] })) as TelemetryMetricResult[]
  const TARGETS: Record<string, string> = { compute_oom_kills: '0', compute_load_per_cpu_p99: '<= 1.5', compute_gpu_temperature_max: '<= 83', compute_cpu_headroom_cores: 'a signal, no target', compute_pain_minutes: '0 for DiskFlush, Replication and ProdThrottle' }
  const DETAIL = withTargets([
    ...ALL,
    metric('compute_oom_kills', 'kills', [{ labels: { nodename: 'n1' }, value: 0 }, { labels: { nodename: 'n3' }, value: 2 }]),
    metric('compute_load_per_cpu_p99', 'x', [{ labels: { nodename: 'n1' }, value: 0.8 }, { labels: { nodename: 'n3' }, value: 1.9 }]),
    metric('compute_node_home_now', 'home', [{ labels: { nodename: 'n1', home: 'general' }, value: 1 }]),
    metric('compute_pain_minutes', 'min', [{ labels: { alertname: 'ComputePainDbGuestLoad' }, value: 32 }]),
    metric('compute_gpu_temperature_max', '°C', [{ value: 70 }]),
  ])

  it('is the registered page of the compute line, and its telemetry is the one compute read', async () => {
    expect(page.preset).toBe('compute')
    expect(page.cards).toEqual(['compute-conclusion', 'compute-pressure', 'compute-room', 'compute-disks', 'compute-homes', 'compute-gpu', 'agent-runners'])
    expect(briefPlan(page).compute).toBe(true)
    const asked: string[] = []
    await readBriefSources(page, p => { asked.push(p); return Promise.resolve({ namespace: '', metrics: DETAIL, generated_at: '' }) })
    expect(asked.filter(p => p.startsWith('/api/v1/telemetry/'))).toEqual([computeReadingsPath()])
  })

  it('pressure counts only values over a target the reading states', () => {
    const card = computeBlock('compute-pressure', page, src(DETAIL), 0).card!
    expect(card.main.value).toBe('2')
    expect(card.state).toBe('watch')
    expect(card.exceptions.map(e => e.text)).toEqual(['Load per CPU p99 · 1', 'OOM kills · 1'])
  })

  // m_01M9HZMJPA, 12-11: 16 of 25 stood over rows of 5 + 2 + 1, the fourth reading over left out.
  it('pressure rows add up to the values its number leaves out', () => {
    const four = withTargets([...DETAIL, ...(['compute_pods_evicted', 'compute_schedule_p99'] as const).map(id => ({ ...metric(id, 's', [{ value: 95 }]) }))]).map(m => m.id === 'compute_pods_evicted' || m.id === 'compute_schedule_p99' ? { ...m, target: '<= 30' } : m)
    const card = computeBlock('compute-pressure', page, src(four), 0).card!
    expect(card.exceptions).toHaveLength(4)
    expect(card.exceptions.reduce((n, e) => n + Number(e.text.split(' · ')[1]), 0)).toBe(card.met!.of - card.met!.good)
  })

  // local 5195, 12-07: OOM kills over on five nodes showed the first three by node name (2, 10, 130) and hid 26 and 39.
  it('pressure names a reading once, with how many are over and the worst', () => {
    const many = withTargets([...DETAIL.filter(m => m.id !== 'compute_oom_kills'), metric('compute_oom_kills', 'kills', ['n1', 'n2', 'n3', 'n4', 'n5'].map((n, i) => ({ labels: { nodename: n }, value: [2, 10, 130, 26, 39][i]! })))])
    const card = computeBlock('compute-pressure', page, src(many), 0).card!
    expect(card.main.value).toBe('6')
    const oom = card.exceptions.find(e => e.text.startsWith('OOM kills'))!
    expect(oom.text).toBe('OOM kills · 5')
    expect(oom.aside).toBe('worst n3 130')
    expect(oom.title).toContain('n5 39')
  })

  it('the conclusion counts what the detail cards find over a stated target', () => {
    const card = computeBlock('compute-conclusion', page, src(DETAIL), 0).card!
    const over = card.legend?.find(p => p.label === 'over a stated target')
    expect(over?.value).toBe(2)
    expect(over?.key).toBe('idle')
    expect(card.exceptions.map(e => e.text)).toEqual(['ComputePainDiskFlush'])
  })

  it('room names the least headroom and judges nothing without a target', () => {
    const card = computeBlock('compute-room', page, src(DETAIL), 0).card!
    expect(card.main.unit).toContain('n2')
    expect(card.state).toBe('clear')
  })

  // m_01M9M6AS4X, 12-11: an agent read the headroom against the 7-day peak as memory free now; the card says both, named.
  it('room says the memory free now apart from the headroom against the 7-day peak', () => {
    const say = computeBlock('compute-room', page, src(DETAIL), 0).card!.say
    expect(say).toMatch(/memory free now, least n2 10\.9 GiB/)
    expect(say).toMatch(/memory headroom vs 7-day peak, least n1 20\.0 GiB/)
  })

  // m_01M9K2RJD3, 12-11: which machine is the fullest, and is the 4090 on now, each from the card alone.
  it('room names one fullest machine and by what; not measured while a share is missing', () => {
    const cpu = metric('compute_cpu_peak_share', 'ratio', [{ labels: { node: 'n2' }, value: 0.93 }, { labels: { node: 'n1' }, value: 0.4 }])
    const mem = (v: number) => metric('compute_memory_peak_share', 'ratio', [{ labels: { node: 'n5' }, value: v }])
    const say = (ms: TelemetryMetricResult[]) => computeBlock('compute-room', page, src([...DETAIL, ...ms]), 0).card!.say
    expect(say([cpu, mem(0.87)])).toMatch(/^n2 is the fullest: 93\.0% of its CPU/)
    expect(say([cpu, mem(0.97)])).toMatch(/^n5 is the fullest: 97\.0% of its memory/)
    expect(say([cpu])).toMatch(/^the fullest machine is not measured/)
  })

  it('the 4090 says first whether it is on now, and how busy', () => {
    const card = (ms: TelemetryMetricResult[]) => computeBlock('compute-gpu', page, src([...DETAIL, ...ms]), 0).card!
    const on = (v: number) => metric('compute_gpu_on_now', '0 or 1', [{ value: v }])
    expect(card([on(0), metric('compute_gpu_busy_now', 'ratio', [], 'empty')]).main).toEqual({ value: 'Off', unit: '4090 now' })
    expect(card([on(1), metric('compute_gpu_busy_now', 'ratio', [{ value: 0.34 }])]).main).toEqual({ value: 'On', unit: '4090 now, 34.0% busy' })
    expect(card([]).main).toEqual({ value: '–', unit: '4090 now: not measured' })
    expect(card([on(0)]).say).toContain('0.0 h on in 7 d')
  })

  it('GuestLoad minutes are information only: the homes card does not watch on them', () => {
    const b = computeBlock('compute-homes', page, src(DETAIL.filter(m => m.id !== 'compute_nodes_without_home_now')), 0)
    expect(b.card!.exceptions.some(e => /GuestLoad/.test(e.text))).toBe(false)
  })

  it('a reading the platform did not serve says why in its column, never 0', () => {
    const b = computeBlock('compute-pressure', page, src(DETAIL.filter(m => m.id !== 'compute_cpu_pressure_p99')), 0)
    expect(b.rows.every(r => r[2]!.text !== '0')).toBe(true)
    expect(b.card!.notMeasured?.join(' ')).toContain('compute_cpu_pressure_p99')
  })

  it('a failed read makes every detail card unmeasured', () => {
    for (const id of ['compute-pressure', 'compute-room', 'compute-disks', 'compute-homes', 'compute-gpu'] as const) {
      expect(computeBlock(id, page, src(null), 0).card!.state).toBe('unmeasured')
    }
  })
})

describe('a reading that times out', () => {
  const late = { ...metric('compute_cpu_throttled_top', 'ratio', [], 'error'), detail: 'Get "http://prom:9090/api/v1/query?query=topk%285%29": context deadline exceeded' }
  const card = computeBlock('compute-pressure', parseBriefHash('#brief?b=compute-pressure'), src([metric('compute_oom_kills', 'kills', []), late]), 0).card!
  it('says the cause without the query address, and that the count misses it', () => {
    expect(card.notMeasured?.join(' ')).toContain('compute_cpu_throttled_top: context deadline exceeded')
    expect(card.notMeasured?.join(' ')).not.toContain('http')
    expect(card.say).toMatch(/ · 1 not read$/)
    expect(card.zero).toBe(false)
  })

  it('the conclusion says how many readings its over count misses', () => {
    const part = computeBlock('compute-conclusion', spec, src([...ALL, metric('compute_oom_kills', 'kills', []), late]), 0).card!.legend!.find(p => p.label === 'over a stated target')!
    expect(part.shown).toMatch(/^\d+, 1 not read$/)
    expect(part.title).toContain('compute_cpu_throttled_top: context deadline exceeded')
  })

  it('a reading with no series is not counted as not read (the 4090 off all week)', () => {
    const none = (id: string) => metric(id, '', [], 'empty')
    const gpu = ['compute_gpu_utilization_avg', 'compute_gpu_memory_used_p95', 'compute_gpu_temperature_max', 'compute_gpu_power_avg'].map(none)
    const all = [...ALL.filter(m => m.id !== 'compute_gpu_utilization_avg'), ...gpu, none('compute_oom_kills')]
    expect(computeBlock('compute-conclusion', spec, src(all), 0).card!.legend!.find(p => p.label === 'over a stated target')!.shown).toBeUndefined()
    expect(computeBlock('compute-pressure', spec, src(all), 0).card!.say).not.toContain('not read')
  })
})
