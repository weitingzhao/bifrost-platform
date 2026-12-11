import { describe, expect, it } from 'vitest'
import { busProblemsBlock, busProblemsOf, BUS_PROBLEMS_SOURCE } from '../busProblemsBlock'
import { parseBriefHash } from '../briefSpec'
import type { BriefSources } from '../briefCells'

// 2026-12-09, 8-2-comm-desk (task m_01M9CRG3XD5YJT9GXFVQSSNNXQ): bus-problems made by scripts/ui-blocks/new_block.py
// --source --shape object (Brief spec 3b). ANSWER is PROD's coord.ProblemLoop over the last 7 days read 12-09 00:55 CT
// (its counts whole; five of its 325 cases: the three oldest seen, the oldest judged, the oldest closed).

const now = Date.parse('2026-12-09T07:00:00Z')
const spec = parseBriefHash('#brief?b=bus-problems')
const key = `src:${BUS_PROBLEMS_SOURCE.name}` as const
const ANSWER = {
  "since": "2026-12-02T00:41:20.062704-06:00",
  "counts": {
    "raised": 325,
    "seen": 325,
    "judged": 205,
    "real": 172,
    "false": 33,
    "closed": 86,
    "open": 239,
    "ack_median_minutes": 4.28321375,
    "verdict_median_minutes": 1.4072165166666666,
    "closed_median_minutes": 52.303455166666666
  },
  "cases": [
    {
      "kind": "alert",
      "subject": "BifrostCIPodStuckPending@cicd",
      "event": "ev-262844",
      "row": "alert-firing-to-duty",
      "receiver": "thread:local_accccb4e-410c-4b5f-9f1b-b54c6915dc9a",
      "letter_at": "2026-12-02T09:57:46.090704-06:00",
      "acked_at": "2026-12-02T22:06:41.71742-06:00",
      "verdict": "",
      "outcome": "",
      "ref": "",
      "verdict_by": "",
      "verdict_at": null,
      "closed": false,
      "state": "seen"
    },
    {
      "kind": "alert",
      "subject": "TargetDown@bifrost-prod",
      "event": "ev-263870",
      "row": "alert-firing-to-duty",
      "receiver": "thread:local_accccb4e-410c-4b5f-9f1b-b54c6915dc9a",
      "letter_at": "2026-12-02T11:14:42.759819-06:00",
      "acked_at": "2026-12-02T22:06:41.719229-06:00",
      "verdict": "",
      "outcome": "",
      "ref": "",
      "verdict_by": "",
      "verdict_at": null,
      "closed": false,
      "state": "seen"
    },
    {
      "kind": "alert",
      "subject": "KubeStatefulSetReplicasMismatch@cicd",
      "event": "ev-263914",
      "row": "alert-firing-to-duty",
      "receiver": "thread:local_accccb4e-410c-4b5f-9f1b-b54c6915dc9a",
      "letter_at": "2026-12-02T11:14:43.063455-06:00",
      "acked_at": "2026-12-02T22:06:41.719928-06:00",
      "verdict": "",
      "outcome": "",
      "ref": "",
      "verdict_by": "",
      "verdict_at": null,
      "closed": false,
      "state": "seen"
    },
    {
      "kind": "alert",
      "subject": "KubeJobFailed@bifrost-platform-prod",
      "event": "ev-258359",
      "row": "alert-firing-to-duty",
      "receiver": "thread:local_accccb4e-410c-4b5f-9f1b-b54c6915dc9a",
      "letter_at": "2026-12-02T00:46:30.669959-06:00",
      "acked_at": "2026-12-02T00:47:03.621419-06:00",
      "verdict": "real",
      "outcome": "open",
      "ref": "laws-checkup-29936550 Failed, 403 Forbidden on all repos; 转立法 local_6ab1ad67",
      "verdict_by": "thread:local_accccb4e-410c-4b5f-9f1b-b54c6915dc9a",
      "verdict_at": "2026-12-02T00:47:03.364423-06:00",
      "closed": false,
      "state": "judged"
    },
    {
      "kind": "alert",
      "subject": "BifrostNatsUnavailable@data",
      "event": "ev-263530",
      "row": "alert-nats-to-comm",
      "receiver": "thread:local_ab850773-fe26-40fa-ac01-b3b590b73164",
      "letter_at": "2026-12-02T10:19:33.761457-06:00",
      "acked_at": "2026-12-02T10:20:39.513646-06:00",
      "verdict": "real",
      "outcome": "handled",
      "ref": "nats-0 随 ubt-k3s-08 恢复；单副本绑 08 的结构风险另记算力线",
      "verdict_by": "thread:local_accccb4e-410c-4b5f-9f1b-b54c6915dc9a",
      "verdict_at": "2026-12-02T11:15:39.224287-06:00",
      "closed": true,
      "state": "closed"
    }
  ],
  "invalid": []
}
const sources = (body: unknown | null) => ({ evaluation: { ok: true, data: { readings: [] } }, [key]: body == null ? { ok: false, reason: 'problems: HTTP 502' } : { ok: true, data: busProblemsOf(body) } }) as unknown as BriefSources

describe('bus-problems', () => {
  it('counts the letters with no verdict, oldest first as exceptions, and says the route\'s own counts', () => {
    const b = busProblemsBlock('bus-problems', spec, sources(ANSWER), now)
    expect(b.card).toMatchObject({ state: 'watch', main: { value: '3', unit: 'unjudged', tone: 'you' } })
    expect(b.card!.say).toBe('The oldest, KubeJobFailed@bifrost-platform-prod: first letter 7d ago. 3 of 325 problem letters since Dec 2 have no verdict; 205 judged (172 real, 33 false), 86 closed.')
    expect(b.card!.exceptions.map(e => [e.key, e.text, e.aside])).toEqual([
      ['you', 'BifrostCIPodStuckPending@cicd', 'local_accccb4e, 6d'],
      ['you', 'TargetDown@bifrost-prod', 'local_accccb4e, 6d'],
      ['you', 'KubeStatefulSetReplicasMismatch@cicd', 'local_accccb4e, 6d'],
    ])
  })

  it('lists every letter, the ones with no verdict first, then judged, then closed', () => {
    const b = busProblemsBlock('bus-problems', spec, sources(ANSWER), now)
    expect(b.rows.map(r => [r[0]!.text, r[1]!.text])).toEqual([
      ['seen', 'BifrostCIPodStuckPending@cicd'], ['seen', 'TargetDown@bifrost-prod'], ['seen', 'KubeStatefulSetReplicasMismatch@cicd'],
      ['judged', 'KubeJobFailed@bifrost-platform-prod'], ['closed', 'BifrostNatsUnavailable@data'],
    ])
    expect(b.rows[4]![5]!.text).toMatch(/^real, handled \(nats-0/)
    expect(b.rows[0]![5]!.text).toBe('none yet')
  })

  it('every letter judged is clear', () => {
    const all = { ...ANSWER, cases: ANSWER.cases.filter(c => c.state === 'judged' || c.state === 'closed') }
    const b = busProblemsBlock('bus-problems', spec, sources(all), now)
    expect(b.card).toMatchObject({ state: 'clear', main: { value: '0', tone: 'done' }, exceptions: [] })
  })

  it('a failed read says why, with no rows', () => {
    const b = busProblemsBlock('bus-problems', spec, sources(null), now)
    expect(b.rows).toEqual([])
    expect(b.empty).toBe('problems not read: problems: HTTP 502')
    expect(b.card).toMatchObject({ state: 'unmeasured', say: 'read failed: problems: HTTP 502' })
  })

  it('refuses what is not one object, an answer with no counts, and one that says it could not look', () => {
    expect(() => busProblemsOf([ANSWER])).toThrow(/not one object/)
    expect(() => busProblemsOf({ cases: [] })).toThrow(/no counts/)
    expect(() => busProblemsOf({ error: 'the agent runtime database is not connected' })).toThrow('the agent runtime database is not connected')
  })
})
