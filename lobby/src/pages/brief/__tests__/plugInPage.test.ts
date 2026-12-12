import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import type { Change } from 'bifrost-sdk/agents'
import { scopeTextFromPlatform } from '../agentText'
import { CHANGE_CALLS } from '../plugged'
import { CHANGES_PATH, standWith } from '../widgetChanges'
import { widgetSystem } from '../widgetSystem'
import saved from './saved/widget-readings.json'
import CATEGORIES from '../categories.json'

/*
 * sdk-audit 12-11 (first review on 5190): the Plug in page named try_change, which no tool of the platform is, and its
 * Domain form put domains into Bifrost, whose domains are the map's alone.
 */
const MCP = join(__dirname, '../../../../../mcp/platform/src')
// Every tool the platform's MCP server registers, by the name it is called.
const TOOLS = new Set(readdirSync(MCP).filter(f => f.endsWith('.ts')).flatMap(f => [...readFileSync(join(MCP, f), 'utf8').matchAll(/\breg\(\s*'([a-z_]+)'/g)].map(m => m[1]!)))
const get = async (path: string) => { if (path === CHANGES_PATH) return { changes: [] }; throw new Error(`HTTP 404 ${path}`) }
// The drawn widgets' files, as get_brief is handed them: the first call plugs them in for every call after.
const FILES = readdirSync(join(__dirname, '..', 'widgets')).filter(f => f.endsWith('.widget.ts')).map(f => join(__dirname, '..', 'widgets', f))
beforeAll(() => { standWith([]) })

describe('the Plug in page', () => {
  it('names the tools the platform has', async () => {
    expect(TOOLS.size).toBeGreaterThan(20)
    for (const t of Object.values(CHANGE_CALLS)) expect(TOOLS).toContain(t)
    const text = (await scopeTextFromPlatform('#brief?plug=widget', get, FILES))!
    const named = [...text.matchAll(/\b([a-z]+(?:_[a-z]+)+)\b/g)].map(m => m[1]!).filter(x => /change$/.test(x))
    expect(named.length).toBeGreaterThan(0)
    for (const t of named) expect(TOOLS).toContain(t)
  })

  it('counts where Bifrost still needs code to plug in, each kind a list (forms-acceptance 11)', async () => {
    const text = (await scopeTextFromPlatform('#brief?plug=widget', get, FILES))!, things = Object.keys(CATEGORIES.things).length
    const m = /^(\d+) places still need code to plug in: Goals (\d+) · Drawn widgets (\d+) · Can go bad (\d+) · A source's domain (\d+)\.$/m.exec(text)
    expect(m).not.toBeNull()
    const [all, goals, drawn, bad, of] = m!.slice(1).map(Number)
    expect([goals, bad, of]).toEqual([0, 0, things])
    expect(drawn).toBeGreaterThan(0)
    expect(all).toBe(goals! + drawn! + bad! + of!)
    expect(text).toMatch(/^- Drawn widgets \(\d+\): each draws its own picture/m)
  })

  it('takes no domain: they are the map’s, added by the catalog line', async () => {
    const text = (await scopeTextFromPlatform('#brief?plug=domain', get, FILES))!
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
