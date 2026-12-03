import { describe, expect, it, vi } from 'vitest'
import { syncAppBadge } from '@/pwa/appBadge'
import { buildIdentity, buildsDiffer, moduleScriptSrc } from '@/pwa/consoleBuild'
import { registerServiceWorker } from '@/pwa/serviceWorker'

function badgingNavigator() {
  return {
    setAppBadge: vi.fn(async () => undefined),
    clearAppBadge: vi.fn(async () => undefined),
  }
}

describe('app badge', () => {
  it('sets the count, and clears on zero or unknown', () => {
    const nav = badgingNavigator()
    syncAppBadge(3, nav as unknown as Navigator)
    expect(nav.setAppBadge).toHaveBeenCalledWith(3)
    syncAppBadge(0, nav as unknown as Navigator)
    syncAppBadge(null, nav as unknown as Navigator)
    expect(nav.clearAppBadge).toHaveBeenCalledTimes(2)
  })

  it('does nothing without the Badging API', () => {
    expect(() => syncAppBadge(3, {} as Navigator)).not.toThrow()
  })
})

describe('console build identity', () => {
  it('reads the hashed module script from a fresh index.html', () => {
    const html =
      '<!doctype html><script type="module" crossorigin src="/assets/index-new.js"></script>'
    expect(moduleScriptSrc(html)).toBe('/assets/index-new.js')
    expect(moduleScriptSrc('<!doctype html><p>offline</p>')).toBeNull()
    expect(buildIdentity('https://ops.example/assets/index-new.js')).toBe('/assets/index-new.js')
    expect(buildsDiffer('/assets/index-old.js', '/assets/index-new.js')).toBe(true)
    expect(buildsDiffer('/assets/index-same.js', 'https://ops.example/assets/index-same.js')).toBe(false)
  })
})

describe('service worker registration', () => {
  function fakeWindow(secure: boolean) {
    const register = vi.fn(async () => ({}))
    const listeners: Array<() => void> = []
    const messages: Array<(e: { data: unknown }) => void> = []
    const assign = vi.fn()
    const win = {
      isSecureContext: secure,
      location: { assign },
      navigator: { serviceWorker: { register, addEventListener: (_type: string, fn: (e: { data: unknown }) => void) => messages.push(fn) } },
      addEventListener: (_type: string, fn: () => void) => listeners.push(fn),
    }
    return { win: win as unknown as Window, register, listeners, messages, assign }
  }

  // 2026-12-03, Web Push: a notification tap on a window the worker cannot navigate is posted to the page; it must
  // open only a same-origin path (control: '//evil' and a full URL are ignored).
  it('opens the same-origin path a notification tap posts, and nothing else', () => {
    const { win, messages, assign } = fakeWindow(true)
    registerServiceWorker({ prod: true }, win)
    messages.forEach(fn => fn({ data: { type: 'bifrost-open', url: '/#loop?trace=plan' } }))
    messages.forEach(fn => fn({ data: { type: 'bifrost-open', url: '//evil.example/x' } }))
    messages.forEach(fn => fn({ data: { type: 'bifrost-open', url: 'https://evil.example/' } }))
    messages.forEach(fn => fn({ data: { type: 'other', url: '/x' } }))
    expect(assign.mock.calls).toEqual([['/#loop?trace=plan']])
  })

  it('registers /sw.js on a production build in a secure context', () => {
    const { win, register, listeners } = fakeWindow(true)
    expect(registerServiceWorker({ prod: true }, win)).toBe(true)
    listeners.forEach(fn => fn())
    expect(register).toHaveBeenCalledWith('/sw.js', { scope: '/' })
  })

  it('skips dev builds and plain http', () => {
    expect(registerServiceWorker({ prod: false }, fakeWindow(true).win)).toBe(false)
    expect(registerServiceWorker({ prod: true }, fakeWindow(false).win)).toBe(false)
  })
})
