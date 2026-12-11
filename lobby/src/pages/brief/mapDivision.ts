/*
 * The division (map-division, the map's page, 12-09): is the system cut into domains well, and did the last change make
 * it better. The same two answers the map keeps: its standards (GET /catalog/capabilities standard[], each now against
 * its aim) and each domain's size and cohesion as the map judges them (GET /catalog/status?parts=shape). What moved comes
 * first: a standard's steps and a domain's size before its last change, both as the map keeps them (0-2-catalog,
 * m_01M9E02Z). A map that keeps no earlier value yet says so; nothing is remembered or worked out here.
 */
import { type Block, type BriefSources, type Cell, type Read, muted } from './briefCells'
import { type Capabilities, type CapPart, type CapShape, type CapShapeDomain, type CapStandard, type CapTest, shapeCell } from './capabilityBlocks'
import { type CardGauge, gaugeMain } from './cards/cardTypes'
import type { FaceRow, MapCard, MapFace } from './mapFace'
import { type ProgressDay, wasOf } from './mapProgress'
import { CT_DAY } from './briefKit'
import { REGISTERED_DOMAINS, UI_BLOCKS } from './blockRegistry'
import type { HandedTask, TaskList } from './handedOut'
import type { OverlapTotals } from '@/domains/foundation/catalog/api/domainStatus'
import { addressOf } from './engineReads'

/** Whether the borders are kept: what the sessions of the last 7 days changed in other domains. */
export const OVERLAP_PATH = addressOf({ group: 'catalog', name: 'overlap', params: {} })
/** A session that changed files of a domain not its seat's, and which domains. */
export type Crossing = { session: string; seat?: string; domains?: string[]; out_of_domain_files: number; touched?: { domain: string; files: number; samples?: string[] }[] }
/** A Chicago day of the window, the first and the last not whole: the files the lines changed, and those in other domains. */
export type OverlapDay = { day: string; files: number; out_of_domain_files: number }
export type Overlap = OverlapTotals & { crossings: Crossing[]; days: OverlapDay[] }
export function overlapOf(body: unknown): Overlap {
  const b = body as { totals?: OverlapTotals; sessions?: Crossing[]; days?: OverlapDay[] } | null
  if (!b?.totals || b.totals.sessions == null) throw new Error('session overlap: the answer has no totals')
  return { ...b.totals, days: b.days ?? [], crossings: (b.sessions ?? []).filter(x => x.out_of_domain_files > 0).sort((p, q) => q.out_of_domain_files - p.out_of_domain_files) }
}
const stillCounting = (o: OverlapTotals) => (o.commits_unread > 0 ? `${o.commits_unread} of ${o.commits} commits not read yet` : '')

/** The seat that hands out what falls short (its registry params.desk). */
export const DIVISION_DESK = String(UI_BLOCKS.find(b => b.id === 'map-division')?.params?.desk ?? '')

export const DIVISION_COLUMNS = ['What', 'Now', 'Before', 'Aim', 'Handed out', 'Gap']
export const DIVISION_COLS: Block['cols'] = [{ width: '29%', narrow: '40%', role: 'text', wrap: 'normal' }, { width: '14%', narrow: '22%', role: 'text', wrap: 'normal' }, { width: '13%', narrow: '18%', role: 'text', wrap: 'normal' }, { width: '7%', hideNarrow: true }, { width: '12%', narrow: '20%', role: 'text', wrap: 'normal' }, { width: '25%', role: 'text', wrap: 'normal', hideNarrow: true }]
/** How long a change stays at the top. */
const MOVED_DAYS = 14

type Measured = CapStandard & { value: number }
const day = (iso: string) => CT_DAY.format(new Date(iso))
const isRead = (x: CapStandard): x is Measured => x.measured && x.value != null
/** Where it stood when the days shown began: what its first change in them moved from, so a small later change does
 *  not hide the big one before it. Undefined: it has not moved in them. */
export const movedFrom = <T extends { at: string }>(steps: T[] | null | undefined, now: number, days = MOVED_DAYS): T | undefined =>
  steps?.find(s => now - Date.parse(s.at) <= days * 86_400_000)
/** The standard's number against what it was counted over: "25 of 46"; what they are goes beneath. A percentage stands
 *  alone. */
const nowText = (x: Measured) => (x.target === 0 && x.of != null ? `${x.value} of ${x.of}` : String(x.value))

/** The letters handed out on a standard: those whose one line names it (地图 S16：…). Closed ones never delivered say
 *  nothing of the work. */
const CLOSED = ['cancelled', 'withdrawn', 'expired']
export const lettersOn = (tasks: TaskList | null, id?: string): HandedTask[] =>
  (tasks?.tasks ?? []).filter(x => !CLOSED.includes(x.state) && (x.summary.match(/\bS\d+\b/g) ?? []).some(s => (id ? s === id : true)) && x.summary.startsWith('地图 '))
const isBack = (x: HandedTask) => x.state === 'delivered' || x.state === 'accepted'
function handedCell(x: CapStandard, tasks: Read<TaskList> | undefined): Cell {
  if (!tasks?.ok) return muted('–', tasks ? `letters not read: ${tasks.reason}` : 'letters not read')
  const ls = lettersOn(tasks.data, x.id)
  if (!ls.length) return isRead(x) && x.value > x.target ? { text: 'not handed out', tone: 'down' } : muted('–')
  const late = ls.filter(l => l.overdue && !isBack(l)).length
  return { text: `${ls.filter(isBack).length} of ${ls.length} back`, ...(late ? { sub: `${late} overdue`, tone: 'down' as const } : {}), title: ls.map(l => `${l.state}: ${l.summary}`).join('\n') }
}
const pkgs = (n: number, percent?: number) => `${n} pkg${n === 1 ? '' : 's'}${percent != null ? ` (${percent}%)` : ''}`
const percent = (share?: number) => (share == null ? undefined : Math.round(share * 100))

export type Division = { standards: CapStandard[]; short: Measured[]; met: Measured[]; unmeasured: CapStandard[]; domains: CapShapeDomain[] }
export function divisionOf(standards: CapStandard[], shape: Read<CapShape> | undefined): Division {
  const read = standards.filter(isRead)
  const domains = shape?.ok && shape.data.measured ? [...shape.data.domains].sort((a, b) => b.packages - a.packages) : []
  return {
    standards, domains,
    short: read.filter(x => x.value > x.target), met: read.filter(x => x.value <= x.target), unmeasured: standards.filter(x => !isRead(x)),
  }
}

/** Better, worse or the same, by the number's own direction (every standard counts what is wrong). */
const turn = (from: number, to: number): Pick<Cell, 'tone'> => (to < from ? { tone: 'up' } : to > from ? { tone: 'down' } : {})

function beforeCell(x: CapStandard, now: number): Cell {
  const s = movedFrom(x.steps, now)
  if (s) return { text: String(s.from), sub: `until ${day(s.at)}`, ...(s.commit ? { title: `new value first read at main ${s.commit.slice(0, 9)}` } : {}), ...(isRead(x) ? turn(s.from, x.value) : {}) }
  return muted('–', x.steps === undefined ? 'the map keeps no earlier value yet' : `has not moved in ${MOVED_DAYS} days`)
}
/** The map's why without the field path it read it from (status.shape verdict big: …): the path says nothing to a reader,
 *  and a why that is only a path is no why. */
function whyCell(x: CapStandard): Cell {
  const raw = x.why ?? ''
  const [, back, rest] = /^(stepped back from \d+)?(?:: )?(.*)$/s.exec(raw) ?? [undefined, undefined, raw]
  const said = (rest ?? '').replace(/^(?:status\.shape|table_uses|domains\[\]\.\w+|lines\[\]\.[\w.]+|gaps\.[\w.]+|prefix_spread|tools\.json [\w.]+|status\.references)[^:]*(?:: ?|$)/, '').trim()
  const text = [back, /^0 of (?:them|these)\b[^:]*:?\s*$/.test(said) ? '' : said].filter(t => t).join(' · ')
  return muted(text || '–')
}
/** Whose tables the others' SQL is on, the most first: where one read opened would clear the most. */
function usesCell(x: CapStandard, uses: Capabilities['table_uses']): Cell | null {
  if (x.id !== 'S12' || !uses?.length) return null
  const by = new Map<string, number>()
  for (const u of uses) by.set(u.owner, (by.get(u.owner) ?? 0) + 1)
  const writes = uses.filter(u => u.writes?.length)
  return muted([`on tables of ${[...by].sort((p, q) => q[1] - p[1]).map(([d, n]) => `${d} ${n}`).join(', ')}`, writes.length ? `${writes.length} write` : ''].filter(t => t).join(' · '), uses.map(u => `${u.domain} uses ${u.table} (${u.owner}${u.writes?.length ? ', written' : ''})`).join('\n'))
}
function standardRow(x: CapStandard, now: number, tasks: Read<TaskList> | undefined, uses?: Capabilities['table_uses']): Cell[] {
  return [
    { text: x.title, sub: x.id },
    isRead(x) ? { text: nowText(x), ...(x.of_what ? { sub: x.of_what } : {}), ...(x.value > x.target ? { tone: 'down' as const } : { tone: 'up' as const }) } : muted('not measured', x.why),
    beforeCell(x, now),
    { text: x.target === 0 ? '0' : `≤ ${x.target}` },
    handedCell(x, tasks),
    usesCell(x, uses) ?? whyCell(x),
  ]
}
/** Links straight into another domain's code; none means it reaches the others only through contracts, which says
 *  nothing of how well it holds together (0-2-catalog, 12-09). */
function linksText(x: CapShapeDomain): string {
  if (x.packages === 0) return 'no Go code of its own here'
  const links = x.imports_out == null ? '' : x.imports_out === 0 ? 'reaches other domains only through contracts' : `${x.imports_out} direct link${x.imports_out === 1 ? '' : 's'} to other domains' code`
  const verdict = x.verdict === 'big' ? 'too big' : x.verdict === 'ok' ? '' : x.verdict ?? ''
  return [verdict, links].filter(t => t).join(' · ') || '–'
}
function domainRow(x: CapShapeDomain, shape: Read<CapShape>, now: number): Cell[] {
  const c = shapeCell(shape, x)
  const s = movedFrom(x.steps, now)
  return [
    { text: x.id, href: '#brief?b=line-capabilities&scope=domains' },
    { text: c.text, ...(c.tone ? { tone: c.tone } : {}), ...(c.title ? { title: c.title } : {}) },
    s ? { text: pkgs(s.from.packages, s.from.package_share), sub: `until ${day(s.at)}${s.from.verdict === 'big' ? ', too big' : ''}`, ...(s.commit ? { title: `new value first read at main ${s.commit.slice(0, 9)}` } : {}) } : muted('–', x.steps === undefined ? 'the map keeps no earlier size yet' : `has not changed in ${MOVED_DAYS} days`),
    muted('–'), muted('–'),
    { text: linksText(x), ...(c.tone ? { tone: c.tone } : { tone: 'muted' as const }), ...(c.sub ? { title: c.sub } : {}) },
  ]
}

/** One block inside a domain, under its row: files, since its code is not the platform's Go packages. */
function partRow(p: CapPart): Cell[] {
  return [
    { text: `${p.domain} › ${p.name}`, ...(p.repositories?.length ? { sub: p.repositories.map(r => r.repo).join(', ') } : {}) },
    p.files == null ? muted(p.id ? 'files not measured' : '–') : { text: `${p.files} files` },
    muted('–'), muted('–'), muted('–'),
    muted([p.seat ? `held by ${p.seat}` : p.id ? 'no line of its own yet' : '', p.workloads == null ? 'workloads not measured' : `${p.workloads} workload${p.workloads === 1 ? '' : 's'}`, p.id && !p.inside ? 'not read inside' : ''].filter(t => t).join(' · ')),
  ]
}

/** What a domain cut as designed looks like (the Owner, 12-09: a standard first, then the gap): the tests the map judges
 *  each domain by (GET /catalog/capabilities domains[].tests, m_01M9E5RA), each with the standard that counts it over
 *  all of them. This view only words them. */
export const DOMAIN_TESTS = [
  { key: 'about', ids: ['S16'], word: 'undescribed', rule: 'it says what it is (S16)' },
  { key: 'line', ids: ['S18'], word: 'shared by 2+ lines', rule: 'no part of it has two lines holding it (S18)' },
  { key: 'size', ids: ['S9', 'S10', 'S14'], word: 'the wrong size', rule: 'it is not too big, too small or loose (S9, S10)' },
  { key: 'links', ids: ['S11'], word: 'linked outside contracts', rule: 'it reaches other domains only through registered links (S11)' },
  { key: 'tables', ids: ['S12'], word: 'on others\' tables', rule: 'its SQL uses only its own tables (S12)' },
  { key: 'files', ids: ['S19'], word: 'sharing files', rule: 'every file of it is its own (S19)' },
]
export type TestedDomain = { id: string; shape: CapShapeDomain | undefined; tests: CapTest[]; met: number; of: number; missed: CapTest[]; gaps: string[]; unknown: string[]; bare: string[] }
export function testedDomains(c: Capabilities, shape: Read<CapShape> | undefined): TestedDomain[] {
  const shapes = new Map(shape?.ok && shape.data.measured ? shape.data.domains.map(x => [x.id, x]) : [])
  return (c.domains ?? []).flatMap(({ id, tests }) => {
    if (!tests?.length) return []
    const on = tests.filter(q => !q.na)
    const missed = on.filter(q => q.met === false)
    const na = (key: string) => tests.some(q => q.key === key && q.na)
    return [{
      id, shape: shapes.get(id), tests: on, met: on.filter(q => q.met === true).length, of: on.length, missed, gaps: missed.map(q => q.gap || q.key),
      unknown: on.filter(q => q.met == null).map(q => q.key),
      bare: [...(na('line') ? ['no line sits it'] : []), ...(na('size') ? ['no Go code to judge'] : [])],
    }]
  }).sort((p, q) => q.gaps.length - p.gaps.length || q.unknown.length - p.unknown.length || (q.shape?.packages ?? 0) - (p.shape?.packages ?? 0))
}
const asPlanned = (x: TestedDomain) => x.met === x.of
/** The letters that name the domain and a standard it fails, and the failed tests none of them names: a letter on one gap
 *  never covers for another. */
function handedOn(x: TestedDomain, tasks: Read<TaskList> | undefined): Cell {
  if (!tasks?.ok) return muted('–', tasks ? `letters not read: ${tasks.reason}` : 'letters not read')
  if (!x.missed.length) return muted('–')
  const says = (l: HandedTask, w: string) => new RegExp(`\\b${w}\\b`).test(l.summary)
  const named = lettersOn(tasks.data).filter(l => says(l, x.id))
  const on = x.missed.map(q => ({ key: q.key, ls: named.filter(l => (DOMAIN_TESTS.find(d => d.key === q.key)?.ids ?? []).some(id => says(l, id))) }))
  const ls = [...new Set(on.flatMap(q => q.ls))]
  const none = on.filter(q => !q.ls.length).map(q => q.key)
  if (!ls.length) return { text: 'not handed out', tone: 'down' }
  return { text: [`${ls.filter(isBack).length} of ${ls.length} back`, ...(none.length ? [`not out: ${none.join(', ')}`] : [])].join(' · '), ...(none.length ? { tone: 'down' as const } : {}), title: ls.map(l => `${l.state}: ${l.summary}`).join('\n') }
}
/** Where the lobby shows one of the map's domains: under its own name, under another's, or nowhere. */
function lobbyOf(id: string): string {
  const d = REGISTERED_DOMAINS.find(x => x.map?.includes(id))
  return !d ? 'not in the Lobby' : d.name.toLowerCase() === id ? '' : `${d.name} in the Lobby`
}
function testedRow(x: TestedDomain, now: number, tasks: Read<TaskList> | undefined): Cell[] {
  const s = movedFrom(x.shape?.steps, now)
  const unknown = x.unknown.length ? `not known: ${x.unknown.join(', ')}` : ''
  return [
    { text: x.id, href: '#brief?b=line-capabilities&scope=domains', ...(lobbyOf(x.id) ? { sub: lobbyOf(x.id) } : {}) },
    { text: `${x.met} of ${x.of}`, tone: asPlanned(x) ? 'up' : x.gaps.length ? 'down' : 'muted', ...(x.shape ? { sub: pkgs(x.shape.packages, percent(x.shape.package_share)) } : {}) },
    s ? { text: pkgs(s.from.packages, s.from.package_share), sub: `until ${day(s.at)}` } : muted('–', x.shape?.steps === undefined ? 'the map keeps no earlier size yet' : `has not changed in ${MOVED_DAYS} days`),
    { text: `${x.of} of ${x.of}` },
    handedOn(x, tasks),
    { text: [...x.gaps, unknown, ...x.bare].filter(q => q).join(' · ') || 'as designed', ...(x.gaps.length ? {} : { tone: 'muted' as const }) },
  ]
}

/** What changed in the last days: each standard that moved and each domain whose size did, what it was and is. */
export function changedRows(src: BriefSources, now: number, days: number): Cell[][] {
  const shape = src.capShape, standards = src.capabilities?.ok ? src.capabilities.data.standard ?? [] : []
  return [
    ...standards.filter(x => movedFrom(x.steps, now, days)).map(x => standardRow(x, now, src.divisionTasks)),
    ...(shape?.ok && shape.data.measured ? shape.data.domains.filter(x => movedFrom(x.steps, now, days)).map(x => domainRow(x, shape, now)) : []),
  ]
}
/** The six tests in words, for the widget's rows. */
const TEST_SAYS: Record<string, string> = { about: 'Says what it is', line: 'Held by one line', size: 'The right size', links: 'Linked by contract', tables: 'On its own tables', files: 'On its own files' }
const list = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`)
/** Whose tables the domains on others' tables are on, the owner with the most first: a few causes, and not a fault a domain. */
export function tableCauses(uses: Capabilities['table_uses']): { owner: string; domains: string[]; tables: string[] }[] {
  const by = new Map<string, { owner: string; domains: string[]; tables: string[] }>()
  for (const u of uses ?? []) {
    const c = by.get(u.owner) ?? { owner: u.owner, domains: [], tables: [] }, table = u.table.replace(/^.*\./, '')
    if (!c.domains.includes(u.domain)) c.domains.push(u.domain)
    if (!c.tables.includes(table)) c.tables.push(table)
    by.set(u.owner, c)
  }
  return [...by.values()].sort((a, b) => b.domains.length - a.domains.length)
}
const causeSays = (c: ReturnType<typeof tableCauses>[number]) => `${c.domains.length > 1 ? `${c.domains.length} domains read` : `${c.domains[0]} reads`} ${c.owner}${c.owner.endsWith('s') ? "'" : "'s"} ${list(c.tables)}`
/** Do the lines keep to the domains: the map's S21 turned round (it counts the files changed in another domain, in
 *  percent, and its aim), and the last two days. Not one of the six tests, which say how the domains are cut. */
export const KEPT = 'S21'
const inOwn = (d: OverlapDay) => `${Math.floor(((d.files - d.out_of_domain_files) / d.files) * 100)}%`
const keptSays = (x: Measured) => `${100 - x.value}% of the files changed in 7 days, aim ${100 - x.target}%`
function keptFace(x: CapStandard | undefined, days: OverlapDay[]): FaceRow[] {
  if (!x) return []
  const of = { text: 'Agents keep to it', title: 'The files agents changed that belong to their own line\'s domain. Files that many lines have to edit are not counted as outside.' }
  if (!isRead(x)) return [{ ...of, aside: '–', note: ['Not measured', x.why].filter(t => t).join(': ') }]
  const last = days.filter(d => d.files > 0).slice(-2).reverse().map(d => `${d.day.slice(5)} ${inOwn(d)}`)
  return [{
    ...of, aside: `${100 - x.value}%`, share: (100 - x.value) / 100, bad: x.value > x.target,
    note: [`Files changed in the agent's own domain, 7 days, aim ${100 - x.target}%`, ...last].join(' · ') + '. Not counted above',
  }]
}
/** A row a test, a mark a domain, the test most fail first. */
function divisionFace(tested: TestedDomain[], uses: Capabilities['table_uses'], kept: FaceRow[]): MapFace {
  const rows = DOMAIN_TESTS.map((x): FaceRow & { fails: number } => {
    const marks = tested.flatMap(t => { const q = t.tests.find(y => y.key === x.key); return q ? [{ name: t.id, met: q.met }] : [] })
    const fails = marks.filter(m => m.met === false), good = marks.filter(m => m.met).length
    return { text: TEST_SAYS[x.key] ?? x.key, aside: `${good} of ${marks.length}`, marks: [...fails, ...marks.filter(m => m.met == null), ...marks.filter(m => m.met)], title: x.rule, fails: fails.length, ...(fails.length ? { bad: true, note: x.key === 'tables' && uses?.length ? tableCauses(uses).map(causeSays).join(' · ') : fails.map(m => m.name).join(', ') } : {}) }
  })
  return { rows: [...kept, ...rows.sort((a, b) => b.fails - a.fails).map(({ fails: _, ...r }) => r)] }
}

export function divisionBlock(base: Pick<Block, 'id' | 'title'> & { href: string; scope: string }, src: BriefSources, now: number, unread: (b: Block, reason: string) => Block): Block {
  const { href, scope, ...head } = base
  const b0: Block = {
    ...head, columns: DIVISION_COLUMNS, cols: DIVISION_COLS, rows: [], wide: true, wholeInText: true, nameSubInText: true,
    lead: `Is each domain cut as designed, and how far is it. A domain is as designed when it passes every one of ${DOMAIN_TESTS.length} tests: ${DOMAIN_TESTS.map(x => x.rule).join('; ')}.`,
    source: 'the map\'s standards (GET /api/v1/catalog/capabilities) · each domain\'s size and links (GET /api/v1/catalog/status) · the letters handed out on it (GET /api/v1/agentrt/tasks)',
    rules: ['Each standard counts one kind of wrong and aims at the number under Aim; 0 of N means the map looked at N and saw none. Verdicts and standards are 0-2-catalog\'s; this view works none out.', 'A test with nothing to look at (a domain with no Go code, or no line) is left out of that domain\'s count.', 'Handed out: the letters sent to the lines that own it, and how many came back (delivered or accepted); not out names the failed tests no letter is about; whether it is fixed is what Now says.'],
  }
  const c = src.capabilities
  if (!c?.ok) { const reason = !c ? 'capabilities not read' : `capabilities: ${c.reason}`; return unread({ ...b0, empty: reason }, reason) }
  const standards = c.data.standard
  if (!standards?.length) return unread({ ...b0, empty: 'the map serves no standards yet' }, 'the map serves no standards yet')
  const shape = src.capShape
  const d = divisionOf(standards, shape)
  const inside = src.capParts
  const parts = inside?.ok ? inside.data : []
  const tested = testedDomains(c.data, shape)
  if (!tested.length) return unread({ ...b0, empty: 'the map serves no test of any domain' }, 'the map serves no test of any domain')
  const good = tested.filter(asPlanned)
  const shapeWhy = !shape ? 'sizes not read' : !shape.ok ? `sizes not read: ${shape.reason}` : !shape.data.measured ? `sizes not measured: ${shape.data.why ?? 'no reason served'}` : ''
  const kept = src.overlap, days = kept?.ok ? kept.data.days : [], s21 = d.standards.find(x => x.id === KEPT), kept21 = s21 && isRead(s21) ? s21 : null
  const keptRows: Cell[][] = kept?.ok
    ? [
      ...[...days].reverse().filter(x => x.files > 0).map((x): Cell[] => [{ text: x.day, sub: 'files changed in the line\'s own domain' }, { text: inOwn(x) }, muted('–'), muted('–'), muted('–'), muted(`${x.out_of_domain_files} of ${x.files} files in other domains`)]),
      [{ text: 'sessions that changed another domain\'s files' }, { text: `${kept.data.sessions_crossing} of ${kept.data.sessions}`, sub: 'sessions, 7 days' }, muted('–'), muted('–', 'recorded only: the map sets no aim for it'), muted('–'), muted([`${kept.data.out_of_domain_files} files`, stillCounting(kept.data), kept.data.sessions_unseated ? `${kept.data.sessions_unseated} with no seat not judged` : ''].filter(t => t).join(' · '))],
      ...kept.data.crossings.map((x): Cell[] => [
        { text: x.seat ?? x.session, ...(x.domains?.length ? { sub: `its own: ${x.domains.join(', ')}` } : {}) },
        { text: `${x.out_of_domain_files} files` }, muted('–'), muted('–'), muted('–'),
        { text: (x.touched ?? []).map(t => `${t.domain} ${t.files}`).join(' · ') || '–', title: (x.touched ?? []).flatMap(t => t.samples ?? []).join('\n') },
      ]),
    ]
    : [[{ text: 'sessions that changed another domain\'s files' }, muted('not read', kept ? kept.reason : undefined), muted('–'), muted('–'), muted('–'), muted('–')]]
  const rows: Cell[][] = [
    [{ text: 'Each domain against the design', head: true, sub: [`${good.length} of ${tested.length} as designed`, shapeWhy].filter(x => x).join(' · ') }],
    ...tested.flatMap(x => [testedRow(x, now, src.divisionTasks), ...parts.filter(p => p.domain === x.id).map(partRow)]),
    [{ text: 'Whether the borders are kept', head: true, sub: kept21 ? keptSays(kept21) : 'who worked outside their own domain' }],
    ...keptRows,
    [{ text: 'Over all domains, falls short', head: true, sub: `${d.short.length} of ${d.standards.length} standards` }],
    ...d.short.map(x => standardRow(x, now, src.divisionTasks, c.data.table_uses)),
    ...(d.unmeasured.length ? [[{ text: 'Not measured', head: true, sub: `${d.unmeasured.length} of ${d.standards.length} standards` }] as Cell[], ...d.unmeasured.map(x => standardRow(x, now, src.divisionTasks))] : []),
    [{ text: 'Over all domains, meets the aim', head: true, sub: `${d.met.length} of ${d.standards.length} standards` }],
    ...d.met.map(x => standardRow(x, now, src.divisionTasks)),
  ]
  // The bar is the fourteen domains by how many tests each fails; a name is on hover and in the rows.
  const by = [
    { key: 'done' as const, label: 'as designed', of: good },
    { key: 'idle' as const, label: 'one test short', of: tested.filter(x => x.of - x.met === 1) },
    { key: 'you' as const, label: 'two or more short', of: tested.filter(x => x.of - x.met > 1) },
  ]
  const bar = by.filter(x => x.of.length).map(x => ({ key: x.key, label: x.label, value: x.of.length, title: x.of.map(t => t.id).join(', '), href }))
  const gauge: CardGauge = { good: tested.reduce((n, x) => n + x.met, 0), of: tested.reduce((n, x) => n + x.of, 0), what: 'tests passed' }
  gauge.was = wasOf(src.mapStatus?.ok ? (src.mapStatus.data as { progress?: ProgressDay[] }).progress : undefined, 'domain_tests', gauge, true)
  const top = tableCauses(c.data.table_uses)[0]
  const say = [
    `${good.length} of ${tested.length} domains as designed`,
    ...DOMAIN_TESTS.flatMap(x => { const n = tested.filter(q => q.tests.some(y => y.key === x.key && y.met === false)).length; return n ? [`${n} ${x.word}${x.key === 'tables' && top && top.domains.length > 1 ? ` (${top.domains.length} on ${top.owner}${top.owner.endsWith('s') ? "'" : "'s"})` : ''}`] : [] }),
    ...(kept21 ? [`agents kept to their domain for ${keptSays(kept21)}`] : []),
  ].join(' · ') || 'every domain as designed'
  const card: MapCard = {
    id: head.id, name: head.title, scope, at: new Date(now).toISOString(), every: '60 s', href, source: 'system', size: 'm', fit: true,
    main: gaugeMain(gauge), gauge,
    say, ...(kept?.ok ? { side: [`${kept.data.sessions_crossing} of ${kept.data.sessions} sessions changed another domain's files in 7 days${kept.data.commits_unread ? ', still counting' : ''}`] } : {}), chart: bar.length ? { kind: 'segments', parts: bar } : null,
    state: good.length < tested.length || d.short.length ? 'watch' : 'clear',
    exceptions: tested.filter(x => x.gaps.length).slice(0, 3).map(x => ({ key: 'waiting' as const, text: `${x.id}: ${x.met} of ${x.of}`, aside: x.gaps.join(' · '), href })),
    ...(d.domains.length ? {} : { notMeasured: ['each domain\'s size'] }), mapFace: divisionFace(tested, c.data.table_uses, keptFace(s21, days)),
  }
  return { ...b0, rows, notes: ['A domain outside the platform\'s Go packages (pages, other repositories) shows as 0 packages: its size is not counted here.', ...(inside?.ok ? [] : [`The applications inside payload: not read${inside && !inside.ok ? ` (${inside.reason})` : ''}.`])], card }
}
