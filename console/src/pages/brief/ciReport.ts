import { defineBlocks, UI_BLOCKS } from './blockRegistry'
import { type Block, type BriefSources, type Evaluation, type Read, NOT_MEASURED, plainReason } from './briefCells'
import type { BriefNote } from './briefNotes'
import type { BriefSpec } from './briefSpec'
import type { CardChart, CardException, CardSummary } from './cards/cardTypes'
import { CI_LINE, type CiGlance, type WorseStep, before, ciGlance, span } from './ciGlance'
import { type CiReportBlockId, ciMergesModel, ciRhythmModel, spanText } from './ciRhythm'
import type { LineageResponse } from '@/api/lineage'
import { needsOwnerBlock } from './ownerBlocks'
import { behindOf, waitText } from './reachBlock'

/*
 * The CI line's report (preset=ci; task m_01M979QGHS, its new shape from the CI line m_01M97D3T4H after the Owner asked
 * CI "how are you" on 12-06): one card a question, as the plan page's cards are, top to bottom
 *   ci-conclusion   how many changes went main → PROD in the window and how long main → PROD took, against the window
 *                   before; a missed target (the CI line's standards) is the card's exception
 *   ci-rhythm       STG and PROD releases each day, a day with no PROD release marked (ciRhythm.ts builds the block
 *                   from the lineage graph; this is its card, which carries no second main → PROD time)
 *   ci-issues       the steps whose failed runs rose most, each with the CI line's brief note on it, or that it has none
 *   ci-stuck        places behind main that are stuck (Trade PROD waits on the Owner and is not stuck)
 *   ci-needs-owner  what the CI line waits on the Owner for
 *   ci-merges       commits merged to main in the last 24 hours, the oldest open branch the exception (ciRhythm.ts)
 * The page and get_brief as=text draw these same cards (cardText), so both say the same numbers.
 */

export const CI_CARD_BLOCKS = defineBlocks('ci-conclusion', 'ci-issues', 'ci-stuck', 'ci-needs-owner')
export type CiCardBlockId = (typeof CI_CARD_BLOCKS)[number]
export const isCiCardBlock = (id: string): id is CiCardBlockId => (CI_CARD_BLOCKS as readonly string[]).includes(id)

const GLANCE = ['ci_success_ratio', 'ci_run_p50_seconds', 'main_to_prod_p50_seconds', 'ci_queue_p50_seconds', 'ci_failures']
export const CI_CARD_READINGS: Record<CiCardBlockId, string[]> = { 'ci-conclusion': GLANCE, 'ci-issues': GLANCE, 'ci-stuck': [], 'ci-needs-owner': [] }

/** The CI page's address, one section of it alone: where a card's › goes. */
export const CI_PAGE = '#brief?b=ci-highlights,ci-runs,ci-duration,ci-queue,ci-failures&as=page'
const NAME = new Map(UI_BLOCKS.map(b => [b.id, b.name]))
const DAY = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric' })
const count = (n: number) => Math.round(n).toLocaleString('en-US')
const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t)
const page = (part: string) => `${CI_PAGE}&part=${part}`

function card(id: CiCardBlockId | CiReportBlockId, spec: BriefSpec, now: number, rest: Partial<CardSummary> & Pick<CardSummary, 'main' | 'say' | 'state' | 'href'>): CardSummary {
  return {
    id, name: NAME.get(id) ?? id, scope: `CI · ${spec.days === 1 ? '1 day' : `${spec.days} days`}`, at: new Date(now).toISOString(), every: 'on open',
    exceptions: [], chart: null, source: 'system', size: 'm', ...rest,
  }
}

function blockOf(id: CiCardBlockId, c: CardSummary, source: string, rows: Block['rows'] = []): Block {
  return { id, title: c.name, columns: ['What', 'Now'], rows, source, card: c }
}

export function ciCardBlock(id: CiCardBlockId, spec: BriefSpec, src: BriefSources, now = Date.now()): Block {
  const ev = src.evaluation.ok ? src.evaluation.data : null
  const evWhy = src.evaluation.ok ? null : plainReason(src.evaluation.reason).text
  const glance = ev ? ciGlance(ev, spec, src.ciTargets) : null
  if (id === 'ci-conclusion') return conclusion(spec, glance, ev, evWhy, now)
  if (id === 'ci-issues') return issues(spec, glance, evWhy, src.ciNote, now)
  if (id === 'ci-stuck') return stuck(spec, src, now)
  return needsOwner(spec, src, now)
}

/** How many changes reached PROD and how fast; a target missed is the exception. */
function conclusion(spec: BriefSpec, g: CiGlance | null, ev: Evaluation | null, why: string | null, now: number): Block {
  const src = 'evaluation readings (main_to_prod_p50_seconds and the CI readings), each against the window before; targets: the CI line\'s standards'
  if (!g || !ev) {
    const c = card('ci-conclusion', spec, now, { main: { value: NOT_MEASURED, unit: '' }, say: `readings not read: ${why ?? 'no answer'}`, state: 'unmeasured', href: page('glance') })
    return blockOf('ci-conclusion', c, src)
  }
  const prod = g.measures.find(m => m.key === 'prod')!
  const commits = prod.samples
  const missed = g.measures.filter(m => m.target?.missed)
  const exceptions: CardException[] = missed.map(m => ({
    key: 'todo', text: `${m.label} ${m.text}`, aside: `target ${m.target!.text}${m.change && m.change.text !== 'same' ? ` · ${m.change.text}` : ''}`, href: page('glance'),
  }))
  // The report's one main → PROD time sits beside the number (CI line m_01M97E4F, 12-06 23:02 CT: the card lacked it and
  // its last line was cut by the card's edge).
  const side = prod.text == null ? [`main → PROD: ${prod.why ?? NOT_MEASURED}`] : [
    `median ${prod.text} main → PROD`,
    ...(prod.target ? [`target ${prod.target.text}${prod.target.missed ? ', missed' : ''}`] : []),
    ...(prod.change ? [prod.change.text === 'same' ? `same as ${before(spec.days)}` : `${prod.change.text} against ${before(spec.days)}`] : []),
  ]
  const c = card('ci-conclusion', spec, now, {
    main: commits == null ? { value: NOT_MEASURED, unit: '' } : { value: count(commits), unit: 'changes main → PROD', aside: span(spec.days) },
    say: missed.length ? `${missed.length} target${missed.length === 1 ? '' : 's'} missed` : g.measures.some(m => m.target) ? 'every target met' : (g.targetsWhy ?? 'no target set'),
    side, state: missed.length ? 'watch' : prod.text == null ? 'unmeasured' : 'clear', exceptions, href: page('glance'), size: 'hero',
  })
  return blockOf('ci-conclusion', c, src, g.measures.map(m => [{ text: m.label }, { text: m.text ?? NOT_MEASURED }]))
}

/** The card of ciRhythm.ts's blocks, from the same lineage read: ci-rhythm says releases by day (no main → PROD time:
 *  the conclusion has the report's one), ci-merges the merges of the last 24 hours and the oldest open branch. */
/** The start of the CT day holding t: the end of a window of whole days, as the page head counts them. */
export function ctDayStart(t: number): number {
  const key = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t))
  const hour = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', hourCycle: 'h23' })
  return [5, 6].map(h => Date.parse(`${key}T0${h}:00:00Z`)).find(x => Number(hour.format(new Date(x))) === 0) ?? t
}

/** windowTo: the end of the page's window (the evaluation's), so the rhythm counts the same whole days the head names
 *  (CI line m_01M97EN5: the head said Nov 29 – Dec 5, the bars ran to Dec 6). */
export function lineageCard(id: CiReportBlockId, b: Block, spec: BriefSpec, read: Read<LineageResponse> | undefined, now: number, windowTo?: string): CardSummary {
  if (!read || !read.ok) {
    return card(id, spec, now, { main: { value: NOT_MEASURED, unit: '' }, say: b.empty ?? 'lineage not read', state: 'unmeasured', href: `#brief?b=${id}` })
  }
  if (id === 'ci-rhythm') {
    const end = windowTo && Number.isFinite(Date.parse(windowTo)) ? Date.parse(windowTo) : ctDayStart(Date.parse(read.data.generated_at) || now)
    const m = ciRhythmModel({ ...read.data, generated_at: new Date(end).toISOString() }, spec.days, now)
    const gaps = m.byDay.filter(d => d.prod === 0)
    // A label a bar: the day of the month, the month only where it changes (eight "Nov 29" labels ran together at 390 px).
    const short = (d: { label: string }, i: number) => (i > 0 && d.label.split(' ')[0] === m.byDay[i - 1].label.split(' ')[0] ? d.label.split(' ')[1] ?? d.label : d.label)
    const chart = (env: 'stg' | 'prod'): CardChart => ({ kind: 'days', parts: m.byDay.map((d, i) => ({ label: short(d, i), value: d[env], title: `${d.label}: ${d[env]} ${env.toUpperCase()} release${d[env] === 1 ? '' : 's'}` })) })
    const before = m.total.before
    return card(id, spec, now, {
      main: { value: count(m.total.now.prod), unit: 'PROD releases', aside: `${count(m.total.now.stg)} STG` },
      // One sentence: against the window before; the days with none are the exceptions (CI line m_01M97E4F point 3).
      say: before ? `the window before: PROD ${count(before.prod)}, STG ${count(before.stg)}` : 'the window before: not measured',
      state: gaps.length ? 'watch' : 'clear', chart: chart('prod'), second: { name: 'STG', aside: `${count(m.total.now.stg)} releases`, chart: chart('stg'), legend: [] },
      exceptions: gaps.slice(-3).reverse().map(d => ({ key: 'idle', text: `${d.label}: no PROD release`, aside: `STG ${d.stg}`, href: '#brief?b=ci-rhythm' })),
      href: '#brief?b=ci-rhythm',
    })
  }
  const m = ciMergesModel(read.data, now)
  const oldest = m.commits.filter(c => c.on !== 'main').sort((a, b) => Date.parse(a.at) - Date.parse(b.at))[0]
  return card(id, spec, now, {
    main: { value: count(m.total.merged), unit: m.total.merged === 1 ? 'commit merged to main' : 'commits merged to main', aside: 'last 24 h' },
    say: `${count(m.total.open)} on open branches${m.total.oldestOpenAt ? `, the oldest ${spanText(m.to - Date.parse(m.total.oldestOpenAt))} old` : ''}`,
    state: oldest ? 'watch' : 'clear', scope: 'CI · 24 h',
    exceptions: oldest ? [{ key: 'waiting', text: `${oldest.repo.replace(/^bifrost-/, '')} · ${oldest.on}`, aside: `${spanText(m.to - Date.parse(oldest.at))} old · ${clip(oldest.subject, 60)}`, href: '#work?tab=lineage' }] : [],
    href: '#work?tab=lineage', ...(m.total.merged === 0 && !oldest ? { zero: true } : {}),
  })
}

/** The sentence of the CI line's note that names the step or its test, or null when the note says nothing of it. */
export function noteOn(note: BriefSources['ciNote'], w: WorseStep): string | null {
  if (!note || 'missing' in note) return null
  const names = [w.name, ...w.tests.map(t => t.name)].filter(n => n.length > 2)
  const sentences = note.text.split(/(?<=[.。!?！？])\s+|\n+/).map(s => s.trim()).filter(Boolean)
  return sentences.find(s => names.some(n => s.includes(n))) ?? null
}

/** The steps whose failed runs rose most, three at most, each with what the CI line said of it. */
function issues(spec: BriefSpec, g: CiGlance | null, why: string | null, note: BriefSources['ciNote'], now: number): Block {
  const src = 'evaluation reading ci_failures against the window before (a step\'s tests counted under it); why: the CI line\'s newest brief note'
  if (!g) {
    const c = card('ci-issues', spec, now, { main: { value: NOT_MEASURED, unit: '' }, say: `readings not read: ${why ?? 'no answer'}`, state: 'unmeasured', href: page('worse') })
    return blockOf('ci-issues', c, src)
  }
  const top = g.worse.slice(0, 3)
  const exceptions: CardException[] = top.map(w => {
    const said = noteOn(note, w)
    const test = w.tests[0] ? `, most ${w.tests[0].name} +${count(w.tests[0].added)}` : ''
    return { key: said ? 'doing' : 'idle', text: `+${count(w.added)} ${w.where} · ${w.name} (was ${count(w.before ?? 0)})${test}`, aside: said ? clip(said, 140) : 'the CI line has not said why yet', href: page('worse') }
  })
  const noteLine = !note ? 'the CI line\'s note: not read yet' : 'missing' in note ? `the CI line's note: ${note.missing}` : `the CI line's note, ${DAY.format(new Date(note.at))}: ${clip(note.text.replace(/\s+/g, ' '), 200)}`
  const c = card('ci-issues', spec, now, {
    main: { value: count(g.worse.length), unit: g.worse.length === 1 ? 'step worse' : 'steps worse', aside: `than ${before(spec.days)}` },
    say: top.length ? `most added: ${top[0].where} ${top[0].name} +${count(top[0].added)}` : `no step failed more than ${before(spec.days)}`,
    state: top.length ? 'watch' : 'clear', exceptions, href: page('worse'), lines: [noteLine],
    ...(top.length ? {} : { zero: true }),
  })
  return blockOf('ci-issues', c, src, top.map(w => [{ text: `${w.where} · ${w.name}` }, { text: `+${w.added}` }]))
}

/** Places behind main that are stuck, longest first. Trade's releases wait on the Owner (CORE-1: its PROD release is
 *  his, and STG waits with it while Trade releases are held), so a Trade place is said apart, never stuck (CI line
 *  m_01M97E4F: trade-stg 11–13 days behind read as stuck). */
/** Whether a deliverable ships the repository, so the repository being behind main there is something stuck: its own
 *  repositories by name (research-prod → bifrost-research, market-data-prod → bifrost-platform-plugin-market-data,
 *  trade-* → bifrost-trade-*). A release also records the commits it was built with (the infra checkout, the pinned
 *  bifrost-ui), which reach their own environments another way (infra by Argo, the UI by a pin): PROD 12-06 had
 *  research-prod "behind" on bifrost-trade-infra by 200+ (CI line m_01M97EN5). */
export function shipsRepo(deliverable: string, repo: string): boolean {
  const stem = deliverable.replace(/-(dev|stg|prod)$/, '')
  return stem === 'trade' ? repo.startsWith('bifrost-trade-') && repo !== 'bifrost-trade-infra' : repo.replace(/^bifrost-/, '').endsWith(stem)
}

function stuck(spec: BriefSpec, src: BriefSources, now: number): Block {
  const sourceText = 'what each environment runs against main (GET /api/v1/delivery/released, /unreleased)'
  const reach = src.reach
  if (!reach || !reach.ok) {
    const c = card('ci-stuck', spec, now, { main: { value: NOT_MEASURED, unit: '' }, say: reach ? `what each environment runs: ${plainReason(reach.reason).text}` : 'what each environment runs: not read yet', state: 'unmeasured', href: page('flow') })
    return blockOf('ci-stuck', c, sourceText)
  }
  type Place = { repo: string; deliverable: string; env: string; behind: string; wait: number; owner: boolean }
  const places: Place[] = []
  for (const r of reach.data.released.running) {
    if (r.environment === '' || r.reason || !r.commits) continue
    for (const [repo, commit] of Object.entries(r.commits)) {
      if (!shipsRepo(r.deliverable, repo)) continue
      const u = reach.data.unreleased[repo]
      if (!u?.ok || u.data.reason) continue
      const b = behindOf(commit, u.data)
      if (!b || b.behind === 0) continue
      places.push({ repo, deliverable: r.deliverable, env: r.environment, behind: `${b.behind}${b.atLeast ? '+' : ''}`, wait: b.oldest?.entered_main_at ? b.oldest.waiting_seconds : -1, owner: r.deliverable.startsWith('trade-') })
    }
  }
  const stuckOnes = places.filter(p => !p.owner).sort((a, b) => b.wait - a.wait)
  const owner = places.filter(p => p.owner)
  const exceptions: CardException[] = stuckOnes.slice(0, 3).map(p => ({
    key: p.wait >= 86_400 ? 'idle' : 'waiting', text: `${p.repo} on ${p.deliverable}`, aside: `stuck at main → ${p.env.toUpperCase()} · ${p.behind} behind${p.wait >= 0 ? ` · ${waitText(p.wait)}` : ''}`, href: '#brief?b=services-reach',
  }))
  const c = card('ci-stuck', spec, now, {
    main: { value: count(stuckOnes.length), unit: stuckOnes.length === 1 ? 'place stuck' : 'places stuck' },
    say: stuckOnes.length ? `the longest ${stuckOnes[0].wait >= 0 ? waitText(stuckOnes[0].wait) : 'not dated'}` : 'every place but Trade\'s runs main',
    state: stuckOnes.length ? 'watch' : 'clear', exceptions, href: '#brief?b=services-reach',
    ...(owner.length ? { lines: [`waiting on the Owner's Trade release, not stuck: ${[...new Set(owner.map(p => p.repo.replace(/^bifrost-/, '')))].join(', ')}`] } : {}),
    ...(stuckOnes.length ? {} : { zero: true }),
  })
  return blockOf('ci-stuck', c, sourceText, stuckOnes.map(p => [{ text: `${p.repo} on ${p.deliverable}` }, { text: `${p.behind} behind` }]))
}

/** What the CI line waits on the Owner for: needs-owner narrowed to the line, none said as none. */
function needsOwner(spec: BriefSpec, src: BriefSources, now: number): Block {
  const b = needsOwnerBlock({ ...(src.ownerRequests ? { requests: src.ownerRequests } : {}), ...(src.ownerQuestions ? { questions: src.ownerQuestions } : {}) }, src.seats, CI_LINE, now)
  const unread = !src.ownerRequests?.ok || !src.ownerQuestions?.ok || !src.seats?.ok
  const n = b.rows.length
  const c = card('ci-needs-owner', spec, now, {
    main: { value: unread && n === 0 ? NOT_MEASURED : n === 0 ? 'none' : count(n), unit: n === 0 ? '' : n === 1 ? 'waits on you' : 'wait on you' },
    say: unread && n === 0 ? (b.empty ?? 'requests or questions not read') : n === 0 ? `nothing from ${CI_LINE} waits on you` : `oldest: ${b.rows[0][0].text}`,
    state: unread && n === 0 ? 'unmeasured' : n ? 'watch' : 'clear',
    exceptions: b.rows.slice(0, 3).map(r => ({ key: 'you', text: r[0].text, aside: r[2]?.text ?? '', href: `#brief?b=needs-owner&line=${CI_LINE}` })),
    href: `#brief?b=needs-owner&line=${CI_LINE}`, size: 's', ...(n ? {} : { zero: true }),
  })
  return { ...b, id: 'ci-needs-owner' as never, title: c.name, card: c }
}

/** The CI line's newest brief note, or why there is none (latestLineNote, the read the plan page uses). */
export type CiNote = BriefNote | { missing: string }
