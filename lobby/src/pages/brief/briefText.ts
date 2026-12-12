import { summaryGoal, summaryGoalText } from './summaryGoal'
import { type Book, noted } from './askedBook'
import { readLineTasks, tasksOf } from './handedOut'
import { type EngineRead, addressOf, addressOfRead } from './engineReads'
import { type Block, type BriefSources, type Evaluation, type Read, DIGEST_ROWS, briefDigest, digestRows, rulesText, buildBlocks, knownPipeline, readingNames } from './briefModel'
import { MAP_BLOCKS, offMapRepo } from './mapBlocks'
import { COMPUTE_BLOCKS } from './computeBlocks'
import { type BlockId, type BriefSpec, briefHash, grouped } from './briefSpec'
import type { PlanSectionId } from './planView'
import { blocksBesideCards, briefCards, builtPlan } from './briefCards'
import { type HeadServes, headParts, headServes, servesReadings, servesText } from './headParts'
import { itemsFull, itemsFullText } from './itemsFull'
import { type CardSummary, cardText } from './cards/cardTypes'
import { seriesNames } from './briefViews'
import { UI_PRESETS } from './blockRegistry'
import { CI_LINE } from './ciGlance'
import { ciLineageDays } from './ciRhythm'
import { CI_FLOW_READINGS, isCiPage } from './ciPage'
import { type BriefNote, type ListGet, NOTE_CAVEAT, NOTE_MEDIA, type TextGet, latestLineNote, latestLineNotes, noteByline, noteWindow, readNotes, slottedNote } from './briefNotes'
import { type ReadDef, WORKFORCE_READ, briefReadList, evaluationRead } from './briefReadList'
import { CONCLUSION_FORMAT, conclusionLines } from './conclusionFormat'
import { type BriefJson, briefJson } from './briefJson'
import { CT_DAY, CT_TIME, isObj } from './briefKit'
import { whereText } from './headWhere'
import { OWED_SCANS } from './owedBlocks'
import { GRID, gridPlaces, usesSkills, usesTools } from './sdkGrid'
import { readoutNames } from './sdkBook'
import { SDK_RULE_LIST } from './sdkRulesBlock'

/*
 * What a recipe reads, and the agent's text face, kept free of React and of the Console's fetch helpers so the
 * platform MCP server's get_brief imports this very module (with briefSpec, briefModel, briefCells, servicesBlocks):
 * the page and the tool decide the same reads and draw the same blocks, so both faces carry the same numbers.
 */

const needs = (blocks: readonly BlockId[], ...ids: BlockId[]) => ids.some(id => blocks.includes(id))

/** Which sources a recipe's blocks read. */
export type BriefPlan = {
  names: string[]
  tools: boolean
  actions: boolean
  hooks: boolean
  /** What main declares: each Skill's description and laws cited, the MCP servers (GET /api/v1/governance/instruments). */
  instruments: boolean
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
  /** The letters handed out on the division (map-division). */
  divisionTasks: boolean
  stationAsks: boolean
  /** The compute line's conclusion: the compute readings. */
  compute: boolean
  /** The map's conclusion: bifrost-platform's off-map entries and the classes of things. */
  map: boolean
  /** Any map block: the catalog status (lights, checks, MCP tools and skills by domain, coverage). */
  mapStatus: boolean
  alignment: boolean
  /** The off-map block: the place whose off-map entries it shows. */
  mapOff: string | null
  /** The tasks to the audit seat (audit-desk). */
  auditTasks: boolean
  /** The Owner's issues (law-issues). */
  issues: boolean
  allIdle: boolean
  hints: boolean
  /** The readings a preset's pairing counts its use with (registry serves), read on their own. */
  servesNames: string[]
  /** Every line's debt, counted per domain (the owed page without a line). */
  debtAll: boolean
  /** The places behind the owed page's scan rows (owed-list, unless the page keeps another source). */
  /** The law scans whose places to read (owed-list: its scans; an SDK layer: its checks'), else none. */
  scanPlaces: string[]
  /** The bus's picture of the team at work (mail-*, bus-traffic). */
  busObserve: boolean
  /** Every mailbox's unread letters (mail-backlog, bus-conclusion). */
  mailboxes: boolean
  /** The map's workforce (line-alive; mail-backlog's unread letters; mail-asks's seat names). */
  workforce: boolean
  /** The ledger's all-lines read (lines-plan). */
  lines: boolean
  /** Foundation's lights, walls and coverage (foundation-conclusion, foundation-walls). */
  foundationStatus: boolean
  /** Foundation's newest decoupling acceptance (foundation-conclusion). */
  foundationAcceptance: boolean
  /** What each line opens, by the map (line-capabilities). */
  capabilities: boolean
  /** The map's import graph between domains: line-capabilities by domain. */
  capRefs: boolean
  /** Each domain's size and cohesion: map-division. */
  capShape: boolean
  /** The blocks inside a domain (the payload's applications): map-division. */
  capParts: boolean
  /** Which sessions changed another domain's files: map-division. */
  overlap: boolean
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
  /** The approval readings (approvals-readings). */
  approvals: boolean
}

export function briefPlan(spec: BriefSpec): BriefPlan {
  const b = spec.blocks
  const owed = needs(b, 'owed-conclusion', 'owed-list')
  // The audit page: the acceptance over every line, one line's page for its dates and conclusions, the audit's desk.
  const audit = needs(b, 'audit-conclusion', 'audit-overdue', 'audit-verdicts', 'audit-unasked')
  return {
    // The CI page's Merge flow reads the landing and deploy readings besides the blocks' own (I39).
    names: [...readingNames(b), ...(isCiPage(spec) ? CI_FLOW_READINGS : [])],
    tools: needs(b, 'services', 'services-tools') || GRID.some(l => usesTools(l) && needs(b, l.id)) || needs(b, 'plugin-conclusion'),
    actions: needs(b, 'services', 'services-actions', 'services-can'),
    hooks: needs(b, 'services', 'services-skills', 'services-hooks'),
    instruments: needs(b, 'services-skills', 'services-tools') || GRID.some(l => usesSkills(l) && needs(b, l.id)) || needs(b, 'plugin-conclusion'),
    overview: needs(b, 'services', 'services-current', 'services-reach'),
    sessions: needs(b, 'services', 'services-current', 'services-reach', 'line-plan'),
    reach: needs(b, 'services-reach', 'line-plan', 'ci-stuck', 'ci-flow'),
    releaseWindow: needs(b, 'line-plan'),
    ledger: needs(b, 'line-plan') || ((owed || audit) && spec.line != null) ? spec.line : null,
    tasks: needs(b, 'line-plan') && spec.line != null,
    // A plan page cut to some sections (part=) reads only what those sections draw: the commits feed In progress's
    // activity, Recent, the stages' STG and the rhythm, the map also feeds Handed out's peers and the names Who is idle leads with, the debt register only Debt.
    lineage: needs(b, 'line-plan') && spec.line != null && shows(spec, 'in-progress', 'recent', 'stages', 'rhythm'),
    debt: (needs(b, 'line-plan') && spec.line != null && shows(spec, 'debt')) || (owed && spec.line != null),
    debtAll: owed && spec.line == null,
    scanPlaces: [...new Set([...(needs(b, 'owed-list') && (spec.of == null || spec.of === 'scan') ? OWED_SCANS : []), ...GRID.filter(l => needs(b, l.id)).flatMap(gridPlaces),
      // The SDK card breaks its count down by whose each place is: every scanned rule's places and every check's.
      ...(needs(b, 'plugin-conclusion') ? [...SDK_RULE_LIST.flatMap(r => (r.held === 'scan' && r.reading ? readoutNames([r.reading]) : [])), ...GRID.flatMap(gridPlaces)] : [])])],
    owner: needs(b, 'needs-owner', 'line-plan', 'lines-plan', 'ci-needs-owner'),
    busObserve: needs(b, 'bus-conclusion', 'mail-asks', 'bus-traffic'),
    mailboxes: needs(b, 'bus-conclusion', 'mail-backlog'),
    workforce: needs(b, 'line-alive', 'bus-conclusion', 'mail-backlog', 'mail-asks', 'station-conclusion', 'station-desk', 'station-doorbell') || (needs(b, 'line-plan') && shows(spec, 'in-progress', 'recent', 'handed-out', 'idle')),
    foundationStatus: needs(b, 'foundation-conclusion', 'foundation-walls'),
    foundationAcceptance: needs(b, 'foundation-conclusion'),
    // A line's plan reads the all-lines ledger for its wait graph (Push today's cycles and unowned waits, Depends on's pairs).
    // needs-owner reads it for the items that say they wait on the Owner with no card (owner_waits).
    // The whole (map-whole) reads each line's goal and scorecard from it too.
    lines: needs(b, 'lines-plan', 'needs-owner', 'map-whole', 'map-conclusion') || audit || (needs(b, 'line-plan') && spec.line != null && shows(spec, 'push', 'depends', 'needs-you', 'in-progress')),
    // Every line's conclusion carries the Interface line (interfaceLine), read from the same map answer.
    // A conclusion asked as a card (preset=plan puts plan-conclusion in cards, not blocks) or a full form reads it too.
    // The SDK's route probes are shown right against the map: routes in the code with no contract (sdkProbes.ts).
    capabilities: needs(b, 'line-capabilities', 'map-whole', 'map-division', 'map-unclaimed', 'map-fixes', 'plugin-conclusion', 'plugin-layer-sources', 'plugin-layer-reads', 'plugin-layer-assembly', 'plugin-layer-code', 'plugin-rules') || [...b, ...(spec.cards ?? []), ...(spec.full ?? [])].some(id => CONCLUSION_FORMAT.includes(id)),
    capRefs: needs(b, 'line-capabilities') && (spec.scope ?? spec.line) === 'domains',
    capParts: needs(b, 'map-division'),
    overlap: needs(b, 'map-division'),
    capShape: needs(b, 'map-division', 'map-fixes', 'map-conclusion'),
    seats: needs(b, 'services', 'services-current', 'services-reach', 'needs-owner', 'line-plan', 'lines-plan', 'station-conclusion', 'station-desk', 'station-doorbell', 'ci-needs-owner'),
    divisionTasks: needs(b, 'map-division', 'map-fixes'),
    stationTasks: needs(b, 'station-conclusion', 'station-desk'),
    stationAsks: needs(b, 'station-conclusion', 'station-desk', 'station-lines'),
    compute: needs(b, ...COMPUTE_BLOCKS),
    map: needs(b, 'map-conclusion'),
    // The whole reads how much there is of each kind of thing from it.
    mapStatus: needs(b, ...MAP_BLOCKS),
    alignment: needs(b, 'plugin-alignment', 'plugin-conclusion', 'plugin-orders'),
    mapOff: needs(b, 'map-off-map') ? offMapRepo(spec) : null,
    auditTasks: needs(b, 'audit-desk'),
    issues: needs(b, 'law-conclusion', 'law-issues'),
    allIdle: needs(b, 'station-conclusion', 'station-desk', 'station-doorbell'),
    ciLineage: ciLineageDays(spec),
    // A preset whose pairing names hint kinds reads the hints for its Served-by row (registry serves).
    hints: needs(b, 'station-hints') || Boolean(spec.preset && UI_PRESETS.find(p => p.id === spec.preset)?.serves?.hooks.length),
    servesNames: servesReadings(spec),
    series: spec.view === 'trend' ? seriesNames(b) : [],
    ciTargets: needs(b, 'ci-highlights', 'ci-conclusion', 'ci-issues', 'ci-runs', 'ci-duration', 'ci-queue', 'ci-failures', 'ci-glance', 'ci-trend'),
    ciNote: needs(b, 'ci-issues'),
    approvals: needs(b, 'approvals-readings'),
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

/** The window as the head says it, short (Owner 12-08: the whole sentence crowded the head): "7d · Dec 1–7 vs before";
 *  the whole sentence (windowLine) is its hover and the text version's. */
export function windowShort(spec: BriefSpec, from?: string, to?: string): string {
  const last = to ? CT_DAY.format(new Date(new Date(to).getTime() - 1)) : null
  const first = from ? CT_DAY.format(new Date(from)) : null
  let dates = ''
  if (first && last) {
    const [fm, fd] = first.split(' '), [lm, ld] = last.split(' ')
    dates = first === last ? ` · ${last}` : fm === lm ? ` · ${fm} ${fd}–${ld}` : ` · ${first} – ${last}`
  }
  return `${spec.days}d${dates} vs before`
}

/** The line under the title: when it was read, the window, and the pipeline as the readings name it (an address
 *  naming none the readings know shows no text of its own). */
export function headLine(spec: BriefSpec, ev: Evaluation | undefined, readAt: number | undefined): string {
  const pipeline = spec.pipeline ? (knownPipeline(ev, spec.pipeline) ? ` · pipeline ${knownPipeline(ev, spec.pipeline)}` : ' · unknown pipeline') : ''
  return (readAt ? `Read ${CT_TIME.format(new Date(readAt))} CT · ` : '') + windowLine(spec, ev?.window?.from, ev?.window?.to) + pipeline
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

/** How much of a summary's widgets an agent reads in one go, in characters (about 12,000 tokens, what a file or one
 *  raw read of the map costs). Every summary of 12-09 fits; one that grows past it keeps its problems whole. */
export const AGENT_BUDGET = 40_000

/** The cards' blocks whole for an agent, the ones with something wrong first. Past the budget the rest stay as their
 *  one line above, each named here with its address and its size: what was not written is always said. */
export function wholePart(blocks: Block[], spec: Pick<BriefSpec, 'line'>, budget = AGENT_BUDGET): string {
  const sorted = [...blocks].sort((x, y) => Number(x.card?.state === 'clear') - Number(y.card?.state === 'clear'))
  const left: string[] = []
  const texts: string[] = []
  let used = 0
  for (const b of sorted) {
    const text = briefDigest('', [b], Infinity, true, true).replace(/^\n+/, '')
    // The first is written whatever its size: a page that answers nothing helps nobody.
    if (texts.length && used + text.length > budget) { left.push(`${b.title} (${Math.ceil(text.length / 1000)}k characters): #brief?b=${b.id}${spec.line ? `&line=${spec.line}` : ''}`); continue }
    texts.push(text)
    used += text.length
  }
  return [`## Every widget whole (${texts.length}${left.length ? ` of ${blocks.length}` : ''}), the ones to watch first`, texts.join('\n\n'), ...(left.length ? [`\nnot written here, past ${budget / 1000}k characters: ${left.join('; ')}`] : [])].join('\n')
}

/** The text face's first line, then the blocks. */
export function briefText(spec: BriefSpec, all: Block[], head: string, denied = false, notes: readonly (BriefNote | null)[] = [], serves: HeadServes | null = null): string {
  const extra = (spec.ignored > 0 ? ` · ${spec.ignored} part(s) of the address left out` : '') + (denied ? ' · some reads refused: nobody is signed in' : '')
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
  const goal = cards ? summaryGoal(spec.preset, cards.cards) : null
  const goalPart = goal ? `\n\n${summaryGoalText(goal)}` : ''
  const cardPart = cards ? `\n\n## ${[cards.view?.line ?? spec.line, cards.view ? cards.view.scope?.where ?? 'Whole line' : `${spec.days} d`, `${spec.preset ? `preset ${spec.preset}, ` : ''}summary form`].filter(Boolean).join(' · ')}\n${withGroups(cards.cards, spec).join('\n')}` : ''
  // The cards open in place (open=), each its block's table, in the order opened: what the page draws under their rows.
  // Whole: an opened table is the one asked for, not cut at the digest's rows (map line 12-07: domain lights lost 2).
  const opened = (spec.open ?? []).flatMap(id => all.filter(b => b.id === id))
  // whole=1: every card's block, not only the ones an address opened (the Owner, 12-09: an agent has no screen to fit,
  // so one read holds what a person drills down to). Without it the cards end with how many rows
  // each one leaves out and the address that reads them: an agent chooses well once it can see what it does not see
  // (sdk-widget-shell's test, m_01M9E3WD).
  const drills = cards ? cards.cards.flatMap(c => all.filter(b => b.id === c.id && !b.sections)) : []
  const whole = spec.whole ? drills : []
  const left = drills.map(b => ({ title: b.title, n: b.rows.filter(r => !r[0]?.head).length })).filter(x => x.n)
  const wholeLine = left.length && !spec.whole ? `\nnot shown above: ${left.map(x => `${x.title} ${x.n} row${x.n === 1 ? '' : 's'}`).join(' · ')}\nwhole: all of them in one read: ${briefHash({ ...spec, as: 'text', whole: true })}` : ''
  const openPart = whole.length ? `\n\n${wholePart(whole, spec)}` : opened.length ? `\n\n## Opened under the cards\n${briefDigest('', opened, Infinity, spec.rules).replace(/^\n+/, '')}` : ''
  const fullPart = view && spec.full.includes('plan-items') ? `\n\n${itemsFullText(itemsFull(view, spec.group, spec.order), view.scope?.where ?? 'Whole line')}` : ''
  // The head's Ask row (10-cockpit/I39): each block and how to ask for it, from the block registry.
  const askLine = h.asks.length ? `\nask: ${h.asks.map(a => `${a.name} — ${a.ask.join(' · ')}`).join('; ')}` : ''
  const servesLine = serves ? `\nserved by: ${servesText(serves)}` : ''
  // Where the answer sits and the addresses up, down and across (whereText), the page head's levels in words.
  const where = whereText(spec, cards?.cards.map(c => c.id) ?? [])
  const whereLine = where ? `\n${where}` : ''
  const top = `${line1}${extra}${whereLine}${askLine}${servesLine}${items.length > 1 ? `\n${contentsLine(items)}` : ''}${goalPart}${cardPart}${wholeLine}${openPart}${fullPart}`
  if (!notes.some(n => n) && !blocks.some(b => b.sections)) return blocks.length ? briefDigest(top, blocks, DIGEST_ROWS, spec.rules) : top
  // Each run of blocks as the digest draws it, a note between runs as its own section.
  const out = [top]
  let run: Block[] = []
  const flush = () => { if (run.length) out.push(briefDigest('', run, DIGEST_ROWS, spec.rules).replace(/^\n/, '')); run = [] }
  for (const i of items) {
    if ('note' in i) { flush(); out.push('', noteSection(i.note, spec.days)) } else if (i.sections) {
      flush()
      out.push('', `## ${i.title}`)
      if (i.noView && i.notes?.[0]) out.push(`note: ${i.notes[0]}`)
      for (const s of i.sections) {
        if (s.lead) out.push(s.lead)
        if (s.rows.length) out.push(i.columns.join(' | '), ...digestRows({ ...i, rows: s.rows }))
        for (const n of s.notes) out.push(`note: ${n}`)
        for (const n of s.agentNotes ?? []) out.push('', noteSection(n, spec.days))
      }
      out.push(...rulesText(i, spec.rules))
      out.push(`source: ${i.source}`)
    } else run.push(i)
  }
  flush()
  return out.join('\n')
}

/** One read of the platform by its address: the answer's body, or a throw. read: the engine's read of it, which is asked
 *  in its place by whoever can reach the engine (get_brief does: one door with the page's). */
export type PlatformGet = (path: string, read?: EngineRead) => Promise<unknown>
const ofEngine = (get: PlatformGet, e: EngineRead) => get(addressOf(e), e)

async function readOne<T>(what: string, run: () => Promise<unknown>, check: (body: unknown) => T): Promise<Read<T>> {
  try {
    return { ok: true, data: check(await run()) }
  } catch (e) {
    return { ok: false, reason: `${what}: ${e instanceof Error ? e.message : String(e)}` }
  }
}

/** Told what each read answered, by the read's address: of one that is several requests, what they came to. */
export type Came = (address: string, body: unknown) => void

/** One read of the list from the platform directly: its path, or its requests' paths (reach). */
export function readFromPlatform<C, D>(r: ReadDef<C, D>, get: PlatformGet, came?: Came, book?: Book): Promise<Read<D>> {
  const ask: PlatformGet = (path, read) => noted(book, addressOfRead(r), path, () => get(path, read))
  const run = async () => { const body = await (r.unavailable ? Promise.reject(new Error(r.unavailable)) : r.run ? r.run(e => (typeof e === 'string' ? ask(e) : ofEngine(ask, e))) : ask(addressOfRead(r), r.engine)); came?.(addressOfRead(r), body); return body }
  return readOne(r.label, run, b => (r.derive ? r.derive(r.parse(b)) : (r.parse(b) as unknown as D)))
}

/**
 * The recipe's sources from the platform API directly (the routes the engine reads stand in front of for the page):
 * every read of briefReadList the plan marks, then /health, then the line's task letters once the roster names its
 * session (the test briefSourcesPlan holds each mark to its field). A read that fails is that source's reason, never a 0.
 */
export async function readBriefSources(spec: BriefSpec, get: PlatformGet, came?: Came, book?: Book): Promise<{ sources: BriefSources; evaluation?: Evaluation }> {
  const plan = briefPlan(spec)
  const list = briefReadList(spec, plan)
  const [reads, health] = await Promise.all([
    Promise.all(list.map(r => (r.on ? readFromPlatform(r, get, came, book) : Promise.resolve(r.off)))),
    readOne('health', () => get('/health'), b => (isObj(b) && typeof b.namespace === 'string' ? b.namespace : null)),
  ])
  const read: Partial<Record<string, Read<unknown>>> = {}
  list.forEach((r, i) => { if (reads[i]) read[r.key] = reads[i] })
  const seats = read.seats as BriefSources['seats']
  const workforce = read.workforce as BriefSources['workforce']
  const session = seats?.ok ? seats.data.find(s => s.seat === spec.line)?.thread : undefined
  const tasks = plan.tasks && session && spec.line
    ? await readOne('tasks', () => readLineTasks(spec.line!, session, async x => tasksOf(await ofEngine(get, { group: 'agents', name: 'tasks', params: { for: `thread:${x.replace(/^thread:/, '')}`, state: 'all' } })), workforce?.ok ? async () => workforce.data : async () => WORKFORCE_READ.parse(await ofEngine(get, WORKFORCE_READ.engine!))), b => b as Awaited<ReturnType<typeof readLineTasks>>)
    : undefined
  const ns = health.ok ? health.data : null
  const sources = {
    ...read,
    ...(tasks ? { tasks } : {}),
    prodRecords: ns == null ? null : ns === 'bifrost-platform-prod',
  } as BriefSources
  return { sources, ...(sources.evaluation.ok ? { evaluation: sources.evaluation.data } : {}) }
}

/** get_brief's whole answer: the recipe's blocks as the text face, read now from the platform. */
export async function briefTextFromPlatform(spec: BriefSpec, get: PlatformGet, now = Date.now()): Promise<string> {
  // A name that does not exist is said, with the names there are. It was the default blocks whole, a screen of numbers
  // nobody asked for (2026-12-09: four sessions out of four paid for it, asking for preset=audit).
  if (spec.noSuch) return `No summary or block of that name. Summaries (preset=): ${UI_PRESETS.map(p => p.id).join(', ')}. Blocks (b=): find one with find_capability, or read the registry at get_ui_blocks.`
  const drawn = grouped(spec)
  const r = await briefFromPlatform(drawn, get, now)
  return briefText(drawn, r.blocks, r.head, false, r.notes, r.serves)
}

/** The cards' text in their order, each group (BRIEF-SPEC 5k) under its name: a line "Group: <name>
 *  (L, n widgets)" before its first card, its cards indented one step so a reader sees where the group ends. */
export function withGroups(cards: readonly CardSummary[], spec: Pick<BriefSpec, 'arrangement'>): string[] {
  const groups = spec.arrangement?.groups ?? {}
  const of = new Map(Object.entries(groups).flatMap(([g, d]) => d.blocks.map(b => [b, g] as const)))
  const started = new Set<string>()
  return cards.flatMap(c => {
    const g = of.get(c.id)
    if (!g) return [cardText(c)]
    const head = started.has(g) ? [] : [`Group: ${groups[g]!.title || 'Group'} (${groups[g]!.size}, ${groups[g]!.blocks.length} widget${groups[g]!.blocks.length === 1 ? '' : 's'})`]
    started.add(g)
    return [...head, cardText(c).split('\n').map(l => `  ${l}`).join('\n')]
  })
}

/** get_brief format=json: the same blocks and cards as data (briefJson.ts). */
export async function briefJsonFromPlatform(spec: BriefSpec, get: PlatformGet, now = Date.now()): Promise<BriefJson> {
  const r = await briefFromPlatform(spec, get, now)
  return briefJson(spec, r.blocks, r.head)
}

/** The recipe's blocks read now from the platform, with the head, the notes and what serves the page: both faces' input. */
async function briefFromPlatform(spec: BriefSpec, get: PlatformGet, now: number): Promise<{ blocks: Block[]; head: string; notes: (BriefNote | null)[]; serves: HeadServes | null }> {
  const lineNoteFor = spec.blocks.includes('line-plan') ? spec.line : null
  const ciNoteFor = briefPlan(spec).ciNote
  const noteLines = conclusionLines([...spec.blocks, ...(spec.cards ?? [])])
  const list: ListGet = params => ofEngine(get, { group: 'agents', name: 'artifacts', params })
  const text: TextGet = async artifact => ({ media_type: NOTE_MEDIA, text: JSON.stringify(await ofEngine(get, { group: 'agents', name: 'artifact', params: { artifact } })) })
  const [{ sources: read, evaluation }, notes, lineNote, ciNote, conclusionNotes] = await Promise.all([
    readBriefSources(spec, get),
    readNotes(spec.notes.map(n => n.id), list, text, now),
    lineNoteFor ? latestLineNote(lineNoteFor, list, text, now) : undefined,
    ciNoteFor ? latestLineNote(CI_LINE, list, text, now) : undefined,
    noteLines.length ? latestLineNotes(noteLines, list, text, now) : undefined,
  ])
  const sources = { ...read, ...(ciNote ? { ciNote } : {}), ...(conclusionNotes ? { conclusionNotes } : {}) }
  // The address's own note for the plan's line takes the plan's note place, as on the page (slottedNote).
  const slot = slottedNote(spec, notes)
  const placed = slot >= 0 ? notes[slot] : lineNote
  const plan = briefPlan(spec)
  const servesUse = plan.servesNames.length
    ? await readFromPlatform(evaluationRead(spec.days, plan.servesNames, false), get)
    : undefined
  return {
    blocks: buildBlocks(spec, placed ? { ...sources, lineNote: placed } : sources),
    head: headLine(spec, evaluation, now),
    notes: notes.map((n, j) => (j === slot ? null : n)),
    serves: headServes(spec, sources.guardHints, servesUse),
  }
}
