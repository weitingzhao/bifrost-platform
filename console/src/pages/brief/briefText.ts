import { readLineTasks, tasksOf, tasksPath } from './handedOut'
import { LINES_PATH, ledgerLinesOf } from './linesBlocks'
import type { ReleaseWindowResponse } from '@/domains/delivery/api/deliveryTypes'
import { seatsOf } from './briefCells'
import { CARDS_PATH, ledgerOf, ledgerPath } from './lineBlocks'
import { WORKFORCE_PATH, aliveMapOf } from './aliveBlocks'
import { LINEAGE_PATH, lineageOf } from './liveActivity'
import { DEBT_ALL_PATH, debtPath, lineDebtOf } from './lineDebt'
import { guardHintsOf, guardHintsPath, rosterTasksPath, STATION_SEAT, stationAsksOf, stationAsksPath } from './stationBlocks'
import { AUDIT_SEAT } from './auditBlocks'
import { ciLineageDays, ciLineageOf, ciLineagePath } from './ciRhythm'
import { ALL_IDLE_PATH, allIdleOf } from './teamIdle'
import { QUESTIONS_PATH, REQUESTS_PATH, questionsOf, requestsOf } from './ownerBlocks'
import { type Block, type BriefSources, type Evaluation, type Read, type ServicesManifest, type SessionManifest, briefDigest, digestRows, buildBlocks, knownPipeline, readingNames, twoWindowNames } from './briefModel'
import { type BlockId, type BriefSpec, MAX_DAYS } from './briefSpec'
import type { PlanSectionId } from './planView'
import { blocksBesideCards, briefCards, builtPlan } from './briefCards'
import { type HeadServes, headParts, headServes, servesReadings, servesText } from './headParts'
import { itemsFull, itemsFullText } from './itemsFull'
import { cardText } from './cards/cardTypes'
import { seriesNames } from './briefViews'
import { UI_PRESETS } from './blockRegistry'
import { type Reach, readReach } from './reachBlock'
import { CI_LINE, ciTargetsOf } from './ciGlance'
import { CI_FLOW_READINGS, isCiPage } from './ciPage'
import { type BriefNote, NOTE_CAVEAT, latestLineNote, noteByline, noteWindow, readNotes, slottedNote } from './briefNotes'

/*
 * What a recipe reads, and the agent's text face, kept free of React and of the Console's fetch helpers so the
 * platform MCP server's get_brief imports this very module (with briefSpec, briefModel, briefCells, servicesBlocks):
 * the page and the tool decide the same reads and draw the same blocks, so both faces carry the same numbers.
 */

const CT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
const CT_DAY = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric' })

const needs = (blocks: readonly BlockId[], ...ids: BlockId[]) => ids.some(id => blocks.includes(id))

/** Which sources a recipe's blocks read; the readout's span is 31 days, so the window before needs days × 2 ≤ 31. */
export type BriefPlan = {
  names: string[]
  twoNames: string[]
  /** days × 2, or null when it is past the readout's span (no window before for the services then). */
  twoDays: number | null
  tools: boolean
  actions: boolean
  hooks: boolean
  overview: boolean
  /** The sessions' heartbeat manifests (services blocks; line-plan places commits no release carries by checkouts). */
  sessions: boolean
  /** What each environment runs against main (services-reach). */
  reach: boolean
  /** The release window (line-plan). */
  releaseWindow: boolean
  /** The line whose ledger line-plan reads, when that block is asked for. */
  ledger: string | null
  tasks: boolean
  /** Two days of commits with their sessions and Work keys (line-plan: each item's activity and Recent). */
  lineage: boolean
  /** The line's tech debt (line-plan's Debt). */
  debt: boolean
  /** The requests and questions waiting on the Owner (needs-owner). */
  owner: boolean
  /** The station's page: the tasks to the station, every thread's unread mail, the hook hints. */
  stationTasks: boolean
  stationAsks: boolean
  /** The tasks to the audit seat (audit-desk). */
  auditTasks: boolean
  allIdle: boolean
  hints: boolean
  /** The readings a preset's pairing counts its use with (registry serves), read on their own. */
  servesNames: string[]
  /** Every line's debt, counted per domain (the owed page without a line). */
  debtAll: boolean
  /** The map's workforce (line-alive). */
  workforce: boolean
  /** The ledger's all-lines read (lines-plan). */
  lines: boolean
  /** The roster's seats: a session named by its line (services-current, services-reach, needs-owner). */
  seats: boolean
  /** The days of lineage commit graph to read (ci-rhythm, ci-merges: one read for both), else null. */
  ciLineage: number | null
  /** The readings to read per day (view=trend), else none. */
  series: string[]
  /** The CI line's standards, for the CI targets (ci-highlights, the CI report). */
  ciTargets: boolean
  /** The CI line's newest brief note (ci-issues). */
  ciNote: boolean
}

export function briefPlan(spec: BriefSpec): BriefPlan {
  const b = spec.blocks
  const twoNames = twoWindowNames(b)
  const twoDays = spec.days * 2
  const owed = needs(b, 'owed-conclusion', 'owed-list')
  // The audit page: the acceptance over every line, one line's page for its dates and conclusions, the audit's desk.
  const audit = needs(b, 'audit-conclusion', 'audit-verdicts', 'audit-unasked')
  return {
    // The CI page's Merge flow reads the landing and deploy readings besides the blocks' own (I39).
    names: [...readingNames(b), ...(isCiPage(spec) ? CI_FLOW_READINGS : [])],
    twoNames,
    twoDays: twoNames.length > 0 && twoDays <= MAX_DAYS ? twoDays : null,
    tools: needs(b, 'services', 'services-tools'),
    actions: needs(b, 'services', 'services-actions', 'services-can'),
    hooks: needs(b, 'services', 'services-skills', 'services-hooks'),
    overview: needs(b, 'services', 'services-current', 'services-reach'),
    sessions: needs(b, 'services', 'services-current', 'services-reach', 'line-plan'),
    reach: needs(b, 'services-reach', 'line-plan', 'ci-stuck'),
    releaseWindow: needs(b, 'line-plan'),
    ledger: needs(b, 'line-plan') || ((owed || audit) && spec.line != null) ? spec.line : null,
    tasks: needs(b, 'line-plan') && spec.line != null,
    // A plan page cut to some sections (part=) reads only what those sections draw: the commits feed In progress's
    // activity, Recent, the stages' STG and the rhythm, the map also feeds Handed out's peers and the names Who is idle leads with, the debt register only Debt.
    lineage: needs(b, 'line-plan') && spec.line != null && shows(spec, 'in-progress', 'recent', 'stages', 'rhythm'),
    debt: (needs(b, 'line-plan') && spec.line != null && shows(spec, 'debt')) || (owed && spec.line != null),
    debtAll: owed && spec.line == null,
    owner: needs(b, 'needs-owner', 'line-plan', 'lines-plan', 'ci-needs-owner'),
    workforce: needs(b, 'line-alive', 'station-conclusion', 'station-desk', 'station-doorbell') || (needs(b, 'line-plan') && shows(spec, 'in-progress', 'recent', 'handed-out', 'idle')),
    // A line's plan reads the all-lines ledger for its wait graph (Push today's cycles and unowned waits, Depends on's pairs).
    lines: needs(b, 'lines-plan') || audit || (needs(b, 'line-plan') && spec.line != null && shows(spec, 'push', 'depends')),
    seats: needs(b, 'services', 'services-current', 'services-reach', 'needs-owner', 'line-plan', 'lines-plan', 'station-conclusion', 'station-desk', 'station-doorbell', 'ci-needs-owner'),
    stationTasks: needs(b, 'station-conclusion', 'station-desk'),
    stationAsks: needs(b, 'station-conclusion', 'station-desk'),
    auditTasks: needs(b, 'audit-desk'),
    allIdle: needs(b, 'station-conclusion', 'station-desk', 'station-doorbell'),
    ciLineage: ciLineageDays(spec),
    // A preset whose pairing names hint kinds reads the hints for its Served-by row (registry serves).
    hints: needs(b, 'station-hints') || Boolean(spec.preset && UI_PRESETS.find(p => p.id === spec.preset)?.serves?.hooks.length),
    servesNames: servesReadings(spec),
    series: spec.view === 'trend' ? seriesNames(b) : [],
    ciTargets: needs(b, 'ci-highlights', 'ci-conclusion', 'ci-issues'),
    ciNote: needs(b, 'ci-issues'),
  }
}

/** Whether the plan page draws any of these sections: all of them when the address names no part. */
function shows(spec: BriefSpec, ...ids: PlanSectionId[]): boolean {
  return spec.part == null || ids.some(id => spec.part!.includes(id))
}

export function windowLine(spec: BriefSpec, from?: string, to?: string): string {
  const span = spec.days === 1 ? 'the last whole day' : `the last ${spec.days} whole days`
  // The window's end is the start of the day after its last day.
  const last = to ? CT_DAY.format(new Date(new Date(to).getTime() - 1)) : null
  const first = from ? CT_DAY.format(new Date(from)) : null
  const dates = first && last ? (first === last ? ` (${last})` : ` (${first} – ${last})`) : ''
  return `${span}${dates}, beside the ${spec.days === 1 ? 'day' : `${spec.days} days`} before`
}

/** The line under the title: when it was read, the window, and the pipeline as the readings name it (an address
 *  naming none the readings know shows no text of its own). */
export function headLine(spec: BriefSpec, ev: Evaluation | undefined, readAt: number | undefined): string {
  const pipeline = spec.pipeline ? (knownPipeline(ev, spec.pipeline) ? ` · pipeline ${knownPipeline(ev, spec.pipeline)}` : ' · unknown pipeline') : ''
  return (readAt ? `Read ${CT.format(new Date(readAt))} CT · ` : '') + windowLine(spec, ev?.window?.from, ev?.window?.to) + pipeline
}

/** What the page holds, said once at the top: how many blocks, each by title, and how many are the system's numbers
 *  and how many an agent's words. */
export function contentsLine(items: PageItem[]): string {
  const notes = items.filter(i => 'note' in i).length
  const beside = items.flatMap(i => 'note' in i ? [] : i.sections?.flatMap(s => s.agentNotes ?? []) ?? []).length
  const system = items.length - notes
  const parts = [`${system} from the system`, ...(notes ? [`${notes} agent's note${notes === 1 ? '' : 's'}`] : []), ...(beside ? [`${beside} agent's note${beside === 1 ? '' : 's'} beside sections`] : [])]
  return `${items.length} block${items.length === 1 ? '' : 's'} (${parts.join(', ')}): ${items.map(itemTitle).join(' · ')}`
}

/** A page's blocks and agents' notes in the address's order. */
export type PageItem = Block | { note: BriefNote }
export const itemTitle = (i: PageItem) => ('note' in i ? `Agent's note ${i.note.id}` : i.title)

export function pageItems(spec: BriefSpec, blocks: Block[], notes: readonly (BriefNote | null)[] = []): PageItem[] {
  const out: PageItem[] = []
  const at = (k: number) => spec.notes.forEach((n, j) => { if (!n.section && n.at === k && notes[j]) out.push({ note: notes[j] }) })
  blocks.forEach((b, k) => {
    at(k)
    const sections = b.sections?.map(s => ({ ...s, agentNotes: spec.notes.flatMap((n, j) => n.at === k + 1 && n.section === s.id && notes[j] ? [notes[j]] : []) }))
    out.push(sections ? { ...b, sections } : b)
  })
  spec.notes.forEach((n, j) => { if (!n.section && n.at >= blocks.length && notes[j]) out.push({ note: notes[j] }) })
  return out
}

/** A note in the text face: its byline, its words, the caveat. */
function noteSection(n: BriefNote, pageDays: number): string {
  const w = noteWindow(n, pageDays)
  return 'missing' in n ? `## ${noteByline(n)}` : `## ${noteByline(n)}\n${w ? `(${w})\n` : ''}${n.text}\n(${NOTE_CAVEAT})`
}

/** The text face's first line, then the blocks. */
export function briefText(spec: BriefSpec, all: Block[], head: string, denied = false, notes: readonly (BriefNote | null)[] = [], serves: HeadServes | null = null): string {
  const extra = (spec.ignored > 0 ? ` · ${spec.ignored} part(s) of the address left out` : '') + (denied ? ' · some reads refused: sign in on the Console' : '')
  // The first line is the page head's (BriefHead): what it answers, when read, the window only when a block reads
  // days, whose numbers. Then the cards, each the same four things the page draws; the items' full form; the blocks.
  const cards = briefCards(spec, all)
  const blocks = blocksBesideCards(spec, all)
  const items = pageItems(spec, blocks, notes)
  const h = headParts(spec, items, cards)
  const view = builtPlan(all)
  const read = /^Read [^·]+/.exec(head)?.[0].trim().replace(/^Read/, 'read')
  const windowPart = h.usesDays ? head.replace(/^Read [^·]+ · /, '') : null
  const line1 = [h.title, ...(h.written != null ? [`ledger ${new Date(h.written).toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} CT`] : []), ...(read ? [read] : []), ...(windowPart ? [windowPart] : []), h.tags.map(t => t.label).join(', ')].join(' · ')
  const cardPart = cards ? `\n\n## ${[cards.view?.line ?? spec.line, cards.view ? cards.view.scope?.where ?? 'Whole line' : `${spec.days} d`, `${spec.preset ? `preset ${spec.preset}, ` : ''}summary form`].filter(Boolean).join(' · ')}\n${cards.cards.map(cardText).join('\n')}` : ''
  const fullPart = view && spec.full.includes('plan-items') ? `\n\n${itemsFullText(itemsFull(view, spec.group, spec.order), view.scope?.where ?? 'Whole line')}` : ''
  // The head's Ask row (10-cockpit/I39): each block and how to ask for it, from the block registry.
  const askLine = h.asks.length ? `\nask: ${h.asks.map(a => `${a.name} — ${a.ask.join(' · ')}`).join('; ')}` : ''
  const servesLine = serves ? `\nserved by: ${servesText(serves)}` : ''
  const top = `${line1}${extra}${askLine}${servesLine}${items.length > 1 ? `\n${contentsLine(items)}` : ''}${cardPart}${fullPart}`
  if (!notes.some(n => n) && !blocks.some(b => b.sections)) return blocks.length ? briefDigest(top, blocks) : top
  // Each run of blocks as the digest draws it, a note between runs as its own section.
  const out = [top]
  let run: Block[] = []
  const flush = () => { if (run.length) out.push(briefDigest('', run).replace(/^\n/, '')); run = [] }
  for (const i of items) {
    if ('note' in i) { flush(); out.push('', noteSection(i.note, spec.days)) } else if (i.sections) {
      flush()
      out.push('', `## ${i.title}`)
      if (i.noView && i.notes?.[0]) out.push(`note: ${i.notes[0]}`)
      for (const s of i.sections) {
        if (s.lead) out.push(s.lead)
        if (s.rows.length) out.push(i.columns.join(' | '), ...digestRows({ id: i.id, rows: s.rows }))
        for (const n of s.notes) out.push(`note: ${n}`)
        for (const n of s.agentNotes ?? []) out.push('', noteSection(n, spec.days))
      }
      out.push(`source: ${i.source}`)
    } else run.push(i)
  }
  flush()
  return out.join('\n')
}

/** Who holds the release window now (line-plan). */
export const RELEASE_WINDOW_PATH = '/api/v1/delivery/release-window'

/** A platform GET (the MCP server's own client, with its token): the answer's body, or a throw. */
export type PlatformGet = (path: string) => Promise<unknown>

async function readOne<T>(what: string, run: () => Promise<unknown>, check: (body: unknown) => T): Promise<Read<T>> {
  try {
    return { ok: true, data: check(await run()) }
  } catch (e) {
    return { ok: false, reason: `${what}: ${e instanceof Error ? e.message : String(e)}` }
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => v != null && typeof v === 'object' && !Array.isArray(v)
const fail = (what: string): never => {
  throw new Error(`${what}: unexpected answer`)
}

function evaluationOf(body: unknown): Evaluation {
  return isObj(body) && Array.isArray(body.readings) ? (body as Evaluation) : fail('evaluation readings')
}

/**
 * The recipe's sources from the platform API directly (the routes the engine reads stand in front of for the page):
 * GET /api/v1/readings/evaluation, /api/v1/mcp/tools, /api/v1/actions, /api/v1/agent/hosts/hooks,
 * /api/v1/mcp/overview, /api/v1/catalog/services-manifest, /api/v1/agent/sessions/manifests and /health, and every other
 * source briefPlan marks (the test briefSourcesPlan holds each mark to its field). A read that fails is that source's reason, never a 0.
 */
export async function readBriefSources(spec: BriefSpec, get: PlatformGet): Promise<{ sources: BriefSources; evaluation?: Evaluation }> {
  const plan = briefPlan(spec)
  const evalPath = (days: number, names: string[], compare: boolean) =>
    `/api/v1/readings/evaluation?${new URLSearchParams({ days: String(days), name: names.join(','), ...(compare ? { compare: '1' } : {}) })}`
  const [evaluation, two, tools, actions, hooks, overview, mainLists, sessionLists, health, series, reach, seats, ledger, ownerRequests, ownerQuestions, workforce, cards, ledgerLines, lineage, debt, releaseWindow, debtAll, stationTasks, auditTasks, stationAsks, allIdle, guardHints, ciLineage, ciTargets] = await Promise.all([
    plan.names.length === 0 ? Promise.resolve<Read<Evaluation>>({ ok: true, data: { readings: [] } }) : readOne('evaluation readings', () => get(evalPath(spec.days, plan.names, true)), evaluationOf),
    plan.twoDays == null ? Promise.resolve(undefined) : readOne('evaluation readings', () => get(evalPath(plan.twoDays as number, plan.twoNames, false)), evaluationOf),
    plan.tools
      ? readOne('MCP tools', () => get('/api/v1/mcp/tools'), b => {
          if (!isObj(b) || !Array.isArray(b.tools)) fail('MCP tools')
          const o = b as { tools: { name: string; description: string; implemented?: boolean }[]; implemented_count?: number }
          return { tools: o.tools.filter(t => typeof t?.name === 'string'), implemented_count: Number(o.implemented_count ?? 0) }
        })
      : Promise.resolve(undefined),
    plan.actions
      ? readOne('actions', () => get('/api/v1/actions'), b =>
          Array.isArray(b) ? b.filter((a): a is { id: string; tier: string; domain?: string; description: string } => isObj(a) && typeof a.id === 'string' && typeof a.tier === 'string') : fail('actions'),
        )
      : Promise.resolve(undefined),
    plan.hooks ? readOne('host hooks', () => get('/api/v1/agent/hosts/hooks'), b => (isObj(b) && Array.isArray(b.hosts) ? b : fail('host hooks'))) : Promise.resolve(undefined),
    plan.overview ? readOne('MCP overview', () => get('/api/v1/mcp/overview'), b => (isObj(b) ? b : fail('MCP overview'))) : Promise.resolve(undefined),
    plan.overview ? readOne('services manifest', () => get('/api/v1/catalog/services-manifest'), b => (isObj(b) ? (b as ServicesManifest) : fail('services manifest'))) : Promise.resolve(undefined),
    plan.sessions
      ? readOne('session manifests', () => get('/api/v1/agent/sessions/manifests'), b => (isObj(b) && Array.isArray(b.sessions) ? (b.sessions as SessionManifest[]) : fail('session manifests')))
      : Promise.resolve(undefined),
    readOne('health', () => get('/health'), b => (isObj(b) && typeof b.namespace === 'string' ? b.namespace : null)),
    plan.series.length === 0
      ? Promise.resolve(undefined)
      : readOne('per-day readings', () => get(`/api/v1/readings/evaluation?${new URLSearchParams({ series: 'day', days: String(spec.days), name: plan.series.join(',') })}`), evaluationOf),
    plan.reach ? readOne('delivery', () => readReach((_read, _params, path) => get(path)), b => b as Reach) : Promise.resolve(undefined),
    plan.seats ? readOne('seats', () => get('/api/v1/catalog/seats'), seatsOf) : Promise.resolve(undefined),
    plan.ledger ? readOne('ledger', () => get(ledgerPath(plan.ledger as string)), ledgerOf) : Promise.resolve(undefined),
    plan.owner ? readOne('requests', () => get(REQUESTS_PATH), requestsOf) : Promise.resolve(undefined),
    plan.owner ? readOne('questions', () => get(QUESTIONS_PATH), questionsOf) : Promise.resolve(undefined),
    plan.workforce ? readOne('workforce', () => get(WORKFORCE_PATH), aliveMapOf) : Promise.resolve(undefined),
    plan.ledger ? readOne('cards', () => get(CARDS_PATH), requestsOf) : Promise.resolve(undefined),
    plan.lines ? readOne('ledger', () => get(LINES_PATH), ledgerLinesOf) : Promise.resolve(undefined),
    plan.lineage ? readOne('lineage', () => get(LINEAGE_PATH), lineageOf) : Promise.resolve(undefined),
    plan.debt ? readOne('debt', () => get(debtPath(spec.line as string)), lineDebtOf) : Promise.resolve(undefined),
    plan.releaseWindow ? readOne('release window', () => get(RELEASE_WINDOW_PATH), b => (isObj(b) && typeof b.open === 'boolean' ? (b as unknown as ReleaseWindowResponse) : fail('release window'))) : Promise.resolve(undefined),
    // The owed page without a line, the station's and the audit's desks: the same reads the page makes through the engine.
    plan.debtAll ? readOne('debt', () => get(DEBT_ALL_PATH), lineDebtOf) : Promise.resolve(undefined),
    plan.stationTasks ? readOne('tasks', () => get(rosterTasksPath(STATION_SEAT)), tasksOf) : Promise.resolve(undefined),
    plan.auditTasks
      ? readOne('tasks', () => (AUDIT_SEAT ? get(rosterTasksPath(AUDIT_SEAT)) : Promise.reject(new Error('the verify preset names no audit seat'))), tasksOf)
      : Promise.resolve(undefined),
    plan.stationAsks ? readOne('asks', () => get(stationAsksPath()), stationAsksOf) : Promise.resolve(undefined),
    plan.allIdle ? readOne('team idle', () => get(ALL_IDLE_PATH), allIdleOf) : Promise.resolve(undefined),
    plan.hints ? readOne('guard hints', () => get(guardHintsPath(spec.days)), guardHintsOf) : Promise.resolve(undefined),
    plan.ciLineage != null ? readOne('lineage', () => get(ciLineagePath(plan.ciLineage as number)), ciLineageOf) : Promise.resolve(undefined),
    plan.ciTargets ? readOne('CI targets', () => get(`/api/v1/agentrt/ledger/lines/${CI_LINE}`), b => ciTargetsOf(ledgerOf(b))) : Promise.resolve(undefined),
  ])
  const session = seats?.ok ? seats.data.find(s => s.seat === spec.line)?.thread : undefined
  const tasks = plan.tasks && session && spec.line
    ? await readOne('tasks', () => readLineTasks(spec.line!, session, async x => tasksOf(await get(tasksPath(x))), workforce?.ok ? async () => workforce.data : async () => aliveMapOf(await get(WORKFORCE_PATH))), b => b as Awaited<ReturnType<typeof readLineTasks>>)
    : undefined
  const ns = health.ok ? health.data : null
  const sources: BriefSources = {
    evaluation,
    ...(two ? { servicesTwoWindows: two } : {}),
    ...(tools ? { mcpTools: tools } : {}),
    ...(actions ? { actions } : {}),
    ...(hooks ? { hooks } : {}),
    ...(overview ? { mcpOverview: overview } : {}),
    ...(series ? { series } : {}),
    ...(mainLists ? { servicesManifest: mainLists } : {}),
    ...(sessionLists ? { sessionManifests: sessionLists } : {}),
    ...(reach ? { reach } : {}),
    ...(seats ? { seats } : {}),
    ...(ledger ? { ledger } : {}),
    ...(tasks ? { tasks } : {}),
    ...(ownerRequests ? { ownerRequests } : {}),
    ...(ownerQuestions ? { ownerQuestions } : {}),
    ...(workforce ? { workforce } : {}),
    ...(lineage ? { lineage } : {}),
    ...(debt ? { debt } : {}),
    ...(cards ? { cards } : {}),
    ...(ledgerLines ? { ledgerLines } : {}),
    ...(releaseWindow ? { releaseWindow } : {}),
    ...(debtAll ? { debtAll } : {}),
    ...(stationTasks ? { stationTasks } : {}),
    ...(auditTasks ? { auditTasks } : {}),
    ...(stationAsks ? { stationAsks } : {}),
    ...(allIdle ? { allIdle } : {}),
    ...(guardHints ? { guardHints } : {}),
    ...(ciLineage ? { ciLineage } : {}),
    ...(ciTargets ? { ciTargets } : {}),
    prodRecords: ns == null ? null : ns === 'bifrost-platform-prod',
  }
  return { sources, ...(evaluation.ok ? { evaluation: evaluation.data } : {}) }
}

/** get_brief's whole answer: the recipe's blocks as the text face, read now from the platform. */
export async function briefTextFromPlatform(spec: BriefSpec, get: PlatformGet, now = Date.now(), getText?: PlatformGetText): Promise<string> {
  const lineNoteFor = spec.blocks.includes('line-plan') ? spec.line : null
  const ciNoteFor = briefPlan(spec).ciNote
  const [{ sources: read, evaluation }, notes, lineNote, ciNote] = await Promise.all([
    readBriefSources(spec, get),
    getText ? readNotes(spec.notes.map(n => n.id), get, getText, now) : Promise.resolve(spec.notes.map(n => ({ id: n.id, missing: 'notes are not read here' }))),
    lineNoteFor && getText ? latestLineNote(lineNoteFor, get, getText, now) : Promise.resolve(lineNoteFor ? { missing: 'notes are not read here' } : undefined),
    ciNoteFor && getText ? latestLineNote(CI_LINE, get, getText, now) : Promise.resolve(ciNoteFor ? { missing: 'notes are not read here' } : undefined),
  ])
  const sources = ciNote ? { ...read, ciNote } : read
  // The address's own note for the plan's line takes the plan's note place, as on the page (slottedNote).
  const slot = slottedNote(spec, notes)
  const placed = slot >= 0 ? notes[slot] : lineNote
  const plan = briefPlan(spec)
  const servesUse = plan.servesNames.length
    ? await readOne('evaluation readings', () => get(`/api/v1/readings/evaluation?${new URLSearchParams({ days: String(spec.days), name: plan.servesNames.join(',') })}`), evaluationOf)
    : undefined
  return briefText(spec, buildBlocks(spec, placed ? { ...sources, lineNote: placed } : sources), headLine(spec, evaluation, now), false, notes.map((n, j) => (j === slot ? null : n)), headServes(spec, sources.guardHints, servesUse))
}

/** A platform GET of a body that is not JSON: its media type and text. */
export type PlatformGetText = (path: string) => Promise<{ media_type: string; text: string }>
