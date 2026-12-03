import { describe, expect, it } from 'vitest'
import type { LedgerLine, LedgerLineDetail } from '@bifrost/ui/city/linesledger'
import type { LineageThread } from '@/api/lineage'
import { buildTrace, commitStage, itemStage, pressing } from '../traceModel'
import { hashWith, initials, lensOf } from '../TraceView'

// Trace by plan / agent / domain (LANE-UIDESIGN, 2026-12-03): one record seen three ways. Shapes follow the PROD
// ledger read of 10-cockpit (evidence notes "not on main", "on main, not on PROD", "on PROD", "applied by …").

const line = (id: string, domain: string, thread?: string): LedgerLine => ({ id, goal: '', counts: {}, unmeasured: 0, last_evidence_at: null, domain,
  liveness: thread ? { thread: `thread:${thread}`, last_commit_at: null, last_mail_read_at: null, last_status_at: null, last_ledger_at: null, unread: 0, lamp: 'ok', reason: 'active' } : undefined })
const item = (id: string, status: string, evidence: [string, string][], extra: object = {}) => ({ id, kind: 'item', title: `Item ${id}`, standards: [], work: [], version: 1, since: '2026-12-01T00:00:00Z',
  status, status_reason: `reason ${id}`, evidence: evidence.map(([ref, note]) => ({ kind: 'commit', ref, at: '2026-12-02T00:00:00Z', note })), ...extra })
const detail = (id: string, items: object[]) => ({ id, goals: [], standards: [], items, refs: [] }) as unknown as LedgerLineDetail
const thread = (session: string, title: string, commits: [string, string][]): LineageThread => ({ session, title, transcripts: [], first_at: '', last_at: '', commit_count: commits.length, landed: 0, reached: {},
  repos: [...new Set(commits.map(c => c[0]))].map(repo => ({ repo, commits: commits.filter(c => c[0] === repo).map(([r, sha]) => ({ repo: r, sha, subject: `subject ${sha}`, at: '2026-12-02T00:00:00Z', ref: 'main', landed: true })) })) })

const LINES = [line('10-cockpit', 'ui', 'local_ui'), line('11-station', 'station', 'local_st'), line('9-empty', 'quiet')]
const DETAILS = [
  detail('10-cockpit', [
    item('10-cockpit/I1', 'pending', [['bifrost-platform@aaa', 'on PROD'], ['bifrost-platform@bbb', 'not on main']]),
    item('10-cockpit/I2', 'boundary', [], { waiting_on: 'Owner' }),
    item('10-cockpit/N1', 'info', [], { kind: 'note' }),
  ]),
  detail('11-station', [
    item('11-station/I1', 'ok', [['bifrost-infra@ccc', 'applied by apply-plan-1']]),
    item('11-station/I2', 'fail', [['bifrost-platform@ddd', 'on main, not on PROD']]),
    item('11-station/I3', 'pending', [], { handed_to: { line: '10-cockpit', at: '' } }),
  ]),
]
const THREADS = [thread('local_ui', 'UI / Console', [['bifrost-platform', 'aaa'], ['bifrost-platform', 'bbb']]), thread('local_st', 'Workshop', [['bifrost-infra', 'ccc'], ['bifrost-platform', 'ddd']])]

describe('traceModel', () => {
  it('reads a commit stage from the evidence note', () => {
    expect(['not on main', 'on main, not on PROD', 'on PROD', 'applied by apply-plan-6630', undefined].map(commitStage)).toEqual(['work', 'main', 'prod', 'prod', 'work'])
  })

  it('places an item at its least advanced commit; ok is done whatever the commits say', () => {
    const c = (stage: 'work' | 'main' | 'prod') => ({ repo: 'r', sha: 's', at: '', stage, note: '', session: null, subject: null })
    expect(itemStage('pending', [])).toBe('planned')
    expect(itemStage('pending', [c('prod'), c('work')])).toBe('work')
    expect(itemStage('warn', [c('prod'), c('main')])).toBe('main')
    expect(itemStage('ok', [c('work')])).toBe('done')
  })

  it('keeps items only (no notes, no items handed away) and joins each commit to the thread that made it', () => {
    const t = buildTrace(LINES, DETAILS, THREADS)
    expect(t.items.map(i => i.id)).toEqual(['10-cockpit/I1', '10-cockpit/I2', '11-station/I1', '11-station/I2'])
    const i1 = t.items[0]
    expect(i1.stage).toBe('work')
    expect(i1.commits.map(c => [c.sha, c.stage, c.session])).toEqual([['aaa', 'prod', 'local_ui'], ['bbb', 'work', 'local_ui']])
    expect(t.items.filter(i => i.held).map(i => i.id)).toEqual(['10-cockpit/I2', '11-station/I2'])
  })

  it('names an agent by its thread title and homes it at the line whose thread it is', () => {
    const t = buildTrace(LINES, DETAILS, THREADS)
    expect(t.agents.map(a => [a.id, a.name, a.home, a.domain, a.items.length, a.commits.length])).toEqual([
      ['local_ui', 'UI / Console', '10-cockpit', 'ui', 1, 2],
      ['local_st', 'Workshop', '11-station', 'station', 2, 2],
    ])
  })

  it('lists every domain the ledgers name, also one with no items', () => {
    const t = buildTrace(LINES, DETAILS, THREADS)
    expect(t.domains.map(d => [d.id, d.items.length, d.agents])).toEqual([['ui', 2, ['local_ui']], ['station', 2, ['local_st']], ['quiet', 0, []]])
  })

  it('a commit with no thread in the lineage window keeps an unknown hand and makes no agent', () => {
    const t = buildTrace(LINES, DETAILS, [])
    expect(t.items[0].commits.every(c => c.session == null)).toBe(true)
    expect(t.agents).toEqual([])
  })

  it('opens first on the domain with the most held items', () => {
    const t = buildTrace(LINES, DETAILS, THREADS)
    expect(pressing(t.domains, d => d.items)?.id).toBe('ui')
  })

  it('reads only the three views from trace=; anything else is Now', () => {
    expect(['plan', 'agent', 'domain', 'now', null, 'x'].map(lensOf)).toEqual(['plan', 'agent', 'domain', null, null, null])
  })

  it('moves in the address by setting keys and keeping the rest', () => {
    expect(hashWith('#command?section=x', { trace: 'agent' })).toBe('#command?section=x&trace=agent')
    expect(hashWith('#command?trace=agent&id=a', { trace: null, id: null })).toBe('#command')
  })

  // Cards show their kind by shape (LANE-UIDESIGN, 2026-12-03): an agent card's badge carries the initials of its thread title.
  it('takes an agent badge from the first two words of its name', () => {
    expect(['UI / Console', 'Workshop', 'local_fe87c412', '10-cockpit seat', ''].map(initials)).toEqual(['UC', 'W', 'LF', '1C', '?'])
  })
})
