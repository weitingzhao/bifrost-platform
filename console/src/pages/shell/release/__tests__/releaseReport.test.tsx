import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

// Design review of STG 363b0605e (2026-12-04): the readout 502'd and "This week" kept showing "…"; and the day series
// (series=day) took the readout down with it, so the page does not ask for it while the day card is off.
// 2026-12-05, 10-cockpit/I92 (ZONE-2): the readout goes through the engine (bus · evaluation), which passes the platform
// answer stubbed by `platform` through; `platform` sees the platform route behind each engine read.
const platform = vi.hoisted(() => vi.fn(async (_input: string) => new Response('{"error":"bad gateway"}', { status: 502 })))
vi.mock('@/api/serverContact', async original => {
  const { engineFromPlatform } = await import('@/test/engineAnswers')
  return { ...await original<object>(), serverFetch: engineFromPlatform(platform) }
})
vi.mock('../releaseReportReads', () => ({
  fetchRunning: vi.fn(async () => []),
  fetchQueue: vi.fn(async () => []),
  fetchUnreleased: vi.fn(async () => ({})),
}))

describe('ReleaseReport', () => {
  it('says the week and the day series were not read when the readout fails', async () => {
    const { setEngineLiveSnapshot } = await import('@/api/engineGroupRead')
    const { ENGINE_FOR_TESTS } = await import('@/test/engineAnswers')
    setEngineLiveSnapshot(ENGINE_FOR_TESTS)
    const { ReleaseReport } = await import('../ReleaseReport')
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ReleaseReport /></QueryClientProvider>)
    expect((await screen.findAllByText('not read', undefined, { timeout: 4000 })).length).toBe(6)
    // 2026-12-04: series=day answers 14 days in time on STG and PROD, so the day card reads two weeks; a failed series says so.
    expect(await screen.findByText(/The day series could not be read/, undefined, { timeout: 4000 })).toBeTruthy()
    const urls = platform.mock.calls.map(c => String(c[0]))
    expect(urls.some(u => u.includes('series=day') && u.includes('days=14'))).toBe(true)
    // STG 9bccad318 review (2026-12-04): Landing still said "not measured" and CI by pipeline kept a bare header.
    for (const name of ['CI by pipeline', 'Landing']) {
      const card = screen.getByRole('region', { name })
      expect(within(card).getByText('Not read.')).toBeTruthy()
      expect(within(card).queryByText(/not measured/)).toBeNull()
      expect(within(card).queryByRole('table')).toBeNull()
    }
  })
})
