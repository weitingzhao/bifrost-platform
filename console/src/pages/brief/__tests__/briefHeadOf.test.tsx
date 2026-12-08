import { render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import { BriefHead } from '../BriefHead'
import { UI_PRESETS } from '../blockRegistry'
import { type BriefSpec, parseBriefHash } from '../briefSpec'
import { CI_LINE } from '../ciGlance'
import { headWhere } from '../headWhere'
import { useBriefHead } from '../useBriefHead'

// 2026-12-07, CI line m_01M98KC597 and m_01M98KGSTB: the CI/CD page drew its own head and left out the seat and
// the agent, because each page pieced the head's who-and-where together itself. Every page reads it through
// headWhere + useBriefHead now; this draws the head for every registered preset and the CI page whole and one section
// alone, and fails when one of them comes without the seat row or the agent row.

const AGENT = 'the agent sitting the seat'
vi.mock('@/api/briefReads', () => ({
  fetchAliveMap: async () => ({
    domains: [{ domain: 'ops', members: SEATS().map(seat => ({ seat, thread_title: AGENT, sessions: [{ vendor: 'claude', thread: `t-${seat}` }] })) }],
  }),
}))
vi.mock('@/api/seatCard', () => ({ fetchSeatCard: async (seat: string) => ({ seat: { seat }, as_of: '2026-12-07T00:00:00Z', domains: [] }) }))
vi.mock('@/api/agentThreads', () => ({
  fetchAgentThreads: async () => ({ threads: SEATS().map(seat => ({ thread: `t-${seat}`, vendor: 'claude', model: 'claude-opus-5-5', effort: 'high' })), hosts: [] }),
}))
vi.mock('@/components/UserMenu', () => ({ UserMenu: () => <span data-testid="account" /> }))

const LINE = '8-5-ci-brief'
/** Every seat an address below names: a line put in for <line>, a preset's own line= or about_line, the CI line. */
const SEATS = () => [CI_LINE, LINE, ...UI_PRESETS.map(p => /[?&]line=([^&<]+)/.exec(p.url)?.[1]).filter((x): x is string => !!x), ...UI_PRESETS.flatMap(p => (p.about_line ? [p.about_line] : []))]

function Head({ spec }: { spec: BriefSpec }) {
  return <BriefHead title="t" of={useBriefHead(headWhere(spec))} />
}

const addresses: [string, string][] = [
  ...UI_PRESETS.map(p => [`preset ${p.id}`, p.url.replace('<line>', LINE)] as [string, string]),
  ['the CI page whole', '#brief?b=ci-highlights,ci-runs,ci-duration,ci-queue,ci-failures'],
  ['one CI section alone', '#brief?b=ci-highlights,ci-runs,ci-duration,ci-queue,ci-failures&part=failures'],
]

describe('every brief head names its seat and agent', () => {
  it.each(addresses)('%s', async (_, address) => {
    const spec = parseBriefHash(address)
    expect(headWhere(spec).line, address).not.toBeNull()
    render(<QueryClientProvider client={new QueryClient()}><Head spec={spec} /></QueryClientProvider>)
    const seat = await screen.findByTestId('brief-seat')
    expect(within(seat).getByText(AGENT)).toBeTruthy()
    await waitFor(() => expect(within(seat).getByTestId('brief-agent').textContent).toContain('Opus 5.5'))
    expect(screen.getByTestId('account')).toBeTruthy()
  })

  it('names the CI page a page, one section a widget, and the CI line for both', () => {
    const whole = headWhere(parseBriefHash(addresses.at(-2)![1]))
    const one = headWhere(parseBriefHash(addresses.at(-1)![1]))
    expect(whole).toEqual({ kind: { level: 'page', name: 'CI/CD' }, line: CI_LINE })
    expect(one).toEqual({ kind: { level: 'widget', name: 'Where it fails' }, line: CI_LINE })
    expect(headWhere(parseBriefHash('#brief?b=ci-runs')).line).toBeNull()
  })

  // 2026-12-07, CI line m_01M98KXGZ2: the summary's icon and the lobby's both read as four boxes at 16 px.
  it('draws each level with its own icon, the way back to the lobby with the lobby\'s', () => {
    const icons = (['lobby', 'summary', 'widget', 'page'] as const).map(level => {
      const { container, unmount } = render(<BriefHead title="t" of={{ kind: { level, name: level }, seat: null, card: undefined, agent: undefined, account: null }} />)
      const svgs = [...container.querySelectorAll('svg')].map(x => x.getAttribute('class') ?? '')
      unmount()
      return svgs
    })
    const chip = icons.map(xs => xs.at(-1))
    expect(new Set(chip).size).toBe(4)
    expect(icons[1]![0]).toBe(icons[0]!.at(-1))
  })
})
