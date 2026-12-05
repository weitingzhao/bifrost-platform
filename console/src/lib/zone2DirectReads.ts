/**
 * ZONE-2 reading for 10-cockpit/I28: how many places in the Console still read the platform direct instead of through
 * the UI engine. A probe, not a gate: it counts and blocks nothing (scripts/zone2-direct-reads.ts prints it).
 *
 * What counts: a line of non-test source that calls a fetch helper with a literal /api/v1/ path and does not name a
 * write method on the same line. A file that also calls an engine read helper is "engine-wired" (its direct lines are
 * a platform fallback or a captured-read key); any other is "direct". A path the engine does not pass by design is
 * exempt (EXEMPT). Paths built in a variable are not seen, so the count is a floor.
 */

const CALL = /(authedFetch|serverFetch|viewerRead|fetchJson|apiGet|get)\([^)]*['`"]\/api\/v1\//
const WRITE = /method:\s*'(POST|PUT|DELETE|PATCH)'/i
const ENGINE = /ThroughEngine|readEngine\(|engineGet/
/** said-stream is a long poll behind the transcripts gate; the engine does not pass it. */
export const EXEMPT = ['/api/v1/agentrt/said-stream']

export type FileReading = { file: string; kind: 'direct' | 'engine-wired'; lines: number[] }
export type Zone2Reading = { direct_files: number; direct_lines: number; wired_files: number; wired_lines: number; files: FileReading[] }

/** The direct-read lines of one file (1-based), and whether the file is wired to the engine. */
export function readFile(file: string, text: string): FileReading | null {
  const lines: number[] = []
  text.split('\n').forEach((l, i) => {
    if (CALL.test(l) && !WRITE.test(l) && !EXEMPT.some(p => l.includes(p))) lines.push(i + 1)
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
