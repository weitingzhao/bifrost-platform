import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TopBar } from '../TopBar'
import { CHANGES_KEY } from '../usePlugs'

const OPS = { id: 'ops', name: 'Ops Console', at: 'https://ops.test/', pages: [] }
const change = (n: number, did: 'put in' | 'take out') => ({ n, at: '2026-12-10T00:00:00Z', by: 'x', words: 'w', did, id: OPS.id, before: did === 'take out' ? OPS : null, after: did === 'put in' ? OPS : null, checks: [] })
function draw(changes: readonly object[] = []) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } })
  client.setQueryData(CHANGES_KEY, changes)
  return render(<QueryClientProvider client={client}><TopBar of={{ seat: null } as never} trail={{}} /></QueryClientProvider>)
}
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

// m_01M9GC4324 (2026-12-10)
it('the glass behind the bar comes up as the page is scrolled', () => {
  const { container } = draw(), glass = container.querySelector<HTMLElement>('.tb-glass')!
  const at = (y: number) => { Object.defineProperty(window, 'scrollY', { value: y, configurable: true }); fireEvent.scroll(window); return Number(glass.style.opacity) }
  expect([at(0), at(28), at(400)]).toEqual([0, 0.5, 1])
  at(0)
})

// m_01M9H1VK8D (2026-12-10)
describe('the way to another application', () => {
  it('is in the bar while it is connected, and gone with it', () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('')))); draw([change(1, 'put in')])
    expect(screen.getByRole('link', { name: /Ops Console/ }).getAttribute('href')).toBe('https://ops.test/')
    cleanup(); draw([change(1, 'put in'), change(2, 'take out')])
    expect(screen.queryByRole('link', { name: /Ops Console/ })).toBeNull()
    cleanup(); draw()
    expect(screen.queryByRole('link', { name: /Ops Console/ })).toBeNull()
  })
  it('says so when the other does not answer, and stays in its place', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('no'))))
    draw([change(1, 'put in')])
    expect(await screen.findByText('not reached')).toBeTruthy()
    expect(screen.getByRole('link', { name: /Ops Console/ }).getAttribute('href')).toBe('https://ops.test/')
  })
})
