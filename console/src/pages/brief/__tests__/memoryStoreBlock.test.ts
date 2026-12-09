import { describe, expect, it } from 'vitest'
import { memoryStoreBlock, memoryStoreOf, MEMORY_STORE_SOURCE } from '../memoryStoreBlock'
import { parseBriefHash } from '../briefSpec'
import type { BriefSources } from '../briefCells'

// 2026-12-09, 8-2-comm-desk (task m_01M9CRG3XD5YJT9GXFVQSSNNXQ): memory-store made by scripts/ui-blocks/new_block.py
// --source --shape object (Brief spec 3b). ANSWER is PROD's coord.ReadMemoryReadings read 12-09 00:45 CT, whole; read with
// no roster, so table_known is false (on the platform the map has read the table and no_home is judged: HOMED).

const now = Date.parse('2026-12-09T07:00:00Z')
const spec = parseBriefHash('#brief?b=memory-store')
const key = `src:${MEMORY_STORE_SOURCE.name}` as const
const ANSWER = {"at": "2026-12-09T06:45:52.553391Z", "entries": 650, "active": 649, "by_domain": {"approvals": 29, "audit": 1, "cockpit": 3, "compute": 21, "console": 1, "coordination": 148, "delivery": 18, "foundation": 91, "lineage": 3, "payload": 82, "plan": 60, "station": 44, "ui": 96, "verification": 53}, "by_layer": {"all": 7, "domain": 643}, "with_source": 626, "by_clause": {"LAW-1.5": {"interpretation": 1}, "LAW-10.3": {"interpretation": 1}, "LAW-15.1": {"interpretation": 1}, "LAW-18.1": {"precedent": 1}, "LAW-5.3": {"precedent": 1}, "LAW-5.4": {"interpretation": 1}}, "table_known": false, "no_home": [], "writes": 687, "cross_domain_writes": 370, "unseated_writes": 9, "read_by_other_domain": 2, "as_contract": 0, "contract_share": 0, "unseated_reads": 83, "by_host": [{"host": "Visions-MBP", "harness": "claude", "files": 596, "without_entry": 6, "at": "2026-12-03T16:19:24Z", "by": "thread:local_f6f0f02b-092c-4c76-b68d-57f5b4c1a7f0"}, {"host": "Visions-MBP", "harness": "codex", "files": 0, "without_entry": 0, "at": "2026-12-03T16:19:24Z", "by": "thread:local_f6f0f02b-092c-4c76-b68d-57f5b4c1a7f0"}], "without_entry": 6, "noted": {"weeks": [{"week": "2026-11-30", "turns": 30, "said": 32, "unwritten": 11}, {"week": "2026-12-07", "turns": 14, "said": 15, "unwritten": 7}], "zero_weeks": 0, "said": 47, "unwritten": 18}, "note": "the map has not read the ownership table and roster yet: no_home is not judged and no writer is seated"}
const HOMED = { ...ANSWER, table_known: true, no_home: ['mem_01ABC'], note: undefined }
const sources = (body: unknown | null) => ({ evaluation: { ok: true, data: { readings: [] } }, [key]: body == null ? { ok: false, reason: 'memory readings: HTTP 502' } : { ok: true, data: memoryStoreOf(body) } }) as unknown as BriefSources

describe('memory-store', () => {
  it('says the active entries, and the route\'s counts of notes written nowhere and local files not in the store', () => {
    const b = memoryStoreBlock('memory-store', spec, sources(ANSWER), now)
    expect(b.card).toMatchObject({ state: 'watch', main: { value: '649', unit: 'entries' } })
    expect(b.card!.say).toBe('649 active entries in 14 domains; 687 writes, 370 into another domain. Homes not judged: the map has not read the ownership table.')
    expect(b.card!.exceptions.map(e => [e.key, e.text, e.aside])).toEqual([
      ['you', '7 noted, written nowhere', 'week of 2026-12-07'],
      ['idle', '6 local files not in the store', 'Visions-MBP'],
    ])
  })

  it('names the entries with no home once the map has read the table', () => {
    const b = memoryStoreBlock('memory-store', spec, sources(HOMED), now)
    expect(b.card!.exceptions[0]).toMatchObject({ key: 'you', text: '1 with no home domain', aside: 'mem_01ABC' })
    expect(b.rows.find(r => r[0]!.text === 'No home domain')![1]!.text).toBe('mem_01ABC')
  })

  it('lists every reading in the full form, a row a host and a week', () => {
    const b = memoryStoreBlock('memory-store', spec, sources(ANSWER), now)
    expect(b.rows.map(r => r[0]!.text)).toEqual(['Entries', 'By domain', 'By layer', 'With a source file', 'No home domain', 'Writes', 'Read by another domain',
      'Local files, Visions-MBP (claude)', 'Local files, Visions-MBP (codex)', 'Noted, week of 2026-11-30', 'Noted, week of 2026-12-07'])
    expect(b.rows[1]![1]!.text).toMatch(/^coordination 148 · ui 96 · foundation 91/)
  })

  it('nothing written nowhere and every file in the store is clear', () => {
    const quiet = { ...HOMED, no_home: [], without_entry: 0, by_host: [], noted: { ...ANSWER.noted, weeks: [{ week: '2026-12-07', turns: 3, said: 3, unwritten: 0 }] } }
    expect(memoryStoreBlock('memory-store', spec, sources(quiet), now).card).toMatchObject({ state: 'clear', exceptions: [] })
  })

  it('a failed read says why, with no rows', () => {
    const b = memoryStoreBlock('memory-store', spec, sources(null), now)
    expect(b.rows).toEqual([])
    expect(b.card).toMatchObject({ state: 'unmeasured', say: 'read failed: memory readings: HTTP 502' })
  })

  it('refuses what is not one object, an answer without its counts, and one that says it could not look', () => {
    expect(() => memoryStoreOf([ANSWER])).toThrow(/not one object/)
    expect(() => memoryStoreOf({ entries: 1 })).toThrow(/no active/)
    expect(() => memoryStoreOf({ error: 'db down' })).toThrow('db down')
  })
})
