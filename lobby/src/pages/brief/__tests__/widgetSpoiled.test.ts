import { writeFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import '../widgetModules'
import { goesBadFrom } from '../check/goesBad'
import { WIDGET_BLOCKS } from '../plugged'
import saved from './saved/widget-readings.json'

/*
 * Break it, at merge: every widget's saved reading is spoiled, as the hourly check spoils what it has just read
 * (check/goesBad.ts, scripts/lobby-check.ts), and each widget is answered. What counts on the page is the check's, kept
 * with its report: nothing of it is in a file to be written again by hand (sdk-audit m_01M9KKVPKT, 2).
 * A new widget's reading is saved by scripts/save-widget-readings.mts.
 */

// The blocks read the clock themselves, and the suite's is ten years on (clockShift): to them every date saved is old.
vi.useFakeTimers({ toFake: ['Date'], now: saved.taken_at })

describe('every widget can go bad', async () => {
  const reads = new Map(Object.entries(saved.reads as Record<string, unknown>))
  const out = await goesBadFrom(reads, saved.taken_at)
  if (process.env.SAY) writeFileSync(process.env.SAY, Object.entries(out.why).map(([id, why]) => `${id} ${out.by[id] ?? null} ${why}`).join('\n'))

  it('each widget whose reading says something is answered, true or false', () => {
    const answered = WIDGET_BLOCKS.filter(b => b.id in out.by).length
    expect(answered).toBeGreaterThan(WIDGET_BLOCKS.length / 2)
    for (const [id, can] of Object.entries(out.by)) expect(typeof can, id).toBe('boolean')
  })
  it('every reading a widget is drawn from is saved: npx tsx scripts/save-widget-readings.mts <console>', () => expect(out.unread).toEqual([]))
})
