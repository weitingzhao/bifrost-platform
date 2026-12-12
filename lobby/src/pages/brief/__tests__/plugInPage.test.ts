import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import type { Change } from 'bifrost-sdk/agents'
import { scopeTextFromPlatform } from '../agentText'
import { CHANGE_CALLS } from '../plugged'
import { CHANGES_PATH, standWith } from '../widgetChanges'
import { widgetSystem } from '../widgetSystem'
import saved from './saved/widget-readings.json'

/*
 * sdk-audit 12-11 (first review on 5190): the Plug in page named try_change, which no tool of the platform is, and its
 * Domain form put domains into Bifrost, whose domains are the map's alone.
 */
const MCP = join(__dirname, '../../../../../mcp/platform/src')
// Every tool the platform's MCP server registers, by the name it is called.
const TOOLS = new Set(readdirSync(MCP).filter(f => f.endsWith('.ts')).flatMap(f => [...readFileSync(join(MCP, f), 'utf8').matchAll(/\breg\(\s*'([a-z_]+)'/g)].map(m => m[1]!)))
const get = async (path: string) => { if (path === CHANGES_PATH) return { changes: [] }; throw new Error(`HTTP 404 ${path}`) }
beforeAll(() => { standWith([]) })

describe('the Plug in page', () => {
  it('names the tools the platform has', async () => {
    expect(TOOLS.size).toBeGreaterThan(20)
    for (const t of Object.values(CHANGE_CALLS)) expect(TOOLS).toContain(t)
    const text = (await scopeTextFromPlatform('#brief?plug=widget', get, []))!
    const named = [...text.matchAll(/\b([a-z]+(?:_[a-z]+)+)\b/g)].map(m => m[1]!).filter(x => /change$/.test(x))
    expect(named.length).toBeGreaterThan(0)
    for (const t of named) expect(TOOLS).toContain(t)
  })

  it('takes no domain: they are the map’s, added by the catalog line', async () => {
    const text = (await scopeTextFromPlatform('#brief?plug=domain', get, []))!
    expect(text).toMatch(/The domains of Bifrost come from its map: a domain is added there, by 0-2-catalog, never by this form\./)
    expect(text).not.toMatch(/^A domain:/m)
    const changes: Change[] = []
    const system = widgetSystem(get, { all: async () => changes, add: async c => { changes.push(c) } }, { calls: 'platform' })
    const tried = await system.try!({ change: 'put in', widget: { plug: 'domain', id: 'garden', name: 'Garden', keeper: 'x' } as never })
    expect(tried).not.toMatch(/^Passed/)
    expect(tried).toMatch(/come from its map[^]*0-2-catalog/)
  })
})

// sdk-audit 12-11, second review: All's table of domains still ended with No domain (Debt 2), from rows of lines in none.
describe('All’s table of domains', () => {
  it('has a row for each domain of the map and none other', async () => {
    // On the readings saved for the widgets' tests, as they were read.
    const { taken_at: at, reads } = saved as unknown as { taken_at: number; reads: Record<string, unknown> }
    const read = async (p: string) => { if (p === CHANGES_PATH) return { changes: [] }; if (reads[p] == null) throw new Error('HTTP 503'); return structuredClone(reads[p]) }
    const text = (await scopeTextFromPlatform('#brief?lead=all', read, [], at))!
    expect(text).toMatch(/^Law: Now/m)
    expect(text).not.toMatch(/^No domain:/m)
  })
})
