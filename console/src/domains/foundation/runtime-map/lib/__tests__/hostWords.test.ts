import { describe, expect, it } from 'vitest'
import type { MatrixResponse } from '@/api/matrixTypes'
import { defaultRoleView, hostNames, moveSentence, phaseWords, trackWords, unreadProbes } from '../hostWords'
import type { GapOverview } from '../gapAnalysis'

// 2026-12-02, PROD at 375 and 1280 (findings 3 and 12): Hosts opened on the Compose view while the readout's phase was
// k3s_partial; "completion 18% · live 2 · planned 9 · gap 9", "phase: k3s_partial" and the track id read as codes;
// "3 not read" named none; two hosts both read "Mac Mini".
describe('Hosts in plain words', () => {
  it('opens on the stack the readout says the system runs on', () => {
    expect(defaultRoleView('k3s_partial')).toBe('k3s')
    expect(defaultRoleView('k3s')).toBe('k3s')
    expect(defaultRoleView('compose')).toBe('compose')
    expect(defaultRoleView(undefined)).toBe('k3s')
  })

  it('says the phase and the migration track as words', () => {
    expect(phaseWords('k3s_partial')).toBe('K3s, part of the system moved')
    expect(phaseWords('something_new')).toBe('something_new')
    expect(trackWords('trade_ib_client_migration_rollout')).toBe('Trade IB client migration rollout')
  })

  it('says the move to the target stack as one sentence', () => {
    const g = { totalComponents: 11, liveComponents: 2, plannedComponents: 9, failComponents: 0, overallCompletionPct: 18 } as GapOverview
    expect(moveSentence(g)).toBe('Move to the target stack: 2 of 11 components live (18%), 9 still to go')
  })

  it('names the probes that were not read', () => {
    const m = { targets: [{ id: 'redis', reachability: 'ok' }, { id: 'tws', reachability: 'unknown' }, { id: 'nas', reachability: 'skipped' }] } as unknown as MatrixResponse
    expect(unreadProbes(m)).toEqual(['nas', 'tws'])
  })

  it('tells two hosts with one label apart by their address', () => {
    const names = hostNames([{ id: 'mac-dev', label: 'Mac Mini', host: '192.168.10.50' }, { id: 'mac-ci', label: 'Mac Mini', host: '192.168.10.52' }, { id: 'nas', label: 'UGREEN-NAS' }])
    expect([...names.values()]).toEqual(['Mac Mini (192.168.10.50)', 'Mac Mini (192.168.10.52)', 'UGREEN-NAS'])
  })
})
