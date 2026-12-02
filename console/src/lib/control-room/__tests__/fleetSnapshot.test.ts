/**
 * Fleet snapshot pure-logic unit tests.
 * The standards, navigation and gate helpers the Console still uses.
 */
import { describe, expect, it } from 'vitest'
import {
  cellCountsTowardVerdict,
  cellKey,
  fleetCellNavigateTab,
  fleetRoleNavigateTab,
  groupStandards,
  normalizeViewerEnv,
  resolveCellGate,
  rollupStandards,
  signalFromStandards,
  std,
  viewerEnvBadgeLabel,
  type FleetCell,
  type FleetStandard,
} from '@/lib/control-room/fleetSnapshot'

describe('std', () => {
  it('defaults required=true and source=probe', () => {
    const s = std('id-1', 'Label', 'ok', 'reason', 'api')
    expect(s.required).toBe(true)
    expect(s.source).toBe('probe')
  })

  it('honors explicit required/source overrides', () => {
    const s = std('id-2', 'Label', 'degraded', 'reason', 'feed', false, 'checklist')
    expect(s.required).toBe(false)
    expect(s.source).toBe('checklist')
  })
})

describe('signalFromStandards', () => {
  it('returns unknown when there are no required standards', () => {
    const standards: FleetStandard[] = [std('a', 'A', 'ok', 'r', 'api', false)]
    expect(signalFromStandards(standards)).toBe('unknown')
  })

  it('returns ok only when every required standard is ok', () => {
    const standards: FleetStandard[] = [
      std('a', 'A', 'ok', 'r', 'api'),
      std('b', 'B', 'ok', 'r', 'api'),
    ]
    expect(signalFromStandards(standards)).toBe('ok')
  })

  it('prioritizes fail over degraded and unavailable', () => {
    const standards: FleetStandard[] = [
      std('a', 'A', 'degraded', 'r', 'api'),
      std('b', 'B', 'fail', 'r', 'api'),
      std('c', 'C', 'unavailable', 'r', 'api'),
    ]
    expect(signalFromStandards(standards)).toBe('fail')
  })

  it('prioritizes degraded over unavailable when no fail present', () => {
    const standards: FleetStandard[] = [
      std('a', 'A', 'degraded', 'r', 'api'),
      std('b', 'B', 'unavailable', 'r', 'api'),
    ]
    expect(signalFromStandards(standards)).toBe('degraded')
  })
})

describe('resolveCellGate', () => {
  function cell(overrides: Partial<FleetCell> = {}): FleetCell {
    return {
      key: 'satellite:dev',
      role: 'satellite',
      env: 'dev',
      span: false,
      signal: 'ok',
      value: '1/1',
      detail: '',
      probePath: '',
      standards: [std('a', 'A', 'ok', 'r', 'api')],
      fixScope: null,
      agentFixEnabled: false,
      ...overrides,
    }
  }

  it('returns N/A for cells that do not count toward the verdict', () => {
    expect(resolveCellGate(cell({ countsTowardVerdict: false }))).toBe('N/A')
  })

  it('returns GO when all required standards are ok', () => {
    expect(resolveCellGate(cell())).toBe('GO')
  })

  it('returns NO-GO when a required standard is not ok', () => {
    expect(resolveCellGate(cell({ standards: [std('a', 'A', 'fail', 'r', 'api')] }))).toBe(
      'NO-GO',
    )
  })

  it('falls back to cell.signal when there are no standards at all', () => {
    expect(resolveCellGate(cell({ standards: [], signal: 'ok' }))).toBe('GO')
    expect(resolveCellGate(cell({ standards: [], signal: 'fail' }))).toBe('NO-GO')
  })

  it('ignores optional (required=false) standards', () => {
    const c = cell({ standards: [std('a', 'A', 'fail', 'r', 'api', false)] })
    expect(resolveCellGate(c)).toBe('GO')
  })
})

describe('rollupStandards', () => {
  it('groups by taxonomy group in FLEET_STANDARD_GROUP_ORDER order', () => {
    const standards: FleetStandard[] = [
      std('edge-1', 'Edge', 'ok', 'r', 'edge'),
      std('api-1', 'Api', 'ok', 'r', 'api'),
      std('api-2', 'Api2', 'fail', 'r', 'api'),
    ]
    const rollup = rollupStandards(standards)
    const groups = rollup.map(r => r.group)
    expect(groups.indexOf('edge')).toBeLessThan(groups.indexOf('api'))
    const apiRollup = rollup.find(r => r.group === 'api')
    expect(apiRollup).toMatchObject({ ok: 1, total: 2, signal: 'fail' })
  })

  it('omits groups with no members', () => {
    const rollup = rollupStandards([std('a', 'A', 'ok', 'r', 'cluster')])
    expect(rollup).toHaveLength(1)
    expect(rollup[0].group).toBe('cluster')
  })

  it('rolls up optional-only groups using all members (not just required)', () => {
    const rollup = rollupStandards([std('a', 'A', 'ok', 'r', 'release', false)])
    expect(rollup[0]).toMatchObject({ ok: 1, total: 1, signal: 'ok' })
  })
})

describe('groupStandards', () => {
  it('preserves canonical group order and buckets members', () => {
    const standards: FleetStandard[] = [
      std('feed-1', 'Feed', 'ok', 'r', 'feed'),
      std('control-1', 'Control', 'ok', 'r', 'control'),
    ]
    const grouped = groupStandards(standards)
    expect(grouped.map(g => g.group)).toEqual(['control', 'feed'])
    expect(grouped.find(g => g.group === 'feed')?.items).toHaveLength(1)
  })
})

describe('normalizeViewerEnv / viewerEnvBadgeLabel', () => {
  it('normalizes known viewer envs and defaults unknown values to dev', () => {
    expect(normalizeViewerEnv('PROD')).toBe('prod')
    expect(normalizeViewerEnv('dev-local')).toBe('dev-local')
    expect(normalizeViewerEnv('nope')).toBe('dev')
    expect(normalizeViewerEnv(undefined)).toBe('dev')
    expect(normalizeViewerEnv(null)).toBe('dev')
  })

  it('renders badge labels per viewer env', () => {
    expect(viewerEnvBadgeLabel('stg')).toBe('STG')
    expect(viewerEnvBadgeLabel('prod')).toBe('PROD')
    expect(viewerEnvBadgeLabel('dev-local')).toBe('DEV-LOCAL')
    expect(viewerEnvBadgeLabel('dev')).toBe('DEV')
  })
})

describe('cellKey / fleetCellNavigateTab / fleetRoleNavigateTab', () => {
  it('builds a stable role:env key', () => {
    expect(cellKey('rocket', 'dev')).toBe('rocket:dev')
    expect(cellKey('engineer', 'span')).toBe('engineer:span')
  })

  it('maps each role to its default navigate tab', () => {
    expect(fleetRoleNavigateTab('rocket')).toBe('cluster')
    expect(fleetRoleNavigateTab('satellite')).toBe('satellite-bus')
    expect(fleetRoleNavigateTab('engineer')).toBe('queue')
    expect(fleetRoleNavigateTab('ground')).toBe('operator-plane')
    expect(fleetRoleNavigateTab('vendor')).toBe('satellite-bus')
  })

  it('prefers a cell escalateTabId over the role default', () => {
    expect(fleetCellNavigateTab({ role: 'engineer', escalateTabId: 'operator-plane' })).toBe(
      'operator-plane',
    )
    expect(fleetCellNavigateTab({ role: 'rocket' })).toBe('cluster')
  })
})

describe('cellCountsTowardVerdict', () => {
  function cell(overrides: Partial<FleetCell>): FleetCell {
    return {
      key: 'k',
      role: 'satellite',
      env: 'dev',
      span: false,
      signal: 'ok',
      value: '',
      detail: '',
      probePath: '',
      standards: [],
      fixScope: null,
      agentFixEnabled: false,
      ...overrides,
    }
  }

  it('defaults to true unless signal is unavailable', () => {
    expect(cellCountsTowardVerdict(cell({ signal: 'ok' }))).toBe(true)
    expect(cellCountsTowardVerdict(cell({ signal: 'unavailable' }))).toBe(false)
  })

  it('respects an explicit countsTowardVerdict override', () => {
    expect(cellCountsTowardVerdict(cell({ signal: 'unavailable', countsTowardVerdict: true }))).toBe(
      true,
    )
    expect(cellCountsTowardVerdict(cell({ signal: 'ok', countsTowardVerdict: false }))).toBe(false)
  })
})

