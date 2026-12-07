import { OPERATOR_ZONE, operatorTime } from '@/lib/shell/operatorClock'

const DOW = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const

function isNum(raw: string): boolean {
  return /^\d+$/.test(raw)
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function fmtHm(hour: number, minute: number): string {
  return `${pad2(hour)}:${pad2(minute)}`
}

function dowName(raw: string): string | null {
  if (!isNum(raw)) return null
  const n = Number(raw)
  const idx = n === 7 ? 0 : n
  if (idx < 0 || idx > 6) return null
  return DOW[idx]
}

const DOW_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const

function dowShort(n: number): string {
  const idx = n === 7 ? 0 : n
  if (idx < 0 || idx > 6) return String(n)
  return DOW_SHORT[idx]
}

function describeDow(raw: string): string | null {
  if (raw === '*') return null
  if (isNum(raw)) return dowName(raw)
  const rangeMatch = raw.match(/^(\d)-(\d)$/)
  if (rangeMatch) {
    const lo = Number(rangeMatch[1])
    const hi = Number(rangeMatch[2])
    if (lo === 1 && hi === 5) return 'Mon–Fri'
    if (lo === 0 && hi === 6) return null
    return `${dowShort(lo)}–${dowShort(hi)}`
  }
  const parts = raw.split(',')
  if (parts.length > 1 && parts.every(isNum)) {
    return parts.map(p => dowShort(Number(p))).join(', ')
  }
  return null
}

/** The next instant after `now` at hour:min UTC, on UTC weekday `dow` when one is given. */
function nextUtc(hour: number, min: number, dow: number | null, now: number): Date {
  const d = new Date(now)
  d.setUTCHours(hour, min, 0, 0)
  while (d.getTime() <= now || (dow != null && d.getUTCDay() !== dow)) d.setUTCDate(d.getUTCDate() + 1)
  return d
}

/** Weekday, `HH:MM` and zone abbreviation of `at` on the operator's clock (America/Chicago). */
function operatorParts(at: Date): { weekday: string; hm: string; zone: string } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: OPERATOR_ZONE, weekday: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short',
  }).formatToParts(at)
  const get = (t: string) => parts.find(p => p.type === t)?.value ?? ''
  return { weekday: get('weekday'), hm: `${get('hour')}:${get('minute')}`, zone: get('timeZoneName') }
}

/**
 * Human-readable 5-field cron (min hour dom month dow). The crons run on UTC; a fixed time reads on the operator's
 * clock (`Weekly on Monday at 00:00 CST` for `0 6 * * 1` in winter), as at the next run after `now`, so daylight saving reads
 * itself (I100: the Owner reads Chicago time). A weekday range or list whose Chicago day differs from its UTC day keeps
 * UTC rather than shift every day of it. Unknown shapes keep the raw expr.
 */
export function describeCronSchedule(expr: string, now: number = Date.now()): string {
  const fields = expr.trim().split(/\s+/)
  if (fields.length !== 5) return expr
  const [min, hour, dom, month, dow] = fields

  if (min === '*' && hour === '*' && dom === '*' && month === '*' && dow === '*') {
    return 'Every minute'
  }
  if (min.startsWith('*/') && hour === '*' && dom === '*' && month === '*' && dow === '*') {
    const step = min.slice(2)
    return isNum(step) ? `Every ${step} minutes` : expr
  }
  if (hour.startsWith('*/') && min === '0' && dom === '*' && month === '*' && dow === '*') {
    const step = hour.slice(2)
    return isNum(step) ? `Every ${step} hours` : expr
  }
  if (isNum(min) && hour === '*' && dom === '*' && month === '*' && dow === '*') {
    return `Hourly at :${pad2(Number(min))}`
  }
  if (isNum(min) && isNum(hour) && dom === '*' && month === '*') {
    const h = Number(hour), m = Number(min)
    const dowLabel = describeDow(dow)
    if (dow === '*') {
      const t = operatorParts(nextUtc(h, m, null, now))
      return `Daily at ${t.hm} ${t.zone}`
    }
    if (isNum(dow) && dowLabel != null) {
      const t = operatorParts(nextUtc(h, m, Number(dow) % 7, now))
      return `Weekly on ${t.weekday} at ${t.hm} ${t.zone}`
    }
    if (dowLabel != null) {
      const at = nextUtc(h, m, null, now)
      const t = operatorParts(at)
      return t.weekday === DOW[at.getUTCDay()] ? `${dowLabel} at ${t.hm} ${t.zone}` : `${dowLabel} at ${fmtHm(h, m)} UTC`
    }
  }
  if (isNum(min) && isNum(hour) && isNum(dom) && month === '*' && dow === '*') {
    const at = nextUtc(Number(hour), Number(min), null, now)
    const t = operatorParts(at)
    return t.weekday === DOW[at.getUTCDay()]
      ? `Monthly on day ${dom} at ${t.hm} ${t.zone}`
      : `Monthly on day ${dom} at ${fmtHm(Number(hour), Number(min))} UTC`
  }
  return expr
}

export function formatDurationParts(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000))
  const days = Math.floor(totalSec / 86_400)
  const hours = Math.floor((totalSec % 86_400) / 3600)
  const mins = Math.floor((totalSec % 3600) / 60)
  const secs = totalSec % 60
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`
  if (hours > 0) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`
  if (mins > 0) return mins < 5 && secs > 0 ? `${mins}m ${secs}s` : `${mins}m`
  return `${secs}s`
}

/** Countdown / overdue label for a future ISO timestamp. */
export function formatCountdownTo(iso: string | undefined, now = Date.now()): string {
  if (iso == null || iso === '') return '—'
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return '—'
  const delta = t - now
  if (delta <= 0) {
    const late = Math.abs(delta)
    if (late < 60_000) return 'due now'
    return `overdue ${formatDurationParts(late)}`
  }
  return `in ${formatDurationParts(delta)}`
}

export function formatNextRunAt(iso: string | undefined): string {
  if (iso == null || iso === '') return '—'
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return '—'
  return operatorTime(t, { seconds: true })
}

function parseCronSet(field: string, min: number, max: number): Set<number> | null {
  const f = field.trim()
  if (f === '*') return null
  if (f.startsWith('*/')) {
    const step = Number(f.slice(2))
    if (!Number.isFinite(step) || step <= 0) throw new Error(`invalid step: ${field}`)
    const out = new Set<number>()
    for (let v = min; v <= max; v += 1) {
      if (v % step === 0) out.add(v)
    }
    return out
  }
  if (f.includes(',')) {
    return new Set(f.split(',').map(p => Number(p.trim())).filter(n => Number.isFinite(n)))
  }
  const n = Number(f)
  if (!Number.isFinite(n)) throw new Error(`invalid cron field: ${field}`)
  return new Set([n])
}

/**
 * Planned UTC fire times in `[start, end)` for the 5-field crons Market Data uses.
 * Matches Plugin `cronutil.iter_cron_fires` (dom/month must be `*`).
 */
export function iterCronFiresUtc(expr: string, start: Date, end: Date): Date[] {
  const fields = expr.trim().split(/\s+/)
  if (fields.length !== 5) return []
  const [minF, hourF, dom, month, dowF] = fields
  if (dom !== '*' || month !== '*') return []
  let minutes: Set<number> | null
  let hours: Set<number> | null
  let dows: Set<number> | null
  try {
    minutes = parseCronSet(minF, 0, 59)
    hours = parseCronSet(hourF, 0, 23)
    dows = parseCronSet(dowF, 0, 6)
  } catch {
    return []
  }
  const cur = new Date(start.getTime())
  cur.setUTCSeconds(0, 0)
  if (cur.getTime() < start.getTime()) {
    cur.setUTCMinutes(cur.getUTCMinutes() + 1)
  }
  const out: Date[] = []
  while (cur.getTime() < end.getTime()) {
    const cronDow = cur.getUTCDay() // 0=Sun .. 6=Sat — same as our crons
    const okMin = minutes == null || minutes.has(cur.getUTCMinutes())
    const okHour = hours == null || hours.has(cur.getUTCHours())
    const okDow = dows == null || dows.has(cronDow)
    if (okMin && okHour && okDow) out.push(new Date(cur.getTime()))
    cur.setUTCMinutes(cur.getUTCMinutes() + 1)
  }
  return out
}
