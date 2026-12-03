// 2026-12-03, Web Push for the Console: the VAPID key must decode from base64url without padding, iOS outside the
// home-screen app must be told to open it from there (Safari tabs get no push), and devices need a readable label.
import { describe, expect, it } from 'vitest'
import { deviceLabel, keyBytes, pushSupport } from '@/pwa/webPush'

const fakeWin = (ua: string, standalone: boolean, push = true) =>
  ({
    navigator: { userAgent: ua, standalone, ...(push ? { serviceWorker: {} } : {}) },
    matchMedia: () => ({ matches: false }),
    ...(push ? { PushManager: class {}, Notification: class {} } : {}),
  }) as unknown as Window

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15'
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15'

describe('webPush', () => {
  it('decodes a base64url key without padding', () => {
    expect([...keyBytes('AQID_-8')]).toEqual([1, 2, 3, 255, 239])
    expect(keyBytes('BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U').length).toBe(65)
  })

  it('asks iOS for the home-screen app, and says when a browser has no push', () => {
    expect(pushSupport(fakeWin(IPHONE, false))).toBe('home-screen')
    expect(pushSupport(fakeWin(IPHONE, true))).toBe('ok')
    expect(pushSupport(fakeWin(MAC, false))).toBe('ok')
    expect(pushSupport(fakeWin(MAC, false, false))).toBe('unsupported')
  })

  it('labels devices', () => {
    expect(deviceLabel(IPHONE)).toBe('iPhone')
    expect(deviceLabel(MAC)).toBe('Mac')
    expect(deviceLabel('curl/8')).toBe('Browser')
  })
})
