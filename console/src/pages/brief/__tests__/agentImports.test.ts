import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { expect, it } from 'vitest'

// sdk-map-ui/I14, 2026-12-09: a widget imported react, and get_brief of every summary page failed in every session. The
// MCP server loads these files from a checkout where no package of the Console's is installed, which CI's is not.
const BRIEF = resolve(__dirname, '..')
const files = ['agentText.ts', 'briefSpec.ts', ...readdirSync(resolve(BRIEF, 'widgets')).filter(f => f.endsWith('.widget.ts')).map(f => `widgets/${f}`)].map(f => resolve(BRIEF, f))

/** What a file imports when it runs: its types' imports are gone by then. */
const importsOf = (file: string): string[] => {
  const src = readFileSync(file, 'utf8')
  return [...src.matchAll(/^(?:import|export)\s+(?!type\b)(?:([^'"]*?)\s*from\s*)?['"]([^'"]+)['"]/gm)]
    .filter(([, what]) => !(what && /^\{[^}]*\}$/.test(what) && what.slice(1, -1).split(',').map(x => x.trim()).filter(Boolean).every(x => x.startsWith('type '))))
    .map(m => m[2]!)
}

it('what get_brief loads imports no package of the Console\'s', () => {
  const seen = new Set<string>(), packages: string[] = []
  const visit = (file: string) => {
    if (seen.has(file)) return
    seen.add(file)
    // Its markup is react's once it is built.
    if (file.endsWith('.tsx')) packages.push(`${file.slice(BRIEF.length + 1)}: react`)
    for (const to of importsOf(file)) {
      // The engine, which the server has by itself (mcp/platform/src/enginePackage.ts).
      if (to === 'bifrost-sdk/agents') continue
      if (!to.startsWith('.')) { packages.push(`${file.slice(BRIEF.length + 1)}: ${to}`); continue }
      const at = resolve(dirname(file), to), found = [at, `${at}.ts`, `${at}.tsx`, `${at}/index.ts`].find(f => existsSync(f) && /\.\w+$/.test(f))
      if (found && /\.tsx?$/.test(found)) visit(found)
    }
  }
  files.forEach(visit)
  expect(seen.size).toBeGreaterThan(50)
  expect(packages).toEqual([])
})
