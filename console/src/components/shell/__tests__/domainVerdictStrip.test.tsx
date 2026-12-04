import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

const state: { data?: { domains: { id: string }[] }; error?: Error | null } = {}
vi.mock('@/domains/foundation/observation-access', () => ({
  LIGHTS_ONLY: {},
  useDomainStatusObservation: () => ({ data: state.data, error: state.error ?? null }),
}))

import { DomainVerdictStrip } from '../DomainVerdictStrip'

// LANE-UIDESIGN People page (2026-12-03): the Crew strip only said the map keeps no lights for the crew domain,
// above the person; a domain off the map shows no strip, while a read error still does.
describe('DomainVerdictStrip', () => {
  it('shows nothing for a domain the map keeps no lights for', () => {
    state.data = { domains: [{ id: 'payload' }] }; state.error = null
    const { container } = render(<DomainVerdictStrip title="Crew" domain="crew" />)
    expect(container.textContent).toBe('')
  })
  it('still says when the lights cannot be read', () => {
    state.data = undefined; state.error = new Error('boom')
    render(<DomainVerdictStrip title="Crew" domain="crew" />)
    expect(screen.getByText(/domain status not read: boom/)).toBeTruthy()
  })
})
