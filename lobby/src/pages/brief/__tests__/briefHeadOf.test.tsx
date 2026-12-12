import { render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import { BriefHead } from '../BriefHead'
import { UI_PRESETS } from '../blockRegistry'
import { type BriefSpec, parseBriefHash } from '../briefSpec'
import { CI_LINE } from '../ciGlance'
import { headWhere, kindOf, whereText } from '../headWhere'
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
    await waitFor(() => expect(within(seat).getByTestId('brief-agent').textContent).toContain('Opus 5.5'))
    expect(screen.getByTestId('account')).toBeTruthy()
  })

  it('names the CI page a page, one section a widget, and the line that keeps them', () => {
    const whole = headWhere(parseBriefHash(addresses.at(-2)![1]))
    const one = headWhere(parseBriefHash(addresses.at(-1)![1]))
    expect(whole).toEqual({ kind: { level: 'page', name: 'CI/CD' }, line: CI_LINE })
    expect(one).toEqual({ kind: { level: 'widget', name: 'Where it fails' }, line: CI_LINE })
    expect(headWhere(parseBriefHash('#brief?b=ci-runs')).line).toBe(LINE)
  })

  // 2026-12-09, STANDARD 1 (m_01M9ER1SX6): the bar stands at one place with the same tools on every page, whatever it shows.
  it('draws the same bar for the lobby, a summary and a widget', () => {
    const bars = (['lobby', 'summary', 'widget'] as const).map(level => {
      const { container, unmount } = render(<QueryClientProvider client={new QueryClient()}><BriefHead title="t" of={{ kind: { level, name: level }, seat: null, card: undefined, agent: undefined, account: null }} /></QueryClientProvider>)
      const tools = [...container.querySelectorAll('.tb-right > *')].map(x => x.getAttribute('data-testid') ?? x.className)
      const home = container.querySelector('.tb-home')?.textContent
      unmount()
      return `${home}: ${tools.join(' ')}`
    })
    expect(new Set(bars).size, bars.join(' / ')).toBe(1)
    expect(bars[0]).toContain('Lobby')
  })
})

// 2026-12-08, the Owner on the SDK page: its head led nowhere but the lobby. A summary's chip lists every summary by
// the lobby's groups, the page's own marked, an empty group kept with what it lacks.
describe('a summary head leads across to the other summaries', () => {
  it('lists every summary in the lobby groups, the current one marked', () => {
    const k = kindOf(parseBriefHash('#brief?preset=plugin&line=seat-x'))!
    expect(k.level).toBe('summary')
    const titles = k.others!.map(g => g.title)
    expect(titles).toEqual(['Whole project', 'Business domains', 'Interface lines', 'Cross-cutting'])
    expect(k.others!.find(g => g.title === 'Business domains')!.items).toEqual([])
    expect(k.others!.flatMap(g => g.items).filter(i => i.on).map(i => i.name)).toEqual(['Plugin'])
    expect(k.others!.flatMap(g => g.items).every(i => !i.href.includes('<'))).toBe(true)
  })
})

// 2026-12-08, the Owner: the agent view had none of the page's ways across. The text face says where the answer sits
// and the addresses up, down and across, from the same kindOf as the page head.
describe('the agent view says where it sits', () => {
  it('a widget names its summary and the lobby', () => {
    expect(whereText(parseBriefHash('#brief?b=services-skills&line=seat-x'))).toBe('where: Lobby #brief?line=seat-x › Summary Plugin #brief?preset=plugin&line=sdk-widget-shell › Widget Skills (this)')
  })
  it('a summary lists its widgets one level down and the other summaries across', () => {
    const t = whereText(parseBriefHash('#brief?preset=plugin&line=seat-x'), ['plugin-conclusion', 'services-skills'])!
    const [where, down, across] = t.split('\n')
    expect(where).toBe('where: Lobby #brief?line=seat-x › Summary Plugin (this)')
    expect(down).toBe('down: one widget alone b=<id>: plugin-conclusion, services-skills')
    expect(across).toContain('Board #brief?preset=plan&line=seat-x')
    expect(across).not.toContain('SDK #brief')
  })
})
