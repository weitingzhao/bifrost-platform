import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { lobbyShows } from '@/lib/lobby'

// m_01M9H1VK8D (2026-12-10), sign 6: a widget of the Lobby's stands in a page of the Console by the connection, and is
// gone with it.
const HERE = 'http://localhost:3000'
const OPS = (widgets: 'all' | string[], from = `${HERE}/`) => ({ id: 'ops', name: 'Ops Console', at: from, pages: [], shows: { widgets, from } })
const put = (after: object) => ({ n: 1, did: 'put in', id: 'ops', before: null, after })
const read = vi.fn()
vi.mock('@/api/client', () => ({ authedFetch: async (...a: unknown[]) => ({ json: () => read(...a) }) }))

describe('what of the Lobby may be shown here', () => {
  it('is what a connection that names this address says', () => {
    const at = (...changes: object[]) => lobbyShows({ changes }, 'ci-now', HERE)
    expect([at(put(OPS(['ci-now']))), at(put(OPS('all'))), at(put(OPS(['needs-owner']))), at(put(OPS('all', 'https://elsewhere.test/'))), at(), lobbyShows(null, 'ci-now', HERE)]).toEqual([true, true, false, false, false, false])
    expect(at(put(OPS('all')), { did: 'right', id: 'ops', after: null }, { did: 'change', id: 'ops', after: OPS([]) })).toBe(false)
    expect(at(put({ id: 'a-widget', name: 'x', reading: 'y' }))).toBe(false)
    expect(at(put(OPS('all')), { did: 'take out', id: 'ops', after: null })).toBe(false)
  })
})

describe('a widget of the Lobby’s in a page of the Console', () => {
  async function draw(...changes: object[]) {
    vi.resetModules()
    read.mockResolvedValue({ changes })
    const { LobbyWidget } = await import('../LobbyWidget')
    const seen = render(<QueryClientProvider client={new QueryClient()}><LobbyWidget of="ci-now" /></QueryClientProvider>)
    for (let i = 0; i < 3; i++) await act(async () => { await new Promise(r => setTimeout(r, 60)) })
    return seen
  }
  const script = () => document.head.querySelector<HTMLScriptElement>('script[src="/lobby/embed.js"]')
  afterEach(() => { cleanup(); script()?.remove() })

  it('is nothing at all while the Lobby is not connected', async () => {
    const { container } = await draw()
    expect([container.innerHTML, script()]).toEqual(['', null])
  })
  it('is the Lobby’s own element while it is', async () => {
    await draw(put(OPS(['ci-now'])))
    await act(async () => { script()!.dispatchEvent(new Event('load')) })
    const el = screen.getByTestId('lobby-widget')
    expect([el.tagName, el.getAttribute('of')]).toEqual(['SDK-WIDGET', 'ci-now'])
  })
  it('says so when the Lobby does not answer', async () => {
    await draw(put(OPS(['ci-now'])))
    await act(async () => { script()!.dispatchEvent(new Event('error')) })
    expect(screen.getByTestId('lobby-widget').textContent).toContain('The Lobby does not answer')
  })
})
