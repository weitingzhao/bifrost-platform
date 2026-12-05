import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { APPROVAL_TOKEN_STORAGE_KEY } from '@/api/approvals'
import { setEngineLiveSnapshot } from '@/api/engineGroupRead'
import { ENGINE_FOR_TESTS, engineFromPlatform } from '@/test/engineAnswers'
import {
  REQUEST_SUBMITTED_WAITING,
  RequestActionButton,
} from '@/components/shell/RequestActionButton'

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function installStorage(): Storage {
  const mem = new Map<string, string>()
  const store: Storage = {
    get length() {
      return mem.size
    },
    clear() {
      mem.clear()
    },
    getItem(key) {
      return mem.has(key) ? (mem.get(key) ?? null) : null
    },
    key(index) {
      return [...mem.keys()][index] ?? null
    },
    removeItem(key) {
      mem.delete(key)
    },
    setItem(key, value) {
      mem.set(key, String(value))
    },
  }
  Object.defineProperty(window, 'localStorage', { configurable: true, value: store })
  return store
}

function wrapper(children: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

const DIRECT = {
  method: 'POST' as const,
  path: '/api/v1/plugins/ib-gateway/control/reconnect',
  body: { action: 'reconnect_all' },
}

function catalog(tier: string, id = 'sample_action') {
  return [{ id, tier, description: '', params: [] }]
}

// 2026-12-05, 10-cockpit/I92 (ZONE-2): the actions catalog is read through the engine (agents · actions);
// `platform` answers the platform paths behind it and the writes, which still go to the platform.
const platform = vi.fn<typeof fetch>()

describe('RequestActionButton', () => {
  beforeEach(() => {
    installStorage()
    platform.mockReset()
    setEngineLiveSnapshot(ENGINE_FOR_TESTS)
    vi.stubGlobal('fetch', vi.fn(engineFromPlatform(platform)))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    window.localStorage.removeItem(APPROVAL_TOKEN_STORAGE_KEY)
  })

  it('calls the direct endpoint when the approval API says tier B', async () => {
    platform.mockImplementation(async (input, init) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      if (url.endsWith('/api/v1/actions')) return json(catalog('B', 'ib_reconnect'))
      if (url.endsWith('/api/v1/approvals') && method === 'POST') {
        return json({ error: 'call directly', action: 'ib_reconnect', tier: 'B' }, 400)
      }
      if (url.endsWith('/api/v1/plugins/ib-gateway/control/reconnect') && method === 'POST') {
        return json({ ok: true })
      }
      return json({ error: `unexpected ${method} ${url}` }, 500)
    })

    render(
      wrapper(
        <RequestActionButton
          action="ib_reconnect"
          label="Reconnect"
          reason="socket dropped"
          direct={DIRECT}
        />,
      ),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Reconnect' }))
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('Done')
    })

    const urls = platform.mock.calls.map(call => String(call[0]))
    expect(urls.some(url => url.endsWith('/api/v1/actions'))).toBe(true)
    expect(urls.some(url => url.endsWith('/api/v1/plugins/ib-gateway/control/reconnect'))).toBe(true)
    expect(urls.some(url => url.includes('/approve'))).toBe(false)
  })

  it.each(['C', 'D'] as const)(
    'creates an approval for tier %s and waits when no token is saved',
    async tier => {
      platform.mockImplementation(async (input, init) => {
        const url = String(input)
        const method = init?.method ?? 'GET'
        if (url.endsWith('/api/v1/actions')) return json(catalog(tier, 'cordon_node'))
        if (url.endsWith('/api/v1/approvals') && method === 'POST') {
          return json(
            { id: 'ap-9', action: 'cordon_node', tier, status: 'pending' },
            201,
          )
        }
        return json({ error: `unexpected ${method} ${url}` }, 500)
      })

      render(
        wrapper(
          <RequestActionButton
            action="cordon_node"
            label="Request cordon"
            reason="patch the node"
            rollback="uncordon"
            params={{ name: 'node-a' }}
            direct={{ method: 'POST', path: '/api/v1/cluster/nodes/node-a/cordon' }}
          />,
        ),
      )
      fireEvent.click(screen.getByRole('button', { name: 'Request cordon' }))
      await waitFor(() => {
        expect(screen.getByRole('status').textContent).toContain(REQUEST_SUBMITTED_WAITING)
      })
      expect(screen.queryByRole('dialog')).toBeNull()
      const urls = platform.mock.calls.map(call => String(call[0]))
      expect(urls.some(url => url.endsWith('/api/v1/actions'))).toBe(true)
      expect(urls.some(url => url.endsWith('/api/v1/cluster/nodes/node-a/cordon'))).toBe(false)
      expect(urls.some(url => url.includes('/approve'))).toBe(false)
    },
  )

  it('links to the request page and never approves in place, even with a saved token', async () => {
    window.localStorage.setItem(APPROVAL_TOKEN_STORAGE_KEY, 'admin-token')
    platform.mockImplementation(async (input, init) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      if (url.endsWith('/api/v1/actions')) return json(catalog('C', 'gitops_rollback_app'))
      if (url.endsWith('/api/v1/approvals') && method === 'POST') {
        return json(
          { id: 'ap-1', action: 'gitops_rollback_app', tier: 'C', status: 'pending' },
          201,
        )
      }
      return json({ error: `unexpected ${method} ${url}` }, 500)
    })

    render(
      wrapper(
        <RequestActionButton
          action="gitops_rollback_app"
          label="Request rollback"
          reason="bad prod revision"
          direct={{ method: 'POST', path: '/api/v1/gitops/apps/prod/rollback' }}
        />,
      ),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Request rollback' }))
    const link = await screen.findByRole('link', { name: 'Open request' })
    expect(link.getAttribute('href')).toBe('#approvals?id=ap-1')
    expect(screen.getByRole('status').textContent).toContain(`${REQUEST_SUBMITTED_WAITING} (C)`)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
    const urls = platform.mock.calls.map(call => String(call[0]))
    expect(urls.some(url => url.includes('/approve'))).toBe(false)
  })
})
