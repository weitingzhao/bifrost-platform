// 2026-12-07, widget contract point 3 (MCP/skill widget review item 1: two read paths): the page and the text face
// each built their own reads from briefPlan, the page through the engine and the text face from the platform, so a read
// could be added to one and not the other. Both are built from briefReadList now; this holds the page's half to the
// list (which engine reads go out for a recipe), the text face's half to the same list (which paths), and a failed
// page read to that source's reason.
import { addressOfRead } from '../engineReads'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const wire = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock('@/api/engineGroupRead', () => ({ readThroughEngine: (...a: unknown[]) => wire.read(...a) }))

import { briefReadList } from '../briefReadList'
import { CI_LINE } from '../ciGlance'
import { parseBriefHash } from '../briefSpec'
import { briefPlan, readBriefSources } from '../briefText'
import { useBriefSources } from '../useBriefSources'

afterEach(() => wire.read.mockReset())

/** What the page asks the engine for opening an address, as "group read k=v&...", sorted. */
async function pageReads(hash: string): Promise<string[]> {
  wire.read.mockImplementation(() => new Promise(() => undefined))
  const spec = parseBriefHash(hash)
  const client = new QueryClient()
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  const want = briefReadList(spec, briefPlan(spec)).filter(r => r.page.on ?? r.on).length
  renderHook(() => useBriefSources(spec, briefPlan(spec)), { wrapper })
  await waitFor(() => expect(wire.read.mock.calls.length).toBeGreaterThanOrEqual(want))
  client.clear()
  return [...new Set(wire.read.mock.calls.map(([group, read, params]) => [group, read, ...Object.entries(params as Record<string, string>).map(([k, v]) => `${k}=${v}`)].join(' ')))].sort()
}

/** What the text face asks the platform for, sorted, /health left out. */
async function textPaths(hash: string): Promise<string[]> {
  const asked: string[] = []
  await readBriefSources(parseBriefHash(hash), p => (asked.push(p), Promise.reject(new Error('HTTP 503'))))
  return asked.filter(p => p !== '/health').sort()
}

const CI_PAGE = '#brief?b=ci-highlights,ci-runs,ci-duration,ci-queue,ci-failures'
const LINE_PLAN = '#brief?b=line-plan&line=10-cockpit&form=full'
const STATION = '#brief?preset=station&line=11-station'
const MAP = '#brief?b=line-alive'

describe('the page asks the engine for what briefReadList marks', () => {
  it('the CI page: its readings and the window before, the CI line ledger for the targets, what each environment runs', async () => {
    const reads = await pageReads(CI_PAGE)
    expect(reads.filter(r => !r.startsWith('bus evaluation'))).toEqual([`agents ledger-line line=${CI_LINE} days=7 done=all`, 'agents session-manifests', 'delivery released'])
    expect(reads.filter(r => r.startsWith('bus evaluation'))).toEqual([
      `bus evaluation days=7 name=${briefPlan(parseBriefHash(CI_PAGE)).names.join(',')} compare=1`,
    ])
  })

  it('a line-plan with a line: its ledger, cards, map, commits, debt and the reads its sections place work with', async () => {
    expect(await pageReads(LINE_PLAN)).toEqual([
      'agents approvals status=all view=summary limit=500',
      'agents approvals status=pending',
      'agents ledger-debt line=10-cockpit',
      'agents ledger-line line=10-cockpit days=7 done=all',
      'agents ledger-lines days=7',
      'agents lineage days=2',
      'agents questions status=open',
      'agents session-manifests',
      'catalog seats',
      'catalog workforce',
      'delivery release-window',
      'delivery released',
    ])
  })

  it('the station: its desk, asks, the doorbell, the hints, the map and the roster', async () => {
    expect(await pageReads(STATION)).toEqual(expect.arrayContaining([
      'agents letters-asks to=roster:11-station',
      'agents tasks for=roster:11-station state=all',
      'agents team-idle all=1',
      'bus guard-hints days=7',
      'catalog seats',
      'catalog workforce',
    ]))
  })

  it('the map alone (line-alive): the workforce and nothing it does not draw', async () => {
    expect(await pageReads(MAP)).toEqual(['catalog workforce'])
  })

  it.each([CI_PAGE, LINE_PLAN, STATION, MAP])('%s: the text face asks the path of each read the page asks the plan for', async hash => {
    const spec = parseBriefHash(hash)
    const marked = briefReadList(spec, briefPlan(spec)).filter(r => r.on && !r.unavailable)
    const paths = await textPaths(hash)
    for (const r of marked) expect(paths, r.key).toContain(addressOfRead(r))
  })

  it('a failed page read is that source\'s reason, never a 0', async () => {
    wire.read.mockImplementation((_g: string, read: string) => (read === 'workforce' ? Promise.reject(new Error('workforce (engine): HTTP 503')) : new Promise(() => undefined)))
    const spec = parseBriefHash(MAP)
    const client = new QueryClient()
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    const { result } = renderHook(() => useBriefSources(spec, briefPlan(spec)), { wrapper })
    await waitFor(() => expect(result.current.sources.workforce).toEqual({ ok: false, reason: 'workforce (engine): HTTP 503' }))
    expect(result.current.waiting).toBe(false)
    client.clear()
  })
})
