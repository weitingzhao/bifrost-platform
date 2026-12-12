import { UI_BLOCKS } from '../blockRegistry'
import { ctDate } from '../ctDate'
import { type Pair, type Shown, type Way, num, word } from './way'

/*
 * Every widget's second way, by the widget's id. Each works the number out again from a platform read: another read
 * than the widget's own where one is cheap, otherwise the same one counted differently (the list, not its served total).
 * A body that is missing or of another shape gives no source (null), and a widget that says it was not read says
 * nothing: neither is a mismatch.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the reads' bodies, as served
type Body = any
type Source = (bodies: readonly Body[], now: number, line: string) => unknown
type Said = RegExp | ((line: string, shown: Shown) => number | string | null)
type Ask = readonly [what: string, said: Said, source: Source]

/** A body that was not what was expected throws somewhere in here, and says nothing. */
const answer = (f: () => unknown): Pair['source'] => {
  try {
    const v = f()
    return typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v)) ? v : null
  } catch { return null }
}
const way = (reads: readonly string[], ...asks: Ask[]): Way => ({
  reads,
  pairs: (bodies, line, now, shown = {}) => asks.map(([what, said, source]) => ({
    what,
    said: line.startsWith('–') ? null : said instanceof RegExp ? num(line, said) : said(line, shown),
    source: answer(() => source(bodies, now, line)),
  })),
})
/** "97% 11459 of 11805", "16/16 behind main": so many, and of how many. */
const share = (reads: readonly string[], what: string, count: (bodies: readonly Body[], now: number) => readonly [good: number, of: number], ...more: Ask[]): Way => way(reads,
  [what, /([\d,]+) ?(?:of|\/) ?[\d,]+/, (b, now) => count(b, now)[0]],
  [`${what}, of`, /[\d,]+ ?(?:of|\/) ?([\d,]+)/, (b, now) => count(b, now)[1]], ...more)

/** The number the line begins with, when the words after it are these. */
const first = (unit: string) => new RegExp(`^([\\d,]+) ${unit}`)
const sum = <T>(xs: readonly T[], of: (x: T) => number | null | undefined): number => xs.reduce((n, x) => n + (of(x) ?? 0), 0)
const count = <T>(xs: readonly T[], is: (x: T) => unknown): number => xs.filter(is).length
const uniq = <T>(xs: readonly T[]) => new Set(xs)
/** A reading's rows; none served is not a zero. */
const rows = (body: Body, name: string): Body[] => {
  const own = body.readings.filter((r: Body) => r.name === name && r.value != null)
  if (!own.length) throw new Error(`${name} not read`)
  return own
}
const total = (body: Body, name: string) => sum(rows(body, name), r => r.value)
const bare = (thread: string | null | undefined) => (thread ?? '').replace(/^thread:/, '')
const members = (workforce: Body): Body[] => workforce.domains.flatMap((d: Body) => d.members ?? [])
/** The seat a thread sits itself: one that answers another's mail (liaison) is on that seat's row too. */
const seatOf = (s: Body, thread: string): string => {
  const own = s.seats.filter((x: Body) => bare(x.thread) === thread)
  return (own.find((x: Body) => !x.via && !x.ended) ?? own[0])?.seat ?? thread
}
/** The session that asked, out of what a request says of it. */
const asker = (r: Body): string => [r.requester_thread, r.requester].map(t => /local_[0-9a-f-]+/.exec(t ?? '')?.[0]).find(Boolean) ?? ''
/** What waits on the Owner: no drill, and nothing past its date. */
const pending = (a: Body, q: Body, now: number): Body[] => [...a.approvals.filter((r: Body) => !r.drill && !(Date.parse(r.expires_at) <= now)), ...q.questions]
const tally = (tasks: Body, ...states: string[]) => count(tasks.tasks, (t: Body) => states.includes(t.state))
/** The tasks a seat was sent: its read holds those it sent to another too, which wait on that one. */
const sentTo = (t: Body): Body => ({ tasks: t.tasks.filter((x: Body) => bare(x.from) !== bare(t.for) || bare(x.to) === bare(t.for)) })
const DAY = 86_400_000
/** An open task that does not move, by what its letter says. */
const still = (t: Body) => ['queued', 'claimed', 'read'].includes(t.state) && (t.overdue || t.late || t.stall?.stalled)

const readings = (...names: string[]) => `/api/v1/readings/evaluation?days=7&name=${names.join(',')}`
const A = '/api/v1/agentrt/'
/** Everything wanted of the week's readings in one read, shared by the ways below. */
const WEEK = readings('mcp_tool_calls', 'mcp_line_calls', 'skill_calls', 'agent_actions_by_action', 'guard_blocks', 'wall_blocks', 'line_guard_blocks', 'line_wall_blocks', 'ci_success_ratio', 'main_to_prod_p50_seconds')
const SCANS = readings(...['events_unseen', 'events_off_register', 'routes_no_block', 'readings_no_block', 'api_direct', 'api_imports', 'layer_unset', 'layer_inverted', 'layer_order', 'hardcoded_ids', 'block_standard', 'blocks_no_summary', 'routes_no_tool', 'skills_dangling', 'skill_ungenerated', 'page_logic', 'code_copied', 'api_copied'].map(x => `law_scan_ui_${x}`))
const BY_DAY = '/api/v1/readings/evaluation?series=day&days=7&name=stg_deploys%2Cprod_deploys%2Cmain_to_prod_p50_seconds'
const LINES = `${A}ledger/lines?days=7`
const MAP = '/api/v1/catalog/status?parts=domains,checks,agent_services,inventory,progress,round'
const REFS = '/api/v1/catalog/status?parts=domains,references,references_to_base,inventory,off_map_by_domain'
const CAPS = '/api/v1/catalog/capabilities', WORKFORCE = '/api/v1/catalog/workforce', SEATS = '/api/v1/catalog/seats'
const OBSERVE = '/api/v1/bus/observe?hours=168', IDLE = `${A}team-idle?all=1`, THREADS = '/api/v1/agent/threads'
const COMPUTE = '/api/v1/telemetry/overview?group=compute', HOSTS = '/api/v1/agent/hosts/hooks', TOOLS = '/api/v1/mcp/tools'
const keptDays = (m: Body): Body[] => (m.progress as Body[]).filter(d => d.kept_up?.seen).slice(1)
/** The line that keeps a block, from the registry. */
const keeper = (block: string) => UI_BLOCKS.find(b => b.id === block)?.line ?? ''
const tasksOf = (block: string) => `${A}tasks?for=roster%3A${keeper(block)}&state=all`
const promql = (q: string) => `/api/v1/telemetry/promql?q=${encodeURIComponent(q)}`
const unreleased = (repo: string) => `/api/v1/delivery/unreleased?repo=${repo}`
const REPOS = ['bifrost-platform', 'bifrost-platform-plugin-market-data', 'bifrost-research', 'bifrost-trade-api', 'bifrost-trade-core', 'bifrost-trade-frontend', 'bifrost-trade-infra', 'bifrost-trade-worker', 'bifrost-ui']

/** A branch whose oldest commit not on main was over a week old when the lineage was read. */
const old = (g: Body, b: Body): boolean => (b.status ?? 'open') === 'open' && b.commits.some((c: Body) => !c.landed_by && !c.landed_sha && Date.parse(g.generated_at) - Date.parse(c.at) > 7 * DAY)
/** A compute reading's points; one that failed is not an empty one. */
const points = (b: Body, id: string): Body[] => {
  const m = b.metrics.find((x: Body) => x.id === id)
  if (m.status === 'error') throw new Error(id)
  return m.points
}
const least = (xs: Body[]) => Math.min(...xs.map(p => p.value)), most = (xs: Body[]) => Math.max(...xs.map(p => p.value))
/** The readings of the nodes' pressure that state a target, and the most it allows ("<= 1.5", "0 (no CPU limit)"). */
const PRESSURE = ['compute_load_per_cpu_p99', 'compute_oom_kills', 'compute_pods_evicted', 'compute_schedule_p99', 'compute_cpu_throttled_top']
const limit = (b: Body, id: string) => Number(/^(?:<= *)?([\d.]+)/.exec(b.metrics.find((x: Body) => x.id === id).target)![1])
const hosts = (b: Body): Body[] => b.hosts.filter((h: Body) => !h.stale)
const skillsOf = (b: Body) => uniq<string>(hosts(b).flatMap(h => h.skills ?? [])), hooksOf = (b: Body) => uniq<string>(hosts(b).flatMap(h => h.hooks ?? []))
/** The lines' rounds under way. */
const rounds = (b: Body): Body[] => b.lines.map((l: Body) => l.current_round).filter((r: Body) => r?.items_total)
/** The newest of the days that had a request, and its request numbers of one kind, each once. */
const asked = (b: Body, kind: string) => uniq<number>([...b.days].sort((x: Body, y: Body) => y.day.localeCompare(x.day)).find((d: Body) => d.groups.some((g: Body) => g.requests.length)).groups.flatMap((g: Body) => g[kind] ?? []))
/** The lines the hooks and walls stopped; what sits no seat is none. */
const stopped = (b: Body) => {
  const by = new Map<string, number>()
  for (const r of [...rows(b, 'line_guard_blocks'), ...rows(b, 'line_wall_blocks')]) if (r.labels.line !== 'no_seat') by.set(r.labels.line, (by.get(r.labels.line) ?? 0) + r.value)
  return by
}
const judged = (b: Body, ...verdicts: string[]) => sum(rows(b, 'audit_conclusions'), r => (verdicts.includes(r.labels.verdict) ? r.value : 0))
const MET = '达到', PARTLY = '部分', MISSED = '没达到'
const CT = (at: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-US', { ...o, timeZone: 'America/Chicago' }).format(new Date(at))

export const WAYS: Readonly<Record<string, Way>> = {
  // ---- now ----
  // A deliverable one of whose repositories has waited over a day behind main. Trade's PROD waits on its release, not stuck.
  'ci-now': way(['/api/v1/delivery/released', ...REPOS.map(unreleased)],
    ['places stopped', l => num(l, first('stopped')) ?? (/under way/.test(l) ? 0 : null), ([released, ...lists]) => {
      if (released.running.some((r: Body) => Object.keys(r.commits ?? {}).some(x => !REPOS.includes(x)))) return null
      const late = REPOS.flatMap((repo, i) => lists[i].places.filter((p: Body) => p.behind > 0 && p.oldest?.waiting_seconds >= 86_400 && p.deliverable !== 'trade-prod'
        && (repo.endsWith(p.deliverable.replace(/-\w+$/, '')) || (p.deliverable.startsWith('trade-') && repo.startsWith('bifrost-trade-') && repo !== 'bifrost-trade-infra'))).map((p: Body) => p.deliverable))
      return uniq(late).size
    }]),
  // The roster's sessions with a name, heard in the last day.
  'lines-now': way([WORKFORCE, THREADS],
    ['agents heard in a day', first('agents?'), ([w, t], now) => {
      const live = uniq(t.threads.filter((x: Body) => x.status === 'in_turn').map((x: Body) => x.thread))
      return uniq(members(w).filter(m => m.thread && !/^local_/.test(m.seat) && (m.sessions?.some((s: Body) => live.has(s.thread))
        || [m.awake?.last_beat, m.awake?.last_read, m.sessions?.[0]?.last_beat].some(x => x && now - Date.parse(x) <= DAY))).map(m => bare(m.thread))).size
    }]),
  'needs-owner': way(['/api/v1/approvals?status=pending', '/api/v1/questions?status=open', SEATS, '/api/v1/telemetry/alerts'],
    ['cards, questions and what only the Owner can do', l => num(l, first('cards?')) ?? num(l, first('to do')), ([a, q, , t], now) => pending(a, q, now).length
      + uniq(t.alerts.filter((x: Body) => x.state === 'firing' && !x.inhibited && x.labels.owner_hands === 'true' && x.labels.owner_notice !== 'true' && ['critical', 'warning'].includes(x.labels.severity)).map((x: Body) => x.annotations.owner_title)).size],
    // The three oldest, by who asked.
    ['who asked', (_, { rows }) => (rows?.length ? rows.map(r => r.aside.split(' · ')[0]).join(', ') : null), ([a, q, s], now) =>
      pending(a, q, now).sort((x, y) => x.created_at.localeCompare(y.created_at)).slice(0, 3).map(r => seatOf(s, asker(r))).join(', ')]),
  'station-desk': way([tasksOf('station-desk'), `${A}letters/asks?to=roster%3A${keeper('station-desk')}`, IDLE],
    ['tasks stopped', (l: string) => num(l, first('stopped')) ?? num(l, /^(0)(?= open:)/), ([t]) => count(sentTo(t).tasks, still)],
    ['open in all', first('open:'), ([t, a]) => tally(sentTo(t), 'queued', 'claimed', 'read') + a.asks.asked - a.asks.answered],
    ['tasks open', /^\d+ open: (\d+) tasks?/, ([t]) => tally(sentTo(t), 'queued', 'claimed', 'read')],
    ['asks unanswered', /^\d+ open: .*?(\d+) asks?/, ([, a]) => a.asks.asked - a.asks.answered],
    ['letters unread', /^\d+ open: .*?(\d+) letters unread/, ([t, , i]) => i.unheard.find((u: Body) => bare(u.thread) === bare(t.for))?.unread ?? 0]),
  'station-doorbell': way([IDLE, SEATS], ['seated sessions silent with mail', first('silent with mail'), ([i, s]) => {
    const seated = uniq(s.seats.filter((x: Body) => x.thread && !x.ended).map((x: Body) => bare(x.thread)))
    return count(i.unheard, (u: Body) => !u.busy && seated.has(bare(u.thread)))
  }]),
  'map-scan': share([MAP], 'places read', ([m]) => { const all = Object.keys(m.round.repos), bad: string[] = m.round.failed ?? []; return [count(all, x => !bad.includes(x)), uniq([...all, ...bad]).size] }),
  'audit-desk': way([tasksOf('audit-desk'), LINES], ['past due', l => num(l, first('past due')) ?? (first('open').test(l) ? 0 : null), ([t, l]) => count(t.tasks, still) + sum(l.lines, (x: Body) => x.acceptance?.verify_overdue_ids?.length)],
    ['tasks open', first('open'), ([t]) => tally(t, 'queued', 'claimed', 'read')]),
  // The time and the day.
  'owner-said': way([`${A}owner-said?limit=50&latest=true`], ['when', l => word(l, /^(\d+:\d+)/), ([s]) => {
    const at = s.messages.map((m: Body) => m.said_at).sort((x: string, y: string) => Date.parse(x) - Date.parse(y)).at(-1)
    return CT(at, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  }], ['the day', l => word(l, /, (\w{3} \d+) CT/), ([s]) => CT(s.messages.map((m: Body) => m.said_at).sort((x: string, y: string) => Date.parse(x) - Date.parse(y)).at(-1), { month: 'short', day: 'numeric' })]),
  'mail-backlog': way([`${A}mailboxes`],
    ['letters unread', first('unread'), ([m]) => sum(m.boxes, (b: Body) => b.unread) + m.off_roster.unread],
    ['mailboxes', /in (\d+) mailbox/, ([m]) => count(m.boxes, (b: Body) => b.unread > 0) + m.off_roster.mailboxes]),
  'mail-asks': way([OBSERVE], ['pairs past 4 hours', l => num(l, first('pairs past 4 hours')) ?? (first('asks?').test(l) ? 0 : null), ([o], now) => count(o.links, (l: Body) => l.kind === 'letter' && l.open_asks > 0 && now - Date.parse(l.oldest_ask) > 4 * 3_600_000)],
    ['asks open', first('asks?'), ([o]) => sum(o.links, (l: Body) => (l.kind === 'letter' ? l.open_asks : 0))]),
  'bus-problems': way(['/api/v1/bus/problems'],
    ['problems not closed', first('problems not closed'), ([p]) => count(Object.values<Body>(Object.fromEntries([...p.cases].sort((a: Body, b: Body) => Date.parse(a.letter_at) - Date.parse(b.letter_at)).map((c: Body) => [`${c.kind} ${c.subject}`, c]))), (c: Body) => !c.closed)],
    ['letters with no verdict', /(\d+) of \d+ problem/, ([p]) => count(p.cases, (c: Body) => !c.verdict)],
    ['letters in all', /of (\d+) problem/, ([p]) => p.cases.length]),
  'approvals-waits': way(['/api/v1/readings/waits'],
    ['waits', first('waits?'), ([w]) => w.waits.length],
    ['past their until', /(\d+) past their until/, ([w], now) => count(w.waits, (x: Body) => x.max_until && Date.parse(x.max_until) < now)]),
  // Prometheus counts every alert firing; the ones Alertmanager holds down are not the widget's.
  'telemetry-alerts': way([promql('count(ALERTS{alertstate="firing"})'), '/api/v1/telemetry/alerts'],
    ['critical or warning', l => num(l, first('critical or warning')) ?? (first('firing').test(l) ? 0 : null), ([, a]) => count(a.alerts, (x: Body) => x.state === 'firing' && !x.inhibited && x.labels.owner_notice !== 'true' && ['critical', 'warning'].includes(x.labels.severity))],
    ['alerts firing', first('firing'), ([p, a]) => (p.points[0]?.value ?? 0) - count(a.alerts, (x: Body) => x.state === 'firing' && x.inhibited)],
    ['warnings', /(\d+) warning/, ([, a]) => count(a.alerts, (x: Body) => x.state === 'firing' && !x.inhibited && x.labels.owner_notice !== 'true' && x.labels.severity === 'warning')]),
  // Each roster seat's newest session, once: one session sitting three seats runs its jobs once.
  'line-background': way([THREADS, WORKFORCE], ['jobs', first('jobs?'), ([t, w]) => {
    const ours = uniq(members(w).map(m => m.sessions?.[0]?.thread))
    return sum(t.threads.filter((x: Body) => ours.has(x.thread)), (x: Body) => (x.background?.tasks?.length ?? 0) + (x.background?.more ?? 0))
  }]),

  // ---- the workshop ----
  services: way([TOOLS, HOSTS, '/api/v1/actions'], ['services', first('services'), ([t, h, a]) => t.tools.length + skillsOf(h).size + hooksOf(h).size + a.length]),
  // A list the session never sent is not held against it.
  'services-current': share(['/api/v1/agent/sessions/manifests', '/api/v1/catalog/services-manifest'], 'sessions with everything', ([s, m]) => {
    const all = s.sessions.filter((x: Body) => m[x.harness]), has = (want: string[] | null, got: string[] | null) => !got || (want ?? []).every(x => got.includes(x))
    return [count(all, (x: Body) => has(m[x.harness].hooks, x.hooks) && has(m[x.harness].skills, x.skills)), all.length]
  }),
  // Of the tools there are: a call to one since removed is no tool in use.
  'services-tools': share([TOOLS, WEEK], 'tools called', ([t, w]) => { const called = uniq(rows(w, 'mcp_tool_calls').filter(r => r.value > 0).map(r => r.labels.tool)); return [count(t.tools, (x: Body) => called.has(x.name)), t.tools.length] }),
  'services-skills': share([HOSTS, WEEK], 'skills run', ([h, w]) => { const run = rows(w, 'skill_calls').filter(r => r.value > 0).map(r => r.labels.skill as string); return [uniq(run).size, uniq([...run, ...skillsOf(h)]).size] },
    ['runs', /(\d+) runs/, ([, w]) => total(w, 'skill_calls')]),
  // A machine is one host, whichever harnesses run on it.
  'services-hooks': way([HOSTS],
    ['hooks', first('hooks?'), ([h]) => hooksOf(h).size],
    ['hosts', /up to (\d+) hosts?/, ([h]) => Math.max(...[...hooksOf(h)].map(k => uniq(hosts(h).filter(x => x.hooks?.includes(k)).map(x => x.host)).size))]),
  'services-outcomes': share([WEEK], 'actions done', ([w]) => { const n = (o: string) => sum(rows(w, 'agent_actions_by_action'), r => (r.labels.outcome === o ? r.value : 0)); return [n('done'), n('done') + n('failed')] }),
  'services-users': way([WEEK],
    ['calls', first('MCP calls'), ([w]) => total(w, 'mcp_tool_calls')],
    ['of them by Claude, %', /claude ([\d.]+)%/, ([w]) => Math.round(sum(rows(w, 'mcp_tool_calls'), r => (r.labels.harness === 'claude' ? r.value : 0)) / total(w, 'mcp_tool_calls') * 1000) / 10]),
  // Calls by a session in no seat are nobody's line.
  'services-lines': way([WEEK],
    ['calls', first('MCP calls'), ([w]) => total(w, 'mcp_line_calls')],
    ['lines', /(\d+) lines?/, ([w]) => count(rows(w, 'mcp_line_calls'), r => r.labels.domain !== 'unknown')]),
  // The shared checkouts by each host's newest report, against main's own commit.
  'services-reach': way(['/api/v1/agent/sessions/manifests', ...REPOS.map(unreleased)], ['commits not where they go', first('commits (?:or more )?not where'), ([, ...lists]) => sum(lists, (u: Body) => Math.max(0, ...(u.reason ? [] : u.places ?? []).map((p: Body) => p.behind ?? 0)))],
    ...[0, 1].map((i): Ask => [['checkouts behind main', 'checkouts'][i]!, [/(\d+) of \d+ shared/, /\d+ of (\d+) shared/][i]!, ([s, ...lists]) => {
    const newest = new Map<string, Body>()
    for (const x of s.sessions) if (x.checkouts && x.checkouts_at && !(newest.get(x.host)?.checkouts_at >= x.checkouts_at)) newest.set(x.host, x)
    const heads = [...newest.values()].flatMap(x => Object.entries<string>(x.checkouts).flatMap(([repo, head]) => { const main = lists[REPOS.indexOf(repo)]?.main; return main ? [main.startsWith(head)] : [] }))
    if (!heads.length) throw new Error('no checkout reported')
    return [count(heads, same => !same), heads.length][i]
  }])),
  'station-hints': way([WEEK, '/api/v1/bus/guard-hints?days=7'],
    ['refusals', first('refusals'), ([w]) => total(w, 'line_guard_blocks')],
    ['hints', /(\d+) hints/, ([, h]) => sum(h.kinds, (k: Body) => k.count)]),
  'station-lines': way([WEEK],
    ['lines stopped', first('lines? stopped'), ([w]) => stopped(w).size],
    ['stopped most', l => word(l, /(\S+) most:/), ([w]) => { const [top, next] = [...stopped(w)].sort((a, b) => b[1] - a[1]); return top![1] === next?.[1] ? null : top![0] }]),
  'station-law-text': way(['/api/v1/readings/law-scan/places?scan=owner_law&days=7'], ['rows off the law', first('rows? off'), ([p]) => (p.status === 'ok' ? p.places.length : null)]),

  // ---- CI ----
  'ci-rhythm': share([BY_DAY, WEEK], 'days in time', ([d]) => { const days = rows(d, 'main_to_prod_p50_seconds').filter(r => r.target != null); return [count(days, r => r.value <= r.target), 7] },
    ['main to PROD, seconds', l => { const m = /within (\d+)m (\d+)s/.exec(l); return m ? Number(m[1]) * 60 + Number(m[2]) : null }, ([, w]) => Math.round(rows(w, 'main_to_prod_p50_seconds')[0].value)]),
  'ci-issues': share([WEEK], 'pipelines at their target', ([w]) => { const own = rows(w, 'ci_success_ratio').filter(r => r.labels.pipeline !== 'all' && r.target != null); return [count(own, r => r.value >= r.target), own.length] },
    ['with no target', /(\d+) more ha/, ([w]) => count(rows(w, 'ci_success_ratio'), r => r.labels.pipeline !== 'all' && r.target == null)]),
  // By its oldest commit that has not landed, over a week old when the lineage was read.
  'ci-branches': way(['/api/v1/lineage?days=15&graph=true'], ['branches open over a week', first('branch(?:es)? left open'), ([g]) => count(g.graph.flatMap((r: Body) => r.branches), (b: Body) =>
    old(g, b))],
    ['repositories with none', (_, { share: s }) => s?.good ?? null, ([g]) => count(g.graph, (r: Body) => !r.branches.some((b: Body) => old(g, b)))],
    ['repositories', (_, { share: s }) => s?.of ?? null, ([g]) => g.graph.length]),

  // ---- the Console's parts ----
  // Every scan that sends how many it looked at, and the map's three on the code.
  'plugin-conclusion': share([SCANS, CAPS], 'places keep the design', ([s, c]) => {
    const own = s.readings.filter((r: Body) => r.value != null && r.labels?.of)
    if (uniq(own.map((r: Body) => r.labels.rule)).size !== 1) throw new Error('not all by one rule')
    const map = c.standard.filter((x: Body) => ['S10', 'S11', 'S12'].includes(x.id) && x.measured && x.of != null)
    const of = sum(own, (r: Body) => Number(r.labels.of)) + sum(map, (x: Body) => x.of)
    return [of - sum(own, (r: Body) => r.value) - sum(map, (x: Body) => x.value), of]
  }),
  'plugin-read-times': share([promql('histogram_quantile(0.9, sum by (le, handler, read) (rate(engine_read_seconds_bucket{namespace="bifrost-platform-prod"}[1d])))')], 'reads in time', ([p]) => [count(p.points, (x: Body) => !(Number(x.value) >= 2.5)), p.points.length]),
  // Sent to another, handed back or past its date; the rest are with the lines.
  'plugin-orders': share([tasksOf('plugin-orders'), SEATS], 'orders delivered', ([t, s]) => {
    const own = s.seats.filter((x: Body) => x.seat === keeper('plugin-orders')).flatMap((x: Body) => [x.thread, ...(x.past_threads ?? [])]), self = uniq([t.for, ...own].map(bare))
    const sent = t.tasks.filter((x: Body) => self.has(bare(x.from)) && !self.has(bare(x.to))), done = count(sent, (x: Body) => ['delivered', 'accepted'].includes(x.state))
    return [done, done + count(sent, (x: Body) => ['queued', 'claimed', 'read'].includes(x.state))]
  }),

  // ---- the base ----
  'foundation-walls': share([REFS], 'uses that keep to the contract', ([r]) => { const own = r.references.filter((x: Body) => [x.from, x.to].some(d => d === 'foundation' || d === 'assembly')); return [count(own, (x: Body) => !x.unregistered && !x.wrong_way), own.length] }),
  'map-division': share([CAPS], 'tests passed', ([c]) => { const tests = c.domains.flatMap((d: Body) => d.tests ?? []).filter((t: Body) => !t.na); return [count(tests, (t: Body) => t.met === true), tests.length] },
    ['domains as designed', /(\d+) of \d+ domains/, ([c]) => count(c.domains, (d: Body) => d.tests?.length && d.tests.every((t: Body) => t.na || t.met === true))]),
  'map-domains': share([REFS], 'domains in no trouble', ([r]) => [count(r.domains, (d: Body) => d.overall === 'good'), r.domains.length]),
  'map-checks': share([MAP], 'classes that match', ([m]) => [count(m.checks, (c: Body) => c.measured && !c.not_registered.length && !c.not_live.length && !c.problems?.length), m.checks.length]),
  'map-inventory': share([MAP], 'on the map', ([m]) => { const own = m.inventory.filter((x: Body) => x.measured); return [sum(own, (x: Body) => x.on_map), sum(own, (x: Body) => x.total)] }),
  // The oldest day kept is left out: the map may have begun to count within it. Two scan rounds of ten minutes are in time.
  'map-kept-up': share([MAP], 'days in time', ([m]) => { const days = keptDays(m); return [count(days, d => d.kept_up.seconds <= 1200), days.length] },
    ['the newest day, minutes', /took (\d+) min/, ([m]) => Math.round(keptDays(m).at(-1).kept_up.seconds / 60)]),
  'map-unclaimed': way([MAP, CAPS],
    ['in none', first('in no domain'), ([m, c]) => uniq(m.agent_services.unassigned.mcp_tool_names).size + c.standard.find((s: Body) => s.id === 'S20').value],
    ['tools and routes', (_, { share: s }) => s?.of ?? null, ([m, c]) => { const t = m.checks.find((x: Body) => x.class === 'mcp-tool'); return t.registered - t.not_live.length + t.not_registered.length + c.standard.find((s: Body) => s.id === 'S20').of }],
    ['MCP tools in none', /(\d+) MCP tools? and/, ([m]) => uniq(m.agent_services.unassigned.mcp_tool_names).size],
    ['routes in none', /and (\d+) routes?/, ([, c]) => c.standard.find((s: Body) => s.id === 'S20').value]),
  // A standard short of its aim when it first moved this week; every one counts what is wrong.
  'map-fixes': share([CAPS], 'fixes that came true', ([c], now) => {
    const moved = c.standard.filter((s: Body) => { const was = s.steps?.find((x: Body) => now - Date.parse(x.at) <= 7 * DAY); return was && s.value != null && was.from > s.target })
    return [count(moved, (s: Body) => s.value <= s.target), moved.length]
  }),
  'compute-pressure': share([COMPUTE], 'values inside their target', ([b]) => {
    const all = PRESSURE.flatMap(id => points(b, id).map(p => p.value <= limit(b, id)))
    return [count(all, ok => ok), all.length]
  }),
  'compute-room': way([COMPUTE],
    ['cores free, least', /^([\d.]+) cores/, ([b]) => Number(least(points(b, 'compute_cpu_headroom_cores')).toFixed(1))],
    ['memory free now, least', /free now, least \S+ ([\d.]+) GiB/, ([b]) => Number(least(points(b, 'compute_memory_free_gib_now')).toFixed(1))],
    ['memory headroom vs 7-day peak, least', /7-day peak, least \S+ ([\d.]+) GiB/, ([b]) => Number(least(points(b, 'compute_memory_headroom_gib')).toFixed(1))]),
  'compute-disks': way([COMPUTE],
    ['worst write, ms', /^([\d.]+) ms/, ([b]) => { const v = most(points(b, 'compute_disk_write_ms_p99')); return Number(v.toFixed(v >= 100 ? 0 : 1)) }],
    ['disks', /(\d+) disks?/, ([b]) => points(b, 'compute_disks_now').length]),
  'compute-homes': share([COMPUTE, '/api/v1/telemetry/alerts'], 'nodes with a home', ([b, a]) => {
    const home = points(b, 'compute_node_home_now').length, away = uniq(a.alerts.filter((x: Body) => x.labels.alertname === 'BifrostElasticStandbyMarker' && x.state === 'firing').map((x: Body) => x.labels.node))
    return [home, home + count(points(b, 'compute_nodes_without_home_now'), p => !away.has(p.labels.node))]
  }, ['guests', /(\d+) CI guests/, ([b]) => sum(points(b, 'compute_guests_on_protected_now'), p => p.value)]),
  'compute-gpu': way([COMPUTE],
    ['hours on', /([\d.]+) h on in/, ([b]) => Number(sum(points(b, 'compute_gpu_hours_on'), p => p.value).toFixed(1))],
    ['busy, %', /busy ([\d.]+)%/, ([b]) => Number((points(b, 'compute_gpu_utilization_avg')[0].value * 100).toFixed(1))]),
  'bus-traffic': share([OBSERVE], 'topics heard', ([o]) => { const own = o.listening.topics.filter((t: Body) => t.published > 0 && !t.display_only); return [count(own, (t: Body) => t.heard > 0), own.length] }),
  'approvals-readings': share(['/api/v1/readings/approvals'], 'requests done', ([r]) => {
    const done = asked(r, 'executed'), approved = asked(r, 'approved'), lost = uniq([...asked(r, 'failed'), ...asked(r, 'unknown'), ...[...asked(r, 'expired')].filter(x => approved.has(x))])
    return [done.size, done.size + lost.size]
  }, ['requests', first('requests?'), ([r]) => asked(r, 'requests').size], ['approved', /(\d+) approved/, ([r]) => asked(r, 'approved').size], ['done', /(\d+) done/, ([r]) => asked(r, 'executed').size]),
  'approvals-wall-cards': way(['/api/v1/readings/wall-blocks'],
    ['cards', first('cards?'), ([w]) => sum(w.walls, (x: Body) => sum(Object.values<number>(x.by_seat), n => n))],
    ['walls', /from (\d+) walls?/, ([w]) => w.walls.length]),
  'agent-runners': share(['/api/v1/agent/bridge'], 'runners up', ([b]) => [count(b.runners, (r: Body) => r.status === 'ok'), b.runners.length]),
  'memory-store': share([`${A}memories/readings`], 'entries with a home', ([m]) => { const all = sum(Object.values<number>(m.by_domain), n => n); return [all - m.no_home.length, all] },
    ['domains', /in (\d+) domains/, ([m]) => Object.keys(m.by_domain).length]),
  'pg-backups': share(['/api/v1/cluster/postgres/backup-status'], 'backup inside its limit', ([b], now) => [b.signal === 'ok' && now - Date.parse(b.last_completed_at) <= b.max_age_hours * 3_600_000 ? 1 : 0, 1]),
  'self-health': share(['/api/v1/self-health'], 'probes ok', ([s]) => [count(s.probes, (p: Body) => p.status === 'ok'), s.probes.length]),
  'data-husbandry': share(['/api/v1/data-husbandry'], 'lanes ok', ([d]) => [count(d.lanes, (l: Body) => ['healthy', 'due', 'draining'].includes(l.verdict)), d.lanes.length]),
  'market-data-freshness': share(['/api/v1/plugins/market-data/status'], 'kinds fresh', ([m]) => [count(m.freshness, (f: Body) => f.verdict === 'ok'), m.freshness.length]),
  'network-status': share(['/api/v1/network/sla'], 'devices online', ([n]) => [n.devices_up ?? Math.round(n.devices_up_fraction * n.devices_total), n.devices_total]),
  'ib-gateway': share(['/api/v1/plugins/ib-gateway/status'], 'host slot connected', ([g]) => { const own = g.slots.filter((s: Body) => s.slot === 'host'); return [count(own, (s: Body) => s.connected), own.length] }),

  // ---- law, audit and the ledger ----
  // By the steps' grades, not the served counts: one reached in part is missed.
  'law-standards': share([`${A}laws`], 'standards reached', ([l]) => { const g = l.laws.flatMap((x: Body) => x.steps ?? []).map((s: Body) => s.grade); return [count(g, x => x === MET), count(g, x => [MET, PARTLY, MISSED].includes(x as string))] },
    ['laws with none measured', /(\d+) of \d+ laws have no/, ([l]) => count(l.laws, (x: Body) => !(x.steps ?? []).some((s: Body) => [MET, PARTLY, MISSED].includes(s.grade)))]),
  'law-maintenance': share([`${A}laws/maintenance`], 'changes checked in time', ([m]) => { const n = count(m.versions, (v: Body) => v.must_check && v.verdict); return [n - m.checked_late, n + m.overdue_open] },
    ['text versions', /(\d+) text versions?/, ([m]) => m.versions.length]),
  'law-issues': way([`${A}owner-issues?brief=1`],
    ['with no destination', first('open with no'), ([i]) => count(i.issues, (x: Body) => x.stage === 'open' && !x.to)],
    ['open', /(\d+) open[.;·]/, ([i]) => count(i.issues, (x: Body) => x.stage === 'open')]),
  'services-gaps': { ...way([readings('capability_misses')], ['searches that found nothing', /^([\d,]+) search/, ([m]) => total(m, 'capability_misses')]), none: ([m]) => m.readings.filter((r: Body) => r.name === 'capability_misses').every((r: Body) => r.value == null) },
  'north-star': { ...way([`${A}ledger/north-star`], ['rungs reached', first('of'), ([n]) => count(n.rungs, (r: Body) => r.state.status === 'ok')]), none: ([n]) => n.rungs.every((r: Body) => r.state.status === 'unknown') },
  // The map's own last point of a day that has ended, where the widget has the readout's.
  'law-cost': share(['/api/v1/catalog/status?parts=daily'], 'clauses landed', ([m], now) => {
    const today = ctDate(now), l = m.daily.filter((d: Body) => d.date < today && d.landing).at(-1).landing
    return [l.landed, l.total_clauses - l.exempt]
  }),
  // Each reply about progress left a hint of one kind or the other.
  'brief-answers': share([readings('guard_hints')], 'replies that gave a page', ([g]) => {
    const n = (k: string) => sum(rows(g, 'guard_hints').filter(r => r.labels.hint === k), r => r.value)
    return [n('progress-reply-brief'), n('progress-reply-brief') + n('progress-reply-no-brief')]
  }),
  // The daily scan's count against the register PROD serves, counted again; one that changed since the scan says nothing.
  'widget-inventory': share(['/api/v1/catalog/ui-blocks', readings('law_scan_ui_block_lacks')], 'widgets with every part', ([r, t]) => {
    const of = Number(rows(t, 'law_scan_ui_block_lacks')[0]!.labels.of)
    if (r.blocks.length !== of) throw new Error('the register changed since the scan')
    return [count(r.blocks, (b: Body) => b.families?.includes('S') && (b.summary || b.kind === 'scene') && b.ask?.length && b.line), of]
  }),
  'audit-refused': way([WEEK],
    ['refused', first('refused'), ([w]) => total(w, 'guard_blocks') + total(w, 'wall_blocks')],
    ['by the hooks', /hooks (\d+)/, ([w]) => total(w, 'line_guard_blocks')]),
  'audit-overdue': share([LINES], 'due checks judged', ([l]) => {
    const ids = (...ks: string[]) => sum(l.lines, (x: Body) => sum(ks, k => x.acceptance?.[k]?.length))
    return [ids('accepted_ids', 'partly_unfixed_ids'), ids('accepted_ids', 'partly_unfixed_ids', 'verify_overdue_ids')]
  },
    ['still in time', /(\d+) still in time/, ([l]) => sum(l.lines, (x: Body) => x.acceptance?.shipped_verifying_ids?.length)]),
  'audit-verdicts': share([readings('audit_conclusions')], 'came true', ([e]) => [judged(e, MET), judged(e, MET, PARTLY, MISSED)]),
  'audit-unasked': way([LINES], ['never checked', first('never checked'), ([l]) => sum(l.lines, (x: Body) => x.acceptance?.shipped_unrequested_ids?.length)]),
  'lines-plan': share([LINES], 'items delivered', ([l]) => [sum(rounds(l), r => r.items_total - (r.left_ids?.length ?? 0)), sum(rounds(l), r => r.items_total)]),
  'owed-list': way([`${A}ledger/debt`, `${A}ledger/debt?entries=true`],
    ['debts', first('debts? open'), ([d]) => sum(Object.values<number>(d.by_domain), n => n) + (d.no_domain?.length ?? 0)],
    ['of the most urgent kind', /(\d+) of the most urgent/, ([, d]) => count(d.entries, (x: Body) => x.priority === 'P1')],
    ['over a month old', /(\d+) older than a month/, ([, d], now) => count(d.entries, (x: Body) => now - Date.parse(x.first_seen?.at) >= 31 * DAY)]),
}
