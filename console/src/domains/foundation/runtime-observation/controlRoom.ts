import { objectsIn, pathKey, type ControlRoomModel, type ObservationSnapshot, type ReadEvidence, type SignalItem, type SignalTrend } from '@bifrost/ui/city/observation'
import { statusOfState, statusOfWord, type StatusWord } from '@bifrost/ui/city/world'
import type { DomainStatusResponse } from '@/domains/foundation/catalog/api/domainStatus'
import type { DeliveryPipelineRunsResponse } from '@/domains/delivery/api/deliveryTypes'
import type { DataHusbandrySnapshot } from '@/domains/tenant/husbandry/api/dataHusbandry'
import { NO_ADDRESS } from './read'
import type { DomainEdge } from './controlRoomReads'
import type { ServicesRaw } from './servicesReads'
import { operatorTime } from '@/lib/shell/operatorClock'
import { unreadPlain } from './plain'

/**
 * Signals' control room (ISSUE-9, 2026-11-24: a power plant's big screen, not a wall of cards; 箭10 approved the
 * prototype and its corrections). Every signal the page already reads becomes one item with the source's word as one
 * of the seven and one plain sentence; the source's own text goes to `source`, its reads to `evidence`. Nothing is
 * judged beyond that mapping. Two cases are "not read by design" (boundary, quiet), decided here and nowhere else:
 * - a device the topology gives no readable address (read.ts NO_ADDRESS);
 * - a domain light whose source says its contract names no interface.
 */
type Raw = { domains?: DomainStatusResponse; ci: { name: string; data?: DeliveryPipelineRunsResponse }[]; ciCatalog?: boolean; husbandry?: DataHusbandrySnapshot }
type BusState = { subject: string; state: Record<string, string | undefined>; at?: string }
export type ControlRoomInput = {
  hardware: ObservationSnapshot
  operations?: { raw: Raw; evidence: Record<string, readonly ReadEvidence[]> }
  databases?: { states?: BusState[] }
  workloads?: { states?: BusState[] }
  busEvidence?: Record<string, readonly ReadEvidence[]>
  edges?: DomainEdge[]
  edgesEvidence?: ReadEvidence
  trends?: SignalTrend[]
  services?: { raw: ServicesRaw; evidence: Record<string, readonly ReadEvidence[]> }
}
// boundary ranks just above ok: a thing quiet by design is still said as such, never folded into ok
const RANK: Record<StatusWord, number> = { fail: 5, warn: 4, unknown: 3, pending: 2, info: 1, boundary: 0.5, ok: 0 }
const worst = (ws: StatusWord[]) => ws.reduce<StatusWord>((a, b) => (RANK[b] > RANK[a] ? b : a), 'ok')
const BY_DESIGN = /contract names no interface/i

const LIGHTS = [['alive', 'Services'], ['interfaces', 'Interfaces'], ['boundary', 'Boundary'], ['fresh', 'Freshness']] as const
/** A domain light's plain sentence: the known source phrasings, else the light and the source's word. */
function plainLight(label: string, value: string | undefined, why: string | undefined): string {
  const w = why ?? ''
  if (/no running workload/i.test(w)) return 'No running workload of it is seen'
  if (/too few samples/i.test(w)) return 'Too little traffic to judge its interfaces'
  if (BY_DESIGN.test(w)) return 'Its contract names no interface (not measured by design)'
  if (/import against the tiers/i.test(w) && value !== 'good') return 'It imports against the tier order'
  return `${label} reported ${value ?? 'nothing'}`
}

export function controlRoomOf(input: ControlRoomInput): ControlRoomModel {
  const items: SignalItem[] = []
  const ev = input.operations?.evidence ?? {}

  // Domains: the catalog's four lights per domain.
  const domains = input.operations?.raw.domains?.domains
  const edges = input.edges ?? []
  if (domains) for (const d of domains) {
    const lights = LIGHTS.map(([k, label]) => {
      const l = d[k] as { value?: string; why?: string } | undefined
      const word: StatusWord = l?.value === 'unknown' && BY_DESIGN.test(l?.why ?? '') ? 'boundary' : statusOfWord(l?.value)
      return { label, word, value: l?.value, why: l?.why }
    })
    const off = lights.filter(l => l.word !== 'ok').sort((a, b) => RANK[b.word] - RANK[a.word])
    items.push({ id: 'domain:' + d.id, stage: 'domains', name: d.id, word: worst(lights.map(l => l.word)),
      plain: off.length ? plainLight(off[0].label, off[0].value, off[0].why) : 'All four lights good',
      source: off.length ? off.map(l => `${l.label} ${l.value}: ${l.why}`).join(' · ') : undefined,
      lamps: lights.map(l => ({ label: l.label.toLowerCase(), word: l.word, detail: `${l.value}: ${l.why}` })),
      uses: edges.filter(e => e.from === d.id).map(e => 'domain:' + e.to), usedBy: edges.filter(e => e.to === d.id).map(e => 'domain:' + e.from),
      evidence: [...(ev['domain:' + d.id] ?? ev['@domains'] ?? []), ...(input.edgesEvidence ? [input.edgesEvidence] : [])] })
  } else if (!input.operations) items.push({ id: '@domains', stage: 'domains', name: 'Domain status', word: 'pending', plain: 'Reading…', evidence: [] })
  else items.push({ id: '@domains', stage: 'domains', name: 'Domain status', word: 'unknown', plain: unreadPlain('The domain status', ev['@domains']), source: ev['@domains']?.[0]?.detail, evidence: ev['@domains'] ?? [] })

  // CI: each registered CI pipeline's latest retained run.
  if (input.operations && input.operations.raw.ciCatalog === false) items.push({ id: '@ci', stage: 'ci', name: 'CI catalog', word: 'unknown', plain: unreadPlain('The CI pipeline list', ev['@ci']), source: ev['@ci']?.[0]?.detail, evidence: ev['@ci'] ?? [] })
  for (const { name, data } of input.operations?.raw.ci ?? []) {
    const key = 'ci:' + name, label = name
    if (!Array.isArray(data?.runs)) { items.push({ id: key, stage: 'ci', name: label, word: 'unknown', plain: unreadPlain('Its runs', ev[key]), source: ev[key]?.[0]?.detail, evidence: ev[key] ?? [] }); continue }
    const runs = [...data.runs].sort((a, b) => (b.start_time ?? '').localeCompare(a.start_time ?? '')), latest = runs[0]
    const end = Date.parse(data.generated_at), day = runs.filter(r => r.start_time && Date.parse(r.start_time) > end - 864e5)
    const failed = day.filter(r => r.status === 'False').length
    const word: StatusWord = data.reachability === 'fail' ? 'unknown' : !latest ? 'ok' : latest.status === 'False' ? 'fail' : latest.status === 'Unknown' ? 'pending' : statusOfWord(latest.status === 'True' ? 'ok' : latest.status)
    items.push({ id: key, stage: 'ci', name: label, word,
      plain: !latest ? 'No retained runs' : word === 'fail' ? 'Its latest run failed' : word === 'pending' ? 'A run is in progress' : 'Latest run passed',
      lamps: [{ label: 'latest run', word, detail: latest ? `${latest.name}: ${latest.reason ?? latest.status}` : 'no retained runs' }, { label: 'reach', word: statusOfWord(data.reachability), detail: data.reachability }],
      source: latest ? `latest ${latest.name}: ${latest.status}${latest.reason ? ' (' + latest.reason + ')' : ''} · ${day.length} runs in 24h, ${failed} failed · reachability ${data.reachability}` : `reachability ${data.reachability}`,
      evidence: ev[key] ?? [] })
  }

  // Data: the husbandry lanes' verdicts and each database's own state.
  const hb = input.operations?.raw.husbandry
  if (hb?.lanes) for (const l of hb.lanes) {
    const word = statusOfWord(l.verdict)
    items.push({ id: 'data:' + l.id, stage: 'data', name: l.label, word, lamps: [{ label: 'reported', word, detail: `${l.verdict}: ${l.detail}` }], plain: word === 'ok' ? 'Healthy' : `Reported ${l.verdict}`, source: `${l.verdict}: ${l.detail}`, evidence: ev['data:' + l.id] ?? [] })
  } else if (input.operations) items.push({ id: '@data', stage: 'data', name: 'Data husbandry', word: 'unknown', plain: unreadPlain('The data lanes', ev['@data']), source: ev['@data']?.[0]?.detail, evidence: ev['@data'] ?? [] })
  for (const db of input.databases?.states ?? []) {
    const s = db.state, parts = (['ready', 'backup', 'archiving'] as const).map(k => ({ k, w: statusOfWord(s[k]) }))
    const bad = parts.filter(p => p.w !== 'ok').sort((a, b) => RANK[b.w] - RANK[a.w])[0]
    items.push({ id: 'db:' + db.subject, stage: 'data', name: db.subject.split('/').at(-1) ?? db.subject, word: worst(parts.map(p => p.w)),
      lamps: parts.map(p => ({ label: p.k, word: p.w, detail: s[p.k] })),
      plain: bad ? `${bad.k[0].toUpperCase() + bad.k.slice(1)} reported ${s[bad.k] ?? 'nothing'}` : 'ready, backup and archiving all report ok',
      source: `ready ${s.ready} · primary ${s.primary} · backup ${s.backup} · archiving ${s.archiving} · last backup ${s.last_backup}`, evidence: input.busEvidence?.['@databases'] ?? [] })
  }

  // Devices: the hardware snapshot's buildings and the alerts placed on them; alerts placed nowhere stand alone.
  const snap = input.hardware, alerts = snap.content.alerts?.alerts ?? [], alertEv = snap.evidence['@alerts'] ?? []
  const sev = (s: string): StatusWord => s === 'critical' ? 'fail' : s === 'warning' ? 'warn' : 'info'
  for (const { place, path } of objectsIn(snap.content.tree).filter(o => o.place.kind === 'building')) {
    const reads = snap.evidence[pathKey(path)] ?? []
    const byDesign = place.state === 'unread' && reads.some(r => r.detail === NO_ADDRESS)
    const own = alerts.filter(a => a.at?.[1] === place.id && sev(a.severity) !== 'info')
    const stateWord: StatusWord = byDesign ? 'boundary' : statusOfState(place.state)
    const word = worst([stateWord, ...own.map(a => sev(a.severity))])
    const meter = (id: string) => { const m = place.children.find(c => c.id === id)?.meter; return m && m.used != null && m.of ? m.used / m.of : null }
    items.push({ id: 'device:' + place.id, stage: 'devices', name: place.id, word,
      plain: own[0]?.summary || (byDesign ? 'Not read by design: no address in the topology' : place.state === 'down' ? 'Not reporting: down' : place.state === 'unread' ? 'No readings: its exporter is not seen' : place.state === 'standby' ? 'Asleep on purpose' : 'Online'),
      source: [...own.map(a => `${a.name} (${a.severity}): ${a.summary}`), `state ${place.state ?? 'not read'}`].join(' · '),
      lamps: [{ label: 'state', word: stateWord, detail: place.state ?? 'not read' }, { label: 'alerts', word: worst(own.map(a => sev(a.severity))), detail: own.length ? own.map(a => a.name).join(', ') : 'none firing' }],
      meters: [{ label: 'CPU', share: meter('cpu') }, { label: 'Memory', share: meter('memory') }],
      evidence: own.length ? [...alertEv, ...reads] : reads })
  }
  // The alert's id carries its labels (content/alerts.ts): the pod, instance or job tells two of the same name apart.
  // The alert's id carries its labels (content/alerts.ts): what it is about tells two of the same name apart.
  const subject = (id: string) => { const l = Object.fromEntries(id.split('|')[1]?.split(',').map(kv => kv.split('=')) ?? []); return l.daemonset ?? l.deployment ?? l.statefulset ?? l.pod ?? l.instance ?? l.job ?? l.namespace }
  // One group per alert name, one lamp per firing instance (ISSUE-9: a lamp group is one module; STG
  // 2026-11-25 showed 20 alert groups for 9 names and the phone overflowed one screen).
  const stray = alerts.filter(a => !a.at && sev(a.severity) !== 'info')
  for (const name of [...new Set(stray.map(a => a.name))]) {
    const xs = stray.filter(a => a.name === name)
    items.push({ id: 'alert:' + name, stage: 'alerts', name, word: worst(xs.map(a => sev(a.severity))),
      lamps: xs.map(a => ({ label: subject(a.id) ?? 'firing', word: sev(a.severity), detail: `${a.severity}${a.since ? ' since ' + operatorTime(a.since) : ''}` })),
      plain: xs[0].summary || 'Monitoring reports it firing',
      source: xs.map(a => `${subject(a.id) ?? a.name} (${a.severity})${a.since ? ' since ' + operatorTime(a.since) : ''}: ${a.summary}`).join(' · '), evidence: alertEv })
  }

  servicesOf(input.services).forEach(i => items.push(i))

  const workloads = input.workloads?.states
  const notReady = workloads?.filter(w => w.state.ready !== 'ready') ?? []
  // A workload is not a machine: one not ready stands with the alerts placed on no machine. Like alerts (one group per
  // name), copies that differ only by a generated suffix (affinity-assistant-<hash>, one per CI run) are one group with
  // a lamp each; every copy stays in the group's lamps and its evidence.
  const short = (subject: string) => subject.split('/').at(-1) ?? subject
  const family = (subject: string) => subject.replace(/-[0-9a-f]{8,}$/, '')
  // Readings (8-3-metrics): a workload read as not ready is a fact read, warn; unknown is only a workload with no state.
  // A CI run's own copy (cicd/<name>-<hash>, up and down with each run) not ready is routine, info. The bus carries no
  // node for a DaemonSet's missing copy, so the info case for a copy missing on a down node cannot be told: warn.
  const ciCopy = (subject: string) => subject.startsWith('cicd/') && family(subject) !== subject
  const wordOf = (w: BusState): StatusWord => !w.state.ready ? 'unknown' : ciCopy(w.subject) ? 'info' : 'warn'
  for (const key of [...new Set(notReady.map(w => family(w.subject)))]) {
    const ws = notReady.filter(w => family(w.subject) === key), one = ws.length === 1
    items.push({ id: 'workload:' + (one ? ws[0].subject : key), stage: 'alerts', name: one ? short(ws[0].subject) : `${short(key)} · ${ws.length}`,
      word: worst(ws.map(wordOf)),
      lamps: ws.map(w => ({ label: one ? 'ready' : short(w.subject), word: wordOf(w), detail: w.state.ready ?? 'no state' })),
      plain: one ? `Workload reported ${ws[0].state.ready ?? 'nothing'}` : `${ws.length} workloads reported ${[...new Set(ws.map(w => w.state.ready ?? 'nothing'))].join(', ')}`,
      source: ws.map(w => `${w.subject}: ready ${w.state.ready}`).join(' · '), evidence: input.busEvidence?.['@workloads'] ?? [] })
  }
  const infoAlerts = alerts.filter(a => sev(a.severity) === 'info').length
  const notes = [
    workloads ? `${workloads.length - notReady.length} of ${workloads.length} workloads ready (bus)` : 'workloads not read',
    snap.content.alerts?.alerts ? `${infoAlerts} info alerts not counted` : `alerts not read: ${snap.content.alerts?.why ?? 'unknown'}`,
  ]
  const stages = [{ id: 'domains', label: 'Domains' }, { id: 'ci', label: 'CI' }, { id: 'data', label: 'Data' }, { id: 'services', label: 'Services' }, { id: 'devices', label: 'Devices' }]
  if (items.some(i => i.stage === 'alerts')) stages.push({ id: 'alerts', label: 'Other alerts' })
  return { stages, items, trends: input.trends ?? [], notes }
}

type Lamp = NonNullable<SignalItem['lamps']>[number]
const fmt = (v: number) => (Math.abs(v) >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 1 ? v.toFixed(2) : v.toPrecision(2))
function group(id: string, name: string, lamps: Lamp[], plainOk: string, evidence: readonly ReadEvidence[], extra: Partial<SignalItem> = {}): SignalItem {
  const word = worst(lamps.map(l => l.word)), off = lamps.filter(l => l.word !== 'ok').sort((a, b) => RANK[b.word] - RANK[a.word])
  return { id, stage: 'services', name, word, lamps,
    plain: off.length ? `${off[0].label}: ${off[0].detail ?? off[0].word}` : plainOk,
    source: lamps.map(l => `${l.label} ${l.detail ?? l.word}`).join(' · '), evidence, ...extra }
}
const unread = (id: string, name: string, what: string, evidence: readonly ReadEvidence[] = []): SignalItem =>
  ({ id, stage: 'services', name, word: 'unknown', plain: unreadPlain(what, evidence), source: evidence[0]?.detail, evidence })

/**
 * Services: what runs on the platform and the trade environment it is viewed from, each module one lamp group.
 * Lamp words are the source's own (reachability, status, Prometheus up); the two counts below are the only mapping:
 * a network device not up and a scrape target down are each one yellow lamp.
 */
function servicesOf(s: ControlRoomInput['services']): SignalItem[] {
  if (!s) return [{ id: '@services', stage: 'services', name: 'Services', word: 'pending', plain: 'Reading…', evidence: [] }]
  const { raw, evidence: ev } = s, items: SignalItem[] = [], env = raw.env ?? 'unknown env'

  // One overview answers both groups: the Trade API's own metrics (api_*) and the shared Redis and PostgreSQL it uses.
  const t = raw.telemetry
  const metricLamps = (pick: (id: string) => boolean): Lamp[] => (t?.metrics ?? []).filter(m => pick(m.id)).map(m => ({
    label: m.title, word: m.status === 'ok' ? 'ok' : m.status === 'empty' ? 'unknown' : statusOfWord(m.status),
    detail: m.points.length ? m.points.map(p => `${p.labels.service ?? p.labels.job ?? 'all'} ${fmt(p.value)}${m.unit ? ' ' + m.unit : ''}`).join(', ') : (m.detail ?? m.status) }))
  const api = metricLamps(id => id.startsWith('api_')), shared = metricLamps(id => /^(redis|pg)_/.test(id))
  if (api.length) items.push(group('svc:trade-api', 'Trade API', api, `Answering in ${t?.namespace ?? env}`, ev['svc:trade-api'] ?? []))
  else items.push(unread('svc:trade-api', 'Trade API', 'Its request rate, latency and errors', ev['svc:trade-api']))
  if (shared.length) items.push(group('svc:shared-data', 'Redis · PG', shared, 'Every reading answered', ev['svc:trade-api'] ?? []))

  const b = raw.bus
  if (b?.monitor) {
    const sock = b.monitor.socket ?? {}
    const lamps: Lamp[] = [
      { label: 'monitor', word: statusOfWord(b.monitor.health?.reachability), detail: b.monitor.detail },
      { label: 'daemon', word: statusOfWord(b.monitor.daemon?.reachability), detail: [b.monitor.daemon?.self_check, ...(b.monitor.daemon?.block_reasons ?? [])].filter(Boolean).join(' · ') || undefined },
      ...Object.entries(sock).map(([k, c]) => ({ label: k.replace(/_/g, ' '), word: statusOfWord(c?.reachability), detail: c?.detail })),
      { label: 'account sync', word: statusOfWord(b.monitor.account_sync?.reachability), detail: b.monitor.account_sync ? `daemon ${b.monitor.account_sync.daemon_alive ? 'alive' : 'not alive'}` : undefined },
      { label: 'ops', word: statusOfWord(b.ops?.reachability), detail: b.ops?.detail },
      ...(b.ingest?.services ?? []).map(x => ({ label: x.id, word: statusOfWord(x.reachability), detail: x.detail })),
    ]
    items.push(group('svc:trade-bus', 'Trade bus', lamps, `Every consumer in ${env} reports ok`, ev['svc:trade-bus'] ?? []))
  } else items.push(unread('svc:trade-bus', 'Trade bus', 'Its consumers', ev['svc:trade-bus']))

  const g = raw.gateway
  if (g && (g.deployment || g.slots)) items.push(group('svc:ib-gateway', 'IB Gateway', [
    ...(g.deployment ? [{ label: 'deployment', word: statusOfWord(g.deployment.reachability), detail: `${g.deployment.ready} ${g.deployment.mode}` }] : []),
    { label: 'redis-ib', word: statusOfWord(g.redis_reachability), detail: g.redis_reachability },
    ...(g.slots ?? []).map(x => ({ label: x.slot, word: statusOfWord(x.reachability), detail: x.status })),
  ], g.summary ?? 'Connected', ev['svc:ib-gateway'] ?? []))
  else items.push(unread('svc:ib-gateway', 'IB Gateway', 'Its slots', ev['svc:ib-gateway']))

  const n = raw.network
  if (n && n.probe_ok != null) items.push(group('svc:network', 'Network', [
    { label: 'probe', word: n.probe_ok ? 'ok' : 'fail', detail: n.probe_ok ? 'probe ok' : `failing ${n.probe_fail_streak ?? '?'} in a row` },
    { label: 'devices', word: n.devices_up != null && n.devices_up === n.devices_total ? 'ok' : 'warn', detail: `${n.devices_up ?? '?'} of ${n.devices_total ?? '?'} online` },
  ], n.summary ?? 'Online', ev['svc:network'] ?? []))
  else items.push(unread('svc:network', 'Network', 'The network probe', ev['svc:network']))

  const m = raw.monitoring
  if (m?.components) items.push(group('svc:monitoring', 'Monitoring', m.components.map(c => ({ label: c.label, word: statusOfWord(c.reachability), detail: `${c.ready} ${c.status}` })),
    m.detail, ev['svc:monitoring'] ?? [], m.grafana_url ? { links: [{ label: 'Grafana dashboards', href: m.grafana_url.replace(/\/$/, '') + '/dashboards' }] } : {}))
  else items.push(unread('svc:monitoring', 'Monitoring', 'The monitoring stack', ev['svc:monitoring']))

  const tg = raw.targets
  if (tg) items.push(group('svc:targets', 'Targets', tg.down.length
    ? tg.down.map(d => ({ label: d.job.split('/').at(-1) ?? d.job, word: 'warn' as StatusWord, detail: `${d.job} ${d.instance} down` }))
    : [{ label: 'all', word: 'ok', detail: `${tg.total} up` }],
  `All ${tg.total} up`, ev['svc:targets'] ?? []))
  else items.push(unread('svc:targets', 'Targets', 'Prometheus targets', ev['svc:targets']))

  const h = raw.selfHealth
  if (h?.probes?.length) items.push(group('svc:self-health', 'Probes', h.probes.map(p => ({ label: p.id, word: statusOfWord(p.status), detail: `${p.detail} · ${p.latency_ms} ms` })),
    'Every probe answers', ev['svc:self-health'] ?? []))
  else items.push(unread('svc:self-health', 'Probes', 'The platform self-health', ev['svc:self-health']))
  return items
}
