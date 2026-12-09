import { describe, expect, it } from 'vitest'
import { parseBriefHash } from '../briefSpec'
import type { Block, BriefSources } from '../briefCells'
import { serviceCard } from '../stationBlocks'

// 2026-12-08, task m_01M9BE7PV0GF3514ZDJ2G5H9HF (Brief spec v1.3 §1a, part C): the eight services kind blocks each get
// a card worked out from the table their block built, so card and table say one count.
const spec = parseBriefHash('#brief?b=services-outcomes@s')
const src = {} as BriefSources
const blk = (id: string, columns: string[], rows: Block['rows'], over: Partial<Block> = {}): Block => ({ id, title: id, columns, rows, source: '', ...over })
const t = (text: string, tone?: 'muted') => ({ text, ...(tone ? { tone } : {}) })

describe('services kind cards', () => {
  it('outcomes: total records, the split, and the laws with failures', () => {
    const c = serviceCard(blk('services-outcomes', ['Law', 'Done', 'Failed', 'Refused', 'Before'], [[t('LAW-6'), t('7'), t('2'), t('0', 'muted'), t('–')], [t('LAW-5'), t('3'), t('0', 'muted'), t('1'), t('–')]]), spec, src)!
    expect([c.main.value, c.say, c.state, c.exceptions.map(e => e.text)]).toEqual(['13', '10 done · 2 failed · 1 refused', 'watch', ['LAW-6: 2 failed']])
  })
  it('tools: calls, and the tools nobody called as one exception', () => {
    const c = serviceCard(blk('services-tools', ['Tool', 'Calls', 'Before', 'Failed'], [[t('get_brief'), t('9'), t('–'), t('0%')], [t('whoami'), t('3'), t('–'), t('0%')], [{ text: '2 not called', sub: 'a, b', span: 4 }]]), spec, src)!
    expect([c.main.value, c.say, c.exceptions.map(e => e.text)]).toEqual(['12', '2 tools called, 2 not; most: get_brief 9 · whoami 3', ['2 tools not called']])
  })
  it('a block that read nothing is unmeasured, never 0', () => {
    const c = serviceCard(blk('services-users', ['Harness'], [], { empty: 'calls not read: 502' }), spec, src)!
    expect([c.main.value, c.state]).toEqual(['–', 'unmeasured'])
    const z = serviceCard(blk('services-users', ['Harness'], [], { empty: 'no MCP call in either window' }), spec, src)!
    expect([z.main.value, z.zero]).toEqual(['0', true])
  })
  it('can: how many run at once', () => {
    const c = serviceCard(blk('services-can', ['Action', 'How', 'Owner'], [[t('a'), t('direct'), t('yours')], [t('b'), t('card'), t('ops')], [t('c'), t('Owner card'), t('ops')]]), spec, src)!
    expect([c.main.value, c.say]).toEqual(['1/3', '1 become a card · 1 an Owner card · 1 yours'])
  })
})
