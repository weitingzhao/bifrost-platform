// 2026-12-08, task m_01M979X5AQ (Owner 12-06 ~22:15 CT, session local_716b8924): a page's Agent view must read word for
// word what get_brief as=text gives for the same address, from the same text renderer: the page writes no text of its
// own. Both faces here read one platform stub: the page through the engine, get_brief straight from the platform.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { ENGINE_FOR_TESTS, engineFromPlatform } from '@/test/engineAnswers'
import { setEngineLiveSnapshot } from '@/api/engineGroupRead'
import { PlatformAuthContext, type PlatformAuthContextValue } from '@/hooks/platformAuthContext'
import { BriefPage } from '../BriefPage'
import { parseBriefHash } from '../briefSpec'
import { briefTextFromPlatform } from '../briefText'

const NOW = Date.parse('2026-12-08T14:00:00Z')
const viewer: PlatformAuthContextValue = { token: 't', caps: undefined, capsLoading: false, capsError: false, canAdmin: false, canOperate: false, setToken: () => {}, signOut: () => {}, refreshCapabilities: () => {} }
const evaluation = {
  window: { from: '2026-12-01T06:00:00Z', to: '2026-12-08T06:00:00Z', days: 7 },
  readings: [
    { name: 'ci_success_ratio', labels: { pipeline: 'bifrost-ci-platform' }, value: 0.934, unit: 'ratio', samples: 2304, prev: 0.958, prev_status: 'ok', delta: -0.024 },
    { name: 'ci_run_p50_seconds', labels: { pipeline: 'bifrost-ci-platform' }, value: 255, unit: 'seconds', prev: 174.5, prev_status: 'ok', delta: 80.5 },
    { name: 'ci_failures', labels: { pipeline: 'bifrost-ci-platform', failed_task: 'test-api' }, value: 41, unit: 'count', prev: 17, prev_status: 'ok', delta: 24 },
  ],
}
/** The platform: the readings and /health answer, every other read is refused the same way on both faces. */
const platformBody = (path: string): { status: number; body: unknown } =>
  path.startsWith('/api/v1/readings/evaluation') ? { status: 200, body: evaluation }
    : path === '/health' ? { status: 200, body: { namespace: 'bifrost-platform-prod' } }
      : { status: 503, body: { error: 'unavailable' } }
const platform = async (input: RequestInfo | URL) => {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  const u = new URL(raw, 'http://localhost')
  const r = platformBody(u.pathname + u.search)
  return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } })
}

beforeAll(() => { window.matchMedia ??= ((q: string) => ({ matches: false, media: q, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false })) as typeof window.matchMedia })
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '#') })

const pageText = async (hash: string) => {
  window.history.replaceState(null, '', hash)
  vi.stubGlobal('fetch', vi.fn(engineFromPlatform(platform)))
  setEngineLiveSnapshot(ENGINE_FOR_TESTS)
  const r = render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><PlatformAuthContext.Provider value={viewer}><BriefPage /></PlatformAuthContext.Provider></QueryClientProvider>)
  const pre = await waitFor(() => { const p = r.getByTestId('brief-text'); if (!p.textContent) throw new Error('not yet'); return p }, { timeout: 5000 })
  return pre.textContent ?? ''
}
const agentText = (hash: string) => briefTextFromPlatform(parseBriefHash(hash), async path => {
  const r = platformBody(path)
  if (r.status >= 400) throw new Error(`HTTP ${r.status}`)
  return r.body
}, NOW)

/** Why a read failed is said in each face's own words: the page read it through the engine ("ledger-line (engine):
 *  unavailable (HTTP 503)"), get_brief from the platform ("ledger: HTTP 503"). That clause is the one allowed
 *  difference; every other word, number and line must match. */
const failed = (t: string) => t
  .replace(/ ?[\w.-]+(?: [\w.-]+)? \(engine\): (?:unavailable \(HTTP \d+\)|not served by the engine)/g, ' <read failed>')
  .replace(/ ?[\w.-]+ [\w.-]+: unavailable(?=;|$)/gm, ' <read failed>')
  .replace(/ ?[\w.-]+(?: [\w.-]+)?: HTTP \d+/g, ' <read failed>')

describe('Agent view: the page shows what get_brief gives', () => {
  for (const hash of ['#brief?b=ci-runs&as=text', '#brief?b=ci-highlights,ci-runs,ci-duration,ci-queue,ci-failures&as=text', '#brief?b=line-plan&line=10-cockpit&as=text', '#brief?preset=station&as=text',
    // 2026-12-09, 11-station (m_01M9E2ZMM5): a preset with groups said them on the page and not to get_brief.
    '#brief?preset=plugin&as=text', '#brief?preset=map&whole=1&as=text']) {
    it(hash, async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: NOW })
      const page = await pageText(hash)
      expect(failed(page)).toBe(failed(await agentText(hash)))
    })
  }
})
