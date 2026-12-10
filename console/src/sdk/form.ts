import { type BandKind, CLASSES, CLASS_IDS } from './classes'
import { DOMAINS, type Plug } from './host'
import type { Answer } from './reading'
import { type Data, type Run, type Widget, ago, dayOf, pct, plural } from './widget'

/*
 * A widget that is a form and nothing else: a question, a class, a domain and the reading that answers it. The engine
 * words it and draws it by the form the reading answers in, so it goes on with no code and no release (m_01M9GN494P).
 */
export type WidgetForm = {
  id: string; name: string; class: BandKind
  /** The domain it counts in; null: none. */
  domain: string | null
  ask: string[]; answers: string
  /** The reading it shows. */
  reading: string
  /** Health: what the number is to reach, where it is of how many, in percent. Without one it is shown and not counted. */
  goal?: { at_least?: number; at_most?: number; by?: string }
  /** The system's own tools that act on what it shows. */
  tools?: string[]
}

/** What each class can be shown from. */
const FROM: Record<string, readonly Answer['form'][]> = { now: ['steps', 'rows', 'events', 'number', 'series'], health: ['number', 'rows', 'series'], build: ['number', 'rows', 'steps'], debt: ['rows', 'number'], history: ['events', 'rows', 'number', 'series'] }
export const fits = (k: BandKind, f: Answer['form']): boolean => (FROM[k] ?? []).includes(f)
export const formsOf = (k: BandKind): readonly Answer['form'][] => FROM[k] ?? []
/** A goal in words: at least 95%. */
export const goalWords = (g: NonNullable<WidgetForm['goal']>, unit = ''): string => [g.at_least != null ? `at least ${g.at_least}${unit}` : '', g.at_most != null ? `at most ${g.at_most}${unit}` : ''].filter(Boolean).join(', ')
const reached = (g: WidgetForm['goal'], v: number) => (g ? v >= (g.at_least ?? -Infinity) && v <= (g.at_most ?? Infinity) : undefined)
/** A number's unit as it follows it. */
const after = (unit: string | undefined) => (!unit ? '' : unit === '%' ? '%' : ` ${unit}`)
const said = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 1 })

type Made = Omit<Widget, 'id' | 'kind' | 'domain' | 'name'>
/** Not counted, for a class whose count this form does not give. */
const apart = { count: null }
/** Health with no share of a goal: its vote stands where the number did, so the number is said in words. */
const voted = (met: boolean | undefined, value: string, say: string) => (met === undefined ? {} : { unit: '', ...(met ? {} : { wrong: say, worst: { value, note: '' } }) })
const MAKES: { [F in Answer['form']]: (f: WidgetForm, a: Extract<Answer, { form: F }>, now: number) => Made } = {
  number(f, a) {
    const { value, of } = a, at = of ? value / of * 100 : value, met = f.class === 'health' ? reached(f.goal, at) : undefined
    const goal = f.goal && f.class === 'health' ? `; the goal is ${goalWords(f.goal, of ? '%' : after(a.unit))}` : ''
    const plain = `${said(value)}${of ? ` of ${said(of)}` : ''}${after(a.unit)}`, say = goal ? `${plain}${goal}.` : `${f.answers.replace(/[.。]$/, '')}.`
    return {
      value: of ? pct(value, of) : said(value), unit: of ? `${said(value)} of ${said(of)}` : a.unit ?? '', say, ...(of ? {} : voted(met, plain, say)),
      ...(f.class === 'health' ? { met, ...(of && met !== undefined ? { share: { good: value, of } } : {}) } : f.class === 'build' || f.class === 'history' ? { count: of ? { n: value, of } : null } : f.class === 'debt' ? { count: { n: value } } : apart),
      draw: of ? { as: 'share', good: value, of, was: null } : { as: 'word' },
    }
  },
  rows(f, a) {
    const bad = a.rows.filter(r => r.bad), n = a.rows.length, asideOf = (r: (typeof a.rows)[number]) => r.aside ?? (r.days != null ? plural(r.days, 'day') : '')
    const first = [...(bad.length ? bad : a.rows)].sort((x, y) => (y.days ?? 0) - (x.days ?? 0)), one = first[0]
    const say = one ? `${one.text}${asideOf(one) ? `, ${asideOf(one)}` : ''}${first.length > 1 ? `, and ${first.length - 1} more` : ''}.` : 'None.'
    const rows = [...bad, ...a.rows.filter(r => !r.bad)].map(r => ({ text: r.text, aside: asideOf(r) }))
    const base: Made = { value: said(n), unit: '', say, rows, draw: { as: 'word' } }
    if (f.class === 'debt') { const debts = a.rows.map((r, i) => ({ id: r.id ?? String(i), domain: f.domain, days: r.days ?? null, urgent: !!r.bad, title: r.text })); return { ...base, unit: 'waiting', debts, draw: { as: 'age', debts } } }
    if (f.class === 'health') return { ...base, value: pct(n - bad.length, n), unit: `${n - bad.length} of ${n}`, met: f.goal ? reached(f.goal, n ? (n - bad.length) / n * 100 : 100) : undefined, ...(f.goal && n ? { share: { good: n - bad.length, of: n } } : {}), ...(bad.length ? {} : { say: n ? 'Nothing is wrong with any of them.' : 'None.' }), draw: n ? { as: 'share', good: n - bad.length, of: n, was: null } : { as: 'word' } }
    if (f.class === 'now') return { ...base, value: said(bad.length), unit: `stopped, of ${n}`, ...(bad.length ? { tone: 'bad' as const } : { say: n ? 'None of them is stopped.' : 'None.' }), stops: bad.map(r => ({ text: r.text, say: `${r.text} is stopped`, seconds: (r.days ?? 0) * 86_400, who: '', note: asideOf(r) })) }
    if (f.class === 'build') return { ...base, value: pct(n - bad.length, n), unit: `${n - bad.length} of ${n}`, count: { n: n - bad.length, of: n } }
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
    const unit = after(a.unit), last = [...a.points].reverse().find(p => p.value != null), met = f.class === 'health' && last ? reached(f.goal, last.value!) : undefined
    const limit = f.goal?.at_most ?? f.goal?.at_least ?? null
    const say = last ? `${said(last.value!)}${unit} on ${dayOf(last.at)}${f.goal && f.class === 'health' ? `; the goal is ${goalWords(f.goal, unit)}` : ''}.` : 'No day has a value yet.'
    const points = a.points.map(p => ({ label: dayOf(p.at), value: p.value }))
    return {
      value: last ? said(last.value!) : '–', unit: a.unit ?? '', say, ...voted(met, last ? `${said(last.value!)}${unit}` : '', say),
      ...(f.class === 'health' ? { met } : apart),
      draw: last ? { as: 'trend', rows: [{ id: f.id, name: f.name, normal: f.goal ? goalWords(f.goal, unit) : null, limit, side: f.goal?.at_least != null ? 'above' : 'under', points, value: `${said(last.value!)}${unit}`, out: met === false }] } : { as: 'word' },
    }
  },
  events(f, a, now) {
    const es = [...a.events].sort((x, y) => Date.parse(y.at) - Date.parse(x.at)), since = (e: (typeof es)[number]) => Math.max(60, (now - Date.parse(e.at)) / 1000), bad = es.filter(e => e.bad)
    const base: Made = { value: said(es.length), unit: es.length === 1 ? 'event' : 'events', say: es[0] ? `${es[0].text}, ${ago(since(es[0]))} ago.` : 'None.', rows: es.map(e => ({ text: e.text, aside: `${ago(since(e))} ago` })), draw: { as: 'word' } }
    return f.class === 'now' ? { ...base, ...(bad.length ? { tone: 'bad' as const } : {}), stops: bad.map(e => ({ text: e.text, seconds: since(e), who: '', say: e.text, note: `${ago(since(e))} ago` })) } : { ...base, ...apart }
  },
}

/** A form as a widget plugged in. */
export const formed = (f: WidgetForm): Plug => ({
  id: f.id, name: f.name, class: f.class, home: f.domain, ask: f.ask, answers: f.answers, reading: f.reading, formed: true, ...(f.tools?.length ? { tools: f.tools } : {}),
  ...(f.goal ? { goal: goalWords(f.goal), goal_by: f.goal.by } : {}),
  make(d: Data) {
    const r = d.readings?.get(f.reading)
    if (!r) return undefined
    if (!r.ok) return r.why
    return { id: f.id, kind: f.class, domain: f.domain, name: f.name, ...(MAKES[r.answer.form] as (f: WidgetForm, a: Answer, now: number) => Made)(f, r.answer, d.now) }
  },
})

/** The form, field by field: what each is, for whoever fills it in. */
export const FIELDS: readonly { field: string; must: boolean; is: () => string }[] = [
  { field: 'id', must: true, is: () => 'lower-case words joined by hyphens' },
  { field: 'name', must: true, is: () => 'what it is called, a few words' },
  { field: 'class', must: true, is: () => CLASSES.map(c => `${c.id} (${c.asks})`).join(', ') },
  { field: 'domain', must: true, is: () => `${DOMAINS.map(d => d.id).join(', ')}, or null for none of them` },
  { field: 'ask', must: true, is: () => 'a list: the questions it answers, as a person would ask them' },
  { field: 'answers', must: true, is: () => 'what it answers, in a sentence' },
  { field: 'reading', must: true, is: () => 'the reading it shows, one of those below' },
  { field: 'goal', must: false, is: () => 'for health, what the number is to reach: {"at_least": 95, "by": "who said so"} or {"at_most": 10}; of so many, in percent (of rows, those with nothing wrong). Without one it is shown and not counted' },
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
  field('domain', f.domain === null || DOMAINS.some(d => d.id === f.domain), `one of ${DOMAINS.map(d => d.id).join(', ')}, or null`)
  field('ask', Array.isArray(f.ask) && f.ask.length > 0 && f.ask.every(text), 'a list with at least one question, as a person would ask it')
  field('answers', text(f.answers), 'what it answers, in a sentence')
  field('reading', text(f.reading), 'the reading it shows')
  if (f.goal !== undefined) { const g = f.goal as WidgetForm['goal']; field('goal', !!g && typeof g === 'object' && [g.at_least, g.at_most].some(v => typeof v === 'number') && [g.at_least, g.at_most].every(v => v === undefined || typeof v === 'number'), '{"at_least": a number} or {"at_most": a number}') }
  if (f.tools !== undefined) field('tools', Array.isArray(f.tools) && f.tools.every(text), 'a list of names')
  const odd = Object.keys(f).filter(k => !FIELDS.some(x => x.field === k))
  if (odd.length) bad.push(`${odd.join(', ')}: no such field; leave ${odd.length === 1 ? 'it' : 'them'} out`)
  return bad
}
