import { type Change, differs, formsAfter, rightBy } from './changes'
import { CLASSES, CLASS_BY_ID } from './classes'
import { formed } from './form'
import { DOMAINS, type Plug, PLUGS, PLUG_BY_ID, SPARES } from './host'
import { type Scope, plugsAddress } from './scope'
import { pointedBy } from './agents/carry'
import { countOf, ruleOf } from './scopeClasses'
import type { Widgets } from './scopeWidgets'
import { toldAll, wordsOf } from './told'
import { type Data, type Widget, ago, dayOf, nameOf, plural } from './widget'

/*
 * What is plugged in, as a person sees it (PluginsPage) and as an agent reads it: which widgets there are, at which
 * domain and class, which of them count and why the others do not, and what was last done to each by a call.
 */

export type Check = { yes: boolean | null; is: string; say?: string }
/** A widget where it is plugged in. counted: it is on and in its class's number; shown: it is on and not in it; reading:
 *  it has not answered yet; out: a call took it out. */
export type Plugged = { plug: Plug; state: 'counted' | 'shown' | 'reading' | 'out'; /** Why it is not counted. */ why: string; checks: Check[]; last: Change | null }

const widgetOf = (all: Widgets, p: Plug): Widget | undefined => all[p.class].whole.find(w => w.id === p.id)
function uncounted(p: Plug, w: Widget): string {
  if (w.dark) return 'It could not be read in full'
  if (w.old) return 'Its number is late'
  if (w.trust?.wrong) return `It was found wrong: ${w.trust.answers.filter(a => a.yes === false).map(a => a.q === 'Can go bad' ? 'it never goes bad' : a.say).join(', ')}`
  if (p.sum_of?.length) return `It adds up ${p.sum_of.map(id => PLUG_BY_ID.get(id)?.name ?? id).join(', ')}, counted by themselves`
  if (p.class === 'health' && !p.goal && !w.goal) return 'It has no goal'
  return `It does not say ${ruleOf(p.class).asks}`
}
export function pluggedAt(all: Widgets, p: Plug, changes: readonly Change[] = []): Plugged {
  const k = all[p.class], w = widgetOf(all, p), here = <T extends { id?: string }>(xs: readonly T[]) => xs.find(x => x.id === p.id)
  const no = here(k.refused)?.why, dark = here(k.dark), last = changes.filter(c => c.did !== 'right' && c.id === p.id).at(-1) ?? null
  const why = no ? `It is not shown: ${no}` : dark ? `It was not read${dark.why ? `: ${dark.why}` : ''}` : w && !countOf(w) ? uncounted(p, w) : ''
  const state = here(k.reading) ? 'reading' : why ? 'shown' : 'counted'
  return { plug: p, state, why, last, checks: [
    { yes: !no, is: 'The form is whole', ...(no ? { say: no } : {}) },
    ...(state === 'reading' ? [{ yes: null, is: 'It is still being read' }] : [{ yes: state === 'counted', is: state === 'counted' ? 'It is counted' : 'It is not counted', ...(why ? { say: why } : {}) }]),
    ...(w?.trust?.answers ?? []).map(a => ({ yes: a.yes, is: a.q, say: a.say === 'Yes' ? '' : a.say })),
  ] }
}
export const pluggedIn = (all: Widgets, changes: readonly Change[] = []): Plugged[] => PLUGS.map(p => pluggedAt(all, p, changes))
/** One by its id, also one that a call took out; null: there is none, and was none. */
export function pluggedBy(all: Widgets, id: string, changes: readonly Change[]): Plugged | null {
  const p = PLUG_BY_ID.get(id)
  if (p) return pluggedAt(all, p, changes)
  const last = changes.filter(c => c.did !== 'right' && c.id === id).at(-1), form = last?.before
  return last && form && !last.after ? { plug: formed(form), state: 'out', why: '', checks: [], last } : null
}

/** A row of the board: a domain, or what is of none (dom null), and the widgets of each class. */
export type PlugRow = { dom: string | null; name: string; n: number; cells: { kind: (typeof CLASSES)[number]['id']; on: Plugged[] }[] }
export function plugRows(on: readonly Plugged[]): PlugRow[] {
  const known = new Set(DOMAINS.map(d => d.id)), of = (p: Plug) => (p.home && known.has(p.home) ? p.home : null)
  return [...DOMAINS.map(d => ({ dom: d.id as string | null, name: d.name })), { dom: null, name: 'Every domain' }].map(r => {
    const own = on.filter(x => of(x.plug) === r.dom)
    return { ...r, n: own.length, cells: CLASSES.map(c => ({ kind: c.id, on: own.filter(x => x.plug.class === c.id) })) }
  })
}
const listed = (xs: readonly string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}` : xs[0] ?? '')
export function plugHead(on: readonly Plugged[]): { n: string; say: string; keys: { state: Plugged['state']; say: string }[] } {
  const none = plugRows(on).filter(r => r.dom && !r.n).map(r => r.name), of = (s: Plugged['state']) => on.filter(x => x.state === s).length
  return {
    n: String(on.length), say: `${plural(DOMAINS.length, 'domain')}, ${plural(CLASSES.length, 'class', 'classes')}.${none.length ? ` ${listed(none)} ${none.length > 1 ? 'have' : 'has'} none yet.` : ''}`,
    keys: [{ state: 'counted', say: `${of('counted')} on and counted` }, { state: 'shown', say: `${of('shown')} on and not counted` }, ...(of('reading') ? [{ state: 'reading' as const, say: `${of('reading')} still being read` }] : [])],
  }
}

/** Who did something, by the name the system knows them by. */
export const doneBy = (by: string, d: Pick<Data, 'people'>): string => d.people?.get(by)?.name ?? (by || 'Somebody')
const DID = { 'put in': 'Put in', change: 'Changed', 'take out': 'Taken out', 'put back': 'Put back', right: 'Right' } as const
const when = (at: string, now: number) => { const s = Math.max(60, (now - Date.parse(at)) / 1000); return s < 86_400 * 2 ? `${ago(s)} ago` : dayOf(at) }
export const changeSaid = (c: Change, d: Data): string => `${DID[c.did]} by ${doneBy(c.by, d)}, ${when(c.at, d.now)}`
/** What calls did that no person has said a word of: the newest first, each widget's last alone. */
export const unseen = (changes: readonly Change[]): Change[] => {
  const last = new Map<string, Change>()
  for (const c of changes) if (c.did !== 'right') last.set(c.id, c)
  return [...last.values()].filter(c => c.did !== 'put back' && !rightBy(changes, c.n)).sort((a, b) => b.n - a.n)
}
export const nameIn = (c: Change): string => (c.after ?? c.before)?.name ?? c.id

/** The ids a skill or a hook of the sessions names; in words, why it names none; null or left out: not known. */
export type ToldTo = Partial<Record<'skill' | 'hook', ReadonlySet<string> | string | null>>
/** Where a widget is met besides this board, each looked into here: yes, no, or null where it cannot be known. told: what
 *  the sessions' skill and hook name. */
export function brings({ plug: p, checks, state }: Plugged, d: Data, told: ToldTo): Check[] {
  const shown = checks[0]!, q = p.ask[0], found = q ? pointedBy(q, toldAll()) : []
  const heard = found.some(w => w.id === p.id), words = state !== 'reading' && wordsOf(p.id, d)
  return [
    { is: 'Page', yes: shown.yes, say: shown.yes ? 'Its card is in the Lobby' : 'It has no card' },
    { is: 'Words', yes: state === 'reading' ? null : Boolean(words), say: state === 'reading' ? 'Still being read' : words ? 'An agent reads the same numbers' : 'It has none for an agent' },
    { is: 'MCP', yes: heard, say: heard ? `“${q}” leads an agent to it` : q ? `“${q}” leads an agent to ${found[0]?.name ?? 'nothing'}` : 'It says no question it answers' },
    ...([['Skill', told.skill], ['Hook', told.hook]] as const).map(([is, of]) => {
      if (of == null) return { is, yes: null, say: `Not known whether sessions have the ${is.toLowerCase()}` }
      const yes = typeof of !== 'string' && of.has(p.id)
      return { is, yes, say: typeof of === 'string' ? of : yes ? 'It points sessions to it' : `It does not name it${p.formed ? ', as a call put it in' : ''}` }
    }),
  ]
}
/** What it answers: in the words of whoever put it in by a call, as theirs. */
export const says = (p: Plug, d: Data): string => (p.formed && p.keeper ? `${doneBy(p.keeper, d)} says: “${p.answers}”` : p.answers)
/** A passport's facts, in the order they are read. */
export function facts(p: Plug, d: Data): { is: string; say: string; list?: readonly string[] }[] {
  const reads = p.reads ?? (p.reading ? [p.reading] : [])
  return [
    { is: 'Domain', say: p.home ? nameOf(p.home) : 'Every domain' },
    { is: 'Class', say: CLASS_BY_ID[p.class].name },
    { is: 'Counts', say: ruleOf(p.class).asks },
    ...(p.goal ? [{ is: 'Goal', say: p.goal }] : []),
    ...(p.keeper ? [{ is: 'Kept by', say: doneBy(p.keeper, d) }] : []),
    ...(p.ask.length ? [{ is: 'Asked as', say: p.ask[0]! }] : []),
    ...(reads.length ? [{ is: 'Reads', say: reads.length === 1 ? reads[0]! : plural(reads.length, 'place'), ...(reads.length > 1 ? { list: reads } : {}) }] : []),
  ]
}

/** What an agent reads at the page. */
export function pluginsText(all: Widgets, d: Data, changes: readonly Change[], { plugs }: Pick<Scope, 'plugs'>, told: ToldTo = {}): string {
  if (plugs?.id) {
    const x = pluggedBy(all, plugs.id, changes)
    if (!x) return `No widget is called ${plugs.id}.`
    return [
      `${x.plug.name}${x.state === 'out' ? ', taken out' : ''}. ${says(x.plug, d)}`, '', ...facts(x.plug, d).map(f => `${f.is}: ${f.list?.join(', ') ?? f.say}`),
      ...x.checks.map(c => `${c.yes == null ? 'Not known' : c.yes ? 'Yes' : 'No'}: ${c.is}${c.say ? `, ${c.say}` : ''}`),
      ...(x.state === 'out' ? [] : ['', 'What it brings:', ...brings(x, d, told).map(c => `${c.yes == null ? 'Not known' : c.yes ? 'Yes' : 'No'}: ${c.is}, ${c.say}`)]),
      ...(x.last ? ['', `Change ${x.last.n}: ${changeSaid(x.last, d)}.${x.last.words ? ` Asked in these words: “${x.last.words}”` : ''}`, ...differs(x.last).map(f => `${f.field}: was ${f.was}; is ${f.is}`), ...(rightBy(changes, x.last.n) ? ['A person has said it is right.'] : [])] : []),
    ].join('\n')
  }
  const on = pluggedIn(all, changes), head = plugHead(on), not = on.filter(x => x.state !== 'counted'), news = unseen(changes), forms = formsAfter(changes).length
  return [
    `Plugins (${plugsAddress()})`, '', `${head.n} widgets plugged in: ${head.keys.map(k => k.say).join(', ')}. ${head.say}${forms ? ` ${forms} of them ${forms === 1 ? 'was' : 'were'} put in by a call.` : ''}${SPARES.length ? ` ${SPARES.length} more may be put on a page and count nowhere.` : ''}`, '',
    ...plugRows(on).filter(r => r.n).map(r => `${r.name}: ${r.cells.filter(c => c.on.length).map(c => `${CLASS_BY_ID[c.kind].name} ${c.on.map(x => `${x.plug.name} [${x.plug.id}]`).join(', ')}`).join(' | ')}`),
    ...(not.length ? ['', 'Not counted:', ...not.map(x => `- ${x.plug.name}: ${x.state === 'reading' ? 'still being read' : x.why}`)] : []),
    ...(news.length ? ['', 'Changed by a call, and no person has said a word of it yet:', ...news.map(c => `- change ${c.n}, ${nameIn(c)}: ${changeSaid(c, d)}`)] : []),
  ].join('\n')
}
