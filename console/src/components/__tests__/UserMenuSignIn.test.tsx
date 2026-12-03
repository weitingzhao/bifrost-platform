import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fetchAuthCapabilities } from '@/api/cluster'
import type { AuthCapabilities } from '@/api/matrixTypes'
import { UserMenu } from '@/components/UserMenu'
import { PlatformAuthProvider } from '@/hooks/PlatformAuthProvider'
import { PLATFORM_TOKEN_KEY } from '@/lib/platformAuth'

vi.mock('@/api/cluster', async () => {
  const actual = await vi.importActual<typeof import('@/api/cluster')>('@/api/cluster')
  return { ...actual, fetchAuthCapabilities: vi.fn() }
})
const GUEST: AuthCapabilities = { authenticated: false, role: 'viewer', can_operate: false, can_admin: false }
const OPERATOR: AuthCapabilities = { authenticated: true, role: 'operator', can_operate: true, can_admin: false }
beforeEach(() => { localStorage.clear(); vi.mocked(fetchAuthCapabilities).mockResolvedValue(GUEST) })
afterEach(() => { cleanup(); vi.mocked(fetchAuthCapabilities).mockReset() })
const wrap = (children: ReactNode) => <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><PlatformAuthProvider>{children}</PlatformAuthProvider></QueryClientProvider>
const open = (el: HTMLElement) => { fireEvent.pointerDown(el, { button: 0, ctrlKey: false, pointerType: 'mouse', pointerId: 1 }); fireEvent.click(el) }

// ISSUE-117 (2026-12-02): in the new Loop frame the way in was a 9 px "Guest" badge whose menu hid the token field
// behind a second button. On the bar it says "Sign in" and opens straight on the token field, focused.
it('says Sign in on the bar while not signed in and opens on the token field', async () => {
  render(wrap(<UserMenu opsApiHealthy onRefresh={() => undefined} signIn />))
  const button = await screen.findByRole('button', { name: 'Sign in' })
  expect(button.textContent).toBe('Sign in')
  open(button)
  const field = await screen.findByPlaceholderText('Platform operator token…')
  await waitFor(() => expect(document.activeElement).toBe(field))
})

// Same issue: signed in, the bar shows the role as before; without the frame's prop the classic menu is unchanged.
it('shows the role once signed in, and keeps the classic menu as it was', async () => {
  vi.mocked(fetchAuthCapabilities).mockResolvedValue(OPERATOR)
  localStorage.setItem(PLATFORM_TOKEN_KEY, 'x')
  const { unmount } = render(wrap(<UserMenu opsApiHealthy onRefresh={() => undefined} signIn />))
  await waitFor(() => expect(screen.getByRole('button', { name: 'User menu' }).textContent).toBe('operator'))
  unmount()
  vi.mocked(fetchAuthCapabilities).mockResolvedValue(GUEST)
  localStorage.clear()
  render(wrap(<UserMenu opsApiHealthy onRefresh={() => undefined} />))
  await waitFor(() => expect(screen.getByRole('button', { name: 'User menu' }).textContent).toBe('Guest'))
})
