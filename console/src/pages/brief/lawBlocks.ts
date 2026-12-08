/*
 * law-conclusion and law-issues (the legislation line's blocks, kept by sdk-govern-ui): whether each of the Owner's issues has somewhere to
 * go. Read: GET /api/v1/agentrt/owner-issues, the issues as the legislation line records them, each with its stage as
 * the platform judges it, its action and who acts (to). The counts by stage and the ones that came back after their law
 * are the platform's; the rest are counts of the served list. What no read serves is written not measured: whether the
 * line named in `to` put the issue on its board, and what the Owner said that no issue cites.
 */

import type { OwnerIssue, OwnerIssuesAnswer } from '@/api/ownerIssues'
import { UI_BLOCKS, defineBlocks } from './blockRegistry'
import type { Block, BriefSources, Cell } from './briefCells'
import { muted } from './briefCells'
import type { BriefSpec } from './briefSpec'
import { interfaceLine } from './capabilityBlocks'
import type { CardException, CardSummary, CardTable, ChartPart } from './cards/cardTypes'

export const LAW_BLOCKS = defineBlocks('law-conclusion', 'law-issues')
export type LawBlockId = (typeof LAW_BLOCKS)[number]
export const isLawBlock = (id: string): id is LawBlockId => (LAW_BLOCKS as readonly string[]).includes(id)
export const LAW_READINGS: Record<LawBlockId, string[]> = { 'law-conclusion': [], 'law-issues': [] }
/** The legislation line's seat: law-conclusion's Interface line (conclusion format v1). */
export const LAW_SEAT = UI_BLOCKS.find(b => b.id === 'law-conclusion')?.line ?? ''

export const ISSUES_PATH = '/api/v1/agentrt/owner-issues?brief=1'
export type IssuesRead = Pick<OwnerIssuesAnswer, 'issues' | 'came_back_after_law'> & { by_stage: Record<string, number> }

export function issuesOf(body: unknown): IssuesRead {
  const b = body as Partial<IssuesRead> | null
  if (!b || !Array.isArray(b.issues) || !b.by_stage) throw new Error('not the owner issues answer')
  return { issues: b.issues, by_stage: b.by_stage, came_back_after_law: b.came_back_after_law ?? 0 }
}

const NOT_SERVED = ['whether the line named has it on its board (no read links an issue to a ledger item)', 'what the Owner said that no issue cites']
const DAY = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric' })
const day = (iso: string) => DAY.format(new Date(iso))
const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t)
const NAME = new Map(UI_BLOCKS.map(b => [b.id, b.name]))

export function lawBlock(id: LawBlockId, _spec: BriefSpec, src: BriefSources, now = Date.now()): Block {
  const name = NAME.get(id) ?? id
  const base = {
    id, title: name, columns: ['Issue', 'Goes to', 'Action', 'Times', 'Last said'],
    source: 'the Owner\'s issues (GET /api/v1/agentrt/owner-issues), kept by the legislation line',
  }
  const card = (rest: Partial<CardSummary> & Pick<CardSummary, 'main' | 'say'>): CardSummary =>
    ({ id, name, scope: id === 'law-conclusion' ? `${LAW_SEAT} · now` : 'open issues · now', at: new Date(now).toISOString(), every: '60 s', state: 'clear', exceptions: [], chart: null, href: `#brief?b=${id}`, source: 'system', size: 'hero', ...rest })
  const r = src.ownerIssues
  if (!r?.ok) {
    const why = r ? `issues not read: ${r.reason}` : 'issues not read'
    const side = id === 'law-conclusion' ? { side: [interfaceLine(src.capabilities, LAW_SEAT).text] } : {}
    return { ...base, rows: [], notes: [], empty: why, card: card({ main: { value: '–', unit: '' }, say: why, state: 'unmeasured', ...side }) }
  }
  const { issues, by_stage, came_back_after_law } = r.data
  const open = issues.filter(i => i.stage === 'open').sort((a, b) => b.times - a.times)
  const nowhere = open.filter(i => !i.to)
  const conflict = open.filter(i => i.action === 'conflict')
  // Nowhere first: they are what the block is asked for. Then by who acts, most issues first.
  const groups = new Map<string, OwnerIssue[]>()
  for (const i of open) groups.set(i.to ?? '', [...(groups.get(i.to ?? '') ?? []), i])
  const ordered = [...groups].sort(([a, x], [b, y]) => (a === '' ? -1 : b === '' ? 1 : y.length - x.length || a.localeCompare(b)))
  const rows: CardTable['rows'] = []
  for (const [to, list] of ordered) {
    const g = `g-${to || 'nowhere'}`
    rows.push({ id: g, cells: [], group: { text: `${to || 'no destination'} · ${list.length}`, mark: to ? 'doing' : 'you' } })
    rows.push(...list.map(i => ({ id: i.issue, cells: [{ text: `${i.issue} ${clip(i.title, 60)}`, title: i.title, wrap: true }, { text: i.action }, { text: `${i.times}× · ${day(i.last_at)}` }] })))
  }
  const parts: ChartPart[] = ([
    { key: 'doing', label: 'open', value: by_stage.open ?? 0, title: 'no law answers it, or he said it again after the law' },
    { key: 'waiting', label: 'watching', value: by_stage.watching ?? 0, title: 'its law in force under 7 days, not said since' },
    { key: 'done', label: 'solved', value: by_stage.solved ?? 0, title: '7 days or more in force, not said since' },
    { key: 'todo', label: 'dropped', value: by_stage.dropped ?? 0, title: 'dropped' },
  ] as ChartPart[]).filter(p => p.value > 0)
  const shown = (nowhere.length ? nowhere : conflict).slice(0, 3)
  const rowHref = (i: OwnerIssue) => `#brief?b=law-issues&row=${encodeURIComponent(i.issue)}`
  // The conclusion (format v1): the same number, the Interface line first under it, each exception to its row.
  const conclusion = id === 'law-conclusion'
  return {
    ...base,
    rows: ordered.flatMap(([, list]) => list).map((i): Cell[] => [
      { text: `${i.issue} ${i.title}` }, i.to ? { text: i.to } : muted('–', 'no destination'), { text: i.action }, { text: String(i.times) }, { text: day(i.last_at) },
    ]),
    notes: NOT_SERVED.map(x => `not measured: ${x}`),
    card: card({
      main: { value: String(nowhere.length), unit: 'open with no destination', ...(nowhere.length ? { tone: 'you' as const } : {}) },
      say: `${open.length} open · ${open.length - nowhere.length} routed · ${conflict.length} wait on the Owner (conflict) · ${came_back_after_law} came back after their law`,
      state: nowhere.length ? 'watch' : 'clear',
      chart: parts.length ? { kind: 'segments', parts, tall: true } : null,
      exceptions: shown.map((i): CardException => ({ key: 'you', text: `${i.issue} ${clip(i.title, 30)}`, aside: i.to ? `conflict · ${i.times}×` : `${i.times}×`, href: rowHref(i) })),
      ...(conclusion ? { side: [interfaceLine(src.capabilities, LAW_SEAT).text], link: { text: 'issues ›', href: '#brief?b=law-issues' } } : { table: { columns: ['Issue', 'Action', 'Said'], layout: 'list', rows } }),
      notMeasured: NOT_SERVED,
    }),
  }
}
