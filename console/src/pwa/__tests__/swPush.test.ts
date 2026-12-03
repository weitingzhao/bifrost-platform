// 2026-12-03, Web Push: the relay sends {title, body, url, tag?}. These run the real public/sw.js: a push shows the
// notification, a tap opens the app at that url, and a url on another origin becomes the home page (control case).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'

const source = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../public/sw.js'), 'utf8')
const ORIGIN = 'https://ops.bifrost.lan'

function worker(windows: Array<{ url: string; focus: () => Promise<void>; navigate?: (u: string) => Promise<void>; postMessage: (m: unknown) => void }> = []) {
  const listeners: Record<string, (e: unknown) => void> = {}
  const showNotification = vi.fn(async () => undefined)
  const openWindow = vi.fn(async () => null)
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (t: string, f: (e: unknown) => void) => { listeners[t] = f },
    skipWaiting() {},
    registration: { showNotification, pushManager: { subscribe: vi.fn(async () => ({})) } },
    clients: { claim: async () => {}, matchAll: async () => windows, openWindow },
  }
  new Function('self', 'caches', 'fetch', source)(self, {}, async () => new Response(''))
  const fire = async (type: string, e: object) => {
    let wait: Promise<unknown> = Promise.resolve()
    listeners[type]({ ...e, waitUntil: (p: Promise<unknown>) => { wait = p } })
    await wait
  }
  return { fire, showNotification, openWindow }
}

const tap = (url: string) => ({ notification: { close: vi.fn(), data: { url } } })

describe('sw.js: web push', () => {
  it('shows the pushed notification with a same-origin url', async () => {
    const w = worker()
    await w.fire('push', { data: { json: () => ({ title: 'Plan moved', body: 'On PROD', url: '/#loop?trace=plan', tag: 'a1' }) } })
    expect(w.showNotification).toHaveBeenCalledWith('Plan moved', expect.objectContaining({ body: 'On PROD', tag: 'a1', data: { url: '/#loop?trace=plan' } }))
  })

  it('opens the app at the url when no window is open, and never another origin', async () => {
    const w = worker()
    await w.fire('notificationclick', tap('/#loop?trace=plan'))
    await w.fire('notificationclick', tap('https://evil.example/x'))
    expect(w.openWindow.mock.calls).toEqual([['/#loop?trace=plan'], ['/']])
  })

  it('focuses an open window and moves it to the url', async () => {
    const win = { url: `${ORIGIN}/#home`, focus: vi.fn(async () => undefined), navigate: vi.fn(async () => undefined), postMessage: vi.fn() }
    const w = worker([win])
    await w.fire('notificationclick', tap('/#crew'))
    expect(win.focus).toHaveBeenCalled()
    expect(win.navigate).toHaveBeenCalledWith('/#crew')
    expect(w.openWindow).not.toHaveBeenCalled()
  })
})
