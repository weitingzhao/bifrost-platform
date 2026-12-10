import { describe, expect, it, vi } from 'vitest'
import { PLUGS } from 'bifrost-sdk/agents'
import saved from './saved/widget-readings.json'
import { buildBlocks } from '../briefModel'
import { parseBriefHash } from '../briefSpec'
import { readBriefSources } from '../briefText'
import { blocksOf } from '../plugged'
import { cardRead, rowsAddress } from '../scopeReads'
import '../widgetModules'

/*
 * m_01M9H28GH2 (2026-12-10): "150 unread in 25 mailboxes", and opened, "0 unread letters in 0 mailboxes": the rows were
 * of the line that keeps the widget, the number of everybody's. What opens says the number it opens from.
 */
const { taken_at: NOW, reads } = saved as unknown as { taken_at: number; reads: Record<string, unknown> }
vi.useFakeTimers({ toFake: ['Date'], now: NOW })
const get = async (p: string) => { if (reads[p] == null) throw new Error('HTTP 503'); return structuredClone(reads[p]) }
const blockAt = async (id: string, address: string) => {
  const spec = parseBriefHash(address), { sources } = await readBriefSources(spec, get as never)
  const b = buildBlocks(spec, sources as never).find(x => x.id === id)
  return b && { title: b.title, summary: b.summary, rows: 'rows' in b ? b.rows : null }
}
describe('the rows a widget opens are those its number counts', () => {
  const ids = [...new Set(PLUGS.filter(p => !p.formed && !p.of_domain).flatMap(p => blocksOf(p.id)))]
  it.each(ids)('%s', async id => {
    const rows = await blockAt(id, rowsAddress(id, 'sdk-widget-shell'))
    expect(rows).toBeDefined()
    expect(rows).toEqual(await blockAt(id, cardRead(null, [id], null).address))
  })
})
