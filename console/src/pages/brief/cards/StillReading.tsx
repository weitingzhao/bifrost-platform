import { useEffect, useState } from 'react'

/** After this long a card says what it is still reading and for how long (BRIEF-SPEC 5j). */
const SAY_AFTER_MS = 3000
/** After this long it says the read is slow, in the warning colour. */
const SLOW_AFTER_MS = 10_000

/** Seconds since the component was first drawn, ticking once a second. */
function useWaited(): number {
  const [from] = useState(() => Date.now())
  const [now, setNow] = useState(from)
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(t)
  }, [])
  return now - from
}

/** The placeholder of a card or block still reading: bars where its number and lines will be, then what it waits for
 *  and how long it has waited, so a slow read is said where it is, not by a blank page. */
export function StillReading({ what }: { what: readonly string[] }) {
  const ms = useWaited()
  const s = Math.round(ms / 1000)
  return (
    <div className="still-reading" aria-busy="true" data-slow={ms >= SLOW_AFTER_MS ? '' : undefined}>
      <i className="still-reading-bar" data-w="value" aria-hidden="true" />
      <i className="still-reading-bar" data-w="line" aria-hidden="true" />
      <i className="still-reading-bar" data-w="short" aria-hidden="true" />
      <span className="still-reading-say" aria-live="polite">{ms >= SAY_AFTER_MS ? `${ms >= SLOW_AFTER_MS ? 'slow: ' : ''}still reading ${what.join(', ')} · ${s} s` : 'reading…'}</span>
    </div>
  )
}
