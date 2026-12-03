import { authedFetch } from '@/api/client'

/*
 * Phone notifications through Web Push: this device subscribes with the relay's public key and the platform keeps the
 * subscription (admin routes, proxied to the relay). iOS only pushes to a page opened from the home screen, and only
 * asks for permission from a tap.
 */

const BASE = '/api/v1/notify/webpush'

export type WebPushDevice = { id: string; label: string; service: string; created_at: string; last_ok?: string | null; last_error?: string | null }
export type WebPushState = { public_key: string; devices: WebPushDevice[]; sent?: number; last_error?: string | null }

export const readWebPush = async (): Promise<WebPushState> => (await authedFetch('Phone notifications', BASE)).json() as Promise<WebPushState>
export const sendWebPushTest = async (): Promise<void> => { await authedFetch('Test notification', `${BASE}/test`, { method: 'POST' }) }

/** What this device can do: no support at all, needs the home-screen app (iOS), or ready. */
export function pushSupport(win: Window = window): 'unsupported' | 'home-screen' | 'ok' {
  const nav = win.navigator as Navigator & { standalone?: boolean }
  const standalone = win.matchMedia?.('(display-mode: standalone)').matches === true || nav.standalone === true
  const ios = /iPhone|iPad|iPod/.test(nav.userAgent)
  if (ios && !standalone) return 'home-screen'
  if (!('serviceWorker' in nav) || !('PushManager' in win) || !('Notification' in win)) return 'unsupported'
  return 'ok'
}

/** A VAPID public key (base64url) as the bytes pushManager.subscribe wants. */
export function keyBytes(base64url: string): Uint8Array {
  const b64 = base64url.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (base64url.length % 4)) % 4)
  const raw = atob(b64)
  return Uint8Array.from(raw, c => c.charCodeAt(0))
}

/** A label for this device the list can tell apart. */
export function deviceLabel(ua: string = navigator.userAgent): string {
  if (/iPhone/.test(ua)) return 'iPhone'
  if (/iPad/.test(ua)) return 'iPad'
  if (/Android/.test(ua)) return 'Android'
  if (/Macintosh/.test(ua)) return 'Mac'
  return 'Browser'
}

async function registration(): Promise<ServiceWorkerRegistration> {
  const reg = await navigator.serviceWorker.getRegistration('/')
  if (!reg) throw new Error('The app\'s service worker is not running here (open the Console from the home-screen icon).')
  return reg
}

export async function currentSubscription(): Promise<PushSubscription | null> {
  if (pushSupport() !== 'ok') return null
  const reg = await navigator.serviceWorker.getRegistration('/')
  return reg ? reg.pushManager.getSubscription() : null
}

const report = (sub: PushSubscription) => authedFetch('Phone notifications', `${BASE}/subscriptions`, { method: 'POST', body: JSON.stringify({ ...sub.toJSON(), label: deviceLabel() }) })

/** Must run from a tap: asks for permission, subscribes this device and tells the platform. */
export async function turnOn(publicKey: string): Promise<void> {
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') throw new Error(permission === 'denied' ? 'Notifications are blocked for this app in Settings.' : 'Permission was not given.')
  const reg = await registration()
  const sub = (await reg.pushManager.getSubscription()) ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) as BufferSource })
  await report(sub)
}

export async function turnOff(): Promise<void> {
  const sub = await currentSubscription()
  if (!sub) return
  const endpoint = sub.endpoint
  await sub.unsubscribe()
  await authedFetch('Phone notifications', `${BASE}/subscriptions`, { method: 'DELETE', body: JSON.stringify({ endpoint }) })
}

/** On open: the push service may have rotated the subscription while the app was closed; report the current one. */
export async function reportCurrent(): Promise<boolean> {
  const sub = await currentSubscription()
  if (!sub) return false
  await report(sub)
  return true
}
