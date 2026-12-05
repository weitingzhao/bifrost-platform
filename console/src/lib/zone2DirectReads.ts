/**
 * ZONE-2 reading for 10-cockpit/I28: how many places in the Console still read the platform direct instead of through
 * the UI engine. A probe, not a gate: it counts and blocks nothing (scripts/zone2-direct-reads.ts prints it).
 *
 * What counts: a line of non-test source that calls a fetch helper with a literal /api/v1/ path and does not name a
 * write method on that line or the three after it (up to the next call). A file that also calls an engine read helper is "engine-wired" (its direct lines are
 * a platform fallback or a captured-read key); any other is "direct". A path the engine does not pass by design is
 * exempt (EXEMPT). Paths built in a variable are not seen, so the count is a floor.
 */

const CALL = /(authedFetch|serverFetch|viewerRead|fetchJson|apiGet|get)\([^)]*['`"]\/api\/v1\//
const WRITE = /method:\s*'(POST|PUT|DELETE|PATCH)'/i
const ENGINE = /ThroughEngine|readEngine[<(]|engineGet|engineServes/
/** said-stream is a long poll behind the transcripts gate; bus/stream the engine gives only as its own /traffic. */
export const EXEMPT = ['/api/v1/agentrt/said-stream', '/api/v1/bus/stream']
/** Files whose /api/v1/ paths are not a view's requests: hardware's are keys into what runtime-observation captured
 * through /engine/v1/hardware; reachBlock's get is injected (the page reads through the engine, briefReads.ts); briefText
 * is MCP get_brief's text face, read with the MCP process's own identity, not a view. */
export const EXEMPT_FILES = ['domains/owner/city/gen2/content/hardware.ts', 'pages/brief/reachBlock.ts', 'pages/brief/briefText.ts']

export type FileReading = { file: string; kind: 'direct' | 'engine-wired'; lines: number[] }
export type Zone2Reading = { direct_files: number; direct_lines: number; wired_files: number; wired_lines: number; files: FileReading[] }

/** The direct-read lines of one file (1-based), and whether the file is wired to the engine. */
export function readFile(file: string, text: string): FileReading | null {
  const lines: number[] = []
  if (EXEMPT_FILES.includes(file)) return null
  const all = text.split('\n')
  all.forEach((l, i) => {
    // The method may sit on the call's next lines (an init object written out).
    const after = all.slice(i + 1, i + 4)
    const stop = after.findIndex(a => CALL.test(a))
    const call = [l, ...(stop < 0 ? after : after.slice(0, stop))].join('\n')
    if (CALL.test(l) && !WRITE.test(call) && !EXEMPT.some(p => l.includes(p))) lines.push(i + 1)
  })
  if (lines.length === 0) return null
  return { file, kind: ENGINE.test(text) ? 'engine-wired' : 'direct', lines }
}

/** Whether a source path is counted: .ts/.tsx, not a test. */
export const counted = (path: string) => /\.tsx?$/.test(path) && !/(^|\/)__tests__\//.test(path) && !/\.test\.tsx?$/.test(path)

export function reading(files: FileReading[]): Zone2Reading {
  const of = (k: FileReading['kind']) => files.filter(f => f.kind === k)
  const sum = (fs: FileReading[]) => fs.reduce((n, f) => n + f.lines.length, 0)
  return {
    direct_files: of('direct').length, direct_lines: sum(of('direct')),
    wired_files: of('engine-wired').length, wired_lines: sum(of('engine-wired')),
    files: [...files].sort((a, b) => a.kind.localeCompare(b.kind) || a.file.localeCompare(b.file)),
  }
}
