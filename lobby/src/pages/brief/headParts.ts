/*
 * What a #brief page's head says (BriefHead draws it): the page's name, its jump links, its source tags, and whether
 * the time window is said. Worked out from what the page holds, so the head never says something the page does not.
 */

import { UI_BLOCKS, UI_PRESETS } from './blockRegistry'
import type { Read } from './briefCells'
import type { GuardHints } from './stationBlocks'
import type { Evaluation } from './briefModel'
import type { BriefCards } from './briefCards'
import { sizeOf } from './cards/cardTypes'
import type { BriefSpec } from './briefSpec'
import { type PageItem, itemTitle } from './briefText'
import type { HeadJump, HeadTag } from './BriefHead'

/** A block on the page and the questions it answers, as asked (the registry's ask), for the head's Ask row. */
export type HeadAsk = { id: string; name: string; ask: string[] }

export type HeadParts = { title: string; jumps: HeadJump[]; tags: HeadTag[]; usesDays: boolean; written: number | null; asks: HeadAsk[] }

const DAY_BLOCKS = new Set(UI_BLOCKS.filter(b => b.params != null && 'days' in b.params).map(b => b.id))

/** Each block the page draws, in the page's order, with its registered ask; a block with no ask is left out. */
export function headAsks(ids: readonly string[]): HeadAsk[] {
  return [...new Set(ids)].flatMap(id => {
    const b = UI_BLOCKS.find(x => x.id === id)
    return b && b.ask.length ? [{ id, name: b.name, ask: b.ask }] : []
  })
}

/** A preset's questions as one row: its registered ask, else each block's first question not asked yet, in the
 *  preset's order (map line 12-07: the map page's head said only the last block's ask, "Coverage by place"). */
export function presetAsk(p: { blocks: readonly string[]; ask?: readonly string[] }): string[] {
  if (p.ask?.length) return [...p.ask]
  const out: string[] = []
  for (const id of p.blocks) {
    const q = UI_BLOCKS.find(b => b.id === id)?.ask.find(a => !out.includes(a))
    if (q) out.push(q)
  }
  return out
}

export function headParts(spec: BriefSpec, items: readonly PageItem[], cards: BriefCards | null): HeadParts {
  const blocks = items.flatMap(i => ('note' in i ? [] : [i]))
  const notes = items.length - blocks.length
  const beside = blocks.flatMap(b => b.sections?.flatMap(s => s.agentNotes ?? []) ?? []).length
  const preset = spec.preset ? UI_PRESETS.find(p => p.id === spec.preset) : undefined
  const cardNames = cards?.cards.map(c => c.name) ?? []
  // Full forms the address names (b=plan-items) are on the page too: named after the cards, counted as the system's.
  const fullNames = spec.full.map(id => UI_BLOCKS.find(b => b.id === id)?.name ?? id)
  const planLine = cards?.view?.line ?? spec.line
  const title = cards || fullNames.length
    // An acronym name (CI, CI/CD) keeps its capitals; a word name is lower case in the line.
    // A station preset reads no line: without line= in the address the head said "null · station" (PROD 12-06).
    ? [planLine, preset ? (/^[A-Z/]+$/.test(preset.name) ? preset.name : preset.name.toLowerCase()) : [...cardNames, ...fullNames].join(' · ')].filter(Boolean).join(' · ')
    : items.length === 1
      ? itemTitle(items[0]!)
      : items.length === 0
        ? 'Brief'
        : blocks.map(b => b.title).join(' · ')
  // line-plan is counted when it is drawn as itself; built for the cards or drawn as other full forms' sections, the
  // full forms count instead.
  const viaFull = spec.full.some(id => id !== 'plan-items')
  const drawn = blocks.filter(b => b.id !== 'line-plan' || (spec.planFull && !viaFull))
  const system = (cards?.cards.filter(c => c.source === 'system').length ?? 0) + spec.full.filter(id => id !== 'plan-note').length + drawn.length
  const line = (cards?.cards.filter(c => c.source === 'line').length ?? 0) + notes + beside
  const tags: HeadTag[] = [
    { label: `${system} system`, title: `${system} block${system === 1 ? '' : 's'} of the system's numbers` },
    ...(line ? [{ label: `${line} line`, line: true, title: `${line} in a line's own words` }] : []),
  ]
  const jumps: HeadJump[] = items.map(i => ('note' in i ? { id: `brief-note-${i.note.id}`, label: itemTitle(i), note: true } : { id: `brief-${i.id}`, label: i.title }))
  const plan = blocks.find(b => b.plan?.kind === 'line')?.plan ?? cards?.view
  const lastWrite = plan && plan.kind === 'line' ? plan.lastWrite : null
  return {
    title,
    jumps,
    tags,
    usesDays: blocks.some(b => DAY_BLOCKS.has(b.id)) || (cards?.cards.some(c => DAY_BLOCKS.has(c.id)) ?? false),
    written: lastWrite ? new Date(lastWrite).getTime() : null,
    // A card carries its own ask in its head (Owner 12-06: each widget brings its words, the head does not list them
    // all). The head keeps the asks of what draws no card head: a zero folded into the All clear row, the full forms
    // and the blocks drawn as themselves, in the order the page shows them.
    // A preset page asks as one: the questions of the whole group, under the preset's name.
    asks: preset && presetAsk(preset).length ? [{ id: preset.id, name: preset.name, ask: presetAsk(preset) }] : headAsks((cards?.cards.filter(c => sizeOf(c) === 'clear') ?? []).map(c => c.id).concat(spec.full, drawn.map(b => b.id))),
  }
}

/** A name the pairing lists, with its count in the window: null when not measured (why says why). */
export type ServedUse = { name: string; count: number | null; why?: string }

/** The preset's pairing (the registry's serves) with each one's use in the window: tool calls (mcp_tool_calls by tool),
 *  skill runs (skill_calls by skill), the hint kinds its hooks record (GET /api/v1/bus/guard-hints) and whether the
 *  pairing worked (outcome: met of met and missed). A page with no pairing has no row. */
export type HeadServes = {
  skills: ServedUse[]; tools: ServedUse[]; hooks: string[]; hints: ServedUse[]
  outcome: { label: string; met: number; of: number } | null
  days: number; reason: string | null
}

/** The readings a preset's pairing counts its use with. */
export function servesReadings(spec: BriefSpec): string[] {
  const s = spec.preset ? UI_PRESETS.find(p => p.id === spec.preset)?.serves : undefined
  return s ? [...(s.tools.length ? ['mcp_tool_calls'] : []), ...(s.skills.length ? ['skill_calls'] : [])] : []
}

/** skill_calls is counted from the hosts' heartbeats only since 2026-12-04 (14 runs of every skill together by 12-07):
 *  a window with fewer runs than this of every skill together is taken as not counting yet, not as 0 runs. */
const SKILL_CALLS_FLOOR = 10

export function headServes(spec: BriefSpec, hints: Read<GuardHints> | undefined, use?: Read<Evaluation>): HeadServes | null {
  const s = spec.preset ? UI_PRESETS.find(p => p.id === spec.preset)?.serves : undefined
  if (!s) return null
  const by = (name: string, label: string) => {
    const m = new Map<string, number>()
    if (use?.ok) for (const r of use.data.readings ?? []) if (r.name === name && r.value != null) m.set(r.labels?.[label] ?? '?', (m.get(r.labels?.[label] ?? '?') ?? 0) + r.value)
    return m
  }
  const useWhy = use == null ? 'not read' : use.ok ? null : `not read: ${use.reason}`
  const calls = by('mcp_tool_calls', 'tool')
  const runs = by('skill_calls', 'skill')
  const allRuns = [...runs.values()].reduce((a, b) => a + b, 0)
  const skillWhy = useWhy ?? (allRuns < SKILL_CALLS_FLOOR ? `skill_calls counted ${allRuns} run${allRuns === 1 ? '' : 's'} of every skill together in ${spec.days} d: it does not count yet` : null)
  const got = hints?.ok ? new Map(hints.data.kinds.map(k => [k.hint, k.count])) : null
  const o = s.outcome && got ? { label: s.outcome.label, met: got.get(s.outcome.met) ?? 0, of: (got.get(s.outcome.met) ?? 0) + (got.get(s.outcome.missed) ?? 0) } : null
  return {
    tools: s.tools.map(name => (useWhy ? { name, count: null, why: useWhy } : { name, count: calls.get(name) ?? 0 })),
    skills: s.skills.map(name => (skillWhy ? { name, count: null, why: skillWhy } : { name, count: runs.get(name) ?? 0 })),
    hooks: s.hooks,
    hints: Object.entries(s.hints ?? {}).map(([kind, label]) => ({ name: label, count: got ? got.get(kind) ?? 0 : null })),
    outcome: o && o.of > 0 ? o : null,
    days: spec.days,
    reason: hints == null ? 'hints not read' : hints.ok ? null : `hints not read: ${hints.reason}`,
  }
}

const useText = (u: ServedUse) => `${u.name} ${u.count ?? '–'}`

/** The pairing as one line of text, for get_brief's text face and the row's title alike. */
export function servesText(v: HeadServes): string {
  const list = (us: ServedUse[]) => us.map(useText).join(', ') || '–'
  const why = [...new Set([...v.skills, ...v.tools].flatMap(u => (u.why ? [u.why] : [])))]
  const hook = `hook ${v.hooks.join(', ') || '–'}${v.hints.length ? ` (${v.reason ?? v.hints.map(useText).join(', ')})` : ''}`
  const out = v.outcome ? ` · ${v.outcome.label} ${v.outcome.met} of ${v.outcome.of}` : ''
  return `${v.days} d: skill ${list(v.skills)} · MCP ${list(v.tools)} · ${hook}${out}${why.length ? ` · not measured: ${why.join('; ')}` : ''}`
}
