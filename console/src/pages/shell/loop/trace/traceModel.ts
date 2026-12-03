import type { LedgerItem, LedgerLine, LedgerLineDetail } from '@bifrost/ui/city/linesledger'
import type { LineageThread } from '@/api/lineage'

/*
 * Trace: one record of work seen three ways. A plan is a ledger item; its steps are the commits whose Work trailer
 * names it (the platform's evidence, each with how far it got); the agent behind a commit is the thread that stamped
 * it (lineage); a domain is the lines the ledger files under it. Nothing here is judged by the page: an item's state
 * and reason are the platform's, a commit's stage is the evidence note, the hand behind a commit is its trailer.
 */

/** How far a commit got, from the ledger's evidence note. */
export type CommitStage = 'work' | 'main' | 'prod'
/** How far an item got: no commit yet, the least advanced of its commits, or done (the platform says ok). */
export type ItemStage = 'planned' | CommitStage | 'done'

export const ITEM_STAGES: readonly ItemStage[] = ['planned', 'work', 'main', 'prod', 'done']
export const COMMIT_STAGES: readonly CommitStage[] = ['work', 'main', 'prod']
export const STAGE_LABEL: Record<ItemStage, string> = { planned: 'Planned', work: 'In work', main: 'On main', prod: 'On PROD', done: 'Done' }

export type TraceCommit = { repo: string; sha: string; at: string; stage: CommitStage; note: string; session: string | null; subject: string | null }
export type TraceItem = {
  id: string; title: string; line: string; domain: string
  status: LedgerItem['status']; reason: string; waitingOn: string | null; since: string
  commits: TraceCommit[]; stage: ItemStage
  /** The platform says it failed, or it waits on someone. */
  held: boolean
  /** Newest move: its newest commit, else when it was written. */
  lastAt: string
}
export type TraceAgent = { id: string; name: string; home: string | null; domain: string | null; items: TraceItem[]; commits: TraceCommit[]; lastAt: string }
export type TraceDomain = { id: string; lines: LedgerLine[]; items: TraceItem[]; agents: string[] }
export type Trace = { items: TraceItem[]; agents: TraceAgent[]; domains: TraceDomain[] }

export function commitStage(note: string | undefined): CommitStage {
  const n = (note ?? '').toLowerCase()
  if (/not on main/.test(n)) return 'work'
  if (/on main, not on prod/.test(n)) return 'main'
  if (/on prod|applied/.test(n)) return 'prod'
  return 'work'
}

export function itemStage(status: LedgerItem['status'], commits: readonly TraceCommit[]): ItemStage {
  if (status === 'ok') return 'done'
  if (!commits.length) return 'planned'
  return COMMIT_STAGES.find(s => commits.some(c => c.stage === s)) ?? 'prod'
}

const newest = (xs: readonly string[]): string => xs.reduce((a, b) => (Date.parse(b) > Date.parse(a) ? b : a), xs[0] ?? '')
export const sessionOf = (thread: string | undefined): string | null => thread ? thread.replace(/^thread:/, '') : null
const domainOf = (l: LedgerLine | undefined, id: string) => l?.domain || id

/** Joins the lines, their ledgers and the lineage window into the three views. Lines whose ledger was not read add no items. */
export function buildTrace(lines: readonly LedgerLine[], details: readonly LedgerLineDetail[], threads: readonly LineageThread[]): Trace {
  const byLine = new Map(lines.map(l => [l.id, l]))
  const hand = new Map<string, { session: string; subject: string }>()
  for (const t of threads) {
    if (!t.session) continue
    for (const r of t.repos) for (const c of r.commits) {
      for (const sha of [c.sha, c.landed_sha]) if (sha) hand.set(`${r.repo}@${sha}`, { session: t.session, subject: c.subject })
    }
  }
  const items: TraceItem[] = details.flatMap(d => d.items.filter(i => i.kind === 'item' && !i.handed_to).map(i => {
    const commits: TraceCommit[] = i.evidence.filter(e => e.kind === 'commit').map(e => {
      const [repo, sha = ''] = e.ref.split('@'), h = hand.get(e.ref)
      return { repo, sha, at: e.at, stage: commitStage(e.note), note: e.note ?? '', session: h?.session ?? null, subject: h?.subject ?? null }
    })
    return {
      id: i.id, title: i.title, line: d.id, domain: domainOf(byLine.get(d.id), d.id),
      status: i.status, reason: i.status_reason, waitingOn: i.waiting_on ?? null, since: i.since,
      commits, stage: itemStage(i.status, commits), held: i.status === 'fail' || i.status === 'boundary',
      lastAt: newest([i.since, ...commits.map(c => c.at)]),
    }
  }))

  const homeOf = new Map(lines.flatMap(l => { const s = sessionOf(l.liveness?.thread); return s ? [[s, l.id] as const] : [] }))
  const named = new Map(threads.map(t => [t.session, t.title]))
  const sessions = [...new Set(items.flatMap(i => i.commits.map(c => c.session)).filter((s): s is string => s != null))]
  const agents: TraceAgent[] = sessions.map(s => {
    const mine = items.filter(i => i.commits.some(c => c.session === s)), commits = mine.flatMap(i => i.commits.filter(c => c.session === s))
    const home = homeOf.get(s) ?? null
    return {
      id: s, name: named.get(s) || (home ? `${home} seat` : s), home,
      domain: home ? domainOf(byLine.get(home), home) : mostCommon(mine.map(i => i.domain)),
      items: mine, commits, lastAt: newest(commits.map(c => c.at)),
    }
  })

  const domainIds = [...new Set(lines.map(l => domainOf(l, l.id)))]
  const domains: TraceDomain[] = domainIds.map(id => {
    const ls = lines.filter(l => domainOf(l, l.id) === id), its = items.filter(i => i.domain === id)
    return { id, lines: ls, items: its, agents: agents.filter(a => a.domain === id || a.items.some(i => i.domain === id)).map(a => a.id) }
  })
  return { items, agents, domains }
}

function mostCommon(xs: readonly string[]): string | null {
  const n = new Map<string, number>()
  for (const x of xs) n.set(x, (n.get(x) ?? 0) + 1)
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
}

export const open = (xs: readonly TraceItem[]) => xs.filter(i => i.stage !== 'done')
export const held = (xs: readonly TraceItem[]) => xs.filter(i => i.held)
export const doneCount = (xs: readonly TraceItem[]) => xs.filter(i => i.stage === 'done').length
export const countBy = <S extends string>(stages: readonly S[], of: (s: S) => number) => stages.map(s => ({ stage: s, n: of(s) }))

/** Tone of a group: red when anything is held, green when all done, plain while moving. */
export function tone(xs: readonly TraceItem[]): 'fail' | 'ok' | 'accent' | 'unknown' {
  if (!xs.length) return 'unknown'
  if (held(xs).length) return 'fail'
  return open(xs).length ? 'accent' : 'ok'
}

/** The first card shown: the plan, agent or domain with the most held, then the most open items. */
export function pressing<T>(xs: readonly T[], itemsOf: (x: T) => readonly TraceItem[]): T | undefined {
  return [...xs].sort((a, b) => (held(itemsOf(b)).length - held(itemsOf(a)).length) || (open(itemsOf(b)).length - open(itemsOf(a)).length))[0]
}
