import '@testing-library/jest-dom/vitest'
import { render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { LineRow } from '@/api/seatStatus'
import { LineItem } from '../LinesNow'

vi.mock('@/pages/shell/owner/useAuditConclusions', () => ({ useAuditConclusions: () => ({ conclusions: undefined }) }))

const row = (over: Partial<NonNullable<LineRow['status']>> = {}): LineRow => ({
  session: 'local_1', title: 'Map line', ownerCards: 0, commits: { written: 1, main: 2, stg: 0, prod: 0 }, lastActivity: '2026-12-02T20:00:00Z',
  thread: { status: 'idle', quiet_seconds: 60, at: '2026-12-02T20:00:00Z' },
  status: { seat: 'thread:local_1', message_id: 'm1', at: '2026-12-02T20:00:00Z', goal: 'One map', doing: 'Drawing the districts of the city in full detail',
    percent: 40, percent_basis: 'steps', waiting_on: 'the CI line', next: 'Ship the legend', charter: '2-map', age_minutes: 5, ...over },
} as LineRow)

const show = (r: LineRow) => render(<ul><LineItem r={r} system="2 readings" activeHours={24} /></ul>)

// Origin: 2026-12-02 PROD phone check items 6 and 11 — a line card was a block of prose (Doing cut, Next spread out,
// under two lines a screen), with "Not checked: … self-reported" and a status parse error's raw text on its face.
describe('line card', () => {
  it('shows only name, state, waiting on and the update time on its face; the rest opens on tap', () => {
    show(row())
    const card = screen.getByRole('listitem')
    const more = card.querySelector('details[data-line-more]') as HTMLElement
    expect(more).not.toHaveAttribute('open')
    expect(within(card).getByText('Map line')).toBeInTheDocument()
    expect(card).toHaveTextContent('Waiting on the CI line')
    expect(card).toHaveTextContent('updated 5 min ago')
    for (const inside of ['Drawing the districts', 'Ship the legend', 'One map', '40% · steps', 'audit has not checked']) {
      expect(more).toHaveTextContent(inside)
    }
    expect(card).not.toHaveTextContent('self-reported')
    expect(card).not.toHaveTextContent('Goal, commits, session, system')
  })

  it('says a status it could not parse in words on the face, the raw error only when opened', () => {
    show(row({ problem: "invalid character 'e' looking for beginning of value", summary: 'half a status' }))
    const card = screen.getByRole('listitem')
    expect(card.querySelector('[data-line-problem]')).toHaveTextContent('Status format wrong, not read')
    expect(card.querySelector('[data-line-problem]')).not.toHaveTextContent('invalid character')
    expect(card.querySelector('details[data-line-more]')).toHaveTextContent("invalid character 'e'")
  })
})
