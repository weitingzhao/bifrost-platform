import type { LetterRow } from '@bifrost/ui/communication'
import type { Workforce, WorkforceMember } from '@/api/workforce'

const awake = (value: string) => ({ value, at: '2026-12-03T17:00:00Z', last_beat: '2026-12-03T16:59:00Z' })
const m = (seat: string, extra: Partial<WorkforceMember> = {}): WorkforceMember =>
  ({ seat, kind: 'owner', addresses: [`roster:${seat}`], awake: awake('awake'), doing: null, ...extra })

export const WF: Workforce = {
  version: 1, read_at: '2026-12-03T17:00:00Z', rule: { awake_within_minutes: 30, say: '' }, workstations: [],
  domains: [
    { domain: 'ops', name: 'Ops', order: 2, tier: 1, headcount: {}, awake_count: 2, unknown_count: 0, members: [
      m('8-ui', { title: 'Console', thread: 'thread:local_ui' }),
      m('tmp-a', { title: 'Helper', kind: 'temporary', invited_by: '8-ui', awake: awake('asleep') }),
    ] },
    { domain: 'plan', name: 'Plan', order: 1, tier: 1, headcount: {}, awake_count: 1, unknown_count: 0, members: [m('1-plan', { title: 'Legislation' })] },
  ],
}

const l = (id: string, from: string, to: string, extra: Partial<LetterRow> = {}): LetterRow =>
  ({ message_id: id, from, to, kind: 'note', text: id, at: `2026-12-03T1${id.length}:00:00Z`, read_at: null, answered_at: null, waited_seconds: null, ...extra })

export const LETTERS: LetterRow[] = [
  l('a', 'roster:1-plan', 'thread:local_ui', { type: 'ask', text: 'Debounce the refresh?' }),
  l('bb', 'roster:8-ui', 'roster:1-plan', { text: 'Done, on ready/' }),
  l('ccc', 'controller', 'roster:8-ui', { text: 'release landed' }),
  l('dddd', 'roster:tmp-a', 'roster:8-ui', { type: 'deliver', text: 'tests in' }),
]
