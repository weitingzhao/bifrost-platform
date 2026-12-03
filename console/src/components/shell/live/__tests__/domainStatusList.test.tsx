// LANE-UIDESIGN 2026-12-03: the status menu had no per-domain states (design line's gap list); it shows the map's
// lights per domain, and a read that failed is said as not read, never as ok or as no domains.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const read = vi.hoisted(() => ({ value: { data: undefined as unknown, error: null as unknown } }))
vi.mock('@/domains/foundation/observation-access/domainStatus', () => ({
  LIGHTS_ONLY: 'domains',
  useDomainStatusObservation: () => read.value,
}))

import { DomainStatusList } from '../LiveFrame'

const mount = () => render(<QueryClientProvider client={new QueryClient()}><DomainStatusList /></QueryClientProvider>)
afterEach(() => { read.value = { data: undefined, error: null }; window.location.hash = '' })

describe('DomainStatusList', () => {
  it('says reading before the first answer', () => {
    mount()
    expect(screen.getByText('Reading…')).toBeTruthy()
  })
  it('lists each domain with the platform word and opens the domain on a press', () => {
    read.value = { data: { version: 1, domains: [{ id: 'foundation', name: 'Foundation', overall: 'ok' }, { id: 'compute', overall: 'fail' }] }, error: null }
    mount()
    expect(screen.getByText('Foundation')).toBeTruthy()
    expect(screen.getByText('compute')).toBeTruthy()
    fireEvent.click(screen.getByText('compute'))
    expect(window.location.hash).toBe('#status?domain=compute')
  })
  it('keeps the domains it last read as unknown and names why when the read fails', () => {
    read.value = { data: { version: 1, domains: [{ id: 'foundation', overall: 'ok' }] }, error: new Error('HTTP 502') }
    mount()
    expect(screen.getByText('Not read: HTTP 502')).toBeTruthy()
    expect(screen.queryByText('ok')).toBeNull()
    expect(screen.getByText('unknown')).toBeTruthy()
  })
})
