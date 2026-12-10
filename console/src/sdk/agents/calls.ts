import { CLASS_BY_ID } from '../classes'
import { FIELDS, type WidgetForm, fits, formed, formsOf, unfilled } from '../form'
import { DOMAINS, type Host, PLUGS, PLUG_BY_ID, start } from '../host'
import { type Read, type Reading, readOf } from '../reading'
import { refusal, ruled } from '../scopeClasses'
import { toldAll, wordsOf } from '../told'
import { type Data, type Widget, nameOf, plural } from '../widget'
import { type Ask, type System, pieces, pointedBy } from './carry.ts'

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
  /** What it can be asked, and the asking. */
  readings: readonly Reading[]; ask: (id: string) => Promise<unknown>
  /** What the widgets of its own code read. */
  data: () => Promise<Data>
  keep: Keep
}

/** The forms there are after the changes. */
export function formsAfter(changes: readonly Change[]): WidgetForm[] {
  const at = new Map<string, WidgetForm>()
  for (const c of changes) { if (c.after) at.set(c.id, c.after); else at.delete(c.id) }
  return [...at.values()]
}
/** The engine standing on a system with these forms on it. Nothing is awaited while it stands on a try's. */
export const standOn = (p: Place, forms: readonly WidgetForm[]): void => start({ ...p.host, plugs: [...p.host.plugs, ...forms.map(formed)] })

type Check = { is: string; no?: string }
const yes = (is: string): Check => ({ is }), no = (is: string, why: string): Check => ({ is, no: why })
/** Two questions that are one. */
const alike = (a: string, b: string) => { const x = pieces(a), y = pieces(b), both = [...x].filter(k => y.has(k)).length; return both > 0 && both / (x.size + y.size - both) >= 0.7 }
const named = (id: string) => `${id} (${PLUG_BY_ID.get(id)?.name ?? id})`

/** What a change would do, looked at from every side: in the room it would make, with what was read. */
function looked(p: Place, a: Ask, forms: readonly WidgetForm[], data: Data): { checks: Check[]; before: WidgetForm | null; after: WidgetForm | null; shows: string | null } {
  standOn(p, forms)
  const id = String((typeof a.widget === 'string' ? a.widget : a.widget?.id) ?? ''), before = forms.find(f => f.id === id) ?? null, there = PLUG_BY_ID.has(id)
  const out = (checks: Check[], after: WidgetForm | null = null, shows: string | null = null) => ({ checks, before, after, shows })
  const mine = forms.map(f => f.id).join(', ') || 'none'
  if (a.change !== 'put in' && a.change !== 'change' && a.change !== 'take out') return out([no('The change is one there is', `${JSON.stringify(a.change)} is none: say put in, change or take out`)])
  if (a.change !== 'put in' && !before) return out([no('It is there to change', there ? `${named(id)} is in the code of ${p.name}, and no call changes it; those a call can change: ${mine}` : `no widget is called ${id || '(no id given)'}; those a call can change: ${mine}`)])
  const others = (but: string) => toldAll().filter(w => !w.heard && w.id !== but)
  const words = () => new Map(PLUGS.map(x => [x.id, wordsOf(x.id, data)]))
  const was = words()
  const still = (): Check => { const now = words(), moved = [...was].filter(([k, v]) => k !== id && now.get(k) !== v).map(([k]) => k); return moved.length ? no('Every other widget is as it was', `it changes ${moved.join(', ')}; leave those alone`) : yes('Every other widget is as it was') }
  if (a.change === 'take out') { standOn(p, forms.filter(f => f.id !== id)); const c = still(); return out([yes('It is there to take out'), c, PLUG_BY_ID.has(id) ? no('It is gone', 'something still has it') : yes('It is gone')]) }
  const after = (a.change === 'change' && typeof a.widget === 'object' ? { ...before!, ...a.widget } : a.widget) as WidgetForm
  const short = unfilled(after)
  if (short.length) return out(short.map(s => no('The form is whole', s)))
  if (a.change === 'change' && JSON.stringify(after) === JSON.stringify(before)) return out([no('Something changes', 'the form is the one that is there; give the fields that are to be different')])
  const checks: Check[] = [yes('The form is whole')]
  if (a.change === 'put in' && there) return out([...checks, no('Its id is free', `${named(id)} is there already; ${before ? 'to change it, say change' : 'give another id'}`)])
  const same = others(id).find(w => w.ask.some(q => after.ask.some(x => alike(q, x))))
  const twin = [...PLUGS].find(x => x.id !== id && x.reading === after.reading && x.class === after.class)
  checks.push(same ? no('Nothing answers it already', `${named(same.id)} answers that question already; read it by ${same.read}, or ask something it does not`) : twin ? no('Nothing answers it already', `${named(twin.id)} shows ${after.reading} under ${CLASS_BY_ID[after.class].name} already; read it by read_widget id=${twin.id}, or show another reading`) : yes('Nothing answers it already'))
  const r = p.readings.find(x => x.id === after.reading), got = data.readings?.get(after.reading)
  if (!r) return out([...checks, no('Its reading answers', `${p.name} has no reading called ${after.reading}; it has ${p.readings.map(x => x.id).join(', ')}`)])
  if (!got?.ok) return out([...checks, no('Its reading answers', `${r.id} did not answer: ${got?.why ?? 'it was not read'}; show another, or try again when it does`)])
  checks.push(yes('Its reading answers'))
  if (!fits(after.class, r.form)) return out([...checks, no('Its class can be shown from it', `${r.id} answers with ${r.form}, and ${CLASS_BY_ID[after.class].name} is shown from ${formsOf(after.class).join(', ')}; give another class or another reading`)])
  checks.push(yes('Its class can be shown from it'))
  standOn(p, [...forms.filter(f => f.id !== id), after])
  const p1 = PLUG_BY_ID.get(id)!, made = p1.make(data), bad = made && typeof made === 'object' ? refusal(ruled(made as Widget, p1)) : 'it made nothing'
  checks.push(bad ? no('The engine can show it', bad) : yes('The engine can show it'))
  const told = toldAll(), lost = after.ask.find(q => !pointedBy(q, told).some(w => w.id === id))
  checks.push(lost ? no('Its questions lead to it', `"${lost}" leads to ${pointedBy(lost, told).map(w => named(w.id)).join(' and ') || 'nothing'}; say it in words of its own`) : yes('Its questions lead to it'))
  checks.push(still())
  return out(checks, after, wordsOf(id, data))
}

export function systemOf(p: Place): System {
  const tries = new Map<string, { ask: Ask; last: number }>()
  let count = 0
  const lastOf = (all: readonly Change[], id: string) => all.filter(c => c.id === id).at(-1)?.n ?? 0
  /** What is read for the widgets there are, and for one more. */
  const read = async (forms: readonly WidgetForm[], more: string[] = []): Promise<Data> => {
    const want = p.readings.filter(r => more.includes(r.id) || forms.some(f => f.reading === r.id))
    const [own, ...got] = await Promise.all([p.data(), ...want.map(r => readOf(r, p.ask))]) as [Data, ...Read[]]
    return { ...own, readings: new Map(want.map((r, i) => [r.id, got[i]!])) }
  }
  const idOf = (a: Ask) => String((typeof a.widget === 'string' ? a.widget : a.widget?.id) ?? '')
  const look = async (a: Ask) => {
    const all = await p.keep.all(), forms = formsAfter(all), wants = typeof a.widget === 'object' && a.widget ? a.widget.reading : undefined
    const data = await read(forms, typeof wants === 'string' ? [wants] : [])
    const seen = looked(p, a, forms, data)
    standOn(p, forms)
    return { ...seen, all }
  }
  const list = (cs: Check[]) => cs.map(c => (c.no ? `- no: ${c.is}. Found: ${c.no}.` : `- yes: ${c.is}.`)).join('\n')
  const readingLine = (r: Reading) => { const by = PLUGS.filter(x => x.reading === r.id).map(x => x.id); return `- \`${r.id}\` (${r.form}${r.domain ? `, ${nameOf(r.domain)}` : ''}): ${r.means}. Read: read_reading id=${r.id}. ${by.length ? `Shown by ${by.join(', ')}.` : 'No widget shows it.'}` }
  const put = async (c: Change) => { try { await p.keep.add(c) } catch (e) { return `Not done: ${e instanceof Error ? e.message : e}. Try it again.` } return null }
  return {
    id: p.id, name: p.name,
    list: async () => { standOn(p, formsAfter(await p.keep.all())); return toldAll() },
    readings: async ask => { standOn(p, formsAfter(await p.keep.all())); const on = ask ? p.readings.filter(r => pointedBy(ask, [{ id: r.id, name: r.id.replace(/-/g, ' '), class: '', domain: null, ask: [r.means], answers: r.means, open: '', read: '' }]).length) : p.readings; return on.map(readingLine) },
    read: async id => { const forms = formsAfter(await p.keep.all()), data = await read(forms); standOn(p, forms); return wordsOf(id, data) },
    reading: async id => {
      const r = p.readings.find(x => x.id === id)
      if (!r) return null
      const got = await readOf(r, p.ask)
      return got.ok ? `${r.id}: ${r.means}.\n${JSON.stringify(got.answer)}` : `${r.id}: not read, ${got.why}.`
    },
    connect: async () => {
      const all = await p.keep.all(), forms = formsAfter(all), got = await Promise.all(p.readings.map(r => readOf(r, p.ask)))
      standOn(p, forms)
      const own = p.host.plugs.map(x => x.id), dark = p.readings.filter((_, i) => !got[i]!.ok)
      return [
        `You are connected to ${p.name}. ${p.about}`,
        `Runs: ${p.runs}. Repository: ${p.repository ?? 'none of its own'}.`,
        `There now: ${plural(PLUGS.length, 'widget')} in ${plural(DOMAINS.length, 'domain')}; ${p.readings.length - dark.length} of ${p.readings.length} readings answer${dark.length ? ` (not ${dark.map(r => r.id).join(', ')})` : ''}.`,
        `Changed by a call: ${all.length ? all.slice(-5).map(c => `${c.n}, ${c.did} ${c.id}, by ${c.by}`).join('; ') : 'nothing yet'}.`,
        '', 'To look: find_widgets, read_widget, read_reading.',
        'To change: try_change changes nothing and answers every check; make_change makes what a try passed; undo_change puts back what was there, the latest change first. Nobody is asked first.',
        `You may put in a widget, and change or take out one that a call put in (${forms.map(f => f.id).join(', ') || 'none yet'}). You may not change those in the code of ${p.name} (${own.join(', ')}), and nothing here writes into ${p.name}.`,
        '', 'A widget is a form:', ...FIELDS.map(f => `- ${f.field}${f.must ? '' : ' (may be left out)'}: ${f.is()}`),
        '', 'The readings it can show:', ...p.readings.map(readingLine),
      ].join('\n')
    },
    try: async a => {
      const { checks, shows, all, after } = await look(a), bad = checks.filter(c => c.no)
      if (bad.length) return `Not passed, and nothing is changed. Mend what is no and try again.\n${list(checks)}`
      const id = `t${++count}`
      tries.set(id, { ask: a, last: lastOf(all, idOf(a)) })
      return [`Passed, and nothing is changed yet.`, list(checks), ...(shows ? ['', 'What it will say:', shows] : []), '', `To do it: make_change try=${id}, with the words you were asked in.${after ? '' : ' It is taken out then.'}`].join('\n')
    },
    do: async ({ try: id, words, by }) => {
      const t = tries.get(id)
      if (!t) return `Not done: there is no try ${id}. Only what try_change passed can be made; try it first.`
      if (!words?.trim()) return 'Not done: say the words you were asked in (words).'
      const { checks, before, after, all } = await look(t.ask), n = (all.at(-1)?.n ?? 0) + 1, wid = idOf(t.ask)
      if (lastOf(all, wid) !== t.last) return `Not done: ${wid} was changed since that try. Try it again.`
      if (checks.some(c => c.no)) return `Not done: what passed then does not now.\n${list(checks)}`
      const no = await put({ n, at: new Date().toISOString(), by, words: words.trim(), did: t.ask.change as Change['did'], id: wid, before, after, checks: checks.map(c => c.is) })
      if (no) return no
      tries.delete(id)
      return `Change ${n} is made: ${t.ask.change} ${wid}. ${after ? `Read it by read_widget id=${wid}. ` : ''}To undo it: undo_change change=${n}.`
    },
    undo: async ({ change, by, words }) => {
      const all = await p.keep.all(), c = all.find(x => x.n === Number(change))
      if (!c) return `Not undone: there is no change ${change}. ${all.length ? `The last is ${all.at(-1)!.n}.` : 'Nothing has been changed.'}`
      const now = formsAfter(all).find(f => f.id === c.id) ?? null
      if (JSON.stringify(now) !== JSON.stringify(c.after)) return `Not undone: ${c.id} was changed since, by change ${lastOf(all, c.id)}; undo that one first.`
      const n = all.at(-1)!.n + 1, no = await put({ n, at: new Date().toISOString(), by, words: words?.trim() ?? '', did: 'put back', id: c.id, before: c.after, after: c.before, checks: [], of: c.n })
      if (no) return no
      standOn(p, formsAfter([...all, { ...c, n, after: c.before }]))
      return `Undone: change ${n} puts back what was there before change ${c.n}; ${c.before ? `${c.id} is as it was` : `${c.id} is gone`}. To undo this: undo_change change=${n}.`
    },
  }
}
