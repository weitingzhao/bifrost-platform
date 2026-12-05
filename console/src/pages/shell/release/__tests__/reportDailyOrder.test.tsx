import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

// STG 2a0df3630 review (2026-12-04): asked together on a cold read, the day series (19–28 s) pushed the week's readout
// past its timeout and the whole week went missing; the day series now starts once the week has settled.
let settleWeek: (r: Response) => void = () => {}
// 2026-12-05, 10-cockpit/I92 (ZONE-2): the readout goes through the engine (bus · evaluation), which passes the platform
// answer stubbed by `platform` through; `platform` sees the platform route behind each engine read.
const platform = vi.hoisted(() => vi.fn((url: string) => url.includes('series=day')
  ? Promise.resolve(new Response(JSON.stringify({ window: { days: 7 }, series: [] })))
  : new Promise<Response>(res => { settleWeek = res })))
vi.mock('@/api/serverContact', async original => {
  const { engineFromPlatform } = await import('@/test/engineAnswers')
  return { ...await original<object>(), serverFetch: engineFromPlatform(platform) }
})
vi.mock('../releaseReportReads', () => ({ fetchRunning: vi.fn(async () => []), fetchQueue: vi.fn(async () => []), fetchUnreleased: vi.fn(async () => ({})) }))

describe('ReleaseReport', () => {
  it('asks for the day series only after the week readout has answered', async () => {
    const { setEngineLiveSnapshot } = await import('@/api/engineGroupRead')
    const { ENGINE_FOR_TESTS } = await import('@/test/engineAnswers')
    setEngineLiveSnapshot(ENGINE_FOR_TESTS)
    const { ReleaseReport } = await import('../ReleaseReport')
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ReleaseReport /></QueryClientProvider>)
    const asked = () => platform.mock.calls.map(c => String(c[0]))
    await waitFor(() => expect(asked().some(u => u.includes('readings/evaluation') && !u.includes('series=day'))).toBe(true))
    expect(asked().some(u => u.includes('series=day'))).toBe(false)
    expect(screen.getByText('Reading the week first, then 14 days…')).toBeTruthy()
    settleWeek(new Response(JSON.stringify({ window: { days: 7 }, readings: [] })))
    await waitFor(() => expect(asked().some(u => u.includes('series=day'))).toBe(true))
  })
})
