/**
 * The tool naming rules (mcp/platform/naming.json, the only copy) and their judge. npm run gen:tools writes the
 * findings into api/internal/mcp/tools.json under naming, so a view reads them without judging names again.
 * Findings are probes: they mark a name and refuse nothing. A finding naming.json keeps, with its reason, is listed
 * under naming.kept instead of naming.findings.
 */
import { readFileSync } from 'node:fs'

export interface NamingRules {
  version: number
  format: { pattern: string; max_length: number }
  verbs: { verb: string; kind: 'read' | 'write'; means: string }[]
  noun_first: { pattern: string; why: string }[]
  get_list: { not_plural: string[] }
  nouns: { aliases?: Record<string, string[]> }
  kept?: { entries: { tool: string; probe: string; reason: string }[] }
  duplicates: { exempt: { tool: string; why: string }[] }
  outside: { server: string; why: string }[]
  probes: { id: string; what: string }[]
}

export interface NamingFinding {
  probe: 'format' | 'verb' | 'verb_level' | 'get_collection' | 'list_single' | 'noun_route' | 'duplicate'
  tool: string
  why: string
  kind?: 'across_slices' | 'slice_of_full'
  servers?: string[]
  /** duplicate: the server that keeps the tool (naming.json duplicates.rule). */
  home?: string
}

/** A tool as tools.json carries it: what the judge reads. */
export interface JudgedTool {
  name: string
  level: string | null
  route: string | null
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

/** A word compared singular (naming.json nouns.match). */
export function singular(w: string): string {
  if (w.endsWith('ies')) return `${w.slice(0, -3)}y`
  if (w.endsWith('ses') || w.endsWith('xes')) return w.slice(0, -2)
  if (w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1)
  return w
}

/** The words of a route that can name a domain object; empty for a wildcard route. */
export function routeWords(route: string): Set<string> {
  const out = new Set<string>()
  for (const seg of route.split('/')) {
    if (!seg || seg === 'api' || seg === 'v1' || seg === '*' || seg.startsWith('{')) continue
    for (const w of seg.split(/[-_]/)) if (w) out.add(singular(w))
  }
  return out
}

/** A route's words plus the words naming.json nouns.aliases gives for them. */
function routeWordsWithAliases(route: string, rules: NamingRules): Set<string> {
  const words = routeWords(route)
  for (const w of [...words]) for (const a of rules.nouns.aliases?.[w] ?? []) words.add(singular(a))
  return words
}

/** The words after a name's verb; every word of a noun-first name (whoami, <server>_mcp_health), which has none. */
function nounWords(name: string, rules: NamingRules): string[] {
  const words = name.split('_')
  const verb = verbOf(name)
  if (!rules.verbs.some((v) => v.verb === verb)) return words
  return words.slice(verb === 'wait_for' ? 2 : 1)
}

/** Every finding for the tools of a dump (servers and tools as gen:tools writes them). */
export function judgeNaming(servers: DumpServer[], tools: JudgedTool[], rules: NamingRules = loadNamingRules()): NamingFinding[] {
  const out: NamingFinding[] = []
  const levels = new Map(tools.map((t) => [t.name, t.level]))
  const routes = new Map(tools.map((t) => [t.name, t.route]))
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
    const route = routes.get(name)
    const words = route ? routeWordsWithAliases(route, rules) : new Set<string>()
    if (words.size > 0 && !nounWords(name, rules).some((w) => words.has(singular(w)))) {
      out.push({ probe: 'noun_route', tool: name, why: `no word of the name is in its route ${route}` })
    }
  }
  const exempt = new Set(rules.duplicates.exempt.map((e) => e.tool))
  const on = new Map<string, DumpServer[]>()
  for (const s of servers) for (const t of s.tools) on.set(t, [...(on.get(t) ?? []), s])
  for (const [name, ss] of [...on].sort(([a], [b]) => a.localeCompare(b))) {
    if (ss.length < 2 || exempt.has(name)) continue
    const others = ss.filter((s) => s.role !== 'full')
    const kind = others.length >= 2 ? 'across_slices' : 'slice_of_full'
    const home = ss.find((s) => s.role === 'full')?.name ?? ss.map((s) => s.name).sort()[0]
    out.push({ probe: 'duplicate', tool: name, kind, servers: ss.map((s) => s.name).sort(), home, why: `on ${ss.length} servers` })
  }
  return out
}

/** What gen:tools writes under naming in tools.json. */
export function namingSection(servers: DumpServer[], tools: JudgedTool[]) {
  const rules = loadNamingRules()
  const all = judgeNaming(servers, tools, rules)
  const keep = new Map((rules.kept?.entries ?? []).map((k) => [`${k.probe}:${k.tool}`, k.reason]))
  const findings = all.filter((f) => !keep.has(`${f.probe}:${f.tool}`))
  const kept = all.filter((f) => keep.has(`${f.probe}:${f.tool}`)).map((f) => ({ ...f, reason: keep.get(`${f.probe}:${f.tool}`)! }))
  const matched = new Set(all.map((f) => `${f.probe}:${f.tool}`))
  const count = (fs: NamingFinding[]) => {
    const c: Record<string, number> = {}
    for (const f of fs) c[f.probe] = (c[f.probe] ?? 0) + 1
    return c
  }
  return {
    rules: 'mcp/platform/naming.json',
    version: rules.version,
    judged_tools: tools.length,
    // Tools a probe could not judge, by probe: noun_route needs a route.
    unjudged: { noun_route: tools.filter((t) => !t.route || routeWords(t.route).size === 0).map((t) => t.name).sort() },
    outside: rules.outside,
    counts: count(findings),
    findings,
    kept_counts: count(kept),
    kept,
    // A kept entry with no finding left (the tool renamed, removed or now well named): delete it from naming.json.
    kept_stale: (rules.kept?.entries ?? []).filter((k) => !matched.has(`${k.probe}:${k.tool}`)).map((k) => `${k.probe}:${k.tool}`),
  }
}
