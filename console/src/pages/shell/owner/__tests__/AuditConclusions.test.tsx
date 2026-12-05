// 2026-11-24 PROD: Command → Audit conclusions said "engine unreachable: HTTP …" for the Owner, because the page read only
// /engine/v1/agents and PROD had no engine yet (箭10). Since 2026-12-05 (10-cockpit/I92) the page reads only the engine;
// where the engine does not list the read it says so.
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, expect, it, vi } from 'vitest'

const env = vi.hoisted(() => ({ viewer_env: 'prod', fail: false }))
const direct = vi.hoisted(() => [] as string[])
const engine = vi.hoisted(() => [] as string[])
vi.mock('@/api/core', () => ({ fetchSelfHealth: async () => ({ viewer_env: env.viewer_env }) }))
vi.mock('@/api/engineLive', async importOriginal => ({ ...(await importOriginal<typeof import('@/api/engineLive')>()), useEngineLive: () => engineLiveFor(env.viewer_env) }))
vi.mock('@/api/approvals', () => ({
  viewerRead: async (_label: string, path: string) => {
    direct.push(path)
    if (env.fail) throw new Error('Law register: HTTP 403 viewer token required')
    const body = path === '/api/v1/agentrt/laws'
      ? { laws: [{ law: '83', version: 2, op: 'amend', text: 't', status: '已批', source: 'c', at: 'x', plan_item: 'R6:6.11', counts: { reached: 0, missed: 1, unmeasured: 0 }, steps: [{ plan_node_id: 'R6:6.11-4', title: 's4：升级｜量法：x。现在：y', grade: '没达到' }] }] }
      : { events: [] }
    return new Response(JSON.stringify(body))
  },
}))
vi.mock('@/api/engine', async importOriginal => ({
  ...(await importOriginal<typeof import('@/api/engine')>()),
  readEngine: async (path: string, opts: { query?: Record<string, string> }) => {
    engine.push(path + '?' + new URLSearchParams(opts.query).toString())
    return { reached: true, model: 'agents', capturedAt: 'x', identity: null, evidence: [], data: opts.query?.read === 'laws' ? { laws: [] } : { events: [] } }
  },
}))
import { AuditConclusions } from '../AuditConclusions'
import { engineLiveFor } from '@/test/engineLive'

afterEach(() => { cleanup(); direct.length = 0; engine.length = 0; env.fail = false })
const show = () => render(<QueryClientProvider client={new QueryClient()}><AuditConclusions /></QueryClientProvider>)

// 2026-12-05, 10-cockpit/I92 (ZONE-2): where the engine does not serve the laws read, the page read the platform
// directly; it now says the engine does not serve it and reads nothing from the platform.
it('says the engine does not serve the laws where it does not list them, and reads nothing from the platform', async () => {
  env.viewer_env = 'prod'
  show()
  expect(await screen.findByText(/could not be read: laws \(engine\): not served by the engine/)).toBeTruthy()
  expect(direct).toEqual([])
  expect(engine).toEqual([])
})

it('reads through the engine on STG (control)', async () => {
  env.viewer_env = 'stg'
  show()
  await waitFor(() => expect(engine.some(e => e.includes('read=laws'))).toBe(true))
  expect(direct).toEqual([])
})
