import { ago } from '../progress/attemptActionWords'
export { ago } from '../progress/attemptActionWords'
import { counted } from '@/api/alertCount'
import type { TelemetryAlertEntry } from '@/api/clusterTypes'
import { annotateExpectedNeutralAlerts } from '@/lib/observability/alertMapping'
import { nsFilterForNamespace, NO_GROUPS, type NamespaceGroups } from '@/lib/cluster/namespaceCatalog'
import type { MappedAlert } from '@/lib/observability/types'
import { mergedWaitingCount, type WaitingItem } from '@/pages/shell/needs-you/mergedNeedsYou'
import type { NeedsYouCount } from '@/pages/shell/needs-you/needsYouModel'
import type { ConsoleNavBadge } from '@/components/shell/ConsoleNavSlotItem'
import { standbyVerdict, type StandbyEvidence } from './standbyEvidence'

/**
 * The Owner Console (ISSUE-53): what is his to do first, then what is worth a look, the
 * work, the system and the data. Each block answers "do I have to act, whose is it, what next";
 * the evidence stays on the detail pages.
 */

export type Tone = 'ok' | 'attention' | 'fail' | 'warn' | 'info' | 'muted' | 'unknown'

/** One row the Owner reads: what, since when, whose, and where to go. */
export type OwnerRow = {
  id: string
  title: string
  detail: string
  tone: Tone
  href?: string
  action?: string
  since?: string
  whose?: string
  /** A goal draft for the chief of staff; the Owner edits and sends it himself. */
  goalDraft?: string
}

/** Lamp colours of the console, one per tone. */
export const TONE_COLOR: Record<Tone, string> = {
  ok: 'var(--color-lamp-green)',
  attention: 'var(--color-lamp-yellow)',
  warn: 'var(--color-lamp-yellow)',
  fail: 'var(--color-lamp-red)',
  info: 'var(--color-info)',
  muted: 'var(--color-lamp-gray)',
  unknown: 'var(--color-lamp-gray)',
}

/*
 * Which alerts are the Owner's is said by the alert rules themselves (monitoring/bifrost-alerting-rules): a rule that
 * only his hands can clear carries labels.owner_hands="true", a notice for him carries owner_notice="true", and both
 * carry their words in annotations.owner_title / owner_detail. Alerts that are one event share labels.same_event; when
 * one of them is the Owner's or a notice, the others are told with it once. No alert name is listed here.
 */
type Said = { title: string; detail: string }
const saidOf = (alert: MappedAlert, label: 'owner_hands' | 'owner_notice'): Said | null =>
  alert.labels[label] === 'true' ? { title: alert.annotations.owner_title || alert.annotations.summary || alert.name, detail: alert.annotations.owner_detail || '' } : null

/** A waiting item from Needs you, as a row of Yours. */
export function waitingRow(item: WaitingItem): OwnerRow {
  return { id: item.id, title: item.title, detail: item.instruction, tone: 'attention', href: item.href, action: 'Open', since: item.since }
}

export type AlertSplit = {
  yours: OwnerRow[]
  worth: OwnerRow[]
  /** Planned standby (proven), catalog noise and info: counted, not listed. */
  noise: number
  /** Told once with an Owner alert or a notice (the IB plugin degraded with the slot without TWS). */
  merged: number
  critical: number
  warning: number
  /** Listed, but the rule gives no severity label, so the page does not rank them. */
  unrated: number
  /** Every firing alert, counted with alertCount like the frame's corner: noise + merged + critical + warning + unrated. */
  total: number
}

function alertTitle(alert: MappedAlert): string {
  const l = alert.labels
  if (alert.name === 'TargetDown') return `${l.job || l.service || 'Scrape'} targets down`
  if (alert.name === 'KubeJobFailed') return `Job ${l.job_name || 'unknown'} failed`
  if (alert.name === 'KubePodNotReady') return `Pod ${l.pod || 'unknown'} not ready`
  if (alert.name.startsWith('KubeDaemonSet')) return `DaemonSet ${l.daemonset || 'unknown'} ${alert.name === 'KubeDaemonSetMisScheduled' ? 'mis-scheduled' : 'rollout stuck'}`
  return alert.annotations.summary || alert.name
}

function alertDetail(alert: MappedAlert, now: number): string {
  const l = alert.labels
  // kube-state-metrics' own pod label is the exporter's, not where the trouble is.
  const where = [l.namespace, l.pod && alert.name !== 'KubePodNotReady' && l.container !== 'kube-state-metrics' ? l.pod : ''].filter(Boolean).join(' · ')
  return [alert.severity, where, `since ${ago(alert.activeAt, now)}`].filter(Boolean).join(' · ')
}

/*
 * How bad an alert is comes from its rule's own severity label; which domain it belongs to comes from the map's
 * ownership of its namespace. The page keeps no table of alert names for either.
 */
function ownerAlert(raw: TelemetryAlertEntry, index: number): MappedAlert {
  const labels = raw.labels ?? {}
  const annotations = raw.annotations ?? {}
  const name = labels.alertname ?? `alert-${index}`
  const sev = (labels.severity ?? '').toLowerCase()
  const severity = sev === 'critical' || sev === 'warning' || sev === 'info' ? sev : sev === 'none' ? 'info' : 'unknown'
  return {
    id: `${name}:${labels.instance ?? labels.pod ?? labels.namespace ?? index}`,
    name,
    state: (raw.state ?? 'unknown').toLowerCase(),
    severity,
    domain: null,
    mapped: severity !== 'unknown',
    env: 'shared',
    summary: annotations.summary ?? annotations.description ?? name,
    activeAt: raw.active_at,
    labels,
    annotations,
  }
}

const ownerDomain = (alert: MappedAlert, groups: NamespaceGroups): string | null => {
  const ns = alert.labels.namespace ?? alert.labels.exported_namespace ?? ''
  const d = ns ? nsFilterForNamespace(ns, groups) : 'all'
  return d === 'all' ? null : d
}

/**
 * The alerts the shared rule counts (alertCount's `counted`: firing, no watchdog, no drill), so the
 * parts add up to the frame's "Alerts n firing" (one fact, one number). Standby noise
 * needs the cluster's evidence (`standbyEvidence.ts`); without it every alert stays real.
 */
export function splitAlerts(alerts: readonly TelemetryAlertEntry[], evidence: StandbyEvidence | null, now: number, groups: NamespaceGroups = NO_GROUPS): AlertSplit {
  const firing = alerts.filter(counted)
  const mapped = annotateExpectedNeutralAlerts(firing.map(ownerAlert))
  const out: AlertSplit = { yours: [], worth: [], noise: 0, merged: 0, critical: 0, warning: 0, unrated: 0, total: firing.length }
  const real: MappedAlert[] = []
  const likely: MappedAlert[] = []
  for (const alert of mapped) {
    if (alert.severity === 'unknown') {
      out.unrated += 1
      out.worth.push({ id: alert.id, title: alertTitle(alert), detail: alertDetail(alert, now), tone: 'unknown', since: alert.activeAt,
        whose: 'The rule gives no severity label' })
      continue
    }
    const severe = alert.severity === 'critical' || alert.severity === 'warning'
    const standby = severe && !alert.expectedNeutral ? standbyVerdict(alert, evidence) : 'noise'
    if (!severe || alert.expectedNeutral || standby === 'noise') out.noise += 1
    else if (standby === 'likely') likely.push(alert)
    else real.push(alert)
  }
  const told = real.filter(a => saidOf(a, 'owner_hands') || saidOf(a, 'owner_notice'))
  const toldEvents = new Set(told.map(a => a.labels.same_event).filter(Boolean))
  for (const alert of real) {
    if (!told.includes(alert) && alert.labels.same_event && toldEvents.has(alert.labels.same_event)) {
      out.merged += 1
      continue
    }
    if (alert.severity === 'critical') out.critical += 1
    else out.warning += 1
    const tone: Tone = alert.severity === 'critical' ? 'fail' : 'warn'
    const owner = saidOf(alert, 'owner_hands')
    if (owner) {
      out.yours.push({ id: alert.id, title: owner.title, detail: `${owner.detail} Since ${ago(alert.activeAt, now)}.`.trim(), tone, since: alert.activeAt })
      continue
    }
    const said = saidOf(alert, 'owner_notice')
    if (said) {
      out.worth.push({ id: alert.id, title: said.title, detail: `${said.detail} Since ${ago(alert.activeAt, now)}.`.trim(), tone: 'warn',
        since: alert.activeAt, whose: 'A notice: nothing waits on you' })
      continue
    }
    const title = alertTitle(alert)
    const domain = ownerDomain(alert, groups)
    out.worth.push({ id: alert.id, title, detail: alertDetail(alert, now), tone, since: alert.activeAt, whose: domain ? `${domain} · no goal yet` : 'No goal yet',
      goalDraft: `Find out why "${title}" (${alert.name}) has been firing since ${alert.activeAt?.slice(0, 16).replace('T', ' ') ?? 'it started'} UTC, and fix the cause or say why it should keep firing.` })
  }
  if (likely.length) {
    // Listed, as one row: the counts fit the standby node, but nothing says which pod is short.
    for (const alert of likely) {
      if (alert.severity === 'critical') out.critical += 1
      else out.warning += 1
    }
    const sets = [...new Set(likely.map(a => a.labels.daemonset).filter(Boolean))]
    const nodes = (evidence?.nodes ?? []).map(n => n.name).join(', ')
    const since = likely.map(a => a.activeAt ?? '').filter(Boolean).sort()[0]
    out.worth.push({ id: 'standby-daemonsets', title: `${plural(likely.length, 'DaemonSet alert')} that fit ${nodes} being on standby`,
      detail: `${sets.join(', ')} · since ${ago(since, now)}`, tone: likely.some(a => a.severity === 'critical') ? 'fail' : 'warn', since,
      whose: 'Likely the planned standby; not proven',
      goalDraft: `Check whether the DaemonSet alerts for ${sets.join(', ')} come only from ${nodes} being on standby; if so make them stop firing while it sleeps, otherwise fix the cause.` })
  }
  const order = (r: OwnerRow) => (r.tone === 'fail' ? 0 : r.tone === 'unknown' ? 2 : 1)
  out.worth.sort((a, b) => order(a) - order(b) || (a.since ?? '').localeCompare(b.since ?? ''))
  return out
}

export type Verdict = { tone: Tone; headline: string; line: string }

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`
}

/** The one sentence at the top: is anything mine, then the four facts behind "no". */
/**
 * Yours = Needs you's decision items (no silent threads) plus the alerts only the Owner can
 * clear (the primary IB slot's TWS login). Either source loading or unread makes the whole count
 * so (review 221 A1): an alert list that could not be read may hold that login.
 */
export function yoursCount(decisions: NeedsYouCount, ownerAlerts: NeedsYouCount): NeedsYouCount {
  return mergedWaitingCount([decisions, ownerAlerts])
}

export function ownerVerdict(input: {
  yours: NeedsYouCount
  /** The two kinds that are his, told apart in the headline (ISSUE-3); absent while either is unread. */
  kinds?: { approve: number; hands: number }
  approvals: number | null
  /** Of those, how many change the law (law_amend; needs-you/ticketKind): laws and actions are said apart (ISSUE-3). */
  lawApprovals?: number | null
  lane: string
  nodes: { ready: number; total: number } | null
}): Verdict {
  const facts = [
    input.approvals == null ? 'approvals unknown'
      : input.approvals === 0 ? 'Nothing to approve'
      : input.lawApprovals != null ? `${plural(input.lawApprovals, 'law')} · ${plural(input.approvals - input.lawApprovals, 'action')} to approve`
      : `${plural(input.approvals, 'request')} to approve`,
    input.lane,
    input.nodes == null ? 'nodes unknown' : `${input.nodes.ready} of ${input.nodes.total} nodes ready`,
  ]
  const line = facts.join(' · ')
  if (input.yours.state === 'loading') return { tone: 'muted', headline: 'Checking what is yours…', line }
  if (input.yours.state === 'unknown') {
    return { tone: 'unknown', headline: 'Could not read everything waiting for you', line: `${input.yours.reason} · ${line}` }
  }
  const n = input.yours.count
  if (n === 0) return { tone: 'ok', headline: 'Nothing needs you', line }
  const k = input.kinds
  if (k && k.approve + k.hands === n) {
    const parts = [k.approve > 0 ? `${k.approve} to approve` : '', k.hands > 0 ? `${k.hands} ${k.hands === 1 ? 'needs' : 'need'} your hands` : ''].filter(Boolean)
    return { tone: 'attention', headline: parts.join(' · '), line }
  }
  return { tone: 'attention', headline: `${plural(n, 'thing')} ${n === 1 ? 'is' : 'are'} yours`, line }
}

/** A time of day, with the date when it is not today. */
export function clockTime(ms: number, now: number): string {
  const d = new Date(ms)
  const hm = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
  return d.toDateString() === new Date(now).toDateString() ? hm : `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${hm}`
}

export type DataTile = { name: string; tone: Tone; state: string; figure: string; detail: string; href: string }

/**
 * The one count on the whole site (design system v2 §10.1): what is yours, on For you and the app
 * badge. Loading shows nothing; a count that could not be read shows "?", never a zero.
 */
export function yoursNavBadge(count: NeedsYouCount): ConsoleNavBadge | undefined {
  if (count.state === 'loading') return undefined
  if (count.state === 'unknown') return { text: '?', title: `Yours: unknown — ${count.reason}`, tone: 'unknown' }
  if (count.count === 0) return undefined
  return { text: count.count > 99 ? '99+' : String(count.count), title: `Yours: ${count.count}`, tone: 'attention' }
}

/** When a read last answered, or that it has not since this page opened: what every failed read says (gap 3, review 488 B1). */
export function lastReadWords(readAt: number | null, openedAt: number, now: number): string {
  return readAt != null ? `last read ${clockTime(readAt, now)} (${ago(readAt, now)})` : `not read since this page opened at ${clockTime(openedAt, now)}`
}

/** A reason followed by more of the sentence: its own full stop dropped. */
export const reasonText = (reason: string): string => reason.replace(/\.+$/, '')

/** When the runtime was last read, or when this page began waiting for it. */
export function runtimeUnreadLine(readAt: number | null, openedAt: number, now: number): string {
  return `The agent runtime could not be read; ${lastReadWords(readAt, openedAt, now)}.`
}
