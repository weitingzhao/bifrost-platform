import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import type { UnitsPinAge } from '@/api/units'
import { PinLag, lagText, pinRowText } from '../PinLag'

afterEach(cleanup)

const infra = 'a'.repeat(40), head = 'b'.repeat(40), ui = 'c'.repeat(40)
const day = 86_400

// Origin: TD-620: platform CI tested a pin of infra 500 commits behind main and no page said so. One row a pin;
// over seven days (stale) the card is a warning that names the pin.
it('warns when a pin is more than a week behind main', () => {
  const ages: UnitsPinAge[] = [
    { repo: 'bifrost-trade-infra', pinned: infra, head, age_seconds: 9 * day, stale: true, commits_behind: 200, behind_complete: false },
    { repo: 'bifrost-ui', pinned: ui, head: ui, age_seconds: 0, stale: false, commits_behind: 0, behind_complete: true },
  ]
  render(<PinLag repo="bifrost-platform" ages={ages} />)
  const card = screen.getByTestId('ci-pin-lag')
  expect(card).toHaveAttribute('data-stale', 'true')
  expect(card).toHaveTextContent('bifrost-trade-infra pinned for bifrost-platform\'s CI is more than a week behind main')
  expect(screen.getByTestId('ci-pin-bifrost-trade-infra')).toHaveTextContent(`aaaaaaaa · behind main by 9 days · at least 200 commits (main at bbbbbbbb)`)
  expect(screen.getByTestId('ci-pin-bifrost-ui')).toHaveTextContent('cccccccc · at the head of main')
})

// Origin: the control of the case above: a few days behind is a quiet row, not a warning.
it('is a quiet row while the pin is under a week behind', () => {
  render(<PinLag repo="bifrost-platform" ages={[{ repo: 'bifrost-trade-infra', pinned: infra, head, age_seconds: 3 * day, stale: false, commits_behind: 12, behind_complete: true }]} />)
  expect(screen.getByTestId('ci-pin-lag')).not.toHaveAttribute('data-stale')
  expect(screen.getByTestId('ci-pin-bifrost-trade-infra')).toHaveTextContent('behind main by 3 days · 12 commits')
})

// Origin: the same: what was not read is said, never drawn as zero.
it('says what was not read', () => {
  expect(pinRowText({ repo: 'r', pinned: infra, stale: false, error: 'main of r was not read: down' })).toBe('main of r was not read: down')
  expect(pinRowText({ repo: 'r', pinned: infra, head, stale: false })).toBe('how far it trails main was not read')
  expect(pinRowText({ repo: 'r', pinned: infra, head, age_seconds: day, stale: false, behind_error: 'slow' })).toContain('commits not counted: slow')
  expect(lagText(5 * 3600)).toBe('5 hours')
})
