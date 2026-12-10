// 10-cockpit/I38 (task m_01M973K3KZB1C4SJ9X08VK8YW8): on PROD 2026-12-06 21:05 CT a line's link on Ledgers
// (#brief?preset=plan&line=<line>) landed on #command: the shell resolved the #brief address as one of its routes
// before App could open the brief. The shell leaves a #brief address alone; App sends it on to the Lobby.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { ConsolePage } from '../ConsolePage'
import { PlatformAuthContext, type PlatformAuthContextValue } from '@/hooks/platformAuthContext'

const viewer: PlatformAuthContextValue = { token: '', caps: undefined, capsLoading: false, capsError: false, canAdmin: false, canOperate: false, setToken: () => {}, signOut: () => {}, refreshCapabilities: () => {} }

// jsdom has no matchMedia; the shell asks it for the layout only.
beforeAll(() => { window.matchMedia ??= ((q: string) => ({ matches: false, media: q, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false })) as typeof window.matchMedia })
afterEach(() => { cleanup(); window.history.replaceState(null, '', '#') })
const show = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><PlatformAuthContext.Provider value={viewer}><ConsolePage /></PlatformAuthContext.Provider></QueryClientProvider>)
const go = (hash: string) => act(() => {
  const oldURL = window.location.href
  window.history.pushState(null, '', hash)
  window.dispatchEvent(new HashChangeEvent('hashchange', { oldURL, newURL: window.location.href }))
})

it('leaves a #brief address alone when it is reached from inside the shell', () => {
  window.history.replaceState(null, '', '#command?section=ledgers')
  show()
  go('#brief?preset=plan&line=10-cockpit')
  expect(window.location.hash).toBe('#brief?preset=plan&line=10-cockpit')
})

// Control: an address the shell does not know is still resolved to its canonical route, as before.
it('control: an unknown address is still resolved to a Console route', () => {
  window.history.replaceState(null, '', '#command?section=ledgers')
  show()
  go('#nowhere-at-all')
  expect(window.location.hash).not.toBe('#nowhere-at-all')
})
