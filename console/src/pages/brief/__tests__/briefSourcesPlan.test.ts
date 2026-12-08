import { describe, expect, it } from 'vitest'
import { UI_BLOCKS, UI_PRESETS } from '../blockRegistry'
import { parseBriefHash } from '../briefSpec'
import { type BriefPlan, briefPlan, readBriefSources } from '../briefText'
import type { BriefSources } from '../briefModel'

/*
 * 12-06 21:37 CT, PROD: get_brief's text for the station's page said "not read" for its desk, its asks, the doorbell
 * and the hints, while the page showed numbers. briefPlan marked six sources the text reader never read; the page read
 * them on its own. Every source a plan marks must be in what readBriefSources hands buildBlocks (a failed read is a
 * reason there, never absent), for every registered block and preset.
 */

/** Each plan mark and the source fields it feeds. tasks is left out: it is read only once the roster names the
 *  line's session, and this fake platform answers nothing. */
const FEEDS: Partial<Record<keyof BriefPlan, (keyof BriefSources)[]>> = {
  tools: ['mcpTools'],
  actions: ['actions'],
  hooks: ['hooks'],
  instruments: ['instruments'],
  overview: ['mcpOverview', 'servicesManifest'],
  sessions: ['sessionManifests'],
  reach: ['reach'],
  releaseWindow: ['releaseWindow'],
  ledger: ['ledger', 'cards'],
  lineage: ['lineage'],
  debt: ['debt'],
  debtAll: ['debtAll'],
  scanPlaces: ['scanPlaces'],
  owner: ['ownerRequests', 'ownerQuestions'],
  stationTasks: ['stationTasks'],
  stationAsks: ['stationAsks'],
  compute: ['computeReadings'],
  approvals: ['approvalReadings'],
  busObserve: ['busObserve'],
  mailboxes: ['mailboxes'],
  map: ['mapPool', 'mapIndex'],
  mapStatus: ['mapStatus'],
  mapOff: ['mapOffPool'],
  auditTasks: ['auditTasks'],
  issues: ['ownerIssues'],
  allIdle: ['allIdle'],
  hints: ['guardHints'],
  ciLineage: ['ciLineage'],
  workforce: ['workforce'],
  foundationStatus: ['foundationStatus'],
  foundationAcceptance: ['foundationAcceptance'],
  capabilities: ['capabilities'],
  lines: ['ledgerLines'],
  seats: ['seats'],
  series: ['series'],
}

const marked = (v: BriefPlan[keyof BriefPlan]) => (Array.isArray(v) ? v.length > 0 : v != null && v !== false)

const addresses = [...UI_BLOCKS.map(b => b.url), ...UI_PRESETS.map(p => p.url)].filter((u): u is string => typeof u === 'string' && u.startsWith('#brief'))

describe('the text face reads every source its plan marks', () => {
  it('has addresses to check', () => {
    expect(addresses.length).toBeGreaterThan(10)
  })

  it.each(addresses)('%s', async hash => {
    const spec = parseBriefHash(hash)
    const plan = briefPlan(spec)
    const { sources } = await readBriefSources(spec, () => Promise.reject(new Error('HTTP 503')))
    const missing = (Object.keys(FEEDS) as (keyof BriefPlan)[])
      .filter(k => marked(plan[k]))
      .flatMap(k => FEEDS[k]!.filter(f => sources[f] === undefined).map(f => `${String(k)} → ${String(f)}`))
    expect(missing).toEqual([])
  })
})
