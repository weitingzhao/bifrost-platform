import { type BandKind, CLASSES, CLASS_IDS } from './classes'
import type { Plug } from './host'
import { type Answer, type Read, calledIn, lateIn } from './reading'
import { type Data, type Run, type Widget, ago, dayOf, pct, plural } from './widget'
import { amount, inAmount } from './words'

/*
 * A widget that is a form and nothing else: a question, a class, a domain and the reading that answers it. The engine
 * words it and draws it by the form the reading answers in, so it goes on with no code and no release (m_01M9GN494P). It
 * claims nothing: what stands beside a number is the reading's own name and meaning, and whether it is good is said by
 * the reading, and by whoever set its goal (m_01M9GS6Z6C, m_01M9GTX57H).
 */
export type WidgetForm = {
  id: string; name: string; class: BandKind
  /** The domain it counts in, its reading's; null: none. */
  domain: string | null
  ask: string[]; /** What it answers: for whoever looks for it, and said by no page. */ answers: string
  /** The reading it shows. */
  reading: string
  /** The system's own tools that act on what it shows. */
  tools?: string[]
  /** Who put it in, where a call did. */
  by?: string
}
/** A form with the reading's own name and meaning in place of its own. */
type Shown = Omit<WidgetForm, 'answers' | 'ask'> & { means: string }

/** What each class can be shown from. */
const FROM: Record<string, readonly Answer['form'][]> = { now: ['steps', 'rows', 'events', 'number', 'series'], health: ['number', 'rows', 'series'], build: ['number', 'rows', 'steps'], debt: ['rows', 'number'], history: ['events', 'rows', 'number', 'series'] }
export const fits = (k: BandKind, f: Answer['form']): boolean => (FROM[k] ?? []).includes(f)
export const formsOf = (k: BandKind): readonly Answer['form'][] => FROM[k] ?? []
type Made = Omit<Widget, 'id' | 'kind' | 'domain' | 'name'>
type Judged = { rows: { bad?: boolean }[] }
const said = (n: number) => inAmount(n)
/** Each says itself whether something is wrong with it: only then can it be said of all of them. */
const judged = ({ rows }: Judged) => rows.every(r => r.bad !== undefined)
const unitOf = (a: Answer): string => (a.form === 'number' ? (a.of ? '%' : a.unit ?? '') : a.form === 'series' ? a.unit ?? '' : '')
const lastOf = (a: Extract<Answer, { form: 'series' }>) => [...a.points].reverse().find(p => p.value != null)
/** What its goal is held against. */
const stands = (a: Answer): number | undefined => (a.form === 'number' ? (a.of ? a.value / a.of * 100 : a.value) : a.form === 'series' ? lastOf(a)?.value ?? undefined : undefined)
/** Why a goal is none: there is nothing that would miss it; null: something would. */
export function unmissable(a: Answer): string | null {
  const { better, to } = a.goal ?? {}, unit = unitOf(a)
  if (!better || to === undefined || !(better === 'higher' ? to <= 0 : unit === '%' && to >= 100)) return null
  return `the goal of ${a.goal!.by} is ${better === 'higher' ? 'at least' : 'at most'} ${inAmount(to, unit)}, and no number misses that`
}
/** What a reading is to reach, and whether it does; null: it has no goal that says so, and is shown and not counted. */
export function aimed(a: Answer): { met: boolean; is: string; by: string } | null {
  const { by = '', better, to } = a.goal ?? {}, at = stands(a)
  if (!by.trim() || unmissable(a)) return null
  if (a.form === 'rows') return a.rows.length && judged(a) ? { met: !a.rows.some(r => r.bad), is: 'nothing wrong with any of them', by } : null
  return at === undefined || !better || typeof to !== 'number' ? null : { met: better === 'higher' ? at >= to : at <= to, is: `${better === 'higher' ? 'at least' : 'at most'} ${inAmount(to, unitOf(a))}`, by }
}
/** Not counted, for a class whose count this form does not give. */
const apart = { count: null }
/** Health: at its goal or not; with no share of it, its vote stands where the number did, so the number is said in words. */
const held = (m: ReturnType<typeof aimed>, value: string, say: string, share?: { good: number; of: number }): Partial<Made> => (!m ? { ...(share ? { share } : {}) } : { met: m.met, goal: { is: m.is, by: m.by }, ...(share ? { share } : { unit: '', ...(m.met ? {} : { wrong: say, worst: { value, note: '' } }) }) })
const ended = (t: string) => `${t.replace(/[.。]$/, '')}.`
const MAKES: { [F in Answer['form']]: (f: Shown, a: Extract<Answer, { form: F }>, now: number) => Made } = {
  number(f, a) {
    const { value, of } = a, health = f.class === 'health', m = health ? aimed(a) : null, q = of ? { value: pct(value, of), unit: `${said(value)} of ${said(of)}` } : amount(value, a.unit), plain = of ? q.unit : inAmount(value, a.unit)
    const say = m ? `${plain}; the goal is ${m.is} (${m.by}).` : health ? `${ended(f.means)} It has no goal.` : ended(f.means)
    return {
      ...q, say, ...(health ? held(m, plain, say, (of && !m) || (unitOf(a) === '%' && m && a.goal?.better === 'higher' && a.goal.to === 100) ? { good: value, of: of ?? 100 } : undefined)
        : f.class === 'build' || f.class === 'history' ? { count: of ? { n: value, of } : null } : f.class === 'debt' && !a.unit && Number.isInteger(value) ? { count: { n: value } } : apart),
      draw: of ? { as: 'share', good: value, of, was: null } : { as: 'word' },
    }
  },
  rows(f, a) {
    const each = judged(a), bad = a.rows.filter(r => r.bad), n = a.rows.length, good = n - bad.length, asideOf = (r: (typeof a.rows)[number]) => r.aside ?? (r.days != null ? plural(r.days, 'day') : '')
    // Those with something wrong first; where each says, they alone.
    const first = [...(each && bad.length ? bad : a.rows)].sort((x, y) => Number(y.bad ?? false) - Number(x.bad ?? false) || (y.days ?? 0) - (x.days ?? 0)), one = first[0]
    const list = one ? `${one.text}${asideOf(one) ? `, ${asideOf(one)}` : ''}${first.length > 1 ? `, and ${first.length - 1} more` : ''}.` : 'None.'
    const rows = [...bad, ...a.rows.filter(r => !r.bad)].map(r => ({ text: r.text, aside: asideOf(r) }))
    const base: Made = { value: said(n), unit: n === 1 ? 'row' : 'rows', say: list, rows, draw: { as: 'word' } }
    if (f.class === 'debt') { const debts = a.rows.map((r, i) => ({ id: r.id ?? String(i), domain: f.domain, days: r.days ?? null, urgent: !!r.bad, title: r.text })); return { ...base, unit: 'waiting', debts, draw: { as: 'age', debts } } }
    if (f.class === 'health') {
      const m = aimed(a), say = each && n && !bad.length ? 'Nothing is wrong with any of them.' : list
      return m ? { ...base, value: pct(good, n), unit: `${good} of ${n}`, say, ...held(m, '', say, { good, of: n }), draw: { as: 'share', good, of: n, was: null } } : { ...base, ...(each && n ? { value: said(good), unit: `of ${n}` } : {}), say: `${say} ${n > 1 ? 'They have' : 'It has'} no goal.` }
    }
    // Of rows that do not say, nothing is said: none of them is called stopped, and none done.
    if (f.class === 'now' && each) return { ...base, value: said(bad.length), unit: `stopped, of ${n}`, ...(bad.length ? { tone: 'bad' as const } : { say: n ? 'None of them is stopped.' : 'None.' }), stops: bad.map(r => ({ text: r.text, say: `${r.text} is stopped`, seconds: (r.days ?? 0) * 86_400, who: '', note: asideOf(r) })) }
    if (f.class === 'build' && each) return { ...base, value: pct(good, n), unit: `${good} of ${n}`, count: { n: good, of: n } }
    return { ...base, ...apart }
  },
  steps(f, a) {
    const runs: Run[] = a.runs.map((r, i) => ({ id: r.id ?? String(i), text: r.text, station: r.step, seconds: r.seconds ?? null, state: r.state })), stopped = runs.filter(r => r.state === 'stopped'), done = runs.filter(r => r.station === a.steps.length - 1).length
    const draw = { as: 'track' as const, stations: a.steps, runs, none: 'None now.' }
    if (f.class === 'build') return { value: said(done), unit: `of ${runs.length} at ${a.steps.at(-1)}`, say: `${done} of ${runs.length} at ${a.steps.at(-1)}.`, count: { n: done, of: runs.length }, draw }
    return {
      value: said(stopped.length), unit: 'stopped', ...(stopped.length ? { tone: 'bad' as const } : {}), say: stopped[0] ? `${stopped[0].text} has stopped at ${a.steps[stopped[0].station]}${stopped.length > 1 ? `, and ${stopped.length - 1} more` : ''}.` : runs.length ? `Nothing is stopped; ${runs.length} under way.` : 'None now.',
      stops: stopped.map(r => ({ text: r.text, seconds: r.seconds ?? 0, who: '', say: `${r.text} has stopped at ${a.steps[r.station]}`, note: `at ${a.steps[r.station]}` })), draw,
    }
  },
  series(f, a) {
    const unit = a.unit ?? '', last = lastOf(a), m = f.class === 'health' ? aimed(a) : null, q = last ? amount(last.value!, unit) : { value: '–', unit: '' }, value = last ? inAmount(last.value!, unit) : ''
    const say = last ? `${value} on ${dayOf(last.at)}${m ? `; the goal is ${m.is} (${m.by})` : f.class === 'health' ? '; it has no goal' : ''}.` : 'No day has a value yet.'
    const points = a.points.map(p => ({ label: dayOf(p.at), value: p.value }))
    return {
      ...q, say, ...(f.class === 'health' ? held(m, value, say) : apart),
      draw: last ? { as: 'trend', rows: [{ id: f.id, name: f.name, normal: m?.is ?? null, limit: m ? a.goal!.to! : null, side: a.goal?.better === 'higher' ? 'above' : 'under', points, value, out: m?.met === false }] } : { as: 'word' },
    }
  },
  events(f, a, now) {
    const es = [...a.events].sort((x, y) => Date.parse(y.at) - Date.parse(x.at)), since = (e: (typeof es)[number]) => Math.max(60, (now - Date.parse(e.at)) / 1000), bad = es.filter(e => e.bad)
    const base: Made = { value: said(es.length), unit: es.length === 1 ? 'event' : 'events', say: es[0] ? `${es[0].text}, ${ago(since(es[0]))} ago.` : 'None.', rows: es.map(e => ({ text: e.text, aside: `${ago(since(e))} ago` })), draw: { as: 'word' } }
    return f.class === 'now' && judged({ rows: es }) ? { ...base, ...(bad.length ? { tone: 'bad' as const } : {}), stops: bad.map(e => ({ text: e.text, seconds: since(e), who: '', say: e.text, note: `${ago(since(e))} ago` })) } : { ...base, ...apart }
  },
}

/** What a widget shows as it was read: up to when; and what is too old to count as it was, claiming nothing of now. */
function aged(made: Made, r: Extract<Read, { ok: true }>, now: number): Made {
  const upTo = Date.parse(r.answer.at), late = lateIn(r, now)
  if (!late) return { upTo, ...made }
  const { met: _met, share: _share, goal: _goal, tone: _tone, stops: _stops, rounds: _rounds, debts: _debts, verdicts: _verdicts, checked: _checked, wrong: _wrong, worst: _worst, ...own } = made
  return { upTo, ...own, old: true, count: null, say: `Late, ${late}. ${made.say}` }
}
/** A widget of the system's own drawn from one of its readings: of the form it answers in, what the widget shows. One
 *  that did not answer is not read, and why. */
export const shown = <F extends Answer['form']>(reading: string, form: F, make: (a: Extract<Answer, { form: F }>) => Made) => function (this: Pick<Plug, 'id' | 'class' | 'home' | 'name'>, d: Data): Widget | string | undefined {
  const r = d.readings?.get(reading)
  return !r ? undefined : !r.ok ? r.why : r.answer.form !== form ? `it answers as ${r.answer.form}, and is shown as ${form}` : { id: this.id, kind: this.class, domain: this.home, name: this.name, ...aged(make(r.answer as Extract<Answer, { form: F }>), r, d.now) }
}
/** A form as a widget plugged in. */
export const formed = (f: WidgetForm): Plug => ({
  id: f.id, name: f.name, class: f.class, home: f.domain, ask: f.ask, answers: f.answers, reading: f.reading, formed: true, ...(f.by ? { keeper: f.by } : {}), ...(f.tools?.length ? { tools: f.tools } : {}),
  make(d: Data) {
    const r = d.readings?.get(f.reading)
    if (!r) return undefined
    if (!r.ok) return r.why
    const of = r.of ?? { id: f.reading, means: '' }, name = calledIn(of), made = (MAKES[r.answer.form] as (f: Shown, a: Answer, now: number) => Made)({ ...f, name, means: of.means || name }, r.answer, d.now)
    // By another name than its reading's, the page says whose words that name is.
    const said = name.toLowerCase() === f.name.trim().toLowerCase() ? '' : ` It reads ${name}${f.by ? `; ${d.people?.get(f.by)?.name ?? f.by} put it in` : ''}.`
    return { id: f.id, kind: f.class, domain: f.domain, name: f.name, ...aged({ ...made, say: `${made.say}${said}` }, r, d.now) }
  },
})

/** The form, field by field: what each is, for whoever fills it in. */
export const FIELDS: readonly { field: string; must: boolean; is: () => string }[] = [
  { field: 'id', must: true, is: () => 'lower-case words joined by hyphens' },
  { field: 'name', must: true, is: () => 'what it is called, a few words' },
  { field: 'class', must: true, is: () => CLASSES.map(c => `${c.id} (${c.asks})`).join(', ') },
  { field: 'ask', must: true, is: () => 'a list: the questions it answers, as a person would ask them' },
  { field: 'answers', must: true, is: () => 'what it answers, in a sentence, for whoever looks for it; a page says the reading’s own words' },
  { field: 'reading', must: true, is: () => 'the reading it shows, one of those below; it counts in that one’s domain' },
  { field: 'tools', must: false, is: () => 'a list: the tools of the system’s own that act on what it shows' },
]
const text = (x: unknown) => typeof x === 'string' && !!x.trim()
/** What of a form is not filled in right, each with what to do; none: it is whole. */
export function unfilled(x: unknown): string[] {
  if (x == null || typeof x !== 'object' || Array.isArray(x)) return ['it is no form: give an object with the fields connect lists']
  const f = x as Record<string, unknown>, bad: string[] = []
  const field = (name: string, ok: boolean, do_: string) => { if (!ok) bad.push(`${name}: ${f[name] === undefined ? 'not there' : `${JSON.stringify(f[name])} will not do`}; give ${do_}`) }
  field('id', text(f.id) && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(f.id as string) && (f.id as string).length <= 40, 'lower-case words joined by hyphens, at most 40 characters')
  field('name', text(f.name), 'what it is called')
  field('class', CLASS_IDS.includes(f.class as BandKind), `one of ${CLASS_IDS.join(', ')}`)
  field('ask', Array.isArray(f.ask) && f.ask.length > 0 && f.ask.every(text), 'a list with at least one question, as a person would ask it')
  field('answers', text(f.answers), 'what it answers, in a sentence')
  field('reading', text(f.reading), 'the reading it shows')
  if (f.tools !== undefined) field('tools', Array.isArray(f.tools) && f.tools.every(text), 'a list of names')
  if (f.goal !== undefined) bad.push('goal: a widget sets none, so that none can be made up; leave it out. The goal is its reading’s own, kept where whoever set it can be looked up')
  const odd = Object.keys(f).filter(k => k !== 'goal' && k !== 'domain' && !FIELDS.some(x => x.field === k))
  if (odd.length) bad.push(`${odd.join(', ')}: no such field; leave ${odd.length === 1 ? 'it' : 'them'} out`)
  return bad
}
