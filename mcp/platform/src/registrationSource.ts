import { readFileSync } from 'node:fs'

/**
 * For tests that read how a tool is registered: index.ts and every module it hands its reg to
 * (`registerXTools(reg)`), in call order, as one text. Tool registrations moved out of index.ts into
 * register*.ts (MCP line, 2026-12-07); the console's mcpStdioParity test follows the same calls.
 */
export function registrationSource(): string {
  const read = (file: string) => readFileSync(new URL(`./${file}`, import.meta.url), 'utf8')
  const index = read('index.ts')
  const sources = [index]
  for (const [, fn] of index.matchAll(/^(register\w+)\(reg\)/gm)) {
    const from = index.match(new RegExp(`import \\{[^}]*\\b${fn}\\b[^}]*\\} from '\\./(\\w+)\\.js'`))
    if (from == null) throw new Error(`${fn}(reg) is called but its module is not imported`)
    sources.push(read(`${from[1]}.ts`))
  }
  return sources.join('\n')
}
