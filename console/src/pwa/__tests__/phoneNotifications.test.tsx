// STG check 2026-12-03 (faf32910b): with the relay not configured the block still showed an active-looking
// "Turn on" button and the reason prefixed twice. Unreachable must show the reason once and no button.
// Control: a reachable read with a key shows the button and the empty device list.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PhoneNotifications } from '@/pwa/PhoneNotifications'
import { readWebPush } from '@/pwa/webPush'

vi.mock('@/pwa/webPush', async () => ({
  ...(await vi.importActual<typeof import('@/pwa/webPush')>('@/pwa/webPush')),
  readWebPush: vi.fn(),
  pushSupport: () => 'ok',
  currentSubscription: async () => null,
}))
afterEach(() => { cleanup(); vi.mocked(readWebPush).mockReset() })
const wrap = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><PhoneNotifications signedIn /></QueryClientProvider>)

it('shows the reason once and no turn-on button when the service is not there', async () => {
  vi.mocked(readWebPush).mockRejectedValue(new Error('Phone notifications: the alert relay is not configured'))
  wrap()
  const alert = await screen.findByRole('alert')
  expect(alert.textContent).toBe('Not available here. Phone notifications: the alert relay is not configured')
  expect(screen.queryByRole('button', { name: /Turn on/ })).toBeNull()
})

it('offers turn-on and says no devices yet when the service answers', async () => {
  vi.mocked(readWebPush).mockResolvedValue({ public_key: 'AQID', devices: [] })
  wrap()
  expect(await screen.findByText('No devices yet.')).toBeTruthy()
  expect(await screen.findByRole('button', { name: 'Turn on notifications on this device' })).toBeTruthy()
})
