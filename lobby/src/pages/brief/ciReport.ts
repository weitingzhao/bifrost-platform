import { FULL_CI_DAILY } from './fullCiDailyBlock'
import { RELEASE_HISTORY } from './releaseHistoryBlock'
import { STG_SMOKE } from './stgSmokeBlock'
import { defineBlocks, BLOCK_NAME } from './blockRegistry'
import { type Block, type BriefSources, type Evaluation, type Read, NOT_MEASURED, pct, plainReason, rowsOf, secondsText } from './briefCells'
import type { BriefNote } from './briefNotes'
import type { BriefSpec } from './briefSpec'
import { CARD_STATES, type CardChart, type CardException, type CardGauge, type CardState, type CardSummary, gaugeMain, type KindFace } from './cards/cardTypes'
import { CI_STATIONS } from './ciNowBlock'
import { CI_SERIES_SOURCE } from './ciSections'
import { CI_LINE, type CiGlance, type FixedStep, type WorseStep, before, ciGlance, fixedSteps, shortPipeline, span } from './ciGlance'
import { BY_DAY_OF, CI_RELEASES_SOURCE, CI_REPORT_BLOCKS, CI_REPORT_READINGS, type CiReportBlockId, type ReleaseReads, ciMergesModel, ciReportBlock, ciRhythmModel, ctDayStart, spanText } from './ciRhythm'
import type { LineageResponse } from '@/api/lineage'
import { needsOwnerBlock } from './ownerBlocks'
import { behindAt, waitText } from './reachBlock'
import { type BoardGroup, boardChart, boardRows } from './planCards'
import { interfaceLine } from './capabilityBlocks'
import { blockModule } from './blockModule'
import { CT_DAY as DAY, clip } from './briefKit'

/** Board rules 2 and 5 (planCards BOARD_RULES): groups ordered worst state first, and the big number in the colour of
 *  the worst group that has rows, done when none has. */
const byState = (gs: BoardGroup[]) => [...gs].sort((a, b) => CARD_STATES.indexOf(a.mark) - CARD_STATES.indexOf(b.mark))
const worstOf = (gs: BoardGroup[]): CardState => byState(gs).find(g => g.rows.length)?.mark ?? 'done'

/*
 * The CI line's report (preset=ci; task m_01M979QGHS, its new shape from the CI line m_01M97D3T4H after the Owner asked
 * CI "how are you" on 12-06): one card a question, as the plan page's cards are, top to bottom
 *   ci-conclusion   how many changes went main → PROD in the window and how long main → PROD took, against the window
 *                   before; a missed target (the CI line's standards) is the card's exception
 *   ci-rhythm       STG and PROD releases each day, a day with no PROD release marked (ciRhythm.ts builds the block
 *                   from the release readings and the lineage graph; this is its card, which carries no second main → PROD time)
 *   ci-issues       the steps whose failed runs rose most, each with the CI line's brief note on it, or that it has none
 *   ci-stuck        places behind main that are stuck (Trade PROD waits for its next release and is not stuck)
 *   ci-needs-owner  what the CI line waits on the Owner for
 *   ci-merges       commits merged to main in the last 24 hours, the oldest open branch the exception (ciRhythm.ts)
 * The page and get_brief as=text draw these same cards (cardText), so both say the same numbers.
 */

export const CI_CARD_BLOCKS = defineBlocks('ci-conclusion', 'ci-issues', 'ci-stuck', 'ci-needs-owner')
export type CiCardBlockId = (typeof CI_CARD_BLOCKS)[number]

const GLANCE = ['ci_success_ratio', 'ci_run_p50_seconds', 'main_to_prod_p50_seconds', 'ci_queue_p50_seconds', 'ci_failures']
export const CI_CARD_READINGS: Record<CiCardBlockId, string[]> = { 'ci-conclusion': GLANCE, 'ci-issues': GLANCE, 'ci-stuck': [], 'ci-needs-owner': [] }

/** The CI page's address, one section of it alone: where a card's › goes. */
export const CI_PAGE = '#brief?b=ci-highlights,ci-runs,ci-duration,ci-queue,ci-failures&as=page'
/** The conclusion format v1 (ADDING-A-BLOCK.md): at most three exceptions on the card. */
const MAX_EXCEPTIONS = 3
const count = (n: number) => Math.round(n).toLocaleString('en-US')
const page = (part: string) => `${CI_PAGE}&part=${part}`

function card(id: CiCardBlockId | CiReportBlockId, spec: BriefSpec, now: number, rest: Partial<CardSummary> & Pick<CardSummary, 'main' | 'say' | 'state' | 'href'>): CardSummary {
  return {
    id, name: BLOCK_NAME.get(id) ?? id, scope: `CI · ${spec.days === 1 ? '1 day' : `${spec.days} days`}`, at: new Date(now).toISOString(), every: 'on open',
    exceptions: [], chart: null, source: 'system', size: 'm', fit: true, ...rest,
  }
}

function blockOf(id: CiCardBlockId, c: CardSummary, source: string, rows: Block['rows'] = []): Block {
  return { id, title: c.name, columns: ['What', 'Now'], rows, source, card: c }
}

export function ciCardBlock(id: CiCardBlockId, spec: BriefSpec, src: BriefSources, now = Date.now()): Block {
  const ev = src.evaluation.ok ? src.evaluation.data : null
  const evWhy = src.evaluation.ok ? null : plainReason(src.evaluation.reason).text
  const glance = ev ? ciGlance(ev, spec, src.ciTargets) : null
  // CI_LINE, not the registry's line (8-5-ci-brief): that seat draws the CI blocks and opens no routes of its own
  // (an empty slice on the map, 12-08), so its line would read 0.
  if (id === 'ci-conclusion') return conclusion(spec, glance, ev, evWhy, now, interfaceLine(src.capabilities, CI_LINE))
  if (id === 'ci-issues') return issues(spec, glance, evWhy, src.ciNote, now, ev ? fixedSteps(ev, spec) : null, ev ? passing(ev) : null, ev ? vitals(ev, CI_SERIES_SOURCE.of(src)) : undefined)
  if (id === 'ci-stuck') return stuck(spec, src, now)
  return needsOwner(spec, src, now)
}

/** ci-issues' goal: each CI pipeline a standard sets a target on meets it (the reading says met). Not measured now is
 *  not at it; one with no target is drawn and not judged. Null: none has a target. */
function passing(ev: Evaluation): { gauge: CardGauge; under: { name: string; text: string; target: string }[] } | null {
  const all = rowsOf(ev, 'ci_success_ratio').filter(r => r.labels?.pipeline && r.labels.pipeline !== 'all' && r.target != null)
    .map(r => ({ r, met: r.met === true }))
  if (!all.length) return null
  return {
    gauge: { good: all.filter(x => x.met).length, of: all.length, what: 'CI pipelines with a target meet it', was: null },
    under: all.filter(x => !x.met).map(({ r }) => ({ name: shortPipeline(r.labels!.pipeline), text: r.value == null ? 'too few runs' : pct(r.value), target: `target ${pct(r.target!)}` })),
  }
}

/** Each CI pipeline's success by day against the standard's target; one with none has no range. The ones out of it
 *  first. */
function vitals(ev: Evaluation, series: Read<Evaluation> | undefined): KindFace {
  const read = (series?.ok ? rowsOf(series.data, 'ci_success_ratio') : []).filter(x => x.window?.from)
  // One axis for all: every day the read serves, a pipeline with no row that day a gap.
  const axis = [...new Set(read.map(x => x.window!.from))].sort((a, b) => Date.parse(a) - Date.parse(b))
  const out = rowsOf(ev, 'ci_success_ratio').filter(r => r.labels?.pipeline && r.labels.pipeline !== 'all').map(r => {
    const limit = r.target ?? null
    const own = new Map(read.filter(x => x.labels?.pipeline === r.labels!.pipeline).map(x => [x.window!.from, x.value ?? null]))
    const points = axis.map(d => { const v = own.get(d) ?? null; return { label: DAY.format(new Date(d)), value: v, text: v == null ? 'too few runs' : pct(v) } })
    return { id: r.labels!.pipeline, name: shortPipeline(r.labels!.pipeline), normal: limit == null ? null : `${pct(limit)}+`, limit, side: 'above' as const, points, value: r.value == null ? NOT_MEASURED : pct(r.value), out: limit != null && (r.value == null || r.value < limit) }
  })
  return { kind: 'vitals', rows: out.sort((a, b) => Number(b.out) - Number(a.out)) }
}

/** How many changes reached PROD and how fast; a target missed is the exception. */
function conclusion(spec: BriefSpec, g: CiGlance | null, ev: Evaluation | null, why: string | null, now: number, iface: ReturnType<typeof interfaceLine>): Block {
  const src = 'evaluation readings (main_to_prod_p50_seconds and the CI readings), each against the window before; targets: the CI line\'s standards'
  if (!g || !ev) {
    const c = card('ci-conclusion', spec, now, { main: { value: NOT_MEASURED, unit: '' }, say: `readings not read: ${why ?? 'no answer'}`, state: 'unmeasured', side: [iface], href: page('glance') })
    return blockOf('ci-conclusion', c, src)
  }
  const prod = g.measures.find(m => m.key === 'prod')!
  const commits = prod.samples
  const missed = g.measures.filter(m => m.target?.missed)
  const exceptions: CardException[] = missed.slice(0, MAX_EXCEPTIONS).map(m => ({
    key: 'todo', text: `${m.label} ${m.text}`, aside: `target ${m.target!.text}${m.change && m.change.text !== 'same' ? ` · ${m.change.text}` : ''}`, href: page('glance'),
  }))
  // The report's one main → PROD time sits beside the number (CI line m_01M97E4F, 12-06 23:02 CT: the card lacked it and
  // its last line was cut by the card's edge).
  // The conclusion format v1's Interface line comes first, the same words on every line's conclusion (capabilityBlocks).
  const side = [iface, ...(prod.text == null ? [`main → PROD: ${prod.why ?? NOT_MEASURED}`] : [
    `median ${prod.text} main → PROD`,
    ...(prod.target ? [`target ${prod.target.text}${prod.target.missed ? ', missed' : ''}`] : []),
    ...(prod.change ? [prod.change.text === 'same' ? `same as ${before(spec.days)}` : `${prod.change.text} against ${before(spec.days)}`] : []),
  ])]
  const c = card('ci-conclusion', spec, now, {
    main: commits == null ? { value: NOT_MEASURED, unit: '' } : { value: count(commits), unit: 'changes main → PROD', aside: span(spec.days), tone: missed.length ? 'doing' : 'done' },
    say: missed.length ? `${missed.length} target${missed.length === 1 ? '' : 's'} missed` : g.measures.some(m => m.target) ? 'every target met' : (g.targetsWhy ?? 'no target set'),
    // A number and a few lines: a medium card half the row wide, so issues or stuck takes the other half and 1280's
    // first screen shows all three numbers (CI line m_01M98NAWJX: as a hero it took the row and used its left half).
    side, state: missed.length ? 'watch' : prod.text == null ? 'unmeasured' : 'clear', exceptions, href: page('glance'), size: 'm', wide: true,
  })
  return blockOf('ci-conclusion', c, src, g.measures.map(m => [{ text: m.label }, { text: m.text ?? NOT_MEASURED }]))
}

/** The card of ciRhythm.ts's blocks, from the same lineage read: ci-rhythm says releases by day (no main → PROD time:
 *  the conclusion has the report's one), ci-merges the merges of the last 24 hours and the oldest open branch. */
export { ctDayStart } from './ciRhythm'

/** The releases to PROD of the window and whose they are, by the reading's own count per repository. */
function releasesSay(n: number, days: number, releases: ReleaseReads | undefined): string {
  const by = Object.entries(releases?.window?.ok ? rowsOf(releases.window.data, 'prod_deploys')[0]?.labels ?? {} : {}).map(([repo, k]) => ({ repo, k: Number(k) })).filter(x => x.k > 0).sort((a, b) => b.k - a.k)
  const named = by.map(x => ({ ...x, repo: x.repo.replace(/^bifrost-/, '') })), one = named.length === 1 && named[0]!.k === n ? `${named[0]!.repo} ` : ''
  return `${count(n)} ${one}release${n === 1 ? '' : 's'} to PROD in ${days === 1 ? '1 day' : `${days} days`}${one || !named.length ? '' : ` (${named.map(x => `${x.repo} ${count(x.k)}`).join(', ')})`}`
}

/** windowTo: the end of the page's window (the evaluation's), so the rhythm counts the same whole days the head names
 *  (CI line m_01M97EN5: the head said Nov 29 – Dec 5, the bars ran to Dec 6). */
export function lineageCard(id: CiReportBlockId, b: Block, spec: BriefSpec, read: Read<LineageResponse> | undefined, now: number, windowTo?: string, releases?: ReleaseReads): CardSummary {
  if (!read || !read.ok) {
    return card(id, spec, now, { main: { value: NOT_MEASURED, unit: '' }, say: b.empty ?? 'lineage not read', state: 'unmeasured', href: `#brief?b=${id}` })
  }
  if (id === 'ci-rhythm') {
    const end = windowTo && Number.isFinite(Date.parse(windowTo)) ? Date.parse(windowTo) : ctDayStart(Date.parse(read.data.generated_at) || now)
    const m = ciRhythmModel({ ...read.data, generated_at: new Date(end).toISOString() }, spec.days, now, releases)
    const gaps = m.byDay.filter(d => d.prod === 0)
    // The goal: each day, the main → PROD reading meets its standard's target; a day not measured is not at it.
    const judged = m.days === BY_DAY_OF ? m.toProdByDay.find(x => x?.target != null) : undefined
    const limit = judged?.target
    const slow = judged ? m.byDay.flatMap((d, i) => { const x = m.toProdByDay[i]; return x?.met === false && x.value != null ? [{ d, v: x.value }] : [] }) : []
    const gauge: CardGauge | null = limit != null ? { good: m.toProdByDay.filter(x => x?.met === true).length, of: m.byDay.length, what: `days with the main → PROD median within ${secondsText(limit)}`, was: null } : null
    // A label a bar: the day of the month; the month once, on the bar where it changes, else on the first (eight
    // "Nov 29" labels ran together at 390 px; "Nov 30" beside "Dec 1" still did, CI line m_01M97R10NJ).
    const month = (i: number) => m.byDay[i].label.split(' ')[0]
    const turn = m.byDay.findIndex((_, i) => i > 0 && month(i) !== month(i - 1))
    const short = (d: { label: string }, i: number) => (i === (turn > 0 ? turn : 0) ? d.label : d.label.split(' ')[1] ?? d.label)
    const chart = (env: 'stg' | 'prod'): CardChart => ({ kind: 'days', parts: m.byDay.flatMap((d, i) => { const n = d[env]; return n == null ? [] : [{ label: short(d, i), value: n, title: `${d.label}: ${n} ${env.toUpperCase()} release${n === 1 ? '' : 's'}` }] }) })
    const before = m.total.before
    const num = (n: number | null) => (n == null ? NOT_MEASURED : count(n))
    const whole = releases?.window?.ok ? rowsOf(releases.window.data, 'main_to_prod_p50_seconds')[0] : undefined
    return card(id, spec, now, {
      ...(limit == null ? {} : { face: { kind: 'vitals' as const, rows: [{ id: 'main-to-prod', name: 'main → PROD', normal: `under ${secondsText(limit)}`, limit, side: 'under' as const, points: m.byDay.map((d, i) => { const v = m.toProdByDay[i]?.value ?? null; return { label: d.label, value: v, ...(v == null ? {} : { text: secondsText(v) }) } }), value: whole?.value == null ? NOT_MEASURED : secondsText(whole.value), out: whole?.met !== true }] } }),
      ...(gauge ? { main: gaugeMain(gauge), gauge } : { main: { value: num(m.total.now.prod), unit: 'PROD releases', aside: `${num(m.total.now.stg)} STG` } }),
      // One sentence: against the window before; the days with none are the exceptions (CI line m_01M97E4F point 3).
      say: `${gauge ? `${m.total.now.prod == null ? 'The releases to PROD were not read' : releasesSay(m.total.now.prod, m.days, releases)}; STG ${num(m.total.now.stg)}; ` : ''}${before && before.prod != null && before.stg != null ? `the window before: PROD ${count(before.prod)}, STG ${count(before.stg)}` : 'the window before: not measured'}`,
      state: m.total.now.prod == null ? 'unmeasured' : gaps.length || slow.length ? 'watch' : 'clear', chart: m.days === BY_DAY_OF ? chart('prod') : null, ...(m.days === BY_DAY_OF ? { chartName: `PROD · ${num(m.total.now.prod)} releases` } : {}), ...(m.days === BY_DAY_OF ? { second: { name: 'STG', aside: `${num(m.total.now.stg)} releases`, chart: chart('stg'), legend: [] } } : {}),
      exceptions: [
        ...slow.map(({ d, v }) => ({ key: 'idle' as const, text: `${d.label}: ${secondsText(v)} main → PROD`, aside: `target ${secondsText(limit!)}`, href: '#brief?b=ci-rhythm' })),
        ...gaps.slice(-3).reverse().map(d => ({ key: 'idle' as const, text: `${d.label}: no PROD release`, aside: `STG ${d.stg ?? '–'}`, href: '#brief?b=ci-rhythm' })),
      ].slice(0, MAX_EXCEPTIONS),
      href: '#brief?b=ci-rhythm',
    })
  }
  const m = ciMergesModel(read.data, now)
  const graph = mergeGraph(m)
  // The goal counts every repository the lineage reads: one with no branch commit older than the limit is at it.
  const old = m.rows.filter(r => r.oldestOpenAt && m.to - Date.parse(r.oldestOpenAt) > OLD_BRANCH_MS).sort((a, b) => Date.parse(a.oldestOpenAt!) - Date.parse(b.oldestOpenAt!))
  const of = (read.data.graph ?? []).length
  const gauge: CardGauge | null = of ? { good: of - old.length, of, what: `repositories have no branch open over ${OLD_BRANCH_DAYS} days`, was: null } : null
  if (id === 'ci-merges') return card(id, spec, now, {
    main: { value: count(m.total.merged), unit: m.total.merged === 1 ? 'commit merged to main' : 'commits merged to main', aside: 'last 24 h' },
    say: `${count(m.total.open)} commits on open branches, not merged`,
    state: 'clear', scope: 'CI · 24 h',
    href: '#work?tab=lineage', ...(graph ? { chart: graph } : {}), ...(m.total.merged === 0 ? { zero: true } : {}),
  })
  return card(id, spec, now, {
    ...(gauge ? { main: gaugeMain(gauge), gauge } : { main: { value: NOT_MEASURED, unit: '' } }),
    say: `${count(old.length)} ${old.length === 1 ? 'repository has' : 'repositories have'} one${m.total.oldestOpenAt ? `, the oldest ${spanText(m.to - Date.parse(m.total.oldestOpenAt))} old` : ''}`,
    state: old.length ? 'watch' : 'clear', scope: `${m.readDays} days read`,
    ...(old.length ? { face: { kind: 'ageing' as const, what: 'Branch', rows: oldBranches(m) } } : {}),
    ...(old.length ? { table: { columns: ['Branch', 'Open for'], layout: 'list' as const, rows: old.map(r => {
      const c = m.commits.find(x => x.repo === r.repo && x.on !== 'main' && x.at === r.oldestOpenAt)
      return { id: r.repo, cells: [{ text: `${r.repo.replace(/^bifrost-/, '')}${c ? ` · ${c.on}` : ''}`, title: c?.subject, wrap: true }, { text: spanText(m.to - Date.parse(r.oldestOpenAt!)) }] }
    }) } } : {}),
    href: '#work?tab=lineage',
  })
}

/** Every branch with a commit open past the limit, the oldest first: its oldest commit not on main dates it. */
function oldBranches(m: ReturnType<typeof ciMergesModel>) {
  const by = new Map<string, { repo: string; on: string; at: number; subject: string }>()
  for (const c of m.commits) {
    const at = Date.parse(c.at), key = `${c.repo}/${c.on}`
    if (c.on !== 'main' && m.to - at > OLD_BRANCH_MS && at < (by.get(key)?.at ?? Infinity)) by.set(key, { repo: c.repo, on: c.on, at, subject: c.subject })
  }
  return [...by].sort((a, b) => a[1].at - b[1].at).map(([id, b]) => ({ id, text: `${b.repo.replace(/^bifrost-/, '')} · ${b.on}`, title: b.subject, seconds: (m.to - b.at) / 1000, age: spanText(m.to - b.at) }))
}

/** A branch commit open this long is work nobody merged or dropped. */
const OLD_BRANCH_DAYS = 7
const OLD_BRANCH_MS = OLD_BRANCH_DAYS * 86_400_000

/** The merges' git graph rows at most (CI line m_01M97QKVJ4; 12, m_01M97R10NJ: 30 stretched the row's rhythm card at a
 *  third width); the rest are said as +N, the whole in Work → Lineage. */
export const MERGE_GRAPH_ROWS = 12

/** The merges model's commits as a git graph: a lane a repository in the model's order, a sub-lane a branch after it in
 *  the order its newest commit comes; newest first, MERGE_GRAPH_ROWS at most. Null when there is no commit. */
export function mergeGraph(m: ReturnType<typeof ciMergesModel>): Extract<CardChart, { kind: 'graph' }> | null {
  if (!m.commits.length) return null
  const shown = m.commits.slice(0, MERGE_GRAPH_ROWS)
  const repos = [...new Set([...m.rows.map(r => r.repo), ...shown.map(c => c.repo)])].filter(r => shown.some(c => c.repo === r))
  const lanes: Extract<CardChart, { kind: 'graph' }>['lanes'] = []
  const laneOf = new Map<string, number>()
  repos.forEach((repo, g) => {
    laneOf.set(`${repo} main`, lanes.length)
    lanes.push({ key: `${repo} main`, group: g, branch: false, title: `${repo} · main` })
    for (const on of [...new Set(shown.filter(c => c.repo === repo && c.on !== 'main').map(c => c.on))]) {
      laneOf.set(`${repo} ${on}`, lanes.length)
      lanes.push({ key: `${repo} ${on}`, group: g, branch: true, title: `${repo} · ${on} (open)` })
    }
  })
  const rows = shown.map(c => ({
    lane: laneOf.get(`${c.repo} ${c.on}`)!,
    text: c.subject,
    repo: c.repo.replace(/^bifrost-/, ''),
    aside: spanText(m.to - Date.parse(c.at)),
    title: `${c.repo} · ${c.on === 'main' ? 'merged to main' : `on ${c.on}, not on main`} · ${c.short} · ${c.subject} (${spanText(m.to - Date.parse(c.at))} ago)`,
  }))
  return { kind: 'graph', lanes, rows, more: m.commits.length - shown.length, href: '#work?tab=lineage' }
}

/** The sentence of the CI line's note that names the step or its test, or null when the note says nothing of it. */
export function noteOn(note: BriefSources['ciNote'], w: WorseStep): string | null {
  if (!note || 'missing' in note) return null
  const names = [w.name, ...w.tests.map(t => t.name)].filter(n => n.length > 2)
  const sentences = note.text.split(/(?<=[.。!?！？])\s+|\n+/).map(s => s.trim()).filter(Boolean)
  return sentences.find(s => names.some(n => s.includes(n))) ?? null
}

/** The steps whose failed runs rose most, three at most, each with what the CI line said of it. */
function issues(spec: BriefSpec, g: CiGlance | null, why: string | null, note: BriefSources['ciNote'], now: number, fixed: FixedStep[] | null, goal: ReturnType<typeof passing>, face?: KindFace): Block {
  const src = 'evaluation reading ci_failures against the window before (a step\'s tests counted under it); why: the CI line\'s newest brief note'
  if (!g) {
    const c = card('ci-issues', spec, now, { main: { value: NOT_MEASURED, unit: '' }, say: `readings not read: ${why ?? 'no answer'}`, state: 'unmeasured', href: page('worse') })
    return blockOf('ci-issues', c, src)
  }
  // The board's rules (8-4-cadence's Board, task m_01M97MF04N): the steps in groups by state, three rows a group, the
  // rest under +N more, the bar and its key the groups' counts. A step that failed before and more now is worse; one that
  // did not fail at all before is new (tones from 8-4-cadence, m_01M97MH7K7: worse doing, new todo). Flaky has no
  // reading yet, so no group.
  // Why: the sentence of the CI line's note on that step; the column only when the note speaks of a step on the card,
  // else one line under the table (CI line m_01M97MRVKZ: four lines of "has not said why" a row outweighed the steps).
  const saidOf = new Map(g.worse.map(w => [w.key, noteOn(note, w)]))
  const anySaid = [...saidOf.values()].some(Boolean)
  // One line a row (CI line m_01M97QGR4V): the sentence clipped, whole on hover; a sentence a row above already said is
  // "Same as above".
  const shown = new Set<string>()
  const whyCell = (said: string | null | undefined) => {
    if (!said) return { text: '' }
    if (shown.has(said)) return { text: 'Same as above', title: said }
    shown.add(said)
    return { text: clip(said, 80), title: said }
  }
  const rowOf = (w: WorseStep) => {
    const said = saidOf.get(w.key)
    const test = w.tests[0] ? `, most ${w.tests[0].name} +${count(w.tests[0].added)}` : ''
    return { id: `issue-${w.key}`, cells: [
      { text: `${w.where} · ${w.name}${test}`, href: page('worse'), wrap: true },
      ...(anySaid ? [whyCell(said)] : []),
      { text: `+${count(w.added)}`, title: `${count(w.now)} failed runs, ${count(w.before ?? 0)} ${before(spec.days)}` },
    ] }
  }
  const groups: BoardGroup[] = [
    { id: 'worse', label: 'Worse: failed more than before', mark: 'doing', rows: g.worse.filter(w => (w.before ?? 0) > 0).map(rowOf) },
    { id: 'new', label: 'New: did not fail before', mark: 'todo', rows: g.worse.filter(w => !(w.before ?? 0)).map(rowOf) },
    // Fixed (done): failed before, not once now; last and folded (board rule 2, CI line m_01M97QKVJ4).
    ...(fixed ? [{ id: 'fixed', label: 'Fixed: failed before, not now', mark: 'done' as const, fold: true, rows: fixed.map(f => ({ id: `fixed-${f.key}`, cells: [
      { text: `${f.where} · ${f.name}`, href: page('worse'), wrap: true },
      ...(anySaid ? [{ text: '' }] : []),
      { text: `−${count(f.before)}`, title: `no failed runs now, ${count(f.before)} ${before(spec.days)}` },
    ] })) }] : []),
  ]
  const top = g.worse.slice(0, 3)
  const noteLine = !note ? 'the CI line\'s note: not read yet' : 'missing' in note ? `the CI line's note: ${note.missing}` : anySaid ? `the CI line's note, ${DAY.format(new Date(note.at))}` : 'The CI line has not said why yet'
  const c = card('ci-issues', spec, now, {
    ...(goal ? { main: gaugeMain(goal.gauge), gauge: goal.gauge } : { main: { value: count(g.worse.length), unit: g.worse.length === 1 ? 'step worse' : 'steps worse', aside: `than ${before(spec.days)}`, tone: worstOf(groups) } }),
    ...(face ? { face } : {}),
    exceptions: (goal?.under ?? []).slice(0, MAX_EXCEPTIONS).map(p => ({ key: 'todo' as const, text: `${p.name} ${p.text}`, aside: p.target, href: page('pipelines') })),
    say: top.length ? `most added: ${top[0].where} ${top[0].name} +${count(top[0].added)}` : `no step failed more than ${before(spec.days)}`,
    state: top.length || goal?.under.length ? 'watch' : 'clear', href: page('worse'), lines: [noteLine],
    ...(top.length ? { size: 'hero' as const, ...boardChart(groups), table: { columns: anySaid ? ['Step', 'Why', 'Added'] : ['Step', 'Added'], layout: 'list' as const, rows: boardRows(groups) } } : { zero: true }),
  })
  return blockOf('ci-issues', c, src, top.map(w => [{ text: `${w.where} · ${w.name}` }, { text: `+${w.added}` }]))
}

/** Places behind main that are stuck, longest first. Trade's PROD release is the Owner's (CORE-1), so Trade PROD is said
 *  apart, never stuck; Trade STG is an agent's to release, so it counts like any other (CI line m_01M9ET1NZF). */
/** Whether a deliverable ships the repository, so the repository being behind main there is something stuck: its own
 *  repositories by name (research-prod → bifrost-research, market-data-prod → bifrost-platform-plugin-market-data,
 *  trade-* → bifrost-trade-*). A release also records the commits it was built with (the infra checkout, the pinned
 *  bifrost-ui), which reach their own environments another way (infra by Argo, the UI by a pin): PROD 12-06 had
 *  research-prod "behind" on bifrost-trade-infra by 200+ (CI line m_01M97EN5). */
export function shipsRepo(deliverable: string, repo: string): boolean {
  const stem = deliverable.replace(/-(dev|stg|prod)$/, '')
  return stem === 'trade' ? repo.startsWith('bifrost-trade-') && repo !== 'bifrost-trade-infra' : repo.replace(/^bifrost-/, '').endsWith(stem)
}

/** A place waiting this long on its next step is past the stuck threshold. */
const STUCK_SECONDS = 86_400

/** A deliverable's name without its environment. */
const stemOf = (deliverable: string) => deliverable.replace(/-(dev|stg|prod)$/, '')

function stuck(spec: BriefSpec, src: BriefSources, now: number): Block {
  const sourceText = 'what each environment runs against main (GET /api/v1/delivery/released, /unreleased)'
  const reach = src.reach
  if (!reach || !reach.ok) {
    const c = card('ci-stuck', spec, now, { main: { value: NOT_MEASURED, unit: '' }, say: reach ? `what each environment runs: ${plainReason(reach.reason).text}` : 'what each environment runs: not read yet', state: 'unmeasured', href: page('flow') })
    return blockOf('ci-stuck', c, sourceText)
  }
  type Place = { repo: string; deliverable: string; env: string; behind: string; wait: number; owner: boolean }
  const places: Place[] = []
  // A place whose read failed is not read, never one that runs main (LAW-8).
  const unread: string[] = []
  let read = 0, seen = 0
  for (const r of reach.data.released.running) {
    if (r.environment === '') continue
    if (r.reason || !r.commits) { unread.push(`${r.deliverable}: ${r.reason ?? 'what it runs names no commit'}`); continue }
    for (const repo of Object.keys(r.commits)) {
      if (!shipsRepo(r.deliverable, repo)) continue
      const owner = r.deliverable.startsWith('trade-') && r.environment === 'prod'
      const u = reach.data.unreleased[repo]
      const dark = (why: string) => unread.push(`${repo.replace(/^bifrost-/, '')} on ${r.deliverable}: ${why}`)
      if (!u?.ok) { dark(u ? plainReason(u.reason).text : 'not read yet'); continue }
      if (u.data.reason) { dark(plainReason(u.data.reason).text); continue }
      const b = behindAt(r.deliverable, u.data)
      if (typeof b === 'string') { dark(b); continue }
      seen++
      if (!owner) read++
      const wait = b.behind === 0 ? 0 : b.oldest?.entered_main_at ? b.oldest.waiting_seconds : -1
      if (b.behind === 0) continue
      places.push({ repo, deliverable: r.deliverable, env: r.environment, behind: `${b.behind}${b.atLeast ? '+' : ''}`, wait, owner })
    }
  }
  if (read === 0 && (unread.length || seen === 0)) {
    const c = card('ci-stuck', spec, now, { main: { value: NOT_MEASURED, unit: '' }, say: unread.length ? `what runs where was not read: ${unread[0]}${unread.length > 1 ? `, and ${unread.length - 1} more` : ''}` : 'no place was named', state: 'unmeasured', href: '#brief?b=services-reach', ...(unread.length ? { notMeasured: unread } : {}) })
    return blockOf('ci-stuck', c, sourceText)
  }
  const stuckOnes = places.filter(p => !p.owner).sort((a, b) => b.wait - a.wait)
  const owner = places.filter(p => p.owner)
  // The board's rules (task m_01M97MF04N): grouped by the segment a place is stuck at, Trade's waiting for its next release as
  // its own group; three rows a group, the rest under +N more.
  const over = (p: (typeof places)[number]) => p.wait >= STUCK_SECONDS
  const rowOf = (p: (typeof places)[number]) => ({ id: `stuck-${p.deliverable}-${p.repo}`, cells: [
    { text: p.repo.replace(/^bifrost-/, ''), title: p.repo, wrap: true },
    { text: p.deliverable },
    { text: `${p.behind} behind${p.wait >= 0 ? ` · ${waitText(p.wait)}` : ''}`, wrap: true },
  ] })
  // A segment past the threshold (a place waiting a day or more) is idle, under it doing (8-4-cadence, m_01M97MH7K7).
  const segment = (id: string, label: string, xs: typeof places): BoardGroup => ({ id, label, mark: xs.some(over) ? 'idle' : 'doing', rows: xs.map(rowOf) })
  // A deliverable with no STG of its own goes from main to PROD (research, 2026-12-09).
  const viaStg = new Set(reach.data.released.running.filter(r => r.environment === 'stg').map(r => stemOf(r.deliverable)))
  const passesStg = (p: (typeof places)[number]) => viaStg.has(stemOf(p.deliverable))
  const groups: BoardGroup[] = byState([
    segment('stg', 'main → STG', stuckOnes.filter(p => p.env !== 'prod')),
    segment('prod', 'STG → PROD', stuckOnes.filter(p => p.env === 'prod' && passesStg(p))),
    segment('direct', 'main → PROD', stuckOnes.filter(p => p.env === 'prod' && !passesStg(p))),
    { id: 'owner', label: 'Waiting for the next Trade release', mark: 'waiting', rows: [...owner].sort((x, y) => y.wait - x.wait).map(rowOf) },
  ])
  // The number counts the stuck places only, so its colour is theirs: Trade's waiting for its next release is not stuck, nor is it on the Owner (only a card or a question is).
  const any = places.length > 0
  const c = card('ci-stuck', spec, now, {
    main: { value: count(stuckOnes.length), unit: stuckOnes.length === 1 ? 'place stuck' : 'places stuck', tone: worstOf(groups.filter(x => x.id !== 'owner')), ...(stuckOnes[0] && stuckOnes[0].wait >= 0 ? { aside: `longest ${waitText(stuckOnes[0].wait)}` } : {}) },
    say: `${stuckOnes.length ? `${stuckOnes.length} behind main, the longest ${stuckOnes[0].wait >= 0 ? waitText(stuckOnes[0].wait) : 'not dated'}` : unread.length ? 'no place that was read is behind' : 'every place but Trade PROD runs main'}${unread.length ? ` · ${unread.length} not read` : ''}${owner.length ? ` · ${owner.length} wait for the next Trade release, not stuck` : ''}`,
    state: stuckOnes.length || unread.length ? 'watch' : 'clear', ...(unread.length ? { notMeasured: unread } : {}), href: '#brief?b=services-reach',
    face: { kind: 'stations', at: new Date(now).toISOString(), stations: CI_STATIONS, runs: [
      // One release clears a deliverable's every repository, so they stand as one; the list names each.
      ...[...new Set(stuckOnes.filter(over).map(p => p.deliverable))].map(d => {
        const own = stuckOnes.filter(p => p.deliverable === d), stem = stemOf(d)
        return { id: `stuck-${d}`, text: stem === 'trade' ? 'Trade' : stem, title: own.map(p => `${p.repo} ${p.behind} behind main on ${d}`).join('; '), station: own[0].env === 'prod' && passesStg(own[0]) ? 3 : 2, seconds: own[0].wait, state: 'stopped' as const }
      }),
      ...(owner.length ? [{ id: 'trade-prod', text: 'Trade, not released', title: owner.map(p => `${p.repo} ${p.behind} behind main`).join('; '), station: 3, seconds: Math.max(0, ...owner.map(p => p.wait)), state: 'waiting' as const }] : []),
    ] },
    // How far each place is behind main, as delivery/unreleased counts it: what CI/CD's goal counts, as its line put it in (the Goal form).
    facts: { behind: places.map(p => ({ repo: p.repo, deliverable: p.deliverable, env: p.env, n: parseInt(p.behind), at_least: p.behind.endsWith('+'), waited: p.wait, release: p.owner })) },
    // Each stop's repositories, by the stop's id: the furthest behind first.
    names: Object.fromEntries([...new Set(stuckOnes.filter(over).map(p => p.deliverable))].map(d => [`stuck-${d}`,
      stuckOnes.filter(p => p.deliverable === d).sort((a, b) => parseInt(b.behind) - parseInt(a.behind)).map(p => `${p.repo.replace(/^bifrost-/, '')} ${p.behind}`)])),
    flow: [{ label: 'Stuck over a day', bad: true, rows: stuckOnes.filter(over).map(p => ({ id: `${p.deliverable}-${p.repo}`, text: `${p.repo.replace(/^bifrost-/, '')} → ${p.env.toUpperCase()}`, aside: waitText(p.wait), title: `${p.behind} behind main on ${p.deliverable}` })) }],
    ...(any || unread.length ? { size: 'hero' as const, ...boardChart(groups), table: { columns: ['Repository', 'Place', 'Behind'], layout: 'list' as const, rows: boardRows(groups) } } : { zero: true }),
  })
  return blockOf('ci-stuck', c, sourceText, stuckOnes.map(p => [{ text: `${p.repo} on ${p.deliverable}` }, { text: `${p.behind} behind` }]).concat(unread.map(u => [{ text: u }, { text: 'not read' }])))
}

/** What the CI line waits on the Owner for: needs-owner narrowed to the line, none said as none. */
function needsOwner(spec: BriefSpec, src: BriefSources, now: number): Block {
  const b = needsOwnerBlock({ ...(src.ownerRequests ? { requests: src.ownerRequests } : {}), ...(src.ownerQuestions ? { questions: src.ownerQuestions } : {}) }, src.seats, CI_LINE, now)
  const unread = !src.ownerRequests?.ok || !src.ownerQuestions?.ok || !src.seats?.ok
  const n = b.rows.length
  const c = card('ci-needs-owner', spec, now, {
    main: { value: unread && n === 0 ? NOT_MEASURED : n === 0 ? 'none' : count(n), unit: n === 0 ? '' : n === 1 ? 'waits on you' : 'wait on you', ...(unread && n === 0 ? {} : { tone: n ? 'you' as const : 'done' as const }) },
    say: unread && n === 0 ? (b.empty ?? 'requests or questions not read') : n === 0 ? `nothing from ${CI_LINE} waits on you` : `oldest: ${b.rows[0][0].text}`,
    state: unread && n === 0 ? 'unmeasured' : n ? 'watch' : 'clear',
    exceptions: b.rows.slice(0, 3).map(r => ({ key: 'you', text: r[0].text, aside: r[2]?.text ?? '', href: `#brief?b=needs-owner&line=${CI_LINE}` })),
    href: `#brief?b=needs-owner&line=${CI_LINE}`, size: 's', ...(n ? {} : { zero: true }),
  })
  return { ...b, id: 'ci-needs-owner' as never, title: c.name, card: c }
}

/** The CI line's newest brief note, or why there is none (latestLineNote, the read the plan page uses). */
export type CiNote = BriefNote | { missing: string }

/** The CI line's summary cards (Brief spec 3b). */
/** The delivery and verification route blocks, each in its own file, join here: a module of its own would edit the one
 *  line every new block edits (blockModules.ts MODULES). Each names the block that reads its source (`for`). */
const ROUTES = [RELEASE_HISTORY, FULL_CI_DAILY, STG_SMOKE] as const
const ROUTE_BLOCKS = [...RELEASE_HISTORY.ids, ...FULL_CI_DAILY.ids, ...STG_SMOKE.ids] as const
type RouteBlockId = (typeof ROUTE_BLOCKS)[number]
const isRoute = (id: CiCardBlockId | RouteBlockId): id is RouteBlockId => (ROUTE_BLOCKS as readonly string[]).includes(id)
const routeBlock = (id: RouteBlockId, spec: BriefSpec, src: BriefSources): Block => {
  switch (id) {
    case 'release-history': return RELEASE_HISTORY.build(id, spec, src)
    case 'full-ci-daily': return FULL_CI_DAILY.build(id, spec, src)
    case 'stg-smoke': return STG_SMOKE.build(id, spec, src)
  }
}

export const CI_CARD = blockModule({
  ids: [...CI_CARD_BLOCKS, ...ROUTE_BLOCKS],
  readings: { ...CI_CARD_READINGS, ...RELEASE_HISTORY.readings, ...FULL_CI_DAILY.readings, ...STG_SMOKE.readings },
  build: (id, spec, src): Block => (isRoute(id) ? routeBlock(id, spec, src) : ciCardBlock(id, spec, src)),
  card: true,
  sources: ROUTES.flatMap(m => m.sources ?? []),
})

/** The CI report's release blocks (ciRhythm.ts), each with the card its lineage works out (lineageCard, here). */
export const CI_REPORT = blockModule({
  ids: CI_REPORT_BLOCKS,
  readings: CI_REPORT_READINGS,
  build: (id, spec, src): Block => {
    const releases = { window: src.evaluation, byDay: CI_RELEASES_SOURCE.of(src) }
    const b = ciReportBlock(id, spec, src.ciLineage, Date.now(), releases)
    return { ...b, card: lineageCard(id, b, spec, src.ciLineage, Date.now(), src.evaluation.ok ? src.evaluation.data.window?.to : undefined, releases) }
  },
  card: true,
  sources: [CI_RELEASES_SOURCE],
})
