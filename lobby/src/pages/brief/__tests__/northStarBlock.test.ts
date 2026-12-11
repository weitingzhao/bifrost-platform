import { describe, expect, it } from 'vitest'
import { northStarBlock, northStarOf, NORTH_STAR_SOURCE } from '../northStarBlock'
import { parseBriefHash } from '../briefSpec'
import type { BriefSources } from '../briefCells'

// 2026-12-09, 5-approvals: north-star made by scripts/ui-blocks/new_block.py --source --shape object (Brief spec 3b).
// Both answers are what the platform's own handler computes (ledger.Routes.northStar on the embedded northstar.json,
// marshalled as HandleNorthStar writes it). FILE_ONLY: no audit conclusion and no item linked, which is what the file
// holds today (every rung's items empty): every rung unknown. R1_AUDITED: the inputs of northstar_internal_test.go, the
// audit concluding 达到 on north-star/R1 and one open item linked to R2. Not captured from PROD: the route needs a token
// this session has no way to hold; the shape is the handler's, byte for byte.
const FILE_ONLY = {
  statement: "You set the goals; the crew keeps turning them into real results, with less of your attention and less cost each time.",
  ideal: "The Owner sets goals, rules and risk bounds and keeps the irreversible calls; within that, the crew understands the need, plans, picks who does it, delivers, checks the result in use, and lets the record shape the next assignment. Models, tools and providers can change; knowledge, responsibility and results keep adding up.",
  rungs: [
    {"id": "R1","title": "See clearly","accumulates": "Delivery, rework, human and management cost are reliably recorded.","breakthrough": "Evidence can say whether a kind of work is worth it and which way of doing it pays better.","items": [],"state": {"status": "unknown","status_reason": "unmeasured: no audit conclusion and no ledger item linked","evidence": [],"progress": null},"rollup": {"items_done": 0,"items_open": 0,"items_unknown": 0,"items_not_started": 0,"items_total": 0,"items_unread": 0,"items_counts_unread": 0,"items_shipped_verifying": 0,"items_verify_overdue": 0,"items_delivered": 0,"percent_delivered": null,"by_state": {"boundary": 0,"fail": 0,"ok": 0,"pending": 0,"unknown": 0,"warn": 0},"commits_done": 0,"commits_total": 0,"percent_done": null,"rule": "items-v3: items_done / (items_done + items_open + items_not_started); items nothing measures (measured_by none or self) are left out; none while any item is not read yet (items_unread)","measured_by": {"commits": 0,"items": 0,"none": 0,"reading": 0,"self": 0}},"linked": []},
    {"id": "R2","title": "Deliver","accumulates": "Real small tasks repeatedly run from need to acceptance and feedback in use.","breakthrough": "One goal within the grants becomes a usable result without the Owner chasing, relaying or carrying anything along the way.","items": [],"state": {"status": "unknown","status_reason": "unmeasured: no audit conclusion and no ledger item linked","evidence": [],"progress": null},"rollup": {"items_done": 0,"items_open": 0,"items_unknown": 0,"items_not_started": 0,"items_total": 0,"items_unread": 0,"items_counts_unread": 0,"items_shipped_verifying": 0,"items_verify_overdue": 0,"items_delivered": 0,"percent_delivered": null,"by_state": {"boundary": 0,"fail": 0,"ok": 0,"pending": 0,"unknown": 0,"warn": 0},"commits_done": 0,"commits_total": 0,"percent_done": null,"rule": "items-v3: items_done / (items_done + items_open + items_not_started); items nothing measures (measured_by none or self) are left out; none while any item is not read yet (items_unread)","measured_by": {"commits": 0,"items": 0,"none": 0,"reading": 0,"self": 0}},"linked": []},
    {"id": "R3","title": "Assign well","accumulates": "Qualifications, on-the-job records and quota pools feed back into assignment.","breakthrough": "Who does a kind of task shifts with records and resources, quality holds, and human or end-to-end cost falls.","items": [],"state": {"status": "unknown","status_reason": "unmeasured: no audit conclusion and no ledger item linked","evidence": [],"progress": null},"rollup": {"items_done": 0,"items_open": 0,"items_unknown": 0,"items_not_started": 0,"items_total": 0,"items_unread": 0,"items_counts_unread": 0,"items_shipped_verifying": 0,"items_verify_overdue": 0,"items_delivered": 0,"percent_delivered": null,"by_state": {"boundary": 0,"fail": 0,"ok": 0,"pending": 0,"unknown": 0,"warn": 0},"commits_done": 0,"commits_total": 0,"percent_done": null,"rule": "items-v3: items_done / (items_done + items_open + items_not_started); items nothing measures (measured_by none or self) are left out; none while any item is not read yet (items_unread)","measured_by": {"commits": 0,"items": 0,"none": 0,"reading": 0,"self": 0}},"linked": []},
    {"id": "R4","title": "Run several products","accumulates": "Product goals, budgets and queues are coordinated; exceptions are bounded.","breakthrough": "Several products move on, work within the grants keeps running while the Owner is offline, and exceptions are plain to see.","items": [],"state": {"status": "unknown","status_reason": "unmeasured: no audit conclusion and no ledger item linked","evidence": [],"progress": null},"rollup": {"items_done": 0,"items_open": 0,"items_unknown": 0,"items_not_started": 0,"items_total": 0,"items_unread": 0,"items_counts_unread": 0,"items_shipped_verifying": 0,"items_verify_overdue": 0,"items_delivered": 0,"percent_delivered": null,"by_state": {"boundary": 0,"fail": 0,"ok": 0,"pending": 0,"unknown": 0,"warn": 0},"commits_done": 0,"commits_total": 0,"percent_done": null,"rule": "items-v3: items_done / (items_done + items_open + items_not_started); items nothing measures (measured_by none or self) are left out; none while any item is not read yet (items_unread)","measured_by": {"commits": 0,"items": 0,"none": 0,"reading": 0,"self": 0}},"linked": []},
    {"id": "R5","title": "Grow stronger","accumulates": "Delivery experience, memory and replacement drills keep accumulating.","breakthrough": "A model or member can be swapped and the work still holds; the same spend buys better results, and the overhead does not eat the gain.","items": [],"state": {"status": "unknown","status_reason": "unmeasured: no audit conclusion and no ledger item linked","evidence": [],"progress": null},"rollup": {"items_done": 0,"items_open": 0,"items_unknown": 0,"items_not_started": 0,"items_total": 0,"items_unread": 0,"items_counts_unread": 0,"items_shipped_verifying": 0,"items_verify_overdue": 0,"items_delivered": 0,"percent_delivered": null,"by_state": {"boundary": 0,"fail": 0,"ok": 0,"pending": 0,"unknown": 0,"warn": 0},"commits_done": 0,"commits_total": 0,"percent_done": null,"rule": "items-v3: items_done / (items_done + items_open + items_not_started); items nothing measures (measured_by none or self) are left out; none while any item is not read yet (items_unread)","measured_by": {"commits": 0,"items": 0,"none": 0,"reading": 0,"self": 0}},"linked": []},
  ],
  next: "R1",
  computed_at: "2026-12-09T06:43:08.580391Z",
}

const R1_AUDITED = {
  statement: "You set the goals; the crew keeps turning them into real results, with less of your attention and less cost each time.",
  ideal: "The Owner sets goals, rules and risk bounds and keeps the irreversible calls; within that, the crew understands the need, plans, picks who does it, delivers, checks the result in use, and lets the record shape the next assignment. Models, tools and providers can change; knowledge, responsibility and results keep adding up.",
  rungs: [
    {"id": "R1","title": "See clearly","accumulates": "Delivery, rework, human and management cost are reliably recorded.","breakthrough": "Evidence can say whether a kind of work is worth it and which way of doing it pays better.","items": [],"state": {"status": "ok","status_reason": "the audit concluded 达到","evidence": [{"kind": "audit","ref": "art","at": "2026-12-04T00:00:00Z","note": "达到"}],"progress": null},"rollup": {"items_done": 0,"items_open": 0,"items_unknown": 0,"items_not_started": 0,"items_total": 0,"items_unread": 0,"items_counts_unread": 0,"items_shipped_verifying": 0,"items_verify_overdue": 0,"items_delivered": 0,"percent_delivered": null,"by_state": {"boundary": 0,"fail": 0,"ok": 0,"pending": 0,"unknown": 0,"warn": 0},"commits_done": 0,"commits_total": 0,"percent_done": null,"rule": "items-v3: items_done / (items_done + items_open + items_not_started); items nothing measures (measured_by none or self) are left out; none while any item is not read yet (items_unread)","measured_by": {"commits": 0,"items": 0,"none": 0,"reading": 0,"self": 0}},"linked": []},
    {"id": "R2","title": "Deliver","accumulates": "Real small tasks repeatedly run from need to acceptance and feedback in use.","breakthrough": "One goal within the grants becomes a usable result without the Owner chasing, relaying or carrying anything along the way.","items": ["5-approvals/I1"],"state": {"status": "pending","status_reason": "not yet audited; linked items: 0 done, 1 open, 0 unmeasured","evidence": [],"progress": null},"rollup": {"items_done": 0,"items_open": 1,"items_unknown": 0,"items_not_started": 0,"items_total": 1,"items_unread": 0,"items_counts_unread": 0,"items_shipped_verifying": 0,"items_verify_overdue": 0,"items_delivered": 0,"percent_delivered": 0,"left_ids": ["5-approvals/I1"],"by_state": {"boundary": 0,"fail": 0,"ok": 0,"pending": 1,"unknown": 0,"warn": 0},"commits_done": 0,"commits_total": 1,"percent_done": 0,"rule": "items-v3: items_done / (items_done + items_open + items_not_started); items nothing measures (measured_by none or self) are left out; none while any item is not read yet (items_unread)","measured_by": {"commits": 0,"items": 0,"none": 0,"reading": 0,"self": 0}},"linked": [{"id": "5-approvals/I1","kind": "item","title": "x","standards": [],"work": ["w"],"commits": [],"refs": [],"version": 0,"since": "0001-01-01T00:00:00Z","changed_at": "0001-01-01T00:00:00Z","line": "5-approvals","status": "pending","status_reason": "0 of 1 commits on PROD or applied","evidence": [{"kind": "commit","ref": "bifrost-platform@a","at": "2026-12-04T00:00:00Z","note": "on main, not on PROD"}],"last_commit_at": "2026-12-04T00:00:00Z","progress": {"done": 0,"total": 1,"unit": "commits_on_prod"},"delivery": {"delivered": false,"why": "0 of 1 commits live: 1 on main, not on STG","stages": {"not_on_main": 0,"on_main": 1,"on_stg": 0}}}]},
    {"id": "R3","title": "Assign well","accumulates": "Qualifications, on-the-job records and quota pools feed back into assignment.","breakthrough": "Who does a kind of task shifts with records and resources, quality holds, and human or end-to-end cost falls.","items": [],"state": {"status": "unknown","status_reason": "unmeasured: no audit conclusion and no ledger item linked","evidence": [],"progress": null},"rollup": {"items_done": 0,"items_open": 0,"items_unknown": 0,"items_not_started": 0,"items_total": 0,"items_unread": 0,"items_counts_unread": 0,"items_shipped_verifying": 0,"items_verify_overdue": 0,"items_delivered": 0,"percent_delivered": null,"by_state": {"boundary": 0,"fail": 0,"ok": 0,"pending": 0,"unknown": 0,"warn": 0},"commits_done": 0,"commits_total": 0,"percent_done": null,"rule": "items-v3: items_done / (items_done + items_open + items_not_started); items nothing measures (measured_by none or self) are left out; none while any item is not read yet (items_unread)","measured_by": {"commits": 0,"items": 0,"none": 0,"reading": 0,"self": 0}},"linked": []},
    {"id": "R4","title": "Run several products","accumulates": "Product goals, budgets and queues are coordinated; exceptions are bounded.","breakthrough": "Several products move on, work within the grants keeps running while the Owner is offline, and exceptions are plain to see.","items": [],"state": {"status": "unknown","status_reason": "unmeasured: no audit conclusion and no ledger item linked","evidence": [],"progress": null},"rollup": {"items_done": 0,"items_open": 0,"items_unknown": 0,"items_not_started": 0,"items_total": 0,"items_unread": 0,"items_counts_unread": 0,"items_shipped_verifying": 0,"items_verify_overdue": 0,"items_delivered": 0,"percent_delivered": null,"by_state": {"boundary": 0,"fail": 0,"ok": 0,"pending": 0,"unknown": 0,"warn": 0},"commits_done": 0,"commits_total": 0,"percent_done": null,"rule": "items-v3: items_done / (items_done + items_open + items_not_started); items nothing measures (measured_by none or self) are left out; none while any item is not read yet (items_unread)","measured_by": {"commits": 0,"items": 0,"none": 0,"reading": 0,"self": 0}},"linked": []},
    {"id": "R5","title": "Grow stronger","accumulates": "Delivery experience, memory and replacement drills keep accumulating.","breakthrough": "A model or member can be swapped and the work still holds; the same spend buys better results, and the overhead does not eat the gain.","items": [],"state": {"status": "unknown","status_reason": "unmeasured: no audit conclusion and no ledger item linked","evidence": [],"progress": null},"rollup": {"items_done": 0,"items_open": 0,"items_unknown": 0,"items_not_started": 0,"items_total": 0,"items_unread": 0,"items_counts_unread": 0,"items_shipped_verifying": 0,"items_verify_overdue": 0,"items_delivered": 0,"percent_delivered": null,"by_state": {"boundary": 0,"fail": 0,"ok": 0,"pending": 0,"unknown": 0,"warn": 0},"commits_done": 0,"commits_total": 0,"percent_done": null,"rule": "items-v3: items_done / (items_done + items_open + items_not_started); items nothing measures (measured_by none or self) are left out; none while any item is not read yet (items_unread)","measured_by": {"commits": 0,"items": 0,"none": 0,"reading": 0,"self": 0}},"linked": []},
  ],
  next: "R2",
  computed_at: "2026-12-09T06:43:08.580732Z",
}

const now = Date.parse('2026-12-09T07:00:00Z')
const spec = parseBriefHash('#brief?b=north-star')
const key = `src:${NORTH_STAR_SOURCE.name}` as const
const sources = (body: unknown | null) => ({ evaluation: { ok: true, data: { readings: [] } }, [key]: body == null ? { ok: false, reason: 'north star: HTTP 502' } : { ok: true, data: northStarOf(body) } }) as unknown as BriefSources

describe('north-star', () => {
  it('lists the rungs in order with the ledger\'s state and reason, the statement and the ideal as notes', () => {
    const b = northStarBlock('north-star', spec, sources(R1_AUDITED), now)
    expect(b.rows.map(r => [r[0]!.text, r[2]!.text, r[4]!.text])).toEqual([
      ['R1 See clearly', 'reached', 'none linked'],
      ['R2 Deliver', 'not audited yet', '0 of 1 done'],
      ['R3 Assign well', 'unmeasured', 'none linked'],
      ['R4 Run several products', 'unmeasured', 'none linked'],
      ['R5 Grow stronger', 'unmeasured', 'none linked'],
    ])
    expect(b.rows[1]![0]).toMatchObject({ sub: 'next' })
    expect(b.rows[1]![3]!.text).toBe('not yet audited; linked items: 0 done, 1 open, 0 unmeasured')
    expect(b.notes?.[0]).toMatch(/^North star: You set the goals;/)
    expect(b.notes?.[1]).toMatch(/^Ideal: The Owner sets goals/)
    expect(b.wholeInText).toBe(true)
  })

  it('the card counts the rungs the audit reached and names the next breakthrough', () => {
    const c = northStarBlock('north-star', spec, sources(R1_AUDITED), now).card!
    expect(c).toMatchObject({ state: 'clear', main: { value: '1', unit: 'of 5 rungs reached' }, at: R1_AUDITED.computed_at })
    expect(c.say).toMatch(/^Next: R2 Deliver\. One goal within the grants becomes a usable result/)
    expect(c.exceptions).toEqual([{ key: 'doing', text: 'R2 Deliver', aside: 'next · not audited yet', href: '#brief?b=north-star', title: 'not yet audited; linked items: 0 done, 1 open, 0 unmeasured' }])
    expect(c.side?.[0]).toMatch(/^You set the goals;/)
    expect(c.chart).toMatchObject({ kind: 'steps', parts: [{ label: 'R1', share: 1 }, { label: 'R2', share: 0 }, { label: 'R3', share: null }, { label: 'R4', share: null }, { label: 'R5', share: null }] })
  })

  it('the file alone, nothing audited and nothing linked: unmeasured, never 0 rungs reached', () => {
    const c = northStarBlock('north-star', spec, sources(FILE_ONLY), now).card!
    expect(c).toMatchObject({ state: 'unmeasured', main: { value: '–', unit: 'of 5 rungs reached' } })
    expect(c.say).toMatch(/^No rung audited or linked to a ledger item yet\. Next: R1 See clearly\./)
    expect(c.exceptions.map(e => [e.key, e.aside])).toEqual([['todo', 'next · unmeasured']])
  })

  it('a rung the audit judged not reached or partly is watched', () => {
    const body = structuredClone(R1_AUDITED)
    body.rungs[2]!.state = { ...body.rungs[2]!.state, status: 'fail', status_reason: 'the audit concluded 没达到' }
    const c = northStarBlock('north-star', spec, sources(body), now).card!
    expect(c.state).toBe('watch')
    expect(c.exceptions.map(e => [e.key, e.text])).toEqual([['doing', 'R2 Deliver'], ['you', 'R3 Assign well']])
  })

  it('a failed read says why, with no rows', () => {
    const b = northStarBlock('north-star', spec, sources(null), now)
    expect(b.rows).toEqual([])
    expect(b.empty).toBe('north star not read: north star: HTTP 502')
    expect(b.card).toMatchObject({ state: 'unmeasured', say: 'read failed: north star: HTTP 502' })
  })

  it('refuses what is not the page, and an answer that says it could not look', () => {
    expect(() => northStarOf([FILE_ONLY])).toThrow(/not one object/)
    expect(() => northStarOf({ error: 'ledger unreadable' })).toThrow('ledger unreadable')
    expect(() => northStarOf({ ...FILE_ONLY, rungs: [{ id: 'R1' }] })).toThrow(/a rung without/)
    expect(() => northStarOf({ rungs: [] })).toThrow(/no statement/)
  })
})
