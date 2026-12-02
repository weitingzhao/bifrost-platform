import { expect, it } from 'vitest'
import { lineReadingsOf, lineReadingText } from '@/api/lineReadings'

// 2026-12-01 audit ask via 箭10: Lines shows each line's self-report beside the evaluation readout's own numbers, its
// notes kept (the asks split says it is unreliable); a domain without a row is "not measured", never a computed number.
it('says what the readout has for a domain, its notes kept, and not measured where it has none', () => {
  const r = lineReadingsOf([
    { name: 'line_ci_success_ratio', labels: { domain: 'plan' }, value: 0.867, unit: 'ratio', note: 'landed 26 of 30; the sessions of 374 commits were not read in' },
    { name: 'line_owner_asks', labels: { domain: 'plan' }, value: 35, unit: 'count', note: 'letters 0, cards 35; the split by domain is unreliable: unknown 0.3' },
    { name: 'line_owner_wait_p50_seconds', labels: { domain: 'plan' }, value: 600, unit: 'seconds' },
    { name: 'bus_events', labels: { domain: 'plan' }, value: 1 },
  ])
  expect(lineReadingText(r, 'plan')).toBe('CI landing 87% (landed 26 of 30) · Owner wait p50 10 min · asked the Owner 35× (split by domain unreliable)')
  expect(lineReadingText(r, 'audit')).toBe('not measured')
  expect(lineReadingText(r, null)).toBe('no domain for this seat in the roster: not measured')
  expect(lineReadingText(undefined, 'plan')).toBe('reading…')
})
