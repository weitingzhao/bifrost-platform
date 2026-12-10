import { CLASS_BY_ID } from '../classes'
import { FIELDS, type WidgetForm, aimed, fits, formed, formsOf, unfilled, unmissable } from '../form'
import { DOMAINS, type Host, PLUGS, PLUG_BY_ID, start } from '../host'
import { type Answer, type Read, type Reading, calledIn, readOf } from '../reading'
import { countOf, refusal, ruled } from '../scopeClasses'
import { widgetsOf } from '../scopeWidgets'
import { toldAll, wordsOf } from '../told'
import { trustIn } from '../trustPage'
import { type Data, type Widget, nameOf, plural } from '../widget'
import { type Ask, type System, type Told, lineOf, pieces, pointedBy } from './carry.ts'

/*
 * What an agent does with the widgets of a system, each by one call: connect says what this is; try makes a change in a
 * room of its own and answers every check; do makes it for real, and takes only what a try passed; undo puts back what
 * was there before. A person is asked nothing and looks after (m_01M9GN494P). The same calls are for all that plugs in;
 * what can be plugged in by them now is a widget that is a form (form.ts).
 */

/** A change as it is kept: by whom, for whose words, what was there before and what is there since. */
export type Change = { n: number; at: string; by: string; words: string; did: 'put in' | 'change' | 'take out' | 'put back'; id: string; before: WidgetForm | null; after: WidgetForm | null; checks: string[]; /** The change it puts back. */ of?: number }
/** Where a system keeps them, in order. add: one more; it throws when another took its number first. */
export type Keep = { all: () => Promise<readonly Change[]>; add: (c: Change) => Promise<void> }
/** A system, as its agents may change it. */
export type Place = {
  id: string; name: string
  /** What it is, in a sentence; where it runs, and its repository. */
  about: string; runs: string; repository?: string
  /** What the engine stands on, with the widgets that are in the system's own code. */
  host: Host
  /** What it can be asked, as it stands now where that differs, and the asking. */
  readings: readonly Reading[] | (() => Promise<readonly Reading[]>); ask: (id: string) => Promise<unknown>
  /** What the widgets of its own code read. */
  data: () => Promise<Data>
  keep: Keep
  /** How a reading comes to have a goal here, in a sentence. Whose a domain's widgets in the code are, and how to ask them. */
  goals?: string; keeper?: (domain: string | null) => string | null
  /** What its calls are named, where not as the engine's own tools are. */
  calls?: Partial<Calls>
}
type Calls = { find: string; widget: (id: string) => string; reading: (id: string) => string; try: string; make: string; undo: string }
const CALLS: Calls = { find: 'find_widgets', widget: id => `read_widget id=${id}`, reading: id => `read_reading id=${id}`, try: 'try_change', make: 'make_change', undo: 'undo_change' }
const callsOf = (p: Place): Calls => ({ ...CALLS, ...p.calls })
/** A list no longer than is read: past that, where the rest is. */
const FEW = 24
const few = (xs: readonly string[], rest: string): string => (xs.length > FEW ? `${xs.slice(0, FEW).join(', ')} and ${xs.length - FEW} more (${rest})` : xs.join(', '))

/** The forms there are after the changes. */
export function formsAfter(changes: readonly Change[]): WidgetForm[] {
  const at = new Map<string, WidgetForm>()
  for (const c of changes) { if (c.after) at.set(c.id, { ...c.after, by: c.by }); else at.delete(c.id) }
  return [...at.values()]
}
/** A form as it is kept: who put it in is the change's. */
const asKept = (f: WidgetForm | undefined): WidgetForm | null => { if (!f) return null; const { by: _, ...own } = f; return own }
/** The engine standing on a system with these forms on it. Nothing is awaited while it stands on a try's. */
export const standOn = (p: Pick<Place, 'host'>, forms: readonly WidgetForm[]): void => start(hostWith(p.host, forms))
/** A system with these forms on it. A widget that has since come into its own code is the code's. */
export const hostWith = (h: Host, forms: readonly WidgetForm[]): Host => ({ ...h, plugs: [...h.plugs, ...forms.filter(f => !h.plugs.some(x => x.id === f.id)).map(formed)] })

const ended = (t: string) => t.replace(/[.。]?$/, '.')
type Check = { is: string; no?: string; /** Passed, and to be known. */ note?: string }
const yes = (is: string, note?: string): Check => ({ is, ...(note ? { note } : {}) }), no = (is: string, why: string): Check => ({ is, no: why })
/** Two questions that are one. */
const alike = (a: string, b: string) => { const x = pieces(a), y = pieces(b), both = [...x].filter(k => y.has(k)).length; return both > 0 && both / (x.size + y.size - both) >= 0.7 }
const named = (id: string) => `${id} (${PLUG_BY_ID.get(id)?.name ?? id})`
/** A widget by its id, or by the name a person reads. */
const called = (x: string) => PLUG_BY_ID.get(x) ?? PLUGS.find(p => p.name.toLowerCase() === x.trim().toLowerCase())

/** What a change would do, looked at from every side: in the room it would make, with what was read. */
function looked(p: Place, readings: readonly Reading[], a: Ask, forms: readonly WidgetForm[], data: Data): { checks: Check[]; before: WidgetForm | null; after: WidgetForm | null; shows: string | null } {
  standOn(p, forms)
  const T = callsOf(p), id = String((typeof a.widget === 'string' ? a.widget : a.widget?.id) ?? ''), before = asKept(forms.find(f => f.id === id)), there = called(id)
  const out = (checks: Check[], after: WidgetForm | null = null, shows: string | null = null) => ({ checks, before, after, shows })
  const mine = forms.map(f => f.id).join(', ') || 'none'
  if (a.change !== 'put in' && a.change !== 'change' && a.change !== 'take out') return out([no('The change is one there is', `${JSON.stringify(a.change)} is none: say put in, change or take out`)])
  if (a.change !== 'put in' && !before) return out([no('It is there to change', there && forms.some(f => f.id === there.id) ? `${id} is the name of ${there.id}; give that id` : there ? `${named(there.id)} is in the code of ${p.name}, and no call changes it. ${p.keeper?.(there.home) ?? `Ask whoever keeps ${p.name}`}. Read it by ${T.widget(there.id)}. Those a call can change: ${mine}` : `no widget is called ${id || '(no id given)'}; ${T.find} with the words on it finds one. Those a call can change: ${mine}`)])
  const others = (but: string) => toldAll(T.widget).filter(w => !w.heard && w.id !== but)
  const words = () => new Map(PLUGS.map(x => [x.id, wordsOf(x.id, data)]))
  const was = words()
  const still = (): Check => { const now = words(), moved = [...was].filter(([k, v]) => k !== id && now.get(k) !== v).map(([k]) => k); return moved.length ? no('Every other widget is as it was', `it changes ${moved.join(', ')}; leave those alone`) : yes('Every other widget is as it was') }
  if (a.change === 'take out') { standOn(p, forms.filter(f => f.id !== id)); const c = still(); return out([yes('It is there to take out'), c, PLUG_BY_ID.has(id) ? no('It is gone', 'something still has it') : yes('It is gone')]) }
  const given = (typeof a.widget === 'object' ? a.widget : {}) as Partial<WidgetForm>, form = (a.change === 'change' ? { ...before!, ...given } : a.widget) as WidgetForm
  const r = readings.find(x => x.id === form?.reading), after = form && typeof form === 'object' ? { ...form, domain: r?.domain ?? null } : form
  const short = unfilled(after)
  if (short.length) return out(short.map(s => no('The form is whole', s)))
  if (a.change === 'change' && JSON.stringify(after) === JSON.stringify(before)) return out([no('Something changes', 'the form is the one that is there; give the fields that are to be different')])
  const checks: Check[] = [yes('The form is whole')]
  if (a.change === 'put in' && there) return out([...checks, no('Its id is free', `${named(id)} is there already; ${before ? 'to change it, say change' : 'give another id'}`)])
  const same = others(id).find(w => w.ask.some(q => after.ask.some(x => alike(q, x))))
  const twin = [...PLUGS].find(x => x.id !== id && x.reading === after.reading && x.class === after.class)
  checks.push(same ? no('Nothing answers it already', `${named(same.id)} answers that question already; read it by ${same.read}, or ask something it does not`) : twin ? no('Nothing answers it already', `${named(twin.id)} shows ${after.reading} under ${CLASS_BY_ID[after.class].name} already; read it by ${T.widget(twin.id)}, or show another reading`) : yes('Nothing answers it already'))
  const got = data.readings?.get(after.reading)
  if (!r) return out([...checks, no('Its reading answers', `${p.name} has no reading called ${after.reading}; it has ${few(readings.map(x => x.id), `${T.find} finds them by words`)}`)])
  if (!got?.ok) return out([...checks, no('Its reading answers', `${r.id} did not answer: ${got?.why ?? 'it was not read'}; show another, or try again when it does`)])
  checks.push(yes('Its reading answers'))
  if (given.domain !== undefined && given.domain !== r.domain) checks.push(no('It counts where its reading does', `${r.id} is ${r.domain ? `${nameOf(r.domain)}’s` : 'no domain’s'}; leave domain out`))
  if (!fits(after.class, r.form)) return out([...checks, no('Its class can be shown from it', `${r.id} answers with ${r.form}, and ${CLASS_BY_ID[after.class].name} is shown from ${formsOf(after.class).join(', ')}; give another class or another reading`)])
  checks.push(yes('Its class can be shown from it'))
  standOn(p, [...forms.filter(f => f.id !== id), after])
  const never = after.class === 'health' ? unmissable(got.answer) : null
  if (never) checks.push(no('Its goal can be missed', `${never}; show it under another class, or have that goal put right`))
  const p1 = PLUG_BY_ID.get(id)!, made = p1.make(data), as = made && typeof made === 'object' ? ruled(made as Widget, p1) : null, bad = as ? refusal(as) : 'it made nothing'
  if (as && !never) { const aim = after.class === 'health' ? aimed(got.answer) : null; checks.push(aim ? yes('It is counted', `its goal is ${aim.is}, set by ${aim.by}`) : countOf(as) ? yes('It is counted') : yes('It is shown, and not counted', after.class === 'health' ? `${r.id} has no goal${p.goals ? `. ${p.goals}` : ''}` : `${r.id} does not say what ${CLASS_BY_ID[after.class].name} counts`)) }
  const all = widgetsOf(data, [p1], []), trust = trustIn(all, { kind: after.class, dom: after.domain, only: [id] }), wrong = trust?.faults[0] ?? (trust?.wrong ? 'the engine finds it wrong' : null)
  checks.push(wrong ? no('It does not contradict itself', wrong) : yes('It does not contradict itself'))
  checks.push(bad ? no('The engine can show it', bad) : yes('The engine can show it'))
  const told = toldAll(), lost = after.ask.find(q => !pointedBy(q, told).some(w => w.id === id))
  checks.push(lost ? no('Its questions lead to it', `"${lost}" leads to ${pointedBy(lost, told).map(w => named(w.id)).join(' and ') || 'nothing'}; say it in words of its own`) : yes('Its questions lead to it'))
  checks.push(still())
  return out(checks, after, wordsOf(id, data))
}

/** An answer whole, or the first of a long one. */
function answered(a: Answer): string {
  const key = a.form === 'steps' ? 'runs' : a.form === 'series' ? 'points' : a.form, all = (a as unknown as Record<string, unknown>)[key]
  if (!Array.isArray(all) || all.length <= FEW) return JSON.stringify(a)
  return `${JSON.stringify({ ...a, [key]: a.form === 'series' ? all.slice(-FEW) : all.slice(0, FEW) })}\nThese are ${FEW} of ${all.length}, the ${a.form === 'series' ? 'last' : 'first'}.`
}
/** Words that say nothing of what is asked. */
const PLAIN = /^(?:the|and|are|is|of|in|how|what|which|who|when|many|much|long|any|for|has|have|been|its|this|that|from|with|per|each|now|it|to|on|by|do|we|last|not|a|an|system|everything|系统|怎么|么样|什么|有没|没有|哪个|现在|多少)$/
/** What has a question's words, the rarest first, what it is called and asked in before what it says of itself; nothing
 *  that has less than this much of them, but what is named in it. */
function nearest(ask: string, told: readonly Told[], least: number): Told[] {
  const own = told.map(t => pieces(`${t.name} ${t.ask.join(' ')}`)), all = told.map(t => pieces(t.answers)), got = [...pieces(ask)].filter(x => x.length > 1 && !PLAIN.test(x))
  const worth = new Map(got.map(x => [x, 1 / Math.log(3 + told.filter((_, i) => own[i]!.has(x) || all[i]!.has(x)).length)] as const)), whole = [...worth.values()].reduce((a, n) => a + n, 0)
  const near = told.map((t, i) => ({ t, n: got.reduce((a, x) => a + worth.get(x)! * (own[i]!.has(x) ? 1 : all[i]!.has(x) ? 0.4 : 0), 0), named: [...pieces(t.name)].every(x => got.includes(x)) })).filter(x => x.named || x.n >= whole * least).sort((x, y) => Number(y.named) - Number(x.named) || y.n - x.n)
  return near.filter(x => x.named || x.n >= near[0]!.n * 0.6).map(x => x.t)
}
function readingsFor(ask: string, readings: readonly Reading[]): Reading[] {
  const told = readings.map(r => ({ id: r.id, name: calledIn(r), class: '', domain: null, ask: r.ask ?? [r.means], answers: r.means, open: '', read: '' }))
  return [...new Set([...pointedBy(ask, told), ...nearest(ask, told, 0.25)].map(t => t.id))].slice(0, FEW / 2).map(id => readings.find(r => r.id === id)!)
}

export function systemOf(p: Place): System {
  const T = callsOf(p), tries = new Map<string, { ask: Ask; last: number }>()
  const asked = async () => (typeof p.readings === 'function' ? p.readings() : p.readings)
  const lastOf = (all: readonly Change[], id: string) => all.filter(c => c.id === id).at(-1)?.n ?? 0
  /** What is read for the widgets there are, and for one more. */
  const read = async (forms: readonly WidgetForm[], readings: readonly Reading[], more: string[] = []): Promise<Data> => {
    const want = readings.filter(r => more.includes(r.id) || forms.some(f => f.reading === r.id))
    const [own, ...got] = await Promise.all([p.data(), ...want.map(r => readOf(r, p.ask))]) as [Data, ...Read[]]
    return { ...own, readings: new Map(want.map((r, i) => [r.id, got[i]!])) }
  }
  const idOf = (a: Ask) => String((typeof a.widget === 'string' ? a.widget : a.widget?.id) ?? '')
  const look = async (a: Ask) => {
    const [all, readings] = await Promise.all([p.keep.all(), asked()]), forms = formsAfter(all), wants = typeof a.widget === 'object' && a.widget ? a.widget.reading : undefined
    const data = await read(forms, readings, typeof wants === 'string' ? [wants] : [])
    const seen = looked(p, readings, a, forms, data)
    standOn(p, forms)
    return { ...seen, all }
  }
  const list = (cs: Check[]) => cs.map(c => (c.no ? `- no: ${c.is}. Found: ${ended(c.no)}` : `- yes: ${c.is}${c.note ? `: ${ended(c.note)}` : '.'}`)).join('\n')
  const readingLine = (r: Reading) => { const by = PLUGS.filter(x => x.reading === r.id).map(x => x.id); return `- \`${r.id}\`${r.name ? ` ${r.name}` : ''} (${r.form}${r.domain ? `, ${nameOf(r.domain)}` : ''}): ${r.means}. Read: ${T.reading(r.id)}. ${by.length ? `Shown by ${by.join(', ')}.` : 'No widget shows it.'}` }
  const put = async (c: Change) => { try { await p.keep.add(c) } catch (e) { return `Not done: ${e instanceof Error ? e.message : e}. Try it again.` } return null }
  return {
    id: p.id, name: p.name,
    list: async () => { standOn(p, formsAfter(await p.keep.all())); return toldAll(T.widget) },
    find: async ask => {
      const [all, readings] = await Promise.all([p.keep.all(), asked()])
      standOn(p, formsAfter(all))
      const told = toldAll(T.widget), widgets = told.filter(w => !w.heard)
      if (!ask?.trim()) return widgets.map(lineOf).join('\n')
      const sure = pointedBy(ask, told), found = sure.length ? sure : nearest(ask, widgets, 0.5).slice(0, 3), more = readingsFor(ask, readings)
      return [...(found.length ? found.map(lineOf) : ['No widget answers that.']), ...(more.length ? ['What it can be asked:', ...more.map(readingLine)] : found.length ? [] : ['No reading has those words either; say it another way.'])].join('\n')
    },
    readings: async ask => { const [all, readings] = await Promise.all([p.keep.all(), asked()]); standOn(p, formsAfter(all)); return (ask ? readingsFor(ask, readings) : readings).map(readingLine) },
    read: async id => { const [all, readings] = await Promise.all([p.keep.all(), asked()]), forms = formsAfter(all), data = await read(forms, readings); standOn(p, forms); return wordsOf(id, data) },
    reading: async id => {
      const r = (await asked()).find(x => x.id === id)
      if (!r) return null
      const got = await readOf(r, p.ask)
      return got.ok ? `${r.id}: ${r.means}.\n${answered(got.answer)}` : `${r.id}: not read, ${got.why}.`
    },
    connect: async () => {
      const [all, readings] = await Promise.all([p.keep.all(), asked()]), forms = formsAfter(all), got = await Promise.all(readings.map(r => readOf(r, p.ask)))
      standOn(p, forms)
      const own = p.host.plugs.filter(x => !x.spare).map(x => x.id), dark = readings.filter((_, i) => !got[i]!.ok)
      return [
        `You are connected to ${p.name}. ${p.about}`,
        `Runs: ${p.runs}. Repository: ${p.repository ?? 'none of its own'}.`,
        `There now: ${plural(PLUGS.length, 'widget')} in ${plural(DOMAINS.length, 'domain')}; ${readings.length - dark.length} of ${readings.length} readings answer${dark.length ? ` (not ${few(dark.map(r => r.id), 'reading one says why')})` : ''}.`,
        `Changed by a call: ${all.length ? all.slice(-5).map(c => `${c.n}, ${c.did} ${c.id}, by ${c.by}`).join('; ') : 'nothing yet'}.`,
        '', `To look: ${T.find}, ${T.widget('…')}, ${T.reading('…')}.`,
        `To change: ${T.try} changes nothing and answers every check; ${T.make} makes what a try passed; ${T.undo} puts back what was there, the latest change first. Nobody is asked first.`,
        `You may put in a widget, and change or take out one that a call put in (${forms.map(f => f.id).join(', ') || 'none yet'}). You may not change those in the code of ${p.name} (${few(own, `${T.find} lists them`)}), and nothing here writes into ${p.name}.`,
        '', 'A widget is a form:', ...FIELDS.map(f => `- ${f.field}${f.must ? '' : ' (may be left out)'}: ${f.is()}`),
        '', 'The readings it can show:', ...(readings.length > FEW ? [`${readings.length} of them: ${[...new Set(readings.map(r => r.domain))].map(d => `${d ? nameOf(d) : 'no domain'} ${readings.filter(r => r.domain === d).length}`).join(', ')}. ${T.find} with the words of what you want to know gives those that tell it.`] : readings.map(readingLine)),
      ].join('\n')
    },
    try: async a => {
      const { checks, shows, all, after } = await look(a), bad = checks.filter(c => c.no)
      if (bad.length) return `Not passed, and nothing is changed. Mend what is no and try again.\n${list(checks)}`
      // Several agents may try at once, some after a restart: no two tries are called the same.
      const id = `t${Math.random().toString(36).slice(2, 8)}`
      tries.set(id, { ask: a, last: lastOf(all, idOf(a)) })
      return [`Passed, and nothing is changed yet.`, list(checks), ...(shows ? ['', 'What it will say:', shows] : []), '', `To do it: ${T.make} try=${id}, with the words you were asked in.${after ? '' : ' It is taken out then.'}`].join('\n')
    },
    do: async ({ try: id, words, by }) => {
      const t = tries.get(id)
      if (!t) return `Not done: there is no try ${id}. Only what ${T.try} passed can be made; try it first.`
      if (!words?.trim()) return 'Not done: say the words you were asked in (words).'
      const { checks, before, after, all } = await look(t.ask), n = (all.at(-1)?.n ?? 0) + 1, wid = idOf(t.ask)
      if (lastOf(all, wid) !== t.last) return `Not done: ${wid} was changed since that try. Try it again.`
      if (checks.some(c => c.no)) return `Not done: what passed then does not now.\n${list(checks)}`
      const no = await put({ n, at: new Date().toISOString(), by, words: words.trim(), did: t.ask.change as Change['did'], id: wid, before, after, checks: checks.map(c => c.is) })
      if (no) return no
      tries.delete(id)
      return `Change ${n} is made: ${t.ask.change} ${wid}. ${after ? `Read it by ${T.widget(wid)}. ` : ''}To undo it: ${T.undo} change=${n}.`
    },
    undo: async ({ change, by, words }) => {
      const all = await p.keep.all(), c = all.find(x => x.n === Number(change))
      if (!c) return `Not undone: there is no change ${change}. ${all.length ? `The last is ${all.at(-1)!.n}.` : 'Nothing has been changed.'}`
      const now = asKept(formsAfter(all).find(f => f.id === c.id))
      if (JSON.stringify(now) !== JSON.stringify(c.after)) return `Not undone: ${c.id} was changed since, by change ${lastOf(all, c.id)}; undo that one first.`
      const n = all.at(-1)!.n + 1, no = await put({ n, at: new Date().toISOString(), by, words: words?.trim() ?? '', did: 'put back', id: c.id, before: c.after, after: c.before, checks: [], of: c.n })
      if (no) return no
      standOn(p, formsAfter([...all, { ...c, n, after: c.before }]))
      return `Undone: change ${n} puts back what was there before change ${c.n}; ${c.before ? `${c.id} is as it was` : `${c.id} is gone`}. To undo this: ${T.undo} change=${n}.`
    },
  }
}
