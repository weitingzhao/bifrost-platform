import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const CSS_FILES = [
  path.join(SRC, 'index.css'),
  path.join(SRC, 'styles/taskModeChrome.css'),
  path.join(SRC, 'styles/opsAppearance.css'),
  path.resolve(process.env.BIFROST_UI_DIR ?? path.resolve(SRC, '../../../bifrost-ui'), 'src/styles/bifrost-ui.css'),
  // main.tsx imports ops-look after bifrost-ui; it defines the Ops tokens (--chart-*, --widget-*, --ring)
  // that brief cards use without a fallback (code-health raw colours, 12-07).
  path.resolve(process.env.BIFROST_UI_DIR ?? path.resolve(SRC, '../../../bifrost-ui'), 'src/styles/ops-look.css'),
  // The six state colours (--state-*), which the Lobby's looks name (pages/brief/themes/tokens.ts).
  path.join(SRC, 'pages/brief/brief.css'),
]

/**
 * An undefined custom property does not degrade — it drops the whole
 * declaration. In SVG that means `fill` falls back to black and `stroke` to
 * none, which is how the Queue History "Ready" plot rendered as black blocks
 * with no line at all while `--color-info` went undefined. Nothing in lint,
 * tsc or the browser console reports it.
 *
 * A reference that carries its own fallback — var(--x, #38bdf8) — is safe by
 * construction and is not checked here.
 */
const KNOWN_UNDEFINED = new Map<string, string>([
  ['--accent', 'shadcn hover/selected background, never ported into the token block'],
  ['--color-entity-category', 'entity ring hue used by two cluster panels, never defined'],
])

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (/\.tsx?$/.test(entry.name)) out.push(full)
  }
  return out
}

/** Each scan reads its files once; the tests share the result instead of reading the tree again. */
function once<T>(compute: () => T): () => T {
  let value: T | undefined
  let done = false
  return () => {
    if (!done) { value = compute(); done = true }
    return value as T
  }
}

/**
 * Relative `@import`s, followed the way the bundler follows them.
 *
 * Reading only the files listed above made this test a list that goes stale
 * on someone else's refactor: `@bifrost/ui` 0.4.14 moved the semantic palette
 * into `styles/semantic.css`, `bifrost-ui.css` kept it with an `@import`, and
 * this scanner — which reads that file as text — lost four lamp tokens it had
 * always seen. The page still rendered them correctly; only the check broke.
 * Bare URLs (`@import "tailwindcss"`) are packages, not paths, and are skipped.
 */
function readCssWithImports(file: string, seen = new Set<string>()): string {
  const full = path.resolve(file)
  if (seen.has(full)) return ''
  seen.add(full)
  let css: string
  try {
    css = readFileSync(full, 'utf8')
  } catch {
    return '' // a package import resolved to a path that is not there
  }
  let out = css
  for (const m of css.matchAll(/@import\s+(?:url\()?["']([^"']+)["']\)?/g)) {
    const spec = m[1]
    if (!spec.startsWith('.') && !spec.startsWith('/')) continue
    out += `\n${readCssWithImports(path.resolve(path.dirname(full), spec), seen)}`
  }
  return out
}

const definedTokens = once(scanDefinedTokens)

function scanDefinedTokens(): Set<string> {
  const names = new Set<string>()
  const seen = new Set<string>()
  for (const file of CSS_FILES) {
    const css = readCssWithImports(file, seen)
    // Anchored on a declaration boundary: `.task-mode-trigger--accent:hover`
    // is a class selector, not a definition of `--accent`.
    for (const m of css.matchAll(/(?:^|[\s{;])(--[a-zA-Z0-9-]+)\s*:/gm)) names.add(m[1])
  }
  return names
}

/** Bare `var(--x)` only: a comma means the author supplied a fallback. */
const bareReferences = once(scanBareReferences)

function scanBareReferences(): Map<string, string[]> {
  const refs = new Map<string, string[]>()
  const self = fileURLToPath(import.meta.url)
  for (const file of walk(SRC)) {
    if (file === self) continue // this scanner's own prose is data, not usage
    const body = readFileSync(file, 'utf8')
    if (!body.includes('var(--')) continue
    for (const m of body.matchAll(/var\((--[a-zA-Z0-9-]+)\)/g)) {
      const where = refs.get(m[1]) ?? []
      where.push(path.relative(SRC, file))
      refs.set(m[1], where)
    }
  }
  return refs
}

// 2026-12-02: "are all defined in the token layer" ran 16.2 s on a loaded CI shard (unit-b10d4c9c71bb76ae-186, past the
// 15 s limit); each test read every source file again. One read per scan, shared by the tests.
// 2026-12-03: 9.1 s in ci-full-95cbddd5e5f2-20261203 on a loaded node, beside materialFrames' timeout; it scans the
// whole tree too, so it gets the same bound rather than the 15 s every test has.
describe('CSS custom properties referenced without a fallback', { timeout: 60_000 }, () => {
  it('are all defined in the token layer', () => {
    const defined = definedTokens()
    const undefinedRefs = [...bareReferences()]
      .filter(([name]) => !defined.has(name) && !KNOWN_UNDEFINED.has(name))
      .map(([name, files]) => `${name} — ${[...new Set(files)].join(', ')}`)
    expect(undefinedRefs).toEqual([])
  })

  it('keeps the known-undefined list shrinking, never growing', () => {
    const defined = definedTokens()
    const referenced = bareReferences()
    // A ratchet is only a ratchet if entries leave it: once a token is defined
    // or its last bare reference goes, it must come off this list.
    const stale = [...KNOWN_UNDEFINED.keys()].filter(
      (name) => defined.has(name) || !referenced.has(name),
    )
    expect(stale).toEqual([])
  })

  it('defines the semantic status hues the market-data plots draw with', () => {
    const defined = definedTokens()
    for (const name of ['--color-info', '--color-success', '--color-danger', '--color-warning']) {
      expect(defined.has(name), `${name} must be defined`).toBe(true)
    }
  })
})
