const SERVICE_WORKER_URL = '/sw.js'

/**
 * Registers the home-screen app's service worker (offline shell and web push). Production builds in a secure context
 * only — browsers refuse it on plain http, and the dev server must never be cached.
 */
export function registerServiceWorker(
  env: { prod: boolean } = { prod: import.meta.env.PROD },
  win: Window = window,
): boolean {
  if (!env.prod || !win.isSecureContext || !('serviceWorker' in win.navigator)) return false
  // A notification tap on a window the worker cannot navigate arrives as a message: open its same-origin path here.
  win.navigator.serviceWorker.addEventListener('message', event => {
    const d = event.data as { type?: string; url?: string } | null
    if (d?.type === 'bifrost-open' && typeof d.url === 'string' && d.url.startsWith('/') && !d.url.startsWith('//')) win.location.assign(d.url)
  })
  win.addEventListener('load', () => {
    void win.navigator.serviceWorker.register(SERVICE_WORKER_URL, { scope: '/' }).catch(() => undefined)
  })
  return true
}
