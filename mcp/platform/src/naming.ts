/**
 * The tool naming rules (mcp/platform/naming.json, the only copy) and their judge. npm run gen:tools writes the
 * findings into api/internal/mcp/tools.json under naming, so a view reads them without judging names again.
 * Findings are probes: they mark a name and refuse nothing.
 */
import { readFileSync } from 'node:fs'

export interface NamingRules {
  version: number
  format: { pattern: string; max_length: number }
  verbs: { verb: string; kind: 'read' | 'write'; means: string }[]
  noun_first: { pattern: string; why: string }[]
  get_list: { not_plural: string[] }
  duplicates: { exempt: { tool: string; why: string }[] }
  outside: { server: string; why: string }[]
}

export interface NamingFinding {
  probe: 'format' | 'verb' | 'verb_level' | 'get_collection' | 'list_single' | 'duplicate'
  tool: string
  why: string
  kind?: 'across_slices' | 'slice_of_full'
  servers?: string[]
}

export interface DumpServer {
  name: string
  role: string
  tools: string[]
}

export function loadNamingRules(): NamingRules {
  return JSON.parse(readFileSync(new URL('../naming.json', import.meta.url), 'utf8')) as NamingRules
}

/** The verb a name starts with: wait_for counts as one word. */
export function verbOf(name: string): string {
  return name.startsWith('wait_for_') ? 'wait_for' : name.split('_')[0]
}

function isPlural(word: string, rules: NamingRules): boolean {
  return word.endsWith('s') && !rules.get_list.not_plural.includes(word)
}

/** Every finding for the tools of a dump (servers as gen:tools writes them, each tool's level by name). */
export function judgeNaming(
  servers: DumpServer[],
  levels: Map<string, string | null>,
  rules: NamingRules = loadNamingRules(),
): NamingFinding[] {
  const out: NamingFinding[] = []
  const format = new RegExp(rules.format.pattern)
  const nounFirst = rules.noun_first.map((n) => new RegExp(n.pattern))
  const kindOf = new Map(rules.verbs.map((v) => [v.verb, v.kind]))
  for (const name of [...levels.keys()].sort()) {
    if (!format.test(name) || name.length > rules.format.max_length) {
      out.push({ probe: 'format', tool: name, why: `not lower_snake_case of at most ${rules.format.max_length} characters` })
    }
    const verb = verbOf(name)
    const kind = kindOf.get(verb)
    if (!kind && !nounFirst.some((re) => re.test(name))) {
      out.push({ probe: 'verb', tool: name, why: `starts with "${verb}", which is not a verb in naming.json` })
    }
    const level = levels.get(name)
    if (kind === 'read' && level != null && level !== 'read') {
      out.push({ probe: 'verb_level', tool: name, why: `read verb "${verb}" on a ${level} tool` })
    } else if (kind === 'write' && level === 'read') {
      out.push({ probe: 'verb_level', tool: name, why: `write verb "${verb}" on a read tool` })
    }
    const last = name.split('_').at(-1) ?? ''
    if (verb === 'get' && isPlural(last, rules)) {
      out.push({ probe: 'get_collection', tool: name, why: `get_ names one object; "${last}" is a collection (list_)` })
    }
    if (verb === 'list' && !isPlural(last, rules)) {
      out.push({ probe: 'list_single', tool: name, why: `list_ names a collection; "${last}" is not a plural noun` })
    }
  }
  const exempt = new Set(rules.duplicates.exempt.map((e) => e.tool))
  const on = new Map<string, DumpServer[]>()
  for (const s of servers) for (const t of s.tools) on.set(t, [...(on.get(t) ?? []), s])
  for (const [name, ss] of [...on].sort(([a], [b]) => a.localeCompare(b))) {
    if (ss.length < 2 || exempt.has(name)) continue
    const others = ss.filter((s) => s.role !== 'full')
    const kind = others.length >= 2 ? 'across_slices' : 'slice_of_full'
    out.push({ probe: 'duplicate', tool: name, kind, servers: ss.map((s) => s.name).sort(), why: `on ${ss.length} servers` })
  }
  return out
}

/** What gen:tools writes under naming in tools.json. */
export function namingSection(servers: DumpServer[], levels: Map<string, string | null>) {
  const rules = loadNamingRules()
  const findings = judgeNaming(servers, levels, rules)
  const counts: Record<string, number> = {}
  for (const f of findings) counts[f.probe] = (counts[f.probe] ?? 0) + 1
  return {
    rules: 'mcp/platform/naming.json',
    version: rules.version,
    judged_tools: levels.size,
    outside: rules.outside,
    counts,
    findings,
  }
}
