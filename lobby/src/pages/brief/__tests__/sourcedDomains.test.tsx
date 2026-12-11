import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { type Change, HOST, scopeOf } from 'bifrost-sdk/agents'
import { WIDE, readScope, scopeTextFromPlatform } from '../agentText'
import { PAGE } from '../lobby'
import { domainLine } from '../plugged'
import { standWith } from '../widgetChanges'
import { widgetSystem } from '../widgetSystem'

// sdk-audit m_01M9J6PME5 (2026-12-11): on PROD, pressing Gitea (a system put in as a source) stopped the whole Lobby:
// its head asked the map for the line of a domain the map does not have (plugged.ts domainLine). Every domain the
// engine stands on, with a source put in, is opened here front and back, by the page's head and by an agent.
vi.mock('@/api/briefReads', async orig => ({ ...(await orig<object>()), fetchAliveMap: async () => ({ domains: [] }) }))
vi.mock('@/api/seatCard', () => ({ fetchSeatCard: async (seat: string) => ({ seat: { seat }, as_of: '2026-12-11T00:00:00Z', domains: [] }) }))
vi.mock('@/api/agentThreads', () => ({ fetchAgentThreads: async () => ({ threads: [], hosts: [] }) }))
vi.mock('@/components/UserMenu', () => ({ UserMenu: () => <span data-testid="account" /> }))

const GITEA = { source: 'openapi', id: 'gitea', name: 'Gitea', at: 'http://gitea.test/swagger.v1.json' }
const PUT = [{ n: 1, by: 'thread:local_a', id: 'gitea', after: GITEA } as unknown as Change]
const get = async () => { throw new Error('HTTP 404') }

describe('every domain the engine stands on, with a source put in', () => {
  beforeAll(() => { standWith(PUT) })
  afterAll(() => { standWith([]) })
  it('has the system put in among them, of no line', () => {
    expect(HOST.domains.map(d => d.id)).toContain('gitea')
    expect(domainLine('gitea')).toBeNull()
  })
  it('draws the page head of each', () => {
    for (const d of HOST.domains) {
      const { unmount } = render(<QueryClientProvider client={new QueryClient()}><PAGE.Head open={null} dom={d.id} trust={null} tools={null} read={null} onRefresh={() => {}} as="page" page="#brief" text="#brief?as=text" /></QueryClientProvider>)
      expect(screen.getAllByText('Lobby').length).toBeGreaterThan(0)
      unmount()
    }
  })
  it('answers each, front and back, to an agent', async () => {
    for (const d of HOST.domains) {
      expect(scopeOf(`#brief?at=${d.id}`)).toMatchObject({ dom: d.id })
      await expect(scopeTextFromPlatform(`#brief?at=${d.id}`, get, [], Date.parse('2026-12-11T09:00:00Z'))).resolves.toEqual(expect.any(String))
      const keep = { all: async () => PUT, add: async () => { throw new Error('nothing is changed from here') } }
      await expect(widgetSystem(get, keep, { asks: async () => (await readScope(WIDE, get, Date.now(), undefined, standWith(PUT), undefined, PUT)).data.asked }).turned!(`#brief?at=${d.id}&side=sources`)).resolves.toEqual(expect.any(String))
    }
  })
})
