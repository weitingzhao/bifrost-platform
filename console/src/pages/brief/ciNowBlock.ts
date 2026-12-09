/*
 * CI right now (#brief?b=ci-now; line 8-5-ci-brief): what is queued, in CI, landing and releasing at this moment, how
 * long each has been at it. It shows counts and waits, never a share: a moment has no goal.
 *
 * Its sources are the ready queue, the unfinished runs of each CI and delivery pipeline, and the release window, each
 * through the engine (ZONE-2). A source not read is named on the card, never read as nothing running (LAW-8). A wait
 * is counted to the time its own source was read, not to the reader's clock.
 */

import { BLOCK_NAME, defineBlocks } from './blockRegistry'
import { blockModule, noReadings } from './blockModule'
import { blockSource } from './blockSource'
import { type Block, type BriefSources, type Read, plainReason } from './briefCells'
import { isObj } from './briefKit'
import type { BriefSpec } from './briefSpec'
import type { CardSummary, FlowLane, KindFace } from './cards/cardTypes'
import { type BoardGroup, boardChart, boardRows } from './planCards'
import { waitText } from './reachBlock'
import { shortActor } from '../../lib/delivery/releaseWindowWords'

export const CI_NOW_BLOCKS = defineBlocks('ci-now')

/** The pipelines whose unfinished runs are something going on. */
const CI_PIPELINES = ['bifrost-ci-platform', 'bifrost-ci-infra', 'bifrost-ci-engine', 'bifrost-ci-frontend', 'bifrost-ci-python']
const DELIVER_PIPELINES = ['bifrost-deliver-platform', 'bifrost-deliver-platform-prod', 'bifrost-deliver-stg', 'bifrost-deliver-prod', 'bifrost-deliver-research']

/** GET /api/v1/delivery/ready-queue: the ready/ branches waiting to land, as the platform judged each. */
export type ReadyQueue = { as_of: string; repos: { repo: string; reason?: string; waiting: { branch: string; head: string; title?: string; state: string; pushed_at?: string; committed_at?: string }[] }[] }
/** GET /api/v1/delivery/pipelines/{name}/runs: no completion_time is unfinished, no start_time not begun. */
export type PipelineRuns = { pipeline: string; generated_at: string; runs: { name: string; revision?: string; start_time?: string; completion_time?: string }[] }
/** GET /api/v1/delivery/release-window: who holds it and who is queued behind. */
export type ReleaseWindow = { open: boolean; window?: { who?: string; what?: string }; queue?: { who?: string; waited?: string }[] }

const page = { staleTime: 15_000, retry: false, poll: true } as const

export const READY_QUEUE_SOURCE = blockSource<ReadyQueue>({
  name: 'ci-now-ready-queue', label: 'ready queue', path: '/api/v1/delivery/ready-queue', engine: { group: 'delivery', name: 'ready-queue', params: {} }, page,
  parse: b => { if (isObj(b) && typeof b.as_of === 'string' && Array.isArray(b.repos)) return b as unknown as ReadyQueue; throw new Error('ready queue: unexpected answer') },
})
export const WINDOW_SOURCE = blockSource<ReleaseWindow>({
  name: 'ci-now-release-window', label: 'release window', path: '/api/v1/delivery/release-window', engine: { group: 'delivery', name: 'release-window', params: {} }, page,
  parse: b => { if (isObj(b) && typeof b.open === 'boolean') return b as unknown as ReleaseWindow; throw new Error('release window: unexpected answer') },
})
const runsSource = (name: string) => blockSource<PipelineRuns>({
  name: `ci-now-${name.replace(/^bifrost-/, '')}`, label: `runs of ${short(name)}`, path: `/api/v1/delivery/pipelines/${name}/runs`, engine: { group: 'delivery', name: 'pipeline-runs', params: { name } }, page,
  // The answer keeps 200 when the cluster did not answer: its own word says so (reachability).
  parse: b => {
    if (!isObj(b) || !Array.isArray(b.runs)) throw new Error(`runs of ${name}: unexpected answer`)
    if (b.reachability !== 'ok') throw new Error(`runs of ${name}: ${String(b.detail || b.reachability)}`)
    return b as unknown as PipelineRuns
  },
})
const CI_RUNS = CI_PIPELINES.map(runsSource)
const DELIVER_RUNS = DELIVER_PIPELINES.map(runsSource)

/** A pipeline's name as people say it: platform (CI), platform PROD, research. */
function short(pipeline: string): string {
  return pipeline.replace(/^bifrost-(ci|deliver)-/, '').replace(/^platform-prod$/, 'platform PROD').replace(/^platform$/, pipeline.includes('deliver') ? 'platform STG' : 'platform').replace(/^(stg|prod)$/, s => `Trade ${s.toUpperCase()}`)
}

type Going = { id: string; what: string; title: string; wait: number | null; /** Releasing to PROD. */ prod?: boolean }
export type CiNow = { at: string | null; queued: Going[]; ci: Going[]; landing: Going[]; releasing: Going[]; unread: string[] }

const since = (at: string | undefined, to: string) => { const s = (Date.parse(to) - Date.parse(at ?? '')) / 1000; return Number.isFinite(s) ? Math.max(0, s) : null }
const longest = (a: Going, b: Going) => (b.wait ?? -1) - (a.wait ?? -1)

/** What is going on, each thing once: a ready/ branch whose head is in CI is in CI, not also landing or queued. */
export function ciNow(src: BriefSources): CiNow {
  const out: CiNow = { at: null, queued: [], ci: [], landing: [], releasing: [], unread: [] }
  const got = <T,>(r: Read<T>, label: string): T | null => { if (r.ok) return r.data; out.unread.push(`${label}: ${plainReason(r.reason).text}`); return null }
  const queue = got(READY_QUEUE_SOURCE.of(src), 'ready queue')
  const branches = (queue?.repos ?? []).flatMap(r => {
    if (r.reason) out.unread.push(`ready queue of ${r.repo}: ${r.reason}`)
    return r.waiting.map(w => ({ ...w, repo: r.repo.replace(/^bifrost-/, '').replace(/^trade-/, '') }))
  })
  const inCi = new Set<string>()
  const runsOf = (s: typeof CI_RUNS[number], into: 'ci' | 'releasing') => {
    const d = got(s.of(src), s.label)
    for (const run of d?.runs ?? []) {
      if (run.completion_time) continue
      const b = branches.find(x => run.revision && (x.head === run.revision || x.head.startsWith(run.revision)))
      if (into === 'ci' && b) inCi.add(b.head)
      const what = `${short(d!.pipeline)} · ${b ? b.branch.replace(/^ready\//, '') : run.revision?.slice(0, 9) ?? run.name}`
      out[run.start_time ? into : 'queued'].push({ id: run.name, what, title: b?.title ?? run.name, wait: since(run.start_time, d!.generated_at), prod: /-prod$|-research$/.test(d!.pipeline) })
    }
  }
  CI_RUNS.forEach(s => runsOf(s, 'ci'))
  DELIVER_RUNS.forEach(s => runsOf(s, 'releasing'))
  for (const b of branches) {
    if (inCi.has(b.head)) continue
    const row = { id: `${b.repo}/${b.branch}`, what: `${b.repo} · ${b.branch.replace(/^ready\//, '')}`, title: b.title ?? b.branch, wait: since(b.pushed_at ?? b.committed_at, queue!.as_of) }
    out[b.state === 'landing' ? 'landing' : b.state === 'ci_running' ? 'ci' : 'queued'].push(row)
  }
  const win = got(WINDOW_SOURCE.of(src), 'release window')
  for (const [i, q] of (win?.queue ?? []).entries()) out.queued.push({ id: `window-${i}`, what: `release window · ${shortActor(q.who ?? '?')}`, title: 'waits for the release window', wait: null })
  if (win?.window?.who && win.open) {
    const who = win.window.who
    if (!out.releasing.some(r => r.id === who)) out.releasing.push({ id: `window-${who}`, what: `release window · ${shortActor(who)}`, title: `held for ${win.window.what ?? 'a release'}`, wait: null })
  }
  for (const k of ['queued', 'ci', 'landing', 'releasing'] as const) out[k].sort(longest)
  out.at = queue?.as_of ?? null
  return out
}

/** The stations a change passes, in order; what stands still between two is at the one it left (ci-stuck). */
export const CI_STATIONS = ['Queue', 'CI', 'main', 'STG', 'PROD']
function stations(m: CiNow, at: string): KindFace {
  const at_ = (xs: Going[], station: (g: Going) => number, state: 'moving' | 'waiting') => xs.map(g => ({ id: g.id, text: g.what, title: g.title, station: station(g), seconds: g.wait, state }))
  // A held window says no place it releases to, so it has no station.
  return { kind: 'stations', at, stations: CI_STATIONS, runs: [
    ...at_(m.queued, () => 0, 'waiting'), ...at_(m.ci, () => 1, 'moving'), ...at_(m.landing, () => 2, 'moving'),
    ...at_(m.releasing.filter(g => !g.id.startsWith('window-')), g => (g.prod ? 4 : 3), 'moving'),
  ] }
}

const STAGES = [['queued', 'Queued', 'waiting'], ['ci', 'In CI', 'doing'], ['landing', 'Landing on main', 'doing'], ['releasing', 'Releasing', 'doing']] as const

export function ciNowBlock(id: (typeof CI_NOW_BLOCKS)[number], _spec: BriefSpec, src: BriefSources, now = Date.now()): Block {
  const m = ciNow(src)
  const all = [...m.queued, ...m.ci, ...m.landing, ...m.releasing]
  const top = [...all].sort(longest)[0]
  const name = BLOCK_NAME.get(id) ?? id
  const wait = (g: Going) => (g.wait == null ? '–' : waitText(g.wait))
  const groups: BoardGroup[] = STAGES.map(([k, label, mark]) => ({ id: k, label, mark, rows: m[k].map(g => ({ id: g.id, cells: [{ text: g.what, title: g.title, wrap: true }, { text: wait(g), title: g.title }] })) }))
  const counts = STAGES.map(([k, label]) => `${m[k].length} ${label.toLowerCase()}`).join(', ')
  const lane = (label: string, rows: Going[], live?: boolean): FlowLane => ({ label, ...(live ? { live } : {}), rows: rows.map(g => ({ id: g.id, text: g.what, aside: m.landing.includes(g) ? 'landing' : wait(g), title: g.title })) })
  const none = all.length === 0 && m.unread.length > 0
  const card: CardSummary = {
    id, name, scope: 'right now', at: m.at ?? new Date(now).toISOString(), every: '30 s', href: `#brief?b=${id}`, source: 'system', size: 'm', fit: true, exceptions: [], chart: null,
    ...(none ? {} : { face: stations(m, m.at ?? new Date(now).toISOString()), flow: [lane('Waiting', [...m.queued]), lane('Running CI', [...m.ci, ...m.landing], true), lane('Releasing', m.releasing, true)] }),
    main: none ? { value: '–', unit: 'under way' } : { value: String(all.length), unit: 'under way', ...(top?.wait != null ? { aside: `longest so far ${waitText(top.wait)}, ${top.what}` } : {}), ...(all.length ? { tone: m.queued.length ? 'waiting' as const : 'doing' as const } : {}) },
    say: none ? 'not read' : all.length ? `${counts}${top?.wait != null ? `; longest ${top.what}` : ''}` : 'nothing is queued, in CI, landing or releasing',
    state: none ? 'unmeasured' : m.queued.length ? 'watch' : 'clear',
    ...(m.unread.length ? { notMeasured: m.unread } : {}),
    ...(all.length ? { size: 'hero' as const, ...boardChart(groups), table: { columns: ['What', 'For'], layout: 'list' as const, rows: boardRows(groups) } } : {}),
  }
  return {
    id: id as Block['id'], title: name, columns: ['Stage', 'What', 'For'], cols: [{ role: 'text' as const }, { role: 'text' as const, wrap: 'word' as const }], card, wholeInText: true,
    source: 'the ready/ branches waiting to land (GET /api/v1/delivery/ready-queue), the unfinished runs of each CI and delivery pipeline (/api/v1/delivery/pipelines/<name>/runs), the release window (/api/v1/delivery/release-window)',
    rows: STAGES.flatMap(([k, label]) => m[k].map(g => [{ text: label }, { text: g.what, title: g.title }, { text: wait(g) }])),
    empty: none ? `not read: ${m.unread[0]}` : 'nothing is queued, in CI, landing or releasing',
    lead: counts, ...(m.unread.length ? { notes: m.unread.map(u => `Not read: ${u}.`) } : {}),
  }
}

/** CI right now (Brief spec 3b): its block, and the sources it reads. */
export const CI_NOW = blockModule({
  ids: CI_NOW_BLOCKS, readings: noReadings(CI_NOW_BLOCKS), build: (id, spec, src) => ciNowBlock(id, spec, src), card: true,
  sources: [READY_QUEUE_SOURCE, WINDOW_SOURCE, ...CI_RUNS, ...DELIVER_RUNS],
})
