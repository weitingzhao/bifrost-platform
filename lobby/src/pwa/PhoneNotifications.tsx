import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Button } from '@bifrost/ui'
import { currentSubscription, pushSupport, readWebPush, reportCurrent, sendWebPushTest, turnOff, turnOn } from '@/pwa/webPush'

const KEY = ['notify', 'webpush'] as const
// A finger needs 44 px; a mouse keeps the menu's small buttons.
const TAP = 'pointer-coarse:min-h-11 pointer-coarse:px-3'
const when = (at?: string | null) => (at ? new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '')

/** The push service may rotate a subscription while the app is closed; once signed in, tell the platform the current one. */
export function useReportPushSubscription(signedIn: boolean) {
  useEffect(() => {
    if (signedIn) void reportCurrent().catch(() => undefined)
  }, [signedIn])
}

/** This device's phone notifications (Web Push): turn on from a tap, send a test, turn off, and the devices the platform has. */
export function PhoneNotifications({ signedIn }: { signedIn: boolean }) {
  const qc = useQueryClient()
  const support = pushSupport()
  const state = useQuery({ queryKey: KEY, queryFn: readWebPush, enabled: signedIn, retry: false, staleTime: 15_000 })
  const [subscribed, setSubscribed] = useState<boolean | null>(null)
  const [busy, setBusy] = useState<'' | 'on' | 'test' | 'off'>('')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let live = true
    void currentSubscription().then(s => { if (live) setSubscribed(s != null) }, () => { if (live) setSubscribed(false) })
    return () => { live = false }
  }, [])

  async function run(kind: 'on' | 'test' | 'off', act: () => Promise<void>, done: string) {
    setBusy(kind); setError(''); setNote('')
    try {
      await act()
      setNote(done)
      if (kind !== 'test') setSubscribed(kind === 'on')
      await qc.invalidateQueries({ queryKey: KEY })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy('')
    }
  }

  if (!signedIn) return <p className="m-0 px-2 pb-1.5 text-[var(--text-dense-meta)] text-muted-foreground">Sign in to set up notifications.</p>

  const key = state.data?.public_key ?? ''
  const devices = state.data?.devices ?? []
  return (
    <div className="flex flex-col gap-1.5 px-2 pb-1.5" data-testid="phone-notifications">
      {support === 'home-screen' ? (
        <p className="m-0 text-[var(--text-dense-meta)] text-muted-foreground">Open the Console from its home-screen icon to turn on notifications on this phone.</p>
      ) : support === 'unsupported' ? (
        <p className="m-0 text-[var(--text-dense-meta)] text-muted-foreground">This browser can't receive push notifications.</p>
      ) : state.isError ? (
        <p className="m-0 text-[var(--text-dense-meta)] text-destructive" role="alert">
          Not available here. {state.error instanceof Error ? state.error.message : String(state.error)}
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-1.5">
          {subscribed ? (
            <>
              <Button variant="outline" size="xs" className={TAP} disabled={busy !== ''} onClick={() => void run('test', sendWebPushTest, 'Test sent.')}>
                {busy === 'test' ? 'Sending…' : 'Send test'}
              </Button>
              <Button variant="outline" size="xs" className={TAP} disabled={busy !== ''} onClick={() => void run('off', turnOff, 'Turned off on this device.')}>
                {busy === 'off' ? 'Turning off…' : 'Turn off'}
              </Button>
            </>
          ) : (
            <Button size="xs" className={TAP} disabled={busy !== '' || key === '' || subscribed == null} onClick={() => void run('on', () => turnOn(key), 'On for this device.')}>
              {busy === 'on' ? 'Turning on…' : 'Turn on notifications on this device'}
            </Button>
          )}
        </div>
      )}
      {note ? <p className="m-0 text-[var(--text-dense-meta)] text-muted-foreground" role="status">{note}</p> : null}
      {error ? <p className="m-0 text-[var(--text-dense-meta)] text-destructive" role="alert">{error}</p> : null}
      {state.data?.last_error ? <p className="m-0 text-[var(--text-dense-meta)] text-muted-foreground">Last send failed: {state.data.last_error}</p> : null}
      {devices.length > 0 ? (
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0" aria-label="Devices">
          {devices.map(d => (
            <li key={d.id} className="text-[var(--text-dense-meta)]">
              <span className="font-medium">{d.label || 'Device'}</span>
              <span className="text-muted-foreground"> · {d.service}{d.last_ok ? ` · delivered ${when(d.last_ok)}` : ''}</span>
              {d.last_error ? <span className="block text-destructive">{d.last_error}</span> : null}
            </li>
          ))}
        </ul>
      ) : state.isSuccess ? (
        <p className="m-0 text-[var(--text-dense-meta)] text-muted-foreground">No devices yet.</p>
      ) : null}
    </div>
  )
}
