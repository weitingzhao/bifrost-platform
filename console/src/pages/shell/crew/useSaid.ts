import { useEffect, useState } from 'react'
import { fetchSaid, mergeSaid, SaidStreamError, type SaidGap, type SaidLine } from '@/api/saidStream'
import { DEMO } from './saidDemo.fixture'

/*
 * One session's stream, followed while the desk is open: the first read takes what the platform holds, then each
 * read waits up to 25 s for more (long poll). Not admin stops the loop; not heard yet asks again every 30 s.
 * ?said=demo shows made-up lines, for looking at the column before the stream is on an environment.
 */

export type Said = { lines: SaidLine[]; gap: SaidGap | null; message: string | null; live: boolean; demo?: boolean }

const demoOn = () => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('said') === 'demo'

export function useSaid(session: string | null): Said {
  const [said, setSaid] = useState<Said>({ lines: [], gap: null, message: null, live: false })
  useEffect(() => {
    setSaid({ lines: [], gap: null, message: null, live: false })
    if (!session) return
    if (demoOn()) {
      let i = 0
      const t0 = Date.now() - DEMO.length * 9000
      const push = () => {
        const [role, kind, text] = DEMO[i % DEMO.length]
        const line: SaidLine = { seq: i + 1, id: `demo-${i}`, at: new Date(t0 + i * 9000).toISOString(), role, kind, text, redacted: i === 5 }
        i += 1
        setSaid(s => ({ ...s, live: true, demo: true, lines: mergeSaid(s.lines, [line]) }))
      }
      // The first turn at once, then the rest arriving as if live; it stops at the end rather than repeat.
      for (let k = 0; k < 9; k++) push()
      const id = window.setInterval(() => (i < DEMO.length ? push() : window.clearInterval(id)), 2500)
      return () => window.clearInterval(id)
    }
    const ctl = new AbortController()
    let after = 0
    let first = true
    void (async () => {
      while (!ctl.signal.aborted) {
        try {
          const page = await fetchSaid(session, after, first ? 0 : 25, ctl.signal)
          first = false
          after = page.next
          setSaid(s => ({ lines: mergeSaid(s.lines, page.lines), gap: null, message: null, live: true }))
        } catch (e) {
          if (ctl.signal.aborted) return
          const gap = e instanceof SaidStreamError ? e.gap : 'error'
          setSaid(s => ({ ...s, gap, message: e instanceof Error ? e.message : String(e), live: false }))
          if (gap === 'forbidden') return
          await new Promise(r => setTimeout(r, gap === 'not_heard' ? 30_000 : 10_000))
        }
      }
    })()
    return () => ctl.abort()
  }, [session])
  return said
}
